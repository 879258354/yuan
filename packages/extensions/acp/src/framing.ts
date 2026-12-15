/* 纯函数：ACP 的分帧与「更新 → 界面条目」翻译。无 IO、无副作用，可单测。 */

import type { AcpSessionUpdate, AcpToolCallContent } from "./types"

/** 一条 JSON-RPC 消息（ACP 用换行分隔的 JSON） */
export function encodeMessage(message: unknown): string {
  return JSON.stringify(message) + "\n"
}

/**
 * 把新到的字节拼进缓冲，吐出所有完整的行。
 * ACP 是 NDJSON：一行一条消息，可能分多次到达，所以必须靠这个函数切。
 */
export function pushChunk(buffer: string, chunk: string): { lines: string[]; rest: string } {
  const buf = buffer + chunk
  const lines: string[] = []
  let start = 0
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === "\n") {
      const line = buf.slice(start, i).trim()
      if (line) lines.push(line)
      start = i + 1
    }
  }
  return { lines, rest: buf.slice(start) }
}

/** 工具调用内容里的可读文本（拼起来给界面显示） */
export function toolText(content: AcpToolCallContent[] | undefined): string {
  if (!Array.isArray(content)) return ""
  return content
    .map((c) => (typeof c?.text === "string" ? c.text : ""))
    .filter(Boolean)
    .join("")
}

export type UiUpdateKind =
  | "text"
  | "thought"
  | "tool"
  | "tool-update"
  | "plan"
  | "commands"
  | "mode"
  | "raw"

export interface UiUpdate {
  kind: UiUpdateKind
  text?: string
  toolCallId?: string
  title?: string
  status?: string
  entries?: unknown[]
  commands?: unknown[]
  raw?: unknown
}

/** 把 agent 的一条 session/update 翻成界面条目；认不出来的不丢，归到 raw。 */
export function describeUpdate(update: AcpSessionUpdate | undefined): UiUpdate | null {
  if (!update || typeof update !== "object") return null
  const kind = String(update.sessionUpdate || "")
  const text = typeof update.content?.text === "string" ? update.content.text : ""
  const toolCallId = String(update.toolCallId || update.toolCall?.toolCallId || "")
  const title = String(update.title || update.toolCall?.title || "")
  const status = String(update.status || update.toolCall?.status || "")

  switch (kind) {
    case "agent_message_chunk":
    case "user_message_chunk":
      if (!text) return null
      return { kind: "text", text }
    case "agent_thought_chunk":
      if (!text) return null
      return { kind: "thought", text }
    case "tool_call":
      return {
        kind: "tool",
        toolCallId,
        title,
        status,
        text: toolText(update.toolCall?.content || (update.content ? [update.content] : undefined)),
      }
    case "tool_call_update":
      return {
        kind: "tool-update",
        toolCallId,
        title,
        status,
        text: toolText(update.toolCall?.content || (update.content ? [update.content] : undefined)),
      }
    case "plan":
      return { kind: "plan", entries: Array.isArray(update.entries) ? update.entries : [] }
    case "available_commands_update":
      return { kind: "commands", commands: Array.isArray(update.commands) ? update.commands : [] }
    case "current_mode_update":
      return { kind: "mode", text: text || title || status }
    default:
      // 认不出来也要让界面看见，否则会「明明在跑但没显示」
      return { kind: "raw", raw: update }
  }
}
