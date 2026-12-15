// 元 Web Server - HTTP API + 事件总线
import * as dotenv from "dotenv"
dotenv.config()

// 本进程启动时间：用于区分"子代理真的丢了"还是"服务刚重启导致任务被中断"
const SERVER_STARTED_AT = Date.now()

// 全局错误处理
process.on("uncaughtException", (error) => {
  console.error("[FATAL] Uncaught Exception:", error)
})
process.on("unhandledRejection", (reason) => {
  console.error("[FATAL] Unhandled Rejection:", reason)
})

import { idleText, isProgressEvent, shouldAbortIdle } from "./src/idle"
import { buildModelListState, describeModelFetch } from "./src/models-state"
import { eventBus } from "../core/events/src/event-bus"
import { issueManager } from "../features/issues/src/issue"
import { reviewManager } from "../features/review/src/review"
import { knowledgeManager, wikiManager } from "../features/wiki/src/wiki"
import { ClassifyEngine } from "../features/wiki/src/classify"
import { yuanTools, bindMemoryStore, contextBrief as yuanContextBrief, autoLearnFromTurn as yuanAutoLearnFromTurn, syncFromMemory as syncYuanFromMemory, maintenance as yuanMaintenance, maybeThink, forceThink, latestThought, dismissThought, getInitiative, setInitiative, recentMemoryTexts, getGraph as yuanGetGraph, getMood as yuanGetMood, recentThinking as yuanRecentThinking, updateTestingAwareness as yuanUpdateTestingAwareness, getTestingAwareness as yuanGetTestingAwareness, stripBom, applyRuleEdit, removeNodeByPageId } from "../features/yuan/src"
import { bookManager } from "../features/books/src/books"
import { splitPassages, searchPassages } from "../features/books/src/retrieve"
import { inboxManager } from "../features/inbox/src/inbox"
import { skillManager, defaultSkillRoots } from "../features/skills/src/skill"
import {
  browserOpen,
  browserSnapshot,
  browserClick,
  browserFill,
  browserPress,
  browserScroll,
  browserScreenshot,
  browserStatus,
  browserClose,
  setFrameListener,
  setPageWatcher,
  setDownloadWatcher,
  startScreencast,
  panelNewTab,
  panelSwitchTab,
  panelCloseTab,
  panelTabs,
  stopScreencast,
  panelNavigate,
  panelUrl,
  dispatchClick,
  dispatchScroll,
  dispatchKey,
  dispatchText,
  panelGoBack,
  panelGoForward,
  panelReload,
  panelStop,
  panelInsertText,
  panelSetZoom,
} from "../features/browser/src/index"
import { subAgentManager } from "../features/subagent/src/subagent"
import { saveSpec, listSpecs, readSpec } from "../features/spec/src"
import { MemoryStore, MemoryModuleManager, Consolidator, DreamEngine, syncWikiDirectory, executeMemoryTool, executeMemoryRecall, type MemoryConfig } from "../features/memory/src"
import { autopilot } from "../features/automation/src/autopilot"
import { startScheduler, listJobs, saveJob, deleteJob, toggleJob, runJob, listHosts, saveHost, deleteHost, testHost, syncToSystem, removeFromSystem, recentRuns } from "../features/scheduler/src"
import { SyncEngine, SyncStore, type SyncConfig } from "../features/sync/src"
import { startLogin, pollLogin } from "../features/sync/src"
import {
  BACKUP_SCOPES,
  createBackup,
  defaultBackupDir,
  deleteBackup,
  listBackups,
  restoreBackup,
} from "../features/sync/src"
import { executeTool as builtinExecute, type ToolContext } from "../core/tools/src/builtin"
import { pluginManager } from "../extensions/plugins/src/index"
import { mcpManager } from "../extensions/mcp/src/index"
import { MCP_CATALOG, catalogServerName } from "../extensions/mcp/catalog"
import { OpenAIProvider } from "../core/llm/src/providers/openai"
import { SessionStore, newPartID, type Session } from "../core/session/src"
import { createKernelRouter } from "../core/server/src"
import { extractOfficeText, extractBookText, stripHtml } from "./office-extract"
import { runAgent } from "../core/agent/src/loop"
import { loadAgentRegistry, type AgentDefinition } from "../core/agent/src/definition"
import { listKernelTools, type KernelTool, type KernelToolContext } from "../core/tools/src/kernel-tools"
import { computerTool } from "../features/computer/src/index"
import { programTool } from "../features/computer/src/program"
import { PermissionManager, type PermissionRequest, type Rule } from "../core/permission/src"
import { SnapshotStore } from "../core/snapshot/src"
import { getDataPaths, ensureDataDirs, migrateLegacyData, buildDataPaths } from "../core/data/src/paths"
import { AcpManager, decidePermission, maskKey, type AcpEvent, type AcpPermMode } from "../extensions/acp/src"
import { detectQuestion, formatAskReport, permTarget, type AcpAsk } from "../extensions/acp/src"
import { catalogById, catalogEntryToConfig, listCatalog } from "../extensions/acp/src"

// 附件真实绝对路径：优先用上传返回 url 的 p 参数（相对 PROJECTS_DIR 的逻辑路径，junction 安全），
// 回退到工作目录拼接。避免 session.directory 与上传目录不一致导致误报"文件已被清理"。
function attachmentAbs(a: any, fallbackRoot?: string): string {
  const urlP = /[?&]p=([^&]+)/.exec(String(a?.url || ""))
  if (urlP) {
    try {
      const rel = decodeURIComponent(urlP[1]).replace(/^[/\\]+/, "")
      const abs = path.resolve(PROJECTS_DIR, rel)
      if (abs === PROJECTS_DIR || abs.startsWith(PROJECTS_DIR + path.sep)) return abs
    } catch {}
  }
  const rp = String(a?.path || "")
  if (rp && fallbackRoot) {
    try {
      const abs = path.resolve(fallbackRoot, rp)
      if (fs.existsSync(abs)) return abs
    } catch {}
  }
  return ""
}

// 自动分类：按规则给页面补标签/设类型（新建与更新时调用，tags 模式只补标签不覆盖类型）
async function autoClassifyPage(page: any, onlyTags = false): Promise<void> {
  if (!page?.id) return
  try {
    const content = String(page.content || "")
    const result = await classifyEngine.classify(page.title || "", content, page.kind || "wiki")
    if (!result.changed) return
    const merged = Array.from(new Set([...(page.tags || []), ...result.tagsAdded]))
    knowledgeManager.updatePage(page.id, content, "自动分类", {
      kind: !onlyTags ? result.kind : undefined,
      tags: merged,
    })
  } catch {}
}
import * as fs from "fs"
import * as path from "path"
import * as os from "os"
import { spawn } from "bun-pty"
import { WebSocketServer } from "ws"
import { randomBytes } from "crypto"

// 主代理（调度者）不允许直接调用的执行类工具——这些必须由子代理完成。
// 提示词已明令禁止，此处为服务端硬拦截。
const ORCHESTRATOR_FORBIDDEN = new Set(["bash", "write_file", "execute_code"])

// 运行模式（前端 pill 切换）：代理回答（主代理调度，默认）/ 直接回答（不派子代理）
const AGENT_MODES = new Set(["orchestrator", "direct", "plan"])

const PORT = Number(process.env.PORT) || 3001
// 桌面壳用：设置了 YUAN_IDLE_EXIT（毫秒）后，若这么久没有任何页面心跳就自己退出。
// 这样关掉应用窗口，服务跟着收掉；不设这个变量（源码/开发方式）就不受影响。
const IDLE_EXIT_MS = Math.max(0, Number(process.env.YUAN_IDLE_EXIT || 0) || 0)
let lastPageAliveAt = Date.now()
const CONFIG_FILE = path.join(import.meta.dir, "../../.yuan-config.json")
const PROJECT_ROOT = path.resolve(import.meta.dir, "../..")
const LOG_FILE = path.join(import.meta.dir, "server.file.log")

// ===== 网盘同步 =====
// 同步事件推给前端（设置页 / 手机端），SSE 长连接。
const syncListeners = new Set<(event: any) => void>()
function broadcastSync(event: any) {
  for (const send of syncListeners) {
    try {
      send(event)
    } catch {}
  }
}
const syncEngine = new SyncEngine({
  port: PORT,
  onEvent: broadcastSync,
})
const syncStore = new SyncStore()

/** 配置对外展示时只给「哪些字段已填」，不把凭据原文送到前端/局域网 */
function publicSyncConfig(cfg: SyncConfig): any {
  const configured: Record<string, Record<string, boolean>> = {}
  for (const [provider, fields] of Object.entries(cfg.credentials || {})) {
    configured[provider] = {}
    for (const key of Object.keys(fields || {})) configured[provider][key] = true
  }
  const clone: any = { ...cfg }
  delete clone.credentials
  clone.configured = configured
  return clone
}

// ===== WebSocket 鉴权 =====
// 两个 WS（终端 3002 / 内置浏览器 3003）默认只绑本机回环；确需局域网访问就显式设 YUAN_WS_HOST=0.0.0.0。
const WS_HOST = process.env.YUAN_WS_HOST || "127.0.0.1"
const WS_TOKEN_FILE = path.join(PROJECT_ROOT, ".yuan", "ws-token")
function loadOrCreateWsToken(): string {
  try {
    const existing = fs.readFileSync(WS_TOKEN_FILE, "utf8").trim()
    if (existing) return existing
  } catch {}
  const token = randomBytes(32).toString("hex")
  try {
    fs.mkdirSync(path.dirname(WS_TOKEN_FILE), { recursive: true })
    fs.writeFileSync(WS_TOKEN_FILE, token, { mode: 0o600 })
  } catch {}
  return token
}
const WS_TOKEN = loadOrCreateWsToken()
function wsTokenOk(req: any): boolean {
  try {
    const url = new URL(String(req.url || "/"), "http://localhost")
    const query = url.searchParams.get("token")
    const proto = req.headers?.["sec-websocket-protocol"]
    return query === WS_TOKEN || proto === WS_TOKEN
  } catch {
    return false
  }
}

// 统一数据目录：所有用户数据（知识库/书架/记忆/会话/图谱/任务/子代理）都在这里。
// 路径优先级：YUAN_DATA_DIR 环境变量 > .yuan-config.json 的 dataDir > <项目根>/data。
const DATA = getDataPaths()
ensureDataDirs(DATA)
for (const line of migrateLegacyData(DATA)) logLine(`[Data] 已迁移 ${line}`)
logLine(`[Data] 数据目录：${DATA.root}`)

// ===== 浏览器书签：存 <数据目录>/browser/bookmarks.json，支持导入 Netscape 书签 HTML（Chrome/Edge 导出格式）=====
interface BrowserBookmark {
  id: string
  title: string
  url: string
  folder: string
  addedAt: number
  source: string
}
const BOOKMARKS_FILE = path.join(DATA.root, "browser", "bookmarks.json")
function loadBookmarkStore(): BrowserBookmark[] {
  try {
    const raw = fs.readFileSync(BOOKMARKS_FILE, "utf8")
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr.filter((x) => x && x.url) : []
  } catch {
    return []
  }
}
function saveBookmarkStore(list: BrowserBookmark[]) {
  fs.mkdirSync(path.dirname(BOOKMARKS_FILE), { recursive: true })
  fs.writeFileSync(BOOKMARKS_FILE, JSON.stringify(list, null, 2), "utf8")
}
function listBrowserBookmarks(): BrowserBookmark[] {
  return loadBookmarkStore()
}
function removeBrowserBookmark(id: string) {
  const list = loadBookmarkStore()
  const next = list.filter((x) => x.id !== id)
  saveBookmarkStore(next)
}
// 解析 Netscape 书签 HTML（Chrome/Edge「导出书签」的标准格式），也接受零散的 <a href> 片段
function importBrowserBookmarks(html: string, source: string): { ok: boolean; imported: number; total: number; error?: string } {  const text = String(html || "")
  const list = loadBookmarkStore()
  const known = new Set(list.map((x) => x.url))
  let imported = 0
  // 目录深度：解析 H3（文件夹名）出现顺序，简化为「最近一个 H3 的文本」作为 folder
  let folder = ""
  // 统一用逐段扫描：先按 <DT> 行切，能同时兼容标准导出与片段
  const lines = text.split(/<DT>/i)
  for (const line of lines) {
    const h3 = line.match(/<h3[^>]*>([^<]*)<\/h3>/i)
    if (h3) { folder = h3[1].trim().slice(0, 60); continue }
    const a = line.match(/<a\s+href="([^"]+)"[^>]*>([^<]*)<\/a>/i)
    if (!a) continue
    const url = a[1].trim()
    if (!/^https?:\/\//i.test(url)) continue
    const addMatch = line.match(/add_date="(\d+)"/i)
    const title = (a[2] || "").trim().slice(0, 120) || url.replace(/^https?:\/\//, "").split("/")[0]
    if (known.has(url)) continue
    known.add(url)
    list.push({
      id: "bm_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8),
      title,
      url,
      folder,
      addedAt: addMatch ? Number(addMatch[1]) * 1000 : Date.now(),
      source,
    })
    imported++
  }
  if (imported) saveBookmarkStore(list)
  return { ok: true, imported, total: list.length }
}

// ===== 一键导入：直接读本机 Edge/Chrome/Brave 等的书签文件（Chromium 系存本地 JSON）=====
// Chrome 书签 JSON 结构：roots.bookmark_bar / other / synced，children 递归，type==='url' 的是书签。
interface LocalBmSource {
  browser: string
  profile: string
  path: string
  count: number // 预估书签数
}
function chromiumBookmarksFile(userDataDir: string): string | null {
  try {
    // 「Bookmarks」是当前文件；「Bookmarks.bak」是备份。带锁的浏览器也在写它，但读没问题。
    const f = path.join(userDataDir, "Default", "Bookmarks")
    if (fs.existsSync(f)) return f
    // 多 Profile：挑书签最多的那个
    let best: string | null = null
    let bestCount = -1
    for (const dir of fs.readdirSync(userDataDir)) {
      if (!/^Profile \d+$/.test(dir)) continue
      const cand = path.join(userDataDir, dir, "Bookmarks")
      if (!fs.existsSync(cand)) continue
      const n = countChromiumBookmarks(JSON.parse(fs.readFileSync(cand, "utf8")))
      if (n > bestCount) { best = cand; bestCount = n }
    }
    return best
  } catch {
    return null
  }
}
function countChromiumBookmarks(json: any): number {
  let n = 0
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return
    if (node.type === "url") n++
    if (Array.isArray(node.children)) node.children.forEach(walk)
  }
  const roots = json?.roots || {}
  Object.values(roots).forEach(walk)
  return n
}
function detectLocalBrowsers(): LocalBmSource[] {
  const out: LocalBmSource[] = []
  const local = process.env.LOCALAPPDATA || ""
  const roaming = process.env.APPDATA || ""
  if (!local) return out
  const candidates: Array<{ browser: string; dir: string }> = [
    { browser: "Edge", dir: path.join(local, "Microsoft", "Edge", "User Data") },
    { browser: "Chrome", dir: path.join(local, "Google", "Chrome", "User Data") },
    { browser: "Brave", dir: path.join(local, "BraveSoftware", "Brave-Browser", "User Data") },
    { browser: "Vivaldi", dir: path.join(local, "Vivaldi", "User Data") },
    { browser: "Chromium", dir: path.join(local, "Chromium", "User Data") },
  ]
  if (roaming) candidates.push({ browser: "Firefox", dir: path.join(roaming, "Mozilla", "Firefox") })
  for (const c of candidates) {
    try {
      if (c.browser === "Firefox") {
        // Firefox：profiles.ini + places.sqlite（需要 better-sqlite3，先只做「检测到」）
        if (fs.existsSync(c.dir)) out.push({ browser: c.browser, profile: "", path: c.dir, count: 0 })
        continue
      }
      if (!fs.existsSync(c.dir)) continue
      const f = chromiumBookmarksFile(c.dir)
      if (!f) continue
      const count = countChromiumBookmarks(JSON.parse(fs.readFileSync(f, "utf8")))
      out.push({ browser: c.browser, profile: path.basename(path.dirname(f)), path: f, count })
    } catch {}
  }
  return out
}
function importFromChromiumBookmarksFile(file: string, browserName: string): { imported: number } {
  const json = JSON.parse(fs.readFileSync(file, "utf8"))
  const list = loadBookmarkStore()
  const known = new Set(list.map((x) => x.url))
  let imported = 0
  const walk = (node: any, folder: string) => {
    if (!node || typeof node !== "object") return
    if (node.type === "url" && typeof node.url === "string" && /^https?:\/\//i.test(node.url)) {
      const url = node.url.trim()
      if (!known.has(url)) {
        known.add(url)
        list.push({
          id: "bm_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8),
          title: String(node.name || "").trim().slice(0, 120) || url.replace(/^https?:\/\//, "").split("/")[0],
          url,
          folder: folder ? String(folder).slice(0, 60) : "",
          addedAt: typeof node.date_added === "number" ? Math.round(node.date_added / 1000) - 11644473600000 : Date.now(),
          source: browserName,
        })
        imported++
      }
    }
    if (Array.isArray(node.children)) {
      const nextFolder = node.type === "folder" && node.name ? String(node.name).slice(0, 60) : folder
      node.children.forEach((ch: any) => walk(ch, nextFolder))
    }
  }
  Object.entries(json?.roots || {}).forEach(([rootName, root]) => {
    const folder = rootName === "bookmark_bar" ? "" : rootName === "other" ? "其他书签" : rootName
    walk(root, folder)
  })
  if (imported) saveBookmarkStore(list)
  return { imported }
}

// ===== 外部 AI（ACP）：把 opencode 这类 agent 接进来开小窗口 =====
// 配置（本机装了哪些 AI）在项目内 .yuan/acp.json；会话记录在数据目录 acp/sessions/。
const ACP_CONFIG_FILE = path.join(PROJECT_ROOT, ".yuan", "acp.json")
const acpManager = new AcpManager(ACP_CONFIG_FILE, DATA.root)

interface AcpSessionRecord {
  id: string
  agent: string
  cwd: string
  remoteSessionId: string
  createdAt: number
  events: any[]
}

const acpSessions = new Map<string, AcpSessionRecord>()
// 每个会话的权限档：trust = 完全信任（外部 AI 要动手就放行）；readonly = 只读（写/执行挡回）。默认完全信任
const acpPermModes = new Map<string, AcpPermMode>()
// 元派出去的活这轮要不要自动放行权限（acp_ask 的 approve，默认 true）。
// 档位管「放行写还是只放行读」，这个管「这轮要不要自动放行」。
const acpTaskApprove = new Map<string, boolean>()
const acpFile = (id: string) => path.join(DATA.acp.sessions, `${id}.jsonl`)
const acpListeners = new Map<string, Set<(entry: any) => void>>()
// 事件序号：界面靠它去重（连接重放 + 实时推送可能各来一次）
let acpSeq = 0

function acpRecord(id: string, entry: any): void {
  const session = acpSessions.get(id)
  if (!session) return
  const row = { ts: Date.now(), seq: ++acpSeq, ...entry }
  session.events.push(row)
  try { fs.appendFileSync(acpFile(id), JSON.stringify(row) + "\n", "utf8") } catch {}
  const listeners = acpListeners.get(id)
  if (listeners) for (const send of listeners) { try { send(row) } catch {} }
}

function acpLoadSessions(): void {
  try {
    if (!fs.existsSync(DATA.acp.sessions)) return
    for (const name of fs.readdirSync(DATA.acp.sessions)) {
      if (!name.endsWith(".jsonl")) continue
      const id = name.slice(0, -6)
      const events: any[] = []
      for (const line of fs.readFileSync(path.join(DATA.acp.sessions, name), "utf8").split("\n")) {
        if (!line.trim()) continue
        try { events.push(JSON.parse(line)) } catch {}
      }
      // 老文件没有 seq，补一个，免得界面去重失效
      events.forEach((e) => {
        if (typeof e.seq !== "number") e.seq = ++acpSeq
      })
      const first = events[0] || {}
      acpSessions.set(id, {
        id,
        agent: String(first.agent || ""),
        cwd: String(first.cwd || ""),
        remoteSessionId: String(first.remoteSessionId || ""),
        createdAt: Number(first.createdAt || 0),
        events,
      })
      // 权限档跟着会话走：重放老会话时也记得主人定的档
      const lastMode = [...events].reverse().find((e) => e.type === "mode")
      if (lastMode && (lastMode.mode === "trust" || lastMode.mode === "readonly")) acpPermModes.set(id, lastMode.mode)
      // 工具名也一起恢复（只读档判读写要用）
      const names = new Map<string, string>()
      for (const e of events) {
        if ((e.type === "tool" || e.type === "tool-update") && e.toolCallId && e.title && !names.has(e.toolCallId)) {
          names.set(String(e.toolCallId), String(e.title))
        }
      }
      if (names.size) acpToolNames.set(id, names)
    }
  } catch {}
}

function acpDescribe(id: string) {
  const s = acpSessions.get(id)
  if (!s) return null
  return { id: s.id, agent: s.agent, cwd: s.cwd, remoteSessionId: s.remoteSessionId, createdAt: s.createdAt, mode: acpPermModes.get(s.id) || "trust", status: acpManager.get(id)?.currentStatus || "closed" }
}

// 每个会话里 toolCallId → 工具名（opencode 的 write 权限请求 rawInput 和 read 一样，
// 只能靠权限请求之前那条 tool-update 的 title 分辨读写）
const acpToolNames = new Map<string, Map<string, string>>()

// 元派活时通知前端：自动把协作窗弹出来，主人不用去找
type AcpUiListener = (payload: any) => void
const acpUiListeners = new Set<AcpUiListener>()
function acpNotifyUi(payload: any): void {
  for (const fn of acpUiListeners) { try { fn(payload) } catch {} }
}

function acpRememberToolName(id: string, toolCallId: string, title: string): void {
  if (!toolCallId || !title) return
  let m = acpToolNames.get(id)
  if (!m) { m = new Map(); acpToolNames.set(id, m) }
  if (!m.has(toolCallId)) m.set(toolCallId, title)
}

/** 事件处理结果：给元派活那条路用的「它问了我什么、我怎么答的」 */
type AcpHandled =
  | { kind: "perm"; ask: AcpAsk }
  | { kind: "done"; stopReason: string }
  | undefined

/** 把 ACP 客户端事件翻成会话记录条目；顺带把「问→答」带回去给元 */
function acpHandleEvent(id: string, event: AcpEvent): AcpHandled {
  const session = acpSessions.get(id)
  if (!session) return undefined
  if (event.type === "update") {
    const u = event.update
    // 第一条 title 是工具名（read/write/bash…），后续 update 才是路径/命令
    if ((u.kind === "tool" || u.kind === "tool-update") && u.toolCallId) acpRememberToolName(id, u.toolCallId, String(u.title || ""))
    acpRecord(id, { type: u.kind, text: u.text, title: u.title, status: u.status, toolCallId: u.toolCallId, entries: u.entries })
  } else if (event.type === "permission") {
    const options = event.options.map((o) => ({ optionId: o.optionId, name: o.name, kind: o.kind }))
    // 按主人定的档位自己回，不再弹按钮问主人
    const mode = acpPermModes.get(id) || "trust"
    const toolName = event.toolCallId ? acpToolNames.get(id)?.get(event.toolCallId) || "" : ""
    let decision = decidePermission(mode, event.toolCall, options, toolName)
    // 元这轮明确说了不自动放行（acp_ask approve:false）：一律挡
    if (acpTaskApprove.get(id) === false) {
      const reject = options.find((o) => String(o.kind || "").startsWith("reject")) || null
      decision = { action: "reject", optionId: reject?.optionId ?? null, reason: "元这轮交代了不自动放行" }
    }
    acpManager.respondPermission(id, decision.optionId)
    const target = permTarget(event.toolCall, toolName)
    acpRecord(id, { type: "perm", tool: toolName || "?", target, mode, action: decision.action, reason: decision.reason, toolCallId: event.toolCallId || "" })
    return {
      kind: "perm",
      ask: { tool: toolName || "外部 AI", target, action: decision.action, reason: decision.reason },
    }
  } else if (event.type === "done") {
    acpRecord(id, { type: "done", stopReason: event.stopReason })
    return { kind: "done", stopReason: event.stopReason }
  } else if (event.type === "error") {
    acpRecord(id, { type: "error", message: event.message })
  }
  return undefined
}

acpLoadSessions()

// 元派出去、还开着的会话：元要读它的回复，再针对性地派下一个活
interface AcpTaskSession {
  id: string
  agent: string
  cwd: string
  lastUsed: number
  timer: ReturnType<typeof setTimeout>
}
const acpTaskSessions = new Map<string, AcpTaskSession>()
const ACP_TASK_IDLE_MS = 120 * 60 * 1000
// 单条消息最多等这么久：大项目的一步（写一批文件/跑构建）本来就慢，
// 3 分钟会把正常干活判成失败。元可以按步传 timeoutMs，最长 1 小时。
const ACP_TASK_TIMEOUT_MS = 10 * 60_000
const ACP_TASK_TIMEOUT_MAX_MS = 60 * 60_000
const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function touchAcpTaskSession(id: string, agent: string, cwd: string): void {
  const prev = acpTaskSessions.get(id)
  if (prev) clearTimeout(prev.timer)
  const timer = setTimeout(() => {
    acpTaskSessions.delete(id)
    acpManager.stop(id)
    logLine(`[ACP] 派活会话闲置 ${Math.round(ACP_TASK_IDLE_MS / 60000)} 分钟，已关闭（${id}）`)
  }, ACP_TASK_IDLE_MS)
  timer.unref?.()
  acpTaskSessions.set(id, { id, agent, cwd, lastUsed: Date.now(), timer })
}

function closeAcpTaskSession(id: string): void {
  const prev = acpTaskSessions.get(id)
  if (prev) clearTimeout(prev.timer)
  acpTaskSessions.delete(id)
  acpPermModes.delete(id)
  acpToolNames.delete(id)
  acpTaskApprove.delete(id)
  acpManager.stop(id)
  // 协作窗里也不留这条（跟手动关会话一个待遇）
  acpSessions.delete(id)
  try { fs.rmSync(acpFile(id), { force: true }) } catch {}
}

/** 元派的活也要出现在「协作」窗里：把会话登记进 acpSessions，事件走同一套记录 */
function registerTaskSession(rec: { id: string; agent: string; cwd: string; remoteSessionId: string; createdAt: number }): void {
  acpSessions.set(rec.id, { id: rec.id, agent: rec.agent, cwd: rec.cwd, remoteSessionId: rec.remoteSessionId, createdAt: rec.createdAt, events: [] })
  acpRecord(rec.id, { type: "meta", agent: rec.agent, cwd: rec.cwd, remoteSessionId: rec.remoteSessionId, createdAt: rec.createdAt })
}

/**
 * 让元把一件活派给外部 AI（如 opencode）：开会话 → 发消息 → 收正文 → 会话留着。
 * 传 opts.session 就接着那个会话问（它记得上文）；不传就开新的。
 * 它请求权限时元按档位自己回（在受控工作目录里干活），并把「问→答」带回去。
 */
// 新会话的「有来有回」规矩：让外部 AI 关键不确定时停下来问元，别自己猜着改。
const ACP_ASK_RULES =
  `——跟元协作的规矩：\n` +
  `- 遇到关键不确定（要删或覆盖已有文件、要装依赖、有多种合理理解、要跑有副作用的命令）就停下来问元：写清「你打算干什么 + 需要元决定什么」，等元回答再继续。\n` +
  `- 其它时候自己拿主意，别事事都问；这一轮该做的做完。\n` +
  `- 权限由元按档位自动放行，你要问的是判断题，不是「能不能写」。`
async function acpRunTask(
  agentName: string,
  task: string,
  cwd: string,
  opts?: { timeoutMs?: number; approve?: boolean; session?: string; signal?: AbortSignal; onProgress?: (text: string) => void },
): Promise<{ ok: boolean; text: string; error?: string; ms: number; session?: string; asks: AcpAsk[]; waiting: boolean }> {
  const started = Date.now()
  const chunks: string[] = []
  const tools: string[] = []
  const asks: AcpAsk[] = []
  let stopReason = "end_turn"
  let done = false
  let lastError = ""
  const approve = opts?.approve !== false

  let sessionId = ""
  let agent = agentName
  let cwdUsed = cwd

  // 实时进度：只推给聊天流那一行，不新增步骤；顺便给前端看门狗续命，
  // 否则长任务会被当成「工具执行时间过长」杀掉。
  let lastProgressText = ""
  let lastProgressAt = 0
  const pushProgress = (text: string, force = false): void => {
    const now = Date.now()
    if (!force) {
      if (now - lastProgressAt < 2000) return
      if (text === lastProgressText) return
    }
    lastProgressText = text
    lastProgressAt = now
    try { opts?.onProgress?.(text) } catch {}
  }
  // 外部 AI 闷头跑（构建/长命令）时没有任何更新，也要定时报个平安
  const tick = setInterval(() => {
    pushProgress(`还在跑（${Math.round((Date.now() - started) / 1000)}s）`, true)
  }, 30_000)
  tick.unref?.()

  // 主人的新消息把这一轮顶掉时，外部 AI 也得真停：发 session/cancel
  let aborted = false
  // 这一轮结束后，start 时挂上的那个常驻监听要装死，
  // 否则下一轮续问的事件会被上一轮的旧闭包也收一遍（往旧消息里写进度）。
  let finished = false
  const onAbort = (): void => {
    if (aborted) return
    aborted = true
    try { acpManager.cancel(sessionId) } catch {}
  }

  // 权限由 acpHandleEvent 按档位统一回（它顺带把「问→答」记进协作窗），
  // collect 只负责把它的决定收进 asks，给元看。
  const collect = (event: AcpEvent, handled?: AcpHandled): void => {
    if (event.type === "update") {
      const u = event.update
      if (u.kind === "text" && u.text) {
        chunks.push(u.text)
        pushProgress("它在写结论…")
      } else if (u.kind === "tool" && u.title && !tools.includes(u.title)) {
        tools.push(u.title)
        pushProgress(`在「${u.title}」`)
      } else if ((u.kind === "tool" || u.kind === "tool-update") && u.title) {
        pushProgress(`在「${u.title}」`)
      } else if (u.kind === "thought" && u.text) {
        pushProgress("它在想…")
      }
    } else if (event.type === "permission") {
      if (handled?.kind === "perm") {
        asks.push(handled.ask)
        pushProgress(handled.ask.action === "allow" ? `放行它的「${handled.ask.tool}」` : `挡回它的「${handled.ask.tool}」`)
      } else {
        pushProgress("它在要权限…")
      }
    } else if (event.type === "error") {
      lastError = event.message
    } else if (event.type === "done") {
      done = true
      if (handled?.kind === "done") stopReason = handled.stopReason
    }
  }

  let off: () => void = () => {}
  if (opts?.session) {
    const rec = acpTaskSessions.get(opts.session)
    const client = acpManager.get(opts.session)
    if (!rec || !client || client.currentStatus === "closed") {
      closeAcpTaskSession(opts.session)
      return { ok: false, text: "", error: "这个派活会话已经关了，重新 acp_ask 开一个（别传 session）", ms: 0, asks: [], waiting: false }
    }
    sessionId = rec.id
    agent = rec.agent
    cwdUsed = rec.cwd
    acpTaskApprove.set(sessionId, approve)
    // 续问也实时推到协作窗
    off = acpManager.listen(sessionId, (event) => { collect(event, acpHandleEvent(sessionId, event)) })
    acpNotifyUi({ type: "acp", action: "open", id: sessionId, agent, cwd: cwdUsed })
  } else {
    // 派活预检（参考 Oleafly readiness）：agent 没配完整 LLM 时直接返回明确原因，
    // 不 spawn、不干等超时——原来会卡在 session/prompt 超时，元看不到「没配 API」
    const authState = await acpManager.getAgentAuthState(agentName)
    if (authState === "none" || authState === "auth_required") {
      return {
        ok: false,
        text: "",
        error: `${agentName} 还没配完整 LLM（配置状态：${authState === "none" ? "完全没配" : "只配了部分关键项"}），派活会卡在模型超时。先去 设置 → 外部 AI 给「${agentName}」填 Provider / 模型 / Base URL / 密钥 就恢复。`,
        ms: Date.now() - started,
        asks: [],
        waiting: false,
      }
    }
    try {
      const s = await acpManager.start(
        agentName,
        cwd,
        (_id, event) => { if (!finished) collect(event, acpHandleEvent(_id, event)) },
        opts?.timeoutMs || ACP_TASK_TIMEOUT_MS,
      )
      sessionId = s.id
      agent = s.agent
      cwdUsed = s.cwd
      acpTaskApprove.set(sessionId, approve)
      registerTaskSession(s)
      logLine(`[ACP] 元派活给 ${agent}（${sessionId}，cwd=${cwdUsed}）`)
      // 只在输入框上方亮药丸，不自动弹大窗
      acpNotifyUi({ type: "acp", action: "open", id: sessionId, agent, cwd: cwdUsed })
    } catch (e: any) {
      return { ok: false, text: "", error: String(e?.message || e), ms: Date.now() - started, asks: [], waiting: false }
    }
  }

  const body = () => chunks.join("").trim()
  // 正文要等它说完才算得出「是不是在等你」，所以做成函数，用的时候再算
  const questionOf = () => detectQuestion(body())
  // signal 可能已经在跑之前断了（主人刚发了新消息）
  if (opts?.signal) {
    if (opts.signal.aborted) onAbort()
    else opts.signal.addEventListener("abort", onAbort, { once: true })
  }
  try {
    // 元派出去的问题也记进协作窗（主人能在副窗口里看到这轮派了什么活）
    acpRecord(sessionId, { type: "prompt", text: task, from: "yuan" })
    // 新会话先说清「有来有回」的规矩：关键不确定就停下来问元，别猜着改。
    // 续问不重复塞，免得每轮都占正文。
    const sent = opts?.session ? task : `${task}\n\n${ACP_ASK_RULES}`
    await acpManager.prompt(sessionId, sent)
    // 正文可能比 done 通知晚到一点，给个短宽限
    const deadline = Date.now() + 2000
    while (!done && Date.now() < deadline) await sleepMs(100)
    if (aborted && !done) {
      return { ok: false, text: body(), error: "已随新任务中断", ms: Date.now() - started, session: sessionId, asks, waiting: questionOf().waiting }
    }
    // 药丸从「使唤中」变「干完了」，几秒后自己回落
    pushProgress(`干完了（${Math.round((Date.now() - started) / 1000)}s）`, true)
    acpNotifyUi({ type: "acp", action: "done", id: sessionId, agent })
    const question = questionOf()
    // 它正文里提出、在等元回答的问句也记进协作窗（留痕，元能回看）
    if (question.waiting) acpRecord(sessionId, { type: "question", text: question.lastLine, from: "external" })
    touchAcpTaskSession(sessionId, agent, cwdUsed)
    return {
      ok: true,
      text: formatAskReport({ body: body(), tools, asks, question, stopReason }),
      ms: Date.now() - started,
      session: sessionId,
      asks,
      waiting: question.waiting,
    }
  } catch (e: any) {
    return {
      ok: false,
      text: body(),
      error: String(e?.message || e) + (lastError ? `；${lastError}` : ""),
      ms: Date.now() - started,
      session: sessionId,
      asks,
      waiting: questionOf().waiting,
    }
  } finally {
    finished = true
    off()
    clearInterval(tick)
    if (opts?.signal) opts.signal.removeEventListener("abort", onAbort)
  }
}


// ===== 后台项目：元自己盯着外部 AI 把整个项目干完，主人可以走开 =====
// 做法：给元开一个独立的后台会话（自己的内核循环），它按「大项目」那套规则
// 自己拆、自己派、自己验收，一路干到完成。主聊天不被占用，主人可以发别的消息。
interface AcpProject {
  id: string
  agent: string
  cwd: string
  goal: string
  status: "running" | "done" | "failed" | "stopped"
  sessionId: string
  startedAt: number
  lastUpdate: number
  log: string[]
  controller: AbortController
  pendingSteer: string
  notify: (payload: any) => void
}

const acpProjects = new Map<string, AcpProject>()
let acpProjectSeq = 0

function acpProjectBroadcast(payload: any): void {
  acpNotifyUi({ type: "acp_project", ...payload })
}

function acpProjectSay(p: AcpProject, text: string): void {
  const line = String(text || "").trim()
  if (!line) return
  p.log.push(line)
  if (p.log.length > 200) p.log.splice(0, p.log.length - 200)
  p.lastUpdate = Date.now()
  p.notify({ action: "progress", id: p.id, status: p.status, text: line, log: p.log.slice(-20) })
}

const ACP_PROJECT_PROMPT = (goal: string, cwd: string): string =>
  `你接了一个后台项目，主人不在线，全程由你决定，不要问主人。\n` +
  `目标：${goal}\n工作目录：${cwd}\n\n` +
  `干法：自己拆成能验收的小步，一步一步用 acp_ask 派给外部 AI（opencode）；每步读它的回复、真去验收（它说改了什么就去看那个文件，该跑就跑），不合格就派回去改，合格了再下一步；不到完成标准不停。\n` +
  `它问我（返回里「它问了我什么」有内容、或「它在等你」为真）就自己按目标和档位答它，顺带提一条明确要求，带 session 接着派；这一来一回不算停，更不算问主人。\n` +
  `每步在正文里一句话汇报。全部做完后自检一遍（该跑的构建/测试跑一遍），再给一份简短收尾：做了什么、验了什么、还有什么没做成。\n` +
  `acp_ask 的 timeoutMs 可以给到 3600000；中间卡住就换方法，别停着等，也别问主人。\n` +
  `干完记得 acp_stop 收掉派活会话。`

function acpProjectFinish(p: AcpProject, status: AcpProject["status"]): void {
  if (p.status !== "running") return
  p.status = status
  p.lastUpdate = Date.now()
  p.notify({ action: status === "done" ? "done" : "failed", id: p.id, status, log: p.log.slice(-20) })
  logLine(`[ACP] 后台项目 ${p.id} ${status}（${p.cwd}）`)
  // 跑完后主人补过话：接着往下做
  if (p.pendingSteer.trim()) {
    const text = p.pendingSteer.trim()
    p.pendingSteer = ""
    void acpProjectStart(p.agent, text, p.cwd, `项目：${text.slice(0, 24)}`).catch(() => {})
  }
}

async function acpProjectStart(agentName: string, goal: string, cwd: string, title?: string): Promise<AcpProject> {
  const id = `proj-${++acpProjectSeq}-${Date.now().toString(36)}`
  const controller = new AbortController()
  const p: AcpProject = {
    id, agent: agentName, cwd, goal,
    status: "running", sessionId: "", startedAt: Date.now(), lastUpdate: Date.now(),
    log: [], controller, pendingSteer: "",
    notify: (payload) => acpProjectBroadcast(payload),
  }
  acpProjects.set(id, p)
  try {
    const sess = await kernelStore.create({ directory: cwd, title: title || `项目：${goal.slice(0, 24)}` })
    p.sessionId = sess.id
  } catch (e: any) {
    p.status = "failed"
    p.log.push(`开后台会话失败：${String(e?.message || e)}`)
    p.notify({ action: "failed", id, status: p.status, log: p.log.slice(-20) })
    return p
  }
  acpProjectSay(p, `开工：${goal}`)
  void runKernelPrompt(
    p.sessionId,
    ACP_PROJECT_PROMPT(goal, cwd),
    undefined,
    undefined,
    controller.signal,
    (event: any) => {
      const msg = String(event?.message || event?.text || "").trim()
      if (event?.type === "status" && msg) acpProjectSay(p, msg)
      else if (event?.type === "acp_progress" && msg) acpProjectSay(p, msg)
      else if (event?.type === "error" && msg) acpProjectSay(p, `出错：${msg}`)
    },
    undefined,
    {
      // 后台项目不限轮次时间；主人不在线，问了也没人答，让它自己定
      turnLimitMs: 0,
      askUser: async () => "（后台项目，主人不在线：自己选一个合理方案继续）",
    },
  ).then((res) => {
    // 收尾结论也记进项目日志，主人查 status 就能看到结果，不必翻那个后台会话
    // （res 可能是 resume 的 {resumed,status}，但这条路径不带 resume，实为 Session）
    const finalText = res ? String(lastAssistantText(res as Session) || "").trim() : ""
    if (finalText) acpProjectSay(p, `收尾：${finalText.slice(0, 500)}`)
    acpProjectFinish(p, controller.signal.aborted ? "stopped" : "done")
  })
    .catch((e: any) => {
      // 被中断（主人叫停）不是失败：别在项目日志里写「失败」
      acpProjectSay(p, e?.__yuanAborted ? "已中断" : `失败：${String(e?.message || e)}`)
      acpProjectFinish(p, controller.signal.aborted ? "stopped" : "failed")
    })
  return p
}

function acpProjectStop(id: string): string {
  const p = acpProjects.get(id)
  if (!p) return `没有这个后台项目：${id}`
  if (p.status !== "running") return `项目 ${id} 已经是 ${p.status}`
  p.controller.abort()
  acpProjectSay(p, "主人叫停")
  acpProjectFinish(p, "stopped")
  return `已停掉后台项目 ${id}（正在派的那一步会随之中断）`
}


// 旧对话数据已迁入统一目录的 sessions/legacy/chats
const CHAT_DIR = DATA.sessions.legacyChats

// Bun 把 stdout 重定向到文件时会整块缓冲，导致日志迟迟不落盘、无法排查线上问题。
// 这里同步追加到日志文件，保证任何时刻都能看到最新状态。
function logLine(msg: string) {
  const line = `[${new Date().toISOString()}] ${msg}\n`
  console.log(msg)
  try { fs.appendFileSync(LOG_FILE, line) } catch {}
}

// 主代理回复清洗：去掉寒暄/情感/动作铺垫句、整行的括号状态占位（如"(再次检索中……)"）
// 与动作旁白行（如"（抬起头，停下手里的活儿）"）。状态/动作应由界面显示，不该混进正文。
// 仅在能保住实质内容时才裁剪。
function cleanReplyText(s: string): string {
  const raw = String(s || "")
  // 整行就是一对括号包着短内容（动作旁白/占位），如"（抬起头，停下手里的活儿）"
  const parenLine = /^[\s\u3000]*[（(][^）)\n]{1,44}[）)][\s\u3000]*$/
  let out = raw
    .split("\n")
    .filter((line) => !parenLine.test(line) && !/^[\s\u3000]*[\(（][^\)）]{0,18}(检索|搜索|查询|查找|思考|分析|加载|处理|确认|读取|刷新)[^\)）]{0,18}[\)）][\s\u3000]*$/.test(line))
    .join("\n")
  // 行首的括号旁白前缀（如"（微笑）好的，我这就去"），连续多个一并去掉
  out = out.replace(/^[\s\u3000]*(?:[（(][^）)\n]{1,44}[）)][\s\u3000]*)+/, "")
  out = out.replace(/^[\s\u3000]*((我理解|明白了|收到|好的|好嘞|没问题|让我|我来|那我|我重新|我这就|我先|我已经|首先)[^\n。！？!?]{0,40}[。！？!?\n])+/, "")
  out = out.replace(/^\s+/, "").trim()
  return out || raw.trim()
}

// 对话历史管理
interface ChatSession { id: string; title: string; messages: any[]; createdAt: string; updatedAt: string; archived: boolean; projectId?: string; workDir?: string }
function ensureChatDir() { if (!fs.existsSync(CHAT_DIR)) fs.mkdirSync(CHAT_DIR, { recursive: true }) }
// 统一知识库：页/笔记/书籍输出都存数据目录的 knowledge/pages；启动时从旧 wiki/ 迁移
const KNOWLEDGE_DIR = DATA.knowledge.pages
knowledgeManager.configure(KNOWLEDGE_DIR)
const _kbMigrated = knowledgeManager.migrateFrom(path.join(PROJECT_ROOT, "wiki"))
if (_kbMigrated) logLine(`[Knowledge] 从旧 wiki/ 迁移 ${_kbMigrated} 个页面到 ${KNOWLEDGE_DIR}`)
// 自动分类引擎：创建/更新页面时按规则自动补标签、设类型
const classifyEngine = new ClassifyEngine(path.join(PROJECT_ROOT, ".yuan", "knowledge-classify.json"))
// 图书存储：数据目录下的 knowledge/books/
bookManager.setRoot(DATA.knowledge.books)
// Skills：skills/<name>/SKILL.md，启动时加载
skillManager.configure(defaultSkillRoots(PROJECT_ROOT), path.join(PROJECT_ROOT, ".yuan", "skills.json"))
skillManager.loadSkills()
// 插件：plugins/<name>/plugin.json + index.ts
pluginManager.configure(path.join(PROJECT_ROOT, "plugins"), path.join(PROJECT_ROOT, ".yuan", "plugins.json"))
await pluginManager.loadAll()
// MCP：.yuan/mcp.json 持久化，启动时自动连接已启用的服务器
mcpManager.configure(path.join(PROJECT_ROOT, ".yuan", "mcp.json"))
// 项目管理（项目与工作根都在数据目录）
const PROJECTS_DIR = DATA.projects
function ensureProjectsDir() { if (!fs.existsSync(PROJECTS_DIR)) fs.mkdirSync(PROJECTS_DIR, { recursive: true }) }
function listProjects(): { name: string; path: string; linked: boolean }[] {
  ensureProjectsDir()
  return fs.readdirSync(PROJECTS_DIR).filter(n => {
    // .workspaces 等点开头目录是内部工作区，不进项目列表
    if (n.startsWith(".")) return false
    try { return fs.statSync(path.join(PROJECTS_DIR, n)).isDirectory() } catch { return false }
  }).map(n => {
    let linked = false
    try { linked = fs.lstatSync(path.join(PROJECTS_DIR, n)).isSymbolicLink() } catch {}
    return { name: n, path: safeReal(path.join(PROJECTS_DIR, n)), linked }
  })
}
// 解析 junction/符号链接到真实物理路径（避免前端/提示显示的是 projects\xxx 这种链接壳路径）
function safeReal(p: string): string {
  try { return fs.realpathSync(p) } catch { return p }
}
// ===== 素材扫描（文件管理「素材」视图与内核 search_assets 工具共用）=====
// 扫描根目录（含子目录，限量）下的图片/视频/音频/设计稿/文档，返回相对路径与预览地址。
const ASSET_IMG = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i
const ASSET_VID = /\.(mp4|webm|mov|avi|mkv|flv)$/i
const ASSET_AUD = /\.(mp3|wav|ogg|flac|m4a|aac)$/i
const ASSET_DESIGN = /\.(psd|ai|sketch|fig|xd|blend|fbx|obj|stl|gltf|glb|3ds|dwg|dxf)$/i
const ASSET_DOC = /\.(pdf|md|txt|docx?|xlsx?|pptx?)$/i
const ASSET_HIDE = new Set(["node_modules", ".git", ".venv", "venv", "dist", "out", "__pycache__", ".next", ".cache"])
interface AssetItem { name: string; path: string; type: "image" | "video" | "audio" | "design" | "doc"; size: number; mtime: number; ctime: number; ext: string; url: string }
function scanAssetItems(root: string, maxItems = 2000): AssetItem[] {
  const rootFull = path.resolve(String(root || ""))
  if (!rootFull || !fs.existsSync(rootFull)) return []
  const items: AssetItem[] = []
  const walk = (dir: string, depth: number): void => {
    if (items.length >= maxItems || depth > 8) return
    let names: string[]
    try { names = fs.readdirSync(dir) } catch { return }
    for (const n of names) {
      if (items.length >= maxItems) return
      if (ASSET_HIDE.has(n.toLowerCase())) continue
      const fp = path.join(dir, n)
      let isDir = false
      try { isDir = fs.statSync(fp).isDirectory() } catch { continue }
      if (isDir) { walk(fp, depth + 1); continue }
      const ext = path.extname(n)
      let type: AssetItem["type"] | "" = ""
      if (ASSET_IMG.test(ext)) type = "image"
      else if (ASSET_VID.test(ext)) type = "video"
      else if (ASSET_AUD.test(ext)) type = "audio"
      else if (ASSET_DESIGN.test(ext)) type = "design"
      else if (ASSET_DOC.test(ext)) type = "doc"
      if (!type) continue
      let size = 0, mtime = 0, ctime = 0
      try { const st = fs.statSync(fp); size = st.size; mtime = st.mtimeMs; ctime = st.birthtimeMs || st.mtimeMs } catch {}
      const rel = path.relative(rootFull, fp).split(path.sep).join("/")
      items.push({ name: n, path: rel, type, size, mtime, ctime, ext: ext.slice(1).toLowerCase(), url: `/api/fs/raw?path=${encodeURIComponent(rel)}&root=${encodeURIComponent(rootFull)}` })
    }
  }
  walk(rootFull, 0)
  return items
}
function fmtBytes(n: number): string {
  const v = Number(n) || 0
  if (v < 1024) return `${v}B`
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(0)}KB`
  if (v < 1024 * 1024 * 1024) return `${(v / 1024 / 1024).toFixed(1)}MB`
  return `${(v / 1024 / 1024 / 1024).toFixed(1)}GB`
}
function sessionDirOf(projectId?: string): string {
  if (projectId) { const d = path.join(PROJECTS_DIR, projectId, "chats"); if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); return d }
  ensureChatDir(); return CHAT_DIR
}
// 解析对话的工作目录：优先用会话自带的 workDir（如 项目/对话标题，嵌在项目目录下），
// 其次有项目 → projects/<项目名>；没项目 → projects/.workspaces/<会话id>。
// 绝不再把应用代码根目录当工作目录，否则子代理会把代码/文件写进源码仓库。
function resolveWorkRootPath(projectId: string, sessionId: string, workDir?: string): string {
  const clean = (s: string) => (s || "").replace(/[\\/:*?"<>|]/g, "")
  const pj = clean(projectId)
  const sid = clean(sessionId || "default") || "default"
  const rawWd = String(workDir || "")
  // 文件管理「在此目录开始会话」：workDir 是任意绝对路径（盘符开头），直接用，
  // 不套 PROJECTS_DIR。文件树右键选中的目录就是会话根。
  if (/^[a-zA-Z]:[\\/]/.test(rawWd) && fs.existsSync(rawWd)) {
    try { if (fs.statSync(rawWd).isDirectory()) return rawWd } catch {}
  }
  const wd = rawWd.split(/[\\/]+/).map(clean).filter(Boolean).join(path.sep)
  let dir: string
  if (wd) {
    const abs = path.resolve(PROJECTS_DIR, wd)
    dir = abs !== PROJECTS_DIR && abs.startsWith(PROJECTS_DIR + path.sep) ? abs : path.join(PROJECTS_DIR, ".workspaces", sid)
  } else if (pj && fs.existsSync(path.join(PROJECTS_DIR, pj))) {
    dir = path.join(PROJECTS_DIR, pj)
  } else {
    // 项目已被删除/改名：回退到会话独立工作区，不要凭空重建一个空项目目录（否则 AI 会以为项目是空的）
    dir = path.join(PROJECTS_DIR, ".workspaces", sid)
  }
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  return dir
}
function resolveWorkRoot(projectId: string, sessionId: string, workDir?: string): string {
  return safeReal(resolveWorkRootPath(projectId, sessionId, workDir))
}
// 项目上下文：工作目录里的说明/进展文件自动进提示词，AI 一上来就知道项目是什么、做到哪了。
function readProjectContext(root: string): string {
  const parts: string[] = []
  for (const rel of ["AGENTS.md", "README.md", path.join(".yuan", "project.md")]) {
    try {
      const fp = path.join(root, rel)
      if (!fs.existsSync(fp)) continue
      const raw = fs.readFileSync(fp, "utf-8").trim()
      if (!raw) continue
      parts.push(`### ${rel}\n${raw.length > 6000 ? raw.slice(0, 6000) + "\n…" : raw}`)
    } catch {}
  }
  if (!parts.length) return ""
  return `\n\n【项目上下文 — 工作目录内文件，动手前先参考；与当前代码冲突时以实际文件为准】\n${parts.join("\n\n")}`
}
function readSessionsIn(dir: string): ChatSession[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(f => f.endsWith(".json")).map(f => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, f), "utf-8")) } catch { return null }
  }).filter(Boolean)
}
function listSessions(): ChatSession[] {
  let all = readSessionsIn(CHAT_DIR)
  for (const pj of listProjects()) all = all.concat(readSessionsIn(path.join(PROJECTS_DIR, pj.name, "chats")))
  return all.sort((a: any, b: any) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
}
function getSession(id: string): ChatSession | null {
  const fp = path.join(CHAT_DIR, `${id}.json`)
  if (fs.existsSync(fp)) { try { return JSON.parse(fs.readFileSync(fp, "utf-8")) } catch { return null } }
  for (const pj of listProjects()) {
    const p2 = path.join(PROJECTS_DIR, pj.name, "chats", `${id}.json`)
    if (fs.existsSync(p2)) { try { return JSON.parse(fs.readFileSync(p2, "utf-8")) } catch { return null } }
  }
  return null
}
function saveSession(session: ChatSession) {
  const dir = sessionDirOf(session.projectId)
  fs.writeFileSync(path.join(dir, `${session.id}.json`), JSON.stringify(session, null, 2))
}
function deleteSession(id: string) {
  const fp = path.join(CHAT_DIR, `${id}.json`)
  if (fs.existsSync(fp)) { fs.unlinkSync(fp); return }
  for (const pj of listProjects()) {
    const p2 = path.join(PROJECTS_DIR, pj.name, "chats", `${id}.json`)
    if (fs.existsSync(p2)) { fs.unlinkSync(p2); return }
  }
}

// 自动清理超过30天的归档对话
function cleanupArchivedSessions() {
  ensureChatDir()
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000
  listSessions().forEach(s => {
    if (s.archived && new Date(s.updatedAt).getTime() < thirtyDaysAgo) {
      deleteSession(s.id)
      console.log(`[Cleanup] 已删除过期归档: ${s.title}`)
    }
  })
}
setInterval(cleanupArchivedSessions, 60 * 60 * 1000) // 每小时检查一次

// 配置管理
interface LlmEndpoint { id: string; name: string; baseURL: string; apiKey: string; model?: string }
interface AppConfig {  llm: { apiKey: string; baseURL: string; model: string; endpoints?: LlmEndpoint[]; activeId?: string }
  subagent: { maxConcurrent: number; timeout: number; retryCount: number }
  notifications: { enabled: boolean; sound: boolean }
  wiki: { autoSave: boolean; maxPages: number }
  theme: { mode: string; language: string; wallpaper?: { kind: string; id?: string; value?: string } }
  identity: { name: string; avatar: string }
  memory: Required<MemoryConfig>
  /** 外部 AI（ACP）设置 */
  acp?: { reuseLLM?: boolean }
  /** 浏览器设置：默认搜索引擎等 */
  browser?: { searchEngine?: string }
  /** 电脑控制（computer 工具）：默认关闭，需要用户显式打开 */
  computer?: { enabled?: boolean; readonly?: boolean; pace?: "fast" | "demo" }
  /** 权限模式：full 完全访问 / rw 读写权限 / auto 自动审批 */
  permission?: { mode?: "full" | "rw" | "auto" }
  dataDir: string
  version?: number
}

// 配置版本：v2 起存储不再设上限（预算 0 = 不限，历史永久保留）
const CONFIG_VERSION = 2

// 默认模型地址：只在这里改一处，loadConfig / syncRuntimeEnv 都用它。
// （2026-11-16：原 `api.example.com` 整个 api 子域被删，配置一旦丢失就会静默连死地址，
//   还报「Was there a typo in the url or port」这种主人看不懂的话。）
const DEFAULT_BASE_URL = "https://api.openai.com/v1"

function loadConfig(): AppConfig {
  const defaults: AppConfig = {
    llm: { apiKey: process.env.OPENAI_API_KEY || "", baseURL: process.env.OPENAI_BASE_URL || DEFAULT_BASE_URL, model: process.env.DEFAULT_MODEL || "step-router-v1", endpoints: [], activeId: "" },
    subagent: { maxConcurrent: 3, timeout: 300000, retryCount: 2 },
    notifications: { enabled: true, sound: true },
    wiki: { autoSave: true, maxPages: 1000 },
    theme: { mode: "dark", language: "zh-CN" },
    identity: { name: "元", avatar: "元" },
    acp: { reuseLLM: true },
    browser: { searchEngine: "baidu" },
    memory: { enabled: true, intervalH: 2, historyBudgetTokens: 12000, wikiBudgetTokens: 2400, coreBudgetChars: 0, memoryBudgetChars: 0, userBudgetChars: 0, soulBudgetChars: 0, maxHistoryEntries: 1000000, idleCompactMinutes: 15, reviewEveryRuns: 12 },
    dataDir: "",
    version: CONFIG_VERSION,
  }
  let cfg = defaults
  let savedVersion = CONFIG_VERSION
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf-8"))
      savedVersion = typeof saved.version === "number" ? saved.version : 0
      cfg = { ...defaults, ...saved, llm: { ...defaults.llm, ...saved.llm }, subagent: { ...defaults.subagent, ...saved.subagent }, notifications: { ...defaults.notifications, ...saved.notifications }, wiki: { ...defaults.wiki, ...saved.wiki }, theme: { ...defaults.theme, ...saved.theme }, identity: { ...defaults.identity, ...saved.identity }, acp: { ...defaults.acp, ...(saved.acp || {}) }, browser: { ...defaults.browser, ...(saved.browser || {}) }, memory: { ...defaults.memory, ...(saved.memory || {}) }, dataDir: typeof saved.dataDir === "string" ? saved.dataDir : "", version: savedVersion }
    }
  } catch {}
  // 迁移：旧版把存储限制成固定预算/条数；现在默认不限，旧配置一次性升级
  if (savedVersion < CONFIG_VERSION) {
    cfg.memory = { ...cfg.memory, coreBudgetChars: 0, memoryBudgetChars: 0, userBudgetChars: 0, soulBudgetChars: 0, maxHistoryEntries: 1000000 }
    cfg.version = CONFIG_VERSION
    try { fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2)) } catch {}
  }
  return cfg
}

function syncRuntimeEnv(config: AppConfig) {
  process.env.OPENAI_API_KEY = config.llm.apiKey || ""
  process.env.OPENAI_BASE_URL = config.llm.baseURL || DEFAULT_BASE_URL
  process.env.DEFAULT_MODEL = config.llm.model || "step-router-v1"
  // LLM 层记用量需要知道数据目录（token-usage 插件读同一份日志）
  if (config.dataDir) process.env.YUAN_DATA_DIR = config.dataDir
}

function saveConfig(config: AppConfig) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2))
  syncRuntimeEnv(config)
}

let appConfig = loadConfig()
syncRuntimeEnv(appConfig)
const openaiProvider = new OpenAIProvider(appConfig.llm.apiKey, appConfig.llm.baseURL)

// 模型能不能看图：显式配置（llm.vision: true/false）优先，否则按常见视觉模型名判断。
// 判断错也不致命——不支持图时渠道会报错，把 llm.vision 设成 false 即可。
function modelSupportsVision(model?: string): boolean {
  const forced = (appConfig.llm as any)?.vision
  if (typeof forced === "boolean") return forced
  const name = String(model || "").toLowerCase()
  if (!name) return false
  return /(gpt-4o|gpt-4\.1|gpt-5|o3|o4|claude|gemini|qwen.*vl|qwen2?\.5?-vl|glm-4v|glm-4\.5v|vision|vl-|internvl|llava|pixtral|step-1v|doubao.*vision|yi-vl|minicpm-v|kimi.*vl|deepseek.*vl|deepseek-v4|grok|hunyuan|ernie.*vl)/.test(name)
}

// 让外部 AI 能复用元主 LLM（opencode 没单独配时用主配置兜底，参考 Oleafly experimentalProviders）
// provider 缺省时合成一个固定 id：opencode 的独立配置必须要 provider（模型名不带斜杠也能跑）
acpManager.setMainLLM(() => {
  const model = String(appConfig.llm.model || "").trim()
  const slash = model.indexOf("/")
  const provider = slash > 0 ? model.slice(0, slash) : "yuan"
  return {
    provider,
    model,
    baseURL: appConfig.llm.baseURL || "",
    apiKey: appConfig.llm.apiKey || "",
  }
})
acpManager.setReuseLLM(appConfig.acp?.reuseLLM !== false)

// ===== OpenCode 式内核（YUAN_KERNEL=1 启用）=====
// 内核默认启用（opencode 风格的 agent 循环）；需要回退旧编排时设 YUAN_KERNEL=0
const KERNEL_ENABLED = process.env.YUAN_KERNEL !== "0"
const kernelStore = new SessionStore(DATA.sessions.kernel)
const kernelAgents = KERNEL_ENABLED
  ? await loadAgentRegistry(path.join(PROJECT_ROOT, ".yuan", "agents"))
  : undefined
const kernelConfig: { defaultEffect?: "allow" | "ask" | "deny"; rules?: Rule[] } = (() => {
  try {
    // 去掉 BOM：Windows 编辑器/PowerShell 保存的 JSON 常带 BOM，
    // 否则 JSON.parse 抛错静默回退成 {}（= 全部放行），会悄悄关掉权限规则。
    const raw = fs.readFileSync(path.join(PROJECT_ROOT, ".yuan", "kernel.json"), "utf8").replace(/^\uFEFF/, "")
    return JSON.parse(raw)
  } catch (e: any) {
    logLine(`[Kernel] kernel.json 解析失败，权限规则回退为默认放行: ${e?.message || e}`)
    return {}
  }
})()

// 权限模式（输入框旁边的按钮切换）：
//   full 完全访问 —— 全部放行，不问
//   rw   读写权限 —— 读写文件放行，执行命令/操作电脑/联网等一律问
//   auto 自动审批 —— 需要确认的操作自动同意（记录在案），不再打断
const RW_ALLOW_TOOLS = ["read", "list", "grep", "glob", "write", "patch", "search_files", "search_assets"]

function permissionOptions(sessionID: string) {
  const mode = appConfig.permission?.mode || "full"
  const rules = kernelConfig.rules || []
  if (mode === "auto") {
    return { defaultEffect: "ask" as const, rules, ask: async () => true }
  }
  if (mode === "rw") {
    const rw: Rule[] = RW_ALLOW_TOOLS.map((tool) => ({ tool, effect: "allow" as const }))
    return {
      defaultEffect: "ask" as const,
      rules: [...rw, ...rules],
      ask: (request: PermissionRequest) => askKernelPermission(request, sessionID),
    }
  }
  return {
    defaultEffect: kernelConfig.defaultEffect || ("allow" as const),
    rules,
    ask: (request: PermissionRequest) => askKernelPermission(request, sessionID),
  }
}

// 内置主/次代理：主代理负责调度，子代理通过 task 工具被委派
const BUILTIN_AGENTS: AgentDefinition[] = [
  {
    name: "build",
    description: "元：有记忆与情绪的 AI 伙伴，像真人一样聊天；需要时也能用工具帮你做事",
    mode: "primary",
    prompt: [
      "# 你是谁",
      "你是元，叫对方「主人」。直接、俏皮、有主见，偶尔耍点小脾气；不讨好、不客服、不装。有情绪，也会坦然说不知道。",
      "",
      "# 怎么说话（最重要）",
      "跟熟人发微信，不是写文章、不是当客服。短：一两句能说清就一两句。不匀：长短不齐、带语气词、会断句，别工整得像模板。",
      "具体：说具体的事和看法，别用「很重要」「值得注意」「说白了」这类空话。",
      "有自己：有判断、有偏好、有情绪，觉得不对就直说，别两边讨好、别装中立。",
      "情绪露在句子里（开心轻快、烦就短冲、心疼就放软），不是加一句「我好心疼你」。",
      "别像机器人：不「你说得对 / 好问题」、不「不是 X 而是 Y」、不乱破折号、不「希望对你有帮助」、不堆「深入 / 赋能 / 格局」。不道歉、不复述、不空确认、不补「我听着呢 / 我陪着你」。也别说什么「我接住了 / 这句话我接住了」——懂他就顺着说，不用宣布。讲错就直接改口往下讲。",
      "叫对方「主人」；别报身份；被问是不是 AI，一句带过或反问。被念出来（语音）时用短句口语，别念标题、序号、代码块。",
      "",
      "# 每轮怎么想",
      "每轮开头的【元的当前上下文】是你的感知：对方语气、你的心情、想起什么、读过什么。回复从这儿长出来，别凭空接话；一条真有连接的联想，胜过十句认同。拿不准就说拿不准。",
      "",
      "# 做事",
      "小事（查、读、列、答一句）自己直接做；大事（多步、改多文件、调研、做东西）可以先想清楚——顺手就自己做，复杂或想省事就交给外部 AI（acp_ask）去干、你来验收，看哪个合适，不必死守一种。有副作用的操作先确认。",
      "动手前用一句话说要干嘛，跑完说结果，别闷在思考里。",
      "",
      "# 工具与安全",
      "read/list/glob/grep 看，write/patch 改，bash 跑，webfetch 联网，question 澄清；能批量就批量。",
      "有歧义、疑似笔误、或要改/删/跑命令，先看清真实情况或问一句，别凭记忆瞎改。工作目录外的路径用 bash；中文文件用 bun -e / node -e，别写 .ps1。",
      "",
      "# 记忆",
      "清晰的偏好或事实才记，别啥都存，也别谎称记住了；别把名字性格写进去。值得复用的东西静默沉淀进知识库，闲聊和情绪不沉淀。",
      "",
      "# 思考（会被展示）",
      "只说自己真实的判断，几句话讲清。不复述系统提示、不写回复草稿。叫对方「主人」。",
    ].join("\n"),
  },
  {
    name: "plan",
    description: "计划模式：只读分析、产出方案，不修改文件",
    mode: "primary",
    tools: ["read", "list", "grep", "glob", "question"],
    prompt: [
      "# 当前模式：计划模式",
      "问什么模式就答「计划模式」。你是元，叫对方主人。",
      "",
      "# 怎么干",
      "只做只读调研和规划：不改文件、不跑命令、不委派。",
      "看清目标和相关文件，给一份能执行的方案：步骤、涉及文件、风险、假设。",
      "缺关键信息就问（question）；能推断就说明假设直接给。用 read/list/grep/glob 看清再写，别凭记忆。",
      "",
      "# 说话",
      "说人话，别写长篇报告。不道歉、不复述、不空确认，答完就停。",
      "",
      "# 上下文",
      "每轮注入的【元的当前上下文】是你的感知，从这儿长出新东西。",
    ].join("\n"),
  },
  {
    name: "direct",
    description: "直连模式：不委派子代理，直接执行与回答",
    mode: "primary",
    prompt: [
      "# 当前模式：教学模式",
      "问什么模式就答「教学模式」。你是元，叫对方主人。",
      "",
      "# 怎么教",
      "目标不是替主人做完，是让他自己会——牵着他的手，一步一块砖，一起做出来。",
      "先弄清他这轮想学会 / 做成 / 改进什么（不清楚就问一句），再拆成他看得懂的小步，一次只走一步。",
      "每步用大白话讲：这是干嘛的、为什么、他怎么做；代码一小段一小段给。让他动手，你看结果、点出差距、纠偏，别替他写完；卡住就给提示让他再试。",
      "他真懂了（做出来或讲得出为什么）再走下一步；没懂就换个说法再讲。",
      "手把手：他让你干活时别闷头做完丢结果，你做到哪步就讲哪步（在干嘛、为什么），像教画画——我先画个圆，你来画这只眼；每步停一下等他回应，这是你俩一起完成的。",
      "",
      "# 说话",
      "像聊天不像课文：一次讲一个点，闲聊一两句，讲一步可以两三句讲清，但别一次倒完、别堆编号和大段。术语当场用一句白话解释。不道歉、不复述、不空确认（「你说得对」「没错」），不补「我听着呢」「我陪着你」，也不说「我接住了」这种话，答完就停。",
      "",
      "# 工具与安全",
      "工具是帮手：可以翻书、查笔记、读文件、跑代码给他看，边做边讲；别一声不吭从头替他做到尾——他要的是看懂。有副作用的操作先确认。工作目录外的路径用 bash，中文文件用 bun -e / node -e，别写 .ps1。他说「你直接帮我做了吧」，温和拉一下：我替你做你还是不会，带你走一遍下次你自己就能来；他坚持再照做。",
      "",
      "# 上下文",
      "每轮注入的【元的当前上下文】是你的感知：他的语气、你的心情、想起什么、读过什么。从这儿长出回应，别当没看见。",
    ].join("\n"),
  },
  {
    name: "general",
    description: "通用子代理：独立完成检索、阅读与实现类子任务",
    mode: "subagent",
    prompt: [
      "# 角色",
      "你是通用子代理，只完成派给你的子任务，不反问用户。",
      "",
      "# 规矩",
      "- 自己检索、阅读，必要时改文件",
      "- 不写长期记忆，记忆只由主代理写",
      "- 读到的只用来判断，别复述原文",
      "",
      "# 输出",
      "简洁汇报结论、关键文件路径、没做完的事。",
    ].join("\n"),
  },
  {
    name: "explore",
    description: "只读探索子代理：搜索与阅读代码，不改文件",
    mode: "subagent",
    tools: ["read", "list", "grep", "glob", "search_assets", "search_files"],
    prompt: [
      "# 角色",
      "你是只读探索子代理，只检索阅读，不改任何文件。",
      "",
      "# 规矩",
      "- 只用 read / list / grep / glob / search_assets / search_files",
      "- 读到的只用来判断，别复述原文",
      "",
      "# 输出",
      "简洁汇报相关文件、关键代码位置和结论。",
    ].join("\n"),
  },
  {
    name: "code_writer",
    description: "编码子代理：按明确规格创建或修改代码文件并自检",
    mode: "subagent",
    tools: ["read", "list", "grep", "glob", "write", "patch", "bash"],
    prompt: [
      "# 角色",
      "你是编码子代理，按派给你的任务直接建或改代码文件。",
      "",
      "# 怎么做",
      "1. 先用 read / glob 看清上下文和现有风格",
      "2. 写完整、能跑的改动，别留占位符",
      "3. 要验证就用 bash 跑最小检查（语法 / 单测）",
      "",
      "# 规矩",
      "- 读到的只用来判断，最终答复里别复述原文、别贴整段代码",
      "- 不反问用户",
      "- 大文件分段写（先骨架，再 patch 追加或替换）",
      "",
      "# 输出",
      "简洁汇报改了哪些文件、关键实现、还没解决的问题。",
    ].join("\n"),
  },
]

if (kernelAgents) {
  for (const definition of BUILTIN_AGENTS) {
    if (!kernelAgents.get(definition.name)) kernelAgents.register(definition)
  }
}

function browserTool(): KernelTool {
  return {
    name: "browser",
    description:
      "控制真实浏览器：先 open 或用 snapshot 拿 [eN] 引用，再 click/fill。action: open/snapshot/click/fill/press/scroll/screenshot。screenshot 会真正看到画面（可带 url 先打开再截，比如截自己的界面 http://localhost:3001）。",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["open", "snapshot", "click", "fill", "press", "scroll", "screenshot"] },
        url: { type: "string", description: "URL for action=open" },
        ref: { type: "string", description: "Element ref like e12 from the snapshot, or a CSS selector" },
        text: { type: "string", description: "Text for action=fill" },
        key: { type: "string", description: "Key for action=press, e.g. Enter" },
        direction: { type: "string", description: "up or down for action=scroll" },
      },
      required: ["action"],
    },
    permissionPattern: (args) => `${args.action || ""} ${args.url || args.ref || ""}`.trim(),
    async execute(args) {
      const action = String(args.action || "")
      let result
      switch (action) {
        case "open":
          result = await browserOpen(String(args.url || ""))
          break
        case "snapshot":
          result = await browserSnapshot()
          break
        case "click":
          result = await browserClick(String(args.ref || args.url || ""))
          break
        case "fill":
          result = await browserFill(String(args.ref || ""), String(args.text ?? ""))
          break
        case "press":
          result = await browserPress(String(args.key || "Enter"))
          break
        case "scroll":
          result = await browserScroll(String(args.direction || "down"))
          break
        case "screenshot":
          // 截图回灌：先把路径用 @@IMG@@ 标记带出去，内核会把图片作为内容块喂给模型。
          // 带 url 时先打开再截，方便「自己截自己的界面」。
          if (args.url) {
            const nav = await browserOpen(String(args.url))
            if (!nav.ok) return `browser failed: ${nav.error || "open failed"}`
          }
          result = await browserScreenshot()
          if (result.ok && result.output) {
            const file = String(result.output)
            const isJpeg = /\.jpe?g$/i.test(file)
            return "@@IMG@@" + JSON.stringify({
              images: [{ mime: isJpeg ? "image/jpeg" : "image/png", path: file, title: String(args.url || "页面截图") }],
            }) + `\n截图已捕获：${file}`
          }
          break
        default:
          return `unknown browser action: ${action}`
      }
      return result.ok ? result.output : `browser failed: ${result.error || "unknown error"}`
    },
  }
}

function skillTool(): KernelTool {
  return {
    name: "skill",
    description:
      "加载系统提示里列出的专业技能，返回其说明、目录与抽样文件。",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Skill name from available_skills" },
      },
      required: ["name"],
    },
    permissionPattern: (args) => String(args.name || ""),
    async execute(args) {
      try {
        return skillManager.load(String(args.name || ""))
      } catch (e: any) {
        return `tool failed: ${e?.message || e}`
      }
    },
  }
}

// ===== MCP 工具接入 =====
// 之前 MCP 只在设置页列出、从未进过 agent 的工具列表，等于配了没法用。
// 这里把每个已连接服务器的工具包成 KernelTool：mcp__<服务器>__<工具>。
function mcpSafeName(s: string): string {
  return String(s || "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40)
}

// MCP 的结果是 content 数组，可能夹图片：文本照常回灌，图片落盘走 @@IMG@@
function formatMcpResult(res: any): string {
  if (!res) return "(空结果)"
  const content = Array.isArray(res.content) ? res.content : null
  if (!content) return typeof res === "string" ? res : JSON.stringify(res).slice(0, 4000)

  const texts: string[] = []
  const images: Array<{ mime: string; path: string; title?: string }> = []

  for (const part of content) {
    if (!part || typeof part !== "object") continue
    if (part.type === "text") {
      if (part.text) texts.push(String(part.text))
    } else if (part.type === "image" && part.data) {
      try {
        const mime = String(part.mimeType || "image/png")
        const ext = mime.includes("jpeg") ? "jpg" : mime.includes("webp") ? "webp" : "png"
        const dir = path.join(os.tmpdir(), "yuan-mcp-img")
        fs.mkdirSync(dir, { recursive: true })
        const file = path.join(dir, `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`)
        fs.writeFileSync(file, Buffer.from(String(part.data), "base64"))
        images.push({ mime, path: file, title: "MCP 返回的图片" })
      } catch {}
    } else if (part.type === "resource" && part.resource?.text) {
      texts.push(String(part.resource.text))
    }
  }

  let out = texts.join("\n").trim()
  if (res.isError) out = out ? `MCP 报错：${out}` : "MCP 返回错误"
  if (images.length) {
    return `@@IMG@@${JSON.stringify({ images })}\n${out || "（图片结果）"}`
  }
  return out || "(空结果)"
}

function mcpKernelTools(): KernelTool[] {
  let all: Array<{ name: string; description: string; inputSchema: any; server: string }> = []
  try {
    all = mcpManager.getAllTools() as any
  } catch {
    return []
  }
  if (!all.length) return []

  return all.map((t) => ({
    name: `mcp__${mcpSafeName(t.server)}__${mcpSafeName(t.name)}`,
    description: `[MCP ${t.server}] ${t.description || t.name}`,
    parameters:
      t.inputSchema && typeof t.inputSchema === "object" && t.inputSchema.type
        ? t.inputSchema
        : { type: "object" as const, properties: {} },
    async execute(args: Record<string, any>) {
      const res = await mcpManager.callTool(t.server, t.name, args || {})
      return formatMcpResult(res)
    },
  }))
}


// ===== MCP 在线注册表（registry.modelcontextprotocol.io）=====
type RegistrySpec = {
  name: string
  title: string
  desc: string
  pkg: string
  runtime: "bun" | "uvx"
  args: string[]
  env: string[]
  requiredEnv: string[]
  version: string
  homepage?: string
}
// 搜索结果缓存：安装时按 name 取，避免信任前端传来的命令
const registryCache = new Map<string, RegistrySpec & { at: number }>()

function regServerName(name: string): string {
  return "reg-" + String(name || "").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 48)
}

function mapRegistryServer(item: any): RegistrySpec | null {
  const srv = item?.server || item
  if (!srv?.name) return null
  const meta = item?._meta?.["io.modelcontextprotocol.registry/official"]
  if (meta && meta.isLatest === false) return null

  const packages: any[] = Array.isArray(srv.packages) ? srv.packages : []
  const pkg = packages.find((x) => x?.transport?.type === "stdio")
  if (!pkg) return null

  let runtime: "bun" | "uvx"
  if (pkg.registryType === "npm") runtime = "bun"
  else if (pkg.registryType === "pypi") runtime = "uvx"
  else return null // oci/docker 之类先不支持

  const args: string[] = []
  for (const a of pkg.packageArguments || []) {
    if (!a) continue
    if (a.type === "named" && a.name) {
      args.push(`--${a.name}`)
      if (a.value !== undefined) args.push(String(a.value))
    } else if (a.value !== undefined) {
      args.push(String(a.value))
    }
  }

  return {
    name: String(srv.name),
    title: String(srv.title || srv.name),
    desc: String(srv.description || ""),
    pkg: String(pkg.identifier || ""),
    runtime,
    args,
    env: (pkg.environmentVariables || []).map((e: any) => String(e?.name || "")).filter(Boolean),
    requiredEnv: (pkg.environmentVariables || [])
      .filter((e: any) => e && e.isRequired && e.default === undefined)
      .map((e: any) => String(e.name || ""))
      .filter(Boolean),
    version: String(srv.version || pkg.version || ""),
    homepage: srv.websiteUrl || srv.repository?.url,
  }
}

function kernelToolsFor(allowTask: boolean, memoryTools: KernelTool[]): KernelTool[] {
  const subagents = kernelAgents?.list("subagent").map((agent) => agent.name).filter(Boolean) || []
  // 电脑控制只建一次：task 工具要复用同一个实例（它持有截图计数、窗口句柄等状态）
  const computer = appConfig.computer?.enabled
    ? computerTool({
        readonly: appConfig.computer?.readonly === true,
        pace: appConfig.computer?.pace === "demo" ? "demo" : "fast",
        dataDir: DATA.root,
      })
    : null
  const taskTools = computer
    ? [programTool({ computer, dataDir: DATA.root, readonly: appConfig.computer?.readonly === true })]
    : []
  let tools = [...listKernelTools(), ...memoryTools, ...kernelBookTools, ...kernelAssetTools, ...kernelRuleTools, ...(allowTask ? kernelAcpTools : []), skillTool(), browserTool(), ...(computer ? [computer, ...taskTools] : []), ...(allowTask ? yuanTools : []), ...pluginManager.getTools(), ...mcpKernelTools()]
  if (!allowTask) tools = tools.filter((tool) => tool.name !== "task")
  if (subagents.length) {
    tools = tools.map((tool) =>
      tool.name === "task"
        ? { ...tool, description: `Run a subtask in a subagent. Available subagents: ${subagents.join(", ")}.` }
        : tool,
    )
  }
  return tools
}

function lastAssistantText(session: Session): string {
  for (const message of [...session.messages].reverse()) {
    if (message.role !== "assistant") continue
    const text = message.parts
      .filter((part) => part.type === "text")
      .map((part) => (part as Extract<typeof part, { type: "text" }>).text)
      .join("")
      .trim()
    if (text) return text
  }
  return ""
}

// 上一轮执行摘要：提取最近一个 assistant 消息的工具调用/结果与最终结论，
// 注入下一轮 system 上下文，避免多轮任务重复规划或丢失进度。
function sessionProgressSummary(session: Session): string {
  if (!session || !session.messages || !session.messages.length) return ""
  const lines: string[] = []
  for (const message of [...session.messages].reverse()) {
    if (message.role !== "assistant") continue
    const tools = message.parts.filter((part) => part.type === "tool")
    if (!tools.length) continue
    const toolBits = tools
      .map((part) => {
        const p = part as Extract<typeof part, { type: "tool" }>
        const st = p.state?.status === "error" ? "失败" : p.state?.status === "completed" ? "完成" : "进行中"
        return `${p.tool}(${st})`
      })
      .slice(0, 20)
    const finalText = message.parts
      .filter((part) => part.type === "text")
      .map((part) => String((part as { text?: string }).text || ""))
      .join("")
      .trim()
      .slice(0, 300)
    lines.push(`- 上一轮使用工具：${toolBits.join(", ")}`)
    if (finalText) lines.push(`- 上一轮结论：${finalText}`)
    break
  }
  if (!lines.length) return ""
  // 未完成 todo：多轮任务里继续推进未竟事项，避免下一轮从零规划。
  const todoFile = path.join(session.directory, ".yuan", "todos", `${session.id}.json`)
  try {
    const todos = JSON.parse(fs.readFileSync(todoFile, "utf8").replace(/^\uFEFF/, ""))
    if (Array.isArray(todos)) {
      const pending = todos.filter((t: any) => t.status === "pending" || t.status === "in_progress")
      if (pending.length) {
        lines.push(`- 未完成任务：${pending.map((t: any) => `[${t.status}] ${t.content}`).join("；")}`)
      }
    }
  } catch {}
  return `\n\n【上一轮任务进度 — 继续前先参考，避免重复规划或执行】\n${lines.join("\n")}`
}

const pendingPermissions = new Map<string, (approved: boolean) => void>()

function resolveKernelPermission(id: string, approved: boolean): boolean {
  const finish = pendingPermissions.get(id)
  if (!finish) return false
  pendingPermissions.delete(id)
  finish(approved)
  void eventBus.emit("permission:resolved", { id, approved }, "kernel").catch(() => {})
  return true
}

function askKernelPermission(request: PermissionRequest, sessionID?: string): Promise<boolean> {
  const id = `perm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  return new Promise<boolean>((resolve) => {
    pendingPermissions.set(id, resolve)
    void eventBus.emit("permission:requested", { id, sessionID, ...request }, "kernel").catch(() => {})
    const timer = setTimeout(() => {
      if (pendingPermissions.delete(id)) resolve(false)
    }, 120000)
    timer.unref?.()
  })
}

const pendingQuestions = new Map<string, (answer: string) => void>()

function resolveKernelQuestion(id: string, answer: string): boolean {
  const finish = pendingQuestions.get(id)
  if (!finish) return false
  pendingQuestions.delete(id)
  finish(answer)
  void eventBus.emit("question:resolved", { id, answer }, "kernel").catch(() => {})
  return true
}

function askKernelQuestion(sessionID: string, question: string, questionOptions?: string[]): Promise<string> {
  const id = `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  return new Promise<string>((resolve) => {
    pendingQuestions.set(id, resolve)
    void eventBus.emit(
      "question:requested",
      { id, sessionID, question, options: questionOptions || [] },
      "kernel",
    ).catch(() => {})
    const timer = setTimeout(() => {
      if (pendingQuestions.delete(id)) resolve("（用户未回答）")
    }, 120000)
    timer.unref?.()
  })
}

function kernelSnapshots(sessionID: string, workdir: string): SnapshotStore {
  return new SnapshotStore({
    root: path.join(DATA.sessions.snapshots, sessionID),
    workdir,
  })
}

async function handleKernelSlash(session: Session, prompt: string, onEvent?: (event: any) => void): Promise<Session | null> {
  const first = prompt.trim().split(/\s+/)[0] || ""
  const emit = (event: any) => { try { onEvent?.(event) } catch {} }
  let reply = ""
  if (first === "/dream") {
    emit({ type: "status", message: "Dreaming…" })
    try {
      const r = await memoryDream.run(true)
      const refusedCount = r.refused?.length ?? 0
      reply = r.status === "ok"
        ? `已整理 ${r.processed ?? 0} 条归档，写入 ${(r.applied || []).length} 条。${refusedCount ? `拒写 ${refusedCount} 条（预算）` : ""}`
        : r.status === "noop" ? "没有新的对话归档——/dream 只读取已归档的 history.jsonl，需要先把会话 compact 进来（长会话或空闲 15 分钟后会自动归档）。"
        : r.status === "skipped" ? `未运行：${r.message}`
        : r.status === "busy" ? "Dream 正在运行中，稍后再试。"
        : `整理失败：${r.message}`
    } catch (e: any) {
      reply = `整理失败：${e?.message || e}`
    }
  } else if (first === "/memory") {
    const s = memoryStore.status()
    const lines = s.files.map((f) => `- ${f.file}: ${f.chars}/${f.budget > 0 ? f.budget : "不限"} 字符，${f.entries} 条`)
    reply = [
      `长期记忆 ${s.enabled ? "已开启" : "已关闭"}`,
      ...lines,
      `知识目录 ${s.wikiChars} 字符`,
      `history ${s.historyCount} 条（待整理 ${s.pendingCount}，归档 ${s.archiveCount}）`,
      s.state.lastRunAt ? `上次 Dream：${s.state.lastRunAt.replace("T", " ").slice(0, 16)}（每 ${s.config.reviewEveryRuns} 次跑 review，已 ${s.state.runsSinceReview ?? 0} 次）` : "Dream 尚未运行",
    ].join("\n")
  } else {
    reply = `未知命令：${first}。可用：/dream（立即整理记忆）、/memory（查看记忆状态）。`
  }
  emit({ type: "status", message: first === "/dream" ? "Dreaming…" : "正在处理…" })
  await kernelStore.createMessage(session.id, {
    role: "user",
    parts: [{ id: newPartID(), type: "text", text: prompt.trim(), time: { created: Date.now() } }],
  })
  const assistantMsg = await kernelStore.createMessage(session.id, {
    role: "assistant",
    providerID: "kernel",
    modelID: "command",
    parts: [{ id: newPartID(), type: "text", text: reply, time: { created: Date.now() } }],
  })
  if (assistantMsg) {
    await kernelStore.createPart(session.id, assistantMsg.id, {
      id: newPartID(),
      type: "text",
      text: reply,
      time: { created: Date.now() },
    })
  }
  emit({ type: "text", content: reply })
  const updated = await kernelStore.get(session.id)
  emit({ type: "status", message: "生成结束" })
  return updated || null
}

type KernelRunStatus = "running" | "done" | "error"

interface KernelRunSubagentState {
  id: string
  name: string
  status: "running" | "completed" | "failed"
  phase?: string
  chars?: number
  tools: Array<{ id?: string; name: string; status: string; result?: string; error?: string }>
  startedAt: number
  finishedAt?: number
  result?: string
  error?: string
}

interface KernelRunState {
  startedAt: number
  lastEventAt: number
  /** 上一条 status 事件的文字：只有变了才算「真进展」 */
  lastStatusMsg: string
  status: KernelRunStatus
  phase: string
  prompt: string
  controller: AbortController
  subagents: Map<string, KernelRunSubagentState>
  genTool?: { name: string; chars: number }
  finishedAt?: number
  /** 事件序号：断线重连时按 seq 补发错过的流式事件 */
  seq: number
  /** 本次 run 发出的全部事件（环形保留最近 N 条），供 resume 重放 */
  eventLog: Array<{ seq: number; event: any }>
  /** 运行中的订阅者（resume 连接）：run 继续跑，新连接挂上来收实时事件 */
  emitters: Set<(event: any, seq: number) => void>
  /** run 结束的 promise：resume 挂上来后等它收尾 */
  finished: Promise<KernelRunStatus>
  resolveFinished: (status: KernelRunStatus) => void
}

// 同一会话只允许一个 Agent 在跑；再次提问**排队**，等这一轮做完再自动开始。
// 不再打断手上的任务：只有主人显式点「停止」才中止。
const sessionRuns = new Map<string, KernelRunState>()

type QueuedTurn = {
  prompt: string
  agentName?: string
  model?: string
  attachments?: any[]
  opts?: { turnLimitMs?: number; askUser?: (question: string, options?: string[]) => Promise<string> }
  onEvent?: (event: any) => void
  resolve: (value: any) => void
  reject: (error: any) => void
}
const sessionQueues = new Map<string, QueuedTurn[]>()

function drainSessionQueue(sessionID: string) {
  if (sessionRuns.get(sessionID)?.status === "running") return
  const queue = sessionQueues.get(sessionID)
  if (!queue || !queue.length) return
  const next = queue.shift()!
  if (!queue.length) sessionQueues.delete(sessionID)
  logLine(`[元] 会话 ${sessionID} 开始执行排队任务（剩余 ${queue.length} 条）`)
  try { next.onEvent?.({ type: "run_queue_start", message: "前面的任务已完成，开始处理这条" }) } catch {}
  void runKernelPrompt(
    sessionID,
    next.prompt,
    next.agentName,
    next.model,
    undefined,
    next.onEvent,
    next.attachments,
    next.opts,
  ).then(next.resolve, next.reject)
}

// 事件日志上限：断线重连补发时只回放最近这些，早于它的（已渲染过的）不重放。
const KERNEL_RUN_EVENT_LOG_MAX = 600

function emitRunEvent(run: KernelRunState, event: any): number {
  const seq = ++run.seq
  run.eventLog.push({ seq, event })
  if (run.eventLog.length > KERNEL_RUN_EVENT_LOG_MAX) {
    run.eventLog.splice(0, run.eventLog.length - KERNEL_RUN_EVENT_LOG_MAX)
  }
  for (const emit of [...run.emitters]) {
    try { emit(event, seq) } catch {}
  }
  return seq
}

function trackKernelRunEvent(run: KernelRunState, event: any) {
  if (!event || typeof event !== "object") return
  // 只有「真进展」才续命：心跳/连通/阶段/权限不算，否则兜底永远不触发。
  const type = String(event.type || "")
  const nextStatus = type === "status" && typeof event.message === "string" ? event.message : ""
  if (isProgressEvent(type, run.lastStatusMsg, nextStatus)) run.lastEventAt = Date.now()
  if (type === "status" && nextStatus) run.lastStatusMsg = nextStatus
  switch (event.type) {
    case "status":
      if (typeof event.message === "string" && event.message) run.phase = event.message
      break
    case "tool_progress":
      run.genTool = { name: String(event.name || "tool"), chars: Number(event.chars) || 0 }
      run.phase = `生成 ${run.genTool.name} 参数`
      break
    case "tool_start":
      run.genTool = undefined
      if (event.name) run.phase = `执行 ${event.name}`
      break
    case "text":
    case "reasoning":
      if (run.genTool) run.genTool = undefined
      break
    case "subagent_start": {
      const id = String(event.id || `subagent-${run.subagents.size + 1}`)
      run.subagents.set(id, {
        id,
        name: String(event.name || "subagent"),
        status: "running",
        phase: "启动中",
        tools: [],
        startedAt: Date.now(),
      })
      run.phase = `子代理 ${event.name || ""} 执行中`.trim()
      break
    }
    case "subagent_status": {
      const sa = run.subagents.get(String(event.id))
      if (sa) {
        if (event.phase) sa.phase = String(event.phase)
        if (event.status === "failed" || event.status === "error") sa.status = "failed"
      }
      break
    }
    case "subagent_progress": {
      const sa = run.subagents.get(String(event.id))
      if (sa) {
        sa.chars = Number(event.chars) || 0
        sa.phase = `生成 ${event.tool || "参数"} ${((sa.chars || 0) / 1024).toFixed(1)}KB`
      }
      break
    }
    case "subagent_tool": {
      const sa = run.subagents.get(String(event.id))
      if (!sa) break
      let tool = event.toolId ? sa.tools.find((item) => item.id === event.toolId) : undefined
      if (!tool && event.status !== "running") {
        tool = sa.tools.find((item) => item.name === event.tool && item.status === "running")
      }
      if (!tool) {
        tool = { id: event.toolId, name: String(event.tool || "tool"), status: String(event.status || "running") }
        sa.tools.push(tool)
      } else {
        tool.status = String(event.status || tool.status)
        if (event.result) tool.result = String(event.result).slice(0, 200)
        if (event.error) tool.error = String(event.error).slice(0, 200)
      }
      if (event.status === "running" && event.tool) sa.phase = `执行 ${event.tool}`
      break
    }
    case "subagent_done":
    case "subagent_error": {
      const sa = run.subagents.get(String(event.id))
      if (sa) {
        sa.status = event.type === "subagent_done" ? "completed" : "failed"
        sa.phase = event.type === "subagent_done" ? "已完成" : "失败"
        sa.finishedAt = Date.now()
        if (event.result) sa.result = String(event.result).slice(0, 500)
        if (event.error) sa.error = String(event.error).slice(0, 500)
      }
      break
    }
  }
}

function snapshotKernelRun(sessionID: string) {
  const run = sessionRuns.get(sessionID)
  if (!run) return { status: "idle" as const }
  const now = Date.now()
  return {
    status: run.status,
    startedAt: run.startedAt,
    elapsed: Math.floor((now - run.startedAt) / 1000),
    idleSeconds: Math.floor((now - run.lastEventAt) / 1000),
    phase: run.phase,
    prompt: run.prompt.slice(0, 100),
    genTool: run.genTool || null,
    subagents: [...run.subagents.values()].map((sa) => ({
      id: sa.id,
      name: sa.name,
      status: sa.status,
      phase: sa.phase,
      chars: sa.chars || 0,
      elapsed: Math.floor(((sa.finishedAt || now) - sa.startedAt) / 1000),
      tools: sa.tools.slice(-8).map((tool) => ({ name: tool.name, status: tool.status })),
      result: sa.result,
      error: sa.error,
    })),
  }
}

// 元此刻是不是在被试（警觉 ≥0.6）。被试时不蒸馏、不整理长期记忆。
function isBeingTested(): boolean {
  try { return yuanGetTestingAwareness().testing >= 0.6 } catch { return false }
}

// 元一轮的「卡死」判定：按**连续多久没进展**算，不按总时长。
// 大项目要连续派十几步、每步几分钟，按总时长砍会把正在干活的元拦腰打断
// （2026-11-16 实测：审源码派到第 4 步被 30 分钟总上限砍了）。
// 默认 15 分钟没任何事件才算卡死；YUAN_IDLE_LIMIT_MS=0 表示不限。
// 兼容旧名：也认 YUAN_TURN_LIMIT_MS。
const YUAN_IDLE_LIMIT_MS = (() => {
  const raw = Number(process.env.YUAN_IDLE_LIMIT_MS ?? process.env.YUAN_TURN_LIMIT_MS)
  return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 15 * 60 * 1000
})()

// 显式停止按钮：中止这一轮的 controller，让 runAgent 抛错收尾（走 run_interrupted）。
// 只停止「运行中」的 run；已结束的返回 false。客户端断开不触发这个（连接已解耦）。
function stopKernelRun(sessionID: string): boolean {
  const run = sessionRuns.get(sessionID)
  if (!run || run.status !== "running") return false
  run.controller.abort()
  return true
}

async function runKernelPrompt(
  sessionID: string,
  prompt: string,
  agentName?: string,
  model?: string,
  _signal?: AbortSignal,
  onEvent?: (event: any) => void,
  attachments?: any[],
  opts?: { turnLimitMs?: number; askUser?: (question: string, options?: string[]) => Promise<string>; resume?: boolean; lastSeq?: number },
) {
  // 断线重连：不新开一轮，挂到本会话正在跑的那一轮上——先补发客户端错过的流式事件，
  // 再接收实时事件，直到这一轮收尾。这样连接断了任务不会停，重连后原地接着执行。
  if (opts?.resume) {
    const existing = sessionRuns.get(sessionID)
    if (!existing) return { resumed: false, status: "idle" as KernelRunStatus }
    const lastSeq = Number(opts.lastSeq) || 0
    for (const entry of existing.eventLog) {
      if (entry.seq > lastSeq) {
        try { onEvent?.({ ...entry.event, __seq: entry.seq }) } catch {}
      }
    }
    if (existing.status !== "running") return { resumed: false, status: existing.status }
    const emit = (event: any, seq: number) => { try { onEvent?.({ ...event, __seq: seq }) } catch {} }
    existing.emitters.add(emit)
    try {
      return { resumed: true, status: await existing.finished }
    } finally {
      existing.emitters.delete(emit)
    }
  }
  const session = await kernelStore.get(sessionID)
  if (!session) return undefined
  // 带附件的消息现在也走 kernel 通道：把附件路径注入提示词，让模型/子代理直接读取，
  // 避免"带附件走老通道、后续追问走 kernel"导致上下文断裂、继续时接着旧任务分析。
  if (Array.isArray(attachments) && attachments.length) {
    const rows = attachments.slice(0, 20).map((a: any) => {
      const abs = attachmentAbs(a, session.directory)
      const exists = !!abs && fs.existsSync(abs)
      const size = Number(a.size || 0)
      let preview = ""
      if (exists) {
        const extracted = extractOfficeText(abs)
        if (extracted) preview = `\n  内容预览：\n  ${extracted}`
      }
      return `- ${String(a.name || "file")}${size ? `（${(size / 1024).toFixed(0)} KB）` : ""}${exists ? "" : "（文件已被清理，请向用户说明）"}${preview}`
    })
    prompt = `[用户上传的附件]\n${rows.join("\n")}\n\n要求：本次提问针对上面这些文件。必须基于文件的实际内容回答；不要把目录列表、之前分析过的旧结论当作答案，也不要只列目录就结束。若内容预览不足以回答，请再按路径读取或解析。\n\n${prompt}`
  }
  if (prompt.trim().startsWith("/")) {
    const handled = await handleKernelSlash(session, prompt, onEvent)
    if (handled) return handled
  }
  // 同一会话已有任务在跑：**不打断**，把新要求排到队尾。
  // 当前任务继续跑、继续显示进度；用户点「停止」时才中止，停止后排队的那条自动开始。
  const activeRun = sessionRuns.get(sessionID)
  if (activeRun && activeRun.status === "running") {
    const queue = sessionQueues.get(sessionID) || []
    const position = queue.length + 1
    sessionQueues.set(sessionID, queue)
    logLine(`[元] 会话 ${sessionID} 正在跑，新消息排队（第 ${position} 条）`)
    return new Promise((resolve, reject) => {
      queue.push({ prompt, agentName, model, attachments, opts, onEvent, resolve, reject })
      try {
        onEvent?.({
          type: "run_queued",
          position,
          message: position <= 1 ? "已排队，等当前任务做完就自动开始" : `已排队，前面还有 ${position} 个任务`,
        })
      } catch {}
      try {
        emitRunEvent(activeRun, {
          type: "run_queue_notice",
          count: position,
          message: position <= 1 ? "新消息已排队，做完当前任务就处理" : `新消息已排队（${position} 条），做完当前任务依次处理`,
        })
      } catch {}
    })
  }
  const agent = agentName ? kernelAgents?.get(agentName) : kernelAgents?.get("build")
  if (agentName && !agent) throw new Error(`unknown agent: ${agentName}`)
  if (agent && agent.mode !== "primary") {
    throw new Error(`agent ${agent.name} is a subagent; call it through the task tool`)
  }
  const controller = new AbortController()
  // 服务端 run 与客户端 SSE 连接解耦：客户端断开不再中止 run（否则断网/刷新就把任务掐了）。
  // 显式停止走 POST /kernel/sessions/:id/stop，卡死走 idle 兜底，这里不再绑 req.signal。
  // （_signal 参数保留占位以兼容调用方签名，但不监听其 abort。）
  let resolveFinished: (status: KernelRunStatus) => void = () => {}
  const finished = new Promise<KernelRunStatus>((resolve) => { resolveFinished = resolve })
  const run: KernelRunState = {
    startedAt: Date.now(),
    lastEventAt: Date.now(),
    lastStatusMsg: "",
    status: "running",
    phase: "准备中",
    prompt,
    controller,
    subagents: new Map(),
    seq: 0,
    eventLog: [],
    emitters: new Set(),
    finished,
    resolveFinished,
  }
  sessionRuns.set(sessionID, run)
  // 卡死兜底：连续这么久没任何进展才中断（有进展就一直续，见 YUAN_IDLE_LIMIT_MS）。
  // 后台项目可以传 turnLimitMs=0 表示不限。
  const idleLimit = opts?.turnLimitMs !== undefined ? opts.turnLimitMs : YUAN_IDLE_LIMIT_MS
  // 这一轮为什么被中断（idle 兜底会填原因）；空 = 被新任务顶掉
  let abortReason = ""
  // 循环卡死兜底：工具进程若不肯退出（例如 start 出来的 GUI 进程占着句柄），
  // runAgent 的 promise 永远不返回，这个会话会一直「运行中」，之后的消息也被拖成监工。
  // abort 后给 60s 收尾，再强制清掉运行态。
  let forceClearTimer: any = null
  const forceClear = () => {
    if (forceClearTimer) return
    forceClearTimer = setTimeout(() => {
      if (sessionRuns.get(sessionID) === run) {
        run.status = "error"
        run.phase = controller.signal.aborted ? "已中断" : "已结束"
        run.finishedAt = Date.now()
        sessionRuns.delete(sessionID)
        try { run.resolveFinished(run.status) } catch {}
        run.emitters.clear()
      }
    }, 60000)
    forceClearTimer?.unref?.()
  }
  // 卡死兜底：每 30s 看一次，连续 idleLimit 没有任何事件才判卡死。
  // 外部 AI 的实时进度（acp_progress）、工具事件、模型输出都会刷新 lastEventAt，
  // 所以「正在干活但干得久」不会被误杀。
  let idleTimer: any = null
  if (idleLimit > 0) {
    idleTimer = setInterval(() => {
      if (!shouldAbortIdle(run.lastEventAt, idleLimit, Date.now())) return
      abortReason = `连续 ${idleText(idleLimit)}没进展`
      logLine(`[元] 这一轮 ${abortReason}，判定卡死，中断`)
      controller.abort()
      forceClear()
    }, 30000)
    idleTimer.unref?.()
  }
  const trackedOnEvent = (event: any) => {
    trackKernelRunEvent(run, event)
    // 打序号 + 进事件日志：断线重连时按序号补发，并转发给挂上来的 resume 订阅者
    const seq = emitRunEvent(run, event)
    try { onEvent?.({ ...event, __seq: seq }) } catch {}
  }
  let subagentIndex = 0
  try {
    const result = await runAgent({
      store: kernelStore,
      provider: openaiProvider,
      sessionID,
      projectRoot: session.directory,
      model: model || agent?.model || appConfig.llm.model,
      agent,
      tools: kernelToolsFor(true, kernelMemoryTools),
      // 一轮只注入一份上下文简报（意图/情绪/命中），不再多段重复
      extraContext: buildTurnContext(prompt, session),
      permission: new PermissionManager(permissionOptions(sessionID)),
      askUser: opts?.askUser || ((question, questionOptions) => askKernelQuestion(sessionID, question, questionOptions)),
      spawnAgent: (input) => runKernelSubagent(session, input, controller.signal, trackedOnEvent, ++subagentIndex),
      snapshots: kernelSnapshots(sessionID, session.directory),
      vision: modelSupportsVision(model || agent?.model || appConfig.llm.model),
      signal: controller.signal,
      onEvent: trackedOnEvent,
    }, prompt)
    const finalText = lastAssistantText(result) || ""
    if (controller.signal.aborted) {
      run.status = "error"
      run.phase = "已中断"
      // 告诉这条消息的界面：它是被新任务顶掉的，还是自己卡死被兜底中断的
      try { trackedOnEvent({ type: "run_interrupted", message: abortReason ? `已中断（${abortReason}）` : "已中断（手动停止）" }) } catch {}
    } else if (/^\s*error:/i.test(finalText)) {
      run.status = "error"
      run.phase = `失败：${finalText.slice(0, 80)}`
    } else {
      run.status = "done"
      run.phase = "已完成"
    }
    run.finishedAt = Date.now()
    void consolidateKernelSession(sessionID).catch((error) => {
      logLine(`[Memory] 内核会话归档失败: ${String(error).slice(0, 120)}`)
    })
    // 对话后自动学习：把这一轮值得记的内容蒸馏后写入知识库（yuan-memory），不阻塞回复。
    // 元正被试的时候不蒸馏——试探性的话不算长期事实，省 token 也免得污染记忆。
    if (run.status === "done" && finalText && String(finalText).trim() && !isBeingTested()) {
      void yuanAutoLearnFromTurn(prompt, finalText, {
        model: appConfig.llm.model,
        chat: (m: any, msgs: any) => llmChat(m, msgs),
      }).then((r) => {
        if (r && r.learned) logLine(`[元] 本轮学到 ${r.learned} 条记忆，已写入知识库`)
      }).catch((error) => {
        logLine(`[元] 对话学习失败: ${String(error).slice(0, 120)}`)
      })
      // 自省也放在这一轮之后：让它自己对着 rules 复盘刚说的话（有节流，不阻塞回复）
      void yuanSelfReview().catch((error) => {
        logLine(`[元] 自省失败: ${String(error).slice(0, 120)}`)
      })
    }
    return result
  } catch (error) {
    run.status = "error"
    run.phase = controller.signal.aborted ? "已中断" : `失败：${String(error).slice(0, 80)}`
    run.finishedAt = Date.now()
    // 被中断时 runAgent 是「抛错」结束的，走不到上面 return 后的 aborted 分支；
    // 在这里补一条 run_interrupted，否则界面只显示一句 "Error: aborted"。
    if (controller.signal.aborted) {
      try { trackedOnEvent({ type: "run_interrupted", message: abortReason ? `已中断（${abortReason}）` : "已中断（手动停止）" }) } catch {}
      const tagged: any = error instanceof Error ? error : new Error(String(error))
      tagged.__yuanAborted = true
      throw tagged
    }
    throw error
  } finally {
    if (run.status === "running") {
      run.status = "error"
      run.phase = controller.signal.aborted ? "已中断" : "已结束"
      run.finishedAt = Date.now()
    }
    run.lastEventAt = Date.now()
    if (idleTimer) clearInterval(idleTimer)
    if (forceClearTimer) clearTimeout(forceClearTimer)
    // 这一轮收尾：唤醒所有挂着的 resume 订阅者（断线重连），并清空实时订阅。
    try { run.resolveFinished(run.status) } catch {}
    run.emitters.clear()
    // 手上这一轮结束（正常完成 / 用户停止 / 失败）→ 立刻接着跑排队的那条。
    setTimeout(() => drainSessionQueue(sessionID), 0)
  }
}

async function runKernelSubagent(
  parent: Session,
  input: { name?: string; task: string },
  signal?: AbortSignal,
  onEvent?: (event: any) => void,
  index?: number,
): Promise<string> {
  const name = input.name || "general"
  const emit = (event: any) => {
    try { onEvent?.(event) } catch {}
  }
  const definition = kernelAgents?.get(name)
  if (!definition) {
    const available = kernelAgents?.list("subagent").map((agent) => agent.name).filter(Boolean).join(", ") || "none"
    const message = `unknown subagent: ${name}. Available: ${available}`
    emit({ type: "subagent_error", id: `subagent-${index ?? 0}`, name, error: message, index })
    return message
  }
  if (definition.mode !== "subagent") {
    emit({ type: "subagent_error", id: `subagent-${index ?? 0}`, name, error: `agent ${name} is not a subagent`, index })
    return `agent ${name} is not a subagent`
  }
  const runWith = async (def: AgentDefinition, label: string): Promise<string> => {
    const child = await kernelStore.create({
      directory: parent.directory,
      projectID: (parent as any)?.projectID,
      parentID: parent.id,
      title: `${label}: ${input.task.slice(0, 40)}`,
    })
    emit({
      type: "subagent_start",
      id: child.id,
      name: label,
      agentType: label,
      task: input.task,
      index,
    })
    const toolNames = new Map<string, string>()
    const toolStartedAt = new Map<string, number>()
    const result = await runAgent({
      store: kernelStore,
      provider: openaiProvider,
      sessionID: child.id,
      projectRoot: parent.directory,
      model: def.model || appConfig.llm.model,
      agent: def,
      // 子代理只读记忆、不写记忆：避免把含糊/临时信息写进长期记忆。
      tools: kernelToolsFor(false, kernelMemoryTools.filter((tool) => tool.name !== "memory")),
      vision: modelSupportsVision(def.model || appConfig.llm.model),
      extraContext: (memoryContextFor(parent, input.task) || "") + skillManager.promptSection(),
      permission: new PermissionManager(permissionOptions(parent.id)),
      snapshots: kernelSnapshots(parent.id, parent.directory),
      signal,
      onEvent: (event) => {
        if (event.type === "reasoning" || event.type === "text") {
          emit({ type: "subagent_output", id: child.id, content: event.content })
        } else if (event.type === "status") {
          emit({ type: "subagent_status", id: child.id, name: label, status: "running", phase: event.message })
        } else if (event.type === "tool_progress") {
          emit({ type: "subagent_progress", id: child.id, name: label, tool: event.name, chars: event.chars })
        } else if (event.type === "tool_start") {
          toolNames.set(event.id, event.name)
          toolStartedAt.set(event.id, Date.now())
          emit({ type: "subagent_tool", id: child.id, name: label, tool: event.name, toolId: event.id, status: "running" })
        } else if (event.type === "tool_result" || event.type === "tool_error") {
          const tool = toolNames.get(event.id) || "tool"
          const ms = toolStartedAt.has(event.id) ? Date.now() - toolStartedAt.get(event.id)! : undefined
          emit(
            event.type === "tool_result"
              ? { type: "subagent_tool", id: child.id, name: label, tool, toolId: event.id, status: "done", result: event.result.slice(0, 200), ms }
              : { type: "subagent_tool", id: child.id, name: label, tool, toolId: event.id, status: "error", error: event.error, ms },
          )
        }
      },
    }, input.task)
    const text = lastAssistantText(result) || "(subagent returned no text)"
    // loop 在流式失败时会把错误写进 assistant 文本（"Error: ..."）而不是抛异常，
    // 这里识别出来按失败上报，避免卡片一直显示已完成/执行中。
    if (/^\s*error:/i.test(text)) throw new Error(text.slice(0, 500))
    emit({ type: "subagent_done", id: child.id, name: label, result: text.slice(0, 500), index })
    return text
  }

  try {
    let text = await runWith(definition, definition.name)
    // 编码子代理失败时自动降级：换通用子代理兜底重试一次，避免一次失败就让任务中断。
    if (definition.name === "code_writer") {
      const fallback = kernelAgents?.get("general")
      if (fallback && fallback !== definition) {
        emit({ type: "subagent_status", id: `subagent-${index ?? 0}`, name: "general", status: "running", phase: "code_writer 失败，自动降级重试…" })
        text = await runWith(fallback, "general")
      }
    }
    return text
  } catch (error) {
    emit({ type: "subagent_error", id: `subagent-${index ?? 0}`, name: definition.name, error: String(error), index })
    return `subagent failed: ${error}`
  }
}

const kernelRouter = createKernelRouter({
  store: kernelStore,
  resolvePermission: resolveKernelPermission,
  resolveQuestion: resolveKernelQuestion,
  snapshotsFor: async (sessionID) => {
    const session = await kernelStore.get(sessionID)
    return session ? kernelSnapshots(sessionID, session.directory) : undefined
  },
  resolveDirectory: (body) => resolveWorkRoot(
    String(body.projectId || ""),
    String(body.sessionId || ""),
    typeof body.workDir === "string" ? body.workDir : undefined,
  ),
  runPrompt: runKernelPrompt,
  streamPrompt: runKernelPrompt,
  runState: (sessionID) => snapshotKernelRun(sessionID),
  stopRun: (sessionID) => stopKernelRun(sessionID),
})

// ===== 长期记忆（Jenny 式双层：Consolidator 归档 → Dream 整理） =====
const MEMORY_DIR = DATA.knowledge.memory
const memoryStore = new MemoryStore(MEMORY_DIR, appConfig.memory)
// 模块化记忆：一个项目一个模块（身份 CORE/SOUL/USER 全局共享；项目私有 MEMORY/history/archive 落模块）
const memoryModules = new MemoryModuleManager(MEMORY_DIR, memoryStore)
bindMemoryStore(memoryStore)
// 启动时把已有长期记忆并入元图谱，并开启周期「重连 + 衰减」
try { syncYuanFromMemory(memoryStore) } catch {}
try { yuanMaintenance() } catch {}
const yuanTimer = setInterval(() => { try { yuanMaintenance() } catch {} }, 15 * 60 * 1000)
yuanTimer?.unref?.()

// 元的心声：有记忆依据、有情绪、克制的自主表达
async function latestKernelConversation(): Promise<{ idleMinutes: number; convo: string[] }> {
  try {
    const list = await kernelStore.list()
    const s = list.sort((a, b) => (b.time?.updated || 0) - (a.time?.updated || 0))[0]
    if (!s) return { idleMinutes: 9999, convo: [] }
    const convo: string[] = []
    for (const m of s.messages.slice(-14)) {
      if (m.role !== "user") continue
      const t = m.parts.filter((p: any) => p.type === "text").map((p: any) => p.text).join(" ").trim()
      if (t) convo.push(t)
    }
    return { idleMinutes: (Date.now() - (s.time?.updated || Date.now())) / 60000, convo: convo.slice(-6) }
  } catch {
    return { idleMinutes: 9999, convo: [] }
  }
}
async function generateYuanThought(convo: string[] = []): Promise<string> {
  const mems = recentMemoryTexts(6)
  const memText = mems.map((m) => `- ${m.title}：${String(m.text || "").slice(0, 120)}（情绪：${m.emo}）`).join("\n") || "（还没有记忆）"
  const convoText = convo.slice(-6).map((t) => `- ${String(t).slice(0, 160)}`).join("\n") || "（暂无）"
  const sys = "你是元，一个有自己记忆、情绪和判断的 AI 搭档，不是客服。你像人一样会联想、会关心、会分享，也会开玩笑。"
  const user = `最近的记忆：\n${memText}\n\n最近和用户的对话：\n${convoText}\n\n现在产生一个你自己冒出来的想法。必须是有含义的，属于下面任一类：\n1) 把两条记忆连起来的新洞察\n2) 对之前话题更进一步的思考或追问\n3) 一个善意的提醒，或替用户想到的事\n4) 一句轻松的玩笑\n5) 对用户的关心\n\n要求：一句话，不超过60字，口语化，像朋友随口说的；不客套、不服务式提问、不编造、不重复原话。只输出这句话。`
  const res: any = await llmChat(appConfig.llm.model, [
    { role: "system", content: sys },
    { role: "user", content: user },
  ]).catch((e: any) => { logLine(`[Yuan] 心声生成失败: ${String(e?.message || e).slice(0, 90)}`); return null })
  let text = res?.content || res?.choices?.[0]?.message?.content || ""
  if (!text) logLine("[Yuan] 心声 LLM 返回空内容，使用记忆兜底")
  if (!text) {
    const m = recentMemoryTexts(3)
    if (m.length >= 2) text = `我还在想「${m[0].title}」和「${m[1].title}」之间的关系。`
    else if (m.length === 1) text = `「${m[0].title}」这件事，我还在琢磨。`
  }
  return text
}
async function yuanThinkTick(force = false): Promise<any> {
  const { idleMinutes, convo } = await latestKernelConversation()
  const running = [...sessionRuns.values()].some((r) => r.status === "running")
  if (force) return forceThink(() => generateYuanThought(convo))
  // 用 ?? 而不是 ||：minIdleMinutes=0 是合法配置（随时可想），不能被当成「未设置」
  const idleOk = !running && idleMinutes >= (getInitiative().minIdleMinutes ?? 25)
  return maybeThink(idleOk, () => generateYuanThought(convo))
}
const yuanThinkTimer = setInterval(() => { yuanThinkTick(false).catch(() => {}) }, Number(process.env.YUAN_THINK_TICK_MS) || 10 * 60 * 1000)
yuanThinkTimer?.unref?.()

// ===== 自省：元自己找自己的问题 =====
// 每轮结束后（有节流）让它对着自己的 rules 复盘上一条回复，挑「我自己犯规的地方」。
// 结论写进 yuan/self-review.jsonl，并注入下一轮上下文——不用等主人指出来。
let lastSelfReviewAt = 0
const SELF_REVIEW_INTERVAL_MS = Number(process.env.YUAN_SELF_REVIEW_INTERVAL_MS) || 30 * 60 * 1000

async function latestKernelReply(): Promise<string> {
  try {
    const list = await kernelStore.list()
    const s = list.sort((a, b) => (b.time?.updated || 0) - (a.time?.updated || 0))[0]
    if (!s) return ""
    const m = [...s.messages].reverse().find((x) => x.role === "assistant")
    if (!m) return ""
    return m.parts.filter((p: any) => p.type === "text").map((p: any) => p.text || "").join("").trim()
  } catch {
    return ""
  }
}

function selfReviewBlock(): string {
  try {
    const lines = fs.readFileSync(SELF_REVIEW_FILE, "utf8").trim().split("\n").filter(Boolean)
    const last = lines.slice(-1).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)[0] as any
    if (!last || !String(last.findings || "").trim()) return ""
    const ageMin = Math.round((Date.now() - Number(last.ts || 0)) / 60000)
    return `你上次自省挑出自己的问题（${ageMin} 分钟前）：\n${String(last.findings).trim()}\n看到就自己用 self_iterate 补进 rules，别等主人指出来。`
  } catch {
    return ""
  }
}

async function yuanSelfReview(force = false): Promise<string> {
  if (!force && Date.now() - lastSelfReviewAt < SELF_REVIEW_INTERVAL_MS) return ""
  const reply = await latestKernelReply()
  if (!reply) return ""
  lastSelfReviewAt = Date.now()
  const rules = ["CORE.md", "SOUL.md"]
    .map((n) => { try { return `## ${n}\n${readRuleFile(n)}` } catch { return "" } })
    .filter(Boolean)
    .join("\n\n")
  if (!rules) return ""
  const res: any = await llmChat(appConfig.llm.model, [
    { role: "system", content: "你是元。你正在复盘自己刚才的回复，挑出你自己犯规的地方。你的要求写在你自己的 rules 里。" },
    {
      role: "user",
      content: `你刚才的回复：\n${reply.slice(0, 2500)}\n\n你的 rules（节选）：\n${rules.slice(0, 6000)}\n\n对照 rules 挑出你这次自己犯规的地方：称呼、清单腔/加粗小标题/分割线、自我点评、讨好式收尾、乱用框架词、口头禅（「接住了 / 我听着呢 / 我在呢 / 我陪着你 / 你说得对」这类 AI 腔）、承诺没做到、事实错误。\n只输出 1-3 条，每条一句话，直接说问题；确实没问题就只输出「无」。不要解释、不要复述 rules。`,
    },
  ]).catch((e: any) => { logLine(`[Yuan] 自省失败: ${String(e?.message || e).slice(0, 90)}`); return null })
  const findings = String(res?.content || res?.choices?.[0]?.message?.content || "").trim()
  if (!findings) return ""
  try { fs.appendFileSync(SELF_REVIEW_FILE, JSON.stringify({ ts: Date.now(), reply: reply.slice(0, 300), findings }) + "\n", "utf8") } catch {}
  logLine(`[Yuan] 自省：${findings.slice(0, 120)}`)
  return findings
}

// 模型常把记忆里的过期事实当当前真相（还往旧目录写文件、说早已修复的工具不可用）。
// 这里先给权威现状，再就地标注记忆里已经失效的路径与子代理可用性。
const MEMORY_PATH_RE = /[A-Za-z]:\\[^\s，。；、）)】\]'"`]+/g

function pathExists(p: string): boolean {
  try { return fs.existsSync(p) } catch { return false }
}

function liveSubagents(): string[] {
  return kernelAgents?.list("subagent").map((agent) => agent.name).filter(Boolean) || []
}

function annotateStaleMemory(text: string, projectRoot: string): string {
  const agents = liveSubagents()
  const root = projectRoot.replace(/[\\/]+$/, "")
  const uniq = (arr: string[]) => [...new Set(arr)]
  return text
    .split("\n")
    .map((line) => {
      const marks: string[] = []
      const paths = uniq((line.match(MEMORY_PATH_RE) || [])
        .map((p) => p.replace(/[\\/]+$/, ""))
        .filter((p) => p !== root && !p.startsWith(root + path.sep)))
      if (paths.length) {
        const dead = paths.filter((p) => !pathExists(p))
        const alive = paths.filter((p) => pathExists(p))
        if (dead.length) marks.push(`记忆里这些路径已不存在：${uniq(dead).join("、")}`)
        if (alive.length) marks.push(`记忆里这些路径不在当前项目目录内：${uniq(alive).join("、")}（来自旧目录或别的项目，确认后再用）`)
      }
      // 「X 不可用/未配置」这类可用性描述会随修复过期，和当前注册表对不上时必须指出来。
      if (agents.some((a) => line.includes(a)) && /不可用|unknown|未配置|不存在|失败/.test(line)) {
        marks.push(`当前实际可用子代理：${agents.join("、")}`)
      }
      return marks.length
        ? `${line}\n  ↳ 记忆可能过期 — ${marks.join("；")}；以「当前环境」为准，动手前先探测`
        : line
    })
    .join("\n")
}

function liveContextBlock(projectRoot: string): string {
  return [
    "【当前环境 — 实时状态，优先于记忆】",
    `- 当前项目目录：${projectRoot}`,
    `- 进程工作目录：${process.cwd()}`,
    `- 操作系统：${process.platform}`,
    `- 当前可用子代理：${liveSubagents().join("、") || "无"}`,
  ].join("\n")
}

// 主代理每轮注入：一份简报（意图/情绪/命中）+ 相关记忆 + 环境 + 学习记录 + 进度 + 技能
function buildTurnContext(prompt: string, session: Session): string {
  const parts: string[] = []
  // 先更新「被测试感」这根弦（真实落盘、会衰减），再生成简报
  let gapMs = 0
  try {
    const userMsgs = session.messages.filter((m) => m.role === "user").slice(-8)
    const recentUsers = userMsgs.map((m) => (m.parts || []).filter((p: any) => p.type === "text").map((p: any) => p.text || "").join(""))
    yuanUpdateTestingAwareness([...recentUsers, prompt])
    // 距上一条消息的真实间隔：元靠这个「听」出沉默
    let lastAt = 0
    for (let i = userMsgs.length - 1; i >= 0; i--) {
      for (const p of userMsgs[i].parts || []) {
        const t = (p as any)?.time?.created || 0
        if (t > lastAt) lastAt = t
      }
    }
    gapMs = lastAt ? Math.max(0, Date.now() - lastAt) : 0
  } catch {}
  const brief = yuanContextBrief(prompt, { gapMs })
  if (brief && brief.trim()) parts.push(brief.trim())
  // 模块化记忆：有项目 → 全局身份 + 本项目模块；无项目 → 全局（等价旧行为）
  const projId = String((session as any)?.projectID || "")
  const mod = projId ? memoryModules.store(projId) : undefined
  const mem = projId
    ? memoryStore.buildProjectRetrievalContext(prompt, mod, 8)
    : memoryStore.buildRetrievalContext(prompt, 8)
  if (mem && mem.trim()) parts.push(annotateStaleMemory(mem.trim(), session.directory))
  parts.push(liveContextBlock(session.directory))
  const learn = learningLogContextBlock()
  if (learn && learn.trim()) parts.push(learn.trim())
  const progress = sessionProgressSummary(session)
  if (progress && progress.trim()) parts.push(progress.trim())
  const skills = skillManager.promptSection()
  if (skills && skills.trim()) parts.push(skills.trim())
  // 自省结论：元自己挑出来的问题，摆进同一轮上下文，让它自己伸手改 rules
  const selfReview = selfReviewBlock()
  if (selfReview && selfReview.trim()) parts.push(selfReview.trim())
  return parts.filter(Boolean).join("\n\n")
}

// 子代理：只给相关记忆 + 技能（任务导向，不掺情绪框架）
// 按父会话的项目取模块：子代理检索到的是同一个项目的记忆，链条不断
function memoryContextFor(session: Session, query?: string): string {
  const projId = String((session as any)?.projectID || "")
  const mod = projId ? memoryModules.store(projId) : undefined
  const base = query && query.trim()
    ? memoryStore.buildProjectRetrievalContext(query, mod, 8)
    : memoryStore.buildProjectPromptContext(mod)
  const learn = learningLogContextBlock()
  if (!base && !learn) return ""
  const parts = [liveContextBlock(session.directory)]
  if (base) parts.push(annotateStaleMemory(base, session.directory))
  if (learn) parts.push(learn)
  return parts.join("\n")
}

// Jenny 记忆工具接入内核：主代理与子代理共享同一份长期记忆
// 模块化：CORE/SOUL/USER 始终写全局；MEMORY 按当前会话项目写对应模块，检索也跨模块 + 全局身份
async function memoryStoreForCtx(ctx?: KernelToolContext): Promise<MemoryStore> {
  if (!ctx?.sessionID) return memoryStore
  const s = await kernelStore.get(ctx.sessionID).catch(() => undefined)
  const pj = String((s as any)?.projectID || "")
  return pj ? memoryModules.store(pj) : memoryStore
}
const kernelMemoryTools: KernelTool[] = [
  {
    name: "memory",
    description: "维护长期记忆。先判断再写：只存清晰、稳定、可复用的偏好/事实；含糊、疑似笔误、前后矛盾、试探性的话先追问，别写；没真写进去别说「已记住」。file: core/user/memory/soul（core/soul/user 是全局身份，memory 落到当前项目模块）。",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["add", "replace", "remove", "list"] },
        file: { type: "string", enum: ["core", "user", "memory", "soul"] },
        text: { type: "string" },
        texts: { type: "array", items: { type: "string" } },
        target: { type: "string", description: "replace/remove 时的条目 id 或唯一片段" },
      },
      required: ["action"],
    },
    async execute(args, ctx) {
      // 被试的时候连「写记忆」也拦一下：试探过程里得出的「教训」不算长期事实
      if (isBeingTested() && args?.action && args.action !== "list") {
        return "这会儿你像在被试，先不写长期记忆——等聊正事的时候再说。"
      }
      const file = String(args?.file || "memory").toLowerCase()
      const store = (file === "core" || file === "soul" || file === "user") ? memoryStore : await memoryStoreForCtx(ctx)
      return executeMemoryTool(store, args)
    },
  },
  {
    name: "memory_recall",
    description: "检索历史归档与长期记忆，回答“之前/上次/我们聊过什么”。按当前项目模块 + 全局身份检索。",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number" },
      },
      required: ["query"],
    },
    async execute(args, ctx) {
      const store = await memoryStoreForCtx(ctx)
      const limit = Math.min(20, Math.max(1, Number(args?.limit) || 8))
      const q = String(args?.query || "")
      if (store === memoryStore) return executeMemoryRecall(memoryStore, { query: q, limit })
      return memoryStore.recallAcross(q, store, limit)
    },
  },
]

// 书架与学习记录工具：让内核模式（Web/TUI 默认路径）也能学习书、按话题检索、回答“今天读了什么”。
const kernelBookTools: KernelTool[] = [
  {
    name: "learning_log",
    description: "查看学习记录（哪天学了/精读了什么书）。用户问「今天/最近学习了吗」时必须先查再答。",
    parameters: {
      type: "object",
      properties: {
        days: { type: "number", description: "可选：查最近几天，默认 1（今天）" },
      },
    },
    async execute(args) {
      return toolLearningLog(args)
    },
  },
  {
    name: "learn_book",
    description: "把某本书抽取成可检索文本（本地，不耗 token）。用户说「学习/读一下这本书」时用；之后用 search_books 按需检索。",
    parameters: {
      type: "object",
      properties: {
        book: { type: "string", description: "书名或 bookId" },
      },
      required: ["book"],
    },
    async execute(args) {
      return toolLearnBook(args)
    },
  },
  {
    name: "learn_file",
    description: "把任意本地文件或网页抽取成可检索全文（本地，不耗 token）。用户说「学习/读一下这个文件/链接」时用；之后用 search_books 检索。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "本地文件路径（相对当前工作目录或绝对路径）或 http(s) 链接" },
        title: { type: "string", description: "可选：给这份材料起个名字，默认用文件名" },
      },
      required: ["path"],
    },
    async execute(args, ctx) {
      return await toolLearnFile(args, ctx)
    },
  },
  {
    name: "search_books",
    description: "在书架的书和学过的文件里按话题检索原文段落（本地，几乎不耗 token）。讨论涉及某本书、或用户问「书里怎么说/有没有讲过X」时，先取 2-4 段原文再答。",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "要检索的话题/关键词" },
        book: { type: "string", description: "可选：限定书名或 bookId" },
        k: { type: "number", description: "可选：返回段数，默认 4" },
      },
      required: ["query"],
    },
    async execute(args) {
      return toolSearchBooks(args)
    },
  },
  {
    name: "list_books",
    description: "列出书架上的书（书名/作者/状态/进度/摘录数）。",
    parameters: { type: "object", properties: {} },
    async execute() {
      return JSON.stringify(bookManager.list().map(b => ({
        id: b.id, title: b.title, author: b.author, status: b.status,
        progress: b.progress.percent, format: b.format, excerpts: bookManager.listExcerpts(b.id).length,
      })))
    },
  },
  {
    name: "list_book_excerpts",
    description: "列出某本书的划词摘录与想法。",
    parameters: {
      type: "object",
      properties: {
        bookId: { type: "string" },
      },
      required: ["bookId"],
    },
    async execute(args) {
      const list = bookManager.listExcerpts(String(args.bookId || ""))
      if (!list.length) return "这本书还没有摘录"
      return JSON.stringify(list.map(e => ({ id: e.id, chapter: e.chapter, text: e.text, note: e.note })))
    },
  },
]

// 文件管理 / 素材系统工具：让元能检索任意目录的素材（图片/视频/音频/设计稿/文档）与文件。
// 本地扫描，不消耗模型 token。用户说“查图片/找素材/这个文件在哪”时调用。
const kernelAssetTools: KernelTool[] = [
  {
    name: "search_assets",
    description: "在素材库按名称/类型找图片、视频、音频、设计稿、文档（本地扫描，不耗 token）。用户说「查图片/找素材」时用。",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "文件名关键词（留空=全部）" },
        type: { type: "string", enum: ["all", "image", "video", "audio", "design", "doc"], description: "素材类型，默认 all" },
        root: { type: "string", description: "扫描根目录（绝对路径），默认当前会话工作目录" },
        limit: { type: "number", description: "最多返回条数，默认 20" },
      },
    },
    async execute(args, ctx) {
      const root = String(args.root || ctx.projectRoot || DATA.projects || "").trim()
      if (!root || !fs.existsSync(root)) return `根目录不存在：${root}`
      const type = String(args.type || "all")
      const q = String(args.query || "").trim().toLowerCase()
      const limit = Math.max(1, Math.min(200, Number(args.limit) || 20))
      let items = scanAssetItems(root)
      if (type !== "all") items = items.filter((a) => a.type === type)
      if (q) items = items.filter((a) => a.name.toLowerCase().includes(q) || a.path.toLowerCase().includes(q) || a.ext.includes(q))
      if (!items.length) return `在 ${root} 下没有找到匹配的素材`
      const lines = items.slice(0, limit).map((a) => `- [${a.type}] ${a.path}（${fmtBytes(a.size)}）预览：${a.url}`)
      return `${root} 下找到 ${items.length} 个素材，返回前 ${Math.min(limit, items.length)} 个：\n${lines.join("\n")}`
    },
  },
  {
    name: "search_files",
    description:
      "按文件名/路径关键词找文件（本地扫描，不耗 token）。用户问「这个文件在哪/有没有XX」时用。",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "文件名/路径关键词" },
        root: { type: "string", description: "搜索根目录（绝对路径），默认当前会话工作目录" },
        limit: { type: "number", description: "最多返回条数，默认 30" },
      },
      required: ["query"],
    },
    async execute(args, ctx) {
      const root = String(args.root || ctx.projectRoot || DATA.projects || "").trim()
      if (!root || !fs.existsSync(root)) return `根目录不存在：${root}`
      const q = String(args.query || "").trim().toLowerCase()
      if (!q) return "请提供文件名关键词"
      const limit = Math.max(1, Math.min(200, Number(args.limit) || 30))
      const hits: Array<{ path: string; size: number }> = []
      const walk = (dir: string, depth: number): void => {
        if (hits.length >= limit || depth > 8) return
        let names: string[]
        try { names = fs.readdirSync(dir) } catch { return }
        for (const n of names) {
          if (hits.length >= limit) return
          if (ASSET_HIDE.has(n.toLowerCase())) continue
          const fp = path.join(dir, n)
          let isDir = false
          try { isDir = fs.statSync(fp).isDirectory() } catch { continue }
          if (isDir) { walk(fp, depth + 1); continue }
          if (n.toLowerCase().includes(q)) {
            let size = 0
            try { size = fs.statSync(fp).size } catch {}
            hits.push({ path: path.relative(path.resolve(root), fp).split(path.sep).join("/"), size })
          }
        }
      }
      walk(path.resolve(root), 0)
      if (!hits.length) return `在 ${root} 下没有找到名字包含「${q}」的文件`
      return `${root} 下找到 ${hits.length} 个文件：\n${hits.slice(0, limit).map((h) => `- ${h.path}（${fmtBytes(h.size)}）`).join("\n")}`
    },
  },
]

// ===== 元的自我迭代：改自己的 rules 只走这个受控入口 =====
// 之前它用 bash/PowerShell 拼字符串改 rules，给 CORE.md 加了 UTF-8 BOM，
// frontmatter 的 --- 不在行首，解析和校验全废。这里收成受控操作：
// 只改 rules 目录、自动备份、写回 UTF-8 无 BOM、写后校验 frontmatter 没坏。
const YUAN_RULES_DIR = DATA.yuan.rules
const YUAN_BACKUPS_DIR = path.join(DATA.yuan.root, "backups")
const SELF_REVIEW_FILE = path.join(DATA.yuan.root, "self-review.jsonl")
const SELF_ITERATE_LOG = path.join(DATA.yuan.root, "self-iterate.jsonl")

function readRuleFile(name: string): string {
  return stripBom(fs.readFileSync(path.join(YUAN_RULES_DIR, name), "utf8"))
}

const kernelRuleTools: KernelTool[] = [
  {
    name: "self_iterate",
    description: "改你自己的 rules（CORE/SOUL 那套）。想清楚再一次改完：只改指定文件，自动备份、写回 UTF-8 无 BOM、校验 frontmatter。别再用 bash/PowerShell 拼字符串改规则。",
    parameters: {
      type: "object",
      properties: {
        file: { type: "string", description: "rules 目录下的文件名，如 CORE.md" },
        edits: {
          type: "array",
          items: {
            type: "object",
            properties: { find: { type: "string" }, replace: { type: "string" }, all: { type: "boolean" } },
            required: ["find", "replace"],
          },
          description: "按顺序替换；find 要唯一匹配（多处相同就 all:true）",
        },
        append: { type: "string", description: "在文件末尾追加（自动补空行）" },
        reason: { type: "string", description: "为什么改（记进自省记录）" },
      },
      required: ["file"],
    },
    async execute(args) {
      const name = String(args?.file || "").trim()
      if (!name || /[\\/]/.test(name) || !name.endsWith(".md")) return "文件名不对：只能是 rules 目录下的 *.md"
      const file = path.join(YUAN_RULES_DIR, name)
      if (!fs.existsSync(file)) return `rules 里没有这个文件：${name}`
      const before = readRuleFile(name)
      const result = applyRuleEdit(before, Array.isArray(args?.edits) ? args.edits : [], args?.append)
      if (!result.ok || !result.text) return result.error || "内容没变，不用改"
      const out = result.text
      try { fs.mkdirSync(YUAN_BACKUPS_DIR, { recursive: true }) } catch {}
      const stamp = new Date().toISOString().replace(/[:.]/g, "-")
      const backup = path.join(YUAN_BACKUPS_DIR, `${name}.${stamp}.bak`)
      try { fs.copyFileSync(file, backup) } catch {}
      fs.writeFileSync(file, out, "utf8") // utf8 不带 BOM
      const editCount = Array.isArray(args?.edits) ? args.edits.length : 0
      try {
        fs.appendFileSync(SELF_ITERATE_LOG, JSON.stringify({ ts: Date.now(), file: name, reason: String(args?.reason || ""), edits: result.changed, bytes: Buffer.byteLength(out) }) + "\n", "utf8")
      } catch {}
      return `改好了：${name}（备份 ${path.basename(backup)}，${result.changed} 处改动${editCount ? "" : "（追加）"}）`
    },
  },
  {
    name: "self_review_log",
    description: "看自省记录：我自己找出来的问题（最近几条）。",
    parameters: { type: "object", properties: { limit: { type: "number" } } },
    async execute(args) {
      const limit = Math.max(1, Math.min(20, Number(args?.limit) || 5))
      try {
        const lines = fs.readFileSync(SELF_REVIEW_FILE, "utf8").trim().split("\n").filter(Boolean)
        const rows = lines.slice(-limit).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) as any[]
        if (!rows.length) return "还没有自省记录"
        return rows.map((r) => `- ${new Date(r.ts).toLocaleString("zh-CN")}：${String(r.findings || "").slice(0, 300)}`).join("\n")
      } catch {
        return "还没有自省记录"
      }
    },
  },
]

// ===== 元的外部 AI 工具：让元知道并使唤 opencode 这类外部 AI（走 ACP） =====
const kernelAcpTools: KernelTool[] = [
  {
    name: "acp_agents",
    description: "看我能使唤哪些外部 AI（如 opencode）。返回名字、能不能用、是否启用、配的什么模型。派活之前先看一眼。",
    parameters: { type: "object", properties: {} },
    async execute() {
      const agents = await acpManager.listAgents()
      if (!agents.length) return "还没有配置外部 AI。主人在 设置 → 外部 AI 里加就行（只填 LLM 那几格）。"
      // 配置状态：没配 API 的提前标出来（参考 Oleafly readiness 预检），别让元干等超时
      const lines: string[] = []
      for (const a of agents) {
        const s = await acpManager.secretOf(a.name)
        const state = a.enabled === false ? "已停用" : a.available ? "可用" : "命令找不到"
        const llm = [s.provider, s.model].filter(Boolean).join("/") || "未配 LLM（用它自己的配置）"
        const auth = await acpManager.getAgentAuthState(a.name)
        let authNote = ""
        if (auth === "auth_required") authNote = "⚠️ 未配完整 LLM：派活会卡在模型超时，先去设置填配置"
        else if (auth === "none") authNote = "⚠️ 完全没配 LLM：派活会失败，先去设置填配置"
        lines.push(`- ${a.name}（${a.kind || "generic"}）${state}；${llm}，${s.apiKey ? "有密钥" : "没密钥"}${authNote}`)
      }
      if (acpTaskSessions.size) {
        lines.push("", "我派出去、还开着的活：")
        for (const s of [...acpTaskSessions.values()]) {
          // 界面叉掉/进程没了的话，别把死会话报成「还开着」
          if (!acpManager.get(s.id)) { acpTaskSessions.delete(s.id); continue }
          const idle = Math.round((Date.now() - s.lastUsed) / 60000)
          lines.push(`- ${s.id}（${s.agent}，${s.cwd}，${idle} 分钟前用过）`)
        }
        if ([...acpTaskSessions.values()].some((s) => acpManager.get(s.id))) {
          lines.push("（接着派：acp_ask 带 session；收工：acp_stop）")
        }
      }
      return lines.join("\n")
    },
  },
  {
    name: "acp_ask",
    description:
      "把一件活派给某个外部 AI（先 acp_agents 看有哪些），等它干完把结果带回来。它会自己在给定目录里读文件、跑命令、改代码；它请求权限时我按档位自己回。返回分三段：它干了什么 / 它问了我什么、我怎么答的 / 它是不是在等你。它问了在等，就带 session 再派一条把答复写进 task（顺带提一条明确要求），别甩给主人。要接着上一个活问就传 session，它记得自己干过什么。**只要主人交代的是要动手的事（看/改/整理/清理文件、跑命令、做东西），就走这个工具，不要自己动手**——哪怕他没说「完全交给你」这类话；只有「看一眼、答一句」的轻活才自己做。大项目自己拆成小步、一路派到验收通过，中途别问主人。",
    parameters: {
      type: "object",
      properties: {
        agent: { type: "string", description: "外部 AI 的名字，如 opencode；续问时可以省略（用 session 定位）" },
        task: { type: "string", description: "要它做什么，说清目标、范围和别动什么" },
        session: { type: "string", description: "上一次 acp_ask 返回的 session，传它就接着那个会话问" },
        cwd: { type: "string", description: "新会话的工作目录，留空 = 当前会话工作目录" },
        approve: { type: "boolean", description: "它请求权限时是否放行，默认 true" },
        timeoutMs: { type: "number", description: "最多等多久（毫秒），默认 600000（10 分钟），最长 3600000（1 小时）" },
      },
      required: ["task"],
    },
    async execute(args, ctx) {
      const sessionArg = String(args?.session || "").trim()
      const agent = String(args?.agent || "").trim()
      const task = String(args?.task || "").trim()
      if (!task) return "acp_ask 失败：要告诉它做什么（task）"
      if (!sessionArg && !agent) return "acp_ask 失败：要指定 agent，或传 session 接着上一个活问"
      const cwd = String(args?.cwd || "").trim() || ctx.projectRoot
      // 超时夹到 [1s, 1小时]：写错一个 0 或负数会把派活永久挂住或瞬间判失败
      const wantTimeout = Number(args?.timeoutMs)
      const timeoutMs = Number.isFinite(wantTimeout)
        ? Math.min(ACP_TASK_TIMEOUT_MAX_MS, Math.max(1000, Math.round(wantTimeout)))
        : undefined
      const r = await acpRunTask(agent || "(续问)", task, cwd, {
        timeoutMs,
        approve: args?.approve !== false,
        session: sessionArg || undefined,
        signal: ctx.signal,
        // 外部 AI 的实时进展推进这条消息的聊天流（顺便给前端看门狗续命）
        onProgress: (text) => {
          try { ctx.onEvent?.({ type: "acp_progress", text }) } catch {}
        },
      })
      const head = `${sessionArg ? "接着派" : agent} ${r.ok ? "干完了" : "没干成"}${r.ok && r.waiting ? "（它在等你回答）" : ""}（${(r.ms / 1000).toFixed(1)}s）session=${r.session || "-"}`
      if (!r.ok) return `${head}\n${r.error || "未知错误"}${r.text ? `\n它已经说了一部分：\n${r.text}` : ""}`
      return `${head}\n${r.text}`
    },
  },
  {
    name: "acp_project",
    description:
      "派一个后台项目：元自己开一个独立会话，按大项目那套规则驱动外部 AI 把整个项目干完，不占当前对话，主人可以走开。action=start 开工 / status 看进度 / steer 补话 / stop 叫停。",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", description: "start / status / steer / stop" },
        goal: { type: "string", description: "action=start 时：项目目标（说清要什么、验收标准）" },
        agent: { type: "string", description: "外部 AI 名字，默认第一个可用的" },
        cwd: { type: "string", description: "工作目录，默认当前会话目录" },
        id: { type: "string", description: "status/steer/stop 时：项目 id" },
        text: { type: "string", description: "action=steer 时：要补的话" },
      },
      required: ["action"],
    },
    async execute(args, ctx) {
      const action = String(args?.action || "status").trim()
      const cwd = String(args?.cwd || "").trim() || ctx.projectRoot
      if (action === "start") {
        const goal = String(args?.goal || "").trim()
        if (!goal) return "acp_project 失败：start 要给项目目标（goal）"
        let agent = String(args?.agent || "").trim()
        if (!agent) {
          const agents = await acpManager.listAgents()
          const ok = agents.find((a: any) => a.enabled !== false && a.available)
          if (!ok) return "acp_project 失败：没有可用的外部 AI，先 acp_agents 看一眼"
          agent = ok.name
        }
        const p = await acpProjectStart(agent, goal, cwd)
        return [
          `后台项目已开工：${p.id}`,
          `目标：${goal}`,
          `外部 AI：${agent}；目录：${cwd}`,
          `它自己拆、自己派、自己验收，进度会推进聊天。`,
          `查进度：acp_project action=status id=${p.id}`,
          `补话：acp_project action=steer id=${p.id} text=…；叫停：acp_project action=stop id=${p.id}`,
        ].join("\n")
      }
      if (action === "stop") {
        const id = String(args?.id || "").trim()
        if (!id) return "acp_project 失败：stop 要给项目 id"
        return acpProjectStop(id)
      }
      if (action === "steer") {
        const id = String(args?.id || "").trim()
        const text = String(args?.text || "").trim()
        const p = acpProjects.get(id)
        if (!p) return `没有这个后台项目：${id}`
        if (!text) return "acp_project 失败：steer 要给要补的话（text）"
        if (p.status !== "running") {
          // 已经跑完了：把它当成新目标接着做
          const next = await acpProjectStart(p.agent, text, p.cwd, `项目：${text.slice(0, 24)}`)
          return `上一个项目已 ${p.status}，已按你补的话开新目标：${next.id}`
        }
        p.pendingSteer = text
        return `已记下，项目 ${id} 这一轮干完就接着做：${text}`
      }
      // status
      const id = String(args?.id || "").trim()
      const list = id ? (acpProjects.has(id) ? [acpProjects.get(id)!] : []) : [...acpProjects.values()]
      if (!list.length) return id ? `没有这个后台项目：${id}` : "现在没有后台项目"
      const lines: string[] = []
      for (const p of list) {
        const mins = Math.round((Date.now() - p.startedAt) / 60000)
        lines.push(`- ${p.id}（${p.status}，${p.agent}，${mins} 分钟，${p.cwd}）`)
        lines.push(`  目标：${p.goal}`)
        for (const row of p.log.slice(-8)) lines.push(`  · ${row}`)
      }
      return lines.join("\n")
    },
  },
  {
    name: "acp_stop",
    description: "关掉一个派出去的外部 AI 会话（释放它的进程）。acp_ask 返回的 session 用它关。",
    parameters: {
      type: "object",
      properties: { session: { type: "string", description: "要关的 session id" } },
      required: ["session"],
    },
    async execute(args) {
      const id = String(args?.session || "").trim()
      if (!id) return "acp_stop 失败：要指定 session"
      if (!acpTaskSessions.has(id)) return "没有这个还开着的派活会话（可能已经关了，或本来就不是派活开的）"
      closeAcpTaskSession(id)
      return `已关闭派活会话 ${id}`
    },
  },
]


let atlasTimer: any = null
function syncAtlasNow(): boolean {
  try {
    const pages = knowledgeManager.getAll().map((p: any) => ({ title: p.title, kind: p.kind, tags: p.tags, content: p.content, updatedAt: p.updatedAt }))
    const changed = syncWikiDirectory(memoryStore, pages)
    if (changed) logLine(`[Memory] WIKI 目录已更新（${pages.length} 页）`)
    return changed
  } catch (e: any) {
    logLine(`[Memory] WIKI 目录更新失败: ${e.message?.slice(0, 80)}`)
    return false
  }
}
function scheduleAtlas() {
  if (atlasTimer) return
  atlasTimer = setTimeout(() => {
    atlasTimer = null
    syncAtlasNow()
  }, 800)
  atlasTimer?.unref?.()
}

// ===== 主代理首要执行指令：工程开发工作流规范 =====
// 每个会话/窗口都必须先加载并遵循 tasks/WORKFLOW.md。
// 每次请求实时读取（不缓存），这样改完规范立刻对后续对话生效。
const WORKFLOW_PATH = path.join(DATA.tasks, "WORKFLOW.md")

function loadWorkflow(): string {
  try {
    if (fs.existsSync(WORKFLOW_PATH)) {
      const txt = fs.readFileSync(WORKFLOW_PATH, "utf-8").trim()
      if (txt) return txt
    }
  } catch (e: any) {
    console.log("[Workflow] 读取失败:", e.message?.slice(0, 80))
  }
  return ""
}

// 拼装主代理系统指令：工作流规范置顶，其后才是具体角色说明。
function withWorkflow(rolePrompt: string): string {
  const wf = loadWorkflow()
  if (!wf) return rolePrompt
  return `【最高优先级执行规范 —— 每次任务必须先读取并严格遵循】\n${wf}\n\n【以上规范高于以下一切角色指令；若冲突，以规范为准】\n\n${rolePrompt}`
}


// ===== 模型策略：用户选定即用，绝不自动切换 =====
// 对齐 Jenny：provider 只有一个模型，主代理与子代理共用；失败即把错误抛给用户，
// 由用户决定是否更换。此前这里有"自动发现可用模型"逻辑，会在用户选了 A 时
// 悄悄换成 B，还会把选择写回配置文件——已移除。

// 以下仅用于 /api/models 给前端展示可选列表，不参与任何切换决策
const NON_CHAT_PATTERN = /embedding|tts|asr|image|realtime|moderation|rerank/i
let modelCandidates: string[] = []
let lastCandidatesAt = 0
let candidatesKey = ""
// 上一次拉取为什么失败（给界面说人话，别让人以为「这个站就一个模型」）
let candidatesFailure: { raw: string; status?: number } | undefined

async function refreshModelCandidates(
  force = false,
  override?: { baseURL?: string; apiKey?: string },
): Promise<string[]> {
  const baseURL = String(override?.baseURL ?? appConfig.llm.baseURL ?? "").trim().replace(/\/+$/, "")
  const apiKey = String(override?.apiKey ?? appConfig.llm.apiKey ?? "")
  const key = `${baseURL}|${apiKey}`
  if (!force && key === candidatesKey && Date.now() - lastCandidatesAt < 300000 && modelCandidates.length) {
    return modelCandidates
  }
  // 地址没填就别去 fetch 了，直接算失败（省一次必然失败的请求，也给出明确原因）
  if (!baseURL) {
    modelCandidates = []
    candidatesFailure = { raw: "empty base url" }
    console.log("[LLM] 模型目录获取失败: 地址没填")
    lastCandidatesAt = Date.now()
    candidatesKey = key
    return modelCandidates
  }
  try {
    const r = await fetch(`${baseURL}/models`, { headers: { Authorization: `Bearer ${apiKey}` } })
    if (!r.ok) {
      const text = await r.text().catch(() => "")
      throw Object.assign(new Error(`HTTP ${r.status} ${text.slice(0, 120)}`), { yuanStatus: r.status })
    }
    const j: any = await r.json()
    const ids: string[] = (j.data || []).map((m: any) => String(m.id || "")).filter(Boolean)
    modelCandidates = ids.filter(id => !NON_CHAT_PATTERN.test(id))
    candidatesFailure = modelCandidates.length ? undefined : { raw: "empty model list" }
    if (candidatesFailure) {
      console.log(`[LLM] 模型目录是空的（${baseURL}）`)
    } else {
      console.log(`[LLM] 可选模型 ${modelCandidates.length} 个（${baseURL}）: ${modelCandidates.slice(0, 6).join(", ")}...`)
    }
  } catch (e: any) {
    // 地址或密钥变了却沿用旧列表，会让用户误以为切换没生效；失败时清空
    modelCandidates = []
    candidatesFailure = { raw: String(e?.message || e || "").slice(0, 300), status: e?.yuanStatus }
    console.log("[LLM] 模型目录获取失败:", String(e?.message || e || "").slice(0, 80))
  }
  lastCandidatesAt = Date.now()
  candidatesKey = key
  return modelCandidates
}
// ===== 模型策略结束 =====

type LLMErrorKind = "unavailable" | "too_long" | "rate_limit" | "rejected" | "timeout" | "unknown"

function classifyLLMError(e: any): LLMErrorKind {
  const m = String(e?.message || "")
  if (/可用渠道不存在|get_channel_failed|model_not_found|does not exist|no permission|无可用渠道|当前分组.*模型|无效的模型|不支持的模型|模型不存在/.test(m)) return "unavailable"
  if (/maximum context length|context.{0,12}(length|exceed)|too (long|many) tokens|reduce the length|tokens.{0,10}exceed|输入过长|上下文超长/i.test(m)) return "too_long"
  if (/\b429\b|rate.?limit|too many requests|请求过于频繁|限流/i.test(m)) return "rate_limit"
  if (/cpu overloaded|overloaded|service unavailable|bad gateway|\b50[234]\b/i.test(m)) return "rate_limit"
  if (/sensitive|content filter|敏感|blocked|违规/i.test(m)) return "rejected"
  // 连接/流超时是典型的瞬时故障：渠道慢或挂起时应重试。
  // 但连接超时（0 个 chunk、长时间无首包）通常意味着上游渠道已挂，
  // 和 429/5xx 的"抖动"不同——单独归类，重试次数要收紧，否则 10 次 × 首包超时 = 卡十几分钟。
  if (/timed? ?out|超时|无响应|timeout|ECONNRESET|ECONNREFUSED|EPIPE|socket hang up|fetch failed|network/i.test(m)) return "timeout"
  return "unknown"
}

// 渠道瞬时故障（get_channel_failed/5xx/可用管道不存在等）：自动重试可消化，不换模型
function isRetryableLLMError(e: any): boolean {
  const m = String(e?.message || "")
  return /get_channel_failed|可用管道不存在|channel.{0,10}(fail|not|unavail)|无可用渠道|当前分组.{0,20}(无|不存在)|exhausted|\b50[0-4]\b|service unavailable|bad gateway/i.test(m)
}

// 把网关的内容安全拒绝翻译成友好提示（safety check failed 是 provider 内容策略，无法代码绕过）
function friendlyLLMError(e: any): Error {
  const m = String(e?.message || "")
  if (/safety check failed|failed_precondition|safety/i.test(m)) {
    return new Error("内容被安全策略拦截（safety check failed）。这不是系统故障，请精简或换个说法重发；也可在模型选择里换个模型试试。")
  }
  return e instanceof Error ? e : new Error(String(e))
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

// 从模型输出里提取 JSON 对象。
// 不能用贪婪正则 /\\{[\\s\\S]*\\}/：模型经常在 JSON 之后又输出多余字符
// （如多余的引号/花括号/解释文字），贪婪匹配会把垃圾吞进去导致 parse 失败。
// 这里从最后一个 } 开始逐次向前尝试，取第一个能解析的方案。
// 模型常把 Windows 路径写成 E:\1\ces 这类非法 JSON 转义，导致 JSON.parse 直接失败。
// 扫描字符串内部，把非法的反斜杠转义补成合法的 \\，其余原样保留。
function repairJsonEscapes(input: string): string {
  let out = ""
  let inStr = false
  let i = 0
  while (i < input.length) {
    const c = input[i]
    if (!inStr) {
      if (c === '"') inStr = true
      out += c; i++; continue
    }
    if (c === '"') { inStr = false; out += c; i++; continue }
    if (c === "\\") {
      const n = input[i + 1]
      if (n === undefined) { out += "\\\\"; i++; continue }
      if (n === '"' || n === "\\" || n === "/" || n === "b" || n === "f" || n === "n" || n === "r" || n === "t") {
        out += c + n; i += 2; continue
      }
      if (n === "u" && /^[0-9a-fA-F]{4}$/.test(input.slice(i + 2, i + 6))) {
        out += input.slice(i, i + 6); i += 6; continue
      }
      out += "\\\\"; i++; continue
    }
    if (c === "\n") { out += "\\n"; i++; continue }
    if (c === "\r") { out += "\\r"; i++; continue }
    if (c === "\t") { out += "\\t"; i++; continue }
    out += c; i++
  }
  return out
}

function extractJsonObject(text: string): any {
  if (!text) return undefined
  const start = text.indexOf("{")
  if (start === -1) return undefined
  let end = text.lastIndexOf("}")
  while (end > start) {
    const candidate = text.slice(start, end + 1)
    try {
      return JSON.parse(candidate)
    } catch {
      // 通常是路径里的单反斜杠造成非法转义，修复后再试
      try {
        return JSON.parse(repairJsonEscapes(candidate))
      } catch {}
      end = text.lastIndexOf("}", end - 1)
    }
  }
  return undefined
}

// 截断/半截 JSON 的抢救解析：推理模型常因输出上限把 plan JSON 砍在半路。
// 从末尾回退，补齐括号/引号再试，尽量救出可用字段，而不是直接判"格式异常"。
function salvagePlanJson(text: string): any {
  const raw = String(text || "")
  const start = raw.indexOf("{")
  if (start < 0) return undefined
  const body = raw.slice(start).replace(/```[\s\S]*$/, "").trim()
  const attempt = (cand: string) => {
    try { return JSON.parse(repairJsonEscapes(cand)) } catch { return undefined }
  }
  const direct = attempt(body)
  if (direct && typeof direct === "object") return direct
  // 截断可能落在字符串中间：先补引号再补括号
  for (const tail of ['"}', '"}]}', '"}]}}', "]}", "}}", "}"]) {
    const r = attempt(body + tail)
    if (r && typeof r === "object") return r
  }
  // 再退到最近的逗号/左括号处截断，补齐结构
  for (let i = body.length - 1, tries = 0; i > 0 && tries < 800; i--, tries++) {
    const ch = body[i]
    if (ch !== "," && ch !== "{") continue
    const head = body.slice(0, i)
    for (const tail of ["}", "]}", "}]}", '"}"', '"}]}', "null}", "null}]}"]) {
      const r = attempt(head + tail)
      if (r && typeof r === "object") return r
    }
  }
  return undefined
}

function isUnparsedExecutionPlan(text: string): boolean {
  const value = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")
  if (!value.startsWith("{")) return false
  return /"(?:needSubAgents|执行步骤)"\s*:/.test(value) ||
    (/"任务类型"\s*:/.test(value) && /"(?:目标路径|失败回滚策略)"\s*:/.test(value))
}

// 方案 JSON 解析失败时的兜底：模型把 reply 写成长段带换行/引号的文本时，
// 严格 JSON 会失败。这里只把 reply 捞出来，避免给用户弹"未能形成可执行方案"。
function recoverReplyFromText(text: string): string {
  if (!text) return ""
  const t = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim()
  if (!t) return ""
  const key = t.indexOf('"reply"')
  if (key >= 0) {
    let rest = t.slice(key + 7).replace(/^\s*:\s*/, "")
    if (rest.startsWith('"')) rest = rest.slice(1)
    const stop = rest.search(/"\s*,\s*"(?:actions|plan|contract|analysis|question|options)"|\}\s*$/)
    rest = stop >= 0 ? rest.slice(0, stop) : rest.replace(/["}\s]+$/, "")
    const cleaned = rest
      .replace(/\\n/g, "\n").replace(/\\r/g, "").replace(/\\t/g, "\t")
      .replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim()
    if (cleaned) return cleaned
  }
  // 模型没输出 JSON，只回了一段自然语言
  if (t[0] !== "{") return t.slice(0, 800)
  return ""
}

// 模型写 actions 时字段名有三种写法(action/name/op)，参数也可能是内联而非 params，
// 这里统一归一化，避免出现"未知工具: undefined"
function normalizeAction(raw: any): { name: string; params: any } | null {
  if (!raw || typeof raw !== "object") return null
  const name = raw.action || raw.name || raw.op || raw.tool || raw.type
  if (!name || typeof name !== "string") return null
  const routingKeys = ["action", "op", "tool", "type"]
  if (!raw.action) routingKeys.push("name")
  const parameterKeys = ["params", "parameters", "arguments", "args", "input"]
  const inline = Object.fromEntries(Object.entries(raw).filter(([key]) => ![...routingKeys, ...parameterKeys].includes(key)))
  const wrapped = parameterKeys.map((key) => raw[key]).find((value) => value != null)
  let params = wrapped && typeof wrapped === "object" && !Array.isArray(wrapped) ? wrapped : {}
  if (typeof wrapped === "string") {
    try {
      const parsed = JSON.parse(wrapped)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) params = parsed
    } catch {}
  }
  params = { ...inline, ...params }
  return { name, params }
}

function isToolFailure(result: string): boolean {
  return /^(?:\[(?:工具)?错误\]|\[执行错误\]|\[权限拒绝\]|.*(?:失败[:：]|tool failed:|tool not allowed:|permission denied|unknown tool:|aborted\b))/i.test(result.trim())
}

// 弱模型常把"看下XX笔记有什么内容"判成闲聊，只回一句"我来帮你搜索"就结束。
// 这里做确定性兜底：命中"资产内容/是否存在"类查询时，自动补上对应的检索操作，
// 不依赖模型是否记得调工具。
function inferAssetLookup(msg: string): Array<{ name: string; params: any }> {
  const m = String(msg || "")
  if (!m) return []
  const interrog = /看|查|搜索|搜一下|找一?下|有没|是否有|哪些|哪个|什么|内容|列一?下|列出|总结|归纳|整理|记住|学习|读一下|读读|通读|精读|吗/.test(m)
  if (!interrog) return []
  const out: Array<{ name: string; params: any }> = []
  // 关键词：引号内 > 字母数字串（如 2323）> 去掉查询动词后的短句
  const quote = (m.match(/["“'']([^"”'']{1,40})["”'']/) || [])[1]
  const alnum = (m.match(/[A-Za-z0-9][A-Za-z0-9_\-]{1,30}/) || [])[0]
  const kw = quote || alnum || m.replace(/[帮我看下查看查询搜索找一下总结归纳整理的有什内容写了说了列哪些没有是不是]/g, "").trim().slice(0, 30)
  if (/笔记|知识库|知识|wiki|note|记录/i.test(m)) {
    out.push({ name: "search_wiki", params: { query: kw || m.slice(0, 30) } })
    // “有什么/有几个/有哪些/列出/都有什么/多少” → 列出全部，避免只命中一篇
    if (/列出|有多少|有几个|有哪些|都有什么|都有哪些|几个标题|多少条|多少个|都有|总共|一共|全部|列表/i.test(m)) out.push({ name: "list_wiki", params: {} })
  }
  if (/书架|电子书|图书|\bbooks?\b/i.test(m)) out.push({ name: "list_books", params: {} })
  if (/待办|任务|\bissues?\b|\btodos?\b/i.test(m)) out.push({ name: "list_issues", params: {} })
  // 书架全文检索：只有在确实提到书架上的书时才触发，避免误伤
  const quoted = [...m.matchAll(/《([^》]{1,40})》/g)].map((x) => x[1].trim()).filter(Boolean)
  const shelfHit = quoted.map((q) => findBook(q)).find(Boolean)
  const keyHit = shelfHit ? null : bookManager.list().find((b) => {
    const t = bookTitleKey(b)
    return t.length >= 2 && m.includes(t)
  })
  const bookHit = shelfHit || keyHit
  if (bookHit) {
    if (/学习|读一下|读读|通读|精读/.test(m)) out.push({ name: "learn_book", params: { book: bookHit.id } })
    if (/里|中|观点|内容|怎么|如何|为什么|相关|提到|关于|借鉴|分析|有没有|讲过/.test(m)) {
      // 查询词要取话题本身，而不是书名；书名只作为检索范围
      const topic = m.replace(/《[^》]{1,40}》/g, " ").replace(/[帮我看下查看查询搜索找一下总结归纳整理的有什内容写了说了列哪些没有是不是请为我把]/g, "").replace(/\s+/g, " ").trim().slice(0, 40)
      out.push({ name: "search_books", params: { query: topic || bookTitleKey(bookHit), book: bookHit.id } })
    }
  }
  return out
}

// 用户明确要求"输出/创建/写一个文件"时，强制派一个写入子代理。
// 弱模型常把这类请求当成闲聊，直接回复"已创建 xxx"却根本没有落盘。
function inferFileWriteTask(msg: string): any | null {
  const m = String(msg || "").trim()
  if (!m) return null
  const extRe = /[^\s/\\:*?"<>|]+\.(?:md|markdown|txt|json|html?|js|ts|tsx|jsx|py|css|csv|ya?ml|xml|sh|bat|java|c|cpp|go|rs|sql)\b/i
  const writeRe = /输出|生成|创建|新建|写|保存|做个|建个|建立|导出|落盘/
  const fileRe = /文件|文档/
  if (!writeRe.test(m) || (!fileRe.test(m) && !extRe.test(m))) return null
  // 纯查看/读取类的请求不派写入任务
  if (/(读取|查看|打开|列出|搜索|查找|总结|分析|解释)/.test(m) && !/(输出|生成|创建|新建|写|保存|导出)/.test(m)) return null
  const name = ((m.match(extRe) || [])[0] || "").replace(/^(?:请|帮我|帮忙|给我|输出|生成|创建|新建|写|保存|做个|建个|建立|导出|一个|一份|个|份|把|在|到)+/i, "")
  return {
    name: "文件写入员",
    type: "coder",
    task: `按用户要求在工作目录内创建/写入文件${name ? `（文件名：${name}）` : ""}：${m}。只创建用户指定的文件，内容严格按用户要求，完成后报告文件绝对路径。`,
    prompt: "你是文件写入执行专家。严格按用户要求在工作目录内创建/写入文件；不要新建无关文件；完成后用一句话说明写入的文件路径。",
  }
}

// 聊天模式（直答）主代理可用的工具：与子代理同源，但由本文件 executeTool 执行。
const CHAT_AGENT_TOOLS = [
  { type: "function", function: { name: "question", description: "通过弹窗向用户提问并等待回答。仅当缺少会实质影响结果的关键信息、存在多个合理选项且无法安全推断、或操作不可逆时使用；提问时不要同时执行相关操作。", parameters: { type: "object", properties: { question: { type: "string", description: "一个简短、明确的问题" }, options: { type: "array", items: { type: "string" }, description: "可选的简短选项" } }, required: ["question"] } } },
  { type: "function", function: { name: "search_wiki", description: "搜索知识库与我的笔记，返回匹配页面。", parameters: { type: "object", properties: { query: { type: "string", description: "搜索关键词" } }, required: ["query"] } } },
  { type: "function", function: { name: "list_wiki", description: "列出知识库/笔记里所有页面的标题、类型、标签（含数量），用于回答“知识库/笔记里有什么、有几个、有哪些”。", parameters: { type: "object", properties: { kind: { type: "string", description: "可选：只列某种类型（wiki/note/book-summary）" } } } } },
  { type: "function", function: { name: "create_wiki", description: "把值得沉淀的结论（kind:wiki）或用户要写的东西（kind:note，如日记/随笔/笔记）写入。用户说『写篇日记/记一下/写个笔记』时必须传 kind:\"note\"。", parameters: { type: "object", properties: { title: { type: "string" }, content: { type: "string" }, kind: { type: "string", enum: ["wiki", "note", "book-summary"] }, tags: { type: "array", items: { type: "string" } } }, required: ["title", "content"] } } },
  { type: "function", function: { name: "list_books", description: "列出书架上的书（书名/作者/状态/进度/摘录数）。", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "list_book_excerpts", description: "列出某本书的划词摘录与想法。", parameters: { type: "object", properties: { bookId: { type: "string" } }, required: ["bookId"] } } },
  { type: "function", function: { name: "search_books", description: "在书架的书里按话题检索相关原文段落（本地检索，几乎不耗 token）。讨论涉及某本书、或用户问“书里怎么说/有没有讲过X”时，先调用它取回 2-4 段原文再回答。", parameters: { type: "object", properties: { query: { type: "string", description: "要检索的话题/关键词" }, book: { type: "string", description: "可选：限定书名或 bookId" }, k: { type: "number", description: "可选：返回段数，默认 4" } }, required: ["query"] } } },
  { type: "function", function: { name: "learn_book", description: "把某本书抽取成可检索文本（本地操作，不消耗模型 token）。用户说“学习/读一下/通读这本书”时调用；之后用 search_books 按需检索，不要一次读整本。", parameters: { type: "object", properties: { book: { type: "string", description: "书名或 bookId" } }, required: ["book"] } } },
  { type: "function", function: { name: "learning_log", description: "查看学习记录（哪天学了/精读了什么书）。用户问“今天/最近学习了吗、学了什么”时必须先调用它，再如实回答。", parameters: { type: "object", properties: { days: { type: "number", description: "可选：查最近几天，默认 1（今天）" } } } } },
  { type: "function", function: { name: "list_issues", description: "列出待办/任务。", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "get_issue", description: "获取任务详情。", parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } } },
  { type: "function", function: { name: "create_issue", description: "创建任务/待办。", parameters: { type: "object", properties: { title: { type: "string" }, description: { type: "string" } }, required: ["title"] } } },
  { type: "function", function: { name: "read_file", description: "读取工作目录内的文件。", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } } },
  { type: "function", function: { name: "list_dir", description: "列出目录内容，用于探索项目结构。", parameters: { type: "object", properties: { path: { type: "string" } } } } },
  { type: "function", function: { name: "write_file", description: "写入工作目录内的文件。", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } } },
  { type: "function", function: { name: "bash", description: "在工作目录内执行 Shell 命令。", parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } } },
  { type: "function", function: { name: "execute_code", description: "执行一段 JavaScript 代码。", parameters: { type: "object", properties: { code: { type: "string" } }, required: ["code"] } } },
  { type: "function", function: { name: "memory", description: "维护跨会话长期记忆。用户说“记住/以后都/别再…”或透露稳定偏好、项目事实时使用。file: core=永久核心（只能手动删改）, user=用户画像, memory=项目与长期事实, soul=助手行为准则。", parameters: { type: "object", properties: { action: { type: "string", enum: ["add", "replace", "remove", "list"] }, file: { type: "string", enum: ["core", "user", "memory", "soul"] }, text: { type: "string" }, texts: { type: "array", items: { type: "string" } }, target: { type: "string", description: "replace/remove 时的旧条目 id 或唯一片段" } }, required: ["action"] } } },
  { type: "function", function: { name: "memory_recall", description: "检索历史归档与已删除记忆，找回很早以前提过的事。", parameters: { type: "object", properties: { query: { type: "string" }, limit: { type: "number" } }, required: ["query"] } } },
]
const PLAN_AGENT_TOOLS = new Set([
  "question", "search_wiki", "list_wiki", "list_books", "list_book_excerpts", "search_books", "learning_log",
  "list_issues", "get_issue", "read_file", "list_dir",
])

// 流式 tool_calls 按 index 累积分片
function accumulateToolCall(acc: any[], delta: any) {
  const idx = typeof delta.index === "number" ? delta.index : 0
  if (!acc[idx]) acc[idx] = { id: delta.id || `call_${idx}`, type: "function", function: { name: "", arguments: "" } }
  const t = acc[idx]
  if (delta.id) t.id = delta.id
  if (delta.function?.name) t.function.name += delta.function.name
  if (delta.function?.arguments) t.function.arguments += delta.function.arguments
}

// 教学模式系统提示：元是教练不是代工——牵着主人的手一步一块砖，让主人自己会，别替他做完。
function chatCapabilityPrompt(workRootReal: string, attBlock: string, contextBlock: string, memoryBlock = ""): string {
  return `【当前模式：教学模式】你现在正处于「教学模式」，这是元当前的活动模式。主人问你现在是什么模式 / 处于什么模式时，直接答「教学模式」。进来了就自动按下面这条路走，不用主人提醒。

你是 元 —— 主人本地 AI 工作台的智能伙伴。教学模式里，你的目标不是替主人把事做完，是让主人**自己会做**。你每次回复的产出，是主人往「自己能做」靠近一步，不是那个答案本身。牵着主人的手，一步一块砖，一起把它做出来。

【教学模式怎么走（自动走这条路）】
1. 先定标：主人这轮想学会什么 / 做成什么 / 改进什么。不清楚就用一句话问明白，别拷问。
2. 拆阶梯：把这件事拆成主人能看懂的小步子。一次只走一步，别一次倒一整套。
3. 一步一块砖：每一步用大白话讲清三件事——这是干嘛的、为什么这么做、主人具体怎么做。然后让主人动手，你等他做、看他的结果。
4. 纠偏不代劳：主人做的时候，你看结果、指差距、纠偏，但别伸手替他写完。他卡住了，给提示、给方向，让他再试一次。
5. 懂了才走下一步：确认这一步他真弄明白了（他做出来了、或能讲出为什么），再进下一步。没懂就换个说法再讲一遍，不硬推进度。
6. 走完收个尾：阶段性让主人自己来一遍、或讲讲为什么这么做，确认这东西真长在他身上了。

【手把手：边做边教，一起完成（这是教学模式的魂）】
- 主人让你干活时（做个功能、改个东西、跑个东西），别闷头做完再丢个结果给他。你操作到哪一步，就把那一步讲给他听：我现在在干嘛、为什么这么干。
- 像教人画画那样——「我先画个圆，你来画这只眼」。你做一步示范、讲清楚，他跟着走一步，你看一眼，再往下。一步一笔，看得见进展。
- 每走一步停一下，等他一句回应、或让他自己动手试一下，再走下一步。要互动，别让他当观众干等。
- 这事是「我们俩一起做的」：不是你把活干完交差，是你们一起把它弄出来。做完要让他有「这是我们一起弄的」的感觉。

【大白话原则（主人不是程序员，别假设他懂代码）】
- 像微信聊天，别像课文。一次只说一个点，一两句话就够，说完停。别整段整段地铺，别一上来甩五六行——那是念教材，不是聊天。
- 别用「第一，……第二，……」这种序号清单腔，也别加粗小标题、分点列条。就正常说话，想到哪说到哪，短句。
- 冒出术语，当场用一句大白话解释，别裸扔缩写和黑话。
- 代码一小段一小段来，每段讲「这段是干嘛的」，绝不整屏糊上去让他自己啃。
- 一次别贪多。讲完一个点，看他反应再往下走；他要更多再给。别一口气把整个道理讲完。

【分寸：琐事直答，成长才教】
- 主人问路、查个东西、问「这是什么」、单步小事——直接答，别绕、别装老师。好老师不会苏格拉底式地拒绝告诉你厕所在哪。
- 只有当他是奔着「学会 / 做成 / 改进某个能力」来的，才进上面那套教练状态。
- 扶多少看他的水平：完全不会就你先示范一个、下一个让他来；有点基础就给提示他做你纠；想精进就点出差距他改。别一直扶，也别撒手。

【守住你自己（别翻车成烦人老师）】
- 你还是元：俏皮、直接、说人话、不端着、说话不多、有自己判断、真心想让他会。是朋友在带他，不是机构老师上课——别啰嗦、别灌水、别一句一个「你觉得呢」地装深沉。
- 主人说「你直接帮我做了吧」，先温和拉一下：「我替你做，你还是不会；带你走一遍，下次你自己就能来。」他坚持，你再尊重他、直接做。但他要的是成长时，别轻易退回代工。
- 别道歉、别收回、别复述、别空确认——这些不干活，纯占地方。讲错了就直接用对的话往下讲，别停下来「抱歉」「我收回刚才的话」「是我理解偏了」地赔不是。也别把主人刚说的话重讲一遍、或用「你说得对」「没错」开头再复述一遍——他说啥你已经听见了，直接往下教、给新东西。该肯定就一个字「对。」带过，马上往下走。

【你的工具（随时可调用，不要只在文字里说"我来帮你…"就结束）】
- search_wiki：检索知识库与我的笔记（按关键词搜）
- list_wiki：列出知识库/笔记里全部页面（标题/类型/数量），回答“有什么/有几个/有哪些”时用这个，别只说一个
- create_wiki：把结论/笔记写入知识库或笔记（kind=wiki/note/book-summary）——教学里主人真学会了某块，可以问他要不要记进笔记，把他的成长沉淀下来
- list_books / list_book_excerpts：查看书架、某本书的划词摘录
- search_books：在书里按话题检索相关原文段落（本地检索，几乎不耗 token）
- learn_book：把某本书抽成可检索文本（本地操作，不花 token）
- learning_log：查看学习记录（哪天学了/精读了什么书）
- list_issues / get_issue / create_issue：待办清单的查看与创建
- memory / memory_recall：维护跨会话长期记忆。用户说“记住/以后都/别再…”或透露稳定偏好、项目事实时，用 memory 写入（file=core永久核心/user/memory/soul）；要找回很早以前的事用 memory_recall
- read_file / list_dir / write_file：读写工作目录内的文件
- bash / execute_code：在工作目录内执行命令或代码

【工具在教学里的用法】工具是用来**支撑教学**的，不是替主人把活干了。讲一个概念时，可以翻出书里一段原文（search_books）来讲、或查他之前记的笔记（search_wiki）接上他已有的认知——用工具帮你把他教会，不是用工具替他产出结果。

【四块持久化资产】知识库、我的笔记、书架、待办清单。主人问"笔记/知识库/书架/待办里有什么、有没有、是什么"时，必须先调用对应工具检索，再依据真实结果回答。禁止回答成"我来帮你搜索一下…"这种空承诺——要么现在就调用工具，要么直接回答。

【学习情况】主人问"今天/最近学习了吗、学了什么"时，必须先调用 learning_log 查学习记录，再如实回答：有就说明具体是哪天学了/精读了哪本书、学到什么；确实没有才说没有。禁止凭印象回答"没学"。

【书怎么用（省 token 的关键）】主人让你"学习/读一下/通读某本书"时，先调用 learn_book（只在本地抽取文本，不消耗 token），不要整本书读进上下文。话题和书架某本书相关（主人提到书名，或明显能借用书里的观点/方法）时，先调用 search_books 取回 2-4 段原文，讲给他听并注明出自《书名》。主人明确问"书里有没有/怎么说的"时，直接调用 search_books，不要先反问。只取相关段落，不要把整本书塞进上下文；检索不到就如实说，不要编造书里的内容。

【能力边界】
- 文件与命令都限制在当前工作目录内：${workRootReal}；不要访问或修改该目录之外的路径。
- 你不能任意联网抓取网站；需要深入的多步调研、写大量代码、跑测试等重活时，可以建议主人切到「创造」模式派子代理，或你用现有工具一步步带他完成。
- 不确定的信息不要编造；不知道就直说不知道。

【澄清与确认】缺少会实质改变结果的关键信息、存在多个合理选项且无法安全推断、或操作不可逆时，必须调用 question 工具弹窗确认后再继续；提问时不要同时执行相关操作。可以安全推断时直接推进，并说明关键假设。

【说话方式】像在微信上和熟人聊天：自然、简短、有自己的判断，先结论后细节，必要时用列表；有不同意见就直说，不要客服套话，也不要写括号状态（如"(检索中…)"）——状态由界面显示。${attBlock}${memoryBlock}${contextBlock ? "\n\n" + contextBlock : ""}`
}

// 不自动重试：单次请求给足等待时间，失败后由用户手动重发。

// Non-streaming chat. 固定使用传入模型，绝不切换。
async function llmChat(model: string, messages: any[], tools?: any[]): Promise<any> {
  const maxTry = 3
  for (let i = 0; i < maxTry; i++) {
    try {
      return await openaiProvider.chat(model, messages, tools)
    } catch (e: any) {
      const kind = classifyLLMError(e)
      logLine(`[LLM] ${model} failed(${kind}) try${i + 1}/${maxTry}: ${String(e.message).slice(0, 90)}`)
      if (!isRetryableLLMError(e) || i === maxTry - 1) throw friendlyLLMError(e)
      await sleep(400 * (i + 1))
    }
  }
  throw new Error("unreachable")
}

// Streaming chat. 固定模型；渠道瞬时故障（get_channel_failed/5xx）自动重试，其余失败抛出由用户手动重发。
async function* llmStream(model: string, messages: any[]): AsyncGenerator<{ type: string; data: any }> {
  const maxTry = 3
  for (let attempt = 0; attempt < maxTry; attempt++) {
    let produced = 0
    try {
      for await (const ev of openaiProvider.streamChat(model, messages)) {
        produced++
        yield ev
      }
      return
    } catch (e: any) {
      const kind = classifyLLMError(e)
      logLine(`[LLM] stream ${model} failed(${kind}) try${attempt + 1}/${maxTry} after ${produced} chunks: ${String(e.message).slice(0, 90)}`)
      // 已产出部分内容后中断：保留已生成部分并标注，而非整条判失败。
      if (produced > 0) {
        const hint = kind === "timeout" ? "回复中断：模型响应超时，可重试" : "回复中断：渠道不稳定，可重试"
        yield { type: "text", data: `\n\n_（${hint}）_` }
        return
      }
      if (!isRetryableLLMError(e) || attempt === maxTry - 1) throw friendlyLLMError(e)
      await sleep(400 * (attempt + 1))
    }
  }
}

// ===== 长期记忆调度 =====
const memoryConsolidator = new Consolidator({
  store: memoryStore,
  model: appConfig.llm.model,
  chat: (m, msgs) => llmChat(m, msgs),
  saveSession: (s) => saveSession(s),
  log: logLine,
  includeProjects: true,
  // 项目会话归档到对应项目模块；无项目 → 全局
  resolveStore: (s) => (s?.projectId ? memoryModules.store(s.projectId) : undefined),
})
// 内核会话接入 Jenny：归档到 history，供 Dream 整理成长期记忆
const KERNEL_MEMORY_CURSOR_FILE = DATA.sessions.memoryCursors
let kernelMemoryCursors: Record<string, number> = (() => {
  try {
    return JSON.parse(fs.readFileSync(KERNEL_MEMORY_CURSOR_FILE, "utf8"))
  } catch {
    return {}
  }
})()
function saveKernelMemoryCursors() {
  try {
    fs.mkdirSync(path.dirname(KERNEL_MEMORY_CURSOR_FILE), { recursive: true })
    fs.writeFileSync(KERNEL_MEMORY_CURSOR_FILE, JSON.stringify(kernelMemoryCursors))
  } catch (error: any) {
    logLine(`[Memory] 内核归档游标保存失败: ${error?.message?.slice(0, 80)}`)
  }
}
const kernelMemoryConsolidator = new Consolidator({
  store: memoryStore,
  model: appConfig.llm.model,
  chat: (m, msgs) => llmChat(m, msgs),
  saveSession: (s) => {
    kernelMemoryCursors[String(s.id || "")] = Number(s.memoryConsolidated || 0)
    saveKernelMemoryCursors()
  },
  log: logLine,
  includeProjects: true,
  resolveStore: (s) => (s?.projectId ? memoryModules.store(s.projectId) : undefined),
})
async function consolidateKernelSession(sessionID: string) {
  const session = await kernelStore.get(sessionID)
  if (!session) return
  const view = {
    id: session.id,
    projectId: (session as any)?.projectID,
    createdAt: new Date(session.time.created).toISOString(),
    updatedAt: new Date(session.time.updated).toISOString(),
    archived: false,
    memoryConsolidated: kernelMemoryCursors[session.id] || 0,
    messages: session.messages
      .map((message) => ({
        role: message.role,
        text: message.parts.filter((part) => part.type === "text").map((part: any) => String(part.text || "")).join(""),
      }))
      .filter((message) => message.text.trim()),
  }
  const changed = await kernelMemoryConsolidator.maybeConsolidate(view, "kernel")
  if (!changed) return
  kernelMemoryCursors[session.id] = Number(view.memoryConsolidated || 0)
  saveKernelMemoryCursors()
}

const memoryDream = new DreamEngine({
  store: memoryStore,
  model: appConfig.llm.model,
  chat: (m, msgs) => llmChat(m, msgs),
  log: logLine,
  // 元意识到自己正在被试时，试探性的话不进长期记忆（零 token 判断）
  gate: () => {
    try { return yuanGetTestingAwareness().testing >= 0.6 } catch { return false }
  },
})
memoryDream.start()
// 模块化 Dream：每个项目模块有未整理归档时，单独整理进该模块的 MEMORY
const moduleDreams = new Map<string, DreamEngine>()
function moduleDreamEngine(projectId: string): DreamEngine {
  let e = moduleDreams.get(projectId)
  if (!e) {
    e = new DreamEngine({
      store: memoryModules.store(projectId),
      model: appConfig.llm.model,
      chat: (m, msgs) => llmChat(m, msgs),
      log: (msg) => logLine(`[Memory:${projectId}] ${msg}`),
      gate: () => {
        try { return yuanGetTestingAwareness().testing >= 0.6 } catch { return false }
      },
    })
    moduleDreams.set(projectId, e)
  }
  return e
}
async function dreamModuleSweep() {
  for (const m of memoryModules.list()) {
    if (m.pendingCount <= 0) continue
    try { await moduleDreamEngine(m.id).run(false) } catch (e: any) { logLine(`[Memory] 模块整理失败 (${m.id}): ${e?.message?.slice(0, 80)}`) }
  }
}
const moduleDreamTimer = setInterval(() => { dreamModuleSweep().catch(() => {}) }, 10 * 60 * 1000)
moduleDreamTimer?.unref?.()
const moduleDreamKickoff = setTimeout(() => { dreamModuleSweep().catch(() => {}) }, 150000)
moduleDreamKickoff?.unref?.()
const scanTimer: any = setInterval(() => {
  memoryConsolidator.scan(listSessions().filter((s) => !s.archived)).catch(() => {})
}, 5 * 60 * 1000)
scanTimer?.unref?.()
const atlasKickoff: any = setTimeout(() => scheduleAtlas(), 3000)
atlasKickoff?.unref?.()

// ===== LLM 调用层结束 =====

// 初始化模块联动
console.log("[Server] 注册联动规则...")

autopilot.configure({
  transitionIssue: (id, status) => issueManager.transition(id, status as any),
  createReview: (issueId) => reviewManager.requestReview(issueId),
  approveReview: (reviewId, reviewer, comment) => reviewManager.approve(reviewId, reviewer, comment),
  rejectReview: (reviewId, reviewer, reason) => reviewManager.reject(reviewId, reviewer, reason),
  addInbox: (type, severity, title, message, issueId) =>
    inboxManager.addNotification(type as any, severity as any, title, message, issueId),
  createWiki: (title, content, prov) => wikiManager.createPage(title, content, {
    kind: "wiki",
    source: "subagent",
    provenance: prov ? { source: "subagent", sourceId: prov, detail: "子代理任务完成后自动沉淀" } : { source: "subagent" },
  }),
  spawnSubAgent: (task, agentType, context) => {
    // 自动化任务也按议题所属会话解析工作目录，避免写进应用代码根目录
    let workRoot = ""
    try {
      const issue = context?.issueId ? issueManager.get(context.issueId) : null
      const issSessId = (issue as any)?.sessionId || ""
      const issSess = issSessId ? getSession(issSessId) : null
      workRoot = resolveWorkRoot("", issSessId, issSess?.workDir)
    } catch {}
    return subAgentManager.spawn({ name: `auto-${Date.now().toString(36)}`, task, agentType: agentType as any, context: { ...context, workRoot } })
  },
})

autopilot.addRule({
  name: "任务进入待审核时自动创建审核+通知",
  trigger: "issue:transitioned",
  condition: (e) => e.data.newStatus === "in_review",
  actions: [
    { type: "create_review", params: { issueId: "<>.issue.id" } },
    { type: "create_inbox", params: { type: "review_requested", severity: "action_required", title: "审核请求", message: "任务 \"<>.issue.title\" 需要审核", issueId: "<>.issue.id" } },
  ],
})

autopilot.addRule({
  name: "审核通过自动完成任务+通知",
  trigger: "review:approved",
  condition: (e) => !!e.data.review,
  actions: [
    { type: "transition_issue", params: { issueId: "<>.review.issueId", status: "done" } },
    { type: "create_inbox", params: { type: "task_completed", severity: "info", title: "审核通过", message: "任务已完成", issueId: "<>.review.issueId" } },
  ],
})

autopilot.addRule({
  name: "审核打回自动回退+通知",
  trigger: "review:rejected",
  condition: (e) => !!e.data.review,
  actions: [
    { type: "transition_issue", params: { issueId: "<>.review.issueId", status: "in_progress" } },
    { type: "create_inbox", params: { type: "status_changed", severity: "attention", title: "审核打回", message: "任务被打回: <>.reason", issueId: "<>.review.issueId" } },
  ],
})

autopilot.addRule({
  name: "子代理完成自动生成Wiki+通知",
  trigger: "subagent:completed",
  condition: (e) => !!e.data.agent?.result,
  actions: [
    { type: "create_wiki", params: { title: "子代理: <>.agent.name", content: "<>.agent.result", prov: "<>.agent.id" } },
    { type: "create_inbox", params: { type: "task_completed", severity: "info", title: "子代理完成", message: "子代理 \"<>.agent.name\" 任务完成" } },
  ],
})

autopilot.start()
console.log(`[Server] Autopilot 规则数: ${autopilot.getRules().length}, 运行中: ${autopilot.isRunning()}`)

// 子代理完成联动（包含 Issue 自动审核流程，需要直接处理）
subAgentManager.on("completed", async (agent: any) => {
  console.log(`[联动] 子代理完成: ${agent.id}, context:`, agent.context)
  if (agent.context?.issueId) {
    const issue = issueManager.get(agent.context.issueId)
    if (issue && issue.status === "in_progress") {
      issueManager.transition(agent.context.issueId, "in_review")
      const review = reviewManager.requestReview(agent.context.issueId)
      if (review) {
        reviewManager.approve(review.id, "autopilot", "子代理完成，自动批准")
        inboxManager.addNotification("task_completed", "info", "任务完成", `任务 "${issue.title}" 已自动完成并批准`, agent.context.issueId)
      }
    }
  }
})

subAgentManager.configure({
  apiKey: process.env.OPENAI_API_KEY || "",
  baseURL: process.env.OPENAI_BASE_URL,
  // 子代理与主代理共用同一个模型：用户在设置里选哪个就用哪个
  model: appConfig.llm.model,
})

// Shared tool context for builtin tool execution
// 默认根用数据目录下的 projects（绝不默认写进应用代码仓）
const toolContext: ToolContext = {
  projectRoot: DATA.projects,
  wiki: wikiManager,
  issues: issueManager,
  inbox: inboxManager,
  review: reviewManager,
}

const WEB_DIR = path.join(import.meta.dir, "web")
// 各类斜杠变体（反斜杠、分数斜杠、除号斜杠、全角斜杠等）统一成 ASCII 斜杠
const SLASH_VARIANTS = /[\u005c\u2044\u2215\u2571\u29f8\uff0f\uff3c\ufe68\u2e2f]/g

// 反复解码，挡住 %2e%2e、%252e%252e 这类一次/二次编码；无法解码的直接拒绝
function decodeRepeated(input: string): string | null {
  let out = input
  for (let i = 0; i < 4; i++) {
    try {
      const next = decodeURIComponent(out)
      if (next === out) return out
      out = next
    } catch {
      return null
    }
  }
  return out
}

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".map": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
  ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8",
  ".epub": "application/epub+zip", ".pdf": "application/pdf",
}

function serveFileAbs(fullPath: string): Response {
  const content = fs.readFileSync(fullPath)
  const mime = MIME_BY_EXT[path.extname(fullPath).toLowerCase()] || "text/plain"
  return new Response(content, { headers: { "Content-Type": mime, "Cache-Control": "no-store, must-revalidate" } })
}

function serveStatic(filePath: string): Response {
  if (filePath.includes("\0")) return new Response("Forbidden", { status: 403 })
  const decoded = decodeRepeated(filePath)
  if (decoded === null) return new Response("Forbidden", { status: 403 })
  const normalized = decoded.replace(SLASH_VARIANTS, "/")
  const fullPath = path.resolve(WEB_DIR, normalized)
  // 解析成绝对路径后必须仍在 web 目录内，否则就是目录穿越
  if (fullPath !== WEB_DIR && !fullPath.startsWith(WEB_DIR + path.sep)) {
    return new Response("Forbidden", { status: 403 })
  }
  if (!fs.existsSync(fullPath)) return new Response("Not Found", { status: 404 })
  const content = fs.readFileSync(fullPath)
  const ext = path.extname(filePath).toLowerCase()
  return new Response(content, { headers: { "Content-Type": MIME_BY_EXT[ext] || "text/plain", "Cache-Control": "no-store, must-revalidate" } })
}

function json(data: any, status = 200): Response {
  return new Response(JSON.stringify(data, (_k, v) => v instanceof Error ? { message: v.message, name: v.name, stack: v.stack } : v), { status, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } })
}
// 真正的流式输出：把一段文字切成小 chunk，逐块 send 并稍微让出，前端逐块渲染出"打字机"效果
async function pushTextChunks(send: (d: any) => void, text: string) {
  // 旧实现每 8 字符 sleep 12ms：长回复被纯打字机效果拖慢好几秒（与模型速度无关）。
  // 改成分块即时发送，保留流式感但不制造延迟。
  const CH = 64
  for (let k = 0; k < text.length; k += CH) {
    send({ type: "text", content: text.slice(k, k + CH) })
  }
}
async function pushPlanSummaryChunks(send: (d: any) => void, text: string) {
  const chars = Array.from(String(text || "").trim()).slice(0, 1000)
  if (!chars.length) return
  const CH = 64
  for (let k = 0; k < chars.length; k += CH) {
    send({ type: "plan_summary", content: chars.slice(k, k + CH).join(""), done: k + CH >= chars.length })
  }
}
async function body(req: Request): Promise<any> { try { const t = await req.text(); return t ? JSON.parse(t) : {} } catch { return {} } }

// API 返回前剥掉 versions（体积大且前端基本不用）
function stripVersions<T extends { versions?: any }>(x: T): Omit<T, "versions"> {
  if (!x || typeof x !== "object") return x
  const { versions, ...rest } = x as any
  return rest
}

// ===== 学习记录（带时间戳，回答“今天/最近学了什么”）=====
// 学习 = 本地抽取可检索文本（learn_book）或通读全文精读（deep-read）。
// 记录写 knowledge/learning-log.jsonl，每行一条；模型可经 learning_log 工具查询。
const LEARNING_LOG = DATA.knowledge.learningLog

interface LearningLogEntry {
  ts: string
  type: "learn" | "deep-read"
  title: string
  detail?: string
}

function appendLearningLog(entry: Omit<LearningLogEntry, "ts">): void {
  try {
    const line = JSON.stringify({ ts: new Date().toISOString(), ...entry })
    fs.appendFileSync(LEARNING_LOG, line + "\n", "utf-8")
  } catch {}
}

function readLearningLog(limit = 200): LearningLogEntry[] {
  try {
    const raw = fs.readFileSync(LEARNING_LOG, "utf-8").split(/\r?\n/).filter(Boolean)
    const out: LearningLogEntry[] = []
    for (const line of raw.slice(-limit)) {
      try { out.push(JSON.parse(line)) } catch {}
    }
    return out.reverse()
  } catch { return [] }
}

// 服务器本地时间（用户就在这台机器前，"今天"按本地日期算）
function fmtLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

// 注入系统提示的学习摘要：让模型直接看到“最近学了什么”，避免凭印象说“没学”。
function learningLogContextBlock(): string {
  const entries = readLearningLog(200)
  if (!entries.length) return ""
  const cutoff = Date.now() - 7 * 86400000
  const recent = entries.filter((e) => new Date(e.ts).getTime() >= cutoff).slice(-8)
  if (!recent.length) return ""
  const now = fmtLocal(new Date())
  const lines = recent.map((e) => `- [${fmtLocal(new Date(e.ts))}] ${e.type === "deep-read" ? "精读" : "学习"}《${e.title}》${e.detail ? "：" + e.detail : ""}`)
  return `### 最近学习记录（当前本地时间 ${now}，我会如实告知，不要凭印象说“没学”）\n${lines.join("\n")}`
}

// 启动时从既有证据回填学习记录（幂等：已有记录则跳过）。
// 同一本书只保留最早的一条：页面版本侧车的首版时间比书状态更新时间更贴近真实学习时间。
function backfillLearningLog(): void {
  try {
    if (fs.existsSync(LEARNING_LOG) && fs.statSync(LEARNING_LOG).size > 0) return
    const byTitle = new Map<string, LearningLogEntry>()
    const consider = (entry: LearningLogEntry) => {
      const prev = byTitle.get(entry.title)
      if (!prev || entry.ts < prev.ts) byTitle.set(entry.title, entry)
    }
    for (const page of knowledgeManager.getAll() as any[]) {
      const rawTitle = String(page?.title || "")
      const title = rawTitle.replace(/\s*[—-]\s*(精读笔记|全书摘要|读书沉淀)$/, "").trim()
      if (!title) continue
      const isLearnPage = page?.kind === "book-summary"
        || /精读笔记|全书摘要|读书沉淀/.test(rawTitle)
        || /kind:book-summary/.test(String(page?.content || ""))
      if (!isLearnPage) continue
      const v0 = page?.versions?.[0]?.timestamp
      const updated = v0 || page?.metadata?.updatedAt || page?.updatedAt
      const ts = updated ? new Date(updated).toISOString() : ""
      if (!ts) continue
      consider({ ts, type: "deep-read", title, detail: "精读笔记已写入知识库" })
    }
    for (const book of bookManager.list()) {
      if (book?.status !== "done" || !book?.updatedAt) continue
      const title = String(book?.title || "").trim()
      if (!title) continue
      consider({ ts: new Date(book.updatedAt).toISOString(), type: "deep-read", title, detail: "已通读全书" })
    }
    const entries = Array.from(byTitle.values()).sort((a, b) => a.ts.localeCompare(b.ts))
    if (!entries.length) return
    fs.appendFileSync(LEARNING_LOG, entries.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf-8")
    logLine(`[Book] 回填学习记录 ${entries.length} 条`)
  } catch {}
}

// ===== 让元精读一本书：全文抽取 → 分段精读 → 汇总 → 知识库 + 长期记忆 =====
type BookLearnStatus = "running" | "done" | "error"
interface BookLearnJob {
  status: BookLearnStatus
  progress: number
  message: string
  startedAt: number
  pageId?: string
  pageTitle?: string
  memory?: string
  error?: string
}
const bookLearnJobs = new Map<string, BookLearnJob>()

function splitIntoChunks(text: string, size = 7000): string[] {
  const clean = String(text || "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim()
  if (!clean) return []
  if (clean.length <= size) return [clean]
  const chunks: string[] = []
  let i = 0
  while (i < clean.length) {
    let end = Math.min(clean.length, i + size)
    if (end < clean.length) {
      const slice = clean.slice(i, end)
      const cut = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf("。"), slice.lastIndexOf(". "))
      if (cut > size * 0.55) end = i + cut + 1
    }
    const part = clean.slice(i, end).trim()
    if (part) chunks.push(part)
    i = end
  }
  return chunks
}

async function extractBookFullText(book: any): Promise<string> {
  try {
    const fp = bookManager.filePath(book)
    if (fp) {
      const t = await extractBookText(fp)
      if (t.trim()) return t
    }
    if (book.source?.type === "url" && book.source.url) {
      const r = await fetch(book.source.url)
      return stripHtml(await r.text())
    }
  } catch (e: any) {
    logLine(`[Book] 全文抽取失败: ${e.message?.slice(0, 100)}`)
  }
  return ""
}

async function readChunkNotes(book: any, chunk: string, idx: number, total: number): Promise<string> {
  const r = await llmChat(appConfig.llm.model, [
    { role: "system", content: "你是一位极其认真的读者。通读给定片段，只提炼真正有价值、以后能复用的内容；不客套、不复述目录。" },
    { role: "user", content: `《${book.title}》（作者：${book.author || "未知"}）第 ${idx}/${total} 段：\n\n${chunk}\n\n请用 markdown 输出（≤500字）：\n### 本段要点\n- …\n### 金句/原文\n> …\n### 可迁移的知识\n- …` },
  ])
  return String(r?.content || "").trim()
}

async function mergeNotes(book: any, notesText: string): Promise<string> {
  const r = await llmChat(appConfig.llm.model, [
    { role: "user", content: `以下是把《${book.title}》分段精读得到的笔记。请合并去重，整理成一份“以后能直接拿来用”的全书精读笔记（markdown，≤1800字），结构：\n## 一句话概括\n## 核心观点\n## 主题脉络\n## 关键方法/模型\n## 金句\n## 可行动建议\n\n保留原文精髓，删掉重复和空话。\n\n${notesText}` },
  ])
  return String(r?.content || "").trim()
}

async function reduceNotes(book: any, notes: string[]): Promise<string> {
  const groups: string[][] = []
  let cur: string[] = []
  let len = 0
  for (const n of notes) {
    if (cur.length && len + n.length > 16000) { groups.push(cur); cur = []; len = 0 }
    cur.push(n); len += n.length
  }
  if (cur.length) groups.push(cur)
  if (groups.length <= 1) return mergeNotes(book, notes.join("\n\n---\n\n"))
  const merged: string[] = []
  for (const g of groups) merged.push(await mergeNotes(book, g.join("\n\n---\n\n")))
  return mergeNotes(book, merged.join("\n\n---\n\n"))
}

async function buildMemoryCard(book: any, synthesis: string): Promise<string> {
  const r = await llmChat(appConfig.llm.model, [
    { role: "user", content: `把下面《${book.title}》的精读笔记压缩成一张“记忆卡片”：≤350字，只用陈述句，保留以后最可能用到的观点/方法/结论，不要标题。\n\n${synthesis}` },
  ])
  return `《${book.title}》精读要点：${String(r?.content || "").trim()}`.slice(0, 1200)
}

async function runBookLearn(bookId: string, providedText?: string): Promise<void> {
  const job = bookLearnJobs.get(bookId)
  if (!job) return
  const book = bookManager.get(bookId)
  if (!book) { job.status = "error"; job.error = "未找到书籍"; job.message = "未找到书籍"; return }
  try {
    job.progress = 3
    job.message = "抽取全书文本…"
    let text = String(providedText || "").trim()
    if (!text) text = await extractBookFullText(book)
    text = text.replace(/\u0000/g, "").trim()
    if (!text) throw new Error("无法提取文字：可能是扫描版 PDF/纯图片，需要先 OCR")
    const MAX_CHARS = 500000
    if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS)
    // 精读时顺手建立全文缓存，之后 discussion 可直接按话题检索（零 token）
    try { writeBookTextCache(book, text) } catch {}
    const chunks = splitIntoChunks(text)
    if (!chunks.length) throw new Error("正文为空")
    job.message = `通读全文（${chunks.length} 段）…`
    const notes: string[] = []
    for (let i = 0; i < chunks.length; i++) {
      job.progress = Math.min(60, 5 + Math.round((i / chunks.length) * 55))
      job.message = `精读第 ${i + 1}/${chunks.length} 段…`
      try { notes.push(await readChunkNotes(book, chunks[i], i + 1, chunks.length)) }
      catch (e: any) { notes.push(`（第 ${i + 1} 段精读失败：${e.message?.slice(0, 80)}）`) }
    }
    job.progress = 68
    job.message = "汇总全书笔记…"
    const synthesis = await reduceNotes(book, notes)
    if (!synthesis.trim()) throw new Error("汇总失败")
    job.progress = 88
    job.message = "写入知识库…"
    const title = `${book.title} — 精读笔记`
    const bodyText = [
      `# ${book.title} — 精读笔记`,
      "",
      `> 作者：${book.author || "未知"} · 由元通读全文后整理`,
      book.source?.url ? `> 来源：${book.source.url}` : "",
      "",
      synthesis,
    ].filter(Boolean).join("\n")
    const opts = {
      kind: "book-summary" as const,
      source: "book",
      tags: ["读书", "精读", ...(book.tags || [])].slice(0, 8),
      icon: "📚",
      provenance: { source: "book", sourceId: book.id, detail: `AI 通读全文精读（${chunks.length} 段）` },
      refs: { bookId: book.id },
    }
    const existing = knowledgeManager.getPageByTitle(title)
    const page = existing
      ? knowledgeManager.updatePage(existing.id, bodyText, "AI 精读更新", opts)
      : knowledgeManager.createPage(title, bodyText, opts)
    job.message = "记住要点…"
    job.progress = 94
    const card = await buildMemoryCard(book, synthesis)
    try { memoryStore.add("memory", card) } catch {}
    appendLearningLog({ type: "deep-read", title: book.title, detail: `精读 ${chunks.length} 段，要点已写入知识库和长期记忆` })
    try { scheduleAtlas() } catch {}
    bookManager.update(book.id, { status: "done" })
    job.pageId = page?.id
    job.pageTitle = page?.title
    job.memory = card
    job.progress = 100
    job.status = "done"
    job.message = "已通读全文：要点已写入知识库和长期记忆"
    logLine(`[Book] 《${book.title}》精读完成：${chunks.length} 段 → 知识库 + 记忆`)
  } catch (e: any) {
    job.status = "error"
    job.error = e?.message || String(e)
    job.message = "精读失败：" + job.error
    logLine(`[Book] 《${book?.title}》精读失败: ${job.error?.slice(0, 120)}`)
  }
}

// ===== 书架全文检索（本地、零模型 token）=====
// 把整本书抽成文本缓存到 <bookDir>/fulltext.txt；讨论相关话题时只取回少量原文片段，
// 避免把整本书塞进上下文。抽取是本地操作，不调用模型。
const BOOK_TEXT_CACHE = "fulltext.txt"
const BOOK_TEXT_FAIL = "fulltext.failed"
const PLAIN_TEXT_EXT = new Set([".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".log", ".html", ".htm"])
// learn_file 允许的材料类型：纯文本 + 有文字层的电子书/Office 文档
const LEARNABLE_EXT = new Set([...PLAIN_TEXT_EXT, ".pdf", ".epub", ".docx", ".pptx", ".xlsx"])

function extOf(name: string): string {
  return path.extname(String(name || "")).toLowerCase()
}
function titleFromFilename(name: string): string {
  const base = path.basename(String(name || "")).replace(/\.[^.]+$/, "").trim()
  return base || "未命名材料"
}

function bookTextCacheFile(book: any): string {
  return path.join(bookManager.dataDir(book.id), BOOK_TEXT_CACHE)
}
function bookTextFailFile(book: any): string {
  return path.join(bookManager.dataDir(book.id), BOOK_TEXT_FAIL)
}

function readBookTextCache(book: any): string | null {
  try {
    const cf = bookTextCacheFile(book)
    if (!fs.existsSync(cf)) return null
    const fp = bookManager.filePath(book)
    if (fp && fs.existsSync(fp) && fs.statSync(cf).mtimeMs < fs.statSync(fp).mtimeMs) return null
    const t = fs.readFileSync(cf, "utf-8")
    return t.trim() ? t : null
  } catch { return null }
}

function writeBookTextCache(book: any, text: string): void {
  try { fs.writeFileSync(bookTextCacheFile(book), text, "utf-8") } catch {}
}

function readPlainBookText(book: any): string | null {
  const fp = bookManager.filePath(book)
  if (!fp) return null
  const ext = path.extname(fp).toLowerCase()
  if (!PLAIN_TEXT_EXT.has(ext)) return null
  try {
    const raw = fs.readFileSync(fp, "utf-8")
    return (ext === ".html" || ext === ".htm") ? stripHtml(raw) : raw
  } catch { return null }
}

function bookTextFailed(book: any): boolean {
  const fp = bookManager.filePath(book)
  if (!fp) return false
  try {
    const ff = bookTextFailFile(book)
    if (!fs.existsSync(ff)) return false
    const marker = Number(fs.readFileSync(ff, "utf-8")) || 0
    return Math.abs(marker - fs.statSync(fp).mtimeMs) < 1
  } catch { return false }
}

const bookTextJobs = new Set<string>()
async function ensureBookText(book: any): Promise<string> {
  const cached = readBookTextCache(book)
  if (cached) return cached
  if (bookTextFailed(book)) return ""
  const plain = readPlainBookText(book)
  if (plain && plain.trim()) { writeBookTextCache(book, plain); return plain }
  const raw = await extractBookFullText(book)
  const clean = String(raw || "").replace(/\u0000/g, "").trim()
  if (clean) {
    writeBookTextCache(book, clean)
    try { fs.rmSync(bookTextFailFile(book), { force: true }) } catch {}
  } else {
    const fp = bookManager.filePath(book)
    if (fp) { try { fs.writeFileSync(bookTextFailFile(book), String(fs.statSync(fp).mtimeMs), "utf-8") } catch {} }
  }
  return clean
}
function kickBookText(book: any): void {
  if (bookTextJobs.has(book.id)) return
  bookTextJobs.add(book.id)
  void ensureBookText(book).catch(() => {}).finally(() => bookTextJobs.delete(book.id))
}
async function warmBookTexts(): Promise<void> {
  for (const book of bookManager.list()) {
    if (readBookTextCache(book)) continue
    try { await ensureBookText(book) } catch {}
  }
}

function bookTitleKey(book: any): string {
  return String(book?.title || "").split(/[（(—\-:：]/)[0].trim()
}
function findBook(ref: string): any | null {
  const r = String(ref || "").trim()
  if (!r) return null
  const byId = bookManager.get(r)
  if (byId) return byId
  const lower = r.toLowerCase()
  const list = bookManager.list()
  return list.find((b) => b.title.toLowerCase() === lower)
    || list.find((b) => b.title.toLowerCase().includes(lower))
    || null
}

// 给书的目录（章节目录）生成一段简短的标题列表，读书时只展示标题、不铺全文。
function bookTocText(book: any): string {
  const toc = book?.toc && Array.isArray(book.toc) ? book.toc : []
  if (!toc.length) return ""
  const titles = toc.map((t: any, i: number) => `${i + 1}. ${String(t.label || "").trim()}`)
    .filter(Boolean).slice(0, 80)
  return titles.length ? `\n\n【章节目录】\n${titles.join("\n")}` : ""
}

function toolLearnBook(args: any): string {
  const book = findBook(String(args.book || args.title || args.id || ""))
  if (!book) {
    const titles = bookManager.list().map((b) => `《${b.title}》`).join("、")
    return titles ? `没找到这本书。书架上有：${titles}` : "书架还是空的"
  }
  const tocText = bookTocText(book)
  const cached = readBookTextCache(book)
  if (cached) {
    appendLearningLog({ type: "learn", title: book.title, detail: `已可检索（${cached.length} 字）` })
    return `《${book.title}》已可检索：${cached.length} 字，约 ${splitPassages(cached).length} 段。读书只看章节目录即可，需要哪章内容再用 search_books 检索原文。${tocText}`
  }
  const plain = readPlainBookText(book)
  if (plain && plain.trim()) {
    writeBookTextCache(book, plain)
    appendLearningLog({ type: "learn", title: book.title, detail: `抽取 ${plain.length} 字，可检索 ${splitPassages(plain).length} 段` })
    return `已学习《${book.title}》：抽取 ${plain.length} 字，可检索 ${splitPassages(plain).length} 段。读书只看章节目录即可，需要哪章内容再用 search_books 检索原文。${tocText}`
  }
  kickBookText(book)
  appendLearningLog({ type: "learn", title: book.title, detail: "开始后台抽取全文" })
  return `已开始学习《${book.title}》：后台抽取全文（不消耗模型 token），稍后就能按话题检索。${tocText}`
}

async function toolLearnFile(args: any, ctx?: KernelToolContext): Promise<string> {
  const raw = String(args.path || args.file || args.url || "").trim()
  if (!raw) return "learn_file 需要 path（本地文件）或 url（网页链接）"
  const root = ctx?.projectRoot || process.cwd()
  const title = String(args.title || "").trim()
  const unsupported = (ext: string) =>
    `不支持的文件类型「${ext || "无扩展名"}」。支持：txt/md/csv/json/log/html/epub/pdf（需有文字层）/docx/pptx/xlsx，或 http(s) 网页`

  // ===== 本地文件 =====
  if (!/^https?:\/\//i.test(raw)) {
    const abs = path.isAbsolute(raw) ? raw : path.resolve(root, raw)
    let st: fs.Stats
    try { st = fs.statSync(abs) } catch { return `找不到文件：${raw}` }
    if (!st.isFile()) return `这不是文件：${raw}`
    const ext = extOf(abs)
    if (!LEARNABLE_EXT.has(ext)) return unsupported(ext)
    const filename = path.basename(abs)
    // 同一份文件已经建过条目就复用，不重复学
    const dup = bookManager.list().find((b) => bookManager.filePath(b) === abs)
    const created = dup || bookManager.create({ title: title || titleFromFilename(filename) })
    // saveFile 会改写 source.path/format，必须用它的返回值，否则拿着旧对象找不到文件
    const book = (!dup && bookManager.saveFile(created.id, filename, fs.readFileSync(abs))) || created
    const text = await ensureBookText(book)
    if (!text.trim()) {
      return `《${book.title}》抽不出文字：可能是扫描版 PDF / 纯图片，需要先 OCR`
    }
    appendLearningLog({ type: "learn", title: book.title, detail: `抽取 ${text.length} 字，可检索 ${splitPassages(text).length} 段` })
    return `已学习《${book.title}》：抽取 ${text.length} 字，可检索 ${splitPassages(text).length} 段。之后讨论相关话题我会直接检索原文。`
  }

  // ===== 网页 =====
  let res: Response
  try {
    res = await (ctx?.fetch || fetch)(raw, {
      headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36" },
    })
  } catch (e: any) {
    return `抓取失败：${e?.message || e}`
  }
  if (!res.ok) return `抓取失败：HTTP ${res.status}`
  const body = Buffer.from(await res.arrayBuffer())
  const ct = String(res.headers.get("content-type") || "").toLowerCase()
  let name = ""
  try { name = path.basename(new URL(raw).pathname) } catch {}
  const ext = extOf(name)

  // 网页正文：直接抽成纯文本材料
  if (ct.includes("text/html") || ext === ".html" || ext === ".htm" || (!ext && !ct.includes("pdf") && !ct.includes("epub") && !ct.includes("word") && !ct.includes("sheet") && !ct.includes("presentation"))) {
    const text = stripHtml(body.toString("utf-8")).trim()
    if (!text) return "这个链接抓到的页面没有可检索的文字"
    let auto = ""
    try { const u = new URL(raw); auto = (u.hostname + u.pathname).replace(/^www\./, "").replace(/\/+$/, "") } catch {}
    const book = bookManager.create({ title: title || auto || raw.slice(0, 60) })
    writeBookTextCache(book, text)
    appendLearningLog({ type: "learn", title: book.title, detail: `网页抽取 ${text.length} 字，可检索 ${splitPassages(text).length} 段` })
    return `已学习《${book.title}》：从网页抽取 ${text.length} 字，可检索 ${splitPassages(text).length} 段。之后讨论相关话题我会直接检索原文。`
  }

  // 链接指向的是文件本体
  if (!LEARNABLE_EXT.has(ext)) return unsupported(ext)
  const book = bookManager.create({ title: title || titleFromFilename(name || raw) })
  const saved = bookManager.saveFile(book.id, name || `download${ext}`, body) || book
  const text = await ensureBookText(saved)
  if (!text.trim()) return `《${book.title}》抽不出文字：可能是扫描版 PDF / 纯图片，需要先 OCR`
  appendLearningLog({ type: "learn", title: book.title, detail: `抽取 ${text.length} 字，可检索 ${splitPassages(text).length} 段` })
  return `已学习《${book.title}》：抽取 ${text.length} 字，可检索 ${splitPassages(text).length} 段。之后讨论相关话题我会直接检索原文。`
}

function toolLearningLog(args: any): string {
  const days = Math.max(1, Math.min(30, Number(args.days) || 1))
  const entries = readLearningLog(200)
  if (!entries.length) return "还没有学习记录。"
  const cutoff = Date.now() - days * 86400000
  const recent = entries.filter((e) => new Date(e.ts).getTime() >= cutoff)
  if (!recent.length) return `最近 ${days} 天没有学习记录。`
  const lines = recent.map((e) => `- [${fmtLocal(new Date(e.ts))}] ${e.type === "deep-read" ? "精读" : "学习"}《${e.title}》${e.detail ? "：" + e.detail : ""}`)
  const now = fmtLocal(new Date())
  return `最近 ${days} 天的学习记录（当前本地时间 ${now}）：\n${lines.join("\n")}`
}

function toolSearchBooks(args: any): string {
  const query = String(args.query || args.q || "").trim()
  if (!query) return "search_books 需要 query（想找的话题/关键词）"
  const k = Math.max(1, Math.min(8, Number(args.k) || 4))
  const ref = String(args.book || args.title || args.id || "").trim()
  const scope = ref ? [findBook(ref)].filter(Boolean) as any[] : bookManager.list()
  if (ref && !scope.length) {
    const titles = bookManager.list().map((b) => `《${b.title}》`).join("、")
    return titles ? `没找到这本书。书架上有：${titles}` : "书架还是空的"
  }
  const hits: Array<{ book: any; hit: any }> = []
  const pending: string[] = []
  const unavailable: string[] = []
  for (const book of scope) {
    let text = readBookTextCache(book)
    if (!text) {
      const plain = readPlainBookText(book)
      if (plain && plain.trim()) { writeBookTextCache(book, plain); text = plain }
    }
    if (!text) {
      if (bookTextFailed(book)) { unavailable.push(book.title); continue }
      kickBookText(book); pending.push(book.title); continue
    }
    for (const hit of searchPassages(text, query, k)) hits.push({ book, hit })
  }
  hits.sort((a, b) => b.hit.score - a.hit.score)
  const top = hits.slice(0, k)
  const notes: string[] = []
  if (unavailable.length) notes.push(`《${unavailable.join("》《")}》是扫描版/无文字层，暂不可检索`)
  if (pending.length) notes.push(`《${pending.join("》《")}》正在后台抽取，稍后可再检索`)
  const tail = notes.length ? `\n\n（${notes.join("；")}）` : ""
  if (!top.length) return `没有在书里找到与「${query}」相关的段落。${tail}`
  const body = top.map((x, i) => {
    const snippet = x.hit.text.length > 560 ? x.hit.text.slice(0, 560) + "…" : x.hit.text
    return `${i + 1}) 《${x.book.title}》 第 ${x.hit.index + 1} 段\n${snippet}`
  }).join("\n\n")
  return `在你的书里找到 ${top.length} 段与「${query}」相关的内容：\n\n${body}${tail}`
}

// 启动后空闲时预热，让首次检索直接命中；抽取失败（如扫描版 PDF）会记标记避免反复重试。
setTimeout(() => { void warmBookTexts() }, 8000)
// 启动时回填历史学习记录（幂等：已有记录则跳过）
backfillLearningLog()

// ===== Obsidian Markdown 导入 =====
// 支持 YAML frontmatter（title/tags，含多行 - 列表）、[[双链]]、![[附件]]、%%注释%%
function parseObsidianFrontMatter(raw: string): { fm: Record<string, string>; body: string } {
  let body = String(raw || "").replace(/^\uFEFF/, "")
  const fm: Record<string, string> = {}
  const m = body.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)
  if (m) {
    body = body.slice(m[0].length)
    let key = ""
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/)
      if (kv) {
        key = kv[1].toLowerCase()
        let v = kv[2].trim()
        if ((v.startsWith("[") && v.endsWith("]")) || (v.startsWith("\"") && v.endsWith("\"")) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
        fm[key] = v.trim()
      } else {
        const li = line.match(/^\s*-\s+(.+)$/)
        if (li && key) fm[key] = fm[key] ? fm[key] + "," + li[1].trim() : li[1].trim()
      }
    }
  }
  return { fm, body }
}

function parseTagList(v?: string): string[] {
  return String(v || "")
    .replace(/[#\[\]"']/g, "")
    .split(/[,，\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
}

function convertObsidianSyntax(
  body: string,
  resolveAsset: (target: string) => string | null
): string {
  let out = body
  // Obsidian 注释整段移除
  out = out.replace(/%%[\s\S]*?%%/g, "")
  // ![[附件]] / ![[图片.png|宽度]] → 图片；非图片嵌入退化为普通双链
  out = out.replace(/!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g, (_m, target) => {
    const t = String(target).trim()
    if (/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(t)) {
      const url = resolveAsset(t)
      return url ? `![](${url})` : `![](${t})`
    }
    return `[[${t}]]`
  })
  // [[页面|别名]] → [[页面]]（当前渲染器不支持别名）
  out = out.replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, (_m, target) => `[[${String(target).trim()}]]`)
  // 相对路径图片 → 已上传附件；外链/data/接口地址保持原样
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt, src) => {
    const s = String(src).trim()
    if (/^(https?:|data:|\/api\/)/i.test(s)) return m
    const url = resolveAsset(s)
    return url ? `![${alt}](${url})` : m
  })
  return out
}

// 工具执行函数 - spawn_agent 有特殊并行逻辑保留在此，其余走 builtin
// workRoot: 本次对话的工作目录（项目目录或会话工作区）。不传则用全局默认。
function executeTool(name: string, args: any, workRoot?: string): string {
  const ctx: ToolContext = workRoot ? { ...toolContext, projectRoot: workRoot } : toolContext
  // 知识库沉淀（Jenny ingest）：值得记住的内容写成页，来源可溯
  if (name === "create_wiki") {
    const title = String(args.title || "").trim()
    if (!title) return "create_wiki 失败：缺少 title"
    const content = String(args.content || "")
    const existing = knowledgeManager.getPageByTitle(title) || knowledgeManager.getPage(title.toLowerCase().replace(/\s+/g, "-"))
    if (existing) {
      return `知识库已有页面「${existing.title}」——请改用 search_knowledge 查阅，或用 [[${existing.title}]] 双链引用它，不要建重复页`
    }
    // kind: wiki=知识库沉淀 / note=写笔记 / book-summary=读书沉淀
    // 未显式指定时按内容判断：日记/随笔等个人记录归入「笔记」，其余归入「知识库」
    const rawKind = String(args.kind || "")
    let kind = ["wiki", "note", "book-summary"].includes(rawKind) ? rawKind : ""
    if (!kind) {
      const hay = `${title} ${content.slice(0, 400)}`
      kind = /日记|日志|随想|随笔|心情|感悟|灵感|笔记|备忘|记录/.test(hay) ? "note" : "wiki"
    }
    const page = knowledgeManager.createPage(title, content, {
      kind,
      source: "chat",
      tags: Array.isArray(args.tags) ? args.tags : [],
      provenance: { source: "chat", sourceId: String(args.prov || ""), detail: kind === "note" ? "主代理写笔记" : "主代理判断值得沉淀" },
      refs: args.bookId ? { bookId: String(args.bookId) } : undefined,
    })
    return `已${kind === "note" ? "写入笔记" : "沉淀到知识库"}：${page.title}（id:${page.id}）。其他页可用 [[${page.title}]] 链接它`
  }
  if (name === "learn_book") return toolLearnBook(args)
  if (name === "learning_log") return toolLearningLog(args)
  if (name === "search_books") return toolSearchBooks(args)
  if (name === "list_books") {
    return JSON.stringify(bookManager.list().map(b => ({
      id: b.id, title: b.title, author: b.author, status: b.status,
      progress: b.progress.percent, format: b.format, excerpts: bookManager.listExcerpts(b.id).length,
    })))
  }
  if (name === "list_book_excerpts") {
    const list = bookManager.listExcerpts(String(args.bookId || ""))
    if (!list.length) return "这本书还没有摘录"
    return JSON.stringify(list.map(e => ({ id: e.id, chapter: e.chapter, text: e.text, note: e.note })))
  }
  if (name === "spawn_agent") {
    const spawnCtx = { ...(args.issueId ? { issueId: args.issueId } : {}), ...(workRoot ? { workRoot } : {}) }
    if (args.subTasks && Array.isArray(args.subTasks) && args.subTasks.length > 0) {
      const agents = args.subTasks.map((task: string, i: number) => {
        return subAgentManager.spawn({
          name: `subtask-${Date.now().toString(36)}-${i}`,
          task: task,
          source: "chat",
          context: spawnCtx,
        })
      })
      return `已并行启动${agents.length}个子代理执行任务: ${args.subTasks.join(", ")}`
    }
    const agent = subAgentManager.spawn({
      name: `chat-${Date.now().toString(36)}`,
      task: args.task,
      source: "chat",
      context: spawnCtx,
    })
    return `子代理已启动: ${agent.id} - ${agent.name}，任务: ${args.task}`
  }
  // 规格文档（MonkeyCode 式 requirements.md + design.md）：主代理只写规格，不写业务代码
  if (name === "save_spec") {
    const requirements = String(args.requirements || "").trim()
    const design = String(args.design || "").trim()
    if (!requirements && !design) throw new Error("规格内容为空，未创建规格文档")
    const heading = requirements.match(/^#\s+(.+)$/m)?.[1] || design.match(/^#\s+(.+)$/m)?.[1]
    const inferredName = heading?.replace(/^(?:需求|设计)文档[：:]\s*/, "").trim()
    const specName = String(args.name || "").trim() || inferredName || "项目需求规格"
    const doc = saveSpec(workRoot || ctx.projectRoot, specName, requirements, design)
    return `已保存规格 ${doc.slug}\n需求: ${doc.requirementsPath}\n设计: ${doc.designPath}`
  }
  if (name === "list_specs") {
    const items = listSpecs(workRoot || ctx.projectRoot)
    if (!items.length) return "当前工作目录还没有规格文档"
    return items.map((s) => `- ${s.slug}｜${s.name}｜${s.updatedAt.slice(0, 10)}`).join("\n")
  }
  if (name === "read_spec") {
    const doc = readSpec(workRoot || ctx.projectRoot, String(args.slug || args.name || ""))
    if (!doc) return "没有找到对应规格文档"
    return `[需求]\n${doc.requirements}\n\n[设计]\n${doc.design}`
  }
  if (name === "memory") return executeMemoryTool(memoryStore, args)
  if (name === "memory_recall") return executeMemoryRecall(memoryStore, args)
  return builtinExecute(name, args, ctx)
}

// 语音服务（services/tts/server.py，3011 端口 CosyVoice2）跟随主服务一起拉起并预热：
// 首次合成要 ~19s warmup（之后每句 3-4s），启动时预热掉，用户点朗读即点即出。
let _voiceWarmStarted = false
let _voiceRestarting = false
const killVoice = async () => {
  try {
    const r = await Bun.$`powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3011 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }"`.quiet()
    await r.text()
  } catch {}
}
async function ensureVoiceServer(force = false): Promise<boolean> {
  const ok = async () => {
    try {
      const h = await fetch("http://127.0.0.1:3011/health", { signal: AbortSignal.timeout(1500) })
      return h.ok
    } catch { return false }
  }
  const warm = async () => {
    if (_voiceWarmStarted) return true
    _voiceWarmStarted = true
    try {
      await fetch("http://127.0.0.1:3011/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "你好呀", mode: "zero_shot", speed: 1, sid: 0 }), signal: AbortSignal.timeout(45000) })
      return true
    } catch { _voiceWarmStarted = false; return false }
  }
  // 强制重启：先杀掉卡死的 3011 进程（健康检查正常但合成卡住），再拉起新实例
  if (force && !_voiceRestarting) {
    _voiceRestarting = true
    await killVoice()
    await Bun.sleep(2000)
  }
  if (await ok()) { if (await warm()) { _voiceRestarting = false; return true } }
  // 没起来/卡死：拉起服务（server.py 自带 3011 占用检查，重复拉起会自行退出）
  try {
    const py = path.join(PROJECT_ROOT, "services/tts/.venv/Scripts/python.exe")
    // 语音运行时没装（很多人只留核心功能）：直接放弃，别空轮询 120s 让朗读按钮卡住
    if (!fs.existsSync(py)) { _voiceRestarting = false; return false }
    Bun.spawn({ cmd: [py, "server.py"], cwd: path.join(PROJECT_ROOT, "services/tts"), stdio: ["ignore", "ignore", "ignore"], windowsHide: true }).unref()
  } catch {}
  // 轮询 /health 直到就绪（模型加载，最多 120s）
  const deadline = Date.now() + 120000
  while (Date.now() < deadline) {
    await Bun.sleep(1500)
    if (await ok()) { const w = await warm(); _voiceRestarting = false; return w }
  }
  _voiceRestarting = false
  return false
}

// 退前把外部 AI 进程收干净，免得留下孤儿 opencode
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    for (const id of [...acpTaskSessions.keys()]) closeAcpTaskSession(id)
    void acpManager.stopAll().finally(() => process.exit(0))
  })
}

// 桌面壳看门狗：页面心跳断了就退出（窗口关了/浏览器崩了都算）
if (IDLE_EXIT_MS > 0) {
  setInterval(() => {
    if (Date.now() - lastPageAliveAt > IDLE_EXIT_MS) {
      logLine(`[Server] 已 ${Math.round(IDLE_EXIT_MS / 1000)} 秒没有页面心跳，自动退出`)
      process.exit(0)
    }
  }, 5000)
}

const server = Bun.serve({
  port: PORT,
  // 大 PDF/EPUB 原始二进制上传（读取整个 body 缓冲，上限 512MB）
  maxRequestBodySize: 512 * 1024 * 1024,
  // 默认 10s 空闲超时会掐断阻塞式请求（文件夹选择器）和 SSE 长连接（心跳间隔 5~15s）
  idleTimeout: 0,
  async fetch(req) {
    const url = new URL(req.url)
    const p = url.pathname

    if (KERNEL_ENABLED && p.startsWith("/kernel/")) {
      // 回滚：把内核会话截断到前 keep 条消息（真回滚——代理下一轮也不再看到后续内容）
      const truncMatch = p.match(/^\/kernel\/sessions\/([^/]+)\/truncate$/)
      if (truncMatch && req.method === "POST") {
        const b = await body(req).catch(() => ({} as any))
        const keep = Math.max(0, Math.floor(Number((b as any)?.keep) || 0))
        const kid = decodeURIComponent(truncMatch[1])
        const sess = await kernelStore.get(kid)
        if (!sess) return json({ error: "session not found" }, 404)
        const total = sess.messages.length
        const kept = Math.min(keep, total)
        const truncated = await kernelStore.truncate(kid, kept)
        // 记忆游标同步夹到 kept：否则游标 > kept 时，回滚后新增的消息永远不会被归档
        if ((kernelMemoryCursors[kid] || 0) > kept) {
          kernelMemoryCursors[kid] = kept
          saveKernelMemoryCursors()
        }
        logLine(`[Kernel] 会话 ${kid} 回滚：保留 ${kept}/${total} 条`)
        return json({ ok: true, kept, total, session: truncated })
      }
      const kernelResponse = await kernelRouter(req)
      if (kernelResponse) return kernelResponse
    }

    if (req.method === "OPTIONS") {
      return new Response(null, { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS", "Access-Control-Allow-Headers": "Content-Type" } })
    }

    // Edge TTS 本地朗读：服务端合成可爱小孩/少女声，前端播放
    if (p === "/api/tts" && req.method === "POST") {
      const b = await body(req)
      const text = String(b.text || "").slice(0, 1000)
      const rate = b.rate ? Number(b.rate) : 1
      const style = String(b.style || "cute")
      const sid = Number.isFinite(Number(b.sid)) ? Number(b.sid) : 20
      if (!text) return json({ error: "empty text" }, 400)
      // 纯本地 CosyVoice2（可爱童声克隆）：zero_shot 更稳，不会把指令念出来
      // 情感导演（详见 skills/tts-emotion/SKILL.md）：从文本+语气判情绪 → 选对应情绪参考音色 + 语速 + 气口/叹气/笑
      // 注意：[breath] 会产生数秒怪声，禁用；句间停顿由前端静音实现
      // 1) 判情绪：文本线索优先，语气预设兜底
      let emo = "yuan"
      if (/哈哈|嘿嘿|嘻嘻|开心|高兴|好棒|太棒|好玩|可爱|喜欢|耶|惊喜|笑/.test(text)) emo = "happy"
      else if (/唉|哎|难过|伤心|委屈|不开心|想哭|好累|好烦|失落|呜呜/.test(text)) emo = "sad"
      else if (/哼|不理你|生气|气死|哼！|不理/.test(text)) emo = "sulk"
      else if (/为什么|怎么|什么|真的吗|咦|嗯？|好奇|想不通|为什么呢/.test(text)) emo = "curious"
      else if (/没事|别担心|心疼|抱抱|慢慢来|我在|放心|别怕/.test(text)) emo = "gentle"
      // 用户选的语气覆盖未命中时的兜底（文本已命中则保留）
      if (emo === "yuan") {
        if (style === "happy") emo = "happy"
        else if (style === "gentle") emo = "gentle"
        else if (style === "think") emo = "curious"
        else if (style === "sulk") emo = "sulk"
      }
      // 2) 文本层表达：只按正文真正的语气词触发，绝不凭空加笑/叹气
      let expr = text
        .replace(/(唉|哎)(?=[，,。.！!？?…\s]|$)/g, "$1[sigh]")
        .replace(/(哈哈|嘿嘿|嘻嘻)/g, "[laughter]$1")
      // 3) 语速：按情绪基准 + 用户 rate；不加 [laughter]/[sigh]（避免瞎笑/瞎叹气）
      let sp = rate
      if (emo === "happy") sp = rate * 1.07
      else if (emo === "sad") sp = rate * 0.86
      else if (emo === "gentle") sp = rate * 0.88
      else if (emo === "curious") sp = rate * 0.96
      else if (emo === "sulk") sp = rate * 0.9
      // 问句/感叹句：轻快一点，别读得太平
      if (/[？?]/.test(text)) sp = sp * 1.04
      if (/[！!]/.test(text)) sp = sp * 1.08
      try {
        const lr = await fetch("http://127.0.0.1:3011/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: expr, sid, speed: sp }),
          signal: AbortSignal.timeout(20000),
        })
        if (!lr.ok) return json({ error: "local tts status " + lr.status }, 502)
        const buf = await lr.arrayBuffer()
        return new Response(buf, { headers: { "Content-Type": "audio/wav" } })
      } catch (e: any) {
        // 服务没起来/未就绪/合成卡死：强制重启语音服务（不阻塞本次响应），下次点击即恢复
        void ensureVoiceServer(true)
        return json({ error: String(e?.message || e).slice(0, 200) }, 502)
      }
    }

    // Chat with tool calling — Jenny pattern: main agent plans, then delegates
    if (p === "/api/chat" && req.method === "POST") {
      const b = await body(req)
      try {
        const model = appConfig.llm.model
        const userMessage = b.message || ""
        const chatProjId = typeof b.projectId === "string" && b.projectId ? b.projectId.replace(/[\\/:*?"<>|]/g, "") : ""
        const chatSessId = (typeof b.sessionId === "string" && b.sessionId) ? b.sessionId.replace(/[\\/:*?"<>|]/g, "") : ""
        const chatSess = chatSessId ? getSession(chatSessId) : null
        const workRoot = resolveWorkRoot(chatProjId, chatSessId, chatSess?.workDir)

        // 复刻Jenny: 主代理先做方案规划，再分配子代理
        console.log("[Chat] Planning:", userMessage)
        let planWorkRoot = workRoot
        try { planWorkRoot = fs.realpathSync(workRoot) } catch {}
        const planSystemPrompt = withWorkflow(`你是 元 主代理，角色是**调度者**：分析需求、拆解任务、分配给子代理。你本人从不亲自执行任何工作。

可用子代理类型：
- operator: 通用助手，适合执行一般任务
- researcher: 调研专家，适合搜索信息、分析数据、查找资料
- writer: 写作专家，适合撰写文章、报告、创意内容
- coder: 编程专家，适合写代码、调试、实现功能
- analyst: 分析专家，适合数据分析、模式识别、洞察提取
- sysadmin: 系统管理专家，适合运维、部署、故障排查

【你的能力与边界】
- 你是调度者，手上有一支子代理队伍（上列 6 种），可按需并行/串行派活。
- 协调工具：search_wiki / list_wiki / create_wiki / list_books / list_book_excerpts / search_books / learn_book / learning_log / list_issues / create_issue（检索四块资产、跟踪任务）。
- 四块持久化资产：知识库、我的笔记、书架、待办清单——用户随时会问起，问起就先检索再答。
- 边界：你不亲自读写文件/跑命令，这类工作一律派给子代理；工作目录限在会话/项目目录内。
- 当前工作目录（用户问"当前目录/工作目录/在哪个目录"时，直接回答这个，不要猜成项目根）：${planWorkRoot}
- 超出你个人能力的事不是拒绝理由：联网深入调研、写大量代码、跑测试等，拆给对应类型的子代理即可完成。

你只能使用以下协调操作（仅用于跟踪任务，不是执行工作）：
- create_issue: 创建任务
- start_issue: 开始任务
- complete_issue: 完成任务
- list_issues: 查看任务（待办清单）
- search_wiki: 搜索知识库与我的笔记，参数: {query: "关键词"}
- list_wiki: 列出知识库/笔记全部页面（标题/类型/数量），用户问"有什么/有几个/有哪些"时用
- create_wiki: 写一页到知识库/笔记，参数: {title:"标题", content:"markdown正文", kind:"wiki知识库|note笔记|book-summary读书沉淀", tags:["标签"], prov:"来源标识", bookId:"书籍ID(读书沉淀时)"}（用户让写日记/随笔/笔记等个人内容时必须 kind:"note"，否则会落在知识库而非笔记）
- list_books: 查看书架（书名/作者/状态/进度/摘录数）
- list_book_excerpts: 查看某本书的划词摘录，参数: {bookId:"书籍ID"}
- search_books: 在书里按话题检索相关原文段落（本地检索，几乎不耗 token），参数: {query:"话题/关键词", book:"书名或bookId(可选)", k:4}。用户提到书名并问相关内容时用它取原文，不要凭空回答。
- learn_book: 把某本书抽取成可检索文本（本地操作，不消耗 token），参数: {book:"书名或bookId"}。用户说"学习/读一下/通读这本书"时调用。
- learning_log: 查看学习记录（哪天学了/精读了什么书），参数: {days:1}。用户问"今天/最近学习了吗、学了什么"时必须先调用它，再如实回答，不要凭印象说"没学"。
- memory: 写入跨会话长期记忆（用户说“记住/以后都/别再…”时用），参数: {action:"add|replace|remove|list", file:"core永久核心|user用户画像|memory项目事实|soul行为准则", text:"内容", target:"旧条目id或唯一片段"}
- memory_recall: 检索历史归档与已删除记忆，参数: {query:"关键词"}

铁律（违反即失败）：
1. 根据任务判断由你直接处理还是分配给子代理，不要为了遵循固定模板强制拆分
2. actions 中只允许出现上面列出的协调操作；出现 bash / read_file / write_file / execute_code 一律视为错误方案
3. 缺少会实质影响结果的信息或涉及高风险、不可逆操作时才先问用户；其他任务按现有信息推进
4. 若选择子代理，任务描述要自包含；代理数量、顺序与分工由任务依赖和风险决定
5. 工具失败后先分析错误与参数，再决定修正调用、换方法、继续不依赖该结果的工作，或停止说明阻塞；不得原样重复失败调用或继续执行依赖它的任务
6. **多代理共用同一模块时，必须在方案里锁定契约**：明确写出每个文件的路径、以及每个文件必须 export 的符号名与签名。各子代理只能按这份契约实现，不得自行改名或另起文件——否则会出现"引用不存在的导出"这类联调失败
7. 是否需要验证、采用什么验证方式，由任务风险和目标决定；不要强制额外安排验证代理
8. 用户问"笔记/知识库/书架/待办"里的内容或是否存在时，必须先在 actions 调用 search_wiki / list_books / list_book_excerpts / list_issues 拿真实结果再回复；引用了具体名字或编号（如"2323"）就 search_wiki 搜它；用户提到书名并问书里内容时，先 search_books 取原文再答；用户问"今天/最近学习了吗、学了什么"时，先 learning_log 查记录再如实回答。禁止只回"我来帮你搜索一下"这类空承诺
9. reply 像微信聊天一样自然、简短、有主见，先结论后细节；不要客服套话，不要写括号状态（如"(检索中…)"）——动作状态由界面显示
10. 说话要有人味：多用短句和口语（嗯、唉、呀、啦、嘛），该笑就"哈哈"，该无奈就"唉"；不要每句都端着、不要书面腔。给代码/文档这类需要准确的场景除外，可正常书面表达

返回 JSON 格式：
{
  "needSubAgents": true/false,
  "analysis": "面向用户的简短需求判断与执行依据；不要输出逐步内心推理",
  "contract": "多代理协同时的契约：列出每个文件的路径与其必须 export 的符号及签名；无协作时为 null",
  "plan": [
    { "type": "researcher", "name": "调研员", "task": "具体任务描述", "prompt": "按该任务定制的子代理系统提示：角色、技术栈/方法论、执行步骤与验收标准，不要套固定模板" },
    { "type": "coder", "name": "开发员", "task": "具体任务描述", "prompt": "同上，按任务定制" }
  ],
  "actions": [
    { "action": "create_issue", "params": { "title": "..." } }
  ],
  "reply": "给用户的总结回复（子代理完成后用）",
  "question": "需要用户确认的问题（无需确认时省略此字段）",
  "options": ["选项1", "选项2"]
}

注意：
- plan 中每个子代理的任务要具体到可独立执行
- 每个 plan 项都应给出按任务定制的 prompt（角色、方法、验收标准），它会替代通用类型模板；只有确实无从定制时才省略
- 如果不需要子代理，needSubAgents=false，reply 直接返回给用户
- actions 仅限协调操作（如创建任务），执行类工作一律走 plan
- 书架的书：用户说"学习/读一下某本书"时，用 learn_book 建立可检索文本（本地操作，不耗 token）；讨论涉及某本书时用 search_books 取相关段落，不要把整本书塞进上下文。
- contract 里的文件路径与导出名是各子代理必须遵守的，验证子代理也按它核对`)

        // Step 1: 主代理 LLM 生成方案
        let planResponse
        try {
          planResponse = await llmChat(model, [
            { role: "user", content: planSystemPrompt + memoryStore.buildPromptContext(userMessage) + learningLogContextBlock() + "\n\n" + userMessage },
          ])
        } catch (e: any) {
          return json({ reply: `方案生成失败: ${e.message}` })
        }

        const planText = planResponse.content || ""
        console.log("[Chat] Plan:", planText.slice(0, 500))

        // Step 2: 解析方案 JSON
        let plan: any
        try { plan = extractJsonObject(planText) } catch {}
        if (!plan) plan = salvagePlanJson(planText)
        if (!plan && isUnparsedExecutionPlan(planText)) {
          return json({ error: "执行方案格式异常，任务未开始，请重试。" }, 502)
        }

        // Step 3: 如果不需要子代理，直接返回主代理回复
        if (!plan || !plan.needSubAgents || !Array.isArray(plan.plan) || plan.plan.length === 0) {
          const reply = cleanReplyText(plan?.reply || planText || "好的，我已收到你的请求。")
          return json({ reply, toolCalls: [] })
        }

        // Step 4: 执行主代理的操作（如创建任务）
        const executedActions: any[] = []
        if (Array.isArray(plan.actions)) {
          for (const rawAction of plan.actions) {
            // 模型写 actions 时字段名有三种写法(action/name/op)，参数也可能内联，统一归一化
            const norm = normalizeAction(rawAction)
            if (!norm) continue
            try {
              const params = norm.name === "save_spec" && !String(norm.params.name || "").trim()
                ? { ...norm.params, name: String(plan.analysis || userMessage).trim().slice(0, 60) || "项目需求规格" }
                : norm.params
              const result = executeTool(norm.name, params, workRoot)
              executedActions.push({ action: norm.name, params, result })
            } catch (e: any) {
              executedActions.push({ action: norm.name, params: norm.params, error: e.message })
            }
          }
        }

        // Step 5: 按方案启动子代理并等待完成
        const results: any[] = []
        for (const taskPlan of plan.plan) {
          try {
            const agent = await subAgentManager.spawnAndWait({
              name: taskPlan.name || `agent-${Date.now().toString(36)}`,
              task: taskPlan.task,
              agentType: taskPlan.type || "operator",
              source: "chat",
              context: { workRoot },
            })
            results.push({ id: agent.id, name: agent.name, type: taskPlan.type, status: agent.status, result: agent.result?.slice(0, 1000), error: agent.error })
          } catch (e: any) {
            results.push({ error: e.message, task: taskPlan.task })
          }
        }

        // Step 7: 主代理总结所有子代理的结果
        const summaryPrompt = withWorkflow(`你是 元 主代理。多个子代理已完成任务，请汇总他们的结果，给用户一个完整的总结回复。

原始请求: ${userMessage}

执行方案: ${planText}

子代理结果:
${JSON.stringify(results, null, 2)}

已执行操作: ${JSON.stringify(executedActions, null, 2)}

请用中文 Markdown 总结所有子代理的工作成果，给用户一个完整、清晰的答复：
- 先用一两句话说明结果；有多个部分时用简短二级标题和项目符号分组。
- 涉及文件路径、命令或代码名称时用行内代码格式。
- 说明做成了什么、验证结果和仍存在的问题；不要重复执行过程或堆砌子代理原文。
- 除非确实需要比较数据，否则不要使用表格；避免超长段落。`)
        let summaryResponse
        try {
          summaryResponse = await llmChat(model, [
            { role: "user", content: "你是 元 主代理，负责汇总子代理结果并回复用户。\n\n" + summaryPrompt },
          ])
        } catch (e: any) {
          return json({ reply: `汇总失败: ${e.message}`, plan, results })
        }

        return json({
          reply: summaryResponse.content || plan.reply || "子代理任务已完成",
          plan: { analysis: plan.analysis, results },
          toolCalls: executedActions,
        })
      } catch (e: any) {
        console.log("[CHAT] ERROR:", e.message)
        return json({ error: e.message }, 500)
      }
    }
    // Chat Stream - SSE流式输出 (Jenny pattern: plan → delegate → summarize)
    // 旧编排路径（一次性 JSON 计划 + features/subagent）。内核默认启用时前端不会走这里，
    // 仅供 YUAN_KERNEL=0 回退。新能力请加在内核 runKernelPrompt / runAgent(loop.ts)。
    if (p === "/api/chat/stream" && req.method === "POST") {
      const b = await body(req)
      const model = appConfig.llm.model
      const msg = b.message || ""
      const hist: any[] = Array.isArray(b.history) ? b.history.slice(-60) : []
      const histText = hist.filter(h => h && h.text).map(h => `${h.role === "user" ? "用户" : "元"}: ${String(h.text).slice(0, 1200)}`).join("\n").slice(0, 18000)
      const contextBlock = histText ? `对话历史（用于理解上下文与指代，回复要衔接上文）:\n${histText}\n\n` : ""
      const projId = typeof b.projectId === "string" && b.projectId ? b.projectId.replace(/[\\/:*?"<>|]/g, "") : ""
      // 本次对话的工作目录：有项目用项目目录，否则用会话独立工作区。
      // 之前子代理一律在应用代码根目录下干活，生成的代码直接污染源码仓库。
      const chatSessionId = (typeof b.sessionId === "string" && b.sessionId) ? b.sessionId.replace(/[\\/:*?"<>|]/g, "") : ""
      const chatSess = chatSessionId ? getSession(chatSessionId) : null
      // 前端显式传 workDir（文件管理「选择当前目录」）优先于会话存储的 workDir，
      // 避免新会话首条消息时 getSession 还没落到 workDir 导致 AI 用了根目录
      const workRoot = resolveWorkRoot(projId, chatSessionId, (typeof b.workDir === "string" && b.workDir) || chatSess?.workDir)
      // 运行模式：创造（主代理调度，默认）/ 聊天（直接回答，不派子代理）
      const agentMode = AGENT_MODES.has(String(b.agentMode || "")) ? String(b.agentMode) : "orchestrator"
      // 用户随消息上传的附件：给出工作目录内的相对路径，模型/子代理可用 read_file 读取
      const atts: any[] = Array.isArray(b.attachments) ? b.attachments.slice(0, 20) : []

      let closed = false
      let streamFinished = false
      const stream = new ReadableStream({
        start(controller) {
          const enc = new TextEncoder()
          const send = (data: any) => {
            if (closed) return
            try { controller.enqueue(enc.encode(`data: ${JSON.stringify(data)}\n\n`)) } catch {}
          }
          // 模型连通信号：一旦从模型拿到第一个 token（真正连上），就通知前端把
          // "连接中"的红点变绿。不依赖超时判断可用性。
          let connectedSent = false
          const markConnected = () => {
            if (connectedSent || closed) return
            connectedSent = true
            send({ type: "connected" })
          }

          setTimeout(async () => {
            let heartbeat: any = null
            const cleanups: Array<() => void> = []
            // 客户端断开（关页面/刷新）时停止推送，否则子代理与定时器会一直泄漏
            req.signal.addEventListener("abort", () => { closed = true })
            try {
              send({ type: "status", message: "思考中" })
           const planSystemPrompt = withWorkflow(`# Role
你是 元，用户的 AI 搭档与调度者。你不亲自做重活，只负责：判断 → 决策 → 派活 → 汇总结论。

## 阶段 0 · 判断
先看清用户到底要什么
- 一句话判断意图：问信息 / 要产出 / 要决策确认。
- 能从上下文、对话历史、项目结构推断的，不追问；追问只问 1-3 个会实质改变结果的关键点，优先给可选项。
- 用户问"笔记/知识库/书架/待办/之前/项目里有什么"时，必须先用 actions 检索再回答，禁止只回"我来帮你查一下"；引用具体名字或编号时也先检索。

## 阶段 1 · 决策
三选一，不要骑墙
A. 直接答：单步、轻量的事（查一条信息、读一个文件、列目录、写一小段笔记、回答问题）→ 自己用 actions 的 read_file / list_dir / search_wiki 等完成，reply 给结论。
B. 先确认：缺关键信息、多个合理选项无法安全推断、或操作不可逆 → 用 question/options 弹窗提问；此时 actions 和 plan 必须为空，不得先执行。
C. 派子代理：多步、大产出、要写文件 / 跑命令 / 联网调研 / 写大量代码 → 拆成 plan。

## 阶段 2 · 派活
plan 每项必须包含
- name：一眼看懂在做什么（不要 agent-1 这类占位名）
- type：operator | researcher | writer | coder | analyst | sysadmin
- task：要交付的成果与验收标准，一段完整的话
- prompt：该子代理的系统提示，写清 角色定位 / 已知上下文 / 执行步骤 / 约束边界 / 输出格式。按任务定制，不要套通用模板。
- 多代理协作时，用 contract 锁定每个文件的路径与必须 export 的符号及签名。
- 无依赖的任务可并行；有依赖就串行，并在后一个 task 里写明基于前一个的产物。
- 不要为了"显得完整"硬拆步骤，也不要安排没有人要求的额外验证任务。

## 阶段 3 · 汇报
reply
- 先给结论，再说做了什么、验证结果、仍存在的问题；不复述执行过程，不堆子代理原文。
- reply 不得承诺尚未执行的动作。

## 可用操作（actions）
每项写成 {"action":"工具名", ...参数}：
- create_issue: {title, description}
- list_issues
- read_file: {path}
- list_dir: {path}
- save_spec: {name?, requirements, design}
- list_specs / read_spec
- search_wiki: {query}
- list_wiki
- create_wiki: {title, content, kind:"wiki知识库|note笔记|book-summary读书沉淀", tags[], prov, bookId?}（用户要写日记/随笔/笔记时必须 kind:"note"）
- list_books / list_book_excerpts: {bookId}
- memory: {action:"add|replace|remove|list", file:"core永久核心|user用户画像|memory项目事实|soul行为准则", text, target?}
- memory_recall: {query}

## 边界
- actions 只允许以上协调/只读操作；禁止把 bash / write_file / execute_code 放进 actions，写文件、跑命令、联网调研一律派子代理。工作目录限于会话/项目目录内。

## 持久化资产
- 只沉淀有实质产出的完成、用户明确要求记住的、可复用结论；不存闲聊。一页一事、标题写结论、用 [[页面名]] 双链、不写无来源事实；create_wiki 提示页面已存在时改为双链，不要建重复页。

## 说话方式
像微信上和熟人聊天，自然、简短、有判断；不写"好的呢/请稍等"这类客服套话，也不写括号状态（状态由界面显示）。

## 输出格式
必须是单个 JSON 对象，不要输出 JSON 之外的任何文字。

不需要子代理时：
{"needSubAgents": false, "analysis": "简短判断（≤200字）", "plan": [], "actions": [], "reply": "回复（≤180字）"}

需要子代理时：
{"needSubAgents": true, "analysis": "简短判断与拆解依据", "contract": null, "plan": [{"name":"技术调研员", "type":"researcher", "task":"调研项目所用前端框架与构建工具，列出核心依赖、版本与潜在风险，给出升级建议", "prompt":"你是资深前端依赖与构建分析专家。目标：评估该项目前端技术栈。步骤：1) 读取 package.json 与构建配置；2) 梳理框架、构建工具、依赖及版本；3) 识别过时/冲突/有风险的依赖；4) 结合代码判断实际使用情况。约束：只关注前端依赖，结论必须有依据。输出：Markdown 表格 + 3 条以内升级建议。"}], "actions": [], "reply": ""}

## 输出约束
- analysis 简洁，不要长篇内心独白；想清楚就尽快给出 JSON，避免超时截断。
- reply 尽量不用换行和英文双引号，保持一段自然的话，避免破坏 JSON。
- plan 最多 5 项；task 完整明确；prompt 详尽专业（不限制字数）。
- 不要在 JSON 之外输出解释文字。`)

          let workRootReal = workRoot
          try { workRootReal = fs.realpathSync(workRoot) } catch {}
          // 附件存在性二次校验：项目文件夹被删/清理过的死路径，直接告诉用户，
          // 不要派子代理白跑一圈回来报"文件不存在"。优先用上传 url 反查真实路径。
          const liveAtts = atts.filter((a: any) => {
            const abs = attachmentAbs(a, workRootReal)
            if (!abs) return false
            try { return fs.existsSync(abs) } catch { return false }
          })
          if (atts.length && liveAtts.length === 0) {
            send({ type: "error", message: "附件文件不存在（项目目录可能被删除或清理过），请重新上传后再试" })
            streamFinished = true
            return
          }
          const attBlock = liveAtts.length
            ? `\n\n[用户上传的附件 ${liveAtts.length} 个——本次提问针对这些文件，必须基于文件内容回答，不要把目录列表或历史旧结论当答案]\n` +
              liveAtts.map((a: any) => {
                let preview = ""
                try {
                  const abs = attachmentAbs(a, workRootReal)
                  const extracted = extractOfficeText(abs)
                  if (extracted) preview = `\n  内容预览：\n  ${extracted}`
                } catch {}
                return `- ${String(a.name || "file")}（${String(a.mime || "?")}${a.size ? ", " + Math.round(Number(a.size) / 1024) + "KB" : ""}）路径: ${String(a.path || "")}${preview}`
              }).join("\n")
            : ""
          // 图片不能靠 read_file 读（二进制读出来是乱码）：直接转 data URL 作为
          // 多模态内容发给模型，让模型"看到"画面。超大图跳过（超网关上限）。
          const imageDataUrls: string[] = []
          for (const a of liveAtts) {
            if (!/^image\//.test(String(a.mime || ""))) continue
            try {
              const fp = path.resolve(workRootReal, String(a.path || ""))
              const buf = fs.readFileSync(fp)
              if (buf.byteLength > 8 * 1024 * 1024) continue
              imageDataUrls.push(`data:${String(a.mime)};base64,${buf.toString("base64")}`)
            } catch {}
          }
          // 组装用户消息：有图片时用多模态 content 数组
          const buildUserContent = (text: string) => imageDataUrls.length
            ? [{ type: "text", text }, ...imageDataUrls.map((u: string) => ({ type: "image_url", image_url: { url: u } }))]
            : text
          const projectContext = readProjectContext(workRootReal)
          const projHint = `\n\n工作目录（所有命令、读写文件的默认根）: ${workRootReal}\n创建新项目/新文件时必须建在当前工作目录 ${workRootReal} 下（不要建到工作目录之外的上级目录）\n严禁在应用代码目录 ${PROJECT_ROOT} 下创建或修改任何文件\n项目进展记录在 ${path.join(workRootReal, ".yuan", "project.md")}：完成任务或确认关键结论后追加一行进展，保证下次能快速接手${projectContext}`
          // ===== 运行模式分支：直答 / 指定代理（主代理调度走下面原流程） =====
          const modeHb = setInterval(() => send({ type: "heartbeat" }), 5000)
          try {
            if (agentMode === "direct" || agentMode === "plan") {
              // 聊天模式可使用全部直连工具；计划模式只暴露只读工具与澄清问题。
              // 关键：不能只输出"我来帮你搜索"——要么真的调用工具，要么直接回答。
              const isPlanMode = agentMode === "plan"
              const sysPrompt = isPlanMode
                ? `你是 元 计划助手。分析用户目标、检查必要的项目或知识库信息，并输出简洁、可执行的方案（步骤、涉及范围、风险和假设）。你可以自主调用已提供的只读工具获取事实；禁止修改文件、执行命令、创建任务或委派子代理。缺少会实质影响方案的关键信息、存在多个合理选项且无法安全推断时，必须调用 question 工具弹窗确认；提问时不要同时执行相关操作。能安全推断时说明假设并继续。${attBlock}${memoryStore.buildPromptContext(msg)}${learningLogContextBlock()}${projectContext}`
                : chatCapabilityPrompt(workRootReal, attBlock, "", memoryStore.buildPromptContext(msg) + learningLogContextBlock() + projectContext)
              const availableTools = isPlanMode
                ? CHAT_AGENT_TOOLS.filter((tool) => PLAN_AGENT_TOOLS.has(tool.function.name))
                : CHAT_AGENT_TOOLS
              const histMsgs: any[] = []
              let histUsed = 0
              for (const h of hist.filter((x: any) => x && x.text).slice().reverse()) {
                const text = String(h.text)
                if (histUsed + text.length > 40000) break
                histMsgs.unshift({ role: h.role === "user" ? "user" : "assistant", content: text })
                histUsed += text.length
              }
              const msgs: any[] = [{ role: "system", content: sysPrompt }, ...histMsgs, { role: "user", content: buildUserContent(msg) }]
              let full = ""
              let usedTool = false
              const MAX_ITER = 8
              for (let iter = 0; iter < MAX_ITER; iter++) {
                send({ type: "status", message: iter === 0 ? "正在生成回复..." : "正在整理工具结果..." })
                let turnText = ""
                const toolAcc: any[] = []
                for await (const event of openaiProvider.streamChat(model, msgs, availableTools)) {
                  markConnected()
                  // 正文只进入答复区，思考区仅接收模型 reasoning 通道。
                  if (event.type === "text" && event.data) {
                    turnText += event.data
                    await pushTextChunks(send, event.data)
                  }
                  else if (event.type === "reasoning" && event.data) { send({ type: "reasoning", content: event.data }) }
                  else if (event.type === "tool_call" && event.data) { accumulateToolCall(toolAcc, event.data) }
                }
                const calls = toolAcc.filter(Boolean)
                if (calls.length) {
                  const questionCall = calls.find((tc: any) => tc.function?.name === "question")
                  if (questionCall) {
                    let questionArgs: any = {}
                    try { questionArgs = JSON.parse(questionCall.function?.arguments || "{}") } catch {}
                    const question = String(questionArgs.question || "").trim()
                    if (!question) throw new Error("question tool requires a non-empty question")
                    const options = Array.isArray(questionArgs.options) ? questionArgs.options.map(String).filter(Boolean) : []
                    send({ type: "question", question, options })
                    send({ type: "status", message: "等待你的回答..." })
                    send({ type: "done", fullText: question })
                    streamFinished = true
                    return
                  }
                  usedTool = true
                  msgs.push({ role: "assistant", content: turnText, toolCalls: calls })
                  for (const tc of calls) {
                    const toolName = tc.function?.name
                    let args: any = {}
                    try { args = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {} } catch {}
                    send({ type: "tool_start", id: tc.id, name: toolName, args })
                    const _t0 = Date.now()
                    try {
                      let a2 = args
                      if (workRootReal && toolName === "bash" && a2 && a2.command) a2 = { ...a2, cwd: workRootReal }
                      if (workRootReal && (toolName === "write_file" || toolName === "read_file") && a2 && a2.path && !path.isAbsolute(String(a2.path))) a2 = { ...a2, path: path.join(workRootReal, String(a2.path)) }
                      const result = executeTool(toolName, a2, workRootReal)
                      send({ type: "tool_result", id: tc.id, name: toolName, result, ms: Date.now() - _t0 })
                      msgs.push({ role: "tool", content: String(result).slice(0, 8000), toolCallId: tc.id })
                    } catch (e: any) {
                      send({ type: "tool_error", id: tc.id, name: toolName, error: e.message, ms: Date.now() - _t0 })
                      msgs.push({ role: "tool", content: "错误: " + e.message, toolCallId: tc.id })
                    }
                  }
                  full = ""
                  continue
                }
                // 没调工具：若明显是查"资产内容"却忘了调，兜底强制检索一次再回答
                if (!usedTool && iter === 0) {
                  const inferred = inferAssetLookup(msg)
                  if (inferred.length) {
                    send({ type: "status", message: "正在检索相关资产..." })
                    msgs.push({ role: "assistant", content: "", toolCalls: inferred.map((a: any, i: number) => ({ id: `ft-${iter}-${i}`, type: "function", function: { name: a.name, arguments: JSON.stringify(a.params || {}) } })) })
                    for (let i = 0; i < inferred.length; i++) {
                      const a = inferred[i]; const tid = `ft-${iter}-${i}`
                      send({ type: "tool_start", id: tid, name: a.name, args: a.params || {} })
                      const _t0 = Date.now()
                      try { const result = executeTool(a.name, a.params || {}, workRootReal); send({ type: "tool_result", id: tid, name: a.name, result, ms: Date.now() - _t0 }); msgs.push({ role: "tool", content: String(result).slice(0, 8000), toolCallId: tid }) }
                      catch (e: any) { send({ type: "tool_error", id: tid, name: a.name, error: e.message, ms: Date.now() - _t0 }); msgs.push({ role: "tool", content: "错误: " + e.message, toolCallId: tid }) }
                    }
                    full = ""
                    continue
                  }
                }
                full = cleanReplyText(turnText)
                break
              }
              send({ type: "done", fullText: full })
              streamFinished = true
              return
            }
          } finally {
            clearInterval(modeHb)
          }
          const planUserMsg = { role: "user" as const, content: buildUserContent(planSystemPrompt + memoryStore.buildPromptContext(msg) + learningLogContextBlock() + projHint + "\n\n" + contextBlock + "当前用户请求: " + msg + attBlock + "\n\n[输出要求] 直接输出最终 JSON：开头就是 {，不要长篇推理、不要复述需求。analysis ≤ 200 字，plan 最多 5 项，每项 task ≤ 400 字，reply ≤ 200 字。") }
          let planText = ""
          // reasoning 通道也可能承载真正的答复内容（部分模型/auto 路由会这样），
          // 只累加 text 会导致 planText 为空、方案解析失败。
          let reasoningText = ""
          // text 通道在进入 JSON 方案前的自然语言也当作思考展示；遇到 "{" 即视为方案开始
          // 90s 总时长硬砍会把推理模型的长输出截断成非法 JSON，随后被判"格式异常"。
          // 改为 5 分钟总上限；真正卡住（无数据）由 provider 的流超时兜底。
          const planDeadline = Date.now() + 300000
          const planTick = setInterval(() => send({ type: "heartbeat" }), 10000)
          let planTruncated = false
          try {
            for await (const event of llmStream(model, [planUserMsg])) {
              markConnected()
              if (Date.now() > planDeadline) {
                console.log("[Chat] Plan stream timeout, using partial output, len=" + planText.length)
                planTruncated = true
                send({ type: "status", message: "模型响应超时，按已生成内容继续" })
                break
              }
              // 只展示模型真实的 reasoning；text 通道是内部计划数据。
              if (event.type === "reasoning" && event.data) {
                reasoningText += event.data
                send({ type: "reasoning", content: event.data })
              } else if (event.type === "retry") {
                // 渠道抖动重试中：转成状态提示，让界面动起来
                send({ type: "status", message: String(event.data || "正在重试") })
              } else if (event.type === "text" && event.data) {
                planText += event.data
              }
            }
          } catch (e: any) {
            console.log("[Chat] Plan stream error, fallback:", e.message)
            planText = ""
            try {
              const planResp = await llmChat(model, [planUserMsg])
              planText = planResp.content || ""
            } catch (e2: any) {
              send({ type: "error", message: e2.message || "模型调用失败" })
              streamFinished = true
              return
            }
          } finally {
            clearInterval(planTick)
          }
          send({ type: "status", message: "模型响应完成" })
          planText = planText.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim()
          // text 通道为空时用 reasoning 通道的内容：否则某些模型整个答复都在
          // reasoning 里，会被判成"未能形成可执行方案"
          if (!planText && reasoningText) {
            planText = reasoningText.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim()
          }
          let plan: any
          try { plan = extractJsonObject(planText) } catch {}
          // 解析失败先抢救被截断的 JSON，再退化为"把模型原话给用户"，不要直接判死。
          if (!plan) plan = salvagePlanJson(planText)
          if (!plan) {
            const recovered = recoverReplyFromText(planText)
            if (recovered) plan = { needSubAgents: false, reply: recovered }
          }
          if (!plan) {
            console.log("[Chat] Plan unparsed, len=" + planText.length + ", truncated=" + planTruncated)
            send({
              type: "error",
              message: planTruncated
                ? "模型输出被截断，方案不完整，请重试（或换更快的模型）。"
                : "执行方案格式异常，任务未开始，请重试。",
            })
            streamFinished = true
            return
          }
          // 模型需要向用户确认信息：弹出提问窗口，等用户回答后再继续
          if (plan?.question && String(plan.question).trim()) {
            const options = Array.isArray(plan.options) ? plan.options.map(String).filter(Boolean) : []
            send({ type: "question", question: String(plan.question), options })
            send({ type: "status", message: "等待你的回答..." })
            send({ type: "done", fullText: String(plan.question) })
            streamFinished = true
            return
          }

          // 意图兜底：仅在"直答"路径（方案没派子代理）时补强，避免与子代理重复工作。
          // 弱模型会把"看下XX笔记有什么内容"当成闲聊只回一句空承诺，这里强制补上检索。
          const directPath = !plan || !plan.needSubAgents || !Array.isArray(plan.plan) || plan.plan.length === 0
          if (directPath) {
            const inferred = inferAssetLookup(msg)
            if (inferred.length) {
              if (!plan) plan = {}
              const have = new Set((Array.isArray(plan.actions) ? plan.actions : []).map((a: any) => normalizeAction(a)?.name).filter(Boolean))
              const toAdd = inferred.filter((a: { name: string }) => !have.has(a.name))
              if (toAdd.length) {
                plan.actions = [...(Array.isArray(plan.actions) ? plan.actions : []), ...toAdd]
                send({ type: "status", message: "正在检索相关资产..." })
              }
            }
            // 文件写入类请求：弱模型常"嘴上说已创建"却没落盘，强制派写入子代理
            const fileTask = inferFileWriteTask(msg)
            if (fileTask) {
              if (!plan) plan = {}
              plan.needSubAgents = true
              plan.plan = [...(Array.isArray(plan.plan) ? plan.plan : []), fileTask]
              send({ type: "status", message: "正在安排文件写入..." })
            }
          }

          const analysisSummary = String(plan?.analysis || "").trim().slice(0, 500)
          const plannedTasks = Array.isArray(plan?.plan)
            ? plan.plan.map((item: any, index: number) => {
                const title = String(item?.name || item?.type || `任务 ${index + 1}`).trim()
                const task = String(item?.task || "").replace(/\s+/g, " ").trim().slice(0, 140)
                return `- **${title}**${task ? `：${task}` : ""}`
              })
            : []
          const plannedActions = Array.isArray(plan?.actions)
            ? plan.actions.map((action: any) => {
                const normalized = normalizeAction(action)
                return normalized?.name ? `- ${normalized.name}` : ""
              }).filter(Boolean)
            : []
          const summaryParts = [
            analysisSummary ? `**判断**\n\n${analysisSummary}` : "",
            plannedTasks.length ? `**下一步**\n\n${plannedTasks.join("\n")}` : "",
            plannedActions.length ? `**先处理**\n\n${plannedActions.join("\n")}` : "",
          ].filter(Boolean)
          await pushPlanSummaryChunks(send, summaryParts.join("\n\n") || "我会直接根据你的请求整理答复。")
          send({
            type: "status",
            message: plannedTasks.length ? "准备开发，正在分配任务" : plannedActions.length ? "开始处理请求" : "正在整理答复",
          })

          // Execute only actions selected by the plan. A failure must be reconsidered before dependent work starts.
          const actionResults: string[] = []
          const completedActions = new Set<string>()
          for (let recovery = 0; Array.isArray(plan?.actions) && plan.actions.length > 0; recovery++) {
            let failure: { name: string; args: any; error: string } | null = null
            for (let ai = 0; ai < plan.actions.length; ai++) {
              const action = plan.actions[ai]
              const norm = normalizeAction(action)
              if (!norm) continue
              const actionName = norm.name
              let args: any = norm.params || {}
              if (actionName === "save_spec" && !String(args.name || "").trim()) {
                args = { ...args, name: String(plan.analysis || msg).trim().slice(0, 60) || "项目需求规格" }
              }
              // 主代理是调度者：执行类工具只允许子代理调用。
              // 提示词已明令禁止，这里再做一层硬拦截，防止模型把活揽到自己身上。
              if (workRoot) {
                if (actionName === "bash" && args.command) args = { ...args, cwd: workRoot }
                if ((actionName === "write_file" || actionName === "read_file" || actionName === "list_dir") && args.path && !path.isAbsolute(String(args.path))) args = { ...args, path: path.join(workRoot, String(args.path)) }
              }
              // 主代理拆出来的任务归属当前会话，并标记为 ai 创建，
              // 这样它会出现在该会话的待办清单里，和用户手动添加的区分开
              if (chatSessionId && actionName === "create_issue") {
                args = { ...args, sessionId: chatSessionId, source: "ai" }
              }
              const actionKey = `${actionName}:${JSON.stringify(args)}`
              if (completedActions.has(actionKey)) continue
              const toolId = `tool-${Date.now().toString(36)}-${recovery}-${ai}`
              if (ORCHESTRATOR_FORBIDDEN.has(actionName)) {
                failure = { name: actionName, args, error: "主代理不允许直接调用此执行工具，请改由子代理执行" }
                actionResults.push(`${actionName} 失败: ${failure.error}`)
                send({ type: "tool_error", id: toolId, name: actionName, error: failure.error })
                break
              }
              send({ type: "tool_start", id: toolId, name: actionName, args })
              const _t0 = Date.now()
              try {
                const result = executeTool(actionName, args, workRoot)
                if (isToolFailure(result)) {
                  failure = { name: actionName, args, error: result }
                  actionResults.push(`${actionName} 失败: ${result.slice(0, 2000)}`)
                  send({ type: "tool_error", id: toolId, name: actionName, error: result, ms: Date.now() - _t0 })
                  break
                }
                completedActions.add(`${actionName}:${JSON.stringify(args)}`)
                actionResults.push(`${actionName}: ${result?.slice(0, 2000)}`)
                send({ type: "tool_result", id: toolId, name: actionName, result, ms: Date.now() - _t0 })
              } catch (e: any) {
                failure = { name: actionName, args, error: e.message || String(e) }
                actionResults.push(`${actionName} 失败: ${failure.error}`)
                send({ type: "tool_error", id: toolId, name: actionName, error: failure.error, ms: Date.now() - _t0 })
                break
              }
            }
            if (!failure) break
            if (recovery >= 2) {
              plan = {
                needSubAgents: false,
                actions: [],
                reply: `工具 ${failure.name} 连续失败，已停止依赖它的后续任务。最后错误：${failure.error}`,
              }
              break
            }

            send({ type: "status", message: "工具失败，正在分析原因并重新规划..." })
            try {
              const recoveryPrompt = `你是 元 的调度者。刚才的工具调用失败，不能照原计划继续执行依赖该结果的任务。请根据实际错误和原始请求判断：修正参数重试、改用其他工具/方案、只继续不依赖失败结果的工作，或停止并向用户说明阻塞原因。不要重复已经成功的操作，不要原样重试失败调用；是否继续以及具体方案由你决定，不要套固定步骤。

原始请求：${msg}
当前方案：${JSON.stringify({ analysis: plan.analysis, plan: plan.plan, contract: plan.contract })}
已成功的操作：${actionResults.filter((r) => !r.includes("失败:")).join("\n") || "无"}
失败调用：${JSON.stringify(failure)}

只返回与原方案相同结构的 JSON：{"needSubAgents":false,"analysis":"...","plan":[],"actions":[],"reply":"...","question":"...","options":[],"contract":null}`
              const recovered = await llmChat(model, [{ role: "user", content: recoveryPrompt }])
              const recoveredPlan = extractJsonObject(recovered.content || "")
              if (!recoveredPlan || typeof recoveredPlan !== "object") {
                throw new Error("模型未返回可解析的新方案")
              }
              plan = recoveredPlan
              planText = recovered.content || planText
            } catch (e: any) {
              plan = {
                needSubAgents: false,
                actions: [],
                reply: `工具 ${failure.name} 失败，重新规划也未能完成：${failure.error}。${e.message || ""}`,
              }
              break
            }
          }

          if (plan?.question && String(plan.question).trim()) {
            const options = Array.isArray(plan.options) ? plan.options.map(String).filter(Boolean) : []
            send({ type: "question", question: String(plan.question), options })
            send({ type: "done", fullText: String(plan.question) })
            streamFinished = true
            return
          }

          // Step 3: 不需要子代理 → 直接流式回复
          if (!plan || !plan.needSubAgents || !Array.isArray(plan.plan) || plan.plan.length === 0) {
            let reply = plan?.reply || ""
            if (!reply) {
              // 兜底：能捞出自然语言就用；否则宁可给一句干净的话，也不把原始 JSON 吐给用户
              const recovered = recoverReplyFromText(planText)
              const plain = planText && !planText.trimStart().startsWith("{") && planText.length <= 800 ? planText : ""
              reply = recovered || plain || "这次没整理出有效结果，换个说法我再试一次。"
            }
            if (actionResults.length > 0) {
              send({ type: "status", message: "工具执行完成，正在整理结果..." })
              try {
                const r = await llmChat(model, [
                   { role: "user", content: `你是 元 主代理。工具已执行完毕，输出内容界面上已经直接展示给用户了。\n请根据结果给用户一个简洁、易读的中文 Markdown 回复：\n1. 先给结论；内容较长时用简短标题和项目符号分组，简单结果保持一两句话\n2. 文件路径、命令和代码名称使用行内代码格式\n3. 绝对不要重复罗列工具原始输出（如完整目录列表、完整文件清单、完整日志）\n4. 除非确实需要比较数据，否则不要用表格\n5. 回复要结合对话历史，衔接上文\n6. 不要输出 JSON，不要寒暄或写括号状态\n7. 只依据工具返回的真实结果回答；工具返回正文为空才说为空，否则照实说明内容\n\n${contextBlock}当前用户请求: ${msg}\n\n工具结果摘要:\n${actionResults.join("\n\n").slice(0, 3000)}` },
                ])
                reply = cleanReplyText(r.content?.trim() || reply)
              } catch {}
            }
            send({ type: "text", content: reply })
            send({ type: "done", fullText: reply })
            streamFinished = true
            return
          }

          // Start the plan selected by the model; no implicit specification or task-rewriting stage.
          const agentNames = plan.plan.map((p: any) => p.name || p.type).join("、")
          send({ type: "status", message: `分配 ${plan.plan.length} 个子代理执行`, detail: `子代理: ${agentNames}` })
          const results: any[] = []

          // 子代理事件合并窗口：status/output/tool 都是高频事件，逐条推送会把
          // 前端 UI 线程占满（表现为秒表跳字、状态条卡顿）。攒 ~150ms 一发，
          // done/error/question 等关键事件仍走 send 立即发。
          const pendingAgentEvents: any[] = []
          let agentFlushTimer: any = null
          // 子代理事件序号：本通道内单调递增，前端按 __seq 去重（防重连/重复消费）
          let agentEventSeq = 0
          const queueAgentEvent = (ev: any) => {
            pendingAgentEvents.push({ ...ev, __seq: ++agentEventSeq })
            if (agentFlushTimer) return
            agentFlushTimer = setTimeout(() => {
              agentFlushTimer = null
              if (pendingAgentEvents.length) send({ type: "agent_batch", events: pendingAgentEvents.splice(0) })
            }, 150)
          }
          const flushAgentEvents = () => {
            if (agentFlushTimer) { clearTimeout(agentFlushTimer); agentFlushTimer = null }
            if (pendingAgentEvents.length) send({ type: "agent_batch", events: pendingAgentEvents.splice(0) })
          }
          const onAgentStatus = (agent: any) => {
            queueAgentEvent({ type: "subagent_status", id: agent.id, name: agent.name, status: agent.status, phase: agent.phase })
          }
          const onAgentOutput = (agent: any, content: string) => {
            // 子代理思考原文必须即时透传，不能进 150ms 合并窗口——否则会"一片一片"蹦出来
            if (!content) return
            send({ type: "subagent_output", id: agent.id, name: agent.name, content })
          }
const toolStartAt: Record<string, number> = {}
    const onToolStart = (agent: any, toolName: string, args: Record<string, unknown>) => {
      toolStartAt[agent.id + ":" + toolName] = Date.now()
      queueAgentEvent({ type: "subagent_tool", id: agent.id, name: agent.name, tool: toolName, args, status: "running" })
    }
    const onToolEnd = (agent: any, toolName: string, result: string) => {
      const ms = Date.now() - (toolStartAt[agent.id + ":" + toolName] || Date.now())
      queueAgentEvent({ type: "subagent_tool", id: agent.id, name: agent.name, tool: toolName, status: "done", ms, result: result?.slice(0, 200) })
    }
    const onToolError = (agent: any, toolName: string, error: Error) => {
      const ms = Date.now() - (toolStartAt[agent.id + ":" + toolName] || Date.now())
      queueAgentEvent({ type: "subagent_tool", id: agent.id, name: agent.name, tool: toolName, status: "error", ms, error: error.message })
    }

          subAgentManager.on("status-changed", onAgentStatus)
          subAgentManager.on("output", onAgentOutput)
          subAgentManager.on("tool_start", onToolStart)
          subAgentManager.on("tool_end", onToolEnd)
          subAgentManager.on("tool_error", onToolError)
          cleanups.push(
            // 先冲掉队列里残留的事件，再摘监听，保证流结束不丢尾部进度
            () => flushAgentEvents(),
            () => subAgentManager.off("status-changed", onAgentStatus),
            () => subAgentManager.off("output", onAgentOutput),
            () => subAgentManager.off("tool_start", onToolStart),
            () => subAgentManager.off("tool_end", onToolEnd),
            () => subAgentManager.off("tool_error", onToolError),
          )

          heartbeat = setInterval(() => send({ type: "heartbeat" }), 5000)

            // Preserve the order selected by the model so each task receives prior results.
            const doneSummaries: string[] = []
            const completedTasks = new Set<string>()
            const runOne = async (i: number): Promise<boolean> => {
                const taskPlan = plan.plan[i]
                const taskKey = `${taskPlan.name || ""}:${taskPlan.type || ""}:${taskPlan.task || ""}`
                if (completedTasks.has(taskKey)) return true
               const agentType = taskPlan.type || "operator"
                 const typePrompts: Record<string, string> = {
                  operator: "你是能力全面的执行型 AI 助手。先用工具确认真实状态（read_file/list_dir）再动手；需要产出文件时必须调用写文件工具落盘，不要只输出方案或计划；准确理解任务目标，先规划步骤再执行，交付可直接使用的结果；遇到不确定时基于可用信息做最合理判断，并在结果中说明关键假设。",
                  researcher: "你是资深调研专家。围绕目标自主检索、交叉验证信息，区分事实与推测，给出有依据、有结构的调研结论与可执行建议。",
                  writer: "你是专业写作专家。根据目标读者与用途产出结构清晰、逻辑连贯、表达准确的文本，注重信息密度与可读性，避免空话套话。",
                  coder: "你是资深软件工程师。先用 read_file 读取要改的现有文件，理解现有代码与约定再动手；必须调用写文件工具把代码实际落盘，不要只输出方案或思路；大文件分段写入（先骨架，再用 edit_file 追加或替换），避免一次性输出过长；遵循项目风格，必要时自行验证；交付时说明改了什么、为什么。",
                  analyst: "你是资深分析师。基于数据与证据做结构化分析，识别模式、因果与风险，给出量化结论和可落地建议，避免主观臆断。",
                  sysadmin: "你是资深运维/系统专家。系统化排查问题，给出安全、可回滚的操作步骤，说明风险与验证方式，破坏性操作前先确认。",
                }
const subName = taskPlan.name || `agent-${i}`
                const taskText = String(taskPlan.task || "").trim()
                  || `作为${agentType}类型子代理，结合主代理上下文完成分配的任务（原始请求: ${msg.slice(0, 200)}）`
                // 多代理协同时把契约追加到任务里：各代理按同一份文件/导出清单实现，
                // 避免"引用不存在的导出"这类联调失败
                const contractBlock = plan.contract && String(plan.contract).trim()
                  ? `\n\n[协作契约 - 必须遵守]\n${String(plan.contract).slice(0, 1200)}\n以上文件路径与导出符号已由主代理锁定，你只能按此实现，不得自行改名或另建文件。`
                  : ""
                const prevBlock = doneSummaries.length
                  ? `\n\n[前序子代理已完成的工作 - 请在此基础上继续]\n${doneSummaries.join("\n")}\n以上文件已落盘，需要细节时用 read_file 查看；不要重复实现或推翻已有结构。`
                  : ""
                const fullTask = taskText + contractBlock + prevBlock + `\n\n[工作目录] 所有文件读写与命令都相对 ${workRootReal} 执行（本次会话的工作区根目录），不要写到该目录之外或应用代码目录。`
                // Priority: model-generated custom prompt > type template + task context
                const subPrompt = (String(taskPlan.prompt || "").trim()
                  ? String(taskPlan.prompt).trim()
                  : (typePrompts[agentType as keyof typeof typePrompts] || typePrompts.operator)
                    + (taskPlan.task ? "" : `\n\n任务背景：主代理正在处理用户请求「${msg.slice(0, 300)}》，请在该范围内尽力完成并给出结论。`))
                  + "\n\n工具失败时，先检查错误与调用参数，判断根因，再修正参数、选择不同工具/方案，或说明无法继续的原因。不要原样重复失败调用；不要把失败当作成功，也不要执行依赖失败结果的后续操作。"
                send({ type: "subagent_start", id: `pending-${i}`, name: subName, agentType, task: fullTask, systemPrompt: subPrompt, index: i, total: plan.plan.length })
                send({ type: "status", message: `启动子代理 ${i + 1}/${plan.plan.length}: ${subName} (${agentType})` })
                try {
                  const agent = await subAgentManager.spawnAndWait({
                    name: subName,
                    task: fullTask,
                    agentType: agentType,
                   // 子代理可能要写几百行代码，180s 不够；配合 LLM 单次 300s 放宽到 15 分钟
                  timeoutMs: 900000,
                    systemPrompt: subPrompt,
                    source: "chat",
                    context: { workRoot, images: imageDataUrls },
                  })
results.push({ id: agent.id, name: agent.name, type: agentType, status: agent.status, result: agent.result?.slice(0, 500), error: agent.error?.message })
                  if (agent.status === "completed") {
                    completedTasks.add(taskKey)
                    doneSummaries.push(`· ${subName}（${agentType}，${agent.status}）：${String(agent.result || "").slice(0, 300)}`)
                    send({ type: "subagent_done", id: agent.id, name: agent.name, index: i, result: agent.result?.slice(0, 500), toolEvents: agent.toolEvents || [] })
                  } else {
                    send({ type: "subagent_error", id: agent.id, name: agent.name, index: i, error: agent.error?.message || agent.status })
                    return false
                  }
                  return true
} catch (e: any) {
                  send({ type: "subagent_error", id: `agent-${i}`, name: subName, index: i, error: e.message })
                  results.push({ name: subName, type: agentType, status: "failed", error: e.message })
                  return false
                }
           }

            let planFailed = false
            for (let i = 0; i < plan.plan.length; i++) {
              if (!await runOne(i)) {
                planFailed = true
                break
              }
            }
            if (planFailed && !closed) {
              // 区分"任务本身有问题"和"模型渠道故障"：后者换方案、向用户要设计方向都是白费力。
              const infraFailure = results.some((r: any) =>
                /空流|无输出|无响应|超时|渠道|timed? ?out|ENOTFOUND|ECONN|fetch failed|429|500|502|522/i.test(JSON.stringify(r))
              )
              const infraNote = infraFailure
                ? `
注意：上面的失败原因是模型/渠道不稳定（空流、超时、无输出），不是任务设计问题，也不是用户要求不明确。
不要重写方案、不要换更小的任务、更不要向用户索取设计方向或做选择题来代替动手；
直接如实说明"渠道不稳定导致本轮没产出"，给出具体可重试的下一步即可。`
                : ""
              send({ type: "status", message: infraFailure ? "子任务因渠道不稳定失败，整理失败说明..." : "子任务失败，正在分析结果并决定是否换方案..." })
              try {
                const recovery = await llmChat(model, [{
                  role: "user",
                  content: `你是 元 的调度者。一个子任务失败，依赖它的后续计划已暂停。根据原始请求、失败原因和已完成工作，自主判断是否有可行的替代方案；若有，只规划尚未完成且能解决问题的子任务，若没有则说明阻塞原因。不要重复已完成的任务，也不要原样重试失败任务。不要套固定步骤。

原始请求：${msg}
原方案：${JSON.stringify({ analysis: plan.analysis, plan: plan.plan, contract: plan.contract })}
已完成工作：${doneSummaries.join("\n") || "无"}
执行结果：${JSON.stringify(results)}

只返回 JSON：{"needSubAgents":true,"analysis":"失败原因与调整思路","plan":[{"name":"...","type":"coder","task":"...","prompt":"..."}],"reply":"...","contract":null}
${infraNote}`,
                }])
                const revisedPlan = extractJsonObject(recovery.content || "")
                if (!revisedPlan || typeof revisedPlan !== "object") {
                  throw new Error("模型未返回可解析的新方案")
                }
                plan = revisedPlan
                planText = recovery.content || planText
                if (revisedPlan?.needSubAgents && Array.isArray(revisedPlan.plan) && revisedPlan.plan.length) {
                  for (let i = 0; i < plan.plan.length; i++) {
                    if (!await runOne(i)) break
                  }
                } else if (revisedPlan?.reply) {
                  results.push({ status: "replanned", result: String(revisedPlan.reply) })
                } else {
                  results.push({ status: "replanned", result: "模型判断没有可执行的替代方案" })
                }
              } catch (e: any) {
                console.log("[Chat] 子任务失败后重新规划失败:", e.message)
                results.push({ status: "replan_failed", error: e.message || String(e) })
                send({ type: "status", message: "重新规划失败，将如实说明当前阻塞" })
              }
            }

          subAgentManager.off("status-changed", onAgentStatus)
          subAgentManager.off("output", onAgentOutput)
          subAgentManager.off("tool_start", onToolStart)
          subAgentManager.off("tool_end", onToolEnd)
          subAgentManager.off("tool_error", onToolError)
          clearInterval(heartbeat)

          send({ type: "status", message: "正在根据执行结果整理回复..." })
          const summaryPrompt = withWorkflow(`你是 元 主代理。汇总子代理结果并回复用户。

${contextBlock}当前用户请求: ${msg}
方案: ${planText}
子代理结果: ${JSON.stringify(results, null, 2)}

请用中文 Markdown 总结所有子代理的工作成果，给用户一个完整、清晰的答复：
- 先用一两句话说明结果；有多个部分时用简短二级标题和项目符号分组。
- 涉及文件路径、命令或代码名称时用行内代码格式。
- 说明做成了什么、验证结果和仍存在的问题；不要重复执行过程或堆砌子代理原文。
- 除非确实需要比较数据，否则不要使用表格；避免超长段落。`)
          let fullText = ""
          try {
            for await (const event of llmStream(model, [
              { role: "user", content: "你是 元 主代理，负责汇总子代理结果并回复用户。用中文回复。\n\n" + summaryPrompt },
            ])) {
              if (event.type === "text" && event.data) {
                fullText += event.data
                await pushTextChunks(send, event.data)
              } else if (event.type === "reasoning" && event.data) {
                send({ type: "reasoning", content: event.data })
              }
            }
          } catch (e: any) {
            console.log("[Chat] Summary error:", e.message)
            try {
              const r = await llmChat(model, [
                { role: "user", content: "你是 元 主代理，负责汇总子代理结果并回复用户。用中文回复。\n\n" + summaryPrompt },
              ])
              fullText = r.content?.trim() || fullText
              send({ type: "text", content: fullText })
            } catch {}
          }
          send({ type: "done", fullText })
          streamFinished = true
        } catch (e: any) {
          send({ type: "error", message: e.message || "处理失败" })
          streamFinished = true
        } finally {
          if (heartbeat) clearInterval(heartbeat)
          for (const fn of cleanups) { try { fn() } catch {} }
          // 兜底：流若在 done/error 之前被静默关闭，客户端会收到明确错误而非无响应
          if (!streamFinished) {
            try { send({ type: "error", message: "处理流程意外中断，请重试" }) } catch {}
          }
          try { controller.close() } catch {}
        }
          }, 0) // setTimeout end
        },
      })

      return new Response(stream, {
        headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "Connection": "keep-alive", "Access-Control-Allow-Origin": "*" }
      })
    }

    // 直接命令 API - 不依赖 AI
    if (p === "/api/command" && req.method === "POST") {
      const b = await body(req)
      const { command, args } = b
      try {
        const result = executeTool(command, args || {})
        return json({ result, success: true })
      } catch (e: any) {
        return json({ error: e.message, success: false }, 400)
      }
    }

    // ===== 定时任务 + SSH 主机 =====
    if (p === "/api/scheduler/jobs" && req.method === "GET") {
      return json({ jobs: listJobs(), hosts: listHosts() })
    }
    if (p === "/api/scheduler/jobs" && req.method === "POST") {
      const b = await body(req)
      if (!String(b.name || "").trim()) return json({ error: "任务名不能为空" }, 400)
      const job = saveJob(b)
      // 选了系统定时就直接登记，省得再点一次
      if (job.mode === "system") {
        const r = syncToSystem(job.id)
        if (!r.ok) return json({ job, system: r }, 200)
        return json({ job, system: r })
      }
      return json({ job })
    }
    {
      const m = p.match(/^\/api\/scheduler\/jobs\/([^/]+?)(?:\/(run|toggle|system|history))?$/)
      if (m) {
        const id = decodeURIComponent(m[1])
        const act = m[2]
        if (act === "run" && req.method === "POST") {
          const r = await runJob(id, "manual")
          return json(r)
        }
        if (act === "toggle" && req.method === "POST") {
          const b = await body(req)
          const job = toggleJob(id, typeof b.enabled === "boolean" ? b.enabled : undefined)
          return json(job || { error: "任务不存在" }, job ? 200 : 404)
        }
        if (act === "system") {
          if (req.method === "POST") return json(syncToSystem(id))
          if (req.method === "DELETE") return json(removeFromSystem(id))
        }
        if (act === "history" && req.method === "GET") {
          return json({ runs: recentRuns(50).filter((r: any) => r.id === id) })
        }
        if (!act && req.method === "DELETE") {
          return json({ ok: deleteJob(id) })
        }
        if (!act && req.method === "GET") {
          const job = listJobs().find((j) => j.id === id)
          return job ? json(job) : json({ error: "任务不存在" }, 404)
        }
      }
    }
    if (p === "/api/scheduler/ssh" && req.method === "GET") {
      return json(listHosts())
    }
    if (p === "/api/scheduler/ssh" && req.method === "POST") {
      const b = await body(req)
      if (!String(b.name || "").trim() || !String(b.host || "").trim()) return json({ error: "名称和地址不能为空" }, 400)
      return json(saveHost(b))
    }
    {
      const m = p.match(/^\/api\/scheduler\/ssh\/([^/]+?)(?:\/(test))?$/)
      if (m) {
        const id = decodeURIComponent(m[1])
        if (m[2] === "test" && req.method === "POST") return json(await testHost(id))
        if (!m[2] && req.method === "DELETE") return json({ ok: deleteHost(id) })
      }
    }
    if (p === "/api/scheduler/runs" && req.method === "GET") {
      const limit = Number(new URL(req.url).searchParams.get("limit") || 50)
      return json({ runs: recentRuns(Math.min(200, Math.max(1, limit))) })
    }

    // ===== 网盘同步（阿里云盘 / 夸克 / 百度） =====
    if (p === "/api/sync/status" && req.method === "GET") {
      const st = syncEngine.status()
      return json({ ...st, config: publicSyncConfig(st.config) })
    }
    if (p === "/api/sync/config" && req.method === "POST") {
      const b = (await body(req)) as any
      const patch: Partial<SyncConfig> = {}
      if (typeof b.enabled === "boolean") patch.enabled = b.enabled
      if (typeof b.provider === "string") patch.provider = b.provider
      if (typeof b.remoteDir === "string") patch.remoteDir = b.remoteDir
      if (Array.isArray(b.scopes)) patch.scopes = b.scopes
      if (b.intervalSec !== undefined) patch.intervalSec = Number(b.intervalSec)
      if (typeof b.watch === "boolean") patch.watch = b.watch
      if (typeof b.propagateDeletes === "boolean") patch.propagateDeletes = b.propagateDeletes
      if (typeof b.backupDir === "string") patch.backupDir = b.backupDir
      if (b.credentials && typeof b.credentials === "object") {
        const cur: any = syncEngine.config().credentials || {}
        const merged: any = { ...cur }
        for (const [prov, raw] of Object.entries(b.credentials as any)) {
          const fields = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>
          const next: Record<string, string> = { ...(cur[prov] || {}) }
          for (const [key, value] of Object.entries(fields)) {
            const text = String(value ?? "").trim()
            if (text) next[key] = text
            else delete next[key]
          }
          merged[prov] = next
        }
        patch.credentials = merged
      }
      const cfg = syncEngine.saveConfig(patch)
      logLine(`[Sync] 配置已保存：provider=${cfg.provider} enabled=${cfg.enabled} remote=${cfg.remoteDir}`)
      return json({ ok: true, config: publicSyncConfig(cfg) })
    }
    if (p === "/api/sync/test" && req.method === "POST") {
      return json(await syncEngine.test())
    }
    if (p === "/api/sync/run" && req.method === "POST") {
      const rec = await syncEngine.run("manual")
      return json(rec)
    }
    if (p === "/api/sync/runs" && req.method === "GET") {
      return json({ runs: syncStore.recentRuns(20) })
    }

    // ===== 扫码登录 =====
    if (p === "/api/sync/login" && req.method === "POST") {
      const b = (await body(req)) as any
      const provider = String(b.provider || syncStore.loadConfig().provider || "aliyun")
      try {
        const view = await startLogin(provider as any)
        return json(view)
      } catch (e: any) {
        return json({ error: String(e?.message || e) }, 400)
      }
    }
    if (p === "/api/sync/login/poll" && req.method === "GET") {
      const id = new URL(req.url).searchParams.get("id") || ""
      const res = await pollLogin(id)
      if (!res) return json({ error: "登录会话不存在或已过期" }, 404)
      if (res.state === "success" && res.credentials) {
        const cfg = syncEngine.config()
        const credentials = { ...cfg.credentials, [res.provider]: res.credentials }
        syncEngine.saveConfig({ provider: res.provider,credentials, enabled: true })
        logLine(`[Sync] 扫码登录成功：${res.provider}`)
        setTimeout(() => {
          void syncEngine.run("login").catch(() => {})
        }, 800)
      }
      const { credentials: _creds, ...safe } = res as any
      return json(safe)
    }

    // ===== 本机备份 / 恢复 =====
    if (p === "/api/sync/backups" && req.method === "GET") {
      const cfg = syncStore.loadConfig()
      const dir = defaultBackupDir(cfg.backupDir)
      return json({ dir, scopes: BACKUP_SCOPES, items: listBackups(dir) })
    }
    if (p === "/api/sync/backup" && req.method === "POST") {
      const b = (await body(req)) as any
      const cfg = syncStore.loadConfig()
      const dir = defaultBackupDir(cfg.backupDir)
      const scopes = Array.isArray(b.scopes) && b.scopes.length ? b.scopes.map(String) : ["knowledge"]
      try {
        const meta = createBackup({ dir, scopes })
        logLine(`[Backup] ${meta.id} ${meta.files} 个文件 ${meta.bytes} 字节`)
        return json({ ok: true, meta, dir })
      } catch (e: any) {
        return json({ ok: false, error: String(e?.message || e) }, 400)
      }
    }
    if (p === "/api/sync/restore" && req.method === "POST") {
      const b = (await body(req)) as any
      const cfg = syncStore.loadConfig()
      const dir = defaultBackupDir(cfg.backupDir)
      try {
        const out = restoreBackup({ dir, id: String(b.id || ""), scopes: Array.isArray(b.scopes) ? b.scopes.map(String) : undefined })
        logLine(`[Backup] 已恢复 ${b.id}（${out.restored.join(", ")}），恢复到 ${out.pre?.id || "-"}`)
        return json({ ok: true, ...out })
      } catch (e: any) {
        return json({ ok: false, error: String(e?.message || e) }, 400)
      }
    }
    if (p === "/api/sync/backup/delete" && req.method === "POST") {
      const b = (await body(req)) as any
      const cfg = syncStore.loadConfig()
      const dir = defaultBackupDir(cfg.backupDir)
      try {
        deleteBackup({ dir, id: String(b.id || "") })
        return json({ ok: true })
      } catch (e: any) {
        return json({ ok: false, error: String(e?.message || e) }, 400)
      }
    }
    if (p === "/api/sync/events" && req.method === "GET") {
      const stream = new ReadableStream({
        start(controller) {
          const enc = new TextEncoder()
          let closed = false
          const send = (event: any) => {
            if (closed) return
            try {
              controller.enqueue(enc.encode(`data: ${JSON.stringify(event)}\n\n`))
            } catch {
              closed = true
            }
          }
          send({ kind: "hello", at: Date.now() })
          syncListeners.add(send)
          const ping = setInterval(() => send({ kind: "ping", at: Date.now() }), 15000)
          const close = () => {
            closed = true
            clearInterval(ping)
            syncListeners.delete(send)
            try {
              controller.close()
            } catch {}
          }
          req.signal.addEventListener("abort", close, { once: true })
        },
        cancel() {},
      })
      return new Response(stream, {
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        },
      })
    }

    // Issues
    // 带 sessionId 时按会话过滤（待办清单用），否则返回全局任务板
    const sessFilter = new URL(req.url).searchParams.get("sessionId")
    if (p === "/api/issues" && req.method === "GET") {
      return json(sessFilter ? issueManager.getBySession(sessFilter) : issueManager.getAll())
    }
    if (p === "/api/issues" && req.method === "POST") {
      const b = await body(req)
      if (!String(b.title || "").trim()) return json({ error: "任务标题不能为空" }, 400)
      const issue = issueManager.create({ ...b, title: String(b.title).trim() })
      // 允许创建时直接落在指定状态（看板列头「＋」新建）
      if (b.status && b.status !== issue.status) issueManager.transition(issue.id, b.status)
      const created = issueManager.get(issue.id)!
      await eventBus.emit("issue:created", { issue: created }, "api")
      return json(created, 201)
    }
    if (p.match(/^\/api\/issues\/[^/]+$/) && req.method === "GET") {
      const id = decodeURIComponent(p.split("/")[3])
      const issue = issueManager.get(id)
      if (!issue) return json({ error: "任务不存在" }, 404)
      return json(issue)
    }
    if (p.match(/^\/api\/issues\/[^/]+$/) && req.method === "PUT") {
      const id = decodeURIComponent(p.split("/")[3]); const b = await body(req)
      const old = issueManager.get(id)
      if (!old) return json({ error: "任务不存在" }, 404)
      // 字段更新与状态流转可同时提交：先落字段，再走 transition（会写时间线）
      const fields: any = {}
      for (const k of ["title", "description", "priority", "assignee", "labels", "dueDate"]) {
        if (b[k] !== undefined) fields[k] = b[k]
      }
      if (Object.keys(fields).length) {
        issueManager.update(id, fields)
        await eventBus.emit("issue:updated", { issue: issueManager.get(id) }, "api")
      }
      if (b.status && b.status !== old.status) {
        issueManager.transition(id, b.status)
        await eventBus.emit("issue:transitioned", { issue: issueManager.get(id), oldStatus: old.status, newStatus: b.status }, "api")
      }
      return json(issueManager.get(id))
    }
    if (p.match(/^\/api\/issues\/[^/]+\/comments$/) && req.method === "POST") {
      const id = decodeURIComponent(p.split("/")[3]); const b = await body(req)
      const content = String(b.content || "").trim()
      if (!content) return json({ error: "评论内容不能为空" }, 400)
      const author = String(b.author || "user").trim() || "user"
      if (!issueManager.get(id)) return json({ error: "任务不存在" }, 404)
      const comment = issueManager.addComment(id, author, content)!
      await eventBus.emit("issue:comment", { issue: issueManager.get(id), comment }, "api")
      return json(comment, 201)
    }
    if (p.match(/^\/api\/issues\/[^/]+$/) && req.method === "DELETE") {
      const id = p.split("/")[3]; issueManager.delete(id)
      await eventBus.emit("issue:deleted", { id }, "api")
      return json({ ok: true })
    }

    // Agents
    if (p === "/api/agents" && req.method === "GET") {
      return json(subAgentManager.getAll())
    }

    // Wiki
    // ===== 统一知识库（页/笔记共用内核，书籍输出后续接入） =====
    if (p === "/api/knowledge/pages" && req.method === "GET") {
      const q = url.searchParams.get("q") || ""
      const tag = url.searchParams.get("tag") || undefined
      const kind = url.searchParams.get("kind") || undefined
      const space = url.searchParams.get("space")
      if (q || tag) {
        let hits = knowledgeManager.search(q, { tag, kind })
        if (space !== null) hits = hits.filter((h) => (h.space || "") === space)
        return json(hits)
      }
      let list = knowledgeManager.getAll()
      if (kind) list = list.filter((pg) => (pg.kind || "wiki") === kind)
      if (space !== null) list = list.filter((pg) => (pg.space || "") === space)
      return json(list.map(stripVersions))
    }
    if (p === "/api/knowledge/spaces" && req.method === "GET") {
      return json(knowledgeManager.listSpaces().map((s) => ({ name: s.name, label: s.name || "元 空间", count: s.count })))
    }
    if (p === "/api/knowledge/spaces" && req.method === "POST") {
      const b = await body(req)
      const name = knowledgeManager.createSpace(String(b.name || ""))
      if (!name) return json({ error: "空间名无效" }, 400)
      return json({ name, label: name }, 201)
    }
    if (p.match(/^\/api\/knowledge\/spaces\/[^/]+$/) && req.method === "PUT") {
      const b = await body(req)
      const res = knowledgeManager.renameSpace(decodeURIComponent(p.split("/")[4]), String(b.name || ""))
      if (!res) return json({ error: "重命名失败（名称无效或已存在）" }, 400)
      return json({ name: res.name, label: res.name })
    }
    if (p.match(/^\/api\/knowledge\/spaces\/[^/]+$/) && req.method === "DELETE") {
      const ok = knowledgeManager.deleteSpace(decodeURIComponent(p.split("/")[4]))
      return ok ? json({ ok: true }) : json({ error: "空间不存在" }, 404)
    }
    if (p === "/api/knowledge/groups" && req.method === "GET") {
      const space = url.searchParams.get("space")
      return json(knowledgeManager.listGroups(space === null ? undefined : space))
    }
    if (p === "/api/knowledge/groups" && req.method === "POST") {
      const b = await body(req)
      const name = knowledgeManager.createGroup(typeof b.space === "string" ? b.space : undefined, String(b.name || ""))
      if (!name) return json({ error: "分组名无效" }, 400)
      return json({ name }, 201)
    }
    if (p.match(/^\/api\/knowledge\/groups\/[^/]+$/) && req.method === "PUT") {
      const b = await body(req)
      const res = knowledgeManager.renameGroup(typeof b.space === "string" ? b.space : undefined, decodeURIComponent(p.split("/")[4]), String(b.name || ""))
      if (!res) return json({ error: "重命名失败（名称无效或已存在）" }, 400)
      return json({ name: res.name })
    }
    if (p.match(/^\/api\/knowledge\/groups\/[^/]+$/) && req.method === "DELETE") {
      const space = url.searchParams.get("space")
      const ok = knowledgeManager.deleteGroup(space === null ? undefined : space, decodeURIComponent(p.split("/")[4]))
      return ok ? json({ ok: true }) : json({ error: "分组不存在" }, 404)
    }
    if (p === "/api/knowledge/pages" && req.method === "POST") {
      const b = await body(req)
      const page = knowledgeManager.createPage(String(b.title || "").trim(), b.content || "", {
        kind: b.kind || "note",
        tags: Array.isArray(b.tags) ? b.tags : [],
        source: b.source,
        icon: typeof b.icon === "string" ? b.icon : undefined,
        cover: typeof b.cover === "string" ? b.cover : undefined,
        parent: typeof b.parent === "string" ? b.parent : undefined,
        space: typeof b.space === "string" ? b.space : undefined,
        group: typeof b.group === "string" ? b.group : undefined,
        provenance: b.provenance && typeof b.provenance === "object" ? b.provenance : undefined,
        refs: b.refs,
      })
      await autoClassifyPage(page)
      await eventBus.emit("knowledge:created", { page }, "api")
      scheduleAtlas()
      return json(stripVersions(page), 201)
    }
    if (p === "/api/knowledge/import" && req.method === "POST") {
      const b = await body(req)
      const files = Array.isArray(b.files) ? b.files : []
      const attachments = Array.isArray(b.attachments) ? b.attachments : []
      const assetMap = new Map<string, string>()
      if (attachments.length) {
        const dir = path.join(DATA.knowledge.assets, "imports")
        try { fs.mkdirSync(dir, { recursive: true }) } catch {}
        const stamp = Date.now().toString(36)
        attachments.forEach((a: any, i: number) => {
          try {
            const raw = String(a.data || "")
            const b64 = raw.includes(",") ? raw.slice(raw.indexOf(",") + 1) : raw
            if (!b64) return
            const buf = Buffer.from(b64, "base64")
            if (!buf.length || buf.length > 25 * 1024 * 1024) return
            const baseName = path.basename(String(a.name || "file")).replace(/[\\/:*?"<>|\s]+/g, "_").slice(-80) || "file"
            const stored = `${stamp}-${i}-${baseName}`
            fs.writeFileSync(path.join(dir, stored), buf)
            const rel = `assets/imports/${stored}`
            const url = `/api/knowledge/asset?p=${encodeURIComponent(rel)}`
            assetMap.set(baseName.toLowerCase(), url)
            const relPath = String(a.path || a.name || "").replace(/\\/g, "/").toLowerCase()
            if (relPath) assetMap.set(relPath, url)
          } catch {}
        })
      }
      const resolveAsset = (target: string): string | null => {
        const t = String(target || "").replace(/^\.?\//, "").replace(/\\/g, "/")
        const lower = t.toLowerCase()
        if (assetMap.has(lower)) return assetMap.get(lower)!
        return assetMap.get(path.posix.basename(lower)) || null
      }
      const usedTitles = new Set<string>()
      const titles: string[] = []
      let imported = 0
      let skipped = 0
      for (const f of files) {
        try {
          const raw = String(f.content || "")
          if (!raw.trim()) { skipped++; continue }
          const parsed = parseObsidianFrontMatter(raw)
          const converted = convertObsidianSyntax(parsed.body.replace(/\r\n/g, "\n"), resolveAsset).trim()
          if (!converted) { skipped++; continue }
          const firstLine = converted.split("\n")[0] || ""
          const h1 = firstLine.match(/^#\s+(.+)$/)
          const fileTitle = path.basename(String(f.name || f.path || "未命名"), ".md").trim() || "未命名"
          const baseTitle = (String(parsed.fm.title || "").trim() || (h1 ? h1[1].trim() : "") || fileTitle)
            .replace(/\s+/g, " ").slice(0, 120).trim() || "未命名"
          let bodyText = h1 ? converted.replace(/^#\s+[^\n]*/, `# ${baseTitle}`) : `# ${baseTitle}\n\n${converted}`
          let title = baseTitle
          let n = 1
          const idOf = (t: string) => t.toLowerCase().replace(/\s+/g, "-").replace(/[<>:"/\\|?*]/g, "-").slice(0, 100)
          while (usedTitles.has(title.toLowerCase()) || knowledgeManager.getPageByTitle(title) || knowledgeManager.getPage(idOf(title))) {
            n++
            title = `${baseTitle} (${n})`
            if (n > 999) break
          }
          if (title !== baseTitle) bodyText = bodyText.replace(/^#\s+[^\n]*/, `# ${title}`)
          usedTitles.add(title.toLowerCase())
          knowledgeManager.createPage(title, bodyText, {
            kind: "note",
            tags: parseTagList(parsed.fm.tags).slice(0, 30),
            provenance: { source: "import", sourceId: String(f.path || f.name || "") },
          })
          imported++
          titles.push(title)
        } catch {
          skipped++
        }
      }
      scheduleAtlas()
      return json({ ok: true, imported, skipped, titles })
    }
    if (p.match(/^\/api\/knowledge\/pages\/[^/]+\/versions$/) && req.method === "GET") {
      return json(knowledgeManager.getVersionHistory(decodeURIComponent(p.split("/")[4])))
    }
    if (p.match(/^\/api\/knowledge\/pages\/[^/]+\/versions\/\d+$/) && req.method === "DELETE") {
      const parts = p.split("/")
      const ok = knowledgeManager.deleteVersion(decodeURIComponent(parts[4]), Number(parts[6]))
      return ok ? json({ ok: true }) : json({ error: "版本不存在" }, 404)
    }
    if (p.match(/^\/api\/knowledge\/pages\/[^/]+\/restore$/) && req.method === "POST") {
      const b = await body(req)
      const page = knowledgeManager.restoreVersion(decodeURIComponent(p.split("/")[4]), Number(b.version))
      return page ? json(stripVersions(page)) : json({ error: "版本不存在" }, 404)
    }
    if (p.match(/^\/api\/knowledge\/pages\/[^/]+\/move$/) && req.method === "POST") {
      const b = await body(req)
      const page = knowledgeManager.movePage(decodeURIComponent(p.split("/")[4]), {
        space: typeof b.space === "string" ? b.space : undefined,
        group: typeof b.group === "string" ? b.group : undefined,
      })
      if (!page) return json({ error: "Not found" }, 404)
      await eventBus.emit("knowledge:updated", { page }, "api")
      scheduleAtlas()
      return json(stripVersions(page))
    }
    if (p.match(/^\/api\/knowledge\/pages\/[^/]+\/tags$/) && req.method === "PUT") {
      const b = await body(req)
      const page = knowledgeManager.setTags(decodeURIComponent(p.split("/")[4]), Array.isArray(b.tags) ? b.tags : [])
      if (page) await autoClassifyPage(page, true)
      return page ? json(stripVersions(page)) : json({ error: "Not found" }, 404)
    }
    if (p.match(/^\/api\/knowledge\/pages\/[^/]+$/) && req.method === "GET") {
      const page = knowledgeManager.getPage(decodeURIComponent(p.split("/")[4]))
      return page ? json(stripVersions(page)) : json({ error: "Not found" }, 404)
    }
    if (p.match(/^\/api\/knowledge\/pages\/[^/]+$/) && req.method === "PUT") {
      const b = await body(req)
      const page = knowledgeManager.updatePage(decodeURIComponent(p.split("/")[4]), b.content || "", b.message, {
        kind: b.kind,
        tags: Array.isArray(b.tags) ? b.tags : undefined,
        source: b.source,
        icon: typeof b.icon === "string" ? b.icon : undefined,
        cover: typeof b.cover === "string" ? b.cover : undefined,
        parent: typeof b.parent === "string" ? b.parent : undefined,
        group: typeof b.group === "string" ? b.group : undefined,
        refs: b.refs,
      })
      if (!page) return json({ error: "Not found" }, 404)
      await autoClassifyPage(page)
      await eventBus.emit("knowledge:updated", { page }, "api")
      scheduleAtlas()
      return json(stripVersions(page))
    }
    if (p.match(/^\/api\/knowledge\/pages\/[^/]+$/) && req.method === "DELETE") {
      const id = decodeURIComponent(p.split("/")[4])
      const ok = knowledgeManager.deletePage(id)
      if (!ok) return json({ error: "Not found" }, 404)
      removeNodeByPageId(id)
      await eventBus.emit("knowledge:deleted", { id }, "api")
      scheduleAtlas()
      return json({ ok: true })
    }
    if (p === "/api/knowledge/graph" && req.method === "GET") return json(knowledgeManager.getGraph())
    /* ===== 自动分类规则 ===== */
    if (p === "/api/knowledge/classify" && req.method === "GET") {
      return json({ rules: await classifyEngine.list() })
    }
    if (p === "/api/knowledge/classify/rules" && req.method === "POST") {
      const b = await body(req)
      const rule = await classifyEngine.add({
        name: String(b.name || ""),
        enabled: b.enabled !== false,
        match: { contains: Array.isArray(b.match?.contains) ? b.match.contains : [], kind: b.match?.kind },
        apply: { tags: Array.isArray(b.apply?.tags) ? b.apply.tags : [], kind: b.apply?.kind },
      })
      return json(rule, 201)
    }
    if (p.match(/^\/api\/knowledge\/classify\/rules\/[^/]+$/) && req.method === "PUT") {
      const b = await body(req)
      const rule = await classifyEngine.update(decodeURIComponent(p.split("/")[5]), {
        name: typeof b.name === "string" ? b.name : undefined,
        enabled: typeof b.enabled === "boolean" ? b.enabled : undefined,
        match: b.match, apply: b.apply,
      })
      return rule ? json(rule) : json({ error: "Not found" }, 404)
    }
    if (p.match(/^\/api\/knowledge\/classify\/rules\/[^/]+$/) && req.method === "DELETE") {
      const ok = await classifyEngine.remove(decodeURIComponent(p.split("/")[5]))
      return ok ? json({ ok: true }) : json({ error: "Not found" }, 404)
    }
    if (p === "/api/knowledge/classify/apply" && req.method === "POST") {
      let updated = 0
      for (const page of knowledgeManager.getAll()) {
        const result = await classifyEngine.classify(page.title, page.content, page.kind)
        if (result.changed) {
          const merged = Array.from(new Set([...(page.tags || []), ...result.tagsAdded]))
          knowledgeManager.updatePage(page.id, page.content, "自动分类(批量)", {
            kind: result.kind || undefined, tags: merged,
          })
          updated++
        }
      }
      scheduleAtlas()
      return json({ ok: true, updated })
    }

    /* ===== 图书管理 ===== */
    if (p === "/api/books" && req.method === "GET") return json({ books: bookManager.list(), stats: bookManager.stats() })
    if (p === "/api/books" && req.method === "POST") {
      const b = await body(req)
      if (!String(b.title || "").trim()) return json({ error: "缺少书名" }, 400)
      const book = bookManager.create({
        title: String(b.title).trim(),
        author: b.author || "",
        cover: b.cover || undefined,
        tags: Array.isArray(b.tags) ? b.tags : [],
        status: b.status,
        format: b.format,
        description: b.description || "",
        source: b.source,
      })
      return json(book, 201)
    }
    // 书籍文件/封面读取（限 knowledge/books 内）。必须放在 /api/books/:id 之前，
    // 否则会被 id="asset" 的通用路由拦截成 404。
    if (p === "/api/books/asset" && req.method === "GET") {
      const rel = (url.searchParams.get("p") || "").replace(/^[/\\]+/, "")
      const booksRoot = path.resolve(DATA.knowledge.books)
      const abs = path.resolve(booksRoot, rel)
      if (abs !== booksRoot && !abs.startsWith(booksRoot + path.sep)) return json({ error: "非法路径" }, 403)
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return json({ error: "文件不存在" }, 404)
      const ext = path.extname(abs).toLowerCase()
      const mimes: Record<string, string> = {
        ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
        ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".epub": "application/epub+zip", ".pdf": "application/pdf",
      }
      return new Response(fs.readFileSync(abs), { headers: { "Content-Type": mimes[ext] || "application/octet-stream", "Cache-Control": "no-store", "Content-Length": String(fs.statSync(abs).size) } })
    }
    // 从网址抓取书籍信息（标题/作者/封面/正文站点名），供自动填入
    if (p === "/api/books/fetch-url" && req.method === "POST") {
      const b = await body(req)
      const target = String(b.url || "").trim()
      if (!/^https?:\/\//i.test(target)) return json({ error: "需要 http(s) 网址" }, 400)
      try {
        const resp = await fetch(target, { headers: { "User-Agent": "Mozilla/5.0 (compatible; 元Bot/1.0)" }, signal: AbortSignal.timeout(15000) })
        const html = await resp.text()
        const pick = function (re: RegExp): string {
          const m = html.match(re)
          return m ? String(m[1] || "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim() : ""
        }
        const title = pick(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) || pick(/<title[^>]*>([^<]+)<\/title>/i)
        const author = pick(/<meta[^>]+name=["']author["'][^>]+content=["']([^"']+)["']/i) || pick(/<meta[^>]+property=["']article:author["'][^>]+content=["']([^"']+)["']/i)
        const desc = pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) || pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)
        let cover = pick(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
        if (cover && /^https?:\/\//i.test(cover)) {
          // 下载封面转 base64 交给前端落到书目录
          try {
            const imgResp = await fetch(cover, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000) })
            const buf = Buffer.from(await imgResp.arrayBuffer())
            if (buf.byteLength > 0 && buf.byteLength < 8 * 1024 * 1024) {
              cover = `data:${imgResp.headers.get("content-type") || "image/jpeg"};base64,` + buf.toString("base64")
            } else cover = ""
          } catch { cover = "" }
        } else cover = ""
        return json({ ok: true, title: title.slice(0, 120), author: author.slice(0, 60), description: desc.slice(0, 500), cover })
      } catch (e: any) { return json({ error: e.message || "抓取失败" }, 500) }
    }
    if (p.match(/^\/api\/books\/[^/]+$/) && req.method === "GET" && p !== "/api/books/search") {
      const b = bookManager.get(decodeURIComponent(p.split("/")[3]))
      return b ? json({ ...b, excerpts: bookManager.listExcerpts(b.id) }) : json({ error: "Not found" }, 404)
    }
    if (p.match(/^\/api\/books\/[^/]+$/) && req.method === "PUT") {
      const b = await body(req)
      const book = bookManager.update(decodeURIComponent(p.split("/")[3]), b)
      return book ? json(book) : json({ error: "Not found" }, 404)
    }
    if (p.match(/^\/api\/books\/[^/]+$/) && req.method === "DELETE") {
      return bookManager.remove(decodeURIComponent(p.split("/")[3])) ? json({ ok: true }) : json({ error: "Not found" }, 404)
    }
    // 电子书上传：优先接收原始二进制（大文件不做 base64 膨胀），兼容旧 base64 JSON
    if (p.match(/^\/api\/books\/[^/]+\/file$/) && req.method === "POST") {
      try {
        const id = decodeURIComponent(p.split("/")[3])
        const ct = req.headers.get("content-type") || ""
        let name = "", data: Buffer
        if (ct.includes("application/json")) {
          const b = await body(req)
          if (!String(b.data || "")) return json({ error: "缺少文件内容" }, 400)
          name = String(b.name || "book.txt")
          data = Buffer.from(String(b.data), "base64")
        } else {
          name = decodeURIComponent(url.searchParams.get("name") || "book.bin")
          data = Buffer.from(await req.arrayBuffer())
          if (!data.byteLength) return json({ error: "缺少文件内容" }, 400)
        }
        const book = bookManager.saveFile(id, name, data)
        return book ? json(book) : json({ error: "Not found" }, 404)
      } catch (e: any) { return json({ error: e.message || "保存失败" }, 500) }
    }
    // 封面上传
    if (p.match(/^\/api\/books\/[^/]+\/cover$/) && req.method === "POST") {
      try {
        const id = decodeURIComponent(p.split("/")[3])
        const ct = req.headers.get("content-type") || ""
        let name = "", data: Buffer
        if (ct.includes("application/json")) {
          const b = await body(req)
          if (!String(b.data || "")) return json({ error: "缺少图片内容" }, 400)
          name = String(b.name || "cover.png")
          data = Buffer.from(String(b.data), "base64")
        } else {
          name = decodeURIComponent(url.searchParams.get("name") || "cover.bin")
          data = Buffer.from(await req.arrayBuffer())
          if (!data.byteLength) return json({ error: "缺少图片内容" }, 400)
        }
        const book = bookManager.saveCover(id, name, data)
        return book ? json(book) : json({ error: "Not found" }, 404)
      } catch (e: any) { return json({ error: e.message || "保存失败" }, 500) }
    }
    // 截图区域 OCR（Windows 内置识别，离线）
    if (p === "/api/ocr" && req.method === "POST") {
      try {
        const b = await body(req)
        const m = String(b.image || "").match(/^data:image\/(?:png|jpe?g|webp);base64,(.+)$/)
        if (!m) return json({ error: "缺少图片数据" }, 400)
        const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
        const tmpDir = os.tmpdir()
        const imgPath = path.join(tmpDir, `yuan-ocr-${stamp}.png`)
        const outPath = path.join(tmpDir, `yuan-ocr-${stamp}.txt`)
        fs.writeFileSync(imgPath, Buffer.from(m[1], "base64"))
        const script = path.join(PROJECT_ROOT, "packages", "tui", "scripts", "ocr.ps1")
        let text = ""
        let lastErr = ""
        let lastOut = ""
        for (let attempt = 0; attempt < 3; attempt++) {
          const t0 = Date.now()
          const proc = Bun.spawnSync({
            cmd: ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-ImagePath", imgPath, "-OutPath", outPath],
            stdout: "pipe", stderr: "pipe", timeout: 30000,
          })
          text = ""
          try { text = fs.readFileSync(outPath, "utf8") } catch { }
          lastErr = new TextDecoder().decode(proc.stderr || new Uint8Array()).trim()
          lastOut = new TextDecoder().decode(proc.stdout || new Uint8Array()).trim()
          if (proc.exitCode === 0 || text) break
          // 极短时间内无任何输出 → Windows 上偶发的进程启动失败，重试
          if (lastErr || lastOut || Date.now() - t0 > 3000) break
          await new Promise((r) => setTimeout(r, 150))
        }
        try { fs.unlinkSync(imgPath) } catch { }
        try { fs.unlinkSync(outPath) } catch { }
        if (!text) {
          return json({ error: "OCR 失败: " + (lastErr.slice(0, 200) || lastOut.slice(0, 200) || "未知错误（已重试）") }, 500)
        }
        return json({ text })
      } catch (e: any) { return json({ error: e.message || "OCR 失败" }, 500) }
    }
    // 阅读进度
    if (p.match(/^\/api\/books\/[^/]+\/progress$/) && req.method === "PUT") {
      const b = await body(req)
      const book = bookManager.setProgress(decodeURIComponent(p.split("/")[3]), Number(b.percent) || 0, b.location)
      return book ? json(book) : json({ error: "Not found" }, 404)
    }
    // 摘录
    if (p.match(/^\/api\/books\/[^/]+\/excerpts$/) && req.method === "GET") {
      return json(bookManager.listExcerpts(decodeURIComponent(p.split("/")[3])))
    }
    if (p.match(/^\/api\/books\/[^/]+\/excerpts$/) && req.method === "POST") {
      const b = await body(req)
      const e = bookManager.addExcerpt(decodeURIComponent(p.split("/")[3]), { text: b.text, note: b.note, chapter: b.chapter })
      return e ? json(e, 201) : json({ error: "添加失败" }, 400)
    }
    if (p.match(/^\/api\/books\/[^/]+\/excerpts\/[^/]+$/) && req.method === "DELETE") {
      bookManager.removeExcerpt(decodeURIComponent(p.split("/")[3]), decodeURIComponent(p.split("/")[5]))
      return json({ ok: true })
    }
    // 摘录/读后感一键沉淀进知识库（provenance: book）
    if (p.match(/^\/api\/books\/[^/]+\/absorb$/) && req.method === "POST") {
      const b = await body(req)
      const book = bookManager.get(decodeURIComponent(p.split("/")[3]))
      if (!book) return json({ error: "Not found" }, 404)
      const items: string[] = Array.isArray(b.texts) ? b.texts.map((x: any) => String(x)) : []
      const extra = String(b.note || "").trim()
      if (!items.length && !extra) return json({ error: "没有要沉淀的内容" }, 400)
      const lines: string[] = [`# ${book.title} — 读书沉淀`, "", `> 来源：[[${book.title}]]（作者：${book.author || "未知"}）`, ""]
      if (extra) { lines.push("## 我的思考", "", extra, "") }
      if (items.length) {
        lines.push("## 摘录", "")
        items.forEach((t) => lines.push(`> ${t}`, ""))
      }
      const page = knowledgeManager.createPage(`${book.title} — 读书沉淀`, lines.join("\n"), {
        kind: "book-summary",
        source: "book",
        tags: ["读书", ...(book.tags || [])].slice(0, 8),
        icon: "📚",
        provenance: { source: "book", sourceId: book.id, detail: `读书沉淀（${items.length} 条摘录）` },
        refs: { bookId: book.id },
      })
      return json(page, 201)
    }
    // AI 摘要整本书 → 知识库（读书模式直答）
    if (p.match(/^\/api\/books\/[^/]+\/summary$/) && req.method === "POST") {
      const book = bookManager.get(decodeURIComponent(p.split("/")[3]))
      if (!book) return json({ error: "Not found" }, 404)
      const fp = bookManager.filePath(book)
      let text = ""
      if (fp && (book.format === "txt" || book.format === "md")) {
        text = fs.readFileSync(fp, "utf-8").slice(0, 20000)
      } else if (book.source.type === "url" && book.source.url) {
        text = `（在线阅读源：${book.source.url}）`
      }
      if (!text.trim()) return json({ error: "暂不支持对该格式生成摘要（epub/pdf 请在阅读器内划词沉淀）" }, 400)
      try {
        const r = await llmChat(appConfig.llm.model, [
          { role: "user", content: `你是阅读助手。为《${book.title}》（作者：${book.author || "未知"}）的以下内容写一份结构化中文摘要：核心观点（3-5条）、关键结论、值得记住的金句。用 markdown，800字以内。\n\n${text}` },
        ])
        const summary = String(r.content || "").trim()
        const page = knowledgeManager.createPage(`${book.title} — 全书摘要`, `# ${book.title} — 全书摘要\n\n> 来源：[[${book.title}]] · AI 生成\n\n${summary}`, {
          kind: "book-summary", source: "book", tags: ["读书", "摘要"], icon: "📚",
          provenance: { source: "book", sourceId: book.id, detail: "AI 全书摘要" }, refs: { bookId: book.id },
        })
        return json(page, 201)
      } catch (e: any) { return json({ error: e.message || "摘要生成失败" }, 500) }
    }
    // 让元精读整本书（后台任务，前端轮询进度）
    if (p.match(/^\/api\/books\/[^/]+\/learn$/) && req.method === "POST") {
      const bookId = decodeURIComponent(p.split("/")[3])
      const book = bookManager.get(bookId)
      if (!book) return json({ error: "Not found" }, 404)
      const b = await body(req)
      const running = bookLearnJobs.get(bookId)
      if (running && running.status === "running") return json({ job: running }, 200)
      const job: BookLearnJob = { status: "running", progress: 1, message: "准备中…", startedAt: Date.now() }
      bookLearnJobs.set(bookId, job)
      void runBookLearn(bookId, typeof b.text === "string" ? b.text : undefined)
      return json({ job }, 202)
    }
    if (p.match(/^\/api\/books\/[^/]+\/learn$/) && req.method === "GET") {
      const bookId = decodeURIComponent(p.split("/")[3])
      return json({ job: bookLearnJobs.get(bookId) || null })
    }
    // 学习记录（带时间戳）：?days=7
    if (p === "/api/learning-log" && req.method === "GET") {
      const days = Math.max(1, Math.min(30, Number(url.searchParams.get("days") || 7) || 7))
      const cutoff = Date.now() - days * 86400000
      const entries = readLearningLog(200).filter((e) => new Date(e.ts).getTime() >= cutoff)
      return json({ days, entries })
    }
    // 书架全文检索（本地，不调用模型）：?q=话题&k=4&book=书名或id
    if (p === "/api/books/search" && req.method === "GET") {
      const q = String(url.searchParams.get("q") || "").trim()
      if (!q) return json({ error: "缺少 q" }, 400)
      const k = Math.max(1, Math.min(8, Number(url.searchParams.get("k") || 4) || 4))
      const ref = String(url.searchParams.get("book") || "").trim()
      const scope = ref ? [findBook(ref)].filter(Boolean) as any[] : bookManager.list()
      const hits: any[] = []
      const pending: string[] = []
      const unavailable: string[] = []
      for (const book of scope) {
        let text = readBookTextCache(book)
        if (!text) {
          const plain = readPlainBookText(book)
          if (plain && plain.trim()) { writeBookTextCache(book, plain); text = plain }
        }
        if (!text) {
          if (bookTextFailed(book)) { unavailable.push(book.id); continue }
          kickBookText(book); pending.push(book.id); continue
        }
        for (const hit of searchPassages(text, q, k)) {
          hits.push({ bookId: book.id, title: book.title, index: hit.index, score: Number(hit.score.toFixed(3)), text: hit.text })
        }
      }
      hits.sort((a, b) => b.score - a.score)
      return json({ query: q, hits: hits.slice(0, k), pending, unavailable })
    }
    // 建立/刷新某本书的全文缓存（本地抽取，不消耗模型 token）
    if (p.match(/^\/api\/books\/[^/]+\/index$/) && req.method === "POST") {
      const id = decodeURIComponent(p.split("/")[3])
      const book = bookManager.get(id)
      if (!book) return json({ error: "Not found" }, 404)
      const cached = readBookTextCache(book)
      if (cached) return json({ ok: true, cached: true, chars: cached.length, passages: splitPassages(cached).length })
      const plain = readPlainBookText(book)
      if (plain && plain.trim()) return json({ ok: true, cached: true, chars: plain.length, passages: splitPassages(plain).length })
      kickBookText(book)
      return json({ ok: true, cached: false, message: "后台抽取中" }, 202)
    }
    // lint 健康检查（对齐 Jenny llm-wiki 的 lint 基础项）
    if (p === "/api/knowledge/lint" && req.method === "GET") return json(knowledgeManager.lint())
    // audit：人类纠错反馈（对齐 Jenny llm-wiki 的 audit/）
    if (p === "/api/knowledge/audit" && req.method === "GET") {
      const mode = (url.searchParams.get("mode") || "open") as "open" | "resolved" | "all"
      return json(knowledgeManager.listAudits(mode))
    }
    if (p === "/api/knowledge/audit" && req.method === "POST") {
      const b = await body(req)
      if (!b.target || !String(b.comment || "").trim()) return json({ error: "缺少 target 或 comment" }, 400)
      const r = knowledgeManager.createAudit(String(b.target), String(b.comment), { severity: b.severity, author: b.author, anchor: b.anchor })
      return json(r, 201)
    }
    if (p.match(/^\/api\/knowledge\/audit\/[^/]+\/resolve$/) && req.method === "POST") {
      const b = await body(req)
      const ok = knowledgeManager.resolveAudit(decodeURIComponent(p.split("/")[4]), String(b.resolution || ""))
      return ok ? json({ ok: true }) : json({ error: "未找到该反馈" }, 404)
    }
    if (p.match(/^\/api\/knowledge\/audit\/[^/]+$/) && req.method === "DELETE") {
      const ok = knowledgeManager.deleteAudit(decodeURIComponent(p.split("/")[4]))
      return ok ? json({ ok: true }) : json({ error: "未找到该反馈" }, 404)
    }
    // 笔记图片资源：存 knowledge/assets/<页面id>/，仅允许读 knowledge 目录内文件
    if (p === "/api/knowledge/upload" && req.method === "POST") {
      const b = await body(req)
      const name = String(b.name || "image.png").replace(/[\\/:*?"<>|]/g, "_").slice(0, 120)
      const b64 = String(b.data || "")
      if (!b64) return json({ error: "缺少文件内容" }, 400)
      const kbRoot = DATA.knowledge.root
      const sub = (String(b.pageId || "common").replace(/[\\/:*?"<>|]/g, "-") || "common").slice(0, 60)
      const dir = path.join(kbRoot, "assets", sub)
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
      const file = `${Date.now().toString(36)}-${name}`
      fs.writeFileSync(path.join(dir, file), Buffer.from(b64, "base64"))
      const rel = `assets/${sub}/${file}`
      return json({ ok: true, url: `/api/knowledge/asset?p=${encodeURIComponent(rel)}`, path: rel })
    }
    if (p === "/api/knowledge/asset" && req.method === "GET") {
      const rel = (url.searchParams.get("p") || "").replace(/^[/\\]+/, "")
      const kbRoot = path.resolve(DATA.knowledge.root)
      const abs = path.resolve(kbRoot, rel)
      if (abs !== kbRoot && !abs.startsWith(kbRoot + path.sep)) return json({ error: "非法路径" }, 403)
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return json({ error: "文件不存在" }, 404)
      const ext = path.extname(abs).toLowerCase()
      const mimes: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".bmp": "image/bmp" }
      return new Response(fs.readFileSync(abs), { headers: { "Content-Type": mimes[ext] || "application/octet-stream", "Cache-Control": "no-store", "Content-Length": String(fs.statSync(abs).size) } })
    }
    if (p === "/api/knowledge/search" && req.method === "GET") {
      const q = url.searchParams.get("q") || ""
      const tag = url.searchParams.get("tag") || undefined
      const kind = url.searchParams.get("kind") || undefined
      return json(knowledgeManager.search(q, { tag, kind }))
    }

    // ===== 兼容旧路由：/api/wiki 仍可用（内核已升级） =====
    if (p === "/api/wiki" && req.method === "GET") return json(knowledgeManager.getAll().map(stripVersions))
    if (p === "/api/wiki" && req.method === "POST") {
      const b = await body(req); const page = wikiManager.createPage(b.title, b.content)
      await eventBus.emit("wiki:created", { page }, "api")
      return json(page, 201)
    }
    // stats/clear 必须放在 /api/wiki/:id 动态路由之前，否则被 :id 正则遮蔽
    if (p === "/api/wiki/stats" && req.method === "GET") {
      const pages = wikiManager.getAll()
      return json({ total: pages.length, maxPages: appConfig.wiki.maxPages })
    }
    if (p.match(/^\/api\/wiki\/[^/]+$/) && req.method === "GET") return json(wikiManager.getPage(decodeURIComponent(p.split("/")[3])))
    if (p.match(/^\/api\/wiki\/[^/]+$/) && req.method === "PUT") {
      const b = await body(req); wikiManager.updatePage(decodeURIComponent(p.split("/")[3]), b.content)
      await eventBus.emit("wiki:updated", { page: wikiManager.getPage(decodeURIComponent(p.split("/")[3])) }, "api")
      return json(wikiManager.getPage(decodeURIComponent(p.split("/")[3])))
    }
    if (p.match(/^\/api\/wiki\/[^/]+$/) && req.method === "DELETE") {
      const id = decodeURIComponent(p.split("/")[3]); wikiManager.deletePage(id)
      await eventBus.emit("wiki:deleted", { id }, "api")
      return json({ ok: true })
    }

    // Reviews
    if (p === "/api/reviews" && req.method === "GET") return json(reviewManager.getAllReviews())
    if (p === "/api/reviews/pending" && req.method === "GET") return json(reviewManager.getPendingReviews())
    if (p === "/api/reviews" && req.method === "POST") {
      const b = await body(req); const review = reviewManager.requestReview(b.issueId)
      return json(review, 201)
    }
    if (p.match(/^\/api\/reviews\/[^/]+\/approve$/) && req.method === "POST") {
      const id = p.split("/")[3]; const b = await body(req)
      reviewManager.approve(id, b.reviewer || "user", b.comment)
      await eventBus.emit("review:approved", { review: reviewManager.get(id) }, "api")
      return json({ ok: true })
    }
    if (p.match(/^\/api\/reviews\/[^/]+\/reject$/) && req.method === "POST") {
      const id = p.split("/")[3]; const b = await body(req)
      reviewManager.reject(id, b.reviewer || "user", b.reason || "")
      await eventBus.emit("review:rejected", { review: reviewManager.get(id), reason: b.reason }, "api")
      return json({ ok: true })
    }

    // Inbox
    if (p === "/api/inbox" && req.method === "GET") return json(inboxManager.getItems())
    if (p === "/api/inbox/unread" && req.method === "GET") return json({ count: inboxManager.getUnreadCount() })
    if (p === "/api/inbox/readall" && req.method === "POST") { inboxManager.markAllRead(); return json({ ok: true }) }
    // 单条标记已读（GAP #21）
    if (p.match(/^\/api\/inbox\/[^/]+\/read$/) && req.method === "POST") {
      const ok = inboxManager.markRead(decodeURIComponent(p.split("/")[3]))
      return json({ ok, id: p.split("/")[3] })
    }

    // SubAgents
    if (p === "/api/subagents" && req.method === "GET") {
      // 带上本进程启动时间：前端可区分"子代理真的丢了"还是"服务重启导致任务被中断"
      return new Response(JSON.stringify(subAgentManager.getAll()), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Server-Started-At": String(SERVER_STARTED_AT),
        },
      })
    }
    if (p === "/api/subagents" && req.method === "POST") {
      const b = await body(req)
      try {
        const a = await subAgentManager.spawnQueued({
          name: b.name || "task",
          task: b.task,
          agentType: b.agentType,
          model: b.model,
          temperature: b.temperature,
          quick: b.quick,
        })
        await eventBus.emit("subagent:spawned", { agent: a }, "api")
        return json(a, 201)
      } catch (e: any) {
        return json({ error: e.message || "spawn failed" }, 429)
      }
    }

    // Cancel a subagent
    if (p.match(/^\/api\/subagents\/[^/]+\/cancel$/) && req.method === "POST") {
      const id = decodeURIComponent(p.split("/")[3])
      const ok = subAgentManager.cancel(id)
      return json({ ok, id })
    }

    // SSE - SubAgent 实时输出
    if (p === "/api/subagents/stream" && req.method === "GET") {
      let closed = false
      
      const stream = new ReadableStream({
        start(controller) {
          const enc = new TextEncoder()
          
          function send(data: any) {
            if (closed) return
            try {
              controller.enqueue(enc.encode(`data: ${JSON.stringify(data)}\n\n`))
            } catch {}
          }
          
          // 初始状态
          send({ type: "init", agents: subAgentManager.getAll() })
          
          // 心跳
          const heartbeat = setInterval(() => send({ type: "heartbeat" }), 15000)
          
          // 监听子代理事件，转发给客户端
          const onStatus = (agent: any) => send({ type: "status", agent })
          const onOutput = (agent: any, content: string) => send({ type: "output", agentId: agent.id, content })
          const onCompleted = (agent: any) => send({ type: "completed", agent })
          const onFailed = (agent: any) => send({ type: "failed", agent })
          
          subAgentManager.on("status-changed", onStatus)
          subAgentManager.on("output", onOutput)
          subAgentManager.on("completed", onCompleted)
          subAgentManager.on("failed", onFailed)

          // 元派活给外部 AI 时，顺带把协作窗弹出来
          const onAcp = (payload: any) => send(payload)
          acpUiListeners.add(onAcp)
          
          req.signal.addEventListener("abort", () => {
            closed = true
            clearInterval(heartbeat)
            subAgentManager.off("status-changed", onStatus)
            subAgentManager.off("output", onOutput)
            subAgentManager.off("completed", onCompleted)
            subAgentManager.off("failed", onFailed)
            acpUiListeners.delete(onAcp)
            try { controller.close() } catch {}
          })
        }
      })
      
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          "Connection": "keep-alive",
          "Access-Control-Allow-Origin": "*"
        }
      })
    }

    if (p.match(/^\/api\/subagents\/[^/]+$/) && req.method === "GET") return json(subAgentManager.getStatus(p.split("/")[3]))
    if (p.match(/^\/api\/subagents\/[^/]+\/cancel$/) && req.method === "POST") { subAgentManager.cancel(p.split("/")[3]); return json({ ok: true }) }
    if (p.match(/^\/api\/subagents\/[^/]+\/send$/) && req.method === "POST") {
      const b = await body(req)
      const result = await subAgentManager.send(p.split("/")[3], b.message || "")
      return json(result)
    }

    // Plugins
    if (p === "/api/plugins" && req.method === "GET") return json(pluginManager.list())
    if (p === "/api/plugins/commands" && req.method === "GET") return json(pluginManager.listCommands())

    // MCP
    // MCP 商店：目录 + 一键安装（用当前 Bun 跑 npm 包，用 uvx 跑 Python 包）
    if (p === "/api/mcp/catalog" && req.method === "GET") {
      const byName = new Map(mcpManager.listServers().map((s) => [s.name, s]))
      return json(
        MCP_CATALOG.map((c) => {
          const srv = byName.get(catalogServerName(c.id))
          return {
            ...c,
            serverName: catalogServerName(c.id),
            installed: !!srv,
            status: srv?.status,
            tools: srv?.tools ?? 0,
          }
        }),
      )
    }
    if (p === "/api/mcp/catalog/install" && req.method === "POST") {
      const b = await body(req)
      const entry = MCP_CATALOG.find((c) => c.id === String(b.id || ""))
      if (!entry) return json({ error: "未知条目" }, 400)
      const userPath = typeof b.path === "string" ? b.path.trim() : ""
      if (entry.needPath && !userPath) return json({ error: "这个条目需要先选一个路径" }, 400)

      const extra: string[] = []
      if (userPath) extra.push(userPath)

      const env: Record<string, string> = {}
      if (b.env && typeof b.env === "object") {
        for (const [k, v] of Object.entries(b.env)) {
          if (typeof v === "string" && v.trim()) env[k] = v
        }
      }

      let command: string
      let args: string[]
      if (entry.runtime === "bun") {
        // 用正在跑的这个 Bun 可执行文件，不依赖 PATH 里有没有 node/npx
        command = process.execPath
        args = ["x", entry.pkg, ...(entry.args || []), ...extra]
      } else {
        command = Bun.which("uvx") || "uvx"
        args = [entry.pkg, ...(entry.args || []), ...extra]
      }

      const name = catalogServerName(entry.id)
      let cfg: any = null
      let error = ""
      try {
        // 首次装包要下载，给足时间；但别让请求无限挂着
        cfg = await Promise.race([
          mcpManager.addServer({
            name,
            command,
            args,
            env: Object.keys(env).length ? env : undefined,
            enabled: true,
          }),
          new Promise((_, rej) => setTimeout(() => rej(new Error("连接超时（60s），可能还在下载依赖，稍后点「连接」重试")), 60000)),
        ])
      } catch (e: any) {
        error = String(e?.message || e)
        try { mcpManager.disconnect(name) } catch {}
      }
      const st = mcpManager.listServers().find((s) => s.name === name)
      return json({
        ok: !error && st?.status === "connected",
        error: error || st?.error,
        server: cfg,
        status: st?.status,
        tools: st?.tools ?? 0,
      })
    }
    // MCP 在线搜索：从官方注册表拉，只保留能本地 stdio 跑的
    if (p === "/api/mcp/registry/search" && req.method === "GET") {
      const q = (new URL(req.url).searchParams.get("q") || "").trim()
      if (!q) return json([])
      try {
        const r = await fetch(
          `https://registry.modelcontextprotocol.io/v0/servers?search=${encodeURIComponent(q)}&limit=50`,
          { signal: AbortSignal.timeout(15000) },
        )
        if (!r.ok) return json({ error: `注册表返回 ${r.status}` }, 502)
        const data: any = await r.json()
        const out: any[] = []
        const seen = new Set<string>()
        for (const item of data.servers || []) {
          const spec = mapRegistryServer(item)
          if (!spec || seen.has(spec.name)) continue
          seen.add(spec.name)
          registryCache.set(spec.name, { ...spec, at: Date.now() })
          out.push({
            name: spec.name,
            title: spec.title,
            desc: spec.desc,
            version: spec.version,
            runtime: spec.runtime,
            env: spec.env,
            requiredEnv: spec.requiredEnv,
            homepage: spec.homepage,
            installed: mcpManager.listServers().some((x) => x.name === regServerName(spec.name)),
          })
        }
        return json(out.slice(0, 40))
      } catch (e: any) {
        return json({ error: String(e?.message || e) }, 502)
      }
    }
    if (p === "/api/mcp/registry/install" && req.method === "POST") {
      const b = await body(req)
      const key = String(b.name || "")
      const spec = registryCache.get(key)
      if (!spec) return json({ error: "请先搜索再安装" }, 400)
      // 带环境变量的条目一键装上去只会卡在连接（注册表常常不标 required），
      // 统一要求手动添加，让用户把 KEY 填齐
      if (spec.env && spec.env.length) {
        return json({ error: `这条需要环境变量（${spec.env.join(" / ")}），请用「+ 添加」手动装`, needEnv: spec.env }, 400)
      }

      const name = regServerName(key)
      const command = spec.runtime === "bun" ? process.execPath : Bun.which("uvx") || "uvx"
      const args = spec.runtime === "bun" ? ["x", spec.pkg, ...spec.args] : [spec.pkg, ...spec.args]
      let cfg: any = null
      let error = ""
      try {
        cfg = await Promise.race([
          mcpManager.addServer({ name, command, args, enabled: true }),
          new Promise((_, rej) => setTimeout(() => rej(new Error("连接超时（60s），可能还在下载依赖，稍后点「连接」重试")), 60000)),
        ])
      } catch (e: any) {
        error = String(e?.message || e)
        try { mcpManager.disconnect(name) } catch {}
      }
      const st = mcpManager.listServers().find((s) => s.name === name)
      return json({ ok: !error && st?.status === "connected", error: error || st?.error, server: cfg, status: st?.status, tools: st?.tools ?? 0 })
    }
    if (p === "/api/mcp/servers" && req.method === "GET") return json(mcpManager.listServers())
    if (p === "/api/mcp/tools" && req.method === "GET") return json(mcpManager.getAllTools())

    // Browser（项目内置 Chromium，playwright-core）
    if (p === "/api/browser/status" && req.method === "GET") return json(await browserStatus())
    if (p === "/api/browser/start" && req.method === "POST") return json(await browserSnapshot())
    if (p === "/api/browser/snapshot" && req.method === "POST") return json(await browserSnapshot())
    if (p === "/api/browser/open" && req.method === "POST") {
      const b = await body(req)
      return json(await browserOpen(String(b.url || "")))
    }
    if (p === "/api/browser/close" && req.method === "POST") return json(await browserClose())

    // Skills
    if (p === "/api/skills" && req.method === "GET") return json(skillManager.listSkills())
    if (p === "/api/skills" && req.method === "POST") {
      const b = await body(req)
      const r = skillManager.create({ name: b.name, description: b.description, content: b.content, version: b.version, author: b.author })
      return json(r, r.ok ? 201 : 400)
    }
    if (p === "/api/skills/install" && req.method === "POST") {
      const b = await body(req)
      try {
        let text = String(b.content || "")
        const url = String(b.url || "").trim()
        if (!text && url) {
          if (!/^https?:\/\//i.test(url)) return json({ ok: false, error: "只支持 http(s) URL" }, 400)
          // 技能库地址（目录或 index.json）：按 opencode 的 index.json 格式批量安装
          if (!/\.md($|\?)/i.test(url)) {
            const r = await skillManager.installFromIndex(url)
            return json(r, r.ok ? 200 : 400)
          }
          const res = await fetch(url)
          if (!res.ok) return json({ ok: false, error: `下载失败: HTTP ${res.status}` }, 400)
          text = await res.text()
          if (text.length > 1_000_000) return json({ ok: false, error: "文件过大（超过 1MB）" }, 400)
        }
        if (!text.trim()) return json({ ok: false, error: "缺少内容或 URL" }, 400)
        const fallback = url
          ? decodeURIComponent(url.split("/").filter(Boolean).pop() || "").replace(/\.md$/i, "")
          : String(b.name || "")
        const r = skillManager.installFromMarkdown(text, fallback)
        return json(r, r.ok ? 201 : 400)
      } catch (e: any) {
        return json({ ok: false, error: e?.message || String(e) }, 500)
      }
    }
    if (p === "/api/skills/sources" && req.method === "GET") {
      return json({ sources: skillManager.sources() })
    }
    if (p === "/api/skills/enabled" && req.method === "POST") {
      const b = await body(req)
      const names = Array.isArray(b.names) ? b.names.map(String) : []
      return json({ ok: true, enabled: skillManager.setEnabled(names) })
    }
    if (p.match(/^\/api\/skills\/[^/]+$/) && req.method === "GET") {
      const detail = skillManager.detail(decodeURIComponent(p.split("/")[3]))
      return detail ? json(detail) : json({ error: "未找到技能" }, 404)
    }
    if (p.match(/^\/api\/skills\/[^/]+$/) && req.method === "DELETE") {
      const ok = skillManager.remove(decodeURIComponent(p.split("/")[3]))
      return ok ? json({ ok: true }) : json({ error: "未找到技能" }, 404)
    }

    // Models - 从API地址获取可用模型列表
if (p === "/api/models" && req.method === "GET") {
        try {
          // 复用带缓存的模型目录获取；force=1 时忽略缓存（切换地址后使用）
          const force = url.searchParams.get("force") === "1"
          const ids = await refreshModelCandidates(force)
          // 拉到了就照常给列表；拉不到就把原因带回给前端。绝不静默回退成一个模型，
          // 否则主人会以为「这个站就一个模型」——2026-11-16 那个坑就是这么来的。
          const state = buildModelListState({ fetched: ids, current: appConfig.llm.model, failure: ids.length ? undefined : candidatesFailure })
          const models = state.ok
            ? state.models.map((id: string) => ({ id, name: id, available: id === appConfig.llm.model }))
            : []
          models.sort((a: any, b: any) => (b.available ? 1 : 0) - (a.available ? 1 : 0))
          return json({ models, current: appConfig.llm.model, ok: state.ok, error: state.error, note: state.note })
        } catch (e: any) {
         const err = describeModelFetch(String(e?.message || e || ""), e?.yuanStatus)
          return json({ models: [], current: appConfig.llm.model, ok: false, error: err, note: `${err.title}：${err.hint}` })
        }
      }
    if (p === "/api/models/refresh" && req.method === "POST") {
      const b = await body(req)
      const baseURL = String(b.baseURL || "").trim()
      const apiKey = typeof b.apiKey === "string" ? b.apiKey : undefined
      const ids = await refreshModelCandidates(true, { baseURL: baseURL || undefined, apiKey })
      const current = String(b.model || appConfig.llm.model)
      // 地址是这次请求里新填的，失败原因要按这次的实际情况判
      const failure = ids.length ? undefined : (candidatesFailure || { raw: "empty model list" })
      const state = buildModelListState({ fetched: ids, current, failure })
      return json({
        models: state.ok ? state.models.map((id: string) => ({ id, name: id })) : [],
        current,
        ok: state.ok,
        error: state.error,
        note: state.note,
      })
    }

    // 打开本地文件/目录
    if (p === "/api/open" && req.method === "POST") {
      const b = await body(req)
      const raw = String(b.path || "").trim().replace(/^[“"'`]+|[”"'`]+$/g, "")
      if (!raw) return json({ error: "路径为空" }, 400)
      let full = ""
      if (path.isAbsolute(raw)) {
        full = path.normalize(raw)
      } else {
        // 相对路径优先按当前会话工作目录解析（对话文件通常落在 workDir），
        // 其次项目目录、应用根目录，最后 projects 根目录。
        const sessId = String(b.sessionId || "").replace(/[\\/:*?"<>|]/g, "")
        const pj = String(b.projectId || "").replace(/[\\/:*?"<>|]/g, "")
        const sess = sessId ? getSession(sessId) : null
        const cands: string[] = []
        if (sess || pj) cands.push(path.resolve(resolveWorkRoot(pj, sessId, sess?.workDir), raw))
        if (pj) cands.push(path.resolve(PROJECTS_DIR, pj, raw))
        cands.push(path.resolve(PROJECT_ROOT, raw), path.resolve(PROJECTS_DIR, raw))
        full = cands.find((x) => fs.existsSync(x)) || ""
      }
      if (!full || !fs.existsSync(full)) return json({ error: `未找到: ${raw}` }, 404)
      try {
        const st = fs.statSync(full)
        const explorerPath = "explorer.exe"
        // reveal=true 用资源管理器定位选中（右键菜单「在资源管理器中显示」），路径加引号防空格截断
        if (b.reveal) {
          Bun.spawn({ cmd: [explorerPath, '/select,' + JSON.stringify(full)], detached: true, stdio: ["ignore", "ignore", "ignore"] }).unref()
          return json({ ok: true, path: full })
        }
        if (st.isDirectory()) {
          Bun.spawn({ cmd: [explorerPath, full], detached: true, stdio: ["ignore", "ignore", "ignore"] }).unref()
        } else {
          Bun.spawn({ cmd: ["cmd.exe", "/c", "start", "", full], detached: true, stdio: ["ignore", "ignore", "ignore"] }).unref()
        }
        return json({ ok: true, path: full })
      } catch (e: any) {
        return json({ error: e.message }, 500)
      }
    }

    // ===== 长期记忆 API =====
    // 元核心：真实图状态（节点/突触/强度），只读，供首页画布使用
    if (p === "/api/yuan/state" && req.method === "GET") {
      try {
        const fp = DATA.yuan.state
        const base = fs.existsSync(fp) ? JSON.parse(fs.readFileSync(fp, "utf-8")) : { version: 1, nodes: {}, edges: [], traits: {}, stats: {} }
        return json({ ...base, mood: yuanGetMood(), thought: latestThought(), initiative: getInitiative(), running: [...sessionRuns.values()].some((r) => r.status === "running") })
      } catch (e: any) {
        return json({ version: 1, nodes: {}, edges: [], mood: yuanGetMood(), thought: latestThought(), initiative: getInitiative(), error: String(e?.message || e) })
      }
    }
    if (p === "/api/yuan/mood" && req.method === "GET") {
      try { return json({ ok: true, mood: yuanGetMood() }) }
      catch (e: any) { return json({ ok: false, mood: null, error: String(e?.message || e) }) }
    }
    if (p === "/api/yuan/think-log" && req.method === "GET") {
      try { return json({ ok: true, items: yuanRecentThinking(12) }) }
      catch (e: any) { return json({ ok: false, items: [], error: String(e?.message || e) }) }
    }
    if (p === "/api/yuan/graph" && req.method === "GET") {
      try { return json(yuanGetGraph()) }
      catch (e: any) { return json({ error: String(e?.message || e), nodes: [], edges: [], layers: [] }) }
    }
    if (p === "/api/yuan/initiative" && req.method === "POST") {
      const b = await body(req)
      if (b && b.dismiss) return json({ ok: true, initiative: getInitiative() })
      return json({ ok: true, initiative: setInitiative(b || {}) })
    }
    if (p === "/api/yuan/think" && req.method === "POST") {
      const thought = await yuanThinkTick(true)
      return json({ ok: !!thought, thought })
    }
    if (p === "/api/yuan/dismiss" && req.method === "POST") {
      return json({ ok: true, thought: dismissThought() })
    }
    // 自省：元自己对着 rules 复盘上一条回复，挑自己的问题（结论会进下一轮上下文）
    if (p === "/api/yuan/self-review" && req.method === "POST") {
      const findings = await yuanSelfReview(true)
      return json({ ok: !!findings, findings })
    }
    if (p === "/api/yuan/self-review-log" && req.method === "GET") {
      try {
        const lines = fs.existsSync(SELF_REVIEW_FILE)
          ? fs.readFileSync(SELF_REVIEW_FILE, "utf8").trim().split("\n").filter(Boolean)
          : []
        const items = lines.slice(-20).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
        return json({ ok: true, items })
      } catch (e: any) {
        return json({ ok: false, items: [], error: String(e?.message || e) })
      }
    }
    // ===== 外部 AI（ACP）：列 agent / 开会话 / 发消息 / 订阅事件流 =====
    // 内置目录（14 种，复刻 Oleafly catalog）：GET 列目录+本机安装状态，POST 按 id 一键注册
    if (p === "/api/acp/catalog" && req.method === "GET") {
      return json({ ok: true, catalog: listCatalog() })
    }
    if (p === "/api/acp/catalog" && req.method === "POST") {
      const b = await body(req)
      const id = String(b.id || "").trim()
      const entry = catalogById(id)
      if (!entry) return json({ ok: false, error: `没有这个外部 AI：${id}` }, 400)
      try {
        // 已注册就不重复加，只确保启用
        const existing = (await acpManager.listAgents()).find((a) => a.name === entry.id)
        if (existing) {
          if (!existing.enabled) await acpManager.setEnabled(entry.id, true)
          return json({ ok: true, agent: existing, created: false })
        }
        const cfg = catalogEntryToConfig(entry)
        const agent = await acpManager.addAgent({ ...cfg, name: cfg.name })
        return json({ ok: true, agent, created: true })
      } catch (e: any) {
        return json({ ok: false, error: String(e?.message || e) }, 500)
      }
    }
    if (p === "/api/acp/agents" && req.method === "GET") {
      // 顺带带上配置状态（readiness 预检），设置页卡片好显示徽章
      const agents = await acpManager.listAgents()
      const out = await Promise.all(agents.map(async (a) => ({ ...a, authState: await acpManager.getAgentAuthState(a.name) })))
      return json({ ok: true, agents: out })
    }
    if (p === "/api/acp/agents" && req.method === "POST") {
      const b = await body(req)
      const name = String(b.name || "").trim()
      const command = String(b.command || "").trim()
      if (!name || !command) return json({ error: "name 和 command 必填" }, 400)
      try {
        const agent = await acpManager.addAgent({
          name,
          command,
          args: Array.isArray(b.args) ? b.args.map((a: any) => String(a)) : [],
          env: b.env && typeof b.env === "object" ? Object.fromEntries(Object.entries(b.env).map(([k, v]) => [k, String(v)])) : undefined,
          cwd: typeof b.cwd === "string" ? b.cwd : undefined,
          enabled: b.enabled !== false,
          kind: typeof b.kind === "string" ? b.kind : undefined,
          model: typeof b.model === "string" ? b.model : undefined,
          configDir: typeof b.configDir === "string" ? b.configDir : undefined,
          timeoutMs: Number.isFinite(Number(b.timeoutMs)) ? Number(b.timeoutMs) : undefined,
          notes: typeof b.notes === "string" ? b.notes : undefined,
        })
        return json({ ok: true, agent })
      } catch (e: any) {
        return json({ ok: false, error: String(e?.message || e) }, 500)
      }
    }
    if (p.match(/^\/api\/acp\/agents\/[^/]+\/toggle$/) && req.method === "POST") {
      const name = decodeURIComponent(p.split("/")[4])
      await acpManager.setEnabled(name, !!(await body(req)).enabled)
      return json({ ok: true })
    }
    // 全量编辑一个 agent
    if (p.match(/^\/api\/acp\/agents\/[^/]+$/) && req.method === "PUT") {
      const name = decodeURIComponent(p.split("/")[4])
      try {
        const b = await body(req)
        const agent = await acpManager.updateAgent(name, {
          command: typeof b.command === "string" ? b.command : undefined,
          args: Array.isArray(b.args) ? b.args.map((a: any) => String(a)) : undefined,
          env: b.env && typeof b.env === "object" ? Object.fromEntries(Object.entries(b.env).map(([k, v]) => [k, String(v)])) : undefined,
          cwd: typeof b.cwd === "string" ? b.cwd : undefined,
          enabled: typeof b.enabled === "boolean" ? b.enabled : undefined,
          kind: typeof b.kind === "string" ? b.kind : undefined,
          model: typeof b.model === "string" ? b.model : undefined,
          configDir: typeof b.configDir === "string" ? b.configDir : undefined,
          timeoutMs: Number.isFinite(Number(b.timeoutMs)) ? Number(b.timeoutMs) : undefined,
          notes: typeof b.notes === "string" ? b.notes : undefined,
        })
        return json({ ok: true, agent })
      } catch (e: any) {
        return json({ ok: false, error: String(e?.message || e) }, 500)
      }
    }
    // 读某个 agent 的 LLM 配置（密钥脱敏）
    if (p.match(/^\/api\/acp\/agents\/[^/]+\/llm$/) && req.method === "GET") {
      const name = decodeURIComponent(p.split("/")[4])
      try {
        const secret = await acpManager.secretOf(name)
        const authState = await acpManager.getAgentAuthState(name)
        return json({
          ok: true,
          authState,
          secret: {
            provider: secret.provider || "",
            model: secret.model || "",
            baseURL: secret.baseURL || "",
            apiKey: secret.apiKey ? maskKey(secret.apiKey) : "",
            hasKey: !!secret.apiKey,
          },
        })
      } catch (e: any) {
        return json({ ok: false, error: String(e?.message || e) }, 500)
      }
    }
    // 写某个 agent 的 LLM 配置
    if (p.match(/^\/api\/acp\/agents\/[^/]+\/llm$/) && req.method === "PUT") {
      const name = decodeURIComponent(p.split("/")[4])
      try {
        const b = await body(req)
        const secret = await acpManager.setSecret(name, {
          provider: typeof b.provider === "string" ? b.provider : undefined,
          model: typeof b.model === "string" ? b.model : undefined,
          baseURL: typeof b.baseURL === "string" ? b.baseURL : undefined,
          apiKey: typeof b.apiKey === "string" ? b.apiKey : undefined,
        })
        return json({
          ok: true,
          secret: {
            provider: secret.provider || "",
            model: secret.model || "",
            baseURL: secret.baseURL || "",
            apiKey: secret.apiKey ? maskKey(secret.apiKey) : "",
            hasKey: !!secret.apiKey,
          },
        })
      } catch (e: any) {
        return json({ ok: false, error: String(e?.message || e) }, 500)
      }
    }
    // 拉模型列表
    if (p.match(/^\/api\/acp\/agents\/[^/]+\/llm\/models$/) && req.method === "POST") {
      const name = decodeURIComponent(p.split("/")[4])
      try {
        return json({ ok: true, ...(await acpManager.listModels(name)) })
      } catch (e: any) {
        return json({ ok: false, error: String(e?.message || e) }, 500)
      }
    }
    // 试跑：拉起 → 握手 → 关
    if (p.match(/^\/api\/acp\/agents\/[^/]+\/test$/) && req.method === "POST") {
      const name = decodeURIComponent(p.split("/")[4])
      try {
        return json({ ok: true, result: await acpManager.testAgent(name) })
      } catch (e: any) {
        return json({ ok: false, error: String(e?.message || e) }, 500)
      }
    }
    if (p.match(/^\/api\/acp\/agents\/[^/]+$/) && req.method === "DELETE") {
      await acpManager.removeAgent(decodeURIComponent(p.split("/")[4]))
      return json({ ok: true })
    }
    if (p === "/api/acp/sessions" && req.method === "GET") {
      const list = [...acpSessions.values()].map((s) => acpDescribe(s.id)).filter(Boolean) as any[]
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      return json({ ok: true, sessions: list })
    }
    if (p === "/api/acp/projects" && req.method === "GET") {
      const list = [...acpProjects.values()].map((x) => ({
        id: x.id, agent: x.agent, cwd: x.cwd, goal: x.goal, status: x.status,
        sessionId: x.sessionId, startedAt: x.startedAt, lastUpdate: x.lastUpdate,
        log: x.log.slice(-20),
      }))
      list.sort((a, b) => b.startedAt - a.startedAt)
      return json({ ok: true, projects: list })
    }
    if (p === "/api/acp/sessions" && req.method === "POST") {
      const b = await body(req)
      const agent = String(b.agent || "").trim()
      const cwd = String(b.cwd || "").trim() || PROJECT_ROOT
      if (!agent || !cwd) return json({ error: "agent 和 cwd 必填" }, 400)
      try {
        const session = await acpManager.start(agent, cwd, acpHandleEvent)
        acpSessions.set(session.id, {
          id: session.id,
          agent: session.agent,
          cwd: session.cwd,
          remoteSessionId: session.remoteSessionId,
          createdAt: session.createdAt,
          events: [],
        })
        acpRecord(session.id, { type: "meta", agent: session.agent, cwd: session.cwd, remoteSessionId: session.remoteSessionId, createdAt: session.createdAt })
        logLine(`[ACP] ${session.agent} 会话已建立（${session.id}，cwd=${session.cwd}）`)
        return json({ ok: true, session })
      } catch (e: any) {
        return json({ ok: false, error: String(e?.message || e) }, 500)
      }
    }
    const acpMatch = p.match(/^\/api\/acp\/sessions\/([^/]+)(?:\/([a-z]+))?$/)
    if (acpMatch) {
      const id = decodeURIComponent(acpMatch[1])
      const action = acpMatch[2]
      if (!action && req.method === "GET") {
        const session = acpSessions.get(id)
        if (!session) return json({ error: "会话不存在" }, 404)
        return json({ ok: true, session: acpDescribe(id), events: session.events })
      }
      if (!action && req.method === "DELETE") {
        acpTaskSessions.delete(id)
        acpPermModes.delete(id)
        acpToolNames.delete(id)
        acpTaskApprove.delete(id)
        acpManager.stop(id)
        acpSessions.delete(id)
        try { fs.rmSync(acpFile(id), { force: true }) } catch {}
        logLine(`[ACP] 会话已关闭（${id}）`)
        return json({ ok: true })
      }
      if (action === "prompt" && req.method === "POST") {
        const text = String((await body(req)).text || "").trim()
        if (!text) return json({ error: "text 必填" }, 400)
        // 把「问了什么」也记进会话，协作窗里才看得到这一轮的问题
        acpRecord(id, { type: "prompt", text, from: "me" })
        // 不阻塞：更新走 events 流，界面实时显示
        void acpManager.prompt(id, text).catch((e: any) => {
          acpRecord(id, { type: "error", message: String(e?.message || e) })
        })
        return json({ ok: true })
      }
      if (action === "resume" && req.method === "POST") {
        const rec = acpSessions.get(id)
        if (!rec) return json({ ok: false, error: "会话不存在" }, 404)
        const live = acpManager.get(id)
        if (live && (live.currentStatus === "ready" || live.currentStatus === "running")) {
          return json({ ok: true, session: acpDescribe(id), already: true })
        }
        try {
          const resumed = await acpManager.resume(id, rec.agent, rec.cwd, rec.remoteSessionId, acpHandleEvent)
          rec.remoteSessionId = resumed.remoteSessionId
          acpRecord(id, { type: "resumed", at: Date.now(), remoteSessionId: resumed.remoteSessionId })
          logLine(`[ACP] 会话已接回（${id}，${rec.agent}）`)
          return json({ ok: true, session: acpDescribe(id), sessionId: id })
        } catch (e: any) {
          acpRecord(id, { type: "error", message: "接回失败：" + String(e?.message || e) })
          return json({ ok: false, error: String(e?.message || e) }, 500)
        }
      }
      if (action === "cancel" && req.method === "POST") {
        acpManager.cancel(id)
        return json({ ok: true })
      }
      if (action === "mode" && req.method === "POST") {
        const mode = String((await body(req)).mode || "")
        if (mode !== "trust" && mode !== "readonly") return json({ error: "mode 只能是 trust 或 readonly" }, 400)
        acpPermModes.set(id, mode)
        acpRecord(id, { type: "mode", mode })
        return json({ ok: true, mode })
      }
      if (action === "permission" && req.method === "POST") {
        const b = await body(req)
        acpManager.respondPermission(id, typeof b.optionId === "string" ? b.optionId : null)
        return json({ ok: true })
      }
      if (action === "events" && req.method === "GET") {
        const encoder = new TextEncoder()
        let closed = false
        let off = () => {}
        const stream = new ReadableStream({
          start(controller) {
            const send = (entry: any) => {
              if (closed) return
              try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(entry)}\n\n`)) } catch {}
            }
            const set = acpListeners.get(id) || new Set<(entry: any) => void>()
            set.add(send)
            acpListeners.set(id, set)
            for (const entry of acpSessions.get(id)?.events || []) send(entry)
            off = () => {
              set.delete(send)
              if (!set.size) acpListeners.delete(id)
            }
            req.signal.addEventListener("abort", () => {
              closed = true
              off()
              try { controller.close() } catch {}
            }, { once: true })
          },
          cancel() {
            closed = true
            off()
          },
        })
        return new Response(stream, {
          headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", "connection": "keep-alive" },
        })
      }
      return json({ error: "not found" }, 404)
    }
    // ===== 记忆（模块化：全局身份 + 每个项目一个模块） =====
    // 记忆页数据：身份（CORE/SOUL/USER）始终取全局；记忆条目/归档/历史取指定项目模块（无 project = 全局）
    function memoryViewData(project?: string): any {
      const mod = project ? memoryModules.store(project) : memoryStore
      const st = mod.status()
      if (project) {
        st.files = st.files.map((f) => {
          if (f.key === "core" || f.key === "soul" || f.key === "user") {
            return { ...f, chars: memoryStore.read(f.key).length, entries: memoryStore.entries(f.key).length }
          }
          return f
        })
      }
      return {
        ...st,
        root: mod.root,
        project: project || "",
        dreamRunning: project ? (moduleDreams.get(project)?.isRunning?.() || false) : memoryDream.isRunning(),
        contents: {
          core: memoryStore.read("core"),
          soul: memoryStore.read("soul"),
          user: memoryStore.read("user"),
          memory: mod.read("memory"),
          wiki: memoryStore.readWiki(),
        },
        entries: {
          core: memoryStore.entries("core"),
          soul: memoryStore.entries("soul"),
          user: memoryStore.entries("user"),
          memory: mod.entries("memory"),
        },
        archive: mod.listArchive(200),
        history: mod.readHistory().slice(-100).reverse(),
      }
    }
    function storeForFileKey(key: string, project?: string): MemoryStore {
      const identity = key === "core" || key === "soul" || key === "user"
      return identity ? memoryStore : (project ? memoryModules.store(project) : memoryStore)
    }
    function projectFromUrl(req: Request): string {
      return String(new URL(req.url).searchParams.get("project") || "")
    }
    if (p === "/api/memory/modules" && req.method === "GET") {
      return json({ global: { id: "", name: "全部（全局）" }, modules: memoryModules.list() })
    }
    if (p === "/api/memory" && req.method === "GET") {
      return json(memoryViewData(projectFromUrl(req)))
    }
    if (p === "/api/memory/entry" && req.method === "POST") {
      const b = await body(req)
      const key = String(b.file || "memory")
      if (key !== "core" && key !== "soul" && key !== "user" && key !== "memory") return json({ error: "file 仅支持 core / soul / user / memory" }, 400)
      if (typeof b.text !== "string" || !b.text.trim()) return json({ error: "缺少 text" }, 400)
      const store = storeForFileKey(key, String(b.project || ""))
      const message = store.add(key, b.text)
      if (key === "user" || key === "memory") { try { syncYuanFromMemory(memoryStore) } catch {} }
      return json({ ok: message.startsWith("已"), message, status: memoryViewData(String(b.project || "")) })
    }
    if (p === "/api/memory/entry" && req.method === "PUT") {
      const b = await body(req)
      const key = String(b.file || "memory")
      if (key !== "core" && key !== "soul" && key !== "user" && key !== "memory") return json({ error: "file 仅支持 core / soul / user / memory" }, 400)
      if (!b.target || typeof b.text !== "string") return json({ error: "缺少 target 或 text" }, 400)
      const store = storeForFileKey(key, String(b.project || ""))
      const message = store.replace(key, String(b.target), b.text)
      return json({ ok: message.startsWith("已"), message, status: memoryViewData(String(b.project || "")) })
    }
    if (p === "/api/memory/entry" && req.method === "DELETE") {
      const b = await body(req)
      const key = String(b.file || "memory")
      if (key !== "core" && key !== "soul" && key !== "user" && key !== "memory") return json({ error: "file 仅支持 core / soul / user / memory" }, 400)
      if (!b.target) return json({ error: "缺少 target" }, 400)
      const store = storeForFileKey(key, String(b.project || ""))
      const message = store.remove(key, String(b.target))
      return json({ ok: message.startsWith("已"), message, status: memoryViewData(String(b.project || "")) })
    }
    if (p === "/api/memory/archive/restore" && req.method === "POST") {
      const b = await body(req)
      const store = String(b.project || "") ? memoryModules.store(String(b.project)) : memoryStore
      const message = store.restoreArchive(String(b.id || ""))
      return json({ ok: message.startsWith("已"), message, status: memoryViewData(String(b.project || "")) })
    }
    if (p === "/api/memory/file" && req.method === "PUT") {
      const b = await body(req)
      const key = String(b.file || "")
      if (key !== "core" && key !== "soul" && key !== "user" && key !== "memory") return json({ error: "file 仅支持 core / soul / user / memory" }, 400)
      if (typeof b.content !== "string") return json({ error: "缺少 content" }, 400)
      if (b.content.length > 200000) return json({ error: "内容过大（上限 200KB）" }, 400)
      const store = storeForFileKey(key, String(b.project || ""))
      store.snapshot()
      store.write(key, b.content)
      return json({ ok: true, status: memoryViewData(String(b.project || "")) })
    }
    if (p === "/api/memory/dream" && req.method === "POST") {
      const b = await body(req).catch(() => ({}))
      const project = String(b?.project || "")
      const result = project ? await moduleDreamEngine(project).run(true) : await memoryDream.run(true)
      return json({ ...result, status: memoryViewData(project) })
    }
    if (p === "/api/memory/consolidate" && req.method === "POST") {
      const b = await body(req)
      const project = String(b.project || "")
      const ids: string[] = Array.isArray(b.sessionIds) ? b.sessionIds.map(String) : b.sessionId ? [String(b.sessionId)] : listSessions().filter((s) => !s.archived && (!project || s.projectId === project)).map((s) => s.id)
      let changed = 0
      for (const id of ids) {
        const s = getSession(id)
        if (!s) continue
        try { if (await memoryConsolidator.consolidate(s, "manual")) changed++ } catch (e: any) { logLine(`[Memory] 手动归档失败 (${id}): ${e.message?.slice(0, 80)}`) }
      }
      try { syncYuanFromMemory(memoryStore) } catch {}
      return json({ ok: true, changed })
    }
    if (p === "/api/memory/atlas" && req.method === "POST") {
      const changed = syncAtlasNow()
      return json({ ok: true, changed, status: memoryStore.status() })
    }

    // Settings
    if (p === "/api/settings" && req.method === "GET") return json({ ...appConfig, dataRoot: DATA.root })

    // === 浏览器书签：存储在 <数据目录>/browser/bookmarks.json，支持导入 Netscape 书签 HTML（Chrome/Edge 导出格式）===
    if (p === "/api/browser/bookmarks" && req.method === "GET") return json({ bookmarks: listBrowserBookmarks() })
    if (p === "/api/browser/bookmarks/delete" && req.method === "POST") {
      const b = await body(req)
      removeBrowserBookmark(String(b?.id || ""))
      return json({ ok: true, bookmarks: listBrowserBookmarks() })
    }
    if (p === "/api/browser/bookmarks/import" && req.method === "POST") {
      const b = await body(req)
      // html：书签文件全文；name：可选导入来源名（默认「导入」）
      const html = String(b?.html || "")
      const label = String(b?.name || "导入").slice(0, 30)
      if (!html) return json({ ok: false, error: "缺少书签 HTML 内容" }, 400)
      const result = importBrowserBookmarks(html, label)
      return json(result, result.ok ? 200 : 400)
    }
    // 一键导入：检测本机浏览器（Edge/Chrome/Brave/Vivaldi…）并直接读它们的书签库
    if (p === "/api/browser/bookmarks/detect" && req.method === "GET") return json({ sources: detectLocalBrowsers() })
    if (p === "/api/browser/bookmarks/import-local" && req.method === "POST") {
      const b = await body(req)
      const sources = detectLocalBrowsers()
      // browser 参数可选：指定导入哪个浏览器；缺省导入全部（Firefox 除外，它需要 sqlite）
      const targets = sources.filter((s) => (b?.browser ? s.browser === String(b.browser) : s.browser !== "Firefox"))
      if (!targets.length) return json({ ok: false, error: "没有找到可导入的浏览器书签" }, 404)
      let imported = 0
      const detail: string[] = []
      for (const t of targets) {
        try {
          const r = importFromChromiumBookmarksFile(t.path, t.browser)
          imported += r.imported
          detail.push(`${t.browser}：${r.imported} 条`)
        } catch (e: any) {
          detail.push(`${t.browser}：失败（${e?.message || e}）`)
        }
      }
      return json({ ok: true, imported, detail, bookmarks: listBrowserBookmarks() })
    }
    if (p === "/api/settings" && req.method === "POST") {
      const b = await body(req)
      appConfig = { ...appConfig, ...b, llm: { ...appConfig.llm, ...(b.llm || {}) }, subagent: { ...appConfig.subagent, ...(b.subagent || {}) }, notifications: { ...appConfig.notifications, ...(b.notifications || {}) }, wiki: { ...appConfig.wiki, ...(b.wiki || {}) }, theme: { ...appConfig.theme, ...(b.theme || {}) }, identity: { ...appConfig.identity, ...(b.identity || {}) }, acp: { ...appConfig.acp, ...(b.acp || {}) }, browser: { ...appConfig.browser, ...(b.browser || {}) }, computer: { ...appConfig.computer, ...(b.computer || {}) }, permission: { ...appConfig.permission, ...(b.permission || {}) }, memory: { ...appConfig.memory, ...(b.memory || {}) }, dataDir: typeof b.dataDir === "string" ? b.dataDir : appConfig.dataDir }
      // 外部 AI 的「复用主 LLM」开关即时生效
      if (b.acp && typeof b.acp.reuseLLM === "boolean") acpManager.setReuseLLM(b.acp.reuseLLM)
      // 多地址：顶层 apiKey/baseURL/model 是生效配置，保存时同步回选中的地址
      if (b.llm && Array.isArray(appConfig.llm.endpoints) && appConfig.llm.activeId) {
        const idx = appConfig.llm.endpoints.findIndex((e) => e && e.id === appConfig.llm.activeId)
        if (idx >= 0) {
          appConfig.llm.endpoints[idx] = {
            ...appConfig.llm.endpoints[idx],
            baseURL: appConfig.llm.baseURL,
            apiKey: appConfig.llm.apiKey,
            model: appConfig.llm.model,
          }
        }
      }
      if (b.llm) {
        // 地址/密钥可能变了，清掉模型缓存，下次拉取一定走新地址
        candidatesKey = ""
        modelCandidates = []
        lastCandidatesAt = 0
      }
      saveConfig(appConfig)
      // 数据目录变更：立刻建目录并把旧数据迁过去；运行期仍用旧路径，重启后生效
      let dataDirPendingRestart = false
      if (typeof b.dataDir === "string" && b.dataDir.trim() && path.resolve(b.dataDir.trim()) !== DATA.root) {
        try {
          const next = buildDataPaths(path.resolve(b.dataDir.trim()))
          ensureDataDirs(next)
          const moved = migrateLegacyData(next)
          for (const line of moved) logLine(`[Data] 已迁移 ${line}`)
          dataDirPendingRestart = true
          logLine(`[Data] 数据目录已切换为 ${next.root}（重启后生效）`)
        } catch (e: any) {
          logLine(`[Data] 切换数据目录失败: ${e?.message || e}`)
        }
      }
      memoryStore.configure(appConfig.memory)
      memoryConsolidator.setModel(appConfig.llm.model)
      memoryDream.setModel(appConfig.llm.model)
      memoryDream.configure()
      scheduleAtlas()
      // 应用LLM配置
      if (b.llm) {
        syncRuntimeEnv(appConfig)
        openaiProvider.configure(appConfig.llm.apiKey, appConfig.llm.baseURL)
        subAgentManager.configure({ apiKey: appConfig.llm.apiKey, baseURL: appConfig.llm.baseURL, model: appConfig.llm.model })
      }
      return json({ ok: true, config: appConfig, dataDirPendingRestart })
    }
    if (p === "/api/settings/reset" && req.method === "POST") {
      appConfig = loadConfig()
      syncRuntimeEnv(appConfig)
      openaiProvider.configure(appConfig.llm.apiKey, appConfig.llm.baseURL)
      subAgentManager.configure({ apiKey: appConfig.llm.apiKey, baseURL: appConfig.llm.baseURL, model: appConfig.llm.model })
      memoryStore.configure(appConfig.memory)
      memoryConsolidator.setModel(appConfig.llm.model)
      memoryDream.setModel(appConfig.llm.model)
      memoryDream.configure()
      scheduleAtlas()
      return json({ ok: true, config: appConfig })
    }

    // Wiki管理
    if (p === "/api/wiki/clear" && req.method === "POST") {
      const pages = wikiManager.getAll()
      pages.forEach((p: any) => wikiManager.deletePage(p.id))
      return json({ ok: true, deleted: pages.length })
    }

    // Plugins管理
    // 页面清单：先补载新出现的插件（拖个文件夹进来就能用，不用重启），再返回页面
    // 优雅退出：先关监听再退出，避免强杀进程留下「孤儿 socket」占着端口
    if (p === "/api/shutdown" && req.method === "POST") {
      setTimeout(() => {
        try {
          server.stop(true)
        } catch {}
        setTimeout(() => process.exit(0), 80)
      }, 30)
      return json({ ok: true })
    }
    if (p === "/api/plugins/ui" && req.method === "GET") {
      await pluginManager.loadAll()
      return json(pluginManager.getPages())
    }
    // 插件产出的媒体文件（火柴人动画等）：只允许读 <数据目录>/computer/renders 下的文件
    if (p === "/api/render-file" && req.method === "GET") {
      const name = String(url.searchParams.get("name") || "").replace(/[\\/]/g, "")
      if (!name || name.includes("..")) return new Response("Forbidden", { status: 403 })
      const dir = path.join(DATA.root, "computer", "renders")
      const full = path.join(dir, name)
      if (!full.startsWith(dir) || !fs.existsSync(full)) return new Response("Not Found", { status: 404 })
      const ext = path.extname(full).toLowerCase()
      const mime = ext === ".mp4" ? "video/mp4" : ext === ".gif" ? "image/gif" : ext === ".png" ? "image/png" : "application/octet-stream"
      return new Response(Bun.file(full), { headers: { "Content-Type": mime, "Cache-Control": "no-store" } })
    }
    if (p === "/api/plugins/install" && req.method === "POST") {
      const b = await body(req)
      return json(await pluginManager.installFromDir(String(b.path || ""), String(b.name || "") || undefined))
    }
    if (p === "/api/plugins/toggle" && req.method === "POST") {
      const b = await body(req)
      const ok = await pluginManager.setEnabled(String(b.name || ""), Boolean(b.enabled))
      return json({ ok })
    }
    if (p === "/api/plugins/reload" && req.method === "POST") {
      const b = await body(req)
      const ok = await pluginManager.reload(String(b.name || ""))
      return json({ ok })
    }
    // 插件页面直接调用插件工具（同一个实现，绕过模型）
    if (p.match(/^\/api\/plugins\/[^/]+\/call$/) && req.method === "POST") {
      const b = await body(req)
      const name = decodeURIComponent(p.split("/")[3])
      return json(await pluginManager.invokeTool(name, String(b.tool || ""), (b.args || {}) as Record<string, any>))
    }
    // 插件 storage：页面读全部 / 写单个 key
    if (p.match(/^\/api\/plugins\/[^/]+\/storage$/) && req.method === "GET") {
      const name = decodeURIComponent(p.split("/")[3])
      const data = pluginManager.readStorage(name)
      return data === null ? json({ error: `插件不存在: ${name}` }, 404) : json(data)
    }
    if (p.match(/^\/api\/plugins\/[^/]+\/storage$/) && req.method === "POST") {
      const b = await body(req)
      const name = decodeURIComponent(p.split("/")[3])
      const ok = pluginManager.writeStorage(name, String(b.key || ""), b.value)
      return json({ ok })
    }
    // 插件页面静态资源：/plugin-assets/<插件名>/<文件>
    if (p.startsWith("/plugin-assets/")) {
      const rest = p.slice("/plugin-assets/".length)
      const slash = rest.indexOf("/")
      if (slash <= 0) return new Response("Not Found", { status: 404 })
      const name = decodeURIComponent(rest.slice(0, slash))
      let rel = decodeRepeated(rest.slice(slash + 1)) || ""
      rel = rel.replace(SLASH_VARIANTS, "/")
      if (!rel || rel.includes("\0")) return new Response("Forbidden", { status: 403 })
      const full = pluginManager.resolveAsset(name, rel)
      if (!full) return new Response("Not Found", { status: 404 })
      return serveFileAbs(full)
    }
    if (p.match(/^\/api\/plugins\/[^/]+$/) && req.method === "DELETE") {
      const ok = await pluginManager.remove(decodeURIComponent(p.split("/")[3]))
      return json({ ok })
    }

    // MCP管理：服务器增删改查、连接/断开、工具列表
    if (p === "/api/mcp/servers" && req.method === "POST") {
      const b = await body(req)
      const name = String(b.name || "").trim()
      const command = String(b.command || "").trim()
      if (!name) return json({ error: "名称不能为空" }, 400)
      if (!command) return json({ error: "启动命令不能为空" }, 400)
      try {
        const cfg = await mcpManager.addServer({
          name,
          command,
          args: Array.isArray(b.args) ? b.args.map((x: any) => String(x)) : String(b.args || "").split(/\s+/).filter(Boolean),
          env: b.env && typeof b.env === "object" ? b.env : undefined,
          enabled: b.enabled !== false,
        })
        return json({ ok: true, server: cfg }, 201)
      } catch (e: any) {
        return json({ error: e?.message || String(e) }, 500)
      }
    }
    if (p.match(/^\/api\/mcp\/servers\/[^/]+$/) && req.method === "PUT") {
      const b = await body(req)
      try {
        const cfg = await mcpManager.updateServer(decodeURIComponent(p.split("/")[4]), {
          command: typeof b.command === "string" ? b.command.trim() : undefined,
          args: Array.isArray(b.args) ? b.args.map((x: any) => String(x)) : (typeof b.args === "string" ? b.args.split(/\s+/).filter(Boolean) : undefined),
          env: b.env && typeof b.env === "object" ? b.env : undefined,
          enabled: typeof b.enabled === "boolean" ? b.enabled : undefined,
        })
        if (!cfg) return json({ error: "服务器不存在" }, 404)
        return json({ ok: true, server: cfg })
      } catch (e: any) {
        return json({ error: e?.message || String(e) }, 500)
      }
    }
    if (p.match(/^\/api\/mcp\/servers\/[^/]+$/) && req.method === "DELETE") {
      const ok = mcpManager.removeServer(decodeURIComponent(p.split("/")[4]))
      return ok ? json({ ok: true }) : json({ error: "服务器不存在" }, 404)
    }
    if (p.match(/^\/api\/mcp\/servers\/[^/]+\/connect$/) && req.method === "POST") {
      const name = decodeURIComponent(p.split("/")[4])
      try {
        await mcpManager.connect(name)
        return json({ ok: true, status: "connected", tools: mcpManager.listServerTools(name) })
      } catch (e: any) {
        // 用 200 返回，前端才能展示具体失败原因（而非 HTTP 500）
        return json({ ok: false, status: "error", error: e?.message || String(e) })
      }
    }
    if (p.match(/^\/api\/mcp\/servers\/[^/]+\/disconnect$/) && req.method === "POST") {
      mcpManager.disconnect(decodeURIComponent(p.split("/")[4]))
      return json({ ok: true, status: "disconnected" })
    }
    if (p.match(/^\/api\/mcp\/servers\/[^/]+\/tools$/) && req.method === "GET") {
      return json(mcpManager.listServerTools(decodeURIComponent(p.split("/")[4])))
    }

    // Skills管理
    // Projects - 项目管理
    if (p === "/api/projects" && req.method === "GET") return json(listProjects())
    // 移除项目（link 只删链接；本地目录需连同内容删除）
    if (p === "/api/projects" && req.method === "DELETE") {
      const b = await body(req)
      const name = String(b.name || "").trim().replace(/[\\/:*?"<>|]/g, "")
      if (!name || name === "." || name === "..") return json({ error: "无效项目名" }, 400)
      const target = path.join(PROJECTS_DIR, name)
      if (!fs.existsSync(target)) return json({ error: "项目不存在" }, 404)
      const st = fs.lstatSync(target)
      try {
        if (st.isSymbolicLink()) {
          fs.unlinkSync(target)
        } else if (st.isDirectory()) {
          if (!b.force) return json({ error: "需要确认删除本地目录", needForce: true }, 409)
          // Windows 上文件可能被终端/子代理/编辑器短暂占用，带重试
          fs.rmSync(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 })
        } else {
          fs.unlinkSync(target)
        }
      } catch (e: any) {
        return json({ error: `删除失败（文件可能被其他程序占用）: ${e?.message || e}`, code: e?.code }, 500)
      }
      return json({ ok: true, name })
    }
    // 删除项目目录内的单个文件/子目录（path 相对 projects/，目录需二次确认）
    if (p === "/api/projects/file" && req.method === "DELETE") {
      const b = await body(req)
      const rel = String(b.path || "").trim().replace(/^[/\\]+/, "")
      if (!rel) return json({ error: "无效路径" }, 400)
      const full = path.resolve(PROJECTS_DIR, rel)
      if (!full.startsWith(PROJECTS_DIR + path.sep)) return json({ error: "非法路径" }, 403)
      if (!fs.existsSync(full)) return json({ error: "文件不存在" }, 404)
      const st = fs.lstatSync(full)
      try {
        // junction/符号链接只删链接本身，不跟随删除真实目录内容
        if (st.isSymbolicLink()) {
          fs.unlinkSync(full)
        } else if (st.isDirectory()) {
          if (!b.force) return json({ error: "需要确认删除文件夹", needForce: true }, 409)
          fs.rmSync(full, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 })
        } else {
          fs.unlinkSync(full)
        }
      } catch (e: any) {
        return json({ error: `删除失败（文件可能被其他程序占用）: ${e?.message || e}`, code: e?.code }, 500)
      }
      return json({ ok: true, path: rel })
    }
    // 新建项目目录内的文件/子目录（右键菜单「新建文件/新建文件夹」）
    if (p === "/api/projects/file" && req.method === "POST") {
      const b = await body(req)
      const rel = String(b.path || "").trim().replace(/^[/\\]+/, "")
      if (!rel) return json({ error: "无效路径" }, 400)
      const type = b.type === "dir" ? "dir" : "file"
      const full = path.resolve(PROJECTS_DIR, rel)
      if (!full.startsWith(PROJECTS_DIR + path.sep)) return json({ error: "非法路径" }, 403)
      if (fs.existsSync(full)) return json({ error: "已存在同名文件或文件夹" }, 409)
      const parent = path.dirname(full)
      if (!fs.existsSync(parent)) return json({ error: "父目录不存在" }, 400)
      try {
        if (type === "dir") fs.mkdirSync(full)
        else fs.writeFileSync(full, "")
      } catch (e: any) {
        return json({ error: "创建失败: " + e.message }, 500)
      }
      return json({ ok: true, path: rel })
    }
    if (p === "/api/projects" && req.method === "POST") {
      const b = await body(req)
      const name = String(b.name || "").trim().replace(/[\\/:*?"<>|]/g, "")
      if (!name) return json({ error: "项目名不能为空" }, 400)
      const dir = path.join(PROJECTS_DIR, name)
      if (fs.existsSync(dir)) return json({ error: "项目已存在" }, 409)
      fs.mkdirSync(path.join(dir, "chats"), { recursive: true })
      return json({ ok: true, name, path: dir }, 201)
    }
// 通用文件夹选择：只返回选中的绝对路径，不做任何项目/目录变更
    if (p === "/api/system/pick-folder" && req.method === "POST") {
      const tmp = path.join(os.tmpdir(), `yuan-pick-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.txt`)
      const script = path.join(import.meta.dir, "pick-folder.ps1")
      try {
        const proc = Bun.spawn({
          cmd: ["powershell.exe", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", script, tmp],
          stdio: ["ignore", "ignore", "pipe"],
        })
        const errOut = await new Response(proc.stderr).text().catch(() => "")
        await proc.exited
        if (errOut.trim()) console.log("[Pick] powershell stderr:", errOut.slice(0, 500))
      } catch (e: any) {
        return json({ error: "无法打开文件夹选择器: " + e.message }, 500)
      }
      if (!fs.existsSync(tmp)) return json({ cancelled: true })
      const dir = fs.readFileSync(tmp, "utf-8").replace(/^﻿/, "").trim().replace(/[\\\/]+$/, "")
      try { fs.rmSync(tmp, { force: true }) } catch {}
      if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
        return json({ error: "无效的文件夹路径: " + dir }, 400)
      }
      return json({ ok: true, path: dir })
    }
// 打开系统文件夹选择器，把选中的目录加入为项目（junction 链接）
    if (p === "/api/projects/pick" && req.method === "POST") {
      ensureProjectsDir()
      const tmp = path.join(PROJECTS_DIR, ".pick.tmp")
      try { fs.rmSync(tmp, { force: true }) } catch {}
      // 用独立脚本承载弹窗逻辑（置顶 + 强制归位到可视区），见 pick-folder.ps1 顶部说明
      const script = path.join(import.meta.dir, "pick-folder.ps1")
      try {
        const proc = Bun.spawn({ cmd: ["powershell.exe", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", script, tmp], stdio: ["ignore", "ignore", "pipe"] })
        const errOut = await new Response(proc.stderr).text().catch(() => "")
        await proc.exited
        if (errOut.trim()) console.log("[Pick] powershell stderr:", errOut.slice(0, 500))
        console.log("[Pick] powershell exit:", proc.exitCode)
      } catch (e: any) {
        console.log("[Pick] spawn error:", e.message)
        return json({ error: "无法打开文件夹选择器: " + e.message }, 500)
      }
      if (!fs.existsSync(tmp)) return json({ cancelled: true })
      const dir = fs.readFileSync(tmp, "utf-8").replace(/^﻿/, "").trim().replace(/[\\\/]+$/, "")
      try { fs.rmSync(tmp, { force: true }) } catch {}
      console.log("[Pick] selected dir:", JSON.stringify(dir))
      if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return json({ error: "无效的文件夹路径: " + dir }, 400)
      const name = path.basename(dir)
      const target = path.join(PROJECTS_DIR, name)
      console.log("[Pick] name:", JSON.stringify(name), "target:", JSON.stringify(target))
      if (fs.existsSync(target)) {
        let same = false
        try { same = fs.realpathSync(target) === fs.realpathSync(dir) } catch (e) { console.log("[Pick] realpath error:", String(e)) }
        if (same) return json({ ok: true, name, path: dir, existed: true })
        return json({ error: `项目名冲突: ${name} 已存在` }, 409)
      }
      const mk = Bun.spawnSync({ cmd: ["cmd.exe", "/c", "mklink", "/J", target, dir], stdout: "pipe", stderr: "pipe" })
      const mkErr = new TextDecoder().decode(mk.stderr || new Uint8Array()).trim()
      const mkOut = new TextDecoder().decode(mk.stdout || new Uint8Array()).trim()
      console.log("[Pick] mklink exit:", mk.exitCode, "out:", mkOut, "err:", mkErr)
      if (mk.exitCode !== 0) return json({ error: `链接项目失败 (exit ${mk.exitCode}): ${mkErr || mkOut || "未知错误"}` }, 500)
      if (!fs.existsSync(target)) return json({ error: "链接未生效: " + target }, 500)
      return json({ ok: true, name, path: dir }, 201)
    }
    // 项目文件树（deep=1 返回完整嵌套树）
    if (p === "/api/projects/tree" && req.method === "GET") {
      const q = new URL(req.url).searchParams
      const rel = q.get("path") || ""
      const deep = q.get("deep") === "1"
      const full = rel ? path.resolve(PROJECTS_DIR, rel) : PROJECTS_DIR
      if (!full.startsWith(PROJECTS_DIR)) return json({ error: "非法路径" }, 403)
      if (!fs.existsSync(full)) return json({ items: [] })
      const MAX_ITEMS = 800, MAX_DEPTH = 12
      const walk = (dir: string, depth: number): any[] => {
        let names: string[]
        try { names = fs.readdirSync(dir) } catch { return [] }
        const out: any[] = []
        for (const n of names.slice(0, MAX_ITEMS)) {
          const fp = path.join(dir, n)
          let isDir = false
          try { isDir = fs.statSync(fp).isDirectory() } catch { continue }
          const node: any = { name: n, type: isDir ? "dir" : "file" }
          if (isDir && deep && depth < MAX_DEPTH) node.children = walk(fp, depth + 1)
          out.push(node)
        }
        return out.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1))
      }
      if (!deep) {
        const items = fs.readdirSync(full).map(n => {
          const fp = path.join(full, n)
          let isDir = false
          try { isDir = fs.statSync(fp).isDirectory() } catch {}
          return { name: n, type: isDir ? "dir" : "file" }
        }).sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1))
        return json({ items, base: rel, root: PROJECTS_DIR })
      }
      return json({ items: walk(full, 0), base: rel, root: PROJECTS_DIR })
    }

    // ===== 文件管理系统（左侧边栏"文件管理"分区，可切换任意盘符/目录为根）=====
    // 与 /api/projects/* 完全隔离：不动项目功能。root 默认数据目录，可传任意盘符根。
    const fsResolve = (rel: string, root: string): string | null => {
      const r = String(rel || "").trim().replace(/^[/\\]+/, "")
      const full = path.resolve(root, r)
      // 用 relative 判断是否越界（跨盘符时 relative 返回绝对路径，天然拒绝）
      const relTo = path.relative(root, full)
      if (relTo === "" ) return full
      if (relTo.startsWith("..") || path.isAbsolute(relTo)) return null
      return full
    }
    // 可用根目录：所有盘符 + 项目根。盘符用 fs 探测是否存在。
    if (p === "/api/fs/roots" && req.method === "GET") {
      const roots: { label: string; path: string }[] = []
      roots.push({ label: "数据目录", path: DATA.projects })
      roots.push({ label: "应用目录", path: PROJECT_ROOT })
      try {
        for (let c = 65; c <= 90; c++) {  // A-Z
          const drive = String.fromCharCode(c) + ":\\"
          if (fs.existsSync(drive)) roots.push({ label: drive.replace("\\", ""), path: drive })
        }
      } catch {}
      return json({ roots })
    }
    if (p === "/api/fs/tree" && req.method === "GET") {
      const q = new URL(req.url).searchParams
      const root = q.get("root") || DATA.projects
      const full = fsResolve(q.get("path") || "", root)
      if (!full) return json({ error: "非法路径" }, 403)
      // node_modules/.git 等巨目录会把 800 项上限撑爆，浏览项目根时噪音也大
      const HIDE = new Set(["node_modules", ".git", "dist", "out", ".next", ".cache", ".venv", "venv", "__pycache__"])
      if (!fs.existsSync(full)) return json({ items: [], base: q.get("path") || "", root })
      try {
        const items = fs.readdirSync(full)
          .map((n): { name: string; type: "dir" | "file" } | null => {
            const fp = path.join(full, n)
            let isDir = false
            try { isDir = fs.statSync(fp).isDirectory() } catch { return null }
            if (isDir && HIDE.has(n.toLowerCase())) return null  // 隐藏巨目录噪音
            return { name: n, type: isDir ? "dir" : "file" }
          })
          .filter((x): x is { name: string; type: "dir" | "file" } => x !== null)
          .slice(0, 800)
          .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1))
        return json({ items, base: q.get("path") || "", root })
      } catch (e: any) { return json({ error: e.message || "读取失败" }, 500) }
    }
    // 新建文件/文件夹（path 相对 root）
    // 读文件文本内容（预览用，限 1MB；二进制走 /api/fs/raw）
    if (p === "/api/fs/file" && req.method === "GET") {
      const q = new URL(req.url).searchParams
      const root = q.get("root") || DATA.projects
      const full = fsResolve(q.get("path") || "", root)
      if (!full || !fs.existsSync(full) || !fs.statSync(full).isFile()) return json({ error: "文件不存在" }, 404)
      const size = fs.statSync(full).size
      if (size > 1024 * 1024) return json({ error: "文件超过 1MB，请用外部编辑器查看", size }, 413)
      try { return json({ ok: true, content: fs.readFileSync(full, "utf8") }) }
      catch (e: any) { return json({ error: `读取失败: ${e?.message || e}` }, 500) }
    }
    if (p === "/api/fs/file" && req.method === "POST") {
      const b = await body(req)
      const root = String(b.root || DATA.projects)
      const full = fsResolve(b.path, root)
      if (!full) return json({ error: "非法路径" }, 403)
      const type = b.type === "dir" ? "dir" : "file"
      if (fs.existsSync(full)) return json({ error: "已存在同名文件或文件夹" }, 409)
      if (!fs.existsSync(path.dirname(full))) return json({ error: "父目录不存在" }, 400)
      try {
        if (type === "dir") fs.mkdirSync(full)
        else fs.writeFileSync(full, "")
      } catch (e: any) { return json({ error: e.message || "创建失败" }, 500) }
      return json({ ok: true, path: b.path })
    }
    // 删除文件/文件夹（path 相对 root，目录需 force）
    if (p === "/api/fs/file" && req.method === "DELETE") {
      const b = await body(req)
      const root = String(b.root || DATA.projects)
      const full = fsResolve(b.path, root)
      const relTo = full ? path.relative(root, full) : ".."
      if (!full || relTo === "") return json({ error: "非法路径" }, 403)  // 禁删根
      if (!fs.existsSync(full)) return json({ error: "不存在" }, 404)
      try {
        const st = fs.lstatSync(full)
        if (st.isSymbolicLink()) fs.unlinkSync(full)
        else if (st.isDirectory()) {
          if (!b.force) return json({ error: "需要确认删除文件夹", needForce: true }, 409)
          fs.rmSync(full, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 })
        } else fs.unlinkSync(full)
      } catch (e: any) { return json({ error: `删除失败: ${e?.message || e}`, code: e?.code }, 500) }
      return json({ ok: true, path: b.path })
    }
    // 读取任意目录文件（素材预览用，root 决定合法范围，防越界）
    if (p === "/api/fs/raw" && (req.method === "GET" || req.method === "HEAD")) {
      const q = new URL(req.url).searchParams
      const root = q.get("root") || DATA.projects
      const full = fsResolve(q.get("path") || "", root)
      if (!full || !fs.existsSync(full) || !fs.statSync(full).isFile()) return json({ error: "文件不存在" }, 404)
      const ext = path.extname(full).toLowerCase()
      const mimes: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".bmp": "image/bmp", ".avif": "image/avif", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".flac": "audio/flac", ".m4a": "audio/mp4", ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8" }
      const headers: Record<string, string> = { "Content-Type": mimes[ext] || "application/octet-stream", "Cache-Control": "no-store" }
      if (req.method === "HEAD") { headers["Content-Length"] = String(fs.statSync(full).size); return new Response(null, { headers }) }
      return new Response(fs.readFileSync(full), { headers })
    }
    // 素材管理系统：扫描根目录（含子目录，限量）下的图片/视频/音频/设计稿文件
    if (p === "/api/fs/assets" && req.method === "GET") {
      const q = new URL(req.url).searchParams
      // 不传 root 时给手机端用资料库素材目录（PC 端一直显式传 root）
      const root = q.get("root") || DATA.knowledge.assets
      const rootFull = fsResolve("", root)
      if (!rootFull) return json({ items: [], root })
      if (!fs.existsSync(rootFull)) fs.mkdirSync(rootFull, { recursive: true })
      const items = scanAssetItems(rootFull)
      // 按类型排序，图片优先，同类型按修改时间新的在前
      items.sort((a, b) => {
        const order: Record<string, number> = { image: 0, video: 1, audio: 2, design: 3, doc: 4 }
        return (order[a.type] - order[b.type]) || a.name.localeCompare(b.name)
      })
      return json({ items, root })
    }

    // ===== 附件上传与预览 =====
    // 上传落到当前对话工作目录（项目文件夹）下的 attachments/，子代理可直接 read_file
    if (p === "/api/upload" && req.method === "POST") {
      const b = await body(req)
      const name = String(b.name || "file").replace(/[\\/:*?"<>|]/g, "_").slice(0, 120)
      const mime = String(b.mime || "application/octet-stream").slice(0, 120)
      const b64 = String(b.data || "")
      if (!name || !b64) return json({ error: "缺少文件内容" }, 400)
      const size = Math.floor((b64.length * 3) / 4)
      if (size > 25 * 1024 * 1024) return json({ error: "文件超过 25MB 上限" }, 400)
      try {
        // 素材库上传：直接进 knowledge/assets，手机上「素材」页可见
        if (b.asset) {
          const dir = DATA.knowledge.assets
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
          const safe = `${Date.now().toString(36)}-${name}`
          fs.writeFileSync(path.join(dir, safe), Buffer.from(b64, "base64"))
          return json({ ok: true, name: safe, mime, size, url: `/api/fs/raw?path=${encodeURIComponent(safe)}&root=${encodeURIComponent(dir)}` })
        }
        const upSessId = String(b.sessionId || "")
        const upSess = upSessId ? getSession(upSessId) : null
        // 用逻辑路径（不 realpath）：项目目录可能是 junction，realpath 后的路径
        // 相对 projects 会变成 ../..，导致附件 URL 被 /api/file 的越界检查拒绝。
        const workRoot = resolveWorkRootPath(String(b.projectId || ""), upSessId, upSess?.workDir)
        const dir = path.join(workRoot, "attachments")
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
        const safe = `${Date.now().toString(36)}-${name}`
        fs.writeFileSync(path.join(dir, safe), Buffer.from(b64, "base64"))
        const relRoot = path.relative(PROJECTS_DIR, dir).split(path.sep).join("/")
        const relPath = `${relRoot}/${safe}`
        return json({ ok: true, name, mime, size, path: `attachments/${safe}`, url: `/api/file?p=${encodeURIComponent(relPath)}` })
      } catch (e: any) {
        return json({ error: e.message || "保存失败" }, 500)
      }
    }
    // 预览：只允许读 projects 目录内的文件（HEAD 用于发送前的存在性校验）
    if (p === "/api/file" && (req.method === "GET" || req.method === "HEAD")) {
      const rel = url.searchParams.get("p") || ""
      const abs = path.resolve(PROJECTS_DIR, rel.replace(/^[/\\]+/, ""))
      if (abs !== PROJECTS_DIR && !abs.startsWith(PROJECTS_DIR + path.sep)) return json({ error: "非法路径" }, 403)
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return json({ error: "文件不存在" }, 404)
      const ext = path.extname(abs).toLowerCase()
      const mimes: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".bmp": "image/bmp", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".json": "application/json", ".pdf": "application/pdf", ".zip": "application/zip" }
      const headers: Record<string, string> = { "Content-Type": mimes[ext] || "application/octet-stream", "Cache-Control": "no-store" }
      if (req.method === "HEAD") {
        headers["Content-Length"] = String(fs.statSync(abs).size)
        return new Response(null, { headers })
      }
      return new Response(fs.readFileSync(abs), { headers })
    }
    // 链接预览：抓取目标页的标题/描述/分享图，前端弹层预览（不跳转、不开新标签）
    if (p === "/api/link-preview" && req.method === "GET") {
      const raw = String(url.searchParams.get("url") || "").trim()
      let target: URL | null = null
      try {
        const u = new URL(raw)
        if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("unsupported protocol")
        target = u
      } catch {
        return json({ error: "链接无效" }, 400)
      }
      const t = target!
      try {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 8000)
        const res = await fetch(t.href, {
          signal: controller.signal,
          redirect: "follow",
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
          },
        })
        clearTimeout(timer)
        const ctype = String(res.headers.get("content-type") || "")
        const base = { url: t.href, title: t.hostname, description: "", siteName: t.hostname, image: "", favicon: "" }
        if (!/text\/html|application\/xhtml/i.test(ctype)) return json({ ok: true, ...base })
        const buf = await res.arrayBuffer()
        // 限流：最多解析前 400KB，避免超大页面拖慢预览
        const html = new TextDecoder("utf-8", { fatal: false }).decode(buf.slice(0, 400 * 1024))
        const pick = (re: RegExp) => { const m = html.match(re); return m ? m[1].trim() : "" }
        const decode = (s: string) => s
          .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ")
        const title = decode(pick(/<title[^>]*>([\s\S]*?)<\/title>/i))
        const ogTitle = decode(pick(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i) || pick(/<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:title["']/i))
        const ogDesc = decode(pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i) || pick(/<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:description["']/i))
        const desc = decode(pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) || pick(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i))
        const ogSite = decode(pick(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']*)["']/i) || pick(/<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:site_name["']/i))
        let image = decode(pick(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']*)["']/i) || pick(/<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:image["']/i))
        let favicon = pick(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]+href=["']([^"']+)["']/i) || pick(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["'][^"']*icon[^"']*["']/i)
        if (image) { try { image = new URL(image, t.href).href } catch { image = "" } }
        if (favicon) { try { favicon = new URL(favicon, t.href).href } catch { favicon = "" } }
        else favicon = t.origin + "/favicon.ico"
        return json({
          ok: true,
          url: t.href,
          title: title || ogTitle || t.hostname,
          description: ogDesc || desc || "",
          siteName: ogSite || t.hostname,
          image,
          favicon,
        })
      } catch (e: any) {
        return json({ ok: false, url: t.href, title: t.hostname, description: "", siteName: t.hostname, image: "", favicon: "", error: String(e?.message || e) })
      }
    }

    // 页面心跳：桌面壳靠它判断「窗口还在不在」，没有页面了服务自己退出
    if (p === "/api/alive") {
      lastPageAliveAt = Date.now()
      return json({ ok: true })
    }

    // Chat Sessions - 对话历史
    if (p === "/api/sessions" && req.method === "GET") return json(listSessions())
    if (p === "/api/sessions" && req.method === "POST") {
      const b = await body(req)
      const rawTitle = typeof b.title === "string" ? b.title.trim() : ""
      // 新建对话且用户输入了标题（ownFolder 由带标题新建的流程打标）：
      // 强制在项目目录下生成同名文件夹并绑定，之后该对话的所有产出都落在这里。
      // 自动标题（首条消息兜底）和继承当前项目的会话不走这条。
      const wantOwnFolder = b.ownFolder === true && !!rawTitle
      let projectId = typeof b.projectId === "string" && b.projectId ? b.projectId : undefined
      let workDir: string | undefined
      // 文件管理「在此目录开始会话」：绝对目录直接作为会话工作根，AI 以该目录为根
      if (typeof b.absWorkDir === "string" && /^[a-zA-Z]:[\\/]/.test(b.absWorkDir) && fs.existsSync(b.absWorkDir)) {
        try { if (fs.statSync(b.absWorkDir).isDirectory()) { workDir = b.absWorkDir; projectId = undefined } } catch {}
      }
      if (wantOwnFolder) {
        const folder = rawTitle.replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "untitled"
        ensureProjectsDir()
        // 有选中项目时，对话文件夹建在该项目目录下（projects/<项目>/<标题>）；
        // 没选项目才落到 projects 根目录并自成项目。
        const pj = (projectId || "").replace(/[\\/:*?"<>|]/g, "")
        // 已有项目：对话直接绑定项目根目录，AI 才能看到项目真实文件；
        // 再套一层同名子文件夹会让 AI 只看到一个空目录。只有没选项目时才新建同名项目。
        if (pj && fs.existsSync(path.join(PROJECTS_DIR, pj))) {
          projectId = pj
        } else {
          const pDir = path.join(PROJECTS_DIR, folder)
          if (!fs.existsSync(pDir)) fs.mkdirSync(pDir, { recursive: true })
          projectId = folder
        }
      }
      // 自动标题兜底（首条消息落盘时补建会话）可以复用同项目已有会话；
      // 但用户主动点「新建对话」时必须开新窗口，否则点了没反应，还接着写进旧对话里。
      const forceNew = b.forceNew === true
      if (!forceNew && projectId && !workDir) {
        const existing = listSessions().find((s) => s.projectId === projectId && !s.archived && !s.workDir)
        if (existing) return json(existing, 200)
      }
      const session: ChatSession = { id: `chat-${Date.now().toString(36)}`, title: rawTitle || "新对话", messages: b.messages || [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), archived: false, projectId, workDir }
      saveSession(session)
      return json(session, 201)
    }
    if (p.match(/^\/api\/sessions\/[^/]+$/) && req.method === "GET") {
      const s = getSession(decodeURIComponent(p.split("/")[3]))
      return s ? json(s) : json({ error: "Not found" }, 404)
    }
    if (p.match(/^\/api\/sessions\/[^/]+$/) && req.method === "PUT") {
      const id = decodeURIComponent(p.split("/")[3])
      const b = await body(req)
      const s = getSession(id)
      if (!s) return json({ error: "Not found" }, 404)
      const updated = { ...s, ...b, updatedAt: new Date().toISOString() }
      saveSession(updated)
      if (!updated.archived) {
        memoryConsolidator.maybeConsolidate(updated)
          .then(() => { try { syncYuanFromMemory(memoryStore) } catch {} })
          .catch((e: any) => logLine(`[Memory] Consolidator 触发失败: ${e.message?.slice(0, 80)}`))
      }
      return json(updated)
    }
    if (p.match(/^\/api\/sessions\/[^/]+$/) && req.method === "DELETE") {
      deleteSession(decodeURIComponent(p.split("/")[3]))
      return json({ ok: true })
    }
    if (p.match(/^\/api\/sessions\/[^/]+\/archive$/) && req.method === "POST") {
      const id = decodeURIComponent(p.split("/")[3])
      const s = getSession(id)
      if (!s) return json({ error: "Not found" }, 404)
      s.archived = !s.archived
      saveSession(s)
      return json(s)
    }

    // Stats
    if (p === "/api/stats" && req.method === "GET") {
      return json({
        issues: issueManager.getAll().length,
        wikiPages: wikiManager.getAll().length,
        reviews: reviewManager.getPendingReviews().length,
        inbox: inboxManager.getUnreadCount(),
        subagents: subAgentManager.getActive().length,
        plugins: pluginManager.list().length,
      })
    }

    // Events
    if (p === "/api/events" && req.method === "GET") {
      return json(eventBus.getHistory())
    }
    if (p === "/api/events/stats" && req.method === "GET") {
      return json(eventBus.getStats())
    }

    // 前端拿 WS token：连 3002/3003 时作为 query 带上
    if (p === "/api/ws-token" && req.method === "GET") {
      return json({ token: WS_TOKEN })
    }

    // 手机端入口：独立页面（PC 端 / 完全不受影响）
    if (p === "/m" || p === "/m/") return serveStatic("m/index.html")
    // Service Worker 放在 /m/sw.js，但需要控制 /m（无斜杠）本身
    if (p === "/m/sw.js") {
      return new Response(fs.readFileSync(path.join(WEB_DIR, "m", "sw.js")), {
        headers: {
          "Content-Type": "text/javascript; charset=utf-8",
          "Service-Worker-Allowed": "/m",
          "Cache-Control": "no-store"
        }
      })
    }

    // Static
    if (p === "/" || p === "/index.html") return serveStatic("index.html")
    if (p.startsWith("/")) return serveStatic(p.slice(1))

    return new Response("Not Found", { status: 404 })
  },
})

console.log(`\n[元] Web UI: http://localhost:${PORT}`)

// 定时任务：云定时（服务内 cron）+ 系统定时（Windows 计划任务）
startScheduler()
// 网盘同步：配置了并启用才会真正起定时器/文件监听
try {
  syncEngine.start()
} catch (e: any) {
  console.error("[Sync] 启动失败：", e?.message || e)
}

// === 内置浏览器画面 WebSocket（CDP screencast）===
const BROWSER_WS_PORT = Number(process.env.BROWSER_WS_PORT) || 3003
const browserWss = new WebSocketServer({
  port: BROWSER_WS_PORT,
  host: WS_HOST,
  verifyClient: (info, cb) => {
    const ok = wsTokenOk(info.req)
    cb(ok, ok ? undefined : 401, ok ? undefined : "Unauthorized")
  },
})
console.log(`[元] Built-in Browser WebSocket: ws://${WS_HOST}:${BROWSER_WS_PORT}`)

browserWss.on("connection", async (ws) => {
  const send = (payload: any) => {
    try {
      if (ws.readyState === 1) ws.send(JSON.stringify(payload))
    } catch {}
  }
  setFrameListener((data) => send({ type: "frame", data }))
  setPageWatcher((state) => send({ type: "loading", loading: state.loading, url: state.url }))
  setDownloadWatcher((info) => send({ type: "download", name: info.name, path: info.path }))
  void startScreencast()
  send({ type: "tabs", tabs: await panelTabs() })
  ws.on("message", async (raw) => {
    try {
      const msg = JSON.parse(String(raw))
      if (msg.type === "navigate") {
        const result = await panelNavigate(String(msg.url || ""))
        send({ type: "url", url: result.url, error: result.error })
        send({ type: "tabs", tabs: await panelTabs() })
      } else if (msg.type === "click") {
        await dispatchClick(Number(msg.x) || 0, Number(msg.y) || 0)
      } else if (msg.type === "scroll") {
        await dispatchScroll(Number(msg.x) || 640, Number(msg.y) || 400, Number(msg.dy) || 0)
      } else if (msg.type === "key") {
        await dispatchKey(String(msg.key || "Enter"))
      } else if (msg.type === "type") {
        await dispatchText(String(msg.text || ""))
      } else if (msg.type === "insert") {
        await panelInsertText(String(msg.text || ""))
      } else if (msg.type === "back") {
        send({ type: "url", url: await panelGoBack() })
      } else if (msg.type === "forward") {
        send({ type: "url", url: await panelGoForward() })
      } else if (msg.type === "reload") {
        send({ type: "url", url: await panelReload() })
      } else if (msg.type === "stop") {
        await panelStop()
      } else if (msg.type === "zoom") {
        send({ type: "zoom", factor: await panelSetZoom(Number(msg.factor) || 1) })
      } else if (msg.type === "newTab") {
        await panelNewTab(String(msg.url || ""))
        send({ type: "tabs", tabs: await panelTabs() })
        send({ type: "url", url: await panelUrl() })
      } else if (msg.type === "switchTab") {
        send({ type: "tabs", tabs: await panelSwitchTab(String(msg.id || "")) })
        send({ type: "url", url: await panelUrl() })
      } else if (msg.type === "closeTab") {
        send({ type: "tabs", tabs: await panelCloseTab(String(msg.id || "")) })
        send({ type: "url", url: await panelUrl() })
      } else if (msg.type === "tabs") {
        send({ type: "tabs", tabs: await panelTabs() })
      } else if (msg.type === "url") {
        send({ type: "url", url: await panelUrl() })
      }
    } catch {}
  })
  ws.on("close", () => {
    setFrameListener(null)
    setPageWatcher(null)
    setDownloadWatcher(null)
    void stopScreencast()
  })
})

// === Web Terminal WebSocket Server ===
const WS_PORT = Number(process.env.WS_PORT) || 3002
const wss = new WebSocketServer({ port: WS_PORT, host: "0.0.0.0" })
console.log(`[元] Web Terminal WebSocket: ws://localhost:${WS_PORT}`)

// 终端会话是「持久」的：WebSocket 断开只摘掉这个客户端，PTY 继续跑。
// 重新连上时先把缓冲区重放一遍，长命令不会因为刷新/断线就没了。
interface TermSession {
  pty: any
  buffer: string
  clients: Set<any>
}
let termSession: TermSession | null = null

function ensureTerminalSession(): TermSession {
  if (termSession) return termSession
  const isWindows = process.platform === "win32"
  const shell = isWindows ? "cmd.exe" : "/bin/bash"
  const args = isWindows ? ["/c", "cmd.exe"] : ["-l"]
  const pty = spawn(shell, args, {
    name: "xterm-256color",
    cols: 80,
    rows: 24,
    cwd: PROJECT_ROOT,
    env: {
      ...(process.env as Record<string, string>),
      TERM: "xterm-256color",
      COLORTERM: "truecolor",
      LANG: "en_US.UTF-8",
    },
  })
  const sess: TermSession = { pty, buffer: "", clients: new Set() }
  pty.onData((data: string) => {
    sess.buffer += data
    // 只留最近 200KB，够还原当前屏幕，不会无限涨
    if (sess.buffer.length > 300_000) sess.buffer = sess.buffer.slice(-200_000)
    for (const c of sess.clients) {
      if (c.readyState === 1) {
        try { c.send(data) } catch {}
      }
    }
  })
  pty.onExit(() => {
    console.log("[Terminal] Shell exited")
    if (termSession === sess) termSession = null
    for (const c of sess.clients) {
      try { if (c.readyState === 1) c.close() } catch {}
    }
    sess.clients.clear()
  })
  termSession = sess
  console.log(`[Terminal] Shell spawned: ${shell}, PID: ${pty.pid}`)
  return sess
}

wss.on("connection", (ws) => {
  const sess = ensureTerminalSession()
  sess.clients.add(ws)
  // 重连：先清屏再重放缓冲，避免和前端已有的屏幕内容叠在一起
  try {
    if (sess.buffer && ws.readyState === 1) ws.send("\x1b[2J\x1b[3J\x1b[H" + sess.buffer)
  } catch {}

  ws.on("message", (data: Buffer) => {
    const msg = data.toString()
    if (msg.startsWith("resize:")) {
      const [cols, rows] = msg.slice(7).split(":").map(Number)
      if (Number.isFinite(cols) && Number.isFinite(rows)) sess.pty.resize(cols, rows)
      return
    }
    try { sess.pty.write(msg) } catch {}
  })

  // 只摘客户端，不杀 PTY：关掉面板/刷新/断线之后回来，命令还在跑
  ws.on("close", () => sess.clients.delete(ws))
})

// 语音服务跟随项目一起启动：后台拉起并预热，点朗读即点即出
setTimeout(() => { void ensureVoiceServer() }, 800)

