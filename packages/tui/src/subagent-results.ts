// 元 SubAgent Results Store - Persist subagent results

import * as fs from "fs"
import * as path from "path"
import { getDataPaths } from "../../core/data/src/paths"

// SubAgent Result Interface
export interface SubAgentResult {
  id: string
  lineageId: string
  attempt: number
  name: string
  task: string
  result?: string
  resultSummary?: string
  error?: string
  status: "completed" | "failed" | "cancelled"
  startedAt: Date
  completedAt: Date
  durationMs: number
}

// SubAgent Results Store
export class SubAgentResultsStore {
  private storagePath: string

  constructor(storagePath: string = getDataPaths().subagents.results) {
    this.storagePath = storagePath
    this.ensureStoragePath()
  }

  private ensureStoragePath(): void {
    try {
      if (!fs.existsSync(this.storagePath)) {
        fs.mkdirSync(this.storagePath, { recursive: true })
      }
    } catch (error) {
      console.error("Failed to create subagent results storage path:", error)
    }
  }

  // Save result
  save(result: SubAgentResult): void {
    try {
      const filePath = path.join(this.storagePath, `${result.id}.json`)
      const data = JSON.stringify(result, null, 2)
      fs.writeFileSync(filePath, data, "utf-8")
    } catch (error) {
      console.error("Failed to save subagent result:", error)
    }
  }

  // Load result
  load(id: string): SubAgentResult | null {
    try {
      const filePath = path.join(this.storagePath, `${id}.json`)
      const data = fs.readFileSync(filePath, "utf-8")
      const result = JSON.parse(data)
      result.startedAt = new Date(result.startedAt)
      result.completedAt = new Date(result.completedAt)
      return result
    } catch (error) {
      return null
    }
  }

  // List all results
  list(): SubAgentResult[] {
    try {
      const files = fs.readdirSync(this.storagePath).filter(f => f.endsWith(".json"))
      return files.map(f => {
        const data = fs.readFileSync(path.join(this.storagePath, f), "utf-8")
        const result = JSON.parse(data)
        result.startedAt = new Date(result.startedAt)
        result.completedAt = new Date(result.completedAt)
        return result
      }).sort((a, b) => b.completedAt.getTime() - a.completedAt.getTime())
    } catch (error) {
      return []
    }
  }

  // Search results by query
  search(query: string): SubAgentResult[] {
    const lowerQuery = query.toLowerCase()
    return this.list().filter(r => 
      r.task.toLowerCase().includes(lowerQuery) ||
      r.name.toLowerCase().includes(lowerQuery) ||
      (r.result && r.result.toLowerCase().includes(lowerQuery))
    )
  }

  // Delete result
  delete(id: string): boolean {
    try {
      const filePath = path.join(this.storagePath, `${id}.json`)
      fs.unlinkSync(filePath)
      return true
    } catch (error) {
      return false
    }
  }

  // Clear all results
  clear(): void {
    try {
      const files = fs.readdirSync(this.storagePath).filter(f => f.endsWith(".json"))
      files.forEach(f => fs.unlinkSync(path.join(this.storagePath, f)))
    } catch (error) {
      console.error("Failed to clear subagent results:", error)
    }
  }
}

// Export singleton instance
export const subagentResultsStore = new SubAgentResultsStore()
