// Spec-driven workflow, ported from MonkeyCode's requirements.md / design.md idea.
// Each feature gets a folder under <workRoot>/.yuan/specs/<slug>/ with two documents:
// requirements.md (user stories + EARS acceptance criteria) and design.md.
import * as fs from "fs"
import * as path from "path"

export interface SpecDoc {
  name: string
  slug: string
  dir: string
  requirementsPath: string
  designPath: string
  requirements: string
  design: string
}

export interface SpecSummary {
  slug: string
  name: string
  updatedAt: string
  requirementsPath: string
  designPath: string
}

function slugify(name: string): string {
  const s = String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/[^a-z0-9\u4e00-\u9fa5-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
  return (s || "spec").slice(0, 60)
}

function safeSlug(slug: string): string {
  return path.basename(String(slug || "")).replace(/\.\./g, "")
}

export function specRoot(workRoot: string): string {
  return path.join(workRoot, ".yuan", "specs")
}

function withHeading(content: string, heading: string): string {
  const body = String(content || "").replace(/\r\n/g, "\n").trim()
  if (!body) return ""
  return body.startsWith("#") ? body : `# ${heading}\n\n${body}`
}

export function saveSpec(workRoot: string, name: string | undefined, requirements: string, design: string): SpecDoc {
  const rawRequirements = String(requirements || "").trim()
  const rawDesign = String(design || "").trim()
  const heading = rawRequirements.match(/^#\s+(.+)$/m)?.[1] || rawDesign.match(/^#\s+(.+)$/m)?.[1]
  const specName = String(name || "").trim() || heading?.replace(/^(?:需求|设计)文档[：:]\s*/, "").trim() || "项目需求规格"
  const root = specRoot(workRoot)
  const slug = slugify(specName)
  const dir = path.join(root, slug)
  fs.mkdirSync(dir, { recursive: true })
  const requirementsPath = path.join(dir, "requirements.md")
  const designPath = path.join(dir, "design.md")
  const req = withHeading(rawRequirements, `需求文档：${specName}`)
  const des = withHeading(rawDesign, `设计文档：${specName}`)
  fs.writeFileSync(requirementsPath, req, "utf-8")
  fs.writeFileSync(designPath, des, "utf-8")
  return { name: specName, slug, dir, requirementsPath, designPath, requirements: req, design: des }
}

export function listSpecs(workRoot: string): SpecSummary[] {
  const root = specRoot(workRoot)
  if (!fs.existsSync(root)) return []
  const out: SpecSummary[] = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = path.join(root, entry.name)
    const requirementsPath = path.join(dir, "requirements.md")
    const designPath = path.join(dir, "design.md")
    let name = entry.name
    let updatedAt = ""
    try {
      const req = fs.readFileSync(requirementsPath, "utf-8")
      const first = req.split("\n").find((l) => l.startsWith("# "))
      if (first) name = first.replace(/^#\s*/, "").trim()
      updatedAt = fs.statSync(requirementsPath).mtime.toISOString()
    } catch {
      try { updatedAt = fs.statSync(dir).mtime.toISOString() } catch {}
    }
    out.push({ slug: entry.name, name, updatedAt, requirementsPath, designPath })
  }
  return out.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
}

export function readSpec(workRoot: string, slug: string): SpecDoc | null {
  const clean = safeSlug(slug)
  if (!clean) return null
  const dir = path.join(specRoot(workRoot), clean)
  const requirementsPath = path.join(dir, "requirements.md")
  const designPath = path.join(dir, "design.md")
  if (!fs.existsSync(requirementsPath) && !fs.existsSync(designPath)) return null
  const requirements = fs.existsSync(requirementsPath) ? fs.readFileSync(requirementsPath, "utf-8") : ""
  const design = fs.existsSync(designPath) ? fs.readFileSync(designPath, "utf-8") : ""
  return { name: clean, slug: clean, dir, requirementsPath, designPath, requirements, design }
}
