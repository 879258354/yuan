import { describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import type { ChatMessage, LLMProvider, ModelInfo } from "../../llm/src"
import { SessionStore } from "../../session/src"
import { listKernelTools } from "../../tools/src/kernel-tools"
import { compactMessages, runAgent } from "../src"

class FakeProvider implements LLMProvider {
  name = "fake"
  models: ModelInfo[] = []
  calls = 0
  seen: ChatMessage[] = []
  preamble = ""
  badArgs = false
  failAfterText = false
  reasoningOnly = false
  emptyFirst = false
  overflowFirst = false
  sizes: number[] = []
  toolName = "todo"

  isConfigured(): boolean {
    return true
  }

  async *streamChat(
    _model: string,
    messages: ChatMessage[],
  ): AsyncGenerator<{ type: "text" | "tool_call" | "reasoning"; data: any }> {
    this.calls++
    this.seen = messages
    this.sizes.push(JSON.stringify(messages).length)
    if (this.overflowFirst && this.calls === 1) {
      throw new Error(
        "OpenAI API error: 400 This model's maximum context length is 8192 tokens. " +
        "However, your messages resulted in 30000 tokens.",
      )
    }
    if (this.calls === 1 && this.emptyFirst) return
    if (this.calls === 1) {
      if (this.preamble) yield { type: "text", data: this.preamble }
      if (this.failAfterText) throw new Error("stream interrupted")
      if (this.badArgs) {
        yield {
          type: "tool_call",
          data: { index: 0, id: "call_bad", function: { name: "write", arguments: '{"path": "x.html", "content": "abc' } },
        }
        return
      }
      yield { type: "reasoning", data: "need a todo" }
      yield {
        type: "tool_call",
        data: {
          index: 0,
          id: "call_1",
          function: {
            name: this.toolName,
            arguments: JSON.stringify({
              action: "write",
              todos: [{ content: "first", status: "pending" }],
            }),
          },
        },
      }
    } else if (this.calls === 2 && this.reasoningOnly) {
      // 模拟渠道兜底：模型只吐推理，渠道把推理回填成正文
      const think = "用户问今天读书了吗，我需要如实回答"
      yield { type: "reasoning", data: think }
      yield { type: "text", data: think }
    } else {
      yield { type: "text", data: "done" }
    }
  }

  async chat(_model: string, _messages: ChatMessage[]): Promise<{ content: string }> {
    return { content: "" }
  }
}

describe("runAgent", () => {
  test("runs tools and finishes on the next turn", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root, title: "loop" })
      const provider = new FakeProvider()

      const result = await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: listKernelTools(),
        },
        "add a todo",
      )

      expect(provider.calls).toBe(2)
      expect(result.messages).toHaveLength(3)

      const assistantWithTool = result.messages[1]
      expect(assistantWithTool.role).toBe("assistant")
      const toolPart = assistantWithTool.parts.find((part) => part.type === "tool") as any
      expect(toolPart.tool).toBe("todo")
      expect(toolPart.state.status).toBe("completed")

      const finalText = result.messages[2].parts.find((part) => part.type === "text") as any
      expect(finalText.text).toBe("done")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("shows pre-tool narration in the answer before the tool runs", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      const provider = new FakeProvider()
      provider.preamble = "let me add a todo"
      const events: string[] = []
      const payloads: any[] = []

      await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: listKernelTools(),
          onEvent: (event) => {
            events.push(event.type)
            payloads.push(event)
          },
        },
        "add a todo",
      )

      const firstTool = events.indexOf("tool_start")
      expect(firstTool).toBeGreaterThan(-1)
      // 步骤说明要在工具执行前就进答复区，让用户先看到这一步要做什么
      expect(events.slice(0, firstTool)).toContain("text")
      expect(events).not.toContain("text_discard")
      const narration = payloads
        .slice(0, firstTool)
        .filter((event) => event.type === "text")
        .map((event) => event.content)
        .join("")
      expect(narration).toContain("let me add a todo")
      // 不带工具调用的那一轮正文照常推送
      const answer = payloads
        .filter((event) => event.type === "text")
        .map((event) => event.content)
        .join("")
      expect(answer).toContain("done")
      // 工具结果回灌后的下一轮要报新状态，界面不能一直停在「规划中」
      const statuses = payloads.filter((event) => event.type === "status").map((event) => event.message)
      expect(statuses.some((message) => message.includes("第 2 轮"))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("continues to a next turn instead of ending silently when a turn was interrupted after producing text", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      const provider = new FakeProvider()
      provider.failAfterText = true
      provider.preamble = "我先整理一下待办"

      await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: listKernelTools(),
        },
        "write a todo",
      )

      // 第一轮被中断后必须再走第二轮把话说完，而不是把这句承诺当最终回答
      expect(provider.calls).toBe(2)
      const session2 = await store.get(session.id)
      const texts = session2!.messages
        .filter((m) => m.role === "assistant")
        .flatMap((m) => m.parts.filter((p) => p.type === "text").map((p) => (p as any).text))
      expect(texts.join("\n")).toContain("done")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("retries an empty turn instead of leaving a blank bubble", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      const provider = new FakeProvider()
      provider.emptyFirst = true

      const result = await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: listKernelTools(),
        },
        "hello",
      )

      // 第一轮什么都没吐：必须再要一次，且不能在历史里留下没有正文的助手消息
      expect(provider.calls).toBe(2)
      const assistants = result.messages.filter((m) => m.role === "assistant")
      expect(assistants).toHaveLength(1)
      const textPart = assistants[0].parts.find((part) => part.type === "text") as any
      expect(textPart.text).toBe("done")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("asks again when the model replies with thinking instead of a real answer", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      const provider = new FakeProvider()
      provider.reasoningOnly = true
      const events: string[] = []
      const payloads: any[] = []

      const result = await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: listKernelTools(),
          onEvent: (event) => {
            events.push(event.type)
            payloads.push(event)
          },
        },
        "did you read today",
      )

      // 思考被渠道当成正文吐出来时不能就此收尾，必须再要一次真正的正文回答
      expect(provider.calls).toBe(3)
      const last = result.messages[result.messages.length - 1]
      const finalText = last.parts.find((part) => part.type === "text") as any
      expect(finalText.text).toBe("done")
      // 思考内容不能被推到回答气泡里
      const answer = payloads.filter((event) => event.type === "text").map((event) => event.content).join("")
      expect(answer).not.toContain("我需要如实回答")
      expect(answer).toContain("done")
      // 也不能把思考当正文存进历史
      const stored = result.messages
        .filter((m) => m.role === "assistant")
        .flatMap((m) => m.parts.filter((p) => p.type === "text").map((p) => (p as any).text))
      expect(stored.join("\n")).not.toContain("我需要如实回答")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("does not execute tools when arguments were truncated", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      const provider = new FakeProvider()
      provider.badArgs = true
      const events: string[] = []

      const result = await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: listKernelTools(),
          onEvent: (event) => events.push(event.type),
        },
        "write a file",
      )

      const firstAssistant = result.messages[1]
      const toolPart = firstAssistant.parts.find((part) => part.type === "tool") as any
      expect(toolPart.tool).toBe("write")
      expect(toolPart.state.status).toBe("error")
      expect(toolPart.state.error).toContain("invalid")
      expect(events).toContain("tool_error")
      expect(existsSync(join(root, "x.html"))).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("turns a throwing tool into a failed result instead of aborting the run", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      const provider = new FakeProvider()
      const events: string[] = []

      const result = await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: [
            {
              name: "todo",
              description: "explode",
              parameters: { type: "object", properties: {} },
              execute: async () => {
                throw new Error("boom")
              },
            },
          ],
          onEvent: (event) => events.push(event.type),
        },
        "add a todo",
      )

      const toolPart = result.messages[1].parts.find((part) => part.type === "tool") as any
      expect(toolPart.state.status).toBe("error")
      expect(toolPart.state.error).toContain("boom")
      expect(provider.calls).toBe(2)
      const finalText = result.messages[2].parts.find((part) => part.type === "text") as any
      expect(finalText.text).toBe("done")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("treats a tool's own '<name> failed:' output as a failure", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      const provider = new FakeProvider()
      provider.toolName = "read"
      const events: string[] = []

      const result = await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: [
            {
              name: "read",
              description: "reports failure in its own prefix",
              parameters: { type: "object", properties: {} },
              execute: async () => "## /outside/x.txt\nread failed: path outside project",
            },
          ],
          onEvent: (event) => events.push(event.type),
        },
        "add a todo",
      )

      const toolPart = result.messages[1].parts.find((part) => part.type === "tool") as any
      expect(toolPart.state.status).toBe("error")
      expect(toolPart.state.error).toContain("read failed")
      expect(events).toContain("tool_error")
      // 失败结果仍要回灌给模型，让它下一轮收尾
      expect(provider.calls).toBe(2)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("backfills a tool result for an unsettled tool call in history", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      await store.createMessage(session.id, {
        role: "assistant",
        parts: [
          {
            id: "prt_stuck",
            type: "tool",
            callID: "call_stuck",
            tool: "read",
            state: { status: "running", input: { path: "a.txt" } },
            time: { created: Date.now() },
          },
        ],
      })
      const provider = new FakeProvider()

      await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: listKernelTools(),
        },
        "go",
      )

      // 历史里每个 tool_call 都要有配对的 tool 消息，否则渠道会直接 400
      const index = provider.seen.findIndex((message) => message.toolCalls?.length)
      expect(index).toBeGreaterThan(-1)
      expect(provider.seen[index + 1].role).toBe("tool")
      expect(provider.seen[index + 1].toolCallId).toBe("call_stuck")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("appends AGENTS.md to the system prompt", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      writeFileSync(join(root, "AGENTS.md"), "Always run tests.")
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      const provider = new FakeProvider()

      await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: listKernelTools(),
        },
        "go",
      )

      expect(String(provider.seen[0].content)).toContain("Always run tests.")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("compacts long conversations", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      for (let i = 0; i < 40; i++) {
        await store.createMessage(session.id, {
          role: i % 2 ? "assistant" : "user",
          parts: [{ id: `prt_${i}`, type: "text", text: `message ${i} `.repeat(20), time: { created: Date.now() } }],
        })
      }
      const provider = new FakeProvider()

      await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: listKernelTools(),
          maxContextChars: 2000,
        },
        "go",
      )

      const system = provider.seen.filter((message) => message.role === "system")
      expect(system.some((message) => String(message.content).includes("compacted"))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("no compaction when the context limit is disabled", () => {
    const messages: ChatMessage[] = Array.from({ length: 80 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      content: `message ${i} `.repeat(40),
    }))
    expect(compactMessages(messages, 0)).toBe(messages)
  })

  test("recovers from a context-overflow rejection instead of stopping", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      for (let i = 0; i < 40; i++) {
        await store.createMessage(session.id, {
          role: i % 2 ? "assistant" : "user",
          parts: [{ id: `prt_${i}`, type: "text", text: `message ${i} `.repeat(30), time: { created: Date.now() } }],
        })
      }
      const provider = new FakeProvider()
      provider.overflowFirst = true
      const events: any[] = []

      const result = await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: listKernelTools(),
          onEvent: (event) => events.push(event),
        },
        "go",
      )

      // 第一次被拒 → 压缩后重试，第二轮正常完成
      expect(provider.calls).toBeGreaterThanOrEqual(2)
      expect(provider.sizes[1]).toBeLessThan(provider.sizes[0])
      expect(provider.seen.some((message) => String(message.content).includes("compacted"))).toBe(true)
      expect(events.some((event) => event.type === "status" && /上下文过长/.test(event.message))).toBe(true)
      const last = result.messages[result.messages.length - 1]
      expect(last.parts.some((part) => part.type === "text" && part.text === "done")).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("stops immediately when the signal is aborted", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      const provider = new FakeProvider()
      const controller = new AbortController()
      controller.abort()

      const result = await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: listKernelTools(),
          signal: controller.signal,
        },
        "go",
      )

      expect(provider.calls).toBe(0)
      expect(result.messages).toHaveLength(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("被中断时不再往界面发 error（由上层发 run_interrupted）", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      const controller = new AbortController()
      const provider: LLMProvider = {
        name: "abort",
        models: [],
        isConfigured: () => true,
        async *streamChat(): AsyncGenerator<{ type: "text" | "tool_call" | "reasoning"; data: any }> {
          controller.abort()
          throw new Error("aborted")
        },
        async chat() {
          return { content: "" }
        },
      }
      const events: any[] = []

      await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "abort-model",
          tools: listKernelTools(),
          signal: controller.signal,
          onEvent: (event) => events.push(event),
        },
        "go",
      )

      // 中断不是「执行失败」：界面只要收到 run_interrupted 就够了，
      // 再发一条 error 会把气泡写成 "⚠️ Error: aborted"。
      expect(events.some((event) => event.type === "error")).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("does not call tools excluded by the agent definition", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-loop-"))
    try {
      const store = new SessionStore(join(root, "sessions"))
      const session = await store.create({ directory: root })
      const provider = new FakeProvider()

      await runAgent(
        {
          store,
          provider,
          sessionID: session.id,
          projectRoot: root,
          model: "fake-model",
          tools: listKernelTools(),
          agent: {
            name: "reader",
            description: "",
            mode: "primary",
            tools: ["grep"],
            prompt: "read only",
          },
        },
        "go",
      )

      const sessionAfter = await store.get(session.id)
      const firstAssistant = sessionAfter!.messages[1]
      const toolPart = firstAssistant.parts.find((part) => part.type === "tool") as any
      expect(toolPart.state.status).toBe("error")
      expect(toolPart.state.error).toContain("not allowed")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
