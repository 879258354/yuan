import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { SkillManager } from "../src/skill"

describe("SkillManager frontmatter", () => {
  test("parses YAML block scalar description (> folded) instead of the raw marker", () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-skill-"))
    try {
      const dir = join(root, "website-developer")
      mkdirSync(dir, { recursive: true })
      writeFileSync(
        join(dir, "SKILL.md"),
        [
          "---",
          "name: website-developer",
          "description: >",
          "  当用户想要创建、设计或迭代专业网页网站项目时使用。",
          "  覆盖需求分析、结构搭建、样式设计与代码校验。",
          "",
          "  第二段：触发关键词 官网、网站设计。",
          "---",
          "",
          "# 网站开发助手",
          "正文。",
          "",
        ].join("\n"),
      )
      const manager = new SkillManager()
      manager.configure(root, join(root, "skills.json"))
      const skill = manager.all().find((s) => s.name === "website-developer")
      expect(skill).toBeTruthy()
      expect(skill!.description).toContain("创建、设计或迭代专业网页网站项目")
      expect(skill!.description).not.toBe(">")
      expect(skill!.description).toContain("第二段")
      // 折叠标量：同一段内的换行折成空格，空行保留为分段
      expect(skill!.description).toContain("覆盖需求分析、结构搭建、样式设计与代码校验。")
      expect(skill!.content).toContain("网站开发助手")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("parses literal block scalar (|) without leaking the marker", () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-skill-"))
    try {
      const dir = join(root, "lit")
      mkdirSync(dir, { recursive: true })
      writeFileSync(
        join(dir, "SKILL.md"),
        ["---", "name: lit", "description: |", "  第一行", "  第二行", "---", "", "body"].join("\n"),
      )
      const manager = new SkillManager()
      manager.configure(root)
      const skill = manager.all().find((s) => s.name === "lit")
      expect(skill!.description).toContain("第一行")
      expect(skill!.description).toContain("第二行")
      expect(skill!.description).not.toBe("|")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("enabled skill shows up in guidance", () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-skill-"))
    try {
      const dir = join(root, "on-skill")
      mkdirSync(dir, { recursive: true })
      writeFileSync(
        join(dir, "SKILL.md"),
        ["---", "name: on-skill", "description: 一个启用的技能", "---", "", "body"].join("\n"),
      )
      const enabledPath = join(root, "skills.json")
      const manager = new SkillManager()
      manager.configure(root, enabledPath)
      expect(manager.guidance()).toContain("No skills are currently available.")
      manager.setEnabled(["on-skill"])
      expect(manager.guidance()).toContain("on-skill")
      expect(manager.isEnabled("on-skill")).toBe(true)
      // 写盘后重新读也生效
      const again = new SkillManager()
      again.configure(root, enabledPath)
      expect(again.isEnabled("on-skill")).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
