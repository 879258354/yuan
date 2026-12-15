// OpenAI Provider - 兼容 OpenAI 协议的各种网关/模型。
// 设计目标：任何模型都能跑。参数不兼容时自动降级，响应格式差异尽量容忍。
import { LLMProvider, ChatMessage, StreamResponse, ModelInfo, ProviderName } from "../index"
import { recordUsage, recordEstimatedUsage } from "./usage-log"

const DEFAULT_MAX_TOKENS = Number(process.env.YUAN_MAX_TOKENS || 16384)

// content 可能是字符串，也可能是 [{type:"text",text}] 之类的数组
function textOfContent(content: any): string {
  if (content == null) return ""
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    return content
      .map((part: any) => {
        if (typeof part === "string") return part
        if (typeof part?.text === "string") return part.text
        if (typeof part?.content === "string") return part.content
        return ""
      })
      .join("")
  }
  if (typeof content === "object") {
    if (typeof content.text === "string") return content.text
    return ""
  }
  return String(content)
}

// 各家推理字段名不同：reasoning_content / reasoning / thinking / thinking_content
function reasoningOf(obj: any): string {
  if (!obj) return ""
  const value = obj.reasoning_content ?? obj.reasoning ?? obj.thinking ?? obj.thinking_content ?? obj.reasoning_text
  if (typeof value === "string") return value
  if (value && typeof value === "object" && typeof value.text === "string") return value.text
  return ""
}

// 兼容 camelCase（主 agent）与 snake_case（子代理）两种消息命名
function normalizeMessages(messages: ChatMessage[]): any[] {
  return messages.map((m: any) => {
    const toolCalls = m.toolCalls || m.tool_calls
    const toolCallId = m.toolCallId || m.tool_call_id
    const normalized = Array.isArray(toolCalls)
      ? toolCalls
          .filter((tc: any) => tc?.function?.name || tc?.name)
          .map((tc: any) => ({
            id: tc.id || `call_${Math.random().toString(36).slice(2, 10)}`,
            type: "function",
            function: {
              name: tc.function?.name || tc.name,
              arguments:
                typeof tc.function?.arguments === "string"
                  ? tc.function.arguments
                  : JSON.stringify(tc.arguments ?? tc.function?.arguments ?? {}),
            },
          }))
      : undefined

    const msg: any = {
      role: m.role,
      // 多模态内容块（含图片）原样透传；纯文本才压成字符串
      content: Array.isArray(m.content) ? m.content : textOfContent(m.content),
    }
    if (normalized && normalized.length) msg.tool_calls = normalized
    if (toolCallId) msg.tool_call_id = toolCallId
    // 有 tool_calls 时 content 允许为空串；部分渠道对 null 更宽容
    if (!msg.content && normalized && normalized.length) msg.content = null
    return msg
  })
}

function normalizeTools(tools?: any[]): any[] | undefined {
  if (!Array.isArray(tools) || tools.length === 0) return undefined
  const normalized = tools
    .map((tool: any) => {
      const fn = tool?.function || tool
      if (!fn?.name) return null
      return {
        type: "function",
        function: {
          name: fn.name,
          description: fn.description || "",
          parameters: fn.parameters || { type: "object", properties: {} },
        },
      }
    })
    .filter(Boolean)
  return normalized.length ? normalized : undefined
}

// 只有明确的"参数不被支持"才降级；网络/限流错误交给上层重试
function isParamIssue(status: number, errText: string): boolean {
  if (status !== 400 && status !== 404 && status !== 422) return false
  return /temperature|max_tokens|max_completion_tokens|tools|tool_choice|function|stream_options|unsupported|not support|invalid_request|unknown field|unrecognized/i.test(
    errText,
  )
}

type BodyFactory = (base: any) => any

function promptTextOf(messages: ChatMessage[]): string {
  try {
    return (messages || [])
      .map((m) => {
        if (typeof m?.content === "string") return m.content
        if (Array.isArray(m?.content)) return m.content.map((p: any) => (p?.type === "text" ? p.text : "")).join("")
        return ""
      })
      .join("\n")
  } catch {
    return ""
  }
}

export class OpenAIProvider implements LLMProvider {
  name: ProviderName = "openai"

  models: ModelInfo[] = [
    { id: "gpt-4o", name: "GPT-4o", provider: "openai", supportsTools: true, supportsStreaming: true },
    { id: "gpt-4o-mini", name: "GPT-4o Mini", provider: "openai", supportsTools: true, supportsStreaming: true },
    { id: "gpt-4-turbo", name: "GPT-4 Turbo", provider: "openai", supportsTools: true, supportsStreaming: true },
    { id: "gpt-3.5-turbo", name: "GPT-3.5 Turbo", provider: "openai", supportsTools: true, supportsStreaming: true },
  ]

  private apiKey?: string
  private baseURL?: string

  constructor(apiKey?: string, baseURL?: string) {
    this.apiKey = apiKey || process.env.OPENAI_API_KEY
    this.baseURL = baseURL || process.env.OPENAI_BASE_URL || "https://api.openai.com/v1"
  }

  configure(apiKey?: string, baseURL?: string) {
    if (apiKey !== undefined) this.apiKey = apiKey
    if (baseURL !== undefined && baseURL) this.baseURL = baseURL
  }

  isConfigured(): boolean {
    // OpenAI 兼容端点可能不需要密钥（本地 Ollama / LM Studio / 内网网关）
    return Boolean(this.apiKey || this.baseURL)
  }

  private endpoint(): string {
    const base = String(this.baseURL || "")
      .trim()
      .replace(/\/+$/, "")
      .replace(/\/chat\/completions$/i, "")
    return `${base}/chat/completions`
  }

  private headers(sessionId?: string): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json" }
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`
    // OpenCode Go 网关（opencode.ai）要求带 x-opencode-session 才能路由/缓存
    if (sessionId && /opencode\.ai/i.test(this.baseURL || "")) headers["x-opencode-session"] = sessionId
    return headers
  }

  // 用「首条用户消息」算一个稳定会话 ID：同一对话每轮不变，不同对话不同。
  private sessionIdFor(body: any): string {
    try {
      const msgs: any[] = Array.isArray(body?.messages) ? body.messages : []
      const firstUser = msgs.find((m) => m && m.role === "user")
      const c = firstUser?.content
      const seed = typeof c === "string" ? c : JSON.stringify(c || "")
      let h = 0
      for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0
      return "yuan-" + (h >>> 0).toString(16)
    } catch {
      return "yuan-yuan"
    }
  }

  // 依次尝试：原样 → 去 temperature → max_completion_tokens → 去 max —— 去 tools
  private readonly fallbacks: BodyFactory[] = [
    (b) => b,
    (b) => {
      const c = { ...b }
      delete c.temperature
      return c
    },
    (b) => {
      const c = { ...b }
      if (c.max_tokens !== undefined) {
        c.max_completion_tokens = c.max_tokens
        delete c.max_tokens
      }
      return c
    },
    (b) => {
      const c = { ...b }
      delete c.max_tokens
      delete c.max_completion_tokens
      return c
    },
    (b) => {
      const c = { ...b }
      delete c.max_tokens
      delete c.max_completion_tokens
      delete c.temperature
      delete c.tools
      delete c.tool_choice
      return c
    },
    (b) => {
      // 少数网关不认 stream_options，去掉再试（宁可拿不到 usage，也别请求失败）
      const c = { ...b }
      delete c.stream_options
      return c
    },
  ]

  private async request(baseBody: any, signal: AbortSignal): Promise<Response> {
    const MAX_RETRIES = 4
    const sessionId = this.sessionIdFor(baseBody)
    let lastError: any
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      let previous = ""
      let retryable = false
      for (let i = 0; i < this.fallbacks.length; i++) {
        const body = this.fallbacks[i]({ ...baseBody })
        const serialized = JSON.stringify(body)
        if (serialized === previous) continue
        previous = serialized
        let response: Response
        try {
          response = await fetch(this.endpoint(), {
            method: "POST",
            headers: this.headers(sessionId),
            body: serialized,
            signal,
          })
        } catch (e: any) {
          // 网络/连接中断：可重试
          lastError = new Error(`OpenAI API 连接失败: ${String(e?.message || e).slice(0, 160)}`)
          retryable = true
          break
        }
        if (response.ok) return response
        const errText = await response.text().catch(() => "")
        lastError = new Error(`OpenAI API error: ${response.status} ${response.statusText} ${errText.slice(0, 300)}`)
        if (isParamIssue(response.status, errText)) {
          console.error(`[LLM] 参数不兼容(status=${response.status})，降级重试：${errText.replace(/\s+/g, " ").slice(0, 120)}`)
          continue
        }
        // 5xx / 429 / 408 等服务端临时故障：标记可重试
        retryable = response.status >= 500 || response.status === 429 || response.status === 408
        break
      }
      if (retryable && attempt < MAX_RETRIES - 1) {
        const wait = Math.min(800 + 900 * Math.pow(2, attempt), 6000)
        console.error(`[LLM] 服务端临时错误，${wait}ms 后重试（第 ${attempt + 1}/${MAX_RETRIES} 次）：${String(lastError?.message || "").slice(0, 120)}`)
        await new Promise((r) => setTimeout(r, wait))
        continue
      }
      break
    }
    throw lastError || new Error("OpenAI API error")
  }

  async *streamChat(
    model: string,
    messages: ChatMessage[],
    tools?: any[],
    temperature?: number,
    signal?: AbortSignal,
  ): AsyncGenerator<{ type: "text" | "tool_call" | "reasoning"; data: any }> {
    const streamCtrl = new AbortController()
    let streamTimer: any = setTimeout(() => { try { streamCtrl.abort() } catch {} }, 300000)
    if (typeof (streamTimer as any).unref === "function") (streamTimer as any).unref()
    let firstChunk = true

    if (signal) {
      if (signal.aborted) throw new Error("aborted")
      signal.addEventListener("abort", () => { try { streamCtrl.abort() } catch {} }, { once: true })
    }

    let response: Response
    try {
      response = await this.request(
        {
          model,
          messages: normalizeMessages(messages),
          tools: normalizeTools(tools),
          temperature: typeof temperature === "number" ? temperature : undefined,
          max_tokens: DEFAULT_MAX_TOKENS,
          stream: true,
          stream_options: { include_usage: true },
        },
        streamCtrl.signal,
      )
    } catch (e: any) {
      clearTimeout(streamTimer)
      console.error(`[LLM] stream 连接失败: ${e?.name} ${String(e?.message || e).slice(0, 200)}`)
      if (e?.name === "AbortError") throw new Error(signal?.aborted ? "aborted" : "流式连接超时（300s无响应）")
      throw e
    }

    const reader = response.body?.getReader()
    if (!reader) throw new Error("No response body")

    const decoder = new TextDecoder()
    let buffer = ""
    let sseDone = false
    let textBuf = ""
    let reasoningBuf = ""
    let emittedToolCalls = 0
    let finishReason = ""
    let lastUsage: any = null

    while (true) {
      clearTimeout(streamTimer)
      const waitMs = firstChunk ? 300000 : 180000
      streamTimer = setTimeout(() => { try { streamCtrl.abort() } catch {} }, waitMs)
      let result: any
      try {
        result = await reader.read()
      } catch (e: any) {
        clearTimeout(streamTimer)
        console.error(`[LLM] stream 读取中断: ${e?.name} ${String(e?.message || e).slice(0, 200)}`)
        if (e?.name === "AbortError") throw new Error(`流式数据中断（${waitMs / 1000}s无新数据）`)
        throw e
      }
      clearTimeout(streamTimer)
      firstChunk = false
      if (result.done) break

      buffer += decoder.decode(result.value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() || ""

      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line || line.startsWith(":") || line.startsWith("event:") || line.startsWith("id:") || line.startsWith("retry:")) continue
        // 兼容 "data: {...}"、"data:{...}"，以及少数直接返回裸 JSON 的渠道
        let payload = ""
        if (line.startsWith("data:")) payload = line.slice(5).trim()
        else if (line.startsWith("{")) payload = line
        else continue
        if (payload === "[DONE]") {
          sseDone = true
          break
        }
        let parsed: any
        try {
          parsed = JSON.parse(payload)
        } catch {
          continue
        }
        if (parsed?.error) {
          throw new Error(`OpenAI API error: ${parsed.error?.message || JSON.stringify(parsed.error).slice(0, 200)}`)
        }
        // 用量：不少渠道在末帧单独给 usage，此时 choices 为空，必须先接住再 continue
        if (parsed?.usage) lastUsage = parsed.usage
        else if (parsed?.opencode?.usage) lastUsage = parsed.opencode.usage
        const choice = parsed.choices?.[0]
        if (!choice) continue
        // 有些渠道把完整 message 当流式块返回，也一并兼容
        const delta = choice.delta || choice.message || {}
        if (choice.finish_reason) finishReason = String(choice.finish_reason)

        const reasoningDelta = reasoningOf(delta)
        if (reasoningDelta) {
          reasoningBuf += reasoningDelta
          yield { type: "reasoning", data: reasoningDelta }
        }

        const textDelta = textOfContent(delta.content)
        if (textDelta) {
          textBuf += textDelta
          yield { type: "text", data: textDelta }
        }

        if (delta.tool_calls) {
          const list = Array.isArray(delta.tool_calls) ? delta.tool_calls : [delta.tool_calls]
          for (const tc of list) {
            if (!tc) continue
            emittedToolCalls++
            yield { type: "tool_call", data: tc }
          }
        }
      }
      if (sseDone) break
    }

    console.log(
      `[LLM] stream 结束: 正文 ${textBuf.trim().length} 字 / 推理 ${reasoningBuf.length} 字 / 工具调用 ${emittedToolCalls} 次` +
        (finishReason ? ` / finish=${finishReason}` : ""),
    )

    const hasText = textBuf.trim().length > 0
    // 用量落盘：优先用渠道给的真实值，拿不到就按字符粗估并标 estimated
    if (lastUsage) {
      recordUsage(model, lastUsage, { stream: true, baseURL: this.baseURL })
      yield { type: "usage" as any, data: lastUsage }
    } else if (hasText || reasoningBuf.trim()) {
      recordEstimatedUsage(model, promptTextOf(messages), textBuf + reasoningBuf, { baseURL: this.baseURL })
    }
    // 只思考不产出：把推理当正文回填空，避免上层拿到空结果直接判失败
    if (!hasText && reasoningBuf.trim()) {
      yield { type: "text", data: reasoningBuf.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim() }
    }
    // 真正空流（无正文、无推理、无工具）：按超时处理，让上层决定是否重试
    if (!hasText && emittedToolCalls === 0 && !reasoningBuf.trim()) {
      throw new Error("模型返回空流（无内容无工具调用，按超时处理）")
    }
  }

  // 有些网关即使 stream:false 也返回 SSE，这里统一按流聚合
  private async collectSse(response: Response): Promise<{ text: string; reasoning: string; toolCalls: any[]; usage?: any }> {
    const reader = response.body?.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    let text = ""
    let reasoning = ""
    let usage: any
    const toolCalls: any[] = []
    const merge = (tc: any) => {
      if (!tc) return
      const index = typeof tc.index === "number" ? tc.index : toolCalls.length
      const existing = toolCalls[index]
      if (!existing) {
        toolCalls[index] = {
          id: tc.id || `call_${index}`,
          type: "function",
          function: { name: tc.function?.name || tc.name || "", arguments: tc.function?.arguments ?? tc.arguments ?? "" },
        }
        return
      }
      if (tc.id) existing.id = tc.id
      if (tc.function?.name) existing.function.name += String(tc.function.name)
      if (tc.function?.arguments) {
        existing.function.arguments =
          typeof existing.function.arguments === "string"
            ? existing.function.arguments + String(tc.function.arguments)
            : { ...existing.function.arguments, ...tc.function.arguments }
      }
    }
    if (!reader) return { text, reasoning, toolCalls, usage }
    while (true) {
      const r = await reader.read()
      if (r.done) break
      buffer += decoder.decode(r.value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() || ""
      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line || line.startsWith(":") || line.startsWith("event:")) continue
        let payload = ""
        if (line.startsWith("data:")) payload = line.slice(5).trim()
        else if (line.startsWith("{")) payload = line
        else continue
        if (payload === "[DONE]") continue
        let parsed: any
        try { parsed = JSON.parse(payload) } catch { continue }
        if (parsed?.usage) usage = parsed.usage
        else if (parsed?.opencode?.usage) usage = parsed.opencode.usage
        const choice = parsed.choices?.[0]
        if (!choice) continue
        const delta = choice.delta || choice.message || {}
        reasoning += reasoningOf(delta)
        text += textOfContent(delta.content)
        if (delta.tool_calls) {
          const list = Array.isArray(delta.tool_calls) ? delta.tool_calls : [delta.tool_calls]
          list.forEach(merge)
        }
      }
    }
    return { text, reasoning, toolCalls: toolCalls.filter(Boolean), usage }
  }

  async chat(
    model: string,
    messages: ChatMessage[],
    tools?: any[],
    temperature?: number,
  ): Promise<StreamResponse> {
    const chatCtrl = new AbortController()
    const chatTimer = setTimeout(() => chatCtrl.abort(), 300000)
    let response: Response
    try {
      response = await this.request(
        {
          model,
          messages: normalizeMessages(messages),
          tools: normalizeTools(tools),
          temperature: typeof temperature === "number" ? temperature : undefined,
          max_tokens: DEFAULT_MAX_TOKENS,
          stream: false,
        },
        chatCtrl.signal,
      )
    } catch (e: any) {
      clearTimeout(chatTimer)
      if (e?.name === "AbortError" || e?.name === "TimeoutError") throw new Error("模型响应超时（300s）")
      throw e
    }
    clearTimeout(chatTimer)

    const contentType = response.headers.get("content-type") || ""
    let content = ""
    let reasoningText = ""
    let rawToolCalls: any[] = []

    let usage: any
    if (/text\/event-stream/i.test(contentType)) {
      const collected = await this.collectSse(response)
      content = collected.text
      reasoningText = collected.reasoning
      rawToolCalls = collected.toolCalls
      usage = collected.usage
    } else {
      const raw = await response.text()
      let result: any
      try {
        result = JSON.parse(raw)
      } catch {
        const collected = await this.collectSse(new Response(raw))
        content = collected.text
        reasoningText = collected.reasoning
        rawToolCalls = collected.toolCalls
        result = null
      }
      if (result) {
        if (result?.error) {
          throw new Error(`OpenAI API error: ${result.error?.message || JSON.stringify(result.error).slice(0, 200)}`)
        }
        if (result?.usage) usage = result.usage
        else if (result?.opencode?.usage) usage = result.opencode.usage
        const choice = result.choices?.[0]
        content = textOfContent(choice?.message?.content)
        reasoningText = reasoningOf(choice?.message)
        rawToolCalls = Array.isArray(choice?.message?.tool_calls) ? choice.message.tool_calls : []
      }
    }

    if (usage) recordUsage(model, usage, { stream: false, baseURL: this.baseURL })
    else if (content.trim() || reasoningText.trim()) {
      recordEstimatedUsage(model, promptTextOf(messages), content + reasoningText, { baseURL: this.baseURL })
    }

    // 推理模型只给 reasoning：当正文用（调用方会自行判断是否可执行）
    if (!content.trim() && reasoningText.trim()) {
      content = reasoningText.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim()
    }

    console.log(`[LLM] Response: content=${content.substring(0, 50)}..., toolCalls=${rawToolCalls.length}`)

    const toolCalls = rawToolCalls
      .map((tc: any) => {
        let args: any = tc.function?.arguments ?? tc.arguments
        if (typeof args === "string") {
          try { args = JSON.parse(args) } catch { args = { _raw: args } }
        }
        return {
          id: tc.id || `call_${Math.random().toString(36).slice(2, 10)}`,
          type: "function",
          function: {
            name: tc.function?.name || tc.name,
            arguments: args ?? {},
          },
        }
      })
      .filter((tc: any) => typeof tc.function?.name === "string" && tc.function.name.length > 0)

    return {
      content,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
    }
  }

  async chatWithTools(model: string, messages: ChatMessage[], tools: any[]): Promise<StreamResponse> {
    return this.chat(model, messages, tools)
  }
}

export default OpenAIProvider
