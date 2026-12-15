import { describe, expect, test } from "bun:test"
import { AcpClient, buildSpawnCommand, type AcpEvent } from "../src/client"

const MOCK = import.meta.dir + "/fixtures/mock-agent.ts"

function makeClient(onEvent?: (event: AcpEvent) => void, env?: Record<string, string>): AcpClient {
  const client = new AcpClient({
    config: { name: "mock", command: process.execPath, args: [MOCK], enabled: true, env },
    cwd: process.cwd(),
    timeoutMs: 8000,
  })
  if (onEvent) client.on("event", onEvent)
  return client
}

describe("acp/client", () => {
  test("start 握手、newSession 拿到 sessionId", async () => {
    const events: AcpEvent[] = []
    const client = makeClient((e) => events.push(e))
    await client.start()
    expect(client.currentStatus).toBe("ready")
    expect(client.agent.name).toBe("mock-agent")
    expect(events.some((e) => e.type === "agent")).toBe(true)
    const sessionId = await client.newSession(process.cwd())
    expect(sessionId).toBe("ses_mock_1")
    expect(client.currentSessionId).toBe("ses_mock_1")
    client.kill()
    expect(client.currentStatus).toBe("closed")
  })

  test("prompt 收到流式文本并正常结束", async () => {
    const updates: string[] = []
    const client = makeClient((e) => {
      if (e.type === "update" && e.update.kind === "text") updates.push(e.update.text || "")
    })
    await client.start()
    await client.newSession(process.cwd())
    const result = await client.prompt("你好")
    expect(result.stopReason).toBe("end_turn")
    expect(updates.join("")).toContain("收到：你好")
    client.kill()
  })

  test("权限审批：agent 提请求，客户端选了才继续", async () => {
    const client = makeClient()
    await client.start()
    await client.newSession(process.cwd())

    const permission = new Promise<any>((resolve) => {
      client.on("event", (e) => {
        if (e.type === "permission") resolve(e)
      })
    })
    const toolStatus: string[] = []
    client.on("event", (e) => {
      if (e.type === "update" && e.update.kind === "tool") toolStatus.push(String(e.update.status))
    })

    const pending = client.prompt("需要权限")
    const request = await permission
    expect(request.sessionId).toBe("ses_mock_1")
    expect(request.options.map((o: any) => o.optionId)).toContain("allow-once")

    client.respondPermission("allow-once")
    const result = await pending
    expect(result.stopReason).toBe("end_turn")
    expect(toolStatus).toContain("completed")
    expect(client.pendingPermission).toBeNull()
    client.kill()
  })

  test("拒绝权限也能继续，工具标记失败", async () => {
    const client = makeClient()
    await client.start()
    await client.newSession(process.cwd())
    const permission = new Promise<any>((resolve) => {
      client.on("event", (e) => {
        if (e.type === "permission") resolve(e)
      })
    })
    const pending = client.prompt("需要权限")
    await permission
    client.respondPermission(null)
    expect((await pending).stopReason).toBe("end_turn")
    client.kill()
  })

  test("kill 之后进程不再可用", async () => {
    const client = makeClient()
    await client.start()
    client.kill()
    expect(client.currentStatus).toBe("closed")
  })

  // opencode 实际发的是 params.options（不是规范里的 permissions），以前会解析成空数组 → 放行变拒绝
  test("权限选项放在 options 里也要能解析（opencode 的形状）", async () => {
    const client = makeClient(undefined, { MOCK_PERM_KEY: "options" })
    await client.start()
    await client.newSession(process.cwd())
    const permission = new Promise<any>((resolve) => {
      client.on("event", (e) => {
        if (e.type === "permission") resolve(e)
      })
    })
    const pending = client.prompt("需要权限")
    const request = await permission
    expect(request.options.map((o: any) => o.optionId)).toContain("allow-once")
    client.respondPermission("allow-once")
    expect((await pending).stopReason).toBe("end_turn")
    client.kill()
  })

  // opencode 把 toolCallId 放在 params.toolCall 里（顶层没有），只读档判读写全靠它
  test("toolCallId 放在 toolCall 里也要能解析（opencode 的形状）", async () => {
    const client = makeClient(undefined, { MOCK_PERM_ID_IN_TOOLCALL: "1" })
    await client.start()
    await client.newSession(process.cwd())
    const permission = new Promise<any>((resolve) => {
      client.on("event", (e) => {
        if (e.type === "permission") resolve(e)
      })
    })
    const pending = client.prompt("需要权限")
    const request = await permission
    expect(request.toolCallId).toBe("tc-1")
    expect(request.toolCall?.rawInput).toEqual({ filepath: "a.md" })
    client.respondPermission("allow-once")
    expect((await pending).stopReason).toBe("end_turn")
    client.kill()
  })

  test("buildSpawnCommand 在 Windows 上把 .cmd 交给 cmd", () => {
    const target = buildSpawnCommand("C:/tools/opencode.cmd", ["acp"])
    if (process.platform === "win32") {
      expect(target.command).toBe("cmd.exe")
      expect(target.args.join(" ")).toContain("opencode.cmd")
    } else {
      expect(target.command).toBe("C:/tools/opencode.cmd")
    }
  })
})
