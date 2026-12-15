// 同步引擎：本地扫描 + 云端列表 → 双向增量同步（含冲突备份与删除传播）。
// 三端（电脑 / 手机 / 网页）看到的是同一份本地文件，同步只是把文件在本地与网盘之间对齐。
import * as fs from "fs"
import * as os from "os"
import * as path from "path"
import { getDataPaths } from "../../../core/data/src/paths"
import { SyncStore, syncStore } from "./store"
import type {
  CloudDriver,
  RemoteEntry,
  SyncConfig,
  SyncProgress,
  SyncProviderId,
  SyncRunRecord,
  SyncState,
  SyncStatus,
} from "./types"
import { AliyunDriver } from "./providers/aliyun"
import { QuarkDriver } from "./providers/quark"
import { BaiduDriver } from "./providers/baidu"
import { BaiduCookieDriver } from "./providers/baidu-cookie"
import { absJoin, joinRel, scanDir, sha1 } from "./utils"

export interface EngineOptions {
  store?: SyncStore
  /** 本地同步根（默认数据目录） */
  dataRoot?: string
  driverFactory?: (cfg: SyncConfig) => CloudDriver
  onEvent?: (event: Record<string, any>) => void
  /** 服务端口，用于生成手机访问地址 */
  port?: number
}

interface RunStats {
  uploaded: number
  downloaded: number
  removed: number
  conflicts: number
  skipped: number
  errors: string[]
}

const WATCH_DEBOUNCE_MS = 4000

export class SyncEngine {
  private readonly store: SyncStore
  private readonly dataRoot: string
  private readonly driverFactory: (cfg: SyncConfig) => CloudDriver
  private readonly onEvent?: (event: Record<string, any>) => void
  private readonly port: number

  private timer: ReturnType<typeof setInterval> | null = null
  private watchTimer: ReturnType<typeof setTimeout> | null = null
  private watchers: fs.FSWatcher[] = []
  private running = false
  private quietUntil = 0
  private lastRun: SyncRunRecord | null = null
  private progress: SyncProgress = { phase: "idle", done: 0, total: 0, startedAt: 0 }

  constructor(opts: EngineOptions = {}) {
    this.store = opts.store || syncStore
    this.dataRoot = opts.dataRoot || getDataPaths().root
    this.driverFactory = opts.driverFactory || defaultDriverFactory
    this.onEvent = opts.onEvent
    this.port = opts.port || 3001
  }

  // ---------- 对外 ----------

  /** 读取配置（含凭据），前端展示时会自行打码 */
  config(): SyncConfig {
    return this.store.loadConfig()
  }

  saveConfig(patch: Partial<SyncConfig>): SyncConfig {
    const cfg = this.store.loadConfig()
    const next = this.store.saveConfig({ ...cfg, ...patch, credentials: patch.credentials ?? cfg.credentials })
    if (next.enabled && !this.timer) this.start()
    if (!next.enabled) this.stopTimers()
    return next
  }

  start(): void {
    this.stopTimers()
    const cfg = this.store.loadConfig()
    if (!cfg.enabled) return
    if (cfg.watch) this.watchLocal(cfg)
    this.timer = setInterval(() => {
      void this.run("timer").catch(() => {})
    }, Math.max(15, cfg.intervalSec) * 1000)
    // 启动后先拉一次，保证电脑刚开机就能看到手机改的内容
    setTimeout(() => {
      void this.run("startup").catch(() => {})
    }, 2500)
  }

  stopTimers(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    if (this.watchTimer) {
      clearTimeout(this.watchTimer)
      this.watchTimer = null
    }
    if (this.watchers.length) {
      for (const w of this.watchers) {
        try {
          w.close()
        } catch {}
      }
      this.watchers = []
    }
  }

  status(): SyncStatus {
    const cfg = this.store.loadConfig()
    const state = this.store.loadState()
    const label = providerLabel(cfg.provider)
    return {
      config: cfg,
      running: this.running,
      progress: this.progress,
      lastRun: this.lastRun || this.store.recentRuns(1)[0],
      lastSyncAt: state.lastSyncAt,
      files: Object.keys(state.files).length,
      tombstones: Object.keys(state.tombstones).length,
      lan: lanAddresses(this.port),
      providerLabel: label,
    }
  }

  /** 校验凭据（同步一次只读的连接测试） */
  async test(): Promise<{ ok: boolean; account?: string; detail?: string; error?: string }> {
    try {
      const cfg = this.store.loadConfig()
      const driver = this.driverFactory(cfg)
      const info = await driver.connect()
      return { ok: true, account: info.account, detail: info.detail }
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e) }
    }
  }

  /** 跑一次完整同步 */
  async run(reason = "manual"): Promise<SyncRunRecord> {
    if (this.running) {
      return {
        at: Date.now(),
        reason,
        ok: false,
        uploaded: 0,
        downloaded: 0,
        removed: 0,
        conflicts: 0,
        skipped: 0,
        ms: 0,
        error: "正在同步中",
      }
    }
    this.running = true
    const started = Date.now()
    const stats: RunStats = { uploaded: 0, downloaded: 0, removed: 0, conflicts: 0, skipped: 0, errors: [] }
    this.progress = { phase: "scanning", done: 0, total: 0, startedAt: started }
    this.emit({ kind: "start", reason })
    const cfg = this.store.loadConfig()
    const state = this.store.loadState()
    let driver: CloudDriver | null = null

    try {
      driver = this.driverFactory(cfg)
      await driver.connect()

      // 1. 扫本地
      const localFiles = new Map<string, { abs: string; size: number; mtime: number; hash: string }>()
      for (const scope of cfg.scopes) {
        const base = absJoin(this.dataRoot, scope)
        if (!fs.existsSync(base)) continue
        const { files } = scanDir(base)
        for (const file of files) localFiles.set(joinRel(scope, file.rel), file)
      }

      // 2. 拉云端
      this.progress = { phase: "comparing", done: 0, total: localFiles.size, startedAt: started }
      this.emit({ kind: "progress", phase: "comparing", done: 0, total: localFiles.size })
      const remoteMap = new Map<string, RemoteEntry>()
      try {
        const remote = await driver.list("")
        for (const entry of remote) remoteMap.set(joinRel(entry.path), entry)
      } catch (e: any) {
        throw new Error(`拉取云端文件列表失败：${e?.message || e}`)
      }

      const allKeys = new Set<string>([...localFiles.keys(), ...remoteMap.keys()])
      const total = allKeys.size
      this.progress.total = total
      let done = 0

      for (const rel of allKeys) {
        done++
        const local = localFiles.get(rel)
        const remote = remoteMap.get(rel)
        const st = state.files[rel]
        this.setProgress("comparing", rel, done, total)
        try {
          if (local && remote) {
            const localChanged = !st || st.hash !== local.hash || st.size !== local.size
            const remoteChanged =
              !st ||
              st.remoteId !== remote.id ||
              st.remoteSize !== remote.size ||
              (remote.mtime > 0 && !!st.remoteMtime && Math.abs(remote.mtime - st.remoteMtime) > 2000)

            if (!localChanged && !remoteChanged) {
              stats.skipped++
              continue
            }

            if (localChanged && !remoteChanged) {
              await this.upload(driver, rel, local, state)
              stats.uploaded++
              continue
            }
            if (!localChanged && remoteChanged) {
              await this.download(driver, rel, remote)
              stats.downloaded++
              state.files[rel] = {
                size: remote.size,
                hash: local.hash,
                mtime: local.mtime,
                remoteId: remote.id,
                remoteSize: remote.size,
                remoteMtime: remote.mtime,
              }
              continue
            }

            // 两边都改：内容大小一致就当作同一个版本（云端拿不到 hash）
            if (st && remote.size === local.size && st.hash === local.hash) {
              state.files[rel] = {
                size: local.size,
                hash: local.hash,
                mtime: local.mtime,
                remoteId: remote.id,
                remoteSize: remote.size,
                remoteMtime: remote.mtime,
              }
              stats.skipped++
              continue
            }

            // 真冲突：远端先存一份备份，再以本地为准推上去
            const backup = path.join(this.store.conflictsDir, `${rel.replace(/[\\/]/g, "_")}.remote-${stamp()}`)
            try {
              fs.mkdirSync(path.dirname(backup), { recursive: true })
              await driver.download(remote, backup)
            } catch {}
            await this.upload(driver, rel, local, state)
            stats.conflicts++
            stats.uploaded++
            this.emit({ kind: "conflict", path: rel })
            continue
          }

          if (local && !remote) {
            // 云端没有：本地新文件，或云端删了
            if (st && cfg.propagateDeletes) {
              try {
                fs.unlinkSync(local.abs)
              } catch {}
              delete state.files[rel]
              state.tombstones[rel] = Date.now()
              stats.removed++
            } else {
              await this.upload(driver, rel, local, state)
              stats.uploaded++
            }
            continue
          }

          if (!local && remote) {
            // 本地没有：本地删了，或云端新文件
            if (st && cfg.propagateDeletes) {
              await driver.remove(remote)
              delete state.files[rel]
              state.tombstones[rel] = Date.now()
              stats.removed++
            } else {
              await this.download(driver, rel, remote)
              state.files[rel] = {
                size: remote.size,
                hash: "",
                mtime: Date.now(),
                remoteId: remote.id,
                remoteSize: remote.size,
                remoteMtime: remote.mtime,
              }
              // 下载后补齐真实 hash，避免下一轮误判本地又改了
              try {
                const abs = absJoin(this.dataRoot, rel)
                state.files[rel].hash = sha1(fs.readFileSync(abs))
                state.files[rel].size = fs.statSync(abs).size
                state.files[rel].mtime = Math.round(fs.statSync(abs).mtimeMs)
              } catch {}
              stats.downloaded++
            }
            continue
          }
        } catch (e: any) {
          stats.errors.push(`${rel}: ${String(e?.message || e)}`)
        }
      }

      this.quietUntil = Date.now() + 3000
      state.lastSyncAt = Date.now()
      this.store.saveState(state)
      const rec: SyncRunRecord = {
        at: Date.now(),
        reason,
        ok: stats.errors.length === 0,
        uploaded: stats.uploaded,
        downloaded: stats.downloaded,
        removed: stats.removed,
        conflicts: stats.conflicts,
        skipped: stats.skipped,
        ms: Date.now() - started,
        error: stats.errors.length ? stats.errors.slice(0, 3).join("；") : undefined,
      }
      this.lastRun = rec
      this.store.appendRun(rec)
      this.progress = { phase: "done", done: total, total, startedAt: started }
      this.emit({ kind: "done", run: rec })
      return rec
    } catch (e: any) {
      const rec: SyncRunRecord = {
        at: Date.now(),
        reason,
        ok: false,
        uploaded: stats.uploaded,
        downloaded: stats.downloaded,
        removed: stats.removed,
        conflicts: stats.conflicts,
        skipped: stats.skipped,
        ms: Date.now() - started,
        error: String(e?.message || e),
      }
      this.lastRun = rec
      this.store.appendRun(rec)
      this.progress = { phase: "error", done: 0, total: 0, startedAt: started }
      this.emit({ kind: "error", error: rec.error })
      return rec
    } finally {
      this.running = false
      try {
        this.store.saveState(state)
      } catch {}
    }
  }

  // ---------- 内部 ----------

  private async upload(
    driver: CloudDriver,
    rel: string,
    local: { abs: string; size: number; mtime: number; hash: string },
    state: SyncState,
  ): Promise<void> {
    this.setProgress("uploading", rel, this.progress.done, this.progress.total)
    const entry = await driver.upload(local.abs, rel, local.mtime)
    state.files[rel] = {
      size: local.size,
      hash: local.hash,
      mtime: local.mtime,
      remoteId: entry.id,
      remoteSize: entry.size || local.size,
      remoteMtime: entry.mtime || Date.now(),
    }
    delete state.tombstones[rel]
  }

  private async download(driver: CloudDriver, rel: string, remote: RemoteEntry): Promise<void> {
    this.setProgress("downloading", rel, this.progress.done, this.progress.total)
    const abs = absJoin(this.dataRoot, rel)
    await driver.download(remote, abs)
    if (remote.mtime > 0) {
      try {
        const t = remote.mtime / 1000
        fs.utimesSync(abs, t, t)
      } catch {}
    }
  }

  private setProgress(phase: SyncProgress["phase"], current: string, done: number, total: number): void {
    this.progress = { phase, current, done, total, startedAt: this.progress.startedAt }
    this.emit({ kind: "progress", phase, current, done, total })
  }

  private emit(event: Record<string, any>): void {
    try {
      this.onEvent?.(event)
    } catch {}
  }

  private watchLocal(cfg: SyncConfig): void {
    const roots = cfg.scopes.map((s) => absJoin(this.dataRoot, s)).filter((p) => fs.existsSync(p))
    if (!roots.length) return
    const fire = () => {
      if (this.running || Date.now() < this.quietUntil) return
      if (this.watchTimer) clearTimeout(this.watchTimer)
      this.watchTimer = setTimeout(() => {
        this.watchTimer = null
        void this.run("local").catch(() => {})
      }, WATCH_DEBOUNCE_MS)
    }
    for (const root of roots) {
      try {
        const w = fs.watch(root, { recursive: true }, fire)
        w.on("error", () => {})
        this.watchers.push(w)
      } catch {
        // 某些平台不支持 recursive，退回定时同步
      }
    }
  }
}

function providerLabel(id: SyncProviderId): string {
  if (id === "aliyun") return "阿里云盘"
  if (id === "quark") return "夸克网盘"
  return "百度网盘"
}

function defaultDriverFactory(cfg: SyncConfig): CloudDriver {
  const creds = cfg.credentials[cfg.provider] || {}
  if (cfg.provider === "quark") return new QuarkDriver(creds, cfg.remoteDir)
  if (cfg.provider === "baidu") {
    return String(creds.cookie || "").trim()
      ? new BaiduCookieDriver(creds, cfg.remoteDir)
      : new BaiduDriver(creds, cfg.remoteDir)
  }
  return new AliyunDriver(creds, cfg.remoteDir)
}

function stamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** 手机端/局域网访问地址 */
export function lanAddresses(port: number): string[] {
  const out: string[] = []
  try {
    const nets = os.networkInterfaces()
    for (const list of Object.values(nets)) {
      for (const net of list || []) {
        if (net.family !== "IPv4" || net.internal) continue
        out.push(`http://${net.address}:${port}`)
      }
    }
  } catch {}
  return out
}

