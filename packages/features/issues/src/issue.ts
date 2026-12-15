// 元 Issue System - Based on Multica's Issue system

import { EventEmitter } from "events"
import * as fs from "fs"
import * as path from "path"
import { getDataPaths } from "../../../core/data/src/paths"

// Issue Status
export type IssueStatus =
  | "backlog"
  | "todo"
  | "in_progress"
  | "in_review"
  | "done"
  | "blocked"
  | "cancelled"

// Issue Priority
export type IssuePriority = "low" | "medium" | "high" | "urgent"

// Issue Interface
export interface Issue {
  id: string
  title: string
  description: string
  status: IssueStatus
  priority: IssuePriority
  assignee?: string
  labels: string[]
  comments: Comment[]
  timeline: TimelineEvent[]
  createdAt: Date
  updatedAt: Date
  completedAt?: Date
  // 截止日期（任务板用于排序与逾期提示）
  dueDate?: Date
  // 归属的会话：待办清单按会话隔离，同一会话才能互相看到
  sessionId?: string
  // 创建来源：manual=用户在待办清单手动添加，ai=主代理拆解任务时创建
  source?: "manual" | "ai"
}

// Comment Interface
export interface Comment {
  id: string
  author: string
  content: string
  createdAt: Date
}

// Timeline Event
export interface TimelineEvent {
  id: string
  type: "status_changed" | "comment_added" | "assigned" | "created" | "completed"
  message: string
  data?: any
  timestamp: Date
}

// Create Issue Input
export interface CreateIssue {
  title: string
  description: string
  priority?: IssuePriority
  assignee?: string
  labels?: string[]
  // 归属会话（待办清单按会话隔离）
  sessionId?: string
  // manual=用户手动添加 / ai=主代理拆解任务
  source?: "manual" | "ai"
  dueDate?: string
}

// Issue Manager
export class IssueManager extends EventEmitter {
  private issues: Map<string, Issue> = new Map()
  private nextId = 1
  private readonly storagePath: string

  constructor(storagePath = getDataPaths().issues.file) {
    super()
    this.storagePath = storagePath
    this.load()
  }

  // 从统一数据目录恢复任务（重启不丢）
  private load(): void {
    try {
      if (!fs.existsSync(this.storagePath)) return
      const list = JSON.parse(fs.readFileSync(this.storagePath, "utf-8"))
      if (!Array.isArray(list)) return
      let max = 0
      for (const item of list) {
        if (!item?.id) continue
        const issue = reviveIssue(item)
        this.issues.set(issue.id, issue)
        const n = parseInt(String(issue.id).replace(/^issue-/, ""), 10)
        if (Number.isFinite(n) && n > max) max = n
      }
      this.nextId = max + 1
    } catch {}
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.storagePath), { recursive: true })
      const tmp = this.storagePath + ".tmp"
      fs.writeFileSync(tmp, JSON.stringify(this.getAll(), null, 2), "utf-8")
      fs.renameSync(tmp, this.storagePath)
    } catch {}
  }

  create(data: CreateIssue): Issue {
    const id = `issue-${this.nextId++}`
    const issue: Issue = {
      id,
      title: data.title,
      description: data.description,
      status: "todo",
      priority: data.priority || "medium",
      assignee: data.assignee,
      labels: data.labels || [],
      comments: [],
      timeline: [
        {
          id: `timeline-${Date.now()}`,
          type: "created",
          message: `Issue created: ${data.title}`,
          timestamp: new Date(),
        },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
      dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
      sessionId: data.sessionId,
      source: data.source || "manual",
    }

    this.issues.set(id, issue)
    this.persist()
    this.emit("created", issue)
    return issue
  }

  update(id: string, data: Partial<CreateIssue>): Issue | null {
    const issue = this.issues.get(id)
    if (!issue) return null

    if (data.title !== undefined && String(data.title).trim()) issue.title = String(data.title).trim()
    if (data.description !== undefined) issue.description = String(data.description)
    if (data.priority !== undefined) issue.priority = data.priority
    if (data.assignee !== undefined) issue.assignee = String(data.assignee || "").trim() || undefined
    if (data.labels !== undefined) issue.labels = Array.isArray(data.labels) ? data.labels.map((x) => String(x)).filter(Boolean) : issue.labels
    if (data.dueDate !== undefined) issue.dueDate = data.dueDate ? new Date(data.dueDate) : undefined

    issue.updatedAt = new Date()
    this.persist()
    this.emit("updated", issue)
    return issue
  }

  transition(id: string, status: IssueStatus): Issue | null {
    const issue = this.issues.get(id)
    if (!issue) return null

    const oldStatus = issue.status
    issue.status = status
    issue.updatedAt = new Date()

    issue.timeline.push({
      id: `timeline-${Date.now()}`,
      type: "status_changed",
      message: `Status changed from ${oldStatus} to ${status}`,
      data: { oldStatus, newStatus: status },
      timestamp: new Date(),
    })

    if (status === "done") {
      issue.completedAt = new Date()
    } else {
      issue.completedAt = undefined
    }

    this.emit("status-changed", issue, oldStatus, status)
    this.persist()
    return issue
  }

  addComment(id: string, author: string, content: string): Comment | null {
    const issue = this.issues.get(id)
    if (!issue) return null

    const comment: Comment = {
      id: `comment-${Date.now()}`,
      author,
      content,
      createdAt: new Date(),
    }

    issue.comments.push(comment)
    issue.timeline.push({
      id: `timeline-${Date.now()}`,
      type: "comment_added",
      message: `Comment added by ${author}`,
      data: { comment },
      timestamp: new Date(),
    })

    issue.updatedAt = new Date()
    this.persist()
    this.emit("comment-added", issue, comment)
    return comment
  }

  get(id: string): Issue | undefined {
    return this.issues.get(id)
  }

getAll(): Issue[] {
    return Array.from(this.issues.values())
    }

    // 按会话过滤：待办清单只显示当前会话创建的任务
    getBySession(sessionId: string): Issue[] {
    if (!sessionId) return []
    return this.getAll().filter((i) => i.sessionId === sessionId)
    }

  getByStatus(status: IssueStatus): Issue[] {
    return this.getAll().filter((i) => i.status === status)
  }

  getByAssignee(assignee: string): Issue[] {
    return this.getAll().filter((i) => i.assignee === assignee)
  }

  getTimeline(id: string): TimelineEvent[] {
    const issue = this.issues.get(id)
    return issue?.timeline || []
  }

  delete(id: string): boolean {
    const ok = this.issues.delete(id)
    if (ok) this.persist()
    return ok
  }
}

// JSON 里的日期是字符串，恢复成 Date，避免前端显示 Invalid Date
function reviveIssue(item: any): Issue {
  const toDate = (v: any) => (v ? new Date(v) : undefined)
  return {
    ...item,
    createdAt: new Date(item.createdAt),
    updatedAt: new Date(item.updatedAt),
    completedAt: toDate(item.completedAt),
    dueDate: toDate(item.dueDate),
    comments: Array.isArray(item.comments)
      ? item.comments.map((c: any) => ({ ...c, createdAt: new Date(c.createdAt) }))
      : [],
    timeline: Array.isArray(item.timeline)
      ? item.timeline.map((t: any) => ({ ...t, timestamp: new Date(t.timestamp) }))
      : [],
  }
}

// Export singleton instance
export const issueManager = new IssueManager()
