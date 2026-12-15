// 配置/状态/日志的落盘。所有同步数据都在 <数据目录>/sync/ 下。
import * as fs from "fs"
import * as path from "path"
import { getDataPaths } from "../../../core/data/src/paths"
import type { SyncConfig, SyncProviderId, SyncRunRecord, SyncState } from "./types"

export const DEFAULT_CONFIG: SyncConfig = {
  enabled: false,
  provider: "aliyun",
  remoteDir: "/元同步",
  scopes: ["knowledge"],
  intervalSec: 60,
  watch: true,
  propagateDeletes: true,
  credentials: {},
}

const PROVIDERS: SyncProviderId[] = ["aliyun", "quark", "baidu"]

function readJson<T>(file: string, fallback: T): T {
  try {
    const raw = fs.readFileSync(file, "utf-8").replace(/^\uFEFF/, "")
    return { ...(fallback as any), ...JSON.parse(raw) } as T
  } catch {
    return fallback
  }
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), "utf-8")
  fs.renameSync(tmp, file)
}

export function normalizeConfig(input: any, base: SyncConfig = DEFAULT_CONFIG): SyncConfig {
  const cfg: SyncConfig = { ...base }
  if (!input || typeof input !== "object") return cfg
  if (typeof input.enabled === "boolean") cfg.enabled = input.enabled
  if (PROVIDERS.includes(input.provider)) cfg.provider = input.provider
  if (typeof input.remoteDir === "string" && input.remoteDir.trim()) {
    cfg.remoteDir = "/" + input.remoteDir.trim().replace(/^\/+/, "").replace(/\/+$/, "")
  }
  if (Array.isArray(input.scopes)) {
    const scopes = input.scopes.map((s: any) => String(s || "").trim()).filter(Boolean)
    cfg.scopes = scopes.length ? scopes : DEFAULT_CONFIG.scopes
  }
  if (Number.isFinite(Number(input.intervalSec))) {
    cfg.intervalSec = Math.max(15, Math.min(3600, Math.floor(Number(input.intervalSec))))
  }
  if (typeof input.watch === "boolean") cfg.watch = input.watch
  if (typeof input.propagateDeletes === "boolean") cfg.propagateDeletes = input.propagateDeletes
  if (typeof input.backupDir === "string") cfg.backupDir = input.backupDir.trim()
  if (input.credentials && typeof input.credentials === "object") {
    const creds: SyncConfig["credentials"] = { ...cfg.credentials }
    for (const id of PROVIDERS) {
      const entry = (input.credentials as any)[id]
      if (entry && typeof entry === "object") {
        const clean: Record<string, string> = {}
        for (const [k, v] of Object.entries(entry)) {
          if (typeof v === "string" && v.trim()) clean[k] = v.trim()
        }
        creds[id] = clean
      }
    }
    cfg.credentials = creds
  }
  return cfg
}

export class SyncStore {
  readonly root: string
  readonly configFile: string
  readonly stateFile: string
  readonly runsFile: string
  readonly conflictsDir: string

  constructor(root?: string) {
    const sync = getDataPaths().sync
    this.root = root || sync.root
    this.configFile = path.join(this.root, "config.json")
    this.stateFile = path.join(this.root, "state.json")
    this.runsFile = path.join(this.root, "runs.jsonl")
    this.conflictsDir = path.join(this.root, "conflicts")
  }

  loadConfig(): SyncConfig {
    return normalizeConfig(readJson(this.configFile, DEFAULT_CONFIG))
  }

  saveConfig(cfg: SyncConfig): SyncConfig {
    const next = normalizeConfig(cfg, cfg)
    writeJson(this.configFile, next)
    return next
  }

  loadState(): SyncState {
    const raw = readJson<SyncState>(this.stateFile, { version: 1, files: {}, tombstones: {} })
    return {
      version: 1,
      files: raw.files && typeof raw.files === "object" ? raw.files : {},
      tombstones: raw.tombstones && typeof raw.tombstones === "object" ? raw.tombstones : {},
      lastSyncAt: typeof raw.lastSyncAt === "number" ? raw.lastSyncAt : undefined,
    }
  }

  saveState(state: SyncState): void {
    writeJson(this.stateFile, state)
  }

  appendRun(rec: SyncRunRecord): void {
    try {
      fs.mkdirSync(this.root, { recursive: true })
      fs.appendFileSync(this.runsFile, JSON.stringify(rec) + "\n", "utf-8")
    } catch {}
  }

  recentRuns(limit = 20): SyncRunRecord[] {
    try {
      const lines = fs.readFileSync(this.runsFile, "utf-8").trim().split("\n").filter(Boolean)
      return lines.slice(-Math.max(1, limit)).map((l) => {
        try {
          return JSON.parse(l) as SyncRunRecord
        } catch {
          return null
        }
      }).filter((x): x is SyncRunRecord => !!x).reverse()
    } catch {
      return []
    }
  }
}

export const syncStore = new SyncStore()
