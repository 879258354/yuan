// 第一层：Consolidator —— 会话上下文将满或空闲时，把旧对话压缩成 history.jsonl 档案。
// 这是 Jenny 的“短期对话 → 长期归档”入口；失败时写 [RAW] 兜底，绝不丢原文。
import { MemoryStore } from "./memory"
import { consolidatorPrompt } from "./prompts"

export interface ConsolidatorConfig {
  ratio: number
  pressureMessages: number
  pressureChars: number
  keepRecent: number
  keepRecentIdle: number
  maxPromptChars: number
}

const DEFAULT_CONFIG: ConsolidatorConfig = {
  ratio: 0.5,
  pressureMessages: 24,
  pressureChars: 40000,
  keepRecent: 6,
  keepRecentIdle: 4,
  maxPromptChars: 20000,
}

export type ChatFn = (model: string, messages: any[]) => Promise<any>

export interface ConsolidatorDeps {
  store: MemoryStore
  model: string
  chat: ChatFn
  saveSession: (session: any) => void
  log?: (msg: string) => void
  includeProjects?: boolean
  config?: Partial<ConsolidatorConfig>
  /** 按会话决定归档到哪个存储（模块化：项目会话落到该项目模块，返回 undefined 用默认 store） */
  resolveStore?: (session: any) => MemoryStore | undefined
}

function cleanModelText(raw: string): string {
  return String(raw || "")
    .replace(/<(?:think|thinking|reasoning)>[\s\S]*?<\/(?:think|thinking|reasoning)>/gi, "")
    .replace(/^```[a-zA-Z0-9_-]*\n?/, "")
    .replace(/```\s*$/, "")
    .trim()
}

// 写进长期记忆前，清掉元自己的 AI 腔口头禅——这些一旦进档案，下次又被喂回去，会无限复读。
// 只做确定性替换，不碰用户信息和事实。
const AI_TELL_SCRUB: Array<[RegExp, string]> = [
  [/不是客套，?是真接住了[。！!]?/g, ""],
  [/这句话我接住了[。！!]?/g, ""],
  [/我?接住你了[。！!]?/g, ""],
  [/我?接住了[。！!]?/g, "懂了"],
  [/我听着呢[。！!]?/g, ""],
  [/我在呢[。！!]?/g, ""],
  [/我陪着你[。！!]?/g, ""],
]
function scrubAiTells(text: string): string {
  let s = String(text || "")
  for (const [re, rep] of AI_TELL_SCRUB) s = s.replace(re, rep)
  return s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim()
}

export function messageText(m: any): string {
  if (!m) return ""
  if (typeof m.text === "string" && m.text.trim()) return m.text
  const c = m.content
  if (typeof c === "string") return c
  if (Array.isArray(c)) {
    return c.map((p: any) => (typeof p?.text === "string" ? p.text : "")).filter(Boolean).join("\n")
  }
  return ""
}

export class Consolidator {
  private deps: ConsolidatorDeps
  private config: ConsolidatorConfig

  constructor(deps: ConsolidatorDeps) {
    this.deps = deps
    this.config = { ...DEFAULT_CONFIG, ...(deps.config || {}) }
  }

  configure(config?: Partial<ConsolidatorConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...(config || {}) }
  }

  setModel(model: string) {
    this.deps.model = model
  }

  /** 解析目标存储：resolveStore 返回的优先，否则回退默认 store。 */
  private storeOf(session: any): MemoryStore {
    return this.deps.resolveStore?.(session) || this.deps.store
  }

  private conversation(session: any): { role: string; text: string }[] {
    const out: { role: string; text: string }[] = []
    for (const m of Array.isArray(session?.messages) ? session.messages : []) {
      const role = m?.role === "user" ? "user" : m?.role === "assistant" ? "assistant" : ""
      if (!role) continue
      const text = messageText(m).trim()
      if (!text) continue
      out.push({ role, text })
    }
    return out
  }

  private pending(session: any): { all: { role: string; text: string }[]; start: number; list: { role: string; text: string }[] } {
    const all = this.conversation(session)
    const start = Math.min(all.length, Math.max(0, Math.floor(Number(session?.memoryConsolidated) || 0)))
    return { all, start, list: all.slice(start) }
  }

  shouldConsolidate(session: any, now = Date.now()): boolean {
    const store = this.storeOf(session)
    if (!store.config.enabled || !session || session.archived) return false
    const { list } = this.pending(session)
    if (list.length <= this.config.keepRecentIdle) return false
    const chars = list.reduce((n, m) => n + m.text.length, 0)
    if (list.length >= this.config.pressureMessages || chars >= this.config.pressureChars) return true
    const updated = new Date(session.updatedAt || session.createdAt || 0).getTime()
    const idleMin = (now - updated) / 60000
    return idleMin >= (store.config.idleCompactMinutes || 15)
  }

  async maybeConsolidate(session: any, reason = "auto", now = Date.now()): Promise<boolean> {
    if (!this.shouldConsolidate(session, now)) return false
    const pressure = (() => {
      const { list } = this.pending(session)
      return list.length >= this.config.pressureMessages || list.reduce((n, m) => n + m.text.length, 0) >= this.config.pressureChars
    })()
    return this.consolidate(session, reason, pressure ? this.config.keepRecent : this.config.keepRecentIdle)
  }

  async consolidate(session: any, reason: string, keepRecent = this.config.keepRecent): Promise<boolean> {
    const store = this.storeOf(session)
    if (!store.config.enabled || !session) return false
    const { start, list } = this.pending(session)
    if (list.length <= keepRecent) return false
    const ratio = Math.max(0.1, Math.min(1, this.config.ratio))
    const wanted = Math.max(1, Math.floor(list.length * ratio))
    const count = Math.min(list.length - keepRecent, wanted)
    if (count <= 0) return false
    const slice = list.slice(0, count)
    const lines: string[] = []
    let used = 0
    for (let i = 0; i < slice.length; i++) {
      const text = slice[i].text.length > 2500 ? slice[i].text.slice(0, 2500) + "…" : slice[i].text
      const line = `${start + i + 1}. ${slice[i].role === "user" ? "用户" : "元"}: ${text}`
      if (used + line.length > this.config.maxPromptChars) break
      lines.push(line)
      used += line.length + 1
    }
    if (!lines.length) return false
    const convo = lines.join("\n")
    let summary = ""
    try {
      const resp = await this.deps.chat(this.deps.model, [
        { role: "system", content: consolidatorPrompt(String(session.id || ""), String(session.createdAt || "")) },
        { role: "user", content: `待归档对话：\n${convo}` },
      ])
      summary = cleanModelText(resp?.content || "")
    } catch (e: any) {
      this.deps.log?.(`[Memory] Consolidator 失败，写 RAW 兜底: ${e?.message || e}`)
      summary = `[RAW] 会话 ${session.id} 的原始归档（模型总结失败，保留原文）\n${convo.slice(0, 12000)}`
    }
    if (!summary) summary = `[RAW] 会话 ${session.id} 的原始归档\n${convo.slice(0, 12000)}`
    summary = scrubAiTells(summary)
    const visible = this.deps.includeProjects !== false || !session.projectId
    if (!/^\(nothing\)$/i.test(summary)) {
      store.appendHistory(summary, String(session.id || ""), visible)
    }
    session.memoryConsolidated = start + count
    session.memoryLastActiveAt = new Date().toISOString()
    this.deps.saveSession(session)
    this.deps.log?.(`[Memory] Consolidator(${reason}): ${count} 条消息 → history（会话 ${session.id}）`)
    return true
  }

  async scan(sessions: any[]): Promise<void> {
    for (const s of sessions) {
      try { await this.maybeConsolidate(s) } catch (e: any) {
        this.deps.log?.(`[Memory] Consolidator 扫描失败 (${s?.id}): ${e?.message || e}`)
      }
    }
  }
}
