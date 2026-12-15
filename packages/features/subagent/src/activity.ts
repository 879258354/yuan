// Yuan SubAgent Activity Tracking - Based on Jenny's subagent_activity.py

import { EventEmitter } from "events"

// Activity Types
export type ActivityType =
  | "created"
  | "started"
  | "progress"
  | "output"
  | "completed"
  | "failed"
  | "cancelled"
  | "error"

// Activity Record
export interface ActivityRecord {
  id: string
  agentId: string
  type: ActivityType
  message: string
  data?: any
  timestamp: Date
}

// Activity Tracker
export class ActivityTracker extends EventEmitter {
  private records: Map<string, ActivityRecord[]> = new Map()
  private nextId = 1

  track(agentId: string, type: ActivityType, message: string, data?: any): ActivityRecord {
    const record: ActivityRecord = {
      id: `activity-${this.nextId++}`,
      agentId,
      type,
      message,
      data,
      timestamp: new Date(),
    }

    const records = this.records.get(agentId) || []
    records.push(record)
    this.records.set(agentId, records)

    this.emit("activity", record)
    return record
  }

  getActivities(agentId: string): ActivityRecord[] {
    return this.records.get(agentId) || []
  }

  getAll(): ActivityRecord[] {
    const all: ActivityRecord[] = []
    for (const records of this.records.values()) {
      all.push(...records)
    }
    return all.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
  }

  getRecent(count: number): ActivityRecord[] {
    return this.getAll().slice(0, count)
  }

  clear(agentId?: string): void {
    if (agentId) {
      this.records.delete(agentId)
    } else {
      this.records.clear()
    }
  }
}

// Export singleton instance
export const activityTracker = new ActivityTracker()
