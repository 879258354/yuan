import { promises as fs } from "fs"
import { eventBus } from "../../events/src/event-bus"
import { SessionStore, newPartID } from "../../session/src"
import type { Part, PartType } from "../../session/src/types"
import type { SnapshotStore } from "../../snapshot/src"

export interface KernelRouterOptions {
  store: SessionStore
  runPrompt?: (
    sessionID: string,
    prompt: string,
    agent?: string,
    model?: string,
    signal?: AbortSignal,
  ) => Promise<unknown | undefined>
  resolvePermission?: (id: string, approved: boolean) => boolean
  resolveQuestion?: (id: string, answer: string) => boolean
  snapshotsFor?: (sessionID: string) => SnapshotStore | undefined | Promise<SnapshotStore | undefined>
  resolveDirectory?: (body: Record<string, any>) => string
  runState?: (sessionID: string) => unknown
  stopRun?: (sessionID: string) => boolean
  streamPrompt?: (
    sessionID: string,
    prompt: string,
    agent?: string,
    model?: string,
    signal?: AbortSignal,
    onEvent?: (event: any) => void,
    attachments?: any[],
    opts?: { resume?: boolean; lastSeq?: number },
  ) => Promise<unknown | undefined>
}

function fullTextOf(result: unknown): string {
  const messages = (result as any)?.messages
  if (!Array.isArray(messages)) return ""
  const last = [...messages].reverse().find((message) => message?.role === "assistant")
  if (!last || !Array.isArray(last.parts)) return ""
  return last.parts
    .filter((part: any) => part?.type === "text")
    .map((part: any) => String(part.text || ""))
    .join("")
}

const PART_TYPES = new Set<PartType>(["text", "reasoning", "tool", "file", "patch", "snapshot"])

function json(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

function sse(req: Request): Response {
  const encoder = new TextEncoder()
  let close = () => {}

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: { name: string; data: any; timestamp: number }) => {
        try {
          const payload = `event: ${event.name}\ndata: ${JSON.stringify(event)}\n\n`
          controller.enqueue(encoder.encode(payload))
        } catch {}
      }
      for (const event of eventBus.getHistory()) send(event)
      const off = eventBus.onAny(send)
      close = () => {
        off()
        try { controller.close() } catch {}
      }
      req.signal.addEventListener("abort", close, { once: true })
    },
    cancel() {
      close()
    },
  })

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
    },
  })
}

export function createKernelRouter(options: KernelRouterOptions) {
  const { store } = options

  return async function kernelRouter(req: Request): Promise<Response | null> {
    const url = new URL(req.url)
    if (!url.pathname.startsWith("/kernel/")) return null

    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent)
    const method = req.method.toUpperCase()

    if (parts[1] === "health" && method === "GET") {
      return json({ enabled: true, version: 1 })
    }

    if (parts[1] === "events" && method === "GET") {
      return sse(req)
    }

    if (parts[1] === "permissions" && parts.length === 3) {
      if (method !== "POST") return json({ error: "method not allowed" }, 405)
      if (!options.resolvePermission) return json({ error: "permissions are not configured" }, 501)
      const body: any = await req.json().catch(() => null)
      if (!body || typeof body.approved !== "boolean") {
        return json({ error: "approved is required" }, 400)
      }
      return json({ ok: options.resolvePermission(parts[2], body.approved) })
    }

    if (parts[1] === "questions" && parts.length === 3) {
      if (method !== "POST") return json({ error: "method not allowed" }, 405)
      if (!options.resolveQuestion) return json({ error: "questions are not configured" }, 501)
      const body: any = await req.json().catch(() => null)
      if (!body || typeof body.answer !== "string") {
        return json({ error: "answer is required" }, 400)
      }
      return json({ ok: options.resolveQuestion(parts[2], body.answer) })
    }

    if (parts[1] !== "sessions") return json({ error: "not found" }, 404)

    if (parts.length === 2) {
      if (method === "GET") return json(await store.list())
      if (method === "POST") {
        const body: any = await req.json().catch(() => null)
        const directory = typeof body?.directory === "string"
          ? body.directory
          : options.resolveDirectory?.(body || {})
        if (!directory || typeof directory !== "string") {
          return json({ error: "directory is required" }, 400)
        }
        try {
          if (!(await fs.stat(directory)).isDirectory()) {
            return json({ error: "directory is not a directory" }, 400)
          }
        } catch {
          return json({ error: "directory does not exist" }, 400)
        }
        const session = await store.create({
          directory,
          title: typeof body.title === "string" ? body.title : undefined,
          projectID: typeof body.projectID === "string" ? body.projectID : undefined,
          parentID: typeof body.parentID === "string" ? body.parentID : undefined,
        })
        return json(session, 201)
      }
      return json({ error: "method not allowed" }, 405)
    }

    const sessionID = parts[2]

    if (parts.length === 3) {
      if (method === "GET") {
        const session = await store.get(sessionID)
        return session ? json(session) : json({ error: "session not found" }, 404)
      }
      if (method === "PATCH") {
        const body: any = await req.json().catch(() => null)
        if (!body || typeof body !== "object") return json({ error: "invalid body" }, 400)
        const session = await store.update(sessionID, body)
        return session ? json(session) : json({ error: "session not found" }, 404)
      }
      if (method === "DELETE") {
        return (await store.remove(sessionID))
          ? json({ ok: true })
          : json({ error: "session not found" }, 404)
      }
      return json({ error: "method not allowed" }, 405)
    }

    if (parts.length === 4 && parts[3] === "run") {
      if (method !== "GET") return json({ error: "method not allowed" }, 405)
      if (!options.runState) return json({ status: "idle" })
      const state = (await options.runState(sessionID)) ?? { status: "idle" }
      return json(state)
    }

    if (parts.length === 4 && parts[3] === "stop") {
      if (method !== "POST") return json({ error: "method not allowed" }, 405)
      if (!options.stopRun) return json({ error: "stop is not configured" }, 501)
      return json({ ok: options.stopRun(sessionID) })
    }

    if (parts.length === 5 && parts[3] === "prompt" && parts[4] === "stream") {
      if (method !== "POST") return json({ error: "method not allowed" }, 405)
      if (!options.streamPrompt) return json({ error: "prompt is not configured" }, 501)
      const body: any = await req.json().catch(() => null)
      if (!body || typeof body.prompt !== "string" || !body.prompt.trim()) {
        return json({ error: "prompt is required" }, 400)
      }

      const encoder = new TextEncoder()
      let closed = false
      let offPermission = () => {}
      let offQuestion = () => {}
      let heartbeat: any
      const stream = new ReadableStream({
        async start(controller) {
          const send = (event: any) => {
            if (closed) return
            try {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
            } catch {}
          }
          send({ type: "connected" })
          heartbeat = setInterval(() => send({ type: "heartbeat" }), 15000)
          heartbeat?.unref?.()
          offPermission = eventBus.on("permission:requested", (event) => {
            const data: any = event.data || {}
            if (data.sessionID && data.sessionID !== sessionID) return
            send({ type: "permission", ...data })
          })
          offQuestion = eventBus.on("question:requested", (event) => {
            const data: any = event.data || {}
            if (data.sessionID && data.sessionID !== sessionID) return
            send({ type: "question", ...data })
          })
          try {
            const result = await options.streamPrompt!(
              sessionID,
              body.prompt,
              typeof body.agent === "string" ? body.agent : undefined,
              typeof body.model === "string" ? body.model : undefined,
              // 服务端 run 与 SSE 连接解耦：客户端断开不再中止 run（否则断网/刷新就把任务掐了）。
              // 显式停止走 POST /kernel/sessions/:id/stop。这里传 undefined，连接断不断不影响任务。
              undefined,
              send,
              Array.isArray(body.attachments) ? body.attachments : undefined,
              { resume: body.resume === true, lastSeq: Number(body.lastSeq) || 0 },
            )
            send({ type: "done", fullText: fullTextOf(result), resumed: body.resume === true })
          } catch (error) {
            // 被中断的回合已经发过 run_interrupted 了，别再发一条 error 把界面打成「执行失败」
            if (!(error as any)?.__yuanAborted) send({ type: "error", message: String(error) })
          } finally {
            closed = true
            clearInterval(heartbeat)
            offPermission()
            offQuestion()
            try { controller.close() } catch {}
          }
        },
        cancel() {
          closed = true
          clearInterval(heartbeat)
          offPermission()
          offQuestion()
        },
      })

      return new Response(stream, {
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        },
      })
    }

    if (parts.length === 4 && parts[3] === "prompt") {
      if (method !== "POST") return json({ error: "method not allowed" }, 405)
      if (!options.runPrompt) return json({ error: "prompt is not configured" }, 501)
      const body: any = await req.json().catch(() => null)
      if (!body || typeof body.prompt !== "string" || !body.prompt.trim()) {
        return json({ error: "prompt is required" }, 400)
      }
      const result = await options.runPrompt(
        sessionID,
        body.prompt,
        typeof body.agent === "string" ? body.agent : undefined,
        typeof body.model === "string" ? body.model : undefined,
        // 解耦：客户端断开不中止任务（同 stream）
        undefined,
      )
      return result ? json(result) : json({ error: "session not found" }, 404)
    }

    if (parts[3] === "snapshots" && parts.length === 4) {
      if (method !== "GET") return json({ error: "method not allowed" }, 405)
      const snapshots = await options.snapshotsFor?.(sessionID)
      return json(snapshots ? await snapshots.list() : [])
    }

    if (parts[3] === "snapshots" && parts.length === 6 && parts[5] === "restore") {
      if (method !== "POST") return json({ error: "method not allowed" }, 405)
      const snapshots = await options.snapshotsFor?.(sessionID)
      if (!snapshots) return json({ error: "snapshots are not configured" }, 501)
      try {
        return json({ restored: await snapshots.restore(parts[4]) })
      } catch (error) {
        return json({ error: String(error) }, 404)
      }
    }

    if (parts[3] !== "messages") return json({ error: "not found" }, 404)

    if (parts.length === 4) {
      if (method !== "POST") return json({ error: "method not allowed" }, 405)
      const body: any = await req.json().catch(() => null)
      if (!body || !["user", "assistant", "system"].includes(body.role)) {
        return json({ error: "valid role is required" }, 400)
      }
      const message = await store.createMessage(sessionID, {
        role: body.role,
        providerID: typeof body.providerID === "string" ? body.providerID : undefined,
        modelID: typeof body.modelID === "string" ? body.modelID : undefined,
        parts: Array.isArray(body.parts) ? body.parts : undefined,
      })
      return message ? json(message, 201) : json({ error: "session not found" }, 404)
    }

    const messageID = parts[4]

    if (parts[5] !== "parts") return json({ error: "not found" }, 404)

    if (parts.length === 6) {
      if (method !== "POST") return json({ error: "method not allowed" }, 405)
      const body: any = await req.json().catch(() => null)
      if (!body || !PART_TYPES.has(body.type)) {
        return json({ error: "valid part type is required" }, 400)
      }
      const now = Date.now()
      const part = { ...body, id: newPartID(), time: { created: now } } as Part
      const created = await store.createPart(sessionID, messageID, part)
      return created ? json(created, 201) : json({ error: "message not found" }, 404)
    }

    if (parts.length === 7) {
      if (method !== "PATCH") return json({ error: "method not allowed" }, 405)
      const body: any = await req.json().catch(() => null)
      if (!body || typeof body !== "object") return json({ error: "invalid body" }, 400)
      const part = await store.updatePart(sessionID, messageID, parts[6], body)
      return part ? json(part) : json({ error: "part not found" }, 404)
    }

    return json({ error: "not found" }, 404)
  }
}
