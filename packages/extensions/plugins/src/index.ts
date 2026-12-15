// 元 插件系统：本地目录插件，注册工具与订阅事件
// 插件格式：plugins/<name>/plugin.json + index.ts（或 index.js）

import * as fs from "node:fs"
import * as path from "node:path"
import { pathToFileURL } from "node:url"
import { eventBus } from "../../../core/events/src/event-bus"

export interface PluginTool {
  name: string
  description: string
  parameters: { type: "object"; properties: Record<string, any>; required?: string[] }
  permissionPattern?: (args: Record<string, any>) => string | undefined
  execute: (args: Record<string, any>, ctx: any) => Promise<string> | string
}

// 插件页面：把一个前端 JS 模块挂到「元」的页面系统里（顶栏按钮 / ⌘K / 全屏页）
// entry 是相对插件目录的文件路径，浏览器通过 /plugin-assets/<插件名>/<entry> 加载。
export interface PluginBadgeItem {
  /** 从工具返回的 JSON 里取值，支持 a.b.c */
  path: string
  format?: "tokens" | "money" | "number" | "text"
  prefix?: string
  suffix?: string
}

/** 首页边缘的小胶囊：插件自己声明取哪个工具、取哪些字段 */
export interface PluginBadge {
  tool: string
  args?: Record<string, any>
  title?: string
  items: PluginBadgeItem[]
}

export interface PluginPage {
  id: string
  title: string
  entry: string
  icon?: string
  description?: string
  position?: number
  badge?: PluginBadge
}

export interface PluginPageInfo extends PluginPage {
  plugin: string
  pluginName: string
  key: string
  url: string
}

export interface PluginStorage {
  get<T = any>(key: string, fallback?: T): T
  set(key: string, value: any): void
  all(): Record<string, any>
}

export interface PluginContext {
  name: string
  dataDir: string
  tools: { register(tool: PluginTool): void }
  pages: { register(page: PluginPage | string): void }
  events: { onAny(handler: (event: any) => void): () => void; emit(name: string, data?: any): void }
  storage: PluginStorage
  log: (...args: any[]) => void
}

export interface YuanPlugin {
  activate(ctx: PluginContext): void | Promise<void>
  deactivate?(): void | Promise<void>
}

interface PluginManifest {
  name: string
  version: string
  description: string
  author?: string
  entry?: string
  /** 页面声明，支持 { pages: [...] } 或直接数组 */
  ui?: { pages?: any[] } | any[]
  pages?: any[]
}

export interface PluginInfo {
  name: string
  version: string
  description: string
  author?: string
  enabled: boolean
  loaded: boolean
  error?: string
  tools: string[]
  pages: PluginPage[]
  dir: string
}

interface PluginRecord {
  name: string
  dir: string
  manifest: PluginManifest
  enabled: boolean
  loaded: boolean
  error?: string
  tools: PluginTool[]
  pages: PluginPage[]
  disposers: Array<() => void>
  storage?: PluginStorage
  ctx?: PluginContext
  instance?: YuanPlugin
}

interface PluginState {
  enabled: Record<string, boolean>
}

const ENTRY_CANDIDATES = ["index.ts", "index.js", "index.mjs", "plugin.ts", "plugin.js"]

export class PluginManager {
  private pluginsDir = ""
  private stateFile = ""
  private records: Map<string, PluginRecord> = new Map()
  private state: PluginState = { enabled: {} }

  configure(pluginsDir: string, stateFile?: string): void {
    this.pluginsDir = pluginsDir
    this.stateFile = stateFile || path.join(pluginsDir, "..", ".yuan", "plugins.json")
    if (!fs.existsSync(this.pluginsDir)) fs.mkdirSync(this.pluginsDir, { recursive: true })
    this.loadState()
    this.discover()
  }

  private loadState(): void {
    this.state = { enabled: {} }
    try {
      const data = JSON.parse(fs.readFileSync(this.stateFile, "utf8"))
      if (data && typeof data.enabled === "object") this.state.enabled = data.enabled
    } catch {}
  }

  private saveState(): void {
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true })
      fs.writeFileSync(this.stateFile, JSON.stringify(this.state, null, 2) + "\n", "utf8")
    } catch {}
  }

  private readManifest(dir: string, name: string): PluginManifest {
    const manifestFile = path.join(dir, "plugin.json")
    let manifest: PluginManifest = { name, version: "0.0.1", description: "" }
    try {
      manifest = { ...manifest, ...JSON.parse(fs.readFileSync(manifestFile, "utf8")) }
    } catch {}
    if (!manifest.name) manifest.name = name
    return manifest
  }

  private entryOf(dir: string, manifest: PluginManifest): string | null {
    if (manifest.entry) {
      const explicit = path.join(dir, manifest.entry)
      if (fs.existsSync(explicit)) return explicit
    }
    for (const candidate of ENTRY_CANDIDATES) {
      const file = path.join(dir, candidate)
      if (fs.existsSync(file)) return file
    }
    return null
  }

  discover(): void {
    if (!this.pluginsDir || !fs.existsSync(this.pluginsDir)) return
    const existing = new Set<string>()
    for (const entry of fs.readdirSync(this.pluginsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue
      const dir = path.join(this.pluginsDir, entry.name)
      const manifest = this.readManifest(dir, entry.name)
      const entryFile = this.entryOf(dir, manifest)
      if (!entryFile) continue
      existing.add(manifest.name)
      if (this.records.has(manifest.name)) {
        this.records.get(manifest.name)!.manifest = manifest
        continue
      }
      const enabled = this.state.enabled[manifest.name] !== false
      this.records.set(manifest.name, {
        name: manifest.name,
        dir,
        manifest,
        enabled,
        loaded: false,
        tools: [],
        pages: [],
        disposers: [],
      })
    }
    var removed = false
    for (const name of Array.from(this.records.keys())) {
      if (existing.has(name)) continue
      // 目录被删掉（手动删文件夹 / 卸载）：同步拆掉，立刻让它的工具/页面失效，不用等重启
      const rec = this.records.get(name)
      if (rec && rec.loaded) {
        const instance = rec.instance
        for (const dispose of rec.disposers.splice(0)) {
          try { dispose() } catch {}
        }
        rec.tools = []
        rec.pages = []
        rec.ctx = undefined
        rec.storage = undefined
        rec.instance = undefined
        rec.loaded = false
        void instance?.deactivate?.().catch(() => {})
        void eventBus.emit("plugin:unloaded" as any, { name }, "plugin-manager")
      }
      this.records.delete(name)
      delete this.state.enabled[name]
      removed = true
    }
    if (removed) this.saveState()
  }

  private storageFor(record: PluginRecord): PluginStorage {
    // 同一条记录只建一份 storage（带内存缓存），避免插件上下文和页面端点各自持有一份
    // 缓存后互相覆盖写。卸载时清掉 record.storage 重建。
    if (record.storage) return record.storage
    const file = path.join(record.dir, ".storage.json")
    let cache: Record<string, any> = {}
    try {
      cache = JSON.parse(fs.readFileSync(file, "utf8"))
    } catch {}
    const flush = () => {
      try {
        fs.writeFileSync(file, JSON.stringify(cache, null, 2) + "\n", "utf8")
      } catch {}
    }
    const storage: PluginStorage = {
      get<T = any>(key: string, fallback?: T): T {
        return (cache[key] === undefined ? fallback : cache[key]) as T
      },
      set(key: string, value: any): void {
        cache[key] = value
        flush()
      },
      all(): Record<string, any> {
        return { ...cache }
      },
    }
    record.storage = storage
    return storage
  }

  private copyDir(src: string, dst: string): void {
    fs.mkdirSync(dst, { recursive: true })
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue
      const from = path.join(src, entry.name)
      const to = path.join(dst, entry.name)
      if (entry.isDirectory()) this.copyDir(from, to)
      else if (entry.isFile()) {
        try { fs.copyFileSync(from, to) } catch {}
      }
    }
  }

  /**
   * Bun 的 ESM 缓存只认文件路径，?v= 不会失效，改完插件点「重载」还是旧代码。
   * 这里每次加载都把插件目录复制到 plugins/.cache/<名字>-<时间戳>/ 再 import，
   * 路径是新的，模块缓存自然不会命中；插件原始目录保持不动。
   */
  private freshEntry(record: PluginRecord): string | null {
    const entryFile = this.entryOf(record.dir, record.manifest)
    if (!entryFile) return null
    const safe = record.name.replace(/[^\w.-]+/g, "_")
    const root = path.join(this.pluginsDir, ".cache")
    const stamp = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6)
    const target = path.join(root, safe + "-" + stamp)
    try {
      this.copyDir(record.dir, target)
    } catch {
      return entryFile // 复制失败就退回原路径，至少还能加载
    }
    try {
      const dirs = fs.readdirSync(root).filter((n) => n.startsWith(safe + "-")).sort().reverse()
      for (const old of dirs.slice(3)) fs.rmSync(path.join(root, old), { recursive: true, force: true })
    } catch {}
    return path.join(target, path.relative(record.dir, entryFile))
  }

  /** 页面声明：manifest.ui.pages / manifest.pages / ctx.pages.register 都归一化成同一种结构 */
  private normalizePage(dir: string, raw: any): PluginPage | null {
    if (!raw) return null
    if (typeof raw === "string") raw = { entry: raw }
    const entryRaw = String(raw.entry || raw.src || "").trim()
    if (!entryRaw) return null
    const full = path.resolve(dir, entryRaw)
    // 只允许插件目录内的文件，防目录穿越
    if (full !== dir && !full.startsWith(dir + path.sep)) return null
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null
    const rel = path.relative(dir, full).split(path.sep).join("/")
    const title = String(raw.title || raw.name || raw.id || "插件页面").trim()
    const id = (String(raw.id || raw.key || title).trim().replace(/[^\w\u4e00-\u9fa5-]+/g, "-").replace(/^-+|-+$/g, "") || "page").slice(0, 48)
    const position = Number.isFinite(Number(raw.position)) ? Number(raw.position) : undefined
    const page: PluginPage = { id, title, entry: rel }
    if (raw.icon) page.icon = String(raw.icon)
    if (raw.description) page.description = String(raw.description)
    if (position !== undefined) page.position = position
    const badge = raw.badge
    if (badge && typeof badge === "object" && typeof badge.tool === "string" && Array.isArray(badge.items) && badge.items.length) {
      page.badge = {
        tool: badge.tool,
        args: badge.args && typeof badge.args === "object" ? badge.args : undefined,
        title: badge.title ? String(badge.title) : undefined,
        items: badge.items
          .filter((it: any) => it && typeof it.path === "string")
          .map((it: any) => ({
            path: it.path,
            ...(it.format ? { format: it.format } : {}),
            ...(it.prefix ? { prefix: String(it.prefix) } : {}),
            ...(it.suffix ? { suffix: String(it.suffix) } : {}),
          })),
      }
    }
    return page
  }

  private manifestPages(record: PluginRecord): PluginPage[] {
    const ui: any = record.manifest.ui
    const direct: any = record.manifest.pages
    const raw: any[] = Array.isArray(ui) ? ui : Array.isArray(ui?.pages) ? ui.pages : Array.isArray(direct) ? direct : []
    const out: PluginPage[] = []
    for (const item of raw) {
      const page = this.normalizePage(record.dir, item)
      if (page) out.push(page)
    }
    return out
  }

  async loadOne(name: string): Promise<void> {
    const record = this.records.get(name)
    if (!record || record.loaded) return
    const entryFile = this.entryOf(record.dir, record.manifest)
    if (!entryFile) {
      record.error = "找不到入口文件"
      return
    }
    record.tools = []
    record.pages = []
    record.disposers = []
    record.error = undefined
    record.storage = undefined
    try {
      const fresh = this.freshEntry(record)
      const url = pathToFileURL(fresh || entryFile).href
      const mod: any = await import(url)
      const plugin: any = mod.default || mod
      const ctx: PluginContext = {
        name: record.name,
        dataDir: record.dir,
        tools: {
          register: (tool: PluginTool) => {
            if (!tool || !tool.name || typeof tool.execute !== "function") return
            record.tools = record.tools.filter((item) => item.name !== tool.name)
            record.tools.push(tool)
            record.disposers.push(() => {
              record.tools = record.tools.filter((item) => item.name !== tool.name)
            })
          },
        },
        pages: {
          register: (page: PluginPage | string) => {
            const normalized = this.normalizePage(record.dir, page)
            if (!normalized) return
            record.pages = record.pages.filter((item) => item.id !== normalized.id)
            record.pages.push(normalized)
          },
        },
        events: {
          onAny: (handler) => {
            const off = eventBus.onAny(handler)
            record.disposers.push(off)
            return off
          },
          emit: (eventName, data) => {
            void eventBus.emit(eventName as any, data, record.name)
          },
        },
        storage: this.storageFor(record),
        log: (...args: any[]) => console.log(`[Plugin:${record.name}]`, ...args),
      }
      // manifest 里声明的页面先注册，activate() 里 register 的同 id 页面会覆盖
      for (const page of this.manifestPages(record)) ctx.pages.register(page)
      if (typeof plugin === "function") {
        await plugin(ctx)
      } else if (plugin && typeof plugin.activate === "function") {
        await plugin.activate(ctx)
        record.instance = plugin
      } else {
        throw new Error("插件必须导出 activate(ctx) 或默认导出一个函数")
      }
      record.ctx = ctx
      record.loaded = true
      record.error = undefined
      void eventBus.emit("plugin:loaded" as any, { name: record.name }, "plugin-manager")
    } catch (e: any) {
      record.loaded = false
      record.error = String(e?.message || e)
      console.error(`[Plugin] ${record.name} 加载失败:`, e)
    }
  }

  async unloadOne(name: string): Promise<void> {
    const record = this.records.get(name)
    if (!record || !record.loaded) return
    try {
      if (record.instance && typeof record.instance.deactivate === "function") {
        await record.instance.deactivate()
      }
    } catch (e) {
      console.error(`[Plugin] ${name} deactivate 失败:`, e)
    }
    for (const dispose of record.disposers.splice(0)) {
      try {
        dispose()
      } catch {}
    }
    record.tools = []
    record.pages = []
    record.ctx = undefined
    record.storage = undefined
    record.instance = undefined
    record.loaded = false
    void eventBus.emit("plugin:unloaded" as any, { name }, "plugin-manager")
  }

  async loadAll(): Promise<void> {
    this.discover()
    for (const record of this.records.values()) {
      if (record.enabled) await this.loadOne(record.name)
    }
  }

  async setEnabled(name: string, enabled: boolean): Promise<boolean> {
    const record = this.records.get(name)
    if (!record) return false
    record.enabled = enabled
    this.state.enabled[name] = enabled
    this.saveState()
    if (enabled) await this.loadOne(name)
    else await this.unloadOne(name)
    return true
  }

  async reload(name: string): Promise<boolean> {
    const record = this.records.get(name)
    if (!record) return false
    await this.unloadOne(name)
    if (record.enabled) await this.loadOne(name)
    return true
  }

  list(): PluginInfo[] {
    this.discover() // 目录可能被手动删/加，先重新发现，避免列表和磁盘不一致
    return Array.from(this.records.values()).map((record) => ({
      name: record.name,
      version: record.manifest.version,
      description: record.manifest.description,
      author: record.manifest.author,
      enabled: record.enabled,
      loaded: record.loaded,
      error: record.error,
      tools: record.tools.map((tool) => tool.name),
      pages: record.pages.map((page) => ({
        id: page.id,
        title: page.title,
        entry: page.entry,
        ...(page.icon ? { icon: page.icon } : {}),
        ...(page.description ? { description: page.description } : {}),
        ...(page.badge ? { badge: page.badge } : {}),
      })),
      dir: record.dir,
    }))
  }

  getTools(): PluginTool[] {
    this.discover() // 删掉的插件工具立刻失效，不用重启
    const tools: PluginTool[] = []
    for (const record of this.records.values()) {
      if (record.loaded) tools.push(...record.tools)
    }
    return tools
  }

  /** 前端页面注册表：加载成功、且真有页面的插件才会出现 */
  getPages(): PluginPageInfo[] {
    this.discover() // 插件目录被增删时自动跟上，前端轮询这个接口就能实时挂/摘页面
    const out: PluginPageInfo[] = []
    for (const record of this.records.values()) {
      if (!record.loaded) continue
      for (const page of record.pages) {
        const url = "/plugin-assets/" + encodeURIComponent(record.name) + "/" + page.entry.split("/").map(encodeURIComponent).join("/")
        out.push({
          ...page,
          plugin: record.name,
          pluginName: record.manifest.description || record.name,
          key: `${record.name}:${page.id}`,
          url,
        })
      }
    }
    return out.sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.title.localeCompare(b.title, "zh"))
  }

  /** 取插件目录里的静态文件（页面模块用），带目录穿越保护 */
  resolveAsset(name: string, relPath: string): string | null {
    const record = this.records.get(name)
    if (!record) return null
    if (String(relPath).includes("\0")) return null
    const target = path.resolve(record.dir, String(relPath))
    if (target !== record.dir && !target.startsWith(record.dir + path.sep)) return null
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return null
    return target
  }

  /** 页面 / 外部直接调用插件的某个工具（绕过模型，走同一个实现） */
  async invokeTool(plugin: string, toolName: string, args: Record<string, any>): Promise<{ ok: boolean; result?: string; error?: string }> {
    const record = this.records.get(plugin)
    if (!record) return { ok: false, error: `插件不存在: ${plugin}` }
    if (!record.loaded) return { ok: false, error: `插件未运行: ${plugin}` }
    const tool = record.tools.find((item) => item.name === toolName)
    if (!tool) return { ok: false, error: `工具不存在: ${toolName}` }
    try {
      const ctx: PluginContext = record.ctx || {
        name: record.name,
        dataDir: record.dir,
        tools: { register: () => {} },
        pages: { register: () => {} },
        events: { onAny: () => () => {}, emit: () => {} },
        storage: this.storageFor(record),
        log: (...a: any[]) => console.log(`[Plugin:${record.name}]`, ...a),
      }
      const result = await tool.execute(args || {}, ctx)
      return { ok: true, result: String(result ?? "") }
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e) }
    }
  }

  /** 页面读写插件 storage（和插件工具共用同一份缓存） */
  readStorage(plugin: string): Record<string, any> | null {
    const record = this.records.get(plugin)
    if (!record) return null
    if (!record.storage) record.storage = this.storageFor(record)
    return record.storage.all()
  }

  writeStorage(plugin: string, key: string, value: any): boolean {
    const record = this.records.get(plugin)
    if (!record) return false
    if (!record.storage) record.storage = this.storageFor(record)
    record.storage.set(String(key || ""), value)
    return true
  }

  listCommands(): Array<{ name: string; description: string; plugin: string }> {
    const out: Array<{ name: string; description: string; plugin: string }> = []
    for (const record of this.records.values()) {
      if (!record.loaded) continue
      for (const tool of record.tools) out.push({ name: tool.name, description: tool.description, plugin: record.name })
    }
    return out
  }

  getDir(): string {
    return this.pluginsDir
  }

  async installFromDir(srcPath: string, name?: string): Promise<{ ok: boolean; error?: string; name?: string }> {
    const source = path.resolve(String(srcPath || "").trim())
    if (!source || !fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
      return { ok: false, error: "插件目录不存在" }
    }
    const base = String(name || path.basename(source)).replace(/[\\/:*?"<>|]/g, "").trim()
    if (!base) return { ok: false, error: "插件名不合法" }
    const target = path.join(this.pluginsDir, base)
    if (fs.existsSync(target)) return { ok: false, error: "同名插件已存在" }
    try {
      fs.cpSync(source, target, {
        recursive: true,
        filter: (file) => !file.includes(`${path.sep}node_modules${path.sep}`),
      })
    } catch (e: any) {
      return { ok: false, error: `复制失败: ${e?.message || e}` }
    }
    this.discover()
    const manifest = this.readManifest(target, base)
    this.state.enabled[manifest.name] = true
    this.saveState()
    await this.loadOne(manifest.name)
    return { ok: true, name: manifest.name }
  }

  async remove(name: string): Promise<boolean> {
    const record = this.records.get(name)
    if (!record) return false
    await this.unloadOne(name)
    try {
      fs.rmSync(record.dir, { recursive: true, force: true })
    } catch {
      return false
    }
    this.records.delete(name)
    delete this.state.enabled[name]
    this.saveState()
    return true
  }
}

export const pluginManager = new PluginManager()
