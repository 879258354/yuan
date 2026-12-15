// 元 Autopilot - Declarative automation rules
// Based on Multica's autopilot.go

import { EventEmitter } from "events"
import { eventBus } from "../../../core/events/src/event-bus"
import type { EventName, Event } from "../../../core/events/src/event-bus"

// Auto Action Types
export type AutoActionType =
  | "transition_issue"
  | "create_review"
  | "approve_review"
  | "reject_review"
  | "create_inbox"
  | "create_wiki"
  | "spawn_subagent"
  | "log"

// Auto Action definition
export interface AutoAction {
  type: AutoActionType
  params: Record<string, any>
  delayMs?: number
}

// Auto Rule
export interface AutoRule {
  id: string
  name: string
  trigger: EventName
  condition?: (event: Event) => boolean
  actions: AutoAction[]
  enabled: boolean
}

// 声明规则时无需重复 enabled，默认启用
export type AutoRuleInput = Omit<AutoRule, "id" | "enabled"> & { enabled?: boolean }

// Handler context — concrete managers passed in by server.ts
export interface AutopilotContext {
  transitionIssue: (id: string, status: string) => void
  createReview: (issueId: string) => void
  approveReview: (reviewId: string, reviewer: string, comment?: string) => void
  rejectReview: (reviewId: string, reviewer: string, reason: string) => void
  addInbox: (type: string, severity: string, title: string, message: string, issueId?: string, reviewId?: string) => void
  createWiki: (title: string, content: string, prov?: string) => void
  spawnSubAgent: (task: string, agentType?: string, context?: Record<string, any>) => void
}

// Autopilot Engine
export class Autopilot extends EventEmitter {
  private rules: Map<string, AutoRule> = new Map()
  private running = false
  private ctx: AutopilotContext | null = null
  private unsubscribe: (() => void) | null = null

  configure(ctx: AutopilotContext): void {
    this.ctx = ctx
  }

  // Add a rule
  addRule(rule: AutoRuleInput): string {
    const id = `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const fullRule: AutoRule = { ...rule, enabled: rule.enabled ?? true, id }
    this.rules.set(id, fullRule)
    this.emit("rule-added", fullRule)
    return id
  }

  removeRule(id: string): boolean {
    const rule = this.rules.get(id)
    if (!rule) return false
    this.rules.delete(id)
    this.emit("rule-removed", rule)
    return true
  }

  enable(id: string): boolean {
    const rule = this.rules.get(id)
    if (!rule) return false
    rule.enabled = true
    this.emit("rule-updated", rule)
    return true
  }

  disable(id: string): boolean {
    const rule = this.rules.get(id)
    if (!rule) return false
    rule.enabled = false
    this.emit("rule-updated", rule)
    return true
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.unsubscribe = eventBus.onAny(this.handleEvent.bind(this))
    this.emit("started")
  }

  stop(): void {
    if (!this.running) return
    this.running = false
    this.unsubscribe?.()
    this.unsubscribe = null
    this.emit("stopped")
  }

  private async handleEvent(event: Event): Promise<void> {
    if (!this.running || !this.ctx) return

    for (const rule of this.rules.values()) {
      if (!rule.enabled) continue
      if (rule.trigger !== event.name) continue
      if (rule.condition && !rule.condition(event)) continue

      try {
        this.emit("rule-fired", rule, event)
        for (const action of rule.actions) {
          await this.executeAction(action, event)
        }
      } catch (err) {
        this.emit("rule-error", rule, err)
      }
    }
  }

  private async executeAction(action: AutoAction, event: Event): Promise<void> {
    if (action.delayMs) {
      await new Promise(r => setTimeout(r, action.delayMs))
    }

    const c = this.ctx!
    switch (action.type) {
      case "transition_issue": {
        const issueId = this.resolveParam(action.params.issueId, event) || event.data?.issue?.id || event.data?.issueId
        const status = action.params.status
        if (issueId && status) c.transitionIssue(issueId, status)
        break
      }
      case "create_review": {
        const issueId = this.resolveParam(action.params.issueId, event) || event.data?.issue?.id || event.data?.issueId
        if (issueId) c.createReview(issueId)
        break
      }
      case "approve_review": {
        const reviewId = this.resolveParam(action.params.reviewId, event)
        if (reviewId) c.approveReview(reviewId, "autopilot", action.params.comment)
        break
      }
      case "reject_review": {
        const reviewId = this.resolveParam(action.params.reviewId, event)
        if (reviewId) c.rejectReview(reviewId, "autopilot", action.params.reason || "")
        break
      }
      case "create_inbox": {
        const issueId = this.resolveParam(action.params.issueId, event) || event.data?.issue?.id || event.data?.issueId
        c.addInbox(
          action.params.type || "task_completed",
          action.params.severity || "info",
          this.resolveParam(action.params.title, event) || "",
          this.resolveParam(action.params.message, event) || "",
          issueId
        )
        break
      }
      case "create_wiki": {
        const title = this.resolveParam(action.params.title, event) || ""
        const content = this.resolveParam(action.params.content, event) || ""
        const prov = this.resolveParam(action.params.prov, event) || ""
        if (title) c.createWiki(title, content, prov)
        break
      }
      case "spawn_subagent": {
        const task = this.resolveParam(action.params.task, event) || ""
        const agentType = action.params.agentType || "operator"
        const issueId = this.resolveParam(action.params.issueId, event) || event.data?.agent?.context?.issueId
        c.spawnSubAgent(task, agentType, issueId ? { issueId } : undefined)
        break
      }
      case "log": {
        this.emit("log", this.resolveParam(action.params.message, event) || action.params)
        break
      }
    }
  }

  // Resolve "<>" references from event data
  private resolveParam(param: any, event: Event): any {
    if (typeof param !== "string") return param
    if (param === "<>") return event.data

    const fieldMatch = param.match(/^<>\.(.+)$/)
    if (fieldMatch) {
      const path = fieldMatch[1].split(".")
      let val: any = event.data
      for (const key of path) val = val?.[key]
      return val
    }

    if (param.includes("<>")) {
      return param.replace(/<>/g, JSON.stringify(event.data))
    }

    return param
  }

  getRules(): AutoRule[] {
    return Array.from(this.rules.values())
  }

  getRule(id: string): AutoRule | undefined {
    return this.rules.get(id)
  }

  isRunning(): boolean {
    return this.running
  }
}

export const autopilot = new Autopilot()
