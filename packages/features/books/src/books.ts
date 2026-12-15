// 元 Books — 图书管理与阅读内核
// 书 = knowledge/books/<id>/meta.json + 电子书文件；摘录可沉淀进知识库（provenance: book）

import * as fs from "fs"
import * as path from "path"
import { getDataPaths } from "../../../core/data/src/paths"

export type BookStatus = "want" | "reading" | "done"
export type BookFormat = "epub" | "pdf" | "txt" | "md" | "url"

export interface BookSource {
  type: "file" | "url"
  path?: string       // 相对 knowledge/books/<id>/ 的文件名
  url?: string        // 阅读源链接
  size?: number
}

// 目录项（txt 按章节标题 / epub nav / pdf outline 提取）
export interface TocItem {
  label: string
  href?: string
  page?: number
}

export interface Book {
  id: string
  title: string
  author: string
  cover: string        // emoji 或 /api/books/asset?p=... 图片地址
  tags: string[]
  status: BookStatus
  format: BookFormat
  source: BookSource
  toc: TocItem[]
  progress: { percent: number; location?: string; updatedAt?: string }
  description: string
  createdAt: string
  updatedAt: string
  lastReadAt?: string
}

export interface Excerpt {
  id: string
  bookId: string
  chapter: string
  text: string
  note: string
  createdAt: string
}

export class BookManager {
  private root: string
  private books = new Map<string, Book>()

  constructor(root: string) {
    this.root = root
    this.ensure()
    this.load()
  }

  // 由调用方（server）显式指定存储根部，避免相对路径在不同打包/运行目录下漂移
  setRoot(root: string) {
    if (!root || root === this.root) return
    this.root = root
    this.books.clear()
    this.ensure()
    this.load()
  }

  private ensure() {
    if (!fs.existsSync(this.root)) fs.mkdirSync(this.root, { recursive: true })
  }
  private bookDir(id: string): string {
    const d = path.join(this.root, id)
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true })
    return d
  }
  private load() {
    try {
      for (const d of fs.readdirSync(this.root)) {
        const mp = path.join(this.root, d, "meta.json")
        if (fs.existsSync(mp)) {
          try {
            const b = JSON.parse(fs.readFileSync(mp, "utf-8"))
            this.books.set(b.id, b)
          } catch {}
        }
      }
    } catch {}
  }
  private save(b: Book) {
    fs.mkdirSync(path.join(this.root, b.id), { recursive: true })
    fs.writeFileSync(path.join(this.root, b.id, "meta.json"), JSON.stringify(b, null, 2), "utf-8")
    this.books.set(b.id, b)
  }

  list(): Book[] {
    return Array.from(this.books.values()).sort((a, b) => String(b.lastReadAt || b.updatedAt).localeCompare(String(a.lastReadAt || a.updatedAt)))
  }
  get(id: string): Book | undefined {
    return this.books.get(id)
  }

  create(input: Partial<Book> & { title: string }): Book {
    const id = `book-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const b: Book = {
      id,
      title: input.title || "未命名",
      author: input.author || "",
      cover: input.cover || "📕",
      tags: input.tags || [],
      status: input.status || "want",
      format: input.format || "txt",
      source: input.source || { type: "url" },
      toc: input.toc || [],
      progress: input.progress || { percent: 0 },
      description: input.description || "",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastReadAt: undefined,
    }
    this.save(b)
    return b
  }

  update(id: string, patch: Partial<Book>): Book | null {
    const b = this.books.get(id)
    if (!b) return null
    const merged: Book = { ...b, ...patch, id: b.id, updatedAt: new Date().toISOString() }
    if (patch.source) merged.source = { ...b.source, ...patch.source }
    this.save(merged)
    return merged
  }

  remove(id: string): boolean {
    const b = this.books.get(id)
    if (!b) return false
    try { fs.rmSync(path.join(this.root, id), { recursive: true, force: true }) } catch {}
    this.books.delete(id)
    return true
  }

  // 电子书文件落盘（同时修正 format）
  saveFile(id: string, filename: string, data: Buffer): Book | null {
    const b = this.books.get(id)
    if (!b) return null
    const safe = `${Date.now().toString(36)}-${path.basename(filename).replace(/[\\/:*?"<>|]/g, "_")}`
    fs.writeFileSync(path.join(this.bookDir(id), safe), data)
    const ext = path.extname(safe).toLowerCase()
    const format: BookFormat = ext === ".epub" ? "epub" : ext === ".pdf" ? "pdf" : ext === ".md" ? "md" : "txt"
    return this.update(id, { source: { type: "file", path: safe, size: data.byteLength }, format })
  }

  // 封面图片
  saveCover(id: string, filename: string, data: Buffer): Book | null {
    const b = this.books.get(id)
    if (!b) return null
    const safe = `cover-${Date.now().toString(36)}-${path.basename(filename).replace(/[\\/:*?"<>|]/g, "_")}`
    fs.writeFileSync(path.join(this.bookDir(id), safe), data)
    return this.update(id, { cover: `/api/books/asset?p=${encodeURIComponent(id + "/" + safe)}` })
  }

  dataDir(id: string): string {
    return path.join(this.root, id)
  }

  filePath(b: Book): string | null {
    if (b.source.type !== "file" || !b.source.path) return null
    const p = path.join(this.root, b.id, b.source.path)
    // 防穿越
    if (!p.startsWith(path.join(this.root, b.id))) return null
    return fs.existsSync(p) ? p : null
  }

  // ---------- 阅读进度 ----------
  setProgress(id: string, percent: number, location?: string): Book | null {
    const b = this.books.get(id)
    if (!b) return null
    b.progress = { percent: Math.max(0, Math.min(100, Math.round(percent))), location: location ?? b.progress.location, updatedAt: new Date().toISOString() }
    b.lastReadAt = new Date().toISOString()
    this.save(b)
    return b
  }

  // ---------- 摘录 ----------
  private excPath(id: string): string {
    return path.join(this.root, id, "excerpts.json")
  }
  listExcerpts(id: string): Excerpt[] {
    const p = this.excPath(id)
    if (!fs.existsSync(p)) return []
    try { return JSON.parse(fs.readFileSync(p, "utf-8")) } catch { return [] }
  }
  addExcerpt(id: string, input: { text: string; note?: string; chapter?: string }): Excerpt | null {
    const b = this.books.get(id)
    if (!b || !input.text || !input.text.trim()) return null
    const e: Excerpt = {
      id: `exc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      bookId: id,
      chapter: input.chapter || "",
      text: input.text.trim(),
      note: (input.note || "").trim(),
      createdAt: new Date().toISOString(),
    }
    const list = this.listExcerpts(id)
    list.unshift(e)
    fs.writeFileSync(this.excPath(id), JSON.stringify(list, null, 2), "utf-8")
    return e
  }
  removeExcerpt(bookId: string, excerptId: string): boolean {
    const list = this.listExcerpts(bookId).filter((e) => e.id !== excerptId)
    fs.writeFileSync(this.excPath(bookId), JSON.stringify(list, null, 2), "utf-8")
    return true
  }

  // ---------- 统计（书架用） ----------
  stats(): { total: number; reading: number; done: number; want: number; excerpts: number } {
    const all = this.list()
    let excerpts = 0
    all.forEach((b) => { excerpts += this.listExcerpts(b.id).length })
    return {
      total: all.length,
      reading: all.filter((b) => b.status === "reading").length,
      done: all.filter((b) => b.status === "done").length,
      want: all.filter((b) => b.status === "want").length,
      excerpts,
    }
  }
}

// 默认根部：统一数据目录下的 knowledge/books（server.ts 也会 setRoot 覆盖）
export const bookManager = new BookManager(getDataPaths().knowledge.books)
