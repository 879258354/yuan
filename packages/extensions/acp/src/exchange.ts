/* 问—答：把外部 AI 的「提问」和元的「回答」摊开成看得懂的记录。
   纯函数、无 IO、可单测。元靠这些决定「它问了我该怎么接」。 */

import type { AcpPermDecision } from "./permission"

/** 一次「它问 → 我答」 */
export interface AcpAsk {
  /** 它想用的工具（write / read / bash…） */
  tool: string
  /** 它想动的目标：路径或命令 */
  target: string
  action: AcpPermDecision["action"]
  reason: string
}

export interface QuestionSignal {
  /** 是不是真的在等元回答（强信号，宁可漏判也不误判） */
  waiting: boolean
  /** 正文最后一句（给元自己判断） */
  lastLine: string
  /** 判定说明 */
  reason: string
}

/** 按优先级取「它想动的那个目标」 */
const TARGET_KEYS: [string, number][] = [
  ["command", 200],
  ["filepath", 160],
  ["filePath", 160],
  ["path", 160],
  ["file", 160],
  ["dir", 160],
  ["directory", 160],
  ["pattern", 120],
  ["query", 120],
  ["glob", 120],
]

function clip(s: unknown, max: number): string {
  const t = String(s ?? "").trim().replace(/\s+/g, " ")
  return t.length > max ? t.slice(0, max - 1) + "…" : t
}

/**
 * 从权限请求里读出「它想干什么」。
 * opencode 的 write 和 read 会发一模一样的 rawInput，所以工具名单独传进来。
 */
export function permTarget(
  toolCall: Record<string, unknown> | undefined,
  toolName?: string,
): string {
  const raw = (toolCall?.rawInput && typeof toolCall.rawInput === "object"
    ? toolCall.rawInput
    : toolCall?.raw && typeof toolCall.raw === "object"
      ? toolCall.raw
      : null) as Record<string, unknown> | null
  if (raw) {
    for (const [key, max] of TARGET_KEYS) {
      if (raw[key] != null && String(raw[key]).trim()) return clip(raw[key], max)
    }
  }
  // 拿不到 rawInput 时，标题往往就是它想干的事
  const title = String(toolCall?.title || "").trim()
  if (title && title !== toolName) return clip(title, 160)
  if (raw) return clip(JSON.stringify(raw), 120)
  return ""
}

/** 判断正文最后是不是「它在等元回答」 */
export function detectQuestion(text: string): QuestionSignal {
  const lines = String(text || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
  const lastLine = lines.length ? clip(lines[lines.length - 1], 200) : ""
  const tail = String(text || "").slice(-400)
  const DECIDE =
    /(请确认|需要你|要不要|是否|能不能|可以吗|行吗|怎么选|选哪|哪个|确认一下|你决定|你定|清空|覆盖|删除|装依赖|安装|等你回答|等你确认|等你答复|等你决定|请答复|请回答|请指示|请回复|等你拍板|等元)/
  if (!lastLine) return { waiting: false, lastLine: "", reason: "它没留正文" }
  const endsAsQuestion = /[？?]\s*$/.test(lastLine)
  const asksLoudly = /(等你回答|等你确认|等你答复|等你决定|需要你确认|请答复|请回答|请指示|请回复|等你拍板|等元)/.test(tail)
  // 结尾是「…我再动手 / 再继续」这类「等你发话」的收束，也算在等
  const waitsToProceed = /(再动手|再继续|再开始|然后继续|等.*(答复|回复|决定|确认))/.test(lastLine)
  if (asksLoudly || waitsToProceed || (endsAsQuestion && DECIDE.test(tail))) {
    return { waiting: true, lastLine, reason: "最后一句在等元回答" }
  }
  return { waiting: false, lastLine, reason: "最后一句不像在等回答" }
}

/**
 * 把一轮派活的结果排成三段给元看：
 * 它干了什么 / 它问了我什么、我怎么答的 / 它现在在等你吗。
 */
export function formatAskReport(args: {
  body: string
  tools: string[]
  asks: AcpAsk[]
  question: QuestionSignal
  stopReason?: string
}): string {
  const body = String(args.body || "").trim()
  const tools = (args.tools || []).slice(0, 15)
  const out: string[] = []

  out.push("【它干了什么】")
  out.push(body || "(它没返回正文)")
  if (tools.length) out.push(`它动过：${tools.join("、")}`)

  out.push("")
  out.push("【它问了我什么，我怎么答的】")
  if (args.asks.length) {
    args.asks.forEach((a, i) => {
      const want = a.target ? `想 ${a.tool} ${a.target}` : `想用 ${a.tool}`
      out.push(`${i + 1}) ${want} → 我${a.action === "allow" ? "放行" : "挡回"}（${a.reason}）`)
    })
  }
  const q = args.question
  if (q?.waiting) {
    if (!args.asks.length) out.push("权限它没找我要，但正文里问我了：")
    out.push(`它问：「${q.lastLine}」——我还没回；要答就带 session 再派一条，把答复写进 task（顺带提一条明确要求）。`)
  } else if (!args.asks.length) {
    out.push("它没问，自己拿主意了。")
  }

  out.push("")
  out.push("【它现在在等你吗】")
  if (q?.waiting) {
    out.push(`在等：它最后一句是「${q.lastLine}」。`)
  } else if (q?.lastLine) {
    out.push(`不像在等（最后一句：「${q.lastLine}」）。`)
  } else {
    out.push("它没留话。")
  }
  if (args.stopReason && args.stopReason !== "end_turn") out.push(`结束原因：${args.stopReason}`)

  return out.join("\n")
}
