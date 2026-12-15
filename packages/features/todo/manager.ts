// Yuan Todo Manager - JSON file persistence

import { EventEmitter } from "events"
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs"
import { dirname } from "path"
import { Todo, TodoStats, TODO_EVENTS } from "./types"

export class TodoManager extends EventEmitter {
  private todos: Map<string, Todo> = new Map()
  private nextId = 1

  constructor(private readonly filePath: string = "todos.json") {
    super()
    this.load()
  }

  private load(): void {
    try {
      if (!existsSync(this.filePath)) return
      const raw = readFileSync(this.filePath, "utf-8")
      const data = JSON.parse(raw)
      if (Array.isArray(data.todos)) {
        for (const t of data.todos as Todo[]) {
          this.todos.set(t.id, t)
        }
      }
      if (typeof data.nextId === "number") {
        this.nextId = data.nextId
      }
    } catch {
      // corrupted file → start fresh
      this.todos.clear()
      this.nextId = 1
    }
  }

  private save(): void {
    try {
      const dir = dirname(this.filePath)
      if (dir && dir !== ".") mkdirSync(dir, { recursive: true })
      const data = {
        todos: Array.from(this.todos.values()),
        nextId: this.nextId,
      }
      writeFileSync(this.filePath, JSON.stringify(data, null, 2), "utf-8")
    } catch {
      // persistence failure should not break in-memory state
    }
  }

  add(title: string): Todo {
    const trimmed = title.trim()
    if (!trimmed) throw new Error("Todo title cannot be empty")

    const todo: Todo = {
      id: `todo-${this.nextId++}`,
      title: trimmed,
      done: false,
      createdAt: new Date().toISOString(),
    }
    this.todos.set(todo.id, todo)
    this.save()
    this.emit(TODO_EVENTS.ADDED, todo)
    return todo
  }

  toggle(id: string): Todo | undefined {
    const todo = this.todos.get(id)
    if (!todo) return undefined

    todo.done = !todo.done
    this.save()
    this.emit(TODO_EVENTS.TOGGLED, todo)
    return todo
  }

  remove(id: string): boolean {
    const todo = this.todos.get(id)
    if (!todo) return false

    this.todos.delete(id)
    this.save()
    this.emit(TODO_EVENTS.REMOVED, todo)
    return true
  }

  list(): Todo[] {
    return Array.from(this.todos.values())
  }

  getStats(): TodoStats {
    const all = this.list()
    const done = all.filter((t) => t.done).length
    return {
      total: all.length,
      done,
      pending: all.length - done,
    }
  }
}
