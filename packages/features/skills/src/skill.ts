// 元 Skill System - 参考 opencode 的发现/引导/加载模型重写
// 来源：skills/、.yuan/skills/、~/.yuan/skills/，并兼容 .claude/skills 与 .agents/skills
// 每个技能是 <name>/SKILL.md，也兼容根目录单文件 <name>.md

import * as fs from "fs"
import * as os from "os"
import * as path from "path"

export interface SkillInfo {
  name: string
  description: string
  location: string
  content: string
  dir: string
}

export interface SkillMetadata {
  name: string
  description: string
  version?: string
  author?: string
  path: string
  enabled?: boolean
}

export interface SkillDetail extends SkillMetadata {
  content: string
  files: string[]
}

export interface SkillInput {
  name: string
  description: string
  content: string
  version?: string
  author?: string
}

function cleanName(name: string): string {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 60)
}

function parseFrontmatter(text: string): { data: Record<string, string>; content: string } {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) return { data: {}, content: text }
  const data: Record<string, string> = {}
  const lines = match[1].split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim() || /^\s/.test(line)) continue
    const c = line.indexOf(":")
    if (c <= 0) continue
    const key = line.slice(0, c).trim()
    let value = line.slice(c + 1).trim()
    // YAML 块标量：`description: >`（折叠）或 `description: |`（保留换行），
    // 后续缩进行都属于这个值。skillhub 导出的技能常用这种写法，
    // 旧解析器会把 ">" 当成描述、正文全部丢掉。
    const block = value.match(/^([>|])([+-]?\d*)?$/)
    if (block) {
      const collected: string[] = []
      let j = i + 1
      for (; j < lines.length; j++) {
        const next = lines[j]
        if (next.trim() && !/^\s/.test(next)) break
        collected.push(next.replace(/^\s+/, ""))
      }
      i = j - 1
      if (block[1] === "|") {
        value = collected.join("\n").replace(/\n+$/, "")
      } else {
        value = collected
          .join("\n")
          .split(/\n\s*\n/)
          .map((para) => para.replace(/\s*\n\s*/g, " ").trim())
          .filter(Boolean)
          .join("\n")
      }
    } else {
      value = value.replace(/^["']|["']$/g, "")
    }
    if (key) data[key] = value
  }
  return { data, content: match[2] }
}

function firstParagraph(content: string): string {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("```") && !line.startsWith("<!--"))
  return (lines[0] || "").slice(0, 300)
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "coverage", ".next", ".yuan-runtime"])

function walk(dir: string, out: string[], depth = 0): void {
  if (depth > 6) return
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walk(full, out, depth + 1)
    } else if (entry.isFile() && entry.name.toLowerCase() === "skill.md") {
      out.push(full)
    }
  }
}

export class SkillManager {
  private roots: string[] = []
  private cache: SkillInfo[] = []
  private cachedAt = 0
  private cacheTtlMs = 5_000
  private enabledPath = ""
  private enabled: Set<string> = new Set()

  configure(roots: string[] | string, enabledPath?: string): void {
    this.roots = Array.isArray(roots) ? roots : [roots]
    this.enabledPath = enabledPath || ""
    this.loadEnabled()
    this.invalidate()
  }

  private loadEnabled(): void {
    this.enabled = new Set()
    if (!this.enabledPath) return
    try {
      const data = JSON.parse(fs.readFileSync(this.enabledPath, "utf8"))
      const list = Array.isArray(data?.enabled) ? data.enabled : []
      this.enabled = new Set(list.map(String))
    } catch {}
  }

  isEnabled(name: string): boolean {
    // 未配置启用文件（如 TUI 入口）时保持全部可用
    if (!this.enabledPath) return true
    return this.enabled.has(name)
  }

  setEnabled(names: string[]): string[] {
    const list = Array.from(new Set((names || []).map(String).filter(Boolean)))
    this.enabled = new Set(list)
    if (this.enabledPath) {
      fs.mkdirSync(path.dirname(this.enabledPath), { recursive: true })
      fs.writeFileSync(this.enabledPath, JSON.stringify({ enabled: list }, null, 2) + "\n", "utf8")
    }
    return list
  }

  enabledNames(): string[] {
    return Array.from(this.enabled)
  }

  invalidate(): void {
    this.cachedAt = 0
  }

  sources(): string[] {
    return [...this.roots]
  }

  discover(force = false): SkillInfo[] {
    if (!force && Date.now() - this.cachedAt < this.cacheTtlMs) return this.cache
    const found: SkillInfo[] = []
    const seen = new Set<string>()

    for (const root of this.roots) {
      if (!fs.existsSync(root)) continue
      const files: string[] = []
      walk(root, files)

      for (const file of files.sort()) {
        try {
          const text = fs.readFileSync(file, "utf8")
          const { data, content } = parseFrontmatter(text)
          const dir = path.dirname(file)
          const name = String(data.name || (path.resolve(dir) === path.resolve(root) ? path.basename(file, ".md") : path.basename(dir))).trim()
          if (!name || seen.has(name)) continue
          const description = String(data.description || firstParagraph(content)).replace(/\s+/g, " ").trim()
          if (!description) continue
          seen.add(name)
          found.push({ name, description, location: file, content, dir })
        } catch {}
      }

      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue
        if (entry.name.toLowerCase() === "readme.md") continue
        const file = path.join(root, entry.name)
        try {
          const text = fs.readFileSync(file, "utf8")
          const { data, content } = parseFrontmatter(text)
          const name = String(data.name || path.basename(entry.name, ".md")).trim()
          if (!name || seen.has(name)) continue
          const description = String(data.description || firstParagraph(content)).replace(/\s+/g, " ").trim()
          if (!description) continue
          seen.add(name)
          found.push({ name, description, location: file, content, dir: root })
        } catch {}
      }
    }

    this.cache = found
    this.cachedAt = Date.now()
    return found
  }

  all(): SkillInfo[] {
    return this.discover()
  }

  get(name: string): SkillInfo | undefined {
    return this.discover().find((skill) => skill.name === name)
  }

  require(name: string): SkillInfo {
    const skill = this.get(name)
    if (skill) return skill
    const available = this.all().map((s) => s.name).join(", ") || "none"
    throw new Error(`Skill "${name}" not found. Available skills: ${available}`)
  }

  listSkills(): SkillMetadata[] {
    return this.discover().map((skill) => ({
      name: skill.name,
      description: skill.description,
      path: skill.location,
      enabled: this.isEnabled(skill.name),
    }))
  }

  getSkillContent(name: string): string | undefined {
    return this.get(name)?.content
  }

  loadSkills(): SkillMetadata[] {
    this.invalidate()
    return this.listSkills()
  }

  detail(name: string): SkillDetail | null {
    const skill = this.get(name)
    if (!skill) return null
    let files: string[] = []
    try {
      files = fs
        .readdirSync(skill.dir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.toLowerCase() !== "skill.md")
        .map((entry) => entry.name)
    } catch {}
    return { name: skill.name, description: skill.description, path: skill.location, content: skill.content, files }
  }

  // 与 opencode 的 skill 工具输出保持一致：正文 + 基目录 + 文件取样
  load(name: string): string {
    const skill = this.require(name)
    if (!this.isEnabled(skill.name)) {
      throw new Error(`Skill "${skill.name}" is not enabled. Enable it from the skill picker first.`)
    }
    let files: string[] = []
    try {
      files = fs
        .readdirSync(skill.dir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.toLowerCase() !== "skill.md")
        .slice(0, 10)
        .map((entry) => path.join(skill.dir, entry.name))
    } catch {}
    return [
      `<skill_content name="${skill.name}">`,
      `# Skill: ${skill.name}`,
      "",
      skill.content.trim(),
      "",
      `Base directory for this skill: ${skill.dir}`,
      "Relative paths in this skill (e.g., scripts/, reference/) are relative to this base directory.",
      "",
      "<skill_files>",
      files.map((file) => `<file>${file}</file>`).join("\n"),
      "</skill_files>",
      "</skill_content>",
    ].join("\n")
  }

  // 与 opencode 的 guidance 输出保持一致；只列启用的技能，描述截断以节省常驻 token
  guidance(): string {
    const skills = this.all()
      .filter((skill) => this.isEnabled(skill.name))
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
    return [
      "Skills provide specialized instructions and workflows for specific tasks.",
      "Use the skill tool to load a skill when a task matches its description.",
      ...(skills.length === 0
        ? ["No skills are currently available."]
        : [
            "<available_skills>",
            ...skills.flatMap((skill) => [
              "  <skill>",
              `    <name>${skill.name}</name>`,
              `    <description>${skill.description.replace(/\s+/g, " ").slice(0, 140)}</description>`,
              "  </skill>",
            ]),
            "</available_skills>",
          ]),
    ].join("\n")
  }

  // 兼容旧调用
  promptSection(): string {
    return this.all().length ? "\n" + this.guidance() + "\n" : ""
  }

  create(input: SkillInput): { ok: boolean; error?: string; name?: string } {
    const name = String(input.name || "").trim()
    const description = String(input.description || "").trim()
    const content = String(input.content || "").trim()
    if (!name) return { ok: false, error: "技能名不能为空" }
    if (!description) return { ok: false, error: "描述不能为空" }
    if (!content) return { ok: false, error: "内容不能为空" }
    const slug = cleanName(name)
    if (!slug) return { ok: false, error: "技能名不合法" }
    const root = this.roots[0]
    if (!root) return { ok: false, error: "未配置技能目录" }
    const dir = path.join(root, slug)
    if (fs.existsSync(dir) || this.get(name)) return { ok: false, error: "同名技能已存在" }

    fs.mkdirSync(dir, { recursive: true })
    const text = [
      "---",
      `name: ${name}`,
      `description: ${description}`,
      ...(input.version ? [`version: ${input.version}`] : []),
      ...(input.author ? [`author: ${input.author}`] : []),
      "---",
      "",
      content,
      "",
    ].join("\n")
    fs.writeFileSync(path.join(dir, "SKILL.md"), text, "utf8")
    this.invalidate()
    return { ok: true, name }
  }

  installFromMarkdown(text: string, fallbackName: string): { ok: boolean; error?: string; name?: string } {
    const { data, content } = parseFrontmatter(text)
    const name = String(data.name || fallbackName || "").trim()
    const description = String(data.description || firstParagraph(content)).trim()
    if (!name) return { ok: false, error: "无法确定技能名（缺少 frontmatter name）" }
    if (!description) return { ok: false, error: "缺少 description" }
    return this.create({ name, description, content: content.trim(), version: data.version, author: data.author })
  }

  remove(name: string): boolean {
    const skill = this.get(name)
    if (!skill) return false
    try {
      if (path.basename(skill.location).toLowerCase() === "skill.md") {
        fs.rmSync(skill.dir, { recursive: true, force: true })
      } else {
        fs.unlinkSync(skill.location)
      }
    } catch {
      return false
    }
    if (this.enabled.delete(name)) this.setEnabled(Array.from(this.enabled))
    this.invalidate()
    return true
  }

  // 拉取 opencode 格式的技能库：<url>/index.json -> { skills: [{ name, files, version }] }
  async installFromIndex(url: string): Promise<{ ok: boolean; error?: string; installed: string[] }> {
    const base = url.endsWith("/") ? url : `${url}/`
    const indexUrl = new URL("index.json", base).href
    const res = await fetch(indexUrl)
    if (!res.ok) return { ok: false, error: `拉取索引失败: HTTP ${res.status}`, installed: [] }
    const data: any = await res.json()
    const list = Array.isArray(data?.skills) ? data.skills : []
    const root = this.roots[this.roots.length - 1] || this.roots[0]
    if (!root) return { ok: false, error: "未配置技能目录", installed: [] }
    fs.mkdirSync(root, { recursive: true })

    const installed: string[] = []
    for (const item of list) {
      const name = String(item?.name || "").trim()
      const files: string[] = Array.isArray(item?.files) ? item.files.map(String) : []
      if (!name || !files.includes("SKILL.md")) continue
      const dir = path.join(root, cleanName(name))
      const host = base.slice(0, -1)
      try {
        fs.mkdirSync(dir, { recursive: true })
        let ok = true
        for (const file of files) {
          const fileUrl = new URL(file, `${host}/${name}/`).href
          const fileRes = await fetch(fileUrl)
          if (!fileRes.ok) {
            ok = false
            break
          }
          const target = path.join(dir, file)
          fs.mkdirSync(path.dirname(target), { recursive: true })
          fs.writeFileSync(target, Buffer.from(await fileRes.arrayBuffer()))
        }
        if (!ok) {
          fs.rmSync(dir, { recursive: true, force: true })
          continue
        }
        installed.push(name)
      } catch {
        try {
          fs.rmSync(dir, { recursive: true, force: true })
        } catch {}
      }
    }
    this.invalidate()
    return { ok: installed.length > 0, installed, error: installed.length ? undefined : "没有安装任何技能" }
  }
}

export const skillManager = new SkillManager()

export function defaultSkillRoots(projectRoot: string): string[] {
  return [
    path.join(projectRoot, "skills"),
    path.join(projectRoot, ".yuan", "skills"),
    path.join(os.homedir(), ".yuan", "skills"),
    path.join(projectRoot, ".claude", "skills"),
    path.join(os.homedir(), ".claude", "skills"),
  ]
}
