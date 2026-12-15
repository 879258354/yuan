// 元 SubAgent System - Based on Jenny patterns

import { EventEmitter } from "events"
import * as fs from "fs"
import * as path from "path"
import { OpenAIProvider } from "../../../core/llm/src/providers/openai"
import { bash as bashTool } from "../../../core/tools/src/builtin"
import { wikiManager } from "../../wiki/src/wiki"
import { bookManager } from "../../books/src/books"
import { issueManager } from "../../issues/src/issue"
import { inboxManager } from "../../inbox/src/inbox"
import { activityTracker } from "./activity"
import type { ChatMessage } from "../../../core/llm/src/index"

// SubAgent Status
export type SubAgentStatus = "pending" | "running" | "completed" | "failed" | "cancelled" | "stalled"
export type SubAgentPhase = "initializing" | "awaiting_tools" | "tools_completed" | "final_response" | "running" | "writing" | "done" | "error"

// SubAgent Type (based on Jenny's specialization)
export type SubAgentType = "operator" | "researcher" | "writer" | "coder" | "analyst" | "sysadmin"

// Project root for file operations
const PROJECT_ROOT = path.resolve(__dirname, "../../../..")
const PROJECTS_DIR = path.join(PROJECT_ROOT, "projects")
// 子代理的工作目录：优先用派发时通过 context.workRoot 指定的目录（项目目录或
// 会话工作区）；没指定时退回 projects 根目录。绝不再默认用应用代码根目录——
// 否则子代理会把生成的代码写进源码仓库，污染代码与文件。
function agentWorkRoot(agent: SubAgent): string {
  const r = (agent as any)?.context?.workRoot
  return typeof r === "string" && r ? r : PROJECTS_DIR
}

// 目录内容列表（read_file 读到目录时、以及 list_dir 工具共用）
function listDirContents(absolutePath: string, label: string): string {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(absolutePath, { withFileTypes: true })
  } catch (e: any) {
    throw new Error(`无法读取目录 ${label}: ${e.message}`)
  }
  if (!entries.length) return `[目录] ${label} — 空目录`
  const sorted = entries
    .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1))
    .slice(0, 200)
  const lines = sorted.map(e => `${e.isDirectory() ? "[目录]" : "[文件]"} ${e.name}`)
  const more = entries.length > 200 ? `\n...(共 ${entries.length} 项，仅显示前 200)` : ""
  return `[目录] ${label} — ${entries.length} 项\n` + lines.join("\n") + more
}

function accumulateToolCallDelta(acc: any[], delta: any): void {
  const index = typeof delta.index === "number" ? delta.index : 0
  if (!acc[index]) {
    acc[index] = { id: delta.id || `call_${index}`, type: "function", function: { name: "", arguments: "" } }
  }
  const call = acc[index]
  if (delta.id) call.id = delta.id
  if (delta.function?.name) call.function.name += delta.function.name
  if (delta.function?.arguments) call.function.arguments += delta.function.arguments
}

// Parse text-protocol tool call from model output: {"tool":"name","params":{...}}
// Fallback for models that do not support the OpenAI tools/tool_calls parameter
function parseTextToolCall(content: string): { tool: string; params: any } | null {
  if (!content) return null
  const idx = content.indexOf('"tool"')
  if (idx === -1) return null
  const start = content.lastIndexOf("{", idx)
  if (start === -1) return null
  let depth = 0, end = -1, inStr = false, esc = false
  for (let i = start; i < content.length; i++) {
    const ch = content[i]
    if (esc) { esc = false; continue }
    if (ch === "\\") { esc = true; continue }
    if (ch === '"') { inStr = !inStr; continue }
    if (inStr) continue
    if (ch === "{") depth++
    else if (ch === "}") { depth--; if (depth === 0) { end = i; break } }
  }
  if (end <= start) return null
  try {
    const obj = JSON.parse(content.slice(start, end + 1))
    if (obj && typeof obj.tool === "string" && /^\w+$/.test(obj.tool)) {
      return { tool: obj.tool, params: obj.params || {} }
    }
  } catch {}
  return null
}

// Built-in tools available to subagents (Jenny pattern: each agent has its own toolset)
// Format: { type: "function", function: { name, description, parameters } }
const SUBAGENT_TOOLS = [
  { type: "function", function: { name: "bash", description: "执行Shell命令。", parameters: { type: "object", properties: { command: { type: "string", description: "要执行的命令" } }, required: ["command"] } } },
  { type: "function", function: { name: "read_file", description: "读取项目目录内的文件内容。", parameters: { type: "object", properties: { path: { type: "string", description: "文件路径" } }, required: ["path"] } } },
  { type: "function", function: { name: "list_dir", description: "列出目录内容，用于探索项目结构。对目录调 read_file 同样会返回列表。", parameters: { type: "object", properties: { path: { type: "string", description: "目录路径，省略则为项目根目录" } } } } },
  { type: "function", function: { name: "write_file", description: "写入项目目录内的文件。", parameters: { type: "object", properties: { path: { type: "string", description: "文件路径" }, content: { type: "string", description: "文件内容" } }, required: ["path", "content"] } } },
  { type: "function", function: { name: "execute_code", description: "执行JavaScript代码。", parameters: { type: "object", properties: { code: { type: "string", description: "JavaScript代码" } }, required: ["code"] } } },
  { type: "function", function: { name: "search_wiki", description: "搜索项目知识库，查找相关页面。", parameters: { type: "object", properties: { query: { type: "string", description: "搜索关键词" } }, required: ["query"] } } },
  { type: "function", function: { name: "create_page", description: "在知识库/笔记中新建一页（沉淀知识、写笔记、写读书笔记都用它）。", parameters: { type: "object", properties: { title: { type: "string", description: "页面标题（结论式）" }, content: { type: "string", description: "Markdown 正文" }, kind: { type: "string", description: "页面类型: wiki=知识库, note=笔记, book-summary=读书沉淀", enum: ["wiki", "note", "book-summary"] }, tags: { type: "array", items: { type: "string" }, description: "标签" } }, required: ["title", "content"] } } },
  { type: "function", function: { name: "list_books", description: "列出书架上的书（书名/作者/状态/阅读进度/摘录数）。", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "list_book_excerpts", description: "列出某本书的划词摘录与想法。", parameters: { type: "object", properties: { bookId: { type: "string", description: "书籍 ID" } }, required: ["bookId"] } } },
  { type: "function", function: { name: "list_issues", description: "列出所有任务/Issue。", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "list_inbox", description: "查看通知列表，包括任务分配、审核请求、完成通知等。", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "get_issue", description: "获取指定任务/Issue 的详情。", parameters: { type: "object", properties: { id: { type: "string", description: "Issue ID" } }, required: ["id"] } } },
  { type: "function", function: { name: "create_issue", description: "创建一个新任务/Issue。", parameters: { type: "object", properties: { title: { type: "string", description: "任务标题" }, description: { type: "string", description: "任务描述" }, priority: { type: "string", description: "优先级: low, medium, high", enum: ["low", "medium", "high"] } }, required: ["title"] } } },
  { type: "function", function: { name: "spawn_subagent", description: "生成一个子代理执行子任务（仅限一层）。", parameters: { type: "object", properties: { name: { type: "string", description: "子代理名称" }, task: { type: "string", description: "任务描述" }, agentType: { type: "string", description: "代理类型", enum: ["operator", "researcher", "writer", "coder", "analyst", "sysadmin"] } }, required: ["name", "task"] } } },
]

// Agent Type Config
const AGENT_TYPE_CONFIG: Record<SubAgentType, { systemPrompt: string; temperature: number; maxIterations: number }> = {
  operator: { systemPrompt: "You are a general-purpose AI assistant. Complete the given task efficiently and provide a clear response.", temperature: 0.7, maxIterations: 50 },
  researcher: { systemPrompt: "You are a research specialist. Search for information, analyze data, and provide comprehensive findings.", temperature: 0.2, maxIterations: 60 },
  writer: { systemPrompt: "You are a writing specialist. Create well-structured, clear, and engaging content.", temperature: 0.5, maxIterations: 40 },
  coder: { systemPrompt: "You are a coding specialist. Write clean, efficient, and well-documented code.", temperature: 0.1, maxIterations: 120 },
  analyst: { systemPrompt: "You are an analysis specialist. Analyze data, identify patterns, and provide insights.", temperature: 0.1, maxIterations: 60 },
  sysadmin: { systemPrompt: "You are a system administration specialist. Manage systems, diagnose issues, and provide solutions.", temperature: 0.1, maxIterations: 60 },
}

// SubAgent Interface
export interface SubAgent {
  id: string
  lineageId: string
  attempt: number
  name: string
  agentType: SubAgentType
  status: SubAgentStatus
  phase: SubAgentPhase
  task: string
  parentId?: string
  result?: string
  resultSummary?: string
  error?: { message: string; name: string; stack?: string }
  context?: Record<string, any>
  createdAt: Date
  updatedAt: Date
  completedAt?: Date
  lastProgressAt: Date
  iteration: number
  toolEvents: ToolEvent[]
  usage: Record<string, number>
  toolScope: ToolScope
}

// Tool Event
export interface ToolEvent {
  name: string
  status: "start" | "end"
  detail?: string
  durationMs?: number
}

// SubAgent Spawn Config
export interface SpawnConfig {
  name: string
  task: string
  agentType?: SubAgentType
  parentId?: string
  systemPrompt?: string
  model?: string
  temperature?: number
  maxTokens?: number
  quick?: boolean
  timeoutMs?: number
  source?: string
  context?: Record<string, any>
  toolScope?: ToolScope
  // resume 时携带的历史对话（不含 system），供 execute() 恢复到新代理上下文中
  resumeHistory?: { role: string; content: string }[]
  }

// LLM Config
export interface LLMConfig {
  apiKey: string
  baseURL?: string
  model?: string
}

// Send Result
export interface SendResult {
  mode: "injected" | "resumed" | "restarted"
  text: string
}

// Tool Scope (based on Jenny's tool isolation)
export interface ToolScope {
  allowedTools: string[]
  deniedTools: string[]
  readOnly?: boolean
}

// Agent Tool Scopes by type
const AGENT_TOOL_SCOPES: Record<SubAgentType, ToolScope> = {
  operator: { allowedTools: ["*"], deniedTools: [] },
  researcher: { allowedTools: ["read_file", "search_wiki", "create_page", "list_books", "list_book_excerpts", "list_issues", "get_issue"], deniedTools: ["write_file", "delete_file", "execute_code"] },
  writer: { allowedTools: ["read_file", "write_file", "search_wiki", "create_page", "list_books", "list_book_excerpts"], deniedTools: ["execute_code", "delete_file"] },
  coder: { allowedTools: ["read_file", "write_file", "execute_code"], deniedTools: ["delete_file"] },
  analyst: { allowedTools: ["read_file", "list_issues", "get_issue", "search_wiki", "create_page", "list_books", "list_book_excerpts"], deniedTools: ["write_file", "execute_code", "delete_file"] },
  sysadmin: { allowedTools: ["read_file", "write_file", "execute_code", "list_issues", "get_issue"], deniedTools: [] }
}

// ToolErrorBudget (based on Jenny's tool_execution.py)
// Three counters:
//   consecutive — reset to 0 on every successful tool call (detects flailing)
//   total       — never reset (detects alternating success/failure draining budget)
//   boundary    — safety violations counted separately
export class ToolErrorBudget {
  private consecutive = 0
  private total = 0
  private boundary = 0
  private readonly limit: number
  private readonly totalLimit: number
  private readonly boundaryLimit: number

  constructor(limit: number) {
    this.limit = limit
    this.totalLimit = limit * 2           // _TOTAL_BUDGET_MULTIPLIER
    this.boundaryLimit = Math.min(1, limit) // _SAFETY_BOUNDARY_ALLOWANCE
  }

  // Call after a successful tool execution (Jenny: credit())
  credit(): void {
    this.consecutive = 0
  }

  // Record an ordinary recoverable tool error
  // Returns the abort reason string, or null if still within budget
  spendOrdinary(): string | null {
    this.consecutive += 1
    this.total += 1
    if (this.consecutive > this.limit) {
      return `${this.consecutive} recoverable tool errors in a row (budget ${this.limit})`
    }
    if (this.total > this.totalLimit) {
      return `${this.total} recoverable tool errors in this run (budget ${this.totalLimit})`
    }
    return null
  }

  // Record a safety boundary violation (e.g., workspace escape)
  spendBoundary(): string | null {
    this.boundary += 1
    if (this.boundary > this.boundaryLimit) {
      return `${this.boundary} safety-boundary violations in this run (allowance ${this.boundaryLimit})`
    }
    return null
  }

  get isExhausted(): boolean {
    return this.consecutive > this.limit || this.total > this.totalLimit
  }
}

// Simple in-memory history store (Jenny pattern: save on success for resume)
interface StoredHistory {
  lineageId: string
  messages: { role: string; content: string; tool_calls?: any[]; tool_call_id?: string }[]
  result: string
  timestamp: number
}
const historyStore = new Map<string, StoredHistory>()

// SubAgent Manager - Based on Jenny patterns
export class SubAgentManager extends EventEmitter {
  private agents: Map<string, SubAgent> = new Map()
    private lineages: Map<string, { spec: SpawnConfig; attempt: number; taskId: string }> = new Map()
    private nextId = 1
  private llmConfig: LLMConfig | null = null
  
  // Concurrency settings (based on Jenny)
  private maxConcurrent = 5
  private reservedSlots = 1 // Reserved for quick tasks
  
  // Stall detection (based on Jenny)
  private stallThresholdMs = 300000 // 5 minutes
  private stallCheckIntervalMs = 15000 // 15 seconds
  private stallCheckTimer: NodeJS.Timeout | null = null
  
  // Tool error budget (based on Jenny)
  private toolErrorBudget = 3
  
  // Repudiated task IDs (for cancelled/superseded)
  private repudiatedTaskIds: Set<string> = new Set()

  // Pending injections (Jenny pattern: asyncio.Queue per task)
  private pendingInjections = new Map<string, string[]>()

  // History store reference (for resume)
  private historyStore = historyStore
  
  // Retention settings (based on Jenny)
  private retentionConfig = {
    maxRecentTasks: 3,        // Keep 3 most recent tasks
    retentionHours: 6,        // Keep tasks for 6 hours
    cleanupIntervalMs: 60000  // Check every minute
  }
  private retentionTimer: NodeJS.Timeout | null = null

  configure(config: LLMConfig): void {
    this.llmConfig = config
    this.startStallWatchdog()
    this.startRetentionCleanup()
  }

  private startStallWatchdog(): void {
    if (this.stallCheckTimer) return
    
    this.stallCheckTimer = setInterval(() => {
      const now = Date.now()
      for (const agent of this.agents.values()) {
        if (agent.status === "running") {
          const elapsed = now - agent.lastProgressAt.getTime()
          if (elapsed > this.stallThresholdMs) {
            agent.status = "stalled"
            this.emit("stalled", agent)
            this.emit("status-changed", agent, "running")
          }
        }
      }
    }, this.stallCheckIntervalMs)
  }

  private stopStallWatchdog(): void {
    if (this.stallCheckTimer) {
      clearInterval(this.stallCheckTimer)
      this.stallCheckTimer = null
    }
  }

  private startRetentionCleanup(): void {
    if (this.retentionTimer) return
    
    this.retentionTimer = setInterval(() => {
      const now = Date.now()
      const cutoff = now - this.retentionConfig.retentionHours * 60 * 60 * 1000
      
      // Get completed tasks sorted by completion time
      const completed = Array.from(this.agents.values())
        .filter(a => a.status === "completed" || a.status === "failed" || a.status === "cancelled")
        .sort((a, b) => (b.completedAt?.getTime() || 0) - (a.completedAt?.getTime() || 0))
      
      // Keep only the most recent tasks
      const toKeep = completed.slice(0, this.retentionConfig.maxRecentTasks)
      const toKeepIds = new Set(toKeep.map(a => a.id))
      
      // Remove expired tasks
      for (const agent of completed) {
        if (!toKeepIds.has(agent.id)) {
          const completedTime = agent.completedAt?.getTime() || 0
          if (completedTime < cutoff) {
            this.agents.delete(agent.id)
            this.lineages.delete(agent.lineageId)
            this.emit("retention-cleanup", agent)
          }
        }
      }
    }, this.retentionConfig.cleanupIntervalMs)
  }

  private stopRetentionCleanup(): void {
    if (this.retentionTimer) {
      clearInterval(this.retentionTimer)
      this.retentionTimer = null
    }
  }

  private checkCapacity(quick: boolean): void {
    const running = Array.from(this.agents.values()).filter(
      a => a.status === "running" || a.status === "pending"
    ).length

    if (running >= this.maxConcurrent) {
      throw new Error(`Concurrency limit reached (${running}/${this.maxConcurrent} running)`)
    }

    if (!quick) {
      const normalLimit = Math.max(1, this.maxConcurrent - this.reservedSlots)
      if (running >= normalLimit) {
        throw new Error(`Concurrency limit reached (${running}/${this.maxConcurrent} running, one slot reserved for quick tasks)`)
      }
    }
  }

  private generateLineageId(): string {
    return `lineage-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  }

  spawn(config: SpawnConfig): SubAgent {
    this.checkCapacity(config.quick ?? false)

    const id = `subagent-${this.nextId++}`
    const lineageId = this.generateLineageId()
    const agentType = config.agentType || "operator"
    const toolScope = config.toolScope || AGENT_TOOL_SCOPES[agentType]
    
    const agent: SubAgent = {
      id,
      lineageId,
      attempt: 1,
      name: config.name,
      agentType,
      status: "pending",
      phase: "initializing",
      task: config.task,
      parentId: config.parentId,
      context: config.context,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastProgressAt: new Date(),
      iteration: 0,
      toolEvents: [],
      usage: {},
      toolScope
    }

    this.agents.set(id, agent)
    this.lineages.set(lineageId, { spec: config, attempt: 1, taskId: id })
    this.emit("status-changed", agent, "pending")

    // Defer execution to the next microtask so callers can register
    // completion listeners before a fast task emits "completed".
    queueMicrotask(() => {
      this.execute(agent, config).catch(err => {
        agent.error = err instanceof Error ? { message: err.message, name: err.name, stack: err.stack } : { message: String(err), name: "Error" }
        this.updateStatus(agent, "failed")
        this.emit("failed", agent, agent.error)
      })
    })

    return agent
  }

  // Queue-then-spawn: capacity rejections retry until a slot frees (max ~120s),
  // so callers wait their turn instead of failing outright.
  async spawnQueued(config: SpawnConfig): Promise<SubAgent> {
    const started = Date.now()
    const queueWaitMs = 120000
    for (;;) {
      try {
        return this.spawn(config)
      } catch (e) {
        if (Date.now() - started > queueWaitMs) throw e
        await new Promise(r => setTimeout(r, 2000))
      }
    }
  }

  spawnAndWait(config: SpawnConfig): Promise<SubAgent> {
    const timeoutMs = config.timeoutMs ?? (config.quick ? 90000 : 180000)
    return this.spawnQueued(config).then((agent) => new Promise<SubAgent>((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        clearTimeout(timer)
        this.removeListener("completed", onCompleted)
        this.removeListener("failed", onFailed)
      }
      const onCompleted = (completedAgent: SubAgent) => {
        if (settled || completedAgent.id !== agent.id) return
        settled = true
        cleanup()
        resolve(completedAgent)
      }
      const onFailed = (failedAgent: SubAgent) => {
        if (settled || failedAgent.id !== agent.id) return
        settled = true
        cleanup()
        reject(new Error(`Subagent failed: ${failedAgent.error?.message || "unknown error"}`))
      }
      // Total execution timeout: a hung LLM call must not hold the slot forever
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        this.removeListener("completed", onCompleted)
        this.removeListener("failed", onFailed)
        agent.result = agent.result || ""
        agent.phase = "done"
        this.updateStatus(agent, "failed")
        agent.error = { message: `子代理执行超时（>${Math.round(timeoutMs / 1000)}s）`, name: "TimeoutError" }
        this.emit("failed", agent, agent.error)
        reject(new Error(`子代理执行超时（>${Math.round(timeoutMs / 1000)}s）`))
      }, timeoutMs)

      this.on("completed", onCompleted)
      this.on("failed", onFailed)
    }))
  }

  // Three-tier send dispatch (Jenny pattern)
  async send(targetId: string, message: string): Promise<SendResult> {
    const targetAgent = this.agents.get(targetId)

    // 1. Check if live and running → inject mid-run (Jenny: asyncio.Queue)
    const liveAgent = targetAgent && targetAgent.status === "running"
      ? targetAgent
      : (() => { for (const a of this.agents.values()) { if (a.status === "running" && a.lineageId === (targetAgent?.lineageId || targetId)) return a } return null })()
    if (liveAgent) {
      const queue = this.pendingInjections.get(liveAgent.id) || []
      queue.push(message)
      this.pendingInjections.set(liveAgent.id, queue)
      return { mode: "injected", text: `消息已注入到运行中的子代理 ${liveAgent.id}` }
    }

    // 2. Check if finished + history exists → resume by lineageId
    if (targetAgent) {
      const lineageHistory = this.historyStore.get(targetAgent.lineageId)
      if (lineageHistory && (targetAgent.status === "completed" || targetAgent.status === "failed")) {
        const newAgent = this.spawn({
          name: `${targetAgent.name}-resumed`,
          task: `${targetAgent.task}\n\n[续接消息] ${message}`,
          agentType: targetAgent.agentType,
          parentId: targetAgent.parentId,
          source: "resume",
          context: { ...targetAgent.context, resumedFrom: targetAgent.id },
          // 恢复历史对话，让新代理接着上文继续而不是失忆
          resumeHistory: lineageHistory.messages.filter(m => m.role !== "system"),
        })
        return { mode: "resumed", text: `从历史记录恢复并重启为 ${newAgent.id}` }
      }
    }

    // 3. Fallback: restart from scratch
    if (targetAgent) {
      const newAgent = this.spawn({
        name: `${targetAgent.name}-restart`,
        task: `${targetAgent.task}\n\n[追加指令] ${message}`,
        agentType: targetAgent.agentType,
        parentId: targetAgent.parentId,
        source: "restart",
        context: { ...targetAgent.context, restartedFrom: targetAgent.id },
      })
      return { mode: "restarted", text: `任务已重启为 ${newAgent.id}` }
    }

    return { mode: "restarted", text: "目标未找到，已创建新任务" }
  }

  private checkToolPermission(agent: SubAgent, toolName: string): boolean {
    const { allowedTools, deniedTools } = agent.toolScope
    
    // Check denied list first
    if (deniedTools.includes(toolName)) {
      return false
    }
    
    // Check allowed list
    if (allowedTools.includes("*")) {
      return true
    }
    
    return allowedTools.includes(toolName)
  }

  private markProgress(agent: SubAgent): void {
    agent.lastProgressAt = new Date()
    if (agent.status === "stalled") {
      this.updateStatus(agent, "running")
    }
  }

  private async execute(agent: SubAgent, config: SpawnConfig): Promise<void> {
    try {
      this.updateStatus(agent, "running")
      activityTracker.track(agent.id, "started", agent.task)
      agent.phase = "running"

      if (!this.llmConfig) {
        throw new Error("LLM not configured. Call configure() first.")
      }

      const provider = new OpenAIProvider(this.llmConfig.apiKey, this.llmConfig.baseURL)
      // 模型只来自两处：本次 spawn 指定，或全局 configure 的用户选择。
// 不再兜底到具体模型名——那会绕过用户设置，让子代理用上与主代理不同的模型。
const model = config.model || this.llmConfig?.model
if (!model) throw new Error("未配置模型：请在设置中指定要使用的模型")
      const agentType = AGENT_TYPE_CONFIG[agent.agentType]
const systemPrompt = config.systemPrompt || agentType.systemPrompt
        // 每种代理类型的 temperature 必须真正传给 provider，否则配置静默失效
        const temperature = config.temperature ?? agentType.temperature
        // 全程是否真的写入过文件：用于识别"只讲方案、没动手"的假完成。
      let producedFiles = false
      const maxIterations = agentType.maxIterations

      // Build filtered tool list based on agent type scope
      const allowedTools = this.getFilteredTools(agent)

      // Text protocol hint (compatibility for models without OpenAI tools support)
      const toolProto = allowedTools.length > 0
        ? `
## 工具使用规则
可用工具：${allowedTools.map((t: any) => t.function?.name || t.name).join("、")}

1. **必须先调用工具真正执行任务**，不要只输出文字方案、计划或想法；说明性文字放在工具调用之后。
2. 动手前先用 read_file / list_dir 确认真实文件与内容，不要凭记忆拼路径。
3. 读取/搜索到的内容只用于你自己的判断，不要在最终答复里复述原文或逐段引用；只给结论与关键位置。
4. 需要产出或修改文件时，必须调用写文件工具实际落盘；大文件分段写入（先骨架，再用 edit_file 追加或替换）。
5. 只有当原生函数调用不可用时，才改用一行 JSON 文本：{"tool":"工具名","params":{参数}}，该形式会被识别为工具调用。
6. 工具失败时先检查错误与参数、判断根因，再修正参数或换方案；不要原样重复失败调用，也不要把失败当成功。
7. 任务完成后直接输出最终答复，不要继续输出 {"tool":...}。
`
        : ""

      // 从文件系统生成真实的目录结构（带缓存）。
// 手写的结构说明会过时，模型按过期说明拼路径照样"文件不存在"。
function describeProjectLayout(root: string): string {
  const lines: string[] = []
  const walk = (dir: string, depth: number, prefix: string) => {
    if (depth > 2) return
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    const dirs = entries.filter(e => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules").sort((a, b) => a.name.localeCompare(b.name))
    const files = entries.filter(e => e.isFile()).sort((a, b) => a.name.localeCompare(b.name))
    for (const d of dirs.slice(0, 20)) {
      lines.push(`${prefix}${d.name}/`)
      walk(path.join(dir, d.name), depth + 1, prefix + "  ")
    }
    if (files.length) lines.push(`${prefix}(${files.map(f => f.name).slice(0, 8).join(", ")})`)
  }
  try {
    walk(root, 0, "  ")
  } catch {}
  return lines.join("\n")
}

      // 项目环境说明：必须告诉子代理**它自己的**工作目录。
// 此前这里硬编码 PROJECT_ROOT（应用代码仓），模型按 packages/ 拼路径，
// 而附件/产出实际在会话工作目录里——这就是"文件不存在"的根因。
      const agentRoot = agentWorkRoot(agent)
      const specPath = String((config.context as any)?.specPath || "").trim()
      const projectContext = `
## 工作环境
- 工作目录（所有文件操作的基准）：${agentRoot}
- 真实目录结构（来自文件系统）：
\`\`\`
${describeProjectLayout(agentRoot) || "(空目录)"}
\`\`\`
- 路径一律相对于工作目录填写，例如 attachments/xxx.jpg
- 拿不准时先调 list_dir，不要凭印象拼路径${specPath ? `\n- 规格文档：${specPath}（开工前先 read_file 阅读，严格按验收标准实现）` : ""}
${/researcher|writer|analyst/.test(agent.agentType) ? `
## 知识库纪律
你拥有四块可持久化的资产：知识库(search_wiki/create_page)、我的笔记(create_page kind=note)、书架(list_books/list_book_excerpts)、待办清单(create_issue/list_issues)。结论要写成可复用的知识：先结论后细节、一页一事、步骤用列表、流程用 mermaid；不要写无来源的事实；发现与其他来源矛盾时两个值都写上并标注。用户问"之前/书里/笔记里有什么"时先用工具检索再回答。` : ""}`

      // Messages history (Jenny pattern: mutable array across iterations)
      const userContent = String(agent.task || "").trim() || "请根据系统指令与上下文完成任务。"
      // 上游（主代理）随任务带过来的图片：作为多模态内容直接进首条消息，
      // 让模型"看到"图片，而不是让模型用 read_file 读二进制（读出来是乱码）。
      const taskImages: string[] = Array.isArray((config.context as any)?.images)
        ? (config.context as any).images.filter((u: any) => typeof u === "string" && u.startsWith("data:image/")).slice(0, 4)
        : []
      const userMsg: any = taskImages.length
        ? { role: "user", content: [{ type: "text", text: userContent }, ...taskImages.map((u: string) => ({ type: "image_url", image_url: { url: u } }))] }
        : { role: "user", content: userContent }
      const messages: { role: string; content: any; tool_calls?: any[]; tool_call_id?: string }[] = [
        { role: "system", content: systemPrompt + projectContext + toolProto },
        // resume 的代理必须恢复历史上下文，否则等于失忆重来
        ...(config.resumeHistory || []).filter(m => m.role !== "system"),
        userMsg,
      ]

      // Tool error budget (Jenny pattern: consecutive + total)
      const budget = new ToolErrorBudget(this.toolErrorBudget)

      for (let iteration = 0; iteration < maxIterations; iteration++) {
        // Check cancellation before each iteration
        if (agent.status === "cancelled") {
          break
        }

        // 注入运行期间收到的消息（send → inject），必须在本次 LLM 调用之前，
        // 否则消息会被丢弃而调用方收到"已注入"的假成功
        for (const injected of this.drainInjections(agent.id)) {
          messages.push({ role: "user", content: `[中途指令] ${injected}` })
        }

        agent.iteration = iteration
        this.markProgress(agent)
        // 每轮开始都要推送状态：否则上一轮的 "工具完成" 会一直挂在界面上，
        // 用户看不到"正在生成回复"这个真实进度。
        agent.phase = iteration === 0 ? "running" : "writing"
        this.emit("status-changed", agent, "tools_completed")

        // ① Stream LLM output so progress is visible while the model is working.
        // 写代码/长文稿这类任务一次生成可能几分钟，60s 会把它们全砍了
        const LLM_CALL_TIMEOUT_MS = 300000
        // 渠道会间歇性返回 get_channel_failed（实测连续 5 次 500 后第 6 次成功），
        // 渠道间歇性 get_channel_failed：重试起手快、逐步放缓，尽快穿过抖动窗口。
        const LLM_RETRY_DELAYS = [300, 500, 800, 1200, 1800, 2500, 3500, 5000]
        let content = ""
        let toolCalls: any[] = []
        let emittedContentLength = 0
        let lastLlmErr: any = null
        let reasoningBuf = ""
        for (let llmTry = 0; llmTry < 10; llmTry++) {
          const streamController = new AbortController()
          let streamTimedOut = false
          const streamTimeout = setTimeout(() => {
            streamTimedOut = true
            streamController.abort()
          }, LLM_CALL_TIMEOUT_MS)
          try {
            content = ""
            toolCalls = []
            emittedContentLength = 0
            reasoningBuf = ""
            const consumeStream = async () => {
              for await (const event of provider.streamChat(model, messages as ChatMessage[], allowedTools, temperature, streamController.signal)) {
                if (event.type === "text" && event.data) {
                  content += String(event.data)
                  // Text-protocol tool calls are parsed only after completion; don't expose their JSON as progress.
                  const trimmed = content.trimStart()
                  const lowerTrimmed = trimmed.toLowerCase()
                  const possibleJsonFence = "```json".startsWith(lowerTrimmed)
                    || /^```json(?:\s|$)/i.test(trimmed)
                  const fencedToolCall = possibleJsonFence
                    && (trimmed.length < 128 || /"tool"\s*:/.test(trimmed))
                  if (!trimmed.startsWith("{") && !fencedToolCall && trimmed) {
                    const chunk = content.slice(emittedContentLength)
                    emittedContentLength = content.length
                    if (chunk.trim()) this.emit("output", agent, chunk)
                  }
                } else if (event.type === "tool_call" && event.data) {
                  accumulateToolCallDelta(toolCalls, event.data)
                } else if (event.type === "reasoning" && event.data) {
                  // 记录推理原文：无输出/只讲方案时附上，才能判断是"决定不做"还是"被截断"
                  reasoningBuf += String(event.data)
                }
              }
            }
            await consumeStream()
            lastLlmErr = null
            break
          } catch (e: any) {
            lastLlmErr = streamTimedOut
              ? new Error(`LLM调用超时（${LLM_CALL_TIMEOUT_MS / 1000}s无响应）`)
              : e
            const msg = String(lastLlmErr?.message || lastLlmErr)
            const retryable = /get_channel_failed|无可用渠道|429|rate.?limit|请求过于频繁|timed? ?out|超时|ECONN|fetch failed/i.test(msg)
            // 空流类故障重试收益很低（同一请求重复失败），最多试 2 次就如实上报。
            const emptyOutput = /空流|无有效输出|只输出推理/.test(msg)
            console.error(`[SubAgent] ${agent.id} LLM 第 ${llmTry + 1} 次调用失败: ${msg.slice(0, 200)}`)
            this.markProgress(agent)
            activityTracker.track(agent.id, "progress", `LLM 第 ${llmTry + 1} 次调用失败${retryable ? "，即将重试" : ""}：${msg.slice(0, 80)}`)
            // Once visible text or a tool call has been produced, retrying would duplicate work/output.
            if (!retryable || llmTry === 9 || (emptyOutput && llmTry >= 2) || emittedContentLength > 0 || toolCalls.some(Boolean)) throw lastLlmErr
            await new Promise(r => setTimeout(r, LLM_RETRY_DELAYS[llmTry] ?? 7000))
          } finally {
            clearTimeout(streamTimeout)
          }
        }
        if (!content && !toolCalls.length && lastLlmErr) throw lastLlmErr
        // 模型这一轮既没给文本也没给工具调用（只有空白也算没给）：
        // 不能标成 completed，否则用户看到的是"任务完成但什么都没发生"。
        if (!content.trim() && !toolCalls.length) {
          activityTracker.track(agent.id, "progress", `迭代 ${iteration + 1} 模型无输出（空流）`)
          const thinking = reasoningBuf.trim().slice(0, 300)
          throw new Error(`模型本轮无有效输出（按超时处理）${thinking ? `；模型推理原文: ${thinking}` : ""}`)
        }
        this.markProgress(agent)
        let textMode = false
        activityTracker.track(agent.id, "progress", `迭代 ${iteration + 1}/${maxIterations}，输出 ${content.length} 字符`)

        // ② Text protocol fallback for models without tools support
        if (toolCalls.length === 0 && iteration < maxIterations - 1) {
          const textCall = parseTextToolCall(content)
          if (textCall) {
            toolCalls = [{ id: `tc-${iteration}-${Date.now().toString(36)}`, function: { name: textCall.tool, arguments: JSON.stringify(textCall.params || {}) } }]
            textMode = true
          }
        }

        // Flush withheld text only when it wasn't a text-protocol tool call.
        if (content && !textMode && emittedContentLength < content.length) {
          this.emit("output", agent, content.slice(emittedContentLength))
          activityTracker.track(agent.id, "output", content.slice(0, 200))
        }

        // ② If no tool calls → final response
        if (toolCalls.length === 0) {
          // 产出型子代理全程没写入过任何文件，就是把方案讲一遍当成完成：
          // 用户会以为做完了，代码其实没动。如实按失败处理。
          if (iteration > 0 && !producedFiles && /^(coder|operator|writer|sysadmin)$/.test(agent.agentType)) {
            const said = (content || "").trim().slice(0, 200)
            throw new Error(`模型只描述了方案，没有实际写入任何文件${said ? `（模型原话: ${said}）` : ""}`)
          }
          agent.result = content
          agent.resultSummary = content.slice(0, 200)
          agent.phase = "done"
          this.updateStatus(agent, "completed")
          activityTracker.track(agent.id, "completed", agent.resultSummary || "")

          // Save history for potential resume (Jenny pattern)
          this.historyStore.set(agent.lineageId, {
            lineageId: agent.lineageId,
            messages,
            result: content,
            timestamp: Date.now(),
          })

          this.emit("completed", agent, content)
          return
        }

        // ③ Tool calls present → execute tools
        agent.phase = "awaiting_tools"
        this.emit("status-changed", agent, "running")

        // Build assistant message (text mode: plain content only)
        messages.push(textMode ? { role: "assistant", content } : {
          role: "assistant",
          content,
          tool_calls: toolCalls.map((tc: any) => ({
            id: tc.id,
            type: "function",
            function: {
              name: tc.function?.name || tc.name,
              arguments: typeof tc.function?.arguments === "string"
                ? tc.function.arguments
                : JSON.stringify(tc.function?.arguments || tc.arguments || {}),
            },
          })),
        })

        // Execute each tool call
        const toolResults: { role: string; content: string; tool_call_id?: string; toolName?: string }[] = []
        for (const tc of toolCalls) {
          const toolName = tc.function?.name || tc.name
          let toolArgs: Record<string, any> = {}

          // 没有工具名的调用直接跳过：多为模型输出被截断或渠道返回不完整结构。
          // 此前会走到 default 分支报"未知工具: undefined"。
          if (!toolName) {
            const error = "工具调用缺少名称，可能是模型输出被截断；请重新生成调用或改用其他方式。"
            const toolName = "(未命名)"
            toolResults.push({
              role: "tool",
              tool_call_id: tc.id,
              toolName,
              content: `[工具错误] ${error}`,
            })
            agent.toolEvents.push({ name: toolName, status: "end", detail: error, durationMs: 0 })
            this.markProgress(agent)
            this.emit("tool_error", agent, toolName, new Error(error))
            const abortReason = budget.spendOrdinary()
            if (abortReason) throw new Error(`工具错误预算耗尽: ${abortReason}`)
            continue
          }

          // Parse tool arguments
          try {
            const rawArgs = tc.function?.arguments || tc.arguments || "{}"
            toolArgs = typeof rawArgs === "string" ? JSON.parse(rawArgs) : rawArgs
          } catch {
            toolArgs = { _raw: tc.function?.arguments || tc.arguments }
          }

          // Record tool event
          const toolStart = Date.now()
          const toolEvent = { name: toolName, status: "start" as const, detail: JSON.stringify(toolArgs).slice(0, 100) }
          agent.toolEvents.push(toolEvent)
          this.markProgress(agent)
          this.emit("tool_start", agent, toolName, toolArgs)
          activityTracker.track(agent.id, "progress", `工具开始: ${toolName}`)

          // Check tool permission (Jenny pattern: enforce scope)
          if (!this.checkToolPermission(agent, toolName)) {
            const deniedResult = `[权限拒绝] 子代理类型 "${agent.agentType}" 不允许使用工具 "${toolName}"`
            toolResults.push({ role: "tool", tool_call_id: tc.id, toolName, content: deniedResult })
            agent.toolEvents.push({ name: toolName, status: "end" as const, detail: "denied", durationMs: Date.now() - toolStart })
            this.emit("tool_error", agent, toolName, new Error("权限拒绝"))
            const boundaryAbort = budget.spendBoundary()
            if (boundaryAbort) {
              throw new Error(`安全边界预算耗尽: ${boundaryAbort}`)
            }
            continue
          }

          // Execute the tool
          try {
            const result = await this.executeSubAgentTool(toolName, toolArgs, agent)
            toolResults.push({ role: "tool", tool_call_id: tc.id, toolName, content: result })
            agent.toolEvents.push({ name: toolName, status: "end" as const, durationMs: Date.now() - toolStart })
            if (/(write|edit_file|create_file|apply_patch|delete_file|mkdir|save_file)/i.test(toolName)) producedFiles = true
            this.markProgress(agent)
            this.emit("tool_end", agent, toolName, result)
            activityTracker.track(agent.id, "progress", `工具完成: ${toolName}`)
            budget.credit() // Reset consecutive counter on success (Jenny pattern)
          } catch (toolErr) {
            const errorMsg = toolErr instanceof Error ? toolErr.message : String(toolErr)
            toolResults.push({ role: "tool", tool_call_id: tc.id, toolName, content: `[工具错误] ${errorMsg}` })
            agent.toolEvents.push({ name: toolName, status: "end" as const, detail: errorMsg, durationMs: Date.now() - toolStart })
            this.markProgress(agent)
            this.emit("tool_error", agent, toolName, toolErr instanceof Error ? toolErr : new Error(errorMsg))

            const abortReason = budget.spendOrdinary()
            if (abortReason) {
              throw new Error(`工具错误预算耗尽: ${abortReason}`)
            }
          }
        }

        // Append tool results to messages (text mode feeds results back as user turns)
        if (textMode) {
          for (const r of toolResults) {
            messages.push({ role: "user", content: `[工具 ${r.toolName || "unknown"} 结果]\n${String(r.content).slice(0, 2000)}` })
          }
        } else {
          messages.push(...toolResults)
        }
        agent.phase = "tools_completed"
        this.emit("status-changed", agent, "running")

        // Continue to next iteration
        continue
      }

      // Max iterations reached
      agent.result = agent.result || "达到最大迭代次数，任务可能未完成"
      agent.resultSummary = agent.result.slice(0, 200)
      agent.phase = "done"
      this.updateStatus(agent, "completed")
      activityTracker.track(agent.id, "completed", agent.resultSummary)
      this.emit("completed", agent, agent.result)

    } catch (error) {
      agent.error = error instanceof Error ? { message: error.message, name: error.name, stack: error.stack } : { message: String(error), name: "Error" }
      agent.phase = "error"
      this.updateStatus(agent, "failed")
      activityTracker.track(agent.id, "failed", agent.error.message)
      this.emit("failed", agent, agent.error)
    }
  }

  // Get tools filtered by agent type scope (Jenny pattern)
  private getFilteredTools(agent: SubAgent): any[] {
    if (agent.toolScope.allowedTools.includes("*")) {
      return SUBAGENT_TOOLS
    }

    const allowed = new Set(agent.toolScope.allowedTools)
    return SUBAGENT_TOOLS.filter(t => allowed.has(t.function.name))
  }

  // Execute a single tool by name (Jenny pattern: centralized tool dispatch)
  private async executeSubAgentTool(name: string, args: Record<string, any>, agent: SubAgent): Promise<string> {
    switch (name) {
      case "read_file": {
        const requestedPath = String(args.path || "").trim()
        // 不限制目录：子代理需要能读任意位置的代码文件
        const absolutePath = path.resolve(agentWorkRoot(agent), requestedPath)
        if (!fs.existsSync(absolutePath)) {
          throw new Error(`文件不存在: ${absolutePath}（原始入参: ${requestedPath}）`)
        }
        // 目录返回列表：子代理探索结构时常对目录调 read_file
        if (fs.statSync(absolutePath).isDirectory()) {
          return listDirContents(absolutePath, absolutePath)
        }
        const content = fs.readFileSync(absolutePath, "utf-8")
        // 默认不截断；设了 YUAN_MAX_TOOL_OUTPUT_CHARS 才封顶。
        const readLimit = Math.max(0, Number(process.env.YUAN_MAX_TOOL_OUTPUT_CHARS || 0) || 0)
        return readLimit > 0 && content.length > readLimit ? content.slice(0, readLimit) + "\n...[内容已截断]" : content
      }

      case "list_dir": {
        const dirArg = String(args.path || ".").trim() || "."
        const dirPath = path.resolve(agentWorkRoot(agent), dirArg)
        if (!fs.existsSync(dirPath)) {
          throw new Error(`目录不存在: ${dirPath}（原始入参: ${dirArg}）`)
        }
        if (!fs.statSync(dirPath).isDirectory()) {
          throw new Error(`不是目录(是文件): ${dirPath}`)
        }
        return listDirContents(dirPath, dirPath)
      }

      case "write_file": {
        const writePath = String(args.path || "").trim()
        const absoluteWritePath = path.resolve(agentWorkRoot(agent), writePath)
        // 不限制目录：子代理需要能在任意位置创建代码文件
        const dir = path.dirname(absoluteWritePath)
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(absoluteWritePath, args.content || "", "utf-8")
        return `文件已写入: ${absoluteWritePath}`
      }

      case "bash": {
        const command = String(args.command || "").trim()
        if (!command) return "[错误] 命令为空"
        return bashTool({ ...args, command }, { projectRoot: agentWorkRoot(agent) } as any)
      }

      case "execute_code": {
        const code = String(args.code || "")
        // 完整执行环境：真实 require（含 child_process/spawn）+ process。
        // 此前的白名单沙箱会把子代理需要的 execSync/spawn 全挡掉，导致无法编译/测试自己写的代码。
        const logs: string[] = []
        const fmt = (a: any) => { try { return typeof a === "string" ? a : JSON.stringify(a) ?? String(a) } catch { return String(a) } }
        const logFn = (...args: any[]) => { logs.push(args.map(fmt).join(" ")) }
        const sandbox = {
          log: logFn,
          print: logFn,
          require: require,
          process: process,
          console: { log: logFn, error: logFn, warn: logFn, info: logFn, debug: logFn, trace: logFn },
        }
        const fnBody = "var { log, print, require, console, process } = arguments[0]; (function() { " + code + " })()"
        const fn = new Function(fnBody)
        try {
          fn(sandbox)
          return logs.length > 0 ? logs.join("\n") : "executed (no output)"
        } catch (e) {
          return "[执行错误] " + (e instanceof Error ? e.message : String(e))
        }
      }

      case "search_wiki": {
        try {
          const query = String(args.query || "")
          let pages = wikiManager.search(query)
          const cleaned = query
            .replace(/[\s，。！？、,.!?;；:：“”"'‘’（）()\[\]【】<>《》]/g, "")
            .replace(/有没有|是否存在|是否|查询|查找|搜索|检索|知识库|笔记本?|记录|里面|里|中|的|吗|呢|这个词|这个|内容|是什么|什么|请|帮我|一下|关于|相关/g, "")
          // 整句当关键词会落空 → 去停用词再试；词比正文长 → 二元字组兜底
          if (!pages.length && cleaned && cleaned !== query) pages = wikiManager.search(cleaned)
          if (!pages.length && cleaned.length >= 2) {
            const seen = new Set<string>()
            pages = []
            for (let i = 0; i < cleaned.length - 1 && pages.length < 5; i++) {
              for (const p of wikiManager.search(cleaned.slice(i, i + 2))) {
                if (!seen.has(p.id)) { seen.add(p.id); pages.push(p) }
              }
            }
          }
          if (!pages.length) return "[]"
          return JSON.stringify(pages.map(p => {
            // 与 builtin.search_wiki 保持一致：剥离 frontmatter/标题行/多余空行，
            // 返回真正的正文，否则模型只看到标题行会误判"没搜到/正文是空的"
            const body = String(p.content || "")
              .replace(/<!--[\s\S]*?-->/g, "")
              .replace(/^\s*#\s+.*$/m, "")
              .replace(/[ \t]+\n/g, "\n")
              .replace(/\n{2,}/g, "\n")
              .trim()
            return { title: p.title, id: p.id, kind: p.kind, content: body.slice(0, 800) || "（正文为空）" }
          }))
        } catch {
          return "知识库搜索失败"
        }
      }

      case "create_page": {
        try {
          const kind = ["wiki", "note", "book-summary"].includes(String(args.kind)) ? String(args.kind) : "note"
          const page = wikiManager.createPage(String(args.title || "").trim(), String(args.content || ""), {
            kind,
            tags: Array.isArray(args.tags) ? args.tags : [],
            source: "subagent",
          })
          return `已创建页面: ${page.title}（id:${page.id}, 类型:${kind}）。其他页可用 [[" + page.title + "]] 链接它`
        } catch (e: any) {
          return "创建页面失败: " + (e?.message || e)
        }
      }

      case "list_books": {
        try {
          const books = bookManager.list()
          return JSON.stringify(books.map(b => ({
            id: b.id, title: b.title, author: b.author, status: b.status,
            progress: b.progress.percent, format: b.format, excerpts: bookManager.listExcerpts(b.id).length,
          })))
        } catch {
          return "书架读取失败"
        }
      }

      case "list_book_excerpts": {
        try {
          const list = bookManager.listExcerpts(String(args.bookId || ""))
          if (!list.length) return "这本书还没有摘录"
          return JSON.stringify(list.map(e => ({ id: e.id, chapter: e.chapter, text: e.text, note: e.note })))
        } catch {
          return "摘录读取失败"
        }
      }

      case "list_issues": {
        const issues = issueManager.getAll()
        return JSON.stringify(issues.map(i => ({ id: i.id, title: i.title, status: i.status, priority: i.priority })))
      }

      case "list_inbox": {
        const items = inboxManager.getItems()
        return JSON.stringify(items.map(i => ({ id: i.id, type: i.type, severity: i.severity, title: i.title, message: i.message, read: i.read })))
      }

      case "get_issue": {
        const issue = issueManager.get(args.id || "")
        return issue ? JSON.stringify(issue) : "任务不存在"
      }

      case "create_issue": {
        const newIssue = issueManager.create({
          title: args.title || "未命名任务",
          description: args.description || "",
          priority: args.priority || "medium",
        })
        return JSON.stringify({ id: newIssue.id, title: newIssue.title, status: newIssue.status })
      }

      case "spawn_subagent": {
        // Jenny pattern: only operator can spawn, one level deep
        if (agent.agentType !== "operator") {
          return "[权限拒绝] 只有 operator 类型可以生成子代理"
        }
        const childName = args.name || `child-${Date.now().toString(36)}`
        const childTask = args.task || "无描述任务"
        const child = this.spawn({
          name: childName,
          task: childTask,
          agentType: (args.agentType as SubAgentType) || "operator",
          parentId: agent.id,
          source: "subagent",
        })
        return `已生成子代理: ${child.id} (${child.agentType}) - ${child.name}`
      }

      default:
        return `未知工具: ${name}`
    }
  }

  // Drain pending injections for a task (Jenny pattern).
  // 返回待注入的消息，由调用方放进下一次 LLM 调用的 messages 中，
  // 否则运行中发给子代理的消息会被静默丢弃（接口却返回"已注入"的假成功）。
  private drainInjections(taskId: string): string[] {
    const injections = this.pendingInjections.get(taskId)
    if (!injections || injections.length === 0) return []
    this.pendingInjections.delete(taskId)
    return injections.splice(0, injections.length)
  }

  private updateStatus(agent: SubAgent, status: SubAgentStatus): void {
    const oldStatus = agent.status
    agent.status = status
    agent.updatedAt = new Date()

    if (status === "completed" || status === "failed" || status === "cancelled") {
      agent.completedAt = new Date()
    }

    this.emit("status-changed", agent, oldStatus)
  }

  getStatus(id: string): SubAgent | undefined {
    return this.agents.get(id)
  }

  getAll(): SubAgent[] {
    return Array.from(this.agents.values())
  }

  getActive(): SubAgent[] {
    return this.getAll().filter(
      a => a.status === "running" || a.status === "pending"
    )
  }

  cancel(id: string): boolean {
    const agent = this.agents.get(id)
    if (!agent) return false

    if (agent.status === "completed" || agent.status === "failed" || agent.status === "cancelled") {
      return false
    }

    this.repudiatedTaskIds.add(id)
    this.updateStatus(agent, "cancelled")
    activityTracker.track(agent.id, "cancelled", "用户取消")
    this.emit("cancelled", agent)
    return true
  }

  getHistory(): SubAgent[] {
    return this.getAll().sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  }

  clearHistory(): void {
    this.stopRetentionCleanup()
    this.stopStallWatchdog()
    this.agents.clear()
    this.lineages.clear()
    this.repudiatedTaskIds.clear()
  }

  // Status snapshot (for UI)
  getStatusSnapshot(): {
    running: SubAgent[]
    recent: SubAgent[]
    total: number
  } {
    const all = this.getAll()
    const running = all.filter(a => a.status === "running" || a.status === "pending")
    const recent = all
      .filter(a => a.status !== "running" && a.status !== "pending")
      .sort((a, b) => (b.completedAt?.getTime() || 0) - (a.completedAt?.getTime() || 0))
      .slice(0, 10)

    return {
      running,
      recent,
      total: all.length,
    }
  }

  getRetentionConfig(): typeof this.retentionConfig {
    return { ...this.retentionConfig }
  }

  setRetentionConfig(config: Partial<typeof this.retentionConfig>): void {
    this.retentionConfig = { ...this.retentionConfig, ...config }
    // Restart cleanup with new config
    this.stopRetentionCleanup()
    this.startRetentionCleanup()
  }
}

// Export singleton instance
export const subAgentManager = new SubAgentManager()
