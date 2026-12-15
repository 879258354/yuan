import { promises as fs } from "fs"
import * as path from "path"

export interface SnapshotEntry {
  path: string
  existed: boolean
}

export interface SnapshotMeta {
  id: string
  label?: string
  time: number
  files: SnapshotEntry[]
}

export interface SnapshotOptions {
  root: string
  workdir: string
}

function newID(): string {
  const rand = globalThis.crypto?.randomUUID?.().replace(/-/g, "").slice(0, 8)
    || Math.random().toString(36).slice(2, 10)
  return `snap_${Date.now().toString(36)}_${rand}`
}

function normalize(file: string, workdir: string): string {
  return path.relative(workdir, path.resolve(workdir, file)).split(path.sep).join("/")
}

export class SnapshotStore {
  private readonly root: string
  private readonly workdir: string

  constructor(options: SnapshotOptions) {
    this.root = path.resolve(options.root)
    this.workdir = path.resolve(options.workdir)
  }

  private dir(id: string): string {
    return path.join(this.root, id)
  }

  async create(files: string[], label?: string): Promise<SnapshotMeta> {
    const id = newID()
    const entries: SnapshotEntry[] = []
    for (const file of files) {
      const rel = normalize(file, this.workdir)
      // 空路径/目录不能当文件快照：copyFile 目录会 EEXIST，且没有意义。
      if (!rel || rel === ".") continue
      if (rel.startsWith("..")) throw new Error(`snapshot file outside workdir: ${file}`)
      const source = path.join(this.workdir, rel)
      const target = path.join(this.dir(id), "files", rel)
      let existed = false
      try {
        const stat = await fs.stat(source)
        existed = stat.isFile()
      } catch {
        existed = false
      }
      if (existed) {
        await fs.mkdir(path.dirname(target), { recursive: true })
        await fs.copyFile(source, target)
      }
      entries.push({ path: rel, existed })
    }

    const meta: SnapshotMeta = { id, label, time: Date.now(), files: entries }
    await fs.mkdir(this.dir(id), { recursive: true })
    await fs.writeFile(path.join(this.dir(id), "snapshot.json"), JSON.stringify(meta, null, 2), "utf8")
    return meta
  }

  async get(id: string): Promise<SnapshotMeta | undefined> {
    try {
      const raw = await fs.readFile(path.join(this.dir(id), "snapshot.json"), "utf8")
      return JSON.parse(raw) as SnapshotMeta
    } catch {
      return undefined
    }
  }

  async list(): Promise<SnapshotMeta[]> {
    try {
      const entries = await fs.readdir(this.root)
      const metas: SnapshotMeta[] = []
      for (const entry of entries) {
        const meta = await this.get(entry)
        if (meta) metas.push(meta)
      }
      return metas.sort((a, b) => b.time - a.time)
    } catch {
      return []
    }
  }

  async restore(id: string): Promise<number> {
    const meta = await this.get(id)
    if (!meta) throw new Error(`snapshot not found: ${id}`)
    let restored = 0
    for (const entry of meta.files) {
      const target = path.join(this.workdir, entry.path)
      if (entry.existed) {
        await fs.mkdir(path.dirname(target), { recursive: true })
        await fs.copyFile(path.join(this.dir(id), "files", entry.path), target)
      } else {
        await fs.rm(target, { force: true })
      }
      restored++
    }
    return restored
  }
}
