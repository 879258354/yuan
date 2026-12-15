import { describe, expect, test } from "bun:test"
import { idleText, isProgressEvent, shouldAbortIdle } from "../src/idle"

describe("idleText", () => {
  test("不到一分钟说秒，不显示 0 分钟", () => {
    expect(idleText(10000)).toBe("10 秒")
    expect(idleText(6000)).toBe("6 秒")
    expect(idleText(1500)).toBe("2 秒")
  })
  test("极端小值至少说 1 秒", () => {
    expect(idleText(1)).toBe("1 秒")
  })
  test("一分钟及以上说分钟", () => {
    expect(idleText(60000)).toBe("1 分钟")
    expect(idleText(15 * 60 * 1000)).toBe("15 分钟")
  })
  test("非法值兜底", () => {
    expect(idleText(0)).toBe("0 秒")
    expect(idleText(Number.NaN)).toBe("0 秒")
  })
})

describe("shouldAbortIdle", () => {
  const now = 1_000_000
  test("有进展就不判卡死（正是这次要修的误杀）", () => {
    // 一轮跑了 30 分钟，但 5 秒前刚有事件：不能砍
    expect(shouldAbortIdle(now - 5_000, 15 * 60 * 1000, now)).toBe(false)
  })
  test("连续没进展超过阈值才判卡死", () => {
    expect(shouldAbortIdle(now - 15 * 60 * 1000, 15 * 60 * 1000, now)).toBe(true)
    expect(shouldAbortIdle(now - 15 * 60 * 1000 - 1, 15 * 60 * 1000, now)).toBe(true)
  })
  test("刚好等于阈值算卡死", () => {
    expect(shouldAbortIdle(now - 10_000, 10_000, now)).toBe(true)
  })
  test("idleLimit=0 表示不限", () => {
    expect(shouldAbortIdle(now - 10 * 60 * 60 * 1000, 0, now)).toBe(false)
  })
})

describe("isProgressEvent", () => {
  test("心跳/连通/阶段/权限不算进展（SSE 每 15s 一次 heartbeat，算进去兜底就永不触发）", () => {
    for (const t of ["heartbeat", "connected", "phase", "permission", "permission_resolved"]) {
      expect(isProgressEvent(t, "", "")).toBe(false)
    }
  })
  test("status 文字变了才算进展，重复同一句不算", () => {
    expect(isProgressEvent("status", "思考中", "执行 bash")).toBe(true)
    expect(isProgressEvent("status", "思考中", "思考中")).toBe(false)
    expect(isProgressEvent("status", "", "")).toBe(false)
  })
  test("模型输出/工具/外部 AI 进度都算进展", () => {
    for (const t of ["text", "reasoning", "tool_progress", "tool_start", "tool_result", "acp_progress", "subagent_start"]) {
      expect(isProgressEvent(t, "", "")).toBe(true)
    }
  })
})
