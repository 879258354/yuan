// 元 Event Bus - 全局单例（确保只有一个实例）
export type EventName =
  | "issue:created"
  | "issue:updated"
  | "issue:comment"
  | "issue:transitioned"
  | "issue:deleted"
  | "review:requested"
  | "review:approved"
  | "review:rejected"
  | "subagent:spawned"
  | "subagent:completed"
  | "subagent:failed"
  | "subagent:output"
  | "inbox:notification"
  | "wiki:created"
  | "wiki:updated"
  | "wiki:deleted"
  | "knowledge:created"
  | "knowledge:updated"
  | "knowledge:deleted"
  | "session:created"
  | "session:updated"
  | "session:deleted"
  | "session:truncated"
  | "message:created"
  | "part:created"
  | "part:updated"
  | "permission:requested"
  | "permission:resolved"
  | "question:requested"
  | "question:resolved"
  | "plugin:loaded"
  | "plugin:unloaded"

export interface Event {
  name: EventName
  data: any
  timestamp: number
  source?: string
}

export type EventHandler = (event: Event) => void | Promise<void>

class EventBus {
  private handlers: Map<EventName, EventHandler[]> = new Map()
  private history: Event[] = []
  private maxHistory = 100

  on(name: EventName, handler: EventHandler): () => void {
    const list = this.handlers.get(name) || []
    list.push(handler)
    this.handlers.set(name, list)
    return () => {
      const idx = list.indexOf(handler)
      if (idx >= 0) list.splice(idx, 1)
    }
  }

  onAny(handler: EventHandler): () => void {
    const list = this.handlers.get("*" as EventName) || []
    list.push(handler)
    this.handlers.set("*" as EventName, list)
    return () => {
      const idx = list.indexOf(handler)
      if (idx >= 0) list.splice(idx, 1)
    }
  }

  async emit(name: EventName, data: any, source?: string): Promise<void> {
    const event: Event = { name, data, timestamp: Date.now(), source }
    this.history.push(event)
    if (this.history.length > this.maxHistory) this.history.shift()

    const handlers = this.handlers.get(name) || []
    for (const h of handlers) {
      try { await h(event) } catch (e) { console.error(`[EventBus] Handler error for ${name}:`, e) }
    }

    const anyHandlers = this.handlers.get("*" as EventName) || []
    for (const h of anyHandlers) {
      try { await h(event) } catch (e) { console.error(`[EventBus] Wildcard handler error:`, e) }
    }
  }

  getHistory(name?: EventName): Event[] {
    if (name) return this.history.filter(e => e.name === name)
    return [...this.history]
  }

  getStats(): Record<string, number> {
    const stats: Record<string, number> = {}
    for (const e of this.history) {
      stats[e.name] = (stats[e.name] || 0) + 1
    }
    return stats
  }

  handlerCount(name: EventName): number {
    return (this.handlers.get(name) || []).length
  }
}

// 全局单例 - 挂载到 globalThis 确保唯一
const GLOBAL_KEY = "__YUAN_EVENT_BUS__"
if (!(globalThis as any)[GLOBAL_KEY]) {
  (globalThis as any)[GLOBAL_KEY] = new EventBus()
}
export const eventBus: EventBus = (globalThis as any)[GLOBAL_KEY]
