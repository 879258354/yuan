// 元 Todo Types

// Todo Interface
export interface Todo {
  id: string
  title: string
  done: boolean
  createdAt: string
}

// Todo Event Names
export const TODO_EVENTS = {
  ADDED: "added",
  TOGGLED: "toggled",
  REMOVED: "removed",
} as const

export type TodoEventName = (typeof TODO_EVENTS)[keyof typeof TODO_EVENTS]

// Todo Stats
export interface TodoStats {
  total: number
  done: number
  pending: number
}
