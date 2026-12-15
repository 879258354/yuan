import { promises as fs } from "fs"
import * as path from "path"
import { eventBus } from "../../events/src/event-bus"
import type {
  CreateMessageInput,
  CreateSessionInput,
  Message,
  Part,
  Session,
} from "./types"

function newID(prefix: string): string {
  const rand = globalThis.crypto?.randomUUID?.().replace(/-/g, "").slice(0, 12)
    || Math.random().toString(36).slice(2, 14)
  return `${prefix}_${Date.now().toString(36)}${rand}`
}

export class SessionStore {
  private readonly root: string
  // 同一 session 的「读-改-写」必须串行：并发会互相覆盖，rename 也会抢同一个临时文件。
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(root: string) {
    this.root = path.resolve(root)
  }

  private file(id: string): string {
    return path.join(this.root, `${id}.json`)
  }

  private async ready(): Promise<void> {
    await fs.mkdir(this.root, { recursive: true })
  }

  private serialize<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) ?? Promise.resolve()
    const run = prev.then(task, task)
    // 队列自身吞掉错误，避免一次失败让后续写入全部 reject
    this.queues.set(key, run.catch(() => undefined))
    return run
  }

  private async write(session: Session): Promise<void> {
    await this.ready()
    const file = this.file(session.id)
    // 唯一临时名：之前固定为 ${pid}.tmp，同进程并发写会互相 rename 掉对方的 tmp，报 ENOENT。
    const tmp = `${file}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`
    try {
      await fs.writeFile(tmp, JSON.stringify(session, null, 2), "utf8")
      await fs.rename(tmp, file)
    } catch (error) {
      try { await fs.unlink(tmp) } catch {}
      throw error
    }
  }

  private emit(name: Parameters<typeof eventBus.emit>[0], data: any): void {
    void eventBus.emit(name, data, "kernel").catch(() => {})
  }

  async create(input: CreateSessionInput): Promise<Session> {
    const now = Date.now()
    const session: Session = {
      id: newID("ses"),
      projectID: input.projectID,
      directory: path.resolve(input.directory),
      title: input.title || "New session",
      parentID: input.parentID,
      time: { created: now, updated: now },
      messages: [],
    }
    await this.write(session)
    this.emit("session:created", { session })
    return session
  }

  async get(id: string): Promise<Session | undefined> {
    try {
      const raw = await fs.readFile(this.file(id), "utf8")
      return JSON.parse(raw) as Session
    } catch {
      return undefined
    }
  }

  async list(): Promise<Session[]> {
    await this.ready()
    const entries = await fs.readdir(this.root)
    const sessions: Session[] = []
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue
      const session = await this.get(entry.slice(0, -5))
      if (session) sessions.push(session)
    }
    return sessions.sort((a, b) => b.time.updated - a.time.updated)
  }

  async update(
    id: string,
    patch: Partial<Pick<Session, "title" | "directory" | "projectID">>,
  ): Promise<Session | undefined> {
    return this.serialize(id, async () => {
      const session = await this.get(id)
      if (!session) return undefined
      Object.assign(session, patch)
      session.time.updated = Date.now()
      await this.write(session)
      this.emit("session:updated", { session })
      return session
    })
  }

  async remove(id: string): Promise<boolean> {
    return this.serialize(id, async () => {
      try {
        await fs.unlink(this.file(id))
        this.emit("session:deleted", { id })
        return true
      } catch {
        return false
      }
    })
  }

  async createMessage(id: string, input: CreateMessageInput): Promise<Message | undefined> {
    return this.serialize(id, async () => {
      const session = await this.get(id)
      if (!session) return undefined
      const now = Date.now()
      const message: Message = {
        id: newID("msg"),
        sessionID: id,
        role: input.role,
        providerID: input.providerID,
        modelID: input.modelID,
        time: { created: now },
        parts: input.parts || [],
      }
      session.messages.push(message)
      session.time.updated = now
      await this.write(session)
      this.emit("message:created", { sessionID: id, message })
      return message
    })
  }

  async createPart(id: string, messageID: string, part: Part): Promise<Part | undefined> {
    return this.serialize(id, async () => {
      const session = await this.get(id)
      const message = session?.messages.find((m) => m.id === messageID)
      if (!session || !message) return undefined
      message.parts.push(part)
      session.time.updated = Date.now()
      await this.write(session)
      this.emit("part:created", { sessionID: id, messageID, part })
      return part
    })
  }

  async updatePart(
    id: string,
    messageID: string,
    partID: string,
    patch: Record<string, any>,
  ): Promise<Part | undefined> {
    return this.serialize(id, async () => {
      const session = await this.get(id)
      const message = session?.messages.find((m) => m.id === messageID)
      const part = message?.parts.find((p) => p.id === partID)
      if (!session || !message || !part) return undefined
      Object.assign(part, patch, { id: part.id, type: part.type })
      part.time.updated = Date.now()
      session.time.updated = part.time.updated
      await this.write(session)
      this.emit("part:updated", { sessionID: id, messageID, part })
      return part
    })
  }

  /**
   * 截断会话到前 keepCount 条消息（回滚：后续消息全部移除，让代理也忘掉）。
   * keepCount 夹到 [0, 当前消息数]；相等时不做任何写入。
   */
  async truncate(id: string, keepCount: number): Promise<Session | undefined> {
    return this.serialize(id, async () => {
      const session = await this.get(id)
      if (!session) return undefined
      const keep = Math.max(0, Math.floor(Number(keepCount) || 0))
      if (keep >= session.messages.length) return session
      session.messages = session.messages.slice(0, keep)
      session.time.updated = Date.now()
      await this.write(session)
      this.emit("session:truncated", { sessionID: id, keep })
      return session
    })
  }
}

export function newPartID(): string {
  return newID("prt")
}
