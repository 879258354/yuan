// 备份 / 恢复：把数据目录里的选定范围整份快照到本机，随时可回滚。
// 不做压缩（知识库基本都是文本），换来的是可见、可手动打开、可逐文件比对。
import * as fs from "fs"
import * as path from "path"
import { getDataPaths } from "../../../core/data/src/paths"

export interface BackupScopeInfo {
  scope: string
  files: number
  bytes: number
}

export interface BackupMeta {
  id: string
  at: number
  scopes: string[]
  files: number
  bytes: number
  detail: BackupScopeInfo[]
}

export const BACKUP_SCOPES: { id: string; label: string }[] = [
  { id: "knowledge", label: "知识库 / 笔记 / 书架" },
  { id: "sessions", label: "会话记录" },
  { id: "schedules", label: "定时任务" },
  { id: "subagents", label: "子代理记录" },
  { id: "yuan", label: "记忆与规则" },
]

const ID_RE = /^(backup|pre-restore)-\d{8}-\d{6}$/

export function defaultBackupDir(custom?: string): string {
  const root = getDataPaths().root
  return custom && custom.trim() ? path.resolve(custom.trim()) : path.join(root, "backups")
}

function stamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function copyTree(src: string, dst: string, acc: BackupScopeInfo): void {
  if (!fs.existsSync(src)) return
  const stat = fs.statSync(src)
  if (stat.isFile()) {
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.copyFileSync(src, dst)
    acc.files++
    acc.bytes += stat.size
    return
  }
  fs.mkdirSync(dst, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name)
    const to = path.join(dst, entry.name)
    if (entry.isDirectory()) copyTree(from, to, acc)
    else if (entry.isFile()) {
      try {
        const s = fs.statSync(from)
        fs.copyFileSync(from, to)
        acc.files++
        acc.bytes += s.size
      } catch {}
    }
  }
}

function removeTree(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {}
}

function readMeta(dir: string, id: string): BackupMeta | null {
  try {
    const raw = fs.readFileSync(path.join(dir, id, ".meta.json"), "utf-8")
    const meta = JSON.parse(raw) as BackupMeta
    if (!meta || !meta.at) return null
    return meta
  } catch {
    return null
  }
}

export function listBackups(dir: string): BackupMeta[] {
  try {
    if (!fs.existsSync(dir)) return []
    const items: BackupMeta[] = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue
      const meta = readMeta(dir, entry.name)
      if (meta) items.push(meta)
    }
    return items.sort((a, b) => b.at - a.at)
  } catch {
    return []
  }
}

/** 生成一份备份，返回元信息 */
export function createBackup(opts: {
  dir: string
  scopes: string[]
  kind?: "backup" | "pre-restore"
}): BackupMeta {
  const dir = opts.dir
  const scopes = opts.scopes.filter((s) => BACKUP_SCOPES.some((x) => x.id === s))
  if (!scopes.length) throw new Error("至少选一项要备份的内容")
  const id = `${opts.kind || "backup"}-${stamp()}`
  const target = path.join(dir, id)
  fs.mkdirSync(target, { recursive: true })
  const root = getDataPaths().root
  const detail: BackupScopeInfo[] = []
  let files = 0
  let bytes = 0
  for (const scope of scopes) {
    const acc: BackupScopeInfo = { scope, files: 0, bytes: 0 }
    copyTree(path.join(root, scope), path.join(target, scope), acc)
    detail.push(acc)
    files += acc.files
    bytes += acc.bytes
  }
  const meta: BackupMeta = { id, at: Date.now(), scopes, files, bytes, detail }
  fs.writeFileSync(path.join(target, ".meta.json"), JSON.stringify(meta, null, 2), "utf-8")
  return meta
}

/** 恢复一份备份；恢复前自动把当前内容存成 pre-restore，防手滑 */
export function restoreBackup(opts: {
  dir: string
  id: string
  scopes?: string[]
}): { meta: BackupMeta; pre: BackupMeta | null; restored: string[] } {
  if (!ID_RE.test(opts.id)) throw new Error("备份编号不合法")
  const source = path.join(opts.dir, opts.id)
  const meta = readMeta(opts.dir, opts.id)
  if (!meta || !fs.existsSync(source)) throw new Error("备份不存在或已损坏")
  const scopes = (opts.scopes && opts.scopes.length ? opts.scopes : meta.scopes).filter((s) =>
    meta.scopes.includes(s),
  )
  if (!scopes.length) throw new Error("这份备份里没有可恢复的内容")
  const pre = createBackup({ dir: opts.dir, scopes, kind: "pre-restore" })
  const root = getDataPaths().root
  for (const scope of scopes) {
    const from = path.join(source, scope)
    if (!fs.existsSync(from)) continue
    const to = path.join(root, scope)
    removeTree(to)
    fs.mkdirSync(to, { recursive: true })
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const src = path.join(from, entry.name)
      const dst = path.join(to, entry.name)
      if (entry.isDirectory()) copyTree(src, dst, { scope, files: 0, bytes: 0 })
      else {
        try {
          fs.copyFileSync(src, dst)
        } catch {}
      }
    }
  }
  return { meta, pre, restored: scopes }
}

export function deleteBackup(opts: { dir: string; id: string }): void {
  if (!ID_RE.test(opts.id)) throw new Error("备份编号不合法")
  const target = path.join(opts.dir, opts.id)
  if (!target.startsWith(path.resolve(opts.dir))) throw new Error("路径不合法")
  removeTree(target)
}

export function dirSize(dir: string): number {
  let total = 0
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name)
      if (entry.isDirectory()) total += dirSize(p)
      else {
        try {
          total += fs.statSync(p).size
        } catch {}
      }
    }
  } catch {}
  return total
}
