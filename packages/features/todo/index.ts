// 元 Todo Package

export { TodoManager } from "./manager"
export { TodoManager as default } from "./manager"
export * from "./types"

import { TodoManager } from "./manager"

// Export singleton instance
export const todoManager = new TodoManager()
