// Yuan SubAgent Records - Persistent storage for subagent history
// Based on Jenny's subagent_records.py

import * as fs from "fs"
import * as path from "path"
import { getDataPaths } from "../../../core/data/src/paths"
import type { SubAgent, SubAgentStatus, SubAgentType, ToolEvent } from "./subagent"

// Stored record (JSON-serializable, no circular refs)
export interface StoredRecord {
  id: string
  lineageId: string
  attempt: number
  name: string
  agentType: SubAgentType
  status: SubAgentStatus
  task: string
  parentId?: string
  result?: string
  resultSummary?: string
  error?: { message: string; name: string }
  toolEvents: ToolEvent[]
  iteration: number
  createdAt: string
  completedAt?: string
  lastProgressAt: string
}

// Query filter
export interface RecordQuery {
  lineageId?: string
  agentType?: SubAgentType
  status?: SubAgentStatus
  limit?: number
  olderThan?: number // timestamp ms, return records completed before this
}

// Record Store - JSON file persistence
export class RecordStore {
  private storePath: string
  private records: StoredRecord[] = []

  constructor(storePath = getDataPaths().subagents.records) {
    this.storePath = storePath
    this.load()
  }

  // Load records from disk
  private load(): void {
    try {
      if (fs.existsSync(this.storePath)) {
        const raw = fs.readFileSync(this.storePath, "utf-8")
        this.records = JSON.parse(raw)
      }
    } catch {
      this.records = []
    }
  }

  // Persist all records to disk (append-only, called after each save)
  private persist(): void {
    try {
      const dir = path.dirname(this.storePath)
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(this.storePath, JSON.stringify(this.records, null, 2), "utf-8")
    } catch {
      // storage failure is non-fatal
    }
  }

  // Save a completed/failed/cancelled agent
  save(agent: SubAgent): void {
    const record: StoredRecord = {
      id: agent.id,
      lineageId: agent.lineageId,
      attempt: agent.attempt,
      name: agent.name,
      agentType: agent.agentType,
      status: agent.status,
      task: agent.task,
      parentId: agent.parentId,
      result: agent.result,
      resultSummary: agent.resultSummary,
      error: agent.error,
      toolEvents: agent.toolEvents,
      iteration: agent.iteration,
      createdAt: agent.createdAt.toISOString(),
      completedAt: agent.completedAt?.toISOString(),
      lastProgressAt: agent.lastProgressAt.toISOString(),
    }
    this.records.push(record)
    this.persist()
  }

  // Query records with optional filters
  query(filter: RecordQuery = {}): StoredRecord[] {
    let result = [...this.records]

    if (filter.lineageId) {
      result = result.filter(r => r.lineageId === filter.lineageId)
    }
    if (filter.agentType) {
      result = result.filter(r => r.agentType === filter.agentType)
    }
    if (filter.status) {
      result = result.filter(r => r.status === filter.status)
    }
    if (filter.olderThan) {
      result = result.filter(r => {
        const ts = r.completedAt ? new Date(r.completedAt).getTime() : new Date(r.lastProgressAt).getTime()
        return ts < filter.olderThan!
      })
    }

    // Sort by completion time desc
    result.sort((a, b) => {
      const ta = a.completedAt ? new Date(a.completedAt).getTime() : new Date(a.lastProgressAt).getTime()
      const tb = b.completedAt ? new Date(b.completedAt).getTime() : new Date(b.lastProgressAt).getTime()
      return tb - ta
    })

    if (filter.limit) {
      result = result.slice(0, filter.limit)
    }

    return result
  }

  // Get all records
  getAll(): StoredRecord[] {
    return [...this.records]
  }

  // Get by lineage
  getByLineage(lineageId: string): StoredRecord[] {
    return this.records.filter(r => r.lineageId === lineageId)
  }

  // Get recent N records
  getRecent(limit = 10): StoredRecord[] {
    return this.query({ limit })
  }

  // Delete records older than the given timestamp
  deleteOlderThan(timestamp: number): number {
    const before = this.records.length
    this.records = this.records.filter(r => {
      const ts = r.completedAt ? new Date(r.completedAt).getTime() : new Date(r.lastProgressAt).getTime()
      return ts >= timestamp
    })
    const removed = before - this.records.length
    if (removed > 0) this.persist()
    return removed
  }

  // Clear all records
  clear(): void {
    this.records = []
    this.persist()
  }

  // Count
  get count(): number {
    return this.records.length
  }
}

// Export singleton
export const recordStore = new RecordStore()
