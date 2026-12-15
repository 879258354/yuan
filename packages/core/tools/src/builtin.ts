// 元 Shared Built-in Tools
// Single-source implementation used by server.ts (chat tools) and subagent.ts (agent tools)

import * as fs from "fs"
import * as path from "path"
import type { KnowledgeManager } from "../../../features/wiki/src/wiki"
import type { IssueManager } from "../../../features/issues/src/issue"
import type { InboxManager } from "../../../features/inbox/src/inbox"
import type { ReviewManager } from "../../../features/review/src/review"

// Context passed to every tool call
export interface ToolContext {
  projectRoot: string
  wiki?: KnowledgeManager
  issues?: IssueManager
  inbox?: InboxManager
  review?: ReviewManager
}

export type ToolResult = string

// === File ops ===

// 目录内容列表（read_file 读到目录、以及 list_dir 工具共用）
function listDir(absolutePath: string, label: string): string {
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

export function read_file(args: Record<string, any>, ctx: ToolContext): ToolResult {
  const requestedPath = String(args.path || "").trim()
  const absolutePath = path.resolve(ctx.projectRoot, requestedPath)
  // 不限制目录：需要能读任意位置的代码文件
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`文件不存在: ${absolutePath}（原始入参: ${requestedPath}）`)
  }
  const stat = fs.statSync(absolutePath)
  // 目录：返回内容列表而不是报"文件不存在"。
  // 子代理探索项目结构时经常对目录调 read_file，报错会白白消耗工具错误预算。
  if (stat.isDirectory()) {
    return listDir(absolutePath, requestedPath)
  }
  if (!stat.isFile()) {
    throw new Error(`不是普通文件: ${requestedPath}`)
  }
  const content = fs.readFileSync(absolutePath, "utf-8")
  // 默认不截断；设了 YUAN_MAX_TOOL_OUTPUT_CHARS 才封顶。
  const limit = Math.max(0, Number(process.env.YUAN_MAX_TOOL_OUTPUT_CHARS || 0) || 0)
  return limit > 0 && content.length > limit ? content.slice(0, limit) + "\n...[内容已截断]" : content
}

// 显式的目录列举工具：比 read_file 语义清晰，也比 bash 可靠（不依赖 shell 语法）
export function list_dir(args: Record<string, any>, ctx: ToolContext): ToolResult {
  const requestedPath = String(args.path || ".").trim() || "."
  const absolutePath = path.resolve(ctx.projectRoot, requestedPath)
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`目录不存在: ${absolutePath}（原始入参: ${requestedPath}）`)
  }
  if (!fs.statSync(absolutePath).isDirectory()) {
    throw new Error(`不是目录(是文件): ${absolutePath}`)
  }
  return listDir(absolutePath, absolutePath)
}

export function write_file(args: Record<string, any>, ctx: ToolContext): ToolResult {
  const writePath = String(args.path || "").trim()
  const absoluteWritePath = path.resolve(ctx.projectRoot, writePath)
  // 不限制目录：需要能写任意位置的代码文件
  const dir = path.dirname(absoluteWritePath)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(absoluteWritePath, args.content || "", "utf-8")
  return `文件已写入: ${absoluteWritePath}`
}

// === Code execution ===

export function execute_code(args: Record<string, any>, _ctx: ToolContext): ToolResult {
  const code = String(args.code || "")
  // 完整执行环境：真实 require（含 child_process/spawn）+ process
  const logs: string[] = []
  const fmt = (a: any) => { try { return typeof a === "string" ? a : JSON.stringify(a) ?? String(a) } catch { return String(a) } }
  const logFn = (...a: any[]) => { logs.push(a.map(fmt).join(" ")) }
  const sandbox = {
    log: logFn, print: logFn,
    require: require, process: process,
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

// === Shell execution ===

import { runShellSync } from "./shell"

export function bash(args: Record<string, any>, ctx: ToolContext): ToolResult {
  const cmd = String(args.command || "").trim()
  if (!cmd) return "[错误] 命令为空"
  let cwd = ctx.projectRoot
  if (args.cwd && typeof args.cwd === "string" && fs.existsSync(args.cwd)) cwd = args.cwd
  // 模型常把「秒」当毫秒填：小于 1000 的值按秒解释。
  const asked = Number(args.timeout)
  const timeoutMs = Number.isFinite(asked) && asked > 0 ? (asked < 1000 ? asked * 1000 : asked) : 30000
  try {
    const result = runShellSync(cmd, { cwd, timeoutMs })
    const parts = [`exit: ${result.code}${result.timedOut ? " (timeout)" : ""}`]
    if (result.stdout.trim()) parts.push(`stdout:\n${result.stdout.trim()}`)
    if (result.stderr.trim()) parts.push(`stderr:\n${result.stderr.trim()}`)
    return parts.join("\n") || "(命令执行成功，无输出内容)"
  } catch (e) {
    return `[执行错误] ${e instanceof Error ? e.message : String(e)}`
  }
}

// === Wiki ===

export function search_wiki(args: Record<string, any>, ctx: ToolContext): ToolResult {
  if (!ctx.wiki) return "知识库未初始化"
  try {
    const query = String(args.query || "")
    let pages = ctx.wiki.search(query)
    const cleaned = query
      .replace(/[\s，。！？、,.!?;；:：“”"'‘’（）()\[\]【】<>《》]/g, "")
      .replace(/有没有|是否存在|是否|查询|查找|搜索|检索|知识库|笔记本?|记录|里面|里|中|的|吗|呢|这个词|这个|内容|是什么|什么|请|帮我|一下|关于|相关/g, "")
    // 模型常把整句当关键词（如"知识库中甲乙丙？"），而检索是子串精确匹配会落空。
    if (!pages.length && cleaned && cleaned !== query) pages = ctx.wiki.search(cleaned)
    // 末级兜底：词比正文长时（如"甲乙丙丁"对"甲乙丙"）按二元字组聚合命中
    if (!pages.length && cleaned.length >= 2) {
      const seen = new Set<string>()
      pages = []
      for (let i = 0; i < cleaned.length - 1 && pages.length < 5; i++) {
        for (const p of ctx.wiki.search(cleaned.slice(i, i + 2))) {
          if (!seen.has(p.id)) { seen.add(p.id); pages.push(p) }
        }
      }
    }
    if (!pages.length) return "[]"
    return JSON.stringify(pages.map(p => {
      // 剥离 frontmatter 注释、开头标题行与多余空行，露出真正的正文，
      // 否则模型只看到标题行会误判"正文是空的"
      const body = String(p.content || "")
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/^\s*#\s+.*$/m, "")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{2,}/g, "\n")
        .trim()
      return { title: p.title, id: p.id, kind: p.kind, content: body.slice(0, 450) || "（正文为空）" }
    }))
  } catch {
    return "知识库搜索失败"
  }
}

// === Issues ===

export function list_wiki(args: Record<string, any>, ctx: ToolContext): ToolResult {
  if (!ctx.wiki) return "知识库未初始化"
  let pages = ctx.wiki.getAll()
  const kind = args && args.kind ? String(args.kind) : undefined
  if (kind) pages = pages.filter((p: any) => p.kind === kind)
  const summary = pages.map((p: any) => {
    const body = String(p.content || "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/^\s*#\s+.*$/m, "")
      .replace(/\n{2,}/g, "\n")
      .trim()
    return { title: p.title, id: p.id, kind: p.kind, tags: p.tags, space: p.space || "", excerpt: body.slice(0, 140) || "（空）" }
  })
  return JSON.stringify({ count: summary.length, pages: summary })
}

export function list_issues(_args: Record<string, any>, ctx: ToolContext): ToolResult {
  if (!ctx.issues) return "Issue系统未初始化"
  const issues = ctx.issues.getAll()
  return JSON.stringify(issues.map(i => ({ id: i.id, title: i.title, status: i.status, priority: i.priority })))
}

export function get_issue(args: Record<string, any>, ctx: ToolContext): ToolResult {
  if (!ctx.issues) return "Issue系统未初始化"
  const issue = ctx.issues.get(args.id || "")
  return issue ? JSON.stringify(issue) : "任务不存在"
}

export function create_issue(args: Record<string, any>, ctx: ToolContext): ToolResult {
  if (!ctx.issues) return "Issue系统未初始化"
  const newIssue = ctx.issues.create({
    title: args.title || "未命名任务",
    description: args.description || "",
    priority: args.priority || "medium",
  })
  return JSON.stringify({ id: newIssue.id, title: newIssue.title, status: newIssue.status })
}

export function start_issue(args: Record<string, any>, ctx: ToolContext): ToolResult {
  if (!ctx.issues) return "Issue系统未初始化"
  ctx.issues.transition(args.id, "in_progress")
  return `任务 ${args.id} 已开始`
}

export function complete_issue(args: Record<string, any>, ctx: ToolContext): ToolResult {
  if (!ctx.issues) return "Issue系统未初始化"
  ctx.issues.transition(args.id, "in_review")
  return `任务 ${args.id} 已完成，等待审核`
}

export function approve_issue(args: Record<string, any>, ctx: ToolContext): ToolResult {
  if (!ctx.review) return "审核系统未初始化"
  const reviews = ctx.review.getPendingReviews()
  const review = reviews.find((r: any) => r.issueId === args.id)
  if (review) {
    ctx.review.approve(review.id, "ai")
    return `任务 ${args.id} 已批准`
  }
  return `任务 ${args.id} 没有待审核的请求`
}

export function cancel_issue(args: Record<string, any>, ctx: ToolContext): ToolResult {
  if (!ctx.issues) return "Issue系统未初始化"
  ctx.issues.transition(args.id, "cancelled")
  return `任务 ${args.id} 已取消`
}

// === Inbox ===

export function list_inbox(_args: Record<string, any>, ctx: ToolContext): ToolResult {
  if (!ctx.inbox) return "通知系统未初始化"
  const items = ctx.inbox.getItems()
  return JSON.stringify(items.map(i => ({ id: i.id, title: i.title, message: i.message, severity: i.severity, read: i.read })))
}

// === Tool registry ===

export const TOOL_REGISTRY: Record<string, (args: Record<string, any>, ctx: ToolContext) => ToolResult> = {
  read_file,
  list_dir,
  write_file,
  execute_code,
  bash,
  search_wiki,
  list_wiki,
  list_issues,
  get_issue,
  create_issue,
  start_issue,
  complete_issue,
  approve_issue,
  cancel_issue,
  list_inbox,
}

export function executeTool(name: string, args: Record<string, any>, ctx: ToolContext): ToolResult {
  const handler = TOOL_REGISTRY[name]
  if (!handler) throw new Error(`未知工具: ${name}`)
  return handler(args, ctx)
}
