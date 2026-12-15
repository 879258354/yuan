import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { SessionStore } from "../../session/src"
import { createKernelRouter } from "../src"

function setup() {
  const root = mkdtempSync(join(tmpdir(), "yuan-kernel-"))
  const store = new SessionStore(join(root, "sessions"))
  return { root, store, router: createKernelRouter({ store }) }
}

function request(path: string, init?: RequestInit): Request {
  return new Request(`http://127.0.0.1:3001${path}`, init)
}

describe("kernel router", () => {
  test("creates a session and appends a message", async () => {
    const { root, router } = setup()
    try {
      const created = await router(
        request("/kernel/sessions", {
          method: "POST",
          body: JSON.stringify({ directory: root, title: "demo" }),
        }),
      )
      expect(created?.status).toBe(201)
      const session: any = await created!.json()

      const messageResponse = await router(
        request(`/kernel/sessions/${session.id}/messages`, {
          method: "POST",
          body: JSON.stringify({ role: "user" }),
        }),
      )
      expect(messageResponse?.status).toBe(201)

      const got = await router(request(`/kernel/sessions/${session.id}`))
      expect(got?.status).toBe(200)
      const body: any = await got!.json()
      expect(body.messages).toHaveLength(1)
      expect(body.messages[0].role).toBe("user")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("runs a prompt through the configured runner", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-kernel-"))
    const store = new SessionStore(join(root, "sessions"))
    let received = ""
    const router = createKernelRouter({
      store,
      runPrompt: async (_id, prompt, agent) => {
        received = `${agent}:${prompt}`
        return { ok: true }
      },
    })
    try {
      const created = await router(
        request("/kernel/sessions", {
          method: "POST",
          body: JSON.stringify({ directory: root }),
        }),
      )
      const session: any = await created!.json()

      const response = await router(
        request(`/kernel/sessions/${session.id}/prompt`, {
          method: "POST",
          body: JSON.stringify({ prompt: "hello", agent: "build" }),
        }),
      )
      expect(response?.status).toBe(200)
      expect(received).toBe("build:hello")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("resolves permission requests", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-kernel-"))
    const store = new SessionStore(join(root, "sessions"))
    const seen: Array<[string, boolean]> = []
    const router = createKernelRouter({
      store,
      resolvePermission: (id, approved) => {
        seen.push([id, approved])
        return true
      },
    })
    try {
      const response = await router(
        request("/kernel/permissions/perm_1", {
          method: "POST",
          body: JSON.stringify({ approved: true }),
        }),
      )
      expect(response?.status).toBe(200)
      expect(seen).toEqual([["perm_1", true]])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("resolves question requests", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-kernel-"))
    const store = new SessionStore(join(root, "sessions"))
    const seen: Array<[string, string]> = []
    const router = createKernelRouter({
      store,
      resolveQuestion: (id, answer) => {
        seen.push([id, answer])
        return true
      },
    })
    try {
      const response = await router(
        request("/kernel/questions/q_1", {
          method: "POST",
          body: JSON.stringify({ answer: "yes" }),
        }),
      )
      expect(response?.status).toBe(200)
      expect(seen).toEqual([["q_1", "yes"]])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("returns null for non-kernel paths", async () => {
    const { root, router } = setup()
    try {
      expect(await router(request("/api/projects"))).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("rejects invalid input", async () => {
    const { root, router } = setup()
    try {
      const noDirectory = await router(
        request("/kernel/sessions", { method: "POST", body: JSON.stringify({}) }),
      )
      expect(noDirectory?.status).toBe(400)

      const missingDir = await router(
        request("/kernel/sessions", {
          method: "POST",
          body: JSON.stringify({ directory: join(root, "missing") }),
        }),
      )
      expect(missingDir?.status).toBe(400)

      const missing = await router(request("/kernel/sessions/ses_missing"))
      expect(missing?.status).toBe(404)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
