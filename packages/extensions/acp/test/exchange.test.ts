import { describe, expect, test } from "bun:test"
import { detectQuestion, formatAskReport, permTarget } from "../src/exchange"

describe("acp/exchange permTarget", () => {
  test("命令、路径、模式都能读出它想干什么", () => {
    expect(permTarget({ rawInput: { command: "npm install" } }, "bash")).toBe("npm install")
    expect(permTarget({ rawInput: { filepath: "a/b.md", parentDir: "a" } }, "write")).toBe("a/b.md")
    expect(permTarget({ rawInput: { filePath: "x", oldString: "a", newString: "b" } }, "edit")).toBe("x")
    expect(permTarget({ rawInput: { pattern: "foo", path: "src" } }, "grep")).toBe("src")
  })

  test("rawInput 没有时退回标题，再退回 JSON", () => {
    expect(permTarget({ title: "删掉旧构建产物" }, "bash")).toBe("删掉旧构建产物")
    // 标题就是工具名时别拿它当目标
    expect(permTarget({ title: "bash" }, "bash")).toBe("")
    expect(permTarget({ rawInput: { a: 1 } }, "")).toBe('{"a":1}')
    expect(permTarget(undefined, "")).toBe("")
  })

  test("过长目标要截断，别把元的上下文撑爆", () => {
    const long = "x".repeat(500)
    expect(permTarget({ rawInput: { command: long } }, "bash").length).toBeLessThan(210)
  })
})

describe("acp/exchange detectQuestion", () => {
  test("明确在等决定的问句要认出来", () => {
    expect(detectQuestion("看完了。\n这个目录要清空吗？").waiting).toBe(true)
    expect(detectQuestion("我打算删掉旧文件，可以吗？").waiting).toBe(true)
    expect(detectQuestion("有两种理解，需要你确认一下").waiting).toBe(true)
    expect(detectQuestion("要不要装依赖？等你回答").waiting).toBe(true)
    // opencode 真实的收束：请答复…我再动手
    expect(detectQuestion("需要你决定的点：\n1) 目标是什么？\n请答复以上几点，我再动手。").waiting).toBe(true)
    expect(detectQuestion("要不要覆盖旧文件？").waiting).toBe(true)
  })

  test("收尾客套不算在等，别让元多跑一轮", () => {
    expect(detectQuestion("做完了，还有什么要改的吗？").waiting).toBe(false)
    expect(detectQuestion("已完成，见上。").waiting).toBe(false)
    expect(detectQuestion("").waiting).toBe(false)
  })

  test("最后一句原样带回去，元自己也能判断", () => {
    const q = detectQuestion("先改了 A。\n这个目录要清空吗？")
    expect(q.lastLine).toBe("这个目录要清空吗？")
  })
})

describe("acp/exchange formatAskReport", () => {
  const base = { body: "做完了页面", tools: ["read", "write"], question: detectQuestion("做完了页面") }

  test("三段齐全", () => {
    const s = formatAskReport({
      ...base,
      asks: [{ tool: "write", target: "E:\\t\\index.html", action: "allow", reason: "完全信任" }],
    })
    expect(s).toContain("【它干了什么】")
    expect(s).toContain("它动过：read、write")
    expect(s).toContain("【它问了我什么，我怎么答的】")
    expect(s).toContain("想 write E:\\t\\index.html → 我放行（完全信任）")
    expect(s).toContain("【它现在在等你吗】")
    expect(s).toContain("不像在等")
  })

  test("没问就明说没问", () => {
    const s = formatAskReport({ ...base, asks: [] })
    expect(s).toContain("它没问，自己拿主意了。")
  })

  test("正文里问了（没走权限）也要说出来，别报成没问", () => {
    const s = formatAskReport({
      ...base,
      asks: [],
      question: detectQuestion("需要你决定的点：\n请答复以上几点，我再动手。"),
    })
    expect(s).toContain("正文里问我了")
    expect(s).toContain("请答复以上几点，我再动手。")
    expect(s).toContain("带 session 再派一条")
    expect(s).toContain("在等")
    expect(s).not.toContain("它没问，自己拿主意了。")
  })

  test("在等就给出续问指引", () => {
    const s = formatAskReport({
      ...base,
      asks: [{ tool: "bash", target: "rm -rf dist", action: "reject", reason: "只读档" }],
      question: detectQuestion("旧构建要清掉，可以吗？"),
    })
    expect(s).toContain("我挡回（只读档）")
    expect(s).toContain("在等")
    expect(s).toContain("带 session 再派一条")
  })
})
