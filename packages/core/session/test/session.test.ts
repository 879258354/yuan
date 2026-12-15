import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { SessionStore, newPartID } from "../src"

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), "yuan-session-"))
}

describe("SessionStore", () => {
  test("persists and replays a session", async () => {
    const root = tempRoot()
    try {
      const store = new SessionStore(root)
      const session = await store.create({ directory: root, title: "demo" })
      expect(session.id.startsWith("ses_")).toBe(true)

      const message = await store.createMessage(session.id, { role: "user" })
      expect(message).toBeDefined()

      await store.createPart(session.id, message!.id, {
        id: newPartID(),
        type: "text",
        text: "hello",
        time: { created: Date.now() },
      })

      const reloaded = await new SessionStore(root).get(session.id)
      expect(reloaded?.title).toBe("demo")
      expect(reloaded?.messages).toHaveLength(1)
      expect(reloaded?.messages[0].parts[0]).toMatchObject({ type: "text", text: "hello" })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("updates, lists and removes", async () => {
    const root = tempRoot()
    try {
      const store = new SessionStore(root)
      const a = await store.create({ directory: root, title: "a" })
      const b = await store.create({ directory: root, title: "b" })

      const updated = await store.update(a.id, { title: "a2" })
      expect(updated?.title).toBe("a2")

      const list = await store.list()
      expect(list.map((s) => s.title).sort()).toEqual(["a2", "b"])

      expect(await store.remove(b.id)).toBe(true)
      expect(await store.get(b.id)).toBeUndefined()
      expect(await store.list()).toHaveLength(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("updates a part without changing its identity", async () => {
    const root = tempRoot()
    try {
      const store = new SessionStore(root)
      const session = await store.create({ directory: root })
      const message = await store.createMessage(session.id, { role: "assistant" })
      const part = await store.createPart(session.id, message!.id, {
        id: newPartID(),
        type: "tool",
        callID: "call_1",
        tool: "bash",
        state: { status: "pending" },
        time: { created: Date.now() },
      })

      const patched = await store.updatePart(session.id, message!.id, part!.id, {
        state: { status: "completed", output: "ok" },
        id: "hijack",
        type: "text",
      })

      expect(patched?.id).toBe(part!.id)
      expect(patched?.type).toBe("tool")
      expect((patched as any).state).toEqual({ status: "completed", output: "ok" })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("truncate keeps the first N messages and clamps", async () => {
    const root = tempRoot()
    try {
      const store = new SessionStore(root)
      const session = await store.create({ directory: root })
      for (let i = 0; i < 6; i++) {
        await store.createMessage(session.id, { role: i % 2 ? "assistant" : "user" })
      }
      // 截断到 3
      const t1 = await store.truncate(session.id, 3)
      expect(t1?.messages).toHaveLength(3)
      expect(t1?.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"])
      // 重新打开仍持久化
      const reloaded = await new SessionStore(root).get(session.id)
      expect(reloaded?.messages).toHaveLength(3)
      // keep 超长 = 不变
      const t2 = await store.truncate(session.id, 999)
      expect(t2?.messages).toHaveLength(3)
      // keep 负数 = 清空
      const t3 = await store.truncate(session.id, -5)
      expect(t3?.messages).toHaveLength(0)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
