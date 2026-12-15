import { describe, expect, test } from "bun:test"
import { applyRuleEdit, frontmatterKeyCount, stripBom } from "../src/core/self-iterate"

const RULE = `---
id: CORE
title: CORE
space: yuan
tags: yuan,core
kind: core
---

# CORE

## 我怎么说话
- 第一人称「我」，口语、简短。
- 不写套话。
`

describe("core/self-iterate", () => {
  test("stripBom 去掉 UTF-8 BOM", () => {
    expect(stripBom("\ufeff---\nid: x\n---\n")).toBe("---\nid: x\n---\n")
    expect(stripBom("---\nid: x\n---\n")).toBe("---\nid: x\n---\n")
    expect(stripBom("")).toBe("")
  })

  test("frontmatterKeyCount 只数行首字段", () => {
    expect(frontmatterKeyCount(RULE)).toBe(5)
    expect(frontmatterKeyCount("没 frontmatter")).toBe(0)
    // --- 不在行首（被 BOM 顶掉）就不算
    expect(frontmatterKeyCount("\ufeff---\nid: x\n---\n")).toBe(0)
  })

  test("唯一匹配就替换", () => {
    const r = applyRuleEdit(RULE, [{ find: "不写套话。", replace: "不写套话，也不写清单腔。" }])
    expect(r.ok).toBe(true)
    expect(r.changed).toBe(1)
    expect(r.text).toContain("也不写清单腔")
    expect(r.text).toContain("---\nid: CORE") // frontmatter 没动
  })

  test("多处相同且没 all 就报错，不猜", () => {
    const r = applyRuleEdit(RULE, [{ find: "CORE", replace: "X" }])
    expect(r.ok).toBe(false)
    expect(r.error).toContain("多次")
  })

  test("all:true 替换所有出现", () => {
    const r = applyRuleEdit(RULE, [{ find: "CORE", replace: "X", all: true }])
    expect(r.ok).toBe(true)
    expect(r.text).not.toContain("CORE")
  })

  test("找不到内容就报错", () => {
    const r = applyRuleEdit(RULE, [{ find: "根本不存在的一句", replace: "x" }])
    expect(r.ok).toBe(false)
    expect(r.error).toContain("没找到")
  })

  test("append 追加到末尾并补空行", () => {
    const r = applyRuleEdit(RULE, [], "- 新加的一条。")
    expect(r.ok).toBe(true)
    expect(r.text).toContain("- 不写套话。\n\n- 新加的一条。\n")
    expect(r.text!.startsWith("---\nid: CORE")).toBe(true)
  })

  test("内容没变就报错", () => {
    expect(applyRuleEdit(RULE, []).ok).toBe(false)
    expect(applyRuleEdit(RULE, [{ find: "我", replace: "我" }]).ok).toBe(false)
  })

  test("守卫：改完 frontmatter 的 --- 不在行首就放弃", () => {
    const r = applyRuleEdit(RULE, [{ find: "---\nid: CORE", replace: "\n---\nid: CORE" }])
    expect(r.ok).toBe(false)
    expect(r.error).toContain("行首")
  })

  test("守卫：frontmatter 字段变少就放弃", () => {
    const r = applyRuleEdit(RULE, [
      { find: "id: CORE\ntitle: CORE\nspace: yuan\ntags: yuan,core\nkind: core", replace: "id: CORE" },
    ])
    expect(r.ok).toBe(false)
    expect(r.error).toContain("字段")
  })

  test("输入带 BOM 时先剥掉再改，结果不带 BOM", () => {
    const r = applyRuleEdit("\ufeff" + RULE, [{ find: "不写套话。", replace: "改过了。" }])
    expect(r.ok).toBe(true)
    expect(r.text!.startsWith("---\n")).toBe(true)
    expect(r.text).toContain("改过了")
  })
})
