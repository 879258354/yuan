// 同步引擎用的小工具：哈希、目录扫描、HTTP。
import * as crypto from "crypto"
import * as fs from "fs"
import * as path from "path"

export interface LocalFile {
  rel: string
  abs: string
  size: number
  mtime: number
  hash: string
}

/** 单文件超过这个大小不同步（知识库里基本都是文本，大附件留给出问题的人工处理） */
export const MAX_FILE_BYTES = 32 * 1024 * 1024

const IGNORED_NAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini", ".git", "node_modules", ".cache"])
const IGNORED_SUFFIX = [".tmp", ".swp", ".lock"]

export function sha1(buf: Buffer): string {
  return crypto.createHash("sha1").update(buf).digest("hex")
}

export function md5(buf: Buffer): string {
  return crypto.createHash("md5").update(buf).digest("hex")
}

export function shouldIgnore(name: string): boolean {
  if (!name) return true
  if (IGNORED_NAMES.has(name)) return true
  if (name.startsWith("~$")) return true
  const lower = name.toLowerCase()
  return IGNORED_SUFFIX.some((s) => lower.endsWith(s))
}

/** 把同步根下的目录递归扫成文件列表；rel 统一用 / 分隔 */
export function scanDir(root: string, relBase = ""): { files: LocalFile[]; skipped: string[] } {
  const files: LocalFile[] = []
  const skipped: string[] = []
  const walk = (absDir: string, relDir: string) => {
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (shouldIgnore(entry.name)) continue
      const abs = path.join(absDir, entry.name)
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        walk(abs, rel)
        continue
      }
      if (!entry.isFile()) continue
      let stat: fs.Stats
      try {
        stat = fs.statSync(abs)
      } catch {
        continue
      }
      if (stat.size > MAX_FILE_BYTES) {
        skipped.push(rel)
        continue
      }
      let buf: Buffer
      try {
        buf = fs.readFileSync(abs)
      } catch {
        continue
      }
      files.push({ rel, abs, size: stat.size, mtime: Math.round(stat.mtimeMs), hash: sha1(buf) })
    }
  }
  walk(root, relBase)
  return { files, skipped }
}

/** 云端路径拼接，保证单斜杠、无首尾斜杠 */
export function joinRel(...parts: string[]): string {
  return parts
    .map((p) => String(p || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .join("/")
}

export function dirName(rel: string): string {
  const i = rel.lastIndexOf("/")
  return i < 0 ? "" : rel.slice(0, i)
}

export function baseName(rel: string): string {
  const i = rel.lastIndexOf("/")
  return i < 0 ? rel : rel.slice(i + 1)
}

export function absJoin(root: string, rel: string): string {
  return path.join(root, ...rel.split("/"))
}

export async function fetchJson(url: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(url, init)
  const text = await res.text()
  let data: any = {}
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { raw: text }
  }
  if (!res.ok) {
    const msg =
      data?.message || data?.error_description || data?.error || data?.errmsg || data?.raw || res.statusText
    throw new Error(`${res.status} ${String(msg).slice(0, 240)}`)
  }
  return data
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}
