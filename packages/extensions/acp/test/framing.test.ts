import { describe, expect, test } from "bun:test"
import { describeUpdate, encodeMessage, pushChunk, toolText } from "../src/framing"

describe("acp/framing", () => {
  test("encodeMessage 一行一条", () => {
    expect(encodeMessage({ jsonrpc: "2.0", id: 1 })).toBe('{"jsonrpc":"2.0","id":1}\n')
  })

  test("pushChunk 切分完整行、留下半行", () => {
    const first = pushChunk("", '{"a":1}\n{"b":')
    expect(first.lines).toEqual(['{"a":1}'])
    expect(first.rest).toBe('{"b":')
    const second = pushChunk(first.rest, '2}\n{"c":3}\n')
    expect(second.lines).toEqual(['{"b":2}', '{"c":3}'])
    expect(second.rest).toBe("")
  })

  test("pushChunk 跳过空行", () => {
    expect(pushChunk("", "\n\n{\"a\":1}\n\n").lines).toEqual(['{"a":1}'])
  })

  test("toolText 只取文本内容", () => {
    expect(toolText([{ type: "text", text: "a" }, { type: "text", text: "b" }, { type: "image" } as any])).toBe("ab")
    expect(toolText(undefined)).toBe("")
  })

  test("describeUpdate 翻译各类更新", () => {
    expect(describeUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } })).toEqual({ kind: "text", text: "hi" })
    expect(describeUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "想" } })).toEqual({ kind: "thought", text: "想" })
    expect(describeUpdate({ sessionUpdate: "tool_call", toolCallId: "t1", title: "读", status: "in_progress", toolCall: { toolCallId: "t1", content: [{ type: "text", text: "x" }] } })).toMatchObject({ kind: "tool", toolCallId: "t1", title: "读", status: "in_progress", text: "x" })
    expect(describeUpdate({ sessionUpdate: "plan", entries: [{ id: "1" }] })).toEqual({ kind: "plan", entries: [{ id: "1" }] })
    expect(describeUpdate({ sessionUpdate: "available_commands_update", commands: [{ name: "compact" }] })).toEqual({ kind: "commands", commands: [{ name: "compact" }] })
  })

  test("认不出来的更新不丢，也没有文本就不出声", () => {
    expect(describeUpdate({ sessionUpdate: "未来才有的类型" })).toEqual({ kind: "raw", raw: { sessionUpdate: "未来才有的类型" } })
    expect(describeUpdate(undefined)).toBeNull()
    expect(describeUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "" } })).toBeNull()
  })
})
