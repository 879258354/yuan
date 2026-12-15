import { test, expect } from "bun:test"
import { testingSignal } from "../src/core/affect"

// 日常短应答不该被当成「被试」——否则正常聊天会拦掉记忆写入
test("正常短应答：不产生被试信号", () => {
  const normal = ["嗯", "好的", "继续", "然后呢", "有道理", "行"]
  expect(testingSignal(normal)).toBe(0)
})

test("日常对话里夹带确认语：仍然很低", () => {
  const mixed = ["今天天气不错", "嗯", "好的", "那你接着说", "行"]
  expect(testingSignal(mixed)).toBeLessThan(0.2)
})

// 真被考：连续重复同一句、或全是无实质短句
test("连续重复同一句：信号明显", () => {
  const dup = ["你是不是AI", "你是不是AI", "你是不是AI"]
  expect(testingSignal(dup)).toBeGreaterThan(0.3)
})

test("乱码刷屏：信号明显", () => {
  const garbage = ["＃￥％……＆", "＠＠＠＠＠＠", "※※※※※※※"]
  expect(testingSignal(garbage)).toBeGreaterThan(0.3)
})

test("少于 3 轮不算", () => {
  expect(testingSignal(["嗯"])).toBe(0)
  expect(testingSignal(["嗯", "好的"])).toBe(0)
})
