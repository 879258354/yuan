/* 测试用的假 ACP agent：读一行 JSON-RPC，回一行。
   用法：prompt 文本里含「需要权限」时，它会先发 session/request_permission，等客户端回了再继续。 */
const mockSession = "ses_mock_1"
// opencode 发的是 options，ACP 规范写的是 permissions —— 用环境变量切换，两种都要认
const permKey = process.env.MOCK_PERM_KEY || "permissions"
// opencode 的 toolCallId 在 toolCall 里；规范在顶层
const permIdInToolCall = process.env.MOCK_PERM_ID_IN_TOOLCALL === "1"
const pendingPermission = new Map<string | number, string>() // id -> promptId
let permissionSeq = 0

function send(message: unknown) {
  process.stdout.write(JSON.stringify(message) + "\n")
}

let buf = ""
process.stdin.on("data", (chunk: Buffer) => {
  buf += chunk.toString()
  let index = buf.indexOf("\n")
  while (index >= 0) {
    const line = buf.slice(0, index).trim()
    buf = buf.slice(index + 1)
    if (line) handle(JSON.parse(line))
    index = buf.indexOf("\n")
  }
})

function handle(msg: any) {
  const reply = (result: any) => send({ jsonrpc: "2.0", id: msg.id, result })

  if (msg.method === "initialize") {
    reply({ protocolVersion: 1, agentInfo: { name: "mock-agent", version: "0.0.1" }, authMethods: [] })
    return
  }
  if (msg.method === "initialized") return
  if (msg.method === "session/new") {
    reply({ sessionId: mockSession })
    return
  }
  if (msg.method === "session/cancel") {
    reply({})
    return
  }
  if (msg.method === "session/prompt") {
    const text = String(msg.params?.prompt?.[0]?.text || "")
    if (text.includes("需要权限")) {
      pendingPermission.set(++permissionSeq, msg.id)
      send({
        jsonrpc: "2.0",
        id: permissionSeq,
        method: "session/request_permission",
        params: {
          sessionId: mockSession,
          // opencode 把 toolCallId 放在 toolCall 里（顶层没有），规范放顶层 —— 两种都测
          ...(permIdInToolCall ? {} : { toolCallId: "tc-1" }),
          toolCall: { toolCallId: "tc-1", title: "read", rawInput: { filepath: "a.md" } },
          [permKey]: [
            { optionId: "allow-once", name: "这一次", kind: "allow_once" },
            { optionId: "reject", name: "拒绝", kind: "reject_once" },
          ],
        },
      })
      return
    }
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: { sessionId: mockSession, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "收到：" + text } } },
    })
    reply({ stopReason: "end_turn" })
    return
  }
  // 客户端回的权限审批结果
  if (msg.id !== undefined && pendingPermission.has(msg.id)) {
    const promptId = pendingPermission.get(msg.id)
    pendingPermission.delete(msg.id)
    const accepted = (msg.result as any)?.outcome?.outcome === "selected"
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: mockSession,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "tc-1",
          title: "改文件",
          kind: "edit",
          status: accepted ? "completed" : "failed",
        },
      },
    })
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: mockSession,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: accepted ? "按你说的做了" : "你拒绝了，我没动" },
        },
      },
    })
    send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn" } })
    return
  }
  if (msg.id !== undefined) reply({})
}
