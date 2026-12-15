import { describe, test, expect } from "bun:test"
import { parseAudit, fill, TEMPLATES } from "../src/program"

describe("program 模板", () => {
  test("默认交付模板带填充色（表头底色 + 斑马纹）", () => {
    expect(TEMPLATES["wps-report"]?.preset).toBe("report")
    expect(Object.keys(TEMPLATES).length).toBeGreaterThanOrEqual(4)
  })
})

describe("task 程序：体检解析", () => {
  test("取出分数 / 待修项 / 评级", () => {
    const r = parseAudit("表格体检 A1:D5（全框线）\n分数 85 / 100 · ok · 2 项待修\n\n✗ ...")
    expect(r).toEqual({ score: 85, fail: 2, verdict: "ok" })
  })

  test("满分", () => {
    const r = parseAudit("分数 100 / 100 · good · 0 项待修")
    expect(r.score).toBe(100)
    expect(r.fail).toBe(0)
    expect(r.verdict).toBe("good")
  })

  test("没有分数时返回 -1（不允许把读不到当成通过）", () => {
    expect(parseAudit("表格体检：网格识别失败").score).toBe(-1)
    expect(parseAudit("").score).toBe(-1)
  })
})

describe("task 程序：参数替换", () => {
  test("整串占位替换成原值（保留数组/对象）", () => {
    const out = fill({ rows: "$rows", preset: "$preset" }, { rows: [[1, 2]], preset: "grid" })
    expect(out.rows).toEqual([[1, 2]])
    expect(out.preset).toBe("grid")
  })

  test("嵌套与数组里的占位", () => {
    const out = fill({ a: { b: ["$x", 1, "$y"] } }, { x: "X" })
    expect(out.a.b[0]).toBe("X")
    expect(out.a.b[1]).toBe(1)
    expect(out.a.b[2]).toBe("$y")
  })

  test("字符串内嵌占位按字符串拼接", () => {
    expect(fill("A1:$last", { last: "D5" })).toBe("A1:D5")
  })
})

