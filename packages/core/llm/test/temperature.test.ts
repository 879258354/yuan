import { describe, expect, test } from "bun:test"

import { OpenAIProvider } from "../src/providers/openai"

// 回归测试：temperature 曾经被算出来后从未传给 provider，
// 导致 AGENT_TYPE_CONFIG 里每种代理类型的 temperature 配置全部静默失效。
// 这里起一个本地服务抓真实请求体，确认 temperature 真的到达了 API。

describe("temperature 透传", () => {
  test("chat() 把 temperature 写进请求体", async () => {
    let capturedBody: any = null

    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        capturedBody = await req.json()
        return Response.json({
          choices: [{ message: { role: "assistant", content: "ok" } }],
        })
      },
    })

    try {
      const provider = new OpenAIProvider("test-key", `http://localhost:${server.port}`)
      await provider.chat("test-model", [{ role: "user", content: "hi" }], [], 0.15)

      expect(capturedBody).not.toBeNull()
      expect(capturedBody.temperature).toBe(0.15)
    } finally {
      server.stop(true)
    }
  })

  test("不传 temperature 时请求体不含该字段", async () => {
    let capturedBody: any = null

    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        capturedBody = await req.json()
        return Response.json({
          choices: [{ message: { role: "assistant", content: "ok" } }],
        })
      },
    })

    try {
      const provider = new OpenAIProvider("test-key", `http://localhost:${server.port}`)
      await provider.chat("test-model", [{ role: "user", content: "hi" }])

      expect(capturedBody).not.toBeNull()
      expect(capturedBody.temperature).toBeUndefined()
    } finally {
      server.stop(true)
    }
  })
})
