// 内存驱动：单测 / 诊断用，行为与真实网盘一致（递归 list、按路径覆盖）。
import * as fs from "fs"
import * as path from "path"
import type { CloudDriver, ConnectResult, RemoteEntry, SyncProviderId } from "../types"
import { joinRel } from "../utils"

export class MemoryDriver implements CloudDriver {
  readonly id: SyncProviderId
  readonly label: string
  readonly files = new Map<string, { buf: Buffer; mtime: number }>()

  constructor(id: SyncProviderId = "aliyun", label = "内存网盘") {
    this.id = id
    this.label = label
  }

  async connect(): Promise<ConnectResult> {
    return { account: "memory", detail: "内存驱动" }
  }

  async ensureDir(_relPath: string): Promise<void> {}

  async list(relDir: string): Promise<RemoteEntry[]> {
    const prefix = joinRel(relDir)
    const out: RemoteEntry[] = []
    for (const [rel, item] of this.files) {
      if (prefix && !rel.startsWith(prefix + "/")) continue
      out.push({ path: rel, dir: false, size: item.buf.length, mtime: item.mtime, id: `mem:${rel}` })
    }
    return out
  }

  async upload(localPath: string, relPath: string): Promise<RemoteEntry> {
    const buf = fs.readFileSync(localPath)
    const mtime = Date.now()
    this.files.set(joinRel(relPath), { buf, mtime })
    return { path: joinRel(relPath), dir: false, size: buf.length, mtime, id: `mem:${joinRel(relPath)}` }
  }

  async download(entry: RemoteEntry, localPath: string): Promise<void> {
    const item = this.files.get(entry.path)
    if (!item) throw new Error(`云端文件不存在：${entry.path}`)
    fs.mkdirSync(path.dirname(localPath), { recursive: true })
    fs.writeFileSync(localPath, item.buf)
  }

  async remove(entry: RemoteEntry): Promise<void> {
    this.files.delete(entry.path)
  }
}
