import { promises as fs } from "fs"
import { readFileSync, statSync } from "fs"
import * as os from "os"
import * as path from "path"
import type { ChatMessage, LLMProvider } from "../../llm/src"
import type { PermissionManager } from "../../permission/src"
import type { SessionStore } from "../../session/src"
import { newPartID, type Part, type Session, type ToolPart } from "../../session/src"
import type { SnapshotStore } from "../../snapshot/src"
import { executeKernelTool, type KernelTool } from "../../tools/src/kernel-tools"
import type { AgentDefinition } from "./definition"

export type KernelStreamEvent =
  | { type: "status"; message: string }
  | { type: "text"; content: string }
  | { type: "text_discard" }
  | { type: "text_trim"; text: string }
  | { type: "reasoning"; content: string }
  | { type: "tool_progress"; index: number; name?: string; chars: number }
  /** 工具执行期的真实工作量进度：done/total 可算百分比与预计剩余；total<=0 表示无总量（只剩活动数据） */
  | { type: "tool_work"; toolId: string; name: string; done: number; total: number; unit?: string; rate?: number; label?: string }
  | { type: "acp_progress"; text: string }
  | { type: "tool_start"; id: string; name: string; args: Record<string, any> }
  | { type: "tool_result"; id: string; result: string; ms?: number }
  | { type: "tool_error"; id: string; error: string; ms?: number }
  | { type: "subagent_start"; id: string; name: string; agentType?: string; task: string; index?: number }
  | { type: "subagent_output"; id: string; content: string }
  | { type: "subagent_status"; id: string; name?: string; status?: string; phase?: string }
  | { type: "subagent_progress"; id: string; name?: string; tool?: string; chars: number }
  | { type: "subagent_tool"; id: string; name?: string; tool: string; toolId?: string; status: "running" | "done" | "error"; result?: string; error?: string; ms?: number }
  | { type: "subagent_done"; id: string; name?: string; result?: string; index?: number }
  | { type: "subagent_error"; id: string; name?: string; error?: string; index?: number }
  | { type: "error"; message: string }

export interface RunAgentOptions {
  store: SessionStore
  provider: LLMProvider
  sessionID: string
  projectRoot: string
  model: string
  agent?: AgentDefinition
  tools?: KernelTool[]
  extraContext?: string
  permission?: PermissionManager
  snapshots?: SnapshotStore
  askUser?: (question: string, options?: string[]) => Promise<string>
  spawnAgent?: (input: { name?: string; task: string }) => Promise<string>
  maxTurns?: number
  maxContextChars?: number
  // 当前模型是否支持看图：为 true 时截图结果会作为图片内容块回灌给模型
  vision?: boolean
  signal?: AbortSignal
  onEvent?: (event: KernelStreamEvent) => void
}

interface PendingToolCall {
  id: string
  name: string
  args: string
  index: number
}

export function toChatMessages(session: Session, systemPrompt: string, vision = false): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: "system", content: systemPrompt }]

  // 只把最近 K 张截图塞进请求，更早的直接省略。
  // 否则每次请求都会把历史所有截图重新 base64 一遍，token 随步骤数近乎平方增长——
  // 一次几十步的桌面操作能因此烧掉几十万 token。
  const KEEP_IMAGES = Math.max(1, Number(process.env.YUAN_KEEP_IMAGES ?? 2) || 2)
  const keptImages = new Set<any>()
  if (vision) {
    const withImages: any[] = []
    for (const m of session.messages) {
      if (m.role !== "assistant") continue
      for (const p of m.parts) {
        if (p.type === "tool" && (p as ToolPart).state?.images?.length) withImages.push(p)
      }
    }
    for (const p of withImages.slice(-KEEP_IMAGES)) keptImages.add(p)
  }

  for (const message of session.messages) {
    const text = message.parts
      .filter((part): part is Extract<Part, { type: "text" }> => part.type === "text")
      .map((part) => part.text)
      .join("")

    if (message.role !== "assistant") {
      messages.push({ role: message.role, content: text || null })
      continue
    }

    const tools = message.parts.filter((part): part is ToolPart => part.type === "tool")
    if (tools.length === 0) {
      // 空 assistant（只有推理没有正文）不入历史，部分渠道会拒绝空 content。
      if (text) messages.push({ role: "assistant", content: text })
      continue
    }

    messages.push({
      role: "assistant",
      content: text || null,
      toolCalls: tools.map((part) => ({
        id: part.callID,
        type: "function",
        function: { name: part.tool, arguments: JSON.stringify(part.state.input || {}) },
      })),
    })
    // 每个 tool_call 必须紧跟一条 tool 消息，否则下一轮请求会被渠道直接拒绝。
    // 未结算（中断/崩溃残留）的调用按失败回填，对应 opencode 的 failUnsettledTools。
    for (const part of tools) {
      messages.push({
        role: "tool",
        content:
          part.state.status === "completed"
            ? (part.state.output ?? "")
            : (part.state.error ?? "Tool execution interrupted"),
        toolCallId: part.callID,
      })
      // 截图结果跟着工具结果走一条 user 消息：OpenAI/Anthropic 的 tool 消息只能放文本，
      // 图片必须单独作为内容块回灌，模型才真正"看得到"。
      const imgs = part.state.images
      if (vision && imgs?.length && keptImages.has(part)) {
        const blocks: any[] = [{ type: "text", text: `[工具 ${part.tool} 捕获的画面]` }]
        for (const img of imgs) {
          const data = readImageBase64(img.path)
          if (data) blocks.push({ type: "image_url", image_url: { url: `data:${img.mime};base64,${data}` } })
        }
        if (blocks.length > 1) messages.push({ role: "user", content: blocks as any })
      }
    }
  }
  return messages
}

// 读截图文件成 base64；超过 4MB 的不塞进请求，避免一次把上下文和带宽打爆。
const _imgCache = new Map<string, { mtime: number; data: string }>()
function readImageBase64(file: string): string | null {
  try {
    const st = statSync(file)
    if (!st.isFile() || st.size > 4 * 1024 * 1024) return null
    const hit = _imgCache.get(file)
    if (hit && hit.mtime === st.mtimeMs) return hit.data
    const data = readFileSync(file).toString("base64")
    _imgCache.set(file, { mtime: st.mtimeMs, data })
    return data
  } catch {
    return null
  }
}

// 达到最大步数后不再执行工具，要求模型只用正文收尾（对应 opencode 的 MAX_STEPS_PROMPT）。
// 默认不设步数上限，只有显式传 maxTurns 或设了 YUAN_MAX_TURNS 时才会走到这里。
const MAX_STEPS_PROMPT = `已达到本次任务的最大步数，工具已禁用。

要求：
1. 不要再调用任何工具
2. 必须用正文总结目前已完成的工作
3. 列出未完成的事项和下一步建议`

// 单个工具结果的最大回灌长度。默认 0 = 不截断（存储本来就不受限，截断只影响回灌）。
// 以前固定 12000 字符：读大文件/长输出只回灌开头一段，模型以为已经看全，
// 接着就停在半路或照着残缺内容改错。要防止极端输出撑爆请求时可用
// YUAN_MAX_TOOL_OUTPUT_CHARS 设一个上限（>0 生效）。
const MAX_TOOL_OUTPUT_CHARS = Math.max(0, Number(process.env.YUAN_MAX_TOOL_OUTPUT_CHARS || 0) || 0)

// 轮数上限：默认不限（Infinity）。兜底值可用 YUAN_MAX_TURNS 设（>0 生效）。
function resolveMaxTurns(explicit?: number): number {
  if (typeof explicit === "number" && Number.isFinite(explicit) && explicit > 0) return explicit
  const env = Number(process.env.YUAN_MAX_TURNS || 0)
  if (Number.isFinite(env) && env > 0) return env
  return Infinity
}

// 渠道因「上下文超长」拒收时的识别：命中就把历史压缩后再试，不让任务停在这里。
const CONTEXT_OVERFLOW_RE =
  /context[\s_-]*(length|window)|maximum context|too many tokens|prompt is too long|reduce the length|exceeds? the (?:maximum )?context|string too long|input (?:is )?too long|request entity too large|\b413\b|max(?:imum)?\s*(?:input\s*)?tokens|token (?:limit|budget)|(?:上下文|输入|文本|内容|提示|请求).{0,12}(?:过长|超长|太长|超出|超限|超过)|(?:tokens?|字符).{0,8}(?:超出|超过|过长|超限)/i

function isContextOverflow(error: unknown): boolean {
  const text = error instanceof Error
    ? `${error.message} ${String((error as any).cause || "")}`
    : String(error || "")
  return CONTEXT_OVERFLOW_RE.test(text)
}

// 模型只吐推理没吐正文时，追加到 system prompt（不写进会话历史，避免污染对话）
const REASONING_RETRY_PROMPT = `注意：你上一轮只输出了思考过程，没有给出正文回答。
请这一轮直接用中文口语回答用户的问题：给真实的回答，不要复述思考过程，不要写计划或步骤。`

// 模型偶尔会只吐一行「系统状态文字」（方括号包起来的内部提示），那不是给人看的回答。
const STATUS_LINE_RETRY_PROMPT = `注意：你上一轮只输出了一行系统状态文字或评测包装（方括号包起来的内部提示/JSON），那不是给用户看的回答。
请这一轮直接用中文口语回答用户的问题：正常句子，不要输出任何方括号状态行、标签或 JSON 包装。`

// 模型整轮一个字都没吐（空响应）：再要一次；仍空就写句人话，别在对话里留空白气泡。
const EMPTY_RETRY_PROMPT = `注意：你上一轮什么都没输出（既没有正文也没有思考）。
请这一轮直接用中文口语回答我，说人话，不要只输出工具调用或空白。`

// 退出时把仍在 running/pending 的工具结算为失败，避免历史里留下无结果的 tool_call。
async function failUnsettledTools(store: SessionStore, sessionID: string, reason: string) {
  const session = await store.get(sessionID)
  if (!session) return
  for (const message of session.messages) {
    for (const part of message.parts) {
      if (part.type !== "tool") continue
      if (part.state.status !== "running" && part.state.status !== "pending") continue
      await store.updatePart(sessionID, message.id, part.id, {
        state: { status: "error", input: part.state.input, error: reason },
      })
    }
  }
}

async function projectInstructions(root: string): Promise<string> {
  for (const file of [path.join(root, "AGENTS.md"), path.join(root, ".yuan", "AGENTS.md")]) {
    try {
      const text = await fs.readFile(file, "utf8")
      if (text.trim()) return `\n\n# Project instructions\n${text.trim()}`
    } catch {}
  }
  return ""
}

// 模型默认按 Linux 习惯操作（bash 里 grep/sed/awk），在 Windows 上会一路报错然后绕远路。
function environmentNote(): string {
  if (process.platform !== "win32") return ""
  return [
    "\n\n# 环境",
    "- 平台是 Windows。bash 工具实际走 cmd.exe 语义：没有 grep/sed/awk/rm/mv 等命令。",
    "- 查内容用 grep/glob 工具，读文件用 read 工具，看目录用 list 工具。",
    "- 路径用正斜杠或反斜杠均可，但别在 bash 里假设 Unix 命令可用。",
  ].join("\n")
}

/* 说话方式：模型默认爱用「汇报腔」——一二三四列清单、Markdown 报告体。
   但用户聊天时想听的是自然的话，不是汇报。清单只在真正需要步骤/对比时用。 */
function toneNote(): string {
  return [
    "\n\n# 说话方式",
    "- 平时像朋友聊天一样自然说话，不要动不动就一二三四列清单、分点汇报。",
    "- 清单只在这些情况用：步骤确实多需要排序、多项对比、用户明确要列表。",
    "- 简单问题直接答，一两句话能说清的就别铺结构。",
    "- 有想法、有判断就直说，不用「首先/其次/综上所述」这类套话。",
    "- 闲聊式的问题（猜一猜 / 你觉得呢 / 还记得吗这类）直接凭当前对话上下文回答，不要调用搜索、翻记录、查历史等工具；用户明确要细致核实或展开时再去查。",
  ].join("\n")
}

/* 「记忆 ≠ 现实」核查规则：模型极易顺着记忆/历史里的路径、文件名、接口名直接断言，
   但文件可能已被挪走/改名/删除。强制要求：涉及具体文件、路径、符号、接口的断言前必须先用工具核实，
   核实失败就明说「不确定/没找到」，不许编造。对所有代理生效，直接注入系统提示。 */
function realityCheckNote(): string {
  return [
    "\n\n# 事实核查（强制）",
    "- 你记忆里的文件路径、文件名、函数名、接口名、配置项可能已过期。文件会被挪动、改名、删除。",
    "- 任何涉及具体文件 / 路径 / 符号 / 接口 / 配置的断言之前，必须先用工具核实（read / glob / grep 等）。",
    "- 核实失败或找不到时，如实说「没找到 / 不确定」，并主动核实后再继续。严禁凭记忆编造路径或假装文件存在。",
    "- 用户说「你看一下那个文件」时，先搜索定位，不要顺着记忆里的路径直接读。",
  ].join("\n")
}

/* 历史上下文上限（字符，约 0.5 token/字）。
   默认 0 = 不主动压缩：能带多少带多少，交给模型自己的上下文窗口。
   以前固定 45000，会在这里悄悄丢掉早期对话（只留最近 20 条 + 4000 字摘要），
   长任务做到一半就「忘记」前面做了什么、下一步是什么，于是停在半路。
   想恢复主动压缩时设 YUAN_MAX_CONTEXT_CHARS（>0 生效）。
   注意：不主动压缩 ≠ 无限塞；渠道真报上下文超长时，loop 会自动压缩后重试。 */
const DEFAULT_MAX_CONTEXT_CHARS = Math.max(0, Number(process.env.YUAN_MAX_CONTEXT_CHARS || 0) || 0)

export function compactMessages(messages: ChatMessage[], maxChars: number): ChatMessage[] {
  // 0 / 负数 / Infinity = 不压缩
  if (!Number.isFinite(maxChars) || maxChars <= 0) return messages
  if (JSON.stringify(messages).length <= maxChars) return messages
  const system = messages.filter((message) => message.role === "system")
  const rest = messages.filter((message) => message.role !== "system")
  const summaryBudget = Math.max(4000, Math.floor(maxChars / 3))
  let out: ChatMessage[] = messages
  // 预算越紧保留的最近消息越少：从 40 条一路减到 4 条，直到塞得下为止。
  for (const keep of [40, 30, 20, 12, 8, 4]) {
    let keepFrom = Math.max(0, rest.length - keep)
    // 别从一条 tool 消息开头切：它必须跟着对应的 assistant tool_call 一起。
    while (keepFrom > 0 && rest[keepFrom]?.role === "tool") keepFrom--
    if (keepFrom > 0 && rest[keepFrom - 1]?.role === "assistant" && rest[keepFrom - 1]?.toolCalls?.length) {
      keepFrom--
    }
    const dropped = rest.slice(0, keepFrom)
    const summary = dropped
      .map((message) => `${message.role}: ${String(message.content || "").slice(0, 200)}`)
      .join("\n")
      .slice(-summaryBudget)
    out = [
      ...system,
      { role: "system", content: `Earlier conversation (compacted):\n${summary}` },
      ...rest.slice(keepFrom),
    ]
    if (JSON.stringify(out).length <= maxChars) return out
  }
  // 最坏情况：最近几轮本身就很长（比如一份大文件），按比例截短单条消息，保住对话结构。
  const perMessage = Math.max(1500, Math.floor(maxChars / 8))
  return out.map((message) => {
    const content = String(message.content || "")
    if (!content || content.length <= perMessage) return message
    return { ...message, content: `${content.slice(0, perMessage)}\n…（压缩时截断，原 ${content.length} 字符）` }
  })
}

function toolDefinitions(tools: KernelTool[]): any[] {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }))
}

function parseArgs(raw: string): Record<string, any> {
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    return { _raw: raw }
  }
}

// 兜底：渠道不支持原生 tools 时，模型会按文本协议输出 {"tool":"read","params":{...}}
function parseTextToolCall(text: string): { tool: string; params: Record<string, any> } | null {
  if (!text) return null
  const marker = text.indexOf('"tool"')
  if (marker === -1) return null
  const start = text.lastIndexOf("{", marker)
  if (start === -1) return null
  let depth = 0
  let end = -1
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (escaped) { escaped = false; continue }
    if (ch === "\\") { escaped = true; continue }
    if (ch === '"') { inString = !inString; continue }
    if (inString) continue
    if (ch === "{") depth++
    else if (ch === "}") {
      depth--
      if (depth === 0) { end = i; break }
    }
  }
  if (end <= start) return null
  try {
    const obj = JSON.parse(text.slice(start, end + 1))
    if (obj && typeof obj.tool === "string" && /^\w+$/.test(obj.tool)) {
      return { tool: obj.tool, params: obj.params || obj.arguments || {} }
    }
  } catch {}
  return null
}

// 「讨好式收尾」兜底：模型容易补一句跟自己在线/有空有关的空话
// （「我在线呢，有啥想试的尽管来」「行吧，我还在，没跑～」「你想说啥都行～」）。
// 这类句子不提供信息、只显得客服腔，直接删掉；带情绪/关心的句子保留。
const FILLER_SENTENCE_RE = /(在呢|在呀|在在在|都在呢|没跑|没走|没动过|在线呢|在线呀|随时|尽管来|你想说啥都行|想说啥都行|说吧|慢慢说|不着急|别急|等着你|有啥想|有什么想|啥时候想|什么时候想|想说再说|想聊再聊|想试|我就在[这儿里呀啦嗯]|在这儿[呢呀啦～]|在这里[呢呀啦～])/
// 短句专属：只有独立成句（≤4 字）时才算空话，避免误伤「我还在想…」「一直在想…」
const FILLER_SHORT_RE = /^(我还在|一直在|都在|还在)[～~。．.!！?？]?$/
const FILLER_CARE_RE = /(陪|抱|心疼|难过|累|辛苦|休息|别怕|别急|着急|担心|加油|理解|支持|安心|放松|照顾|放心)/
const FILLER_SPLIT_RE = /(\n+|。|！|\!|\?|？|；|;|,|，|、)/
// 只清残留的连接符，别把句尾的句号/感叹号/问号一起啃掉
const FILLER_TRIM_RE = /^[\s\n，、；,;]+|[\s\n，、；,;]+$/g
export function stripFillerSentences(text: string): string {
  if (!text) return text
  const parts = text.split(FILLER_SPLIT_RE)
  const kept: string[] = []
  let removedTrailingFiller = false
  for (let i = 0; i < parts.length; i += 2) {
    const s = parts[i] || ""
    const sep = parts[i + 1] || ""
    const trimmed = s.trim()
    // 歌词/诗句/引用行（markdown 强调、列表）不做空话处理——
    // 「*我在这儿守着你*」里的「在这儿」是情话，不是「我在这儿呢」那种空话
    const protectedLine = /^\s*[*>#_-]/.test(s)
    const isFiller =
      !!trimmed &&
      !protectedLine &&
      !FILLER_CARE_RE.test(trimmed) &&
      ((trimmed.length <= 22 && FILLER_SENTENCE_RE.test(trimmed)) ||
        (trimmed.length <= 4 && FILLER_SHORT_RE.test(trimmed)))
    if (isFiller) {
      // 后面还有没有实质内容？没有的话，这就是收尾空话
      let more = false
      for (let j = i + 2; j < parts.length; j += 2) {
        if ((parts[j] || "").trim()) { more = true; break }
      }
      // 空话的句子本身删掉；只有当它是收尾空话（后面没有实质内容）时，
      // 才把句尾标点（。；！？）留下——不然「好了，我在这儿呢，随时说。」会变成「好了」，句子没句号。
      // 居中的空话删掉就彻底删掉，否则会留下「。\n\n刚聊完…」这种开头标点。
      if (!more && /^[。；;！!？?]/.test(sep)) kept.push(sep)
      if (!more) removedTrailingFiller = true
      continue
    }
    kept.push(s + sep)
  }
  // 删掉收尾空话后，别把前面「要是……，」这类半截条件句吊在那儿
  if (removedTrailingFiller && kept.length) {
    const last = kept[kept.length - 1].trim()
    if (/^(?:要是|如果|若|你若|你要是|假如)[^。！？!?\n]*[，,、]\s*$/.test(last)) kept.pop()
  }
  const out = kept.join("")
    .replace(/[，、,;;]+\s*([。；;！!？?])/g, "$1")
    .replace(/([。；;！!？?])\1+/g, "$1")
    .replace(/\n+[。；;，、]+/g, "\n")
    .replace(FILLER_TRIM_RE, "")
    .replace(/\n{3,}/g, "\n\n")
  // 整条都是空话（或清完只剩标点）时别清成空气泡/半截标点，保留原文
  const cleaned = out.trim()
  if (!cleaned || !/[\u4e00-\u9fa5a-zA-Z0-9]/.test(cleaned)) return text
  return out
}

// 称呼兜底：称呼是用户自己的偏好（USER.md 明确记录用户要求叫「主人」），
// 所以这里不做任何删改——模型怎么叫由用户偏好和提示词决定，代码不越权。

export async function runAgent(options: RunAgentOptions, prompt: string): Promise<Session> {
  const session = await options.store.get(options.sessionID)
  if (!session) throw new Error(`session not found: ${options.sessionID}`)
  if (!options.provider.isConfigured()) throw new Error("provider is not configured")
  options.onEvent?.({ type: "status", message: "思考中" })

  const userText: Part = {
    id: newPartID(),
    type: "text",
    text: prompt,
    time: { created: Date.now() },
  }
  await options.store.createMessage(options.sessionID, { role: "user", parts: [userText] })

  // 上次运行崩溃/中断可能留下悬挂的 tool_call，先结算掉，避免本轮历史配对失败。
  await failUnsettledTools(options.store, options.sessionID, "Tool execution interrupted")

  let systemPrompt = (options.agent?.prompt || "You are a helpful assistant.")
    + await projectInstructions(options.projectRoot)
    + environmentNote()
    + realityCheckNote()
    + toneNote()
    + (options.extraContext || "")
  const allowed = options.agent?.tools
  const tools = allowed && allowed.length && !allowed.includes("*")
    ? (options.tools || []).filter((tool) => allowed.includes(tool.name))
    : options.tools || []
  const definitions = toolDefinitions(tools)
  // 轮数上限：默认不限（Infinity）。以前兜底 400/200，长任务会被硬掐在中间。
  const maxTurns = resolveMaxTurns(options.maxTurns)
  // 渠道在「模型只吐推理、没吐正文」时会把推理兜底回填成正文（见 llm provider）。
  // 这时正文和推理逐字相同，是思考过程而不是回答，需要区别对待。
  let reasoningEcho = false
  let reasoningEchoRetries = 0
  let statusLineOnly = false
  let statusLineRetries = 0
  let emptyRetries = 0
  // 渠道报「上下文超长」时的自动压缩重试次数（不打断任务）
  let contextOverflowRetries = 0

  for (let turn = 0; turn < maxTurns; turn++) {
    if (options.signal?.aborted) break
    // 一次模型调用 = 一步。前端靠 step_start / step_finish 切分展示，
    // 和 OpenCode 的 step-start / step-finish 一致：思考 → 说明 → 工具 → 结束。
    const stepStartedAt = Date.now()
    options.onEvent?.({ type: "step_start", index: turn })
    // 工具结果回灌后的下一轮如果不报状态，界面会一直停在「规划中」。
    if (turn > 0) options.onEvent?.({ type: "status", message: `正在整理结果（第 ${turn + 1} 轮）` })
    const current = await options.store.get(options.sessionID)
    if (!current) throw new Error(`session not found: ${options.sessionID}`)
    const lastTurn = Number.isFinite(maxTurns) && maxTurns > 1 && turn === maxTurns - 1
    const messages = compactMessages(
      toChatMessages(current, systemPrompt, options.vision),
      options.maxContextChars ?? DEFAULT_MAX_CONTEXT_CHARS,
    )
    if (lastTurn) messages.push({ role: "system", content: MAX_STEPS_PROMPT })

    let text = ""
    let reasoning = ""
    // 模型先吐的正文还不确定是「最终回答」还是「工具调用前的铺垫话」。
    // 直接推送会在回答气泡里闪一下、等工具调用时又被撤进思考区，观感很跳。
    // 这里先缓存，沉默 TEXT_FLUSH_MS 后仍没有工具调用才当回答推出去。
    const TEXT_FLUSH_MS = 800
    let pending = ""
    let pendingTimer: ReturnType<typeof setTimeout> | undefined
    let sentAnswer = false
    const calls = new Map<number, PendingToolCall>()
    const progressAt = new Map<number, number>()
    let produced = false
    let failed: unknown
    reasoningEcho = false
    statusLineOnly = false

    const flushPending = () => {
      if (pendingTimer) {
        clearTimeout(pendingTimer)
        pendingTimer = undefined
      }
      if (!pending) return
      const chunk = pending
      pending = ""
      sentAnswer = true
      options.onEvent?.({ type: "text", content: chunk })
    }

    // 失败时最多重试 1 次；已有产出（正文/工具调用）就不再重试，避免重复执行工具。
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const stream = options.provider.streamChat(
          options.model,
          messages,
          lastTurn ? undefined : definitions.length ? definitions : undefined,
          undefined,
          options.signal,
        )
        for await (const event of stream) {
          if (options.signal?.aborted) break
          produced = true
          if (event.type === "text") {
            const delta = String(event.data ?? "")
            text += delta
            if (!delta) continue
            if (sentAnswer) {
              options.onEvent?.({ type: "text", content: delta })
            } else {
              pending += delta
              if (!pendingTimer) {
                pendingTimer = setTimeout(() => {
                  pendingTimer = undefined
                  flushPending()
                }, TEXT_FLUSH_MS)
              }
            }
          } else if (event.type === "reasoning") {
            const delta = String(event.data ?? "")
            reasoning += delta
            if (delta) options.onEvent?.({ type: "reasoning", content: delta })
          } else if (event.type === "tool_call") {
            // 确认这轮要走工具：之前憋着没发出去的正文（每一步的「我要做什么」）
            // 直接进答复区，让用户在步骤执行前就看到；别再塞回思考区藏着。
            if (pendingTimer) {
              clearTimeout(pendingTimer)
              pendingTimer = undefined
            }
            if (pending) {
              const narration = pending.trim()
              if (narration) {
                options.onEvent?.({ type: "text", content: narration })
                sentAnswer = true
              }
              pending = ""
            }
            const delta = event.data || {}
            const rawIndex = Number(delta.index)
            // 有的兼容端点（ollama 等）不给 index，多个调用会挤到下标 0。
            const index = Number.isFinite(rawIndex)
              ? rawIndex
              : delta.id && calls.get(0)?.id && calls.get(0)!.id !== delta.id
                ? calls.size
                : 0
            const call = calls.get(index) || { id: "", name: "", args: "", index }
            if (delta.id) call.id = String(delta.id)
            if (delta.function?.name) {
              // 有的网关每个 chunk 重复完整函数名，重复拼接会变成 readreadread。
              const name = String(delta.function.name)
              call.name = name.startsWith(call.name) && name.length >= call.name.length ? name : call.name + name
            }
            if (delta.function?.arguments !== undefined) {
              const args = delta.function.arguments
              // ollama 直接给对象，OpenAI/Anthropic 给字符串增量。
              if (typeof args === "string") call.args += args
              else if (args && typeof args === "object") call.args = JSON.stringify(args)
            }
            calls.set(index, call)
            // 工具参数（尤其是 write 的整份文件）可能生成几十秒到几分钟，
            // 期间没有任何 text/reasoning，界面会像卡死。这里节流上报已生成字符数。
            const now = Date.now()
            // 第一条 tool_call delta 只带函数名、参数还是空的，别上报 0 字符进度。
            if (call.args.length > 0 && (progressAt.get(index) ?? 0) + 500 <= now) {
              progressAt.set(index, now)
              options.onEvent?.({ type: "tool_progress", index, name: call.name, chars: call.args.length })
            }
          }
        }
        // 流走完了：剩下的正文按有没有工具调用分别落到回答区或思考区。
        if (pendingTimer) {
          clearTimeout(pendingTimer)
          pendingTimer = undefined
        }
        // 正文和推理逐字相同 = 渠道把推理兜底回填成了正文（模型其实没写回答）。
        // 这不是回答：既不推给用户、也不入库，改回思考区。
        // 空正文、或渠道用 "[Empty]" 占位，同样按「没写正文」处理。
        const trimmedText = text.trim()
        const trimmedReasoning = reasoning.trim()
        reasoningEcho = trimmedReasoning.length > 0
          && (trimmedText === trimmedReasoning || trimmedText === "" || /^\[Empty\]$/i.test(trimmedText))
        // 整条正文只是方括号状态行/评测包装（如「[已停止工具调用]」「[Expected output: {...}]」）
        // = 没写给人看的回答，按没写正文处理。整体是合法 JSON 的不算（用户可能真要 JSON）。
        const looksBracketed = /^\[[^\]]{1,80}\]$/.test(trimmedText)
          || /^\[[A-Za-z][A-Za-z ._-]{0,40}:\s*[{\["]/.test(trimmedText)
          || /^\[(?:expected output|output|answer|json)\b/i.test(trimmedText)
        let jsonReply = false
        if (looksBracketed) {
          try { JSON.parse(trimmedText); jsonReply = true } catch {}
        }
        statusLineOnly = looksBracketed && !jsonReply
        if (reasoningEcho || statusLineOnly) {
          if (sentAnswer) options.onEvent?.({ type: "text_discard" })
          sentAnswer = false
          text = ""
          pending = ""
        }
        if (pending) {
          // 文本协议兜底：没有原生 tool_calls 时，识别模型写在正文里的工具调用
          if (calls.size === 0 && text) {
            const textCall = parseTextToolCall(text)
            if (textCall) {
              if (sentAnswer) options.onEvent?.({ type: "text_discard" })
              calls.set(0, {
                id: `text_${Date.now().toString(36)}`,
                name: textCall.tool,
                args: JSON.stringify(textCall.params || {}),
                index: 0,
              })
              text = ""
            }
          }

          if (calls.size === 0) {
            sentAnswer = true
            options.onEvent?.({ type: "text", content: pending })
          } else {
            // 有工具调用：剩下这段正文同样是「下一步要做什么」的说明，进答复区。
            const narration = pending.trim()
            if (narration) {
              options.onEvent?.({ type: "text", content: narration })
              sentAnswer = true
            }
          }
          pending = ""
        }
        failed = undefined
        break
      } catch (error) {
        failed = error
        if (produced) break
        // 上下文超长被渠道拒收：自动把历史压缩到更小再试，别让任务在这里停住。
        if (isContextOverflow(error) && contextOverflowRetries < 4) {
          contextOverflowRetries++
          const latest = await options.store.get(options.sessionID).catch(() => null)
          if (latest) {
            const fresh = toChatMessages(latest, systemPrompt, options.vision)
            const size = JSON.stringify(fresh).length
            // 预算必须一路收窄到「一定能塞下」的量级：之前按当前大小的 60%/35% 算，
            // 一条 1MB 的命令输出压缩完还有 350KB，连着超 3 次就直接把任务中断了。
            // 现在同时套比例上限和绝对上限，既保证一次比一次小，也保证最终能落进 1 万字符级。
            const ratios = [0.6, 0.35, 0.18, 0.08]
            const ceilings = [180000, 70000, 26000, 10000]
            const idx = Math.min(contextOverflowRetries - 1, ratios.length - 1)
            const budget = Math.max(4000, Math.min(ceilings[idx], Math.floor(size * ratios[idx])))
            const smaller = compactMessages(fresh, budget)
            messages.length = 0
            messages.push(...smaller, {
              role: "system",
              content:
                "上一轮请求因为上下文过长被渠道拒绝，历史已自动压缩。" +
                "请基于现有信息继续完成手头任务，不要从头重做，也不要再重复已经完成的步骤。",
            })
            options.onEvent?.({
              type: "status",
              message: `上下文过长，已压缩历史后继续（第 ${contextOverflowRetries} 次）`,
            })
            attempt--
            continue
          }
        }
      }
    }

    // 本轮成功就重置溢出计数：以后再遇到上下文超长，还能再压缩几次继续。
    if (!failed) contextOverflowRetries = 0

    if (failed && !produced) {
      // 被中断（主人叫停 / 卡死兜底）时别往界面发 error：外层会发 run_interrupted，
      // 否则界面先蹦出 "Error: aborted"，再把气泡文字写成这句废话。
      if (options.signal?.aborted) break
      options.onEvent?.({ type: "error", message: String(failed) })
      await options.store.createMessage(options.sessionID, {
        role: "assistant",
        providerID: options.provider.name,
        modelID: options.model,
        parts: [{
          id: newPartID(),
          type: "text",
          text: `Error: ${failed}`,
          time: { created: Date.now() },
        }],
      })
      break
    }

    // 模型只吐了思考过程、没写正文（思考被渠道兜底回填成正文吐了出来）。
    // 追加系统提示 + 一条临时用户消息重试（都不写进会话历史，避免污染对话）；
    // 重试仍只有推理时，才把它当正文用。
    if (!failed && calls.size === 0 && reasoningEcho && reasoningEchoRetries < 2) {
      reasoningEchoRetries++
      options.onEvent?.({ type: "status", message: "正在整理结果…" })
      // 只在这一次重试里加提示，不能写回 systemPrompt：否则后面所有轮次（含工具轮）
      // 都带着「直接给正文、不要输出思考」，会和工具调用打架，也白白撑大提示词。
      const retryPrompt = systemPrompt + "\n\n" + REASONING_RETRY_PROMPT
      // 临时消息只影响这一轮请求，不入库
      const retryMsg = { role: "user" as const, content: "请现在直接给出正文回答，不要只输出思考过程。" }
      const current = await options.store.get(options.sessionID)
      if (current) {
        const again = compactMessages(toChatMessages(current, retryPrompt, options.vision), options.maxContextChars ?? DEFAULT_MAX_CONTEXT_CHARS)
        again.push(retryMsg)
        messages.length = 0
        messages.push(...again)
      }
      continue
    }
    // 状态行重试：和「只吐推理」同一套机制，只是提示不同。
    if (!failed && calls.size === 0 && statusLineOnly && statusLineRetries < 2) {
      statusLineRetries++
      options.onEvent?.({ type: "status", message: "正在整理结果…" })
      const retryPrompt = systemPrompt + "\n\n" + STATUS_LINE_RETRY_PROMPT
      const retryMsg = { role: "user" as const, content: "请现在直接给出正文回答，不要输出方括号状态行。" }
      const current = await options.store.get(options.sessionID)
      if (current) {
        const again = compactMessages(toChatMessages(current, retryPrompt, options.vision), options.maxContextChars ?? DEFAULT_MAX_CONTEXT_CHARS)
        again.push(retryMsg)
        messages.length = 0
        messages.push(...again)
      }
      continue
    }
    // 重试仍只吐状态行：给一句正常的话收尾，别把状态行当回答入库。
    if (!failed && calls.size === 0 && statusLineOnly) {
      text = "嗯……我刚才卡住了，没说上话。你再说一次？"
    }
    // 整轮空响应：先重试一次；还是空就写句人话，别在对话里留一个空白气泡。
    if (!failed && calls.size === 0 && !text.trim() && !reasoning.trim() && !options.signal?.aborted) {
      if (emptyRetries < 1) {
        emptyRetries++
        options.onEvent?.({ type: "status", message: "这一轮没接上话，再试一次…" })
        const retryPrompt = systemPrompt + "\n\n" + EMPTY_RETRY_PROMPT
        const retryMsg = { role: "user" as const, content: "请现在用中文回答我。" }
        const current = await options.store.get(options.sessionID)
        if (current) {
          const again = compactMessages(toChatMessages(current, retryPrompt, options.vision), options.maxContextChars ?? DEFAULT_MAX_CONTEXT_CHARS)
          again.push(retryMsg)
          messages.length = 0
          messages.push(...again)
        }
        continue
      }
      text = "（这一轮我没接上话，你再说一次？）"
    }
    if (reasoningEcho && calls.size === 0) {
      text = reasoning.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim()
      if (text) options.onEvent?.({ type: "text", content: text })
    }

    // 讨好式收尾兜底：删掉「我在呢/随时说」这类空话（带情绪/关心的句子保留）
    if (text && calls.size === 0) {
      const stripped = stripFillerSentences(text)
      if (stripped !== text) {
        text = stripped
        options.onEvent?.({ type: "text_trim", text })
      }
    }

    const message = await options.store.createMessage(options.sessionID, {
      role: "assistant",
      providerID: options.provider.name,
      modelID: options.model,
    })
    if (!message) throw new Error("failed to create assistant message")

    // 步骤起点（OpenCode 的 step-start）：放在这一步所有 part 的最前面。
    await options.store.createPart(options.sessionID, message.id, {
      id: newPartID(),
      type: "step-start",
      time: { created: stepStartedAt },
    })

    if (reasoning) {
      await options.store.createPart(options.sessionID, message.id, {
        id: newPartID(),
        type: "reasoning",
        text: reasoning,
        time: { created: Date.now() },
      })
    }
    if (text) {
      await options.store.createPart(options.sessionID, message.id, {
        id: newPartID(),
        type: "text",
        text,
        time: { created: Date.now() },
      })
    }

    // 这一步的模型输出已经结束：先落 step-finish，再决定是继续工具还是收尾。
    // reason=tool-calls 表示后面还有工具要跑；stop 表示这是最终回答。
    const stepReason: "stop" | "tool-calls" = calls.size === 0 ? "stop" : "tool-calls"
    const stepMs = Date.now() - stepStartedAt
    await options.store.createPart(options.sessionID, message.id, {
      id: newPartID(),
      type: "step-finish",
      reason: stepReason,
      duration: stepMs,
      time: { created: Date.now() },
    })
    options.onEvent?.({ type: "step_finish", index: turn, reason: stepReason, ms: stepMs })

    if (calls.size === 0) {
      // 流式在中途断了，但模型已经吐了正文（比如「我马上重写这个文件」）。
      // 不能把这句承诺当最终回答收尾：已写的正文已入库，带上它继续，让模型把该调的工具补上。
      if (failed && !options.signal?.aborted) {
        options.onEvent?.({ type: "status", message: "上一轮响应被中断，继续…" })
        continue
      }
      break
    }

    // 步骤说明现在就该留在答复区：用户要的是「执行前先看到这一步要做什么」。
    // 不再因为随后出现工具调用就把已经显示的文字撤掉。

    // 工具执行：只读/委派工具按连续分组并行，写类单独串行，保证安全与顺序。
    const runOneTool = async (call: PendingToolCall) => {
      const parsed = parseArgs(call.args)
      // 流式中断/参数被截断时不要执行工具：否则会拿空前缀去跑 write/bash 等危险操作。
      const invalid = !call.name || typeof parsed !== "object" || parsed === null || Array.isArray(parsed) || parsed._raw !== undefined
      const input = invalid ? {} : parsed
      const part = await options.store.createPart(options.sessionID, message.id, {
        id: newPartID(),
        type: "tool",
        callID: call.id || `call_${call.index}`,
        tool: call.name,
        state: { status: "running", input },
        time: { created: Date.now() },
      })
      if (!part) return
      options.onEvent?.({ type: "tool_start", id: part.id, name: call.name, args: input })
      const startedAt = Date.now()
      if (invalid) {
        const reason = "tool arguments invalid (stream interrupted)"
        await options.store.updatePart(options.sessionID, message.id, part.id, {
          state: { status: "error", input, error: reason },
        })
        options.onEvent?.({ type: "tool_error", id: part.id, error: reason })
        return
      }

      const disallowed = allowed && allowed.length && !allowed.includes("*") && !allowed.includes(call.name)
      // 工具异常必须变成这一条调用的失败结果，不能冒泡中断整个任务（opencode 同语义）。
      let output: string
      if (lastTurn) {
        output = `tool not allowed: ${call.name} (maximum steps reached)`
      } else if (disallowed) {
        output = `tool not allowed: ${call.name}`
      } else {
        try {
          output = await executeKernelTool(call.name, input, {
            projectRoot: options.projectRoot,
            sessionID: options.sessionID,
            permission: options.permission,
            snapshots: options.snapshots,
            askUser: options.askUser,
            spawnAgent: options.spawnAgent,
            signal: options.signal,
            // 工具上报的真实进度自动打上本次 part id，前端据此关联到对应步骤行
            onEvent: (event: any) => {
              options.onEvent?.(event.type === "tool_work" ? { ...event, toolId: part.id } : event)
            },
          }, options.tools)
        } catch (error) {
          output = `tool failed: ${error instanceof Error ? error.message : String(error)}`
        }
      }
      // 工具输出过长时截断回灌（存储不受限，只控制进上下文的量）
      // 截图类工具用 @@IMG@@ 前缀带出图片路径：正文照常回灌，图片写进 state.images。
      let images: { mime: string; path: string; title?: string }[] | undefined
      if (output.startsWith("@@IMG@@")) {
        const nl = output.indexOf("\n")
        const head = nl >= 0 ? output.slice(7, nl) : output.slice(7)
        const rest = nl >= 0 ? output.slice(nl + 1) : ""
        try {
          const meta = JSON.parse(head)
          if (Array.isArray(meta?.images)) images = meta.images
          output = rest || (images?.length ? `已截图 ${images.length} 张` : "截图完成")
        } catch {
          // 解析失败就按普通文本处理
        }
      }
      // 超长结果落盘：默认不截断，但一次十几万字符的抓取/日志会把整轮上下文吃掉。
      // 只回灌首尾，完整原文留在临时文件里，模型需要时再用 read 打开。
      const SPILL_THRESHOLD = 60000
      if (output.length > SPILL_THRESHOLD) {
        try {
          // 优先落在项目内的 .yuan/tool-output：模型之后用 read 取全文不会被权限拦。
          let dir = path.join(options.projectRoot || process.cwd(), ".yuan", "tool-output")
          let ok = true
          try {
            await fs.mkdir(dir, { recursive: true })
          } catch {
            ok = false
          }
          if (!ok) {
            dir = path.join(os.tmpdir(), "yuan-tool-output")
            await fs.mkdir(dir, { recursive: true })
          }
          const file = path.join(dir, `tool-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.txt`)
          await fs.writeFile(file, output, "utf8")
          const head = output.slice(0, 8000)
          const tail = output.slice(-2000)
          output = `${head}\n\n…（中间省略 ${output.length - 10000} 字符。完整输出已存到 ${file}，需要时用 read 打开）…\n\n${tail}`
        } catch {
          // 落盘失败就按原样回灌，不因为这事让工具失败
        }
      }
      if (MAX_TOOL_OUTPUT_CHARS > 0 && output.length > MAX_TOOL_OUTPUT_CHARS) {
        output = output.slice(0, MAX_TOOL_OUTPUT_CHARS) +
          `\n…（工具输出已截断，共 ${output.length} 字符；需要更多请缩小范围重新调用）`
      }

      const isError = /^(tool failed:|tool not allowed:|permission denied|unknown tool:|aborted)/.test(output)
        // 工具有时会直接返回「<工具名> failed: 原因」（如 read failed: path outside project），
        // 这也必须算失败，否则步骤里显示绿勾、模型还以为读成功了。webfetch 的前缀是 fetch failed:。
        // 注意 read 的输出会先带一行「## 路径」，所以按「行首」匹配，不能锚在整段开头。
        || new RegExp(`(?:^|\\n)${String(call.name || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+failed[:：]`, "i").test(output)
        || /(?:^|\n)fetch\s+failed[:：]/i.test(output)
      await options.store.updatePart(options.sessionID, message.id, part.id, {
        state: isError
          ? { status: "error", input, error: output }
          : { status: "completed", input, output, ...(images?.length ? { images } : {}) },
      })
      if (isError) options.onEvent?.({ type: "tool_error", id: part.id, error: output, ms: Date.now() - startedAt })
      else options.onEvent?.({ type: "tool_result", id: part.id, result: output, ms: Date.now() - startedAt })
    }
    // 分组成批次：连续只读/委派（read/list/grep/glob/webfetch/task）归一组并行，
    // 写类（write/patch/bash）各自独立一批保证串行，避免文件竞争与顺序问题。
    const PARALLEL = new Set(["read", "list", "grep", "glob", "webfetch", "task"])
    const batches: PendingToolCall[][] = []
    let batch: PendingToolCall[] = []
    for (const call of calls.values()) {
      if (PARALLEL.has(call.name)) {
        batch.push(call)
      } else {
        if (batch.length) { batches.push(batch); batch = [] }
        batches.push([call])
      }
    }
    if (batch.length) batches.push(batch)
    for (const group of batches) {
      await Promise.all(group.map(runOneTool))
    }
  }

  const final = await options.store.get(options.sessionID)
  if (!final) throw new Error(`session not found: ${options.sessionID}`)
  options.onEvent?.({ type: "status", message: "生成结束" })
  return final
}
