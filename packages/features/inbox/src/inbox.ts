// 元 Inbox System - Based on Multica's notification system

import { EventEmitter } from "events"

// Notification Type
export type InboxItemType =
  | "issue_assigned"
  | "review_requested"
  | "task_completed"
  | "task_failed"
  | "mentioned"
  | "new_comment"
  | "status_changed"

// Severity Level
export type SeverityLevel = "action_required" | "attention" | "info"

// Inbox Item
export interface InboxItem {
  id: string
  type: InboxItemType
  severity: SeverityLevel
  title: string
  message: string
  read: boolean
  issueId?: string
  reviewId?: string
  createdAt: Date
}

// Inbox Filter
export interface InboxFilter {
  type?: InboxItemType
  severity?: SeverityLevel
  read?: boolean
}

// Inbox Manager
export class InboxManager extends EventEmitter {
  private items: Map<string, InboxItem> = new Map()
  private nextId = 1

  // Add notification
  addNotification(
    type: InboxItemType,
    severity: SeverityLevel,
    title: string,
    message: string,
    issueId?: string,
    reviewId?: string
  ): InboxItem {
    const item: InboxItem = {
      id: `inbox-${this.nextId++}`,
      type,
      severity,
      title,
      message,
      read: false,
      issueId,
      reviewId,
      createdAt: new Date(),
    }

    this.items.set(item.id, item)
    this.emit("notification", item)
    return item
  }

  // Get items with optional filter
  getItems(filter?: InboxFilter): InboxItem[] {
    let items = Array.from(this.items.values())

    if (filter) {
      if (filter.type) items = items.filter(i => i.type === filter.type)
      if (filter.severity) items = items.filter(i => i.severity === filter.severity)
      if (filter.read !== undefined) items = items.filter(i => i.read === filter.read)
    }

    return items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  }

  // Get unread items
  getUnreadItems(): InboxItem[] {
    return this.getItems({ read: false })
  }

  // Get unread count
  getUnreadCount(): number {
    return this.getUnreadItems().length
  }

  // Mark as read
  markRead(id: string): boolean {
    const item = this.items.get(id)
    if (!item) return false

    item.read = true
    this.emit("read", item)
    return true
  }

  // Mark all as read
  markAllRead(): void {
    for (const item of this.items.values()) {
      if (!item.read) {
        item.read = true
      }
    }
    this.emit("all-read")
  }

  // Archive item
  archive(id: string): boolean {
    return this.items.delete(id)
  }

  // Get item by ID
  get(id: string): InboxItem | undefined {
    return this.items.get(id)
  }

  // Clear all
  clear(): void {
    this.items.clear()
    this.emit("cleared")
  }
}

// Export singleton instance
export const inboxManager = new InboxManager()
