// Anthropic Provider - Supports Claude models
import { LLMProvider, ChatMessage, StreamResponse, ModelInfo, ProviderName } from "../index"

const DEFAULT_MAX_TOKENS = Number(process.env.YUAN_MAX_TOKENS || 16384)

function parseArgs(raw: any): Record<string, any> {
  if (raw && typeof raw === "object") return raw
  if (typeof raw !== "string" || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

// OpenAI 形状的内容块 → Anthropic 内容块（图片走 base64 source）
function toAnthropicBlocks(content: any): any {
  if (content == null) return ""
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return String(content)
  return content.map((part: any) => {
    if (!part || typeof part !== "object") return { type: "text", text: String(part ?? "") }
    if (part.type === "image_url") {
      const url = String(part.image_url?.url || "")
      const m = /^data:([^;,]+);base64,(.*)$/s.exec(url)
      if (m) return { type: "image", source: { type: "base64", media_type: m[1], data: m[2] } }
      return { type: "text", text: `[图片] ${url}` }
    }
    return { type: "text", text: String(part.text ?? "") }
  })
}

// ChatMessage 是 OpenAI 形状，Anthropic 需要 tool_use / tool_result 内容块，
// 并且 tool_result 必须紧跟对应的 tool_use 之后（同一条 user 消息里）。
function toAnthropicMessages(messages: ChatMessage[]): any[] {
  const out: any[] = []
  for (const message of messages) {
    if (message.role === "system") continue
    if (message.role === "assistant") {
      const content: any[] = []
      if (message.content) content.push({ type: "text", text: String(message.content) })
      for (const call of message.toolCalls || []) {
        if (!call?.function?.name) continue
        content.push({
          type: "tool_use",
          id: call.id,
          name: call.function.name,
          input: parseArgs(call.function.arguments),
        })
      }
      if (content.length) out.push({ role: "assistant", content })
      continue
    }
    if (message.role === "tool") {
      const block: any = {
        type: "tool_result",
        tool_use_id: message.toolCallId,
        content: message.content ?? "",
      }
      const last = out[out.length - 1]
      const isResultOnly =
        last?.role === "user" &&
        Array.isArray(last.content) &&
        last.content.every((part: any) => part.type === "tool_result")
      if (isResultOnly) last.content.push(block)
      else out.push({ role: "user", content: [block] })
      continue
    }
    out.push({ role: "user", content: toAnthropicBlocks(message.content) })
  }
  return out
}

function systemPrompt(messages: ChatMessage[]): string {
  return messages
    .filter((message) => message.role === "system")
    .map((message) => (typeof message.content === "string" ? message.content : ""))
    .filter(Boolean)
    .join("\n\n")
}

export class AnthropicProvider implements LLMProvider {
  name: ProviderName = "anthropic"

  models: ModelInfo[] = [
    { id: "claude-sonnet-4-20250514", name: "Claude Sonnet 4", provider: "anthropic", supportsTools: true, supportsStreaming: true },
    { id: "claude-3-5-sonnet-20241022", name: "Claude 3.5 Sonnet", provider: "anthropic", supportsTools: true, supportsStreaming: true },
    { id: "claude-3-5-haiku-20241022", name: "Claude 3.5 Haiku", provider: "anthropic", supportsTools: true, supportsStreaming: true },
  ]

  private apiKey?: string
  private baseURL?: string

  constructor(apiKey?: string, baseURL?: string) {
    this.apiKey = apiKey || process.env.ANTHROPIC_API_KEY
    this.baseURL = baseURL || process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com"
  }

  configure(apiKey?: string, baseURL?: string) {
    if (apiKey !== undefined) this.apiKey = apiKey
    if (baseURL !== undefined && baseURL) this.baseURL = baseURL
  }

  isConfigured(): boolean {
    return !!this.apiKey
  }

  private endpoint(): string {
    const base = String(this.baseURL || "").trim().replace(/\/+$/, "").replace(/\/v1\/messages$/i, "")
    return `${base}/v1/messages`
  }

  async *streamChat(
    model: string,
    messages: ChatMessage[],
    tools?: any[],
    temperature?: number,
    signal?: AbortSignal,
  ): AsyncGenerator<{ type: "text" | "tool_call" | "reasoning"; data: any }> {
    if (!this.apiKey) {
      throw new Error("Anthropic API key not configured")
    }

    const body: any = {
      model,
      max_tokens: DEFAULT_MAX_TOKENS,
      system: systemPrompt(messages) || undefined,
      messages: toAnthropicMessages(messages),
      temperature,
      stream: true,
    }
    if (tools?.length) {
      body.tools = tools.map((tool) => ({
        name: tool.function?.name || tool.name,
        description: tool.function?.description || tool.description || "",
        input_schema: tool.function?.parameters || tool.parameters || { type: "object", properties: {} },
      }))
    }

    const response = await fetch(this.endpoint(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
      signal,
    })

    if (!response.ok) {
      const detail = await response.text().catch(() => "")
      throw new Error(`Anthropic API error: ${response.status} ${response.statusText} ${detail.slice(0, 300)}`)
    }

    const reader = response.body?.getReader()
    if (!reader) throw new Error("No response body")

    const decoder = new TextDecoder()
    let buffer = ""
    let stopReason = ""

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() || ""

      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line.startsWith("data:")) continue
        const payload = line.slice(5).trim()
        if (!payload || payload === "[DONE]") continue

        let parsed: any
        try {
          parsed = JSON.parse(payload)
        } catch {
          continue
        }

        if (parsed.type === "error") {
          throw new Error(`Anthropic API error: ${parsed.error?.message || JSON.stringify(parsed.error).slice(0, 200)}`)
        }
        if (parsed.type === "message_delta" && parsed.delta?.stop_reason) {
          stopReason = String(parsed.delta.stop_reason)
        }
        if (parsed.type === "content_block_start" && parsed.content_block?.type === "tool_use") {
          yield {
            type: "tool_call",
            data: {
              index: parsed.index ?? 0,
              id: parsed.content_block.id,
              function: { name: parsed.content_block.name || "", arguments: "" },
            },
          }
          continue
        }
        if (parsed.type === "content_block_delta") {
          const delta = parsed.delta || {}
          if (delta.type === "text_delta" && delta.text) {
            yield { type: "text", data: delta.text }
            continue
          }
          if (delta.type === "input_json_delta" && delta.partial_json) {
            yield {
              type: "tool_call",
              data: { index: parsed.index ?? 0, function: { arguments: delta.partial_json } },
            }
            continue
          }
          // Extended thinking 的增量，交给上层按推理展示
          if (delta.type === "thinking_delta" && delta.thinking) {
            yield { type: "reasoning", data: delta.thinking }
          }
        }
      }
    }

    if (stopReason === "max_tokens") {
      console.error("[LLM] Anthropic 输出被 max_tokens 截断，工具参数可能不完整")
    }
  }

  async chat(
    model: string,
    messages: ChatMessage[],
    tools?: any[],
    temperature?: number,
  ): Promise<StreamResponse> {
    let content = ""
    const toolCalls: any[] = []
    const byIndex = new Map<number, any>()

    for await (const event of this.streamChat(model, messages, tools, temperature)) {
      if (event.type === "text") {
        content += event.data
        continue
      }
      if (event.type !== "tool_call") continue
      const index = Number(event.data?.index ?? 0)
      const call = byIndex.get(index) || { id: "", type: "function", function: { name: "", arguments: "" } }
      if (event.data?.id) call.id = event.data.id
      if (event.data?.function?.name) call.function.name = event.data.function.name
      if (event.data?.function?.arguments) call.function.arguments += event.data.function.arguments
      byIndex.set(index, call)
    }

    for (const call of byIndex.values()) {
      if (!call.function.name) continue
      toolCalls.push({ ...call, function: { name: call.function.name, arguments: parseArgs(call.function.arguments) } })
    }

    return { content, toolCalls: toolCalls.length ? toolCalls : undefined }
  }
}

export default AnthropicProvider
