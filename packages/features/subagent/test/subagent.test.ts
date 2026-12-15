import { describe, expect, test } from "bun:test"

import { SubAgentManager } from "../src/subagent"
import { activityTracker } from "../src/activity"

// 回归测试：GAP #1 —— 运行中发给子代理的消息曾被 processInjections() 静默丢弃，
// 而 send() 却返回"消息已注入"的假成功。这里验证注入队列能被正确消费。

describe("子代理消息注入", () => {
  test("drainInjections 返回待注入消息而不是直接丢弃", () => {
    const manager = new SubAgentManager() as any
    const agentId = "agent-test-1"

    // 模拟 send() 的注入行为
    manager.pendingInjections.set(agentId, ["第一条指令", "第二条指令"])

    const drained = manager.drainInjections(agentId)

    expect(drained).toEqual(["第一条指令", "第二条指令"])
    // 队列应被清空，避免重复消费
    expect(manager.drainInjections(agentId)).toEqual([])
  })

  test("无待注入消息时返回空数组", () => {
    const manager = new SubAgentManager() as any
    expect(manager.drainInjections("never-registered")).toEqual([])
  })

  test("注入的消息会被标记为 user 角色加入对话", async () => {
    const manager = new SubAgentManager() as any
    const agentId = "agent-test-2"
    manager.pendingInjections.set(agentId, ["中途指令内容"])

    const messages: { role: string; content: string }[] = []
    // 复刻 execute() 循环中的注入逻辑
    for (const injected of manager.drainInjections(agentId)) {
      messages.push({ role: "user", content: `[中途指令] ${injected}` })
    }

    expect(messages).toHaveLength(1)
    expect(messages[0].role).toBe("user")
    expect(messages[0].content).toBe("[中途指令] 中途指令内容")
  })
})

describe("活动追踪集成", () => {
  test("activityTracker 记录子代理生命周期", () => {
    activityTracker.clear("agent-at-1")

    activityTracker.track("agent-at-1", "started", "执行任务")
    activityTracker.track("agent-at-1", "progress", "工具开始: read_file")
    activityTracker.track("agent-at-1", "completed", "完成")

    const activities = activityTracker.getActivities("agent-at-1")
    expect(activities.length).toBe(3)
    expect(activities.map(a => a.type)).toEqual(["started", "progress", "completed"])

    activityTracker.clear("agent-at-1")
  })

  test("clear 可移除指定代理的全部记录", () => {
    activityTracker.clear("agent-at-2")
    activityTracker.track("agent-at-2", "started", "任务")
    expect(activityTracker.getActivities("agent-at-2").length).toBe(1)

    activityTracker.clear("agent-at-2")
    expect(activityTracker.getActivities("agent-at-2").length).toBe(0)
  })
})
