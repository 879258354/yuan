// 元 LLM 用量记录
// provider 拿到模型返回的 usage 后，追加一行到 <dataDir>/yuan/token-usage.jsonl
// 失败绝不影响对话主流程。

import * as fs from "node:fs"
import * as path from "node:path"

const DEFAULT_DATA_DIR = "E:\\yuan-data"

function num(v: any): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined
}

export function usageDataDir(): string {
  return String(process.env.YUAN_DATA_DIR || DEFAULT_DATA_DIR).replace(/[\\/]+$/, "")
}

export function usageLogFile(): string {
  return path.join(usageDataDir(), "yuan", "token-usage.jsonl")
}

function hostOf(baseURL?: string): string {
  try {
    const raw = String(baseURL || "").trim()
    if (!raw) return ""
    const u = new URL(raw.includes("://") ? raw : `https://${raw}`)
    return u.host
  } catch {
    return ""
  }
}

/** 把一次模型调用的 usage 落到 jsonl。拿不到有效数字就直接跳过。 */
export function recordUsage(
  model: string,
  usage: any,
  opts: { stream?: boolean; baseURL?: string } = {},
): void {
  try {
    if (!usage || typeof usage !== "object") return
    const prompt = num(usage.prompt_tokens) ?? num(usage.input_tokens)
    const completion = num(usage.completion_tokens) ?? num(usage.output_tokens)
    const total = num(usage.total_tokens) ?? ((prompt ?? 0) + (completion ?? 0))
    if (prompt === undefined && completion === undefined && !total) return

    const pDetails = usage.prompt_tokens_details || usage.input_tokens_details || {}
    const cDetails = usage.completion_tokens_details || usage.output_tokens_details || {}
    // opencode 网关在 usage.opencode 里给更细的账（缓存读写、推理 token、按牌价的真实花费）
    const oc = usage.opencode || {}
    const ocTokens = oc.tokens || {}

    const cached = num(pDetails.cached_tokens) ?? num(ocTokens.cache_read)
    const reasoning = num(cDetails.reasoning_tokens) ?? num(ocTokens.reasoning)
    const cost = num(usage.cost) ?? num(usage.total_cost)
    const listCost = num(oc.list_cost) ?? num(usage.list_cost)

    const line = {
      ts: new Date().toISOString(),
      model: String(model || ""),
      host: hostOf(opts.baseURL),
      stream: Boolean(opts.stream),
      prompt_tokens: prompt ?? 0,
      completion_tokens: completion ?? 0,
      total_tokens: total ?? 0,
      cached_tokens: cached ?? 0,
      reasoning_tokens: reasoning ?? 0,
      cost: cost ?? null,
      list_cost: listCost ?? null,
    }

    const file = usageLogFile()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, `${JSON.stringify(line)}\n`, "utf8")
  } catch (e: any) {
    console.error("[LLM] 用量记录失败:", String(e?.message || e).slice(0, 120))
  }
}

/** 字符数粗估 token（仅在渠道完全不返回 usage 时兜底，标 estimated） */
export function estimateTokens(text: string): number {
  if (!text) return 0
  const ascii = (text.match(/[\x00-\x7F]/g) || []).length
  const wide = text.length - ascii
  return Math.max(1, Math.ceil(ascii / 4 + wide / 1.5))
}

export function recordEstimatedUsage(
  model: string,
  promptText: string,
  completionText: string,
  opts: { baseURL?: string } = {},
): void {
  try {
    const prompt = estimateTokens(promptText)
    const completion = estimateTokens(completionText)
    if (!prompt && !completion) return
    const line = {
      ts: new Date().toISOString(),
      model: String(model || ""),
      host: hostOf(opts.baseURL),
      stream: true,
      prompt_tokens: prompt,
      completion_tokens: completion,
      total_tokens: prompt + completion,
      cached_tokens: 0,
      reasoning_tokens: 0,
      cost: null,
      list_cost: null,
      estimated: true,
    }
    const file = usageLogFile()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, `${JSON.stringify(line)}\n`, "utf8")
  } catch (e: any) {
    console.error("[LLM] 用量粗估记录失败:", String(e?.message || e).slice(0, 120))
  }
}
