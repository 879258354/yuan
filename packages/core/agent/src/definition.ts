import { promises as fs } from "fs"
import * as path from "path"

export type AgentMode = "primary" | "subagent"

export interface AgentDefinition {
  name: string
  description: string
  mode: AgentMode
  model?: string
  tools?: string[]
  prompt: string
  file?: string
}

function parseFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  if (!text.startsWith("---")) return { meta: {}, body: text }
  const end = text.indexOf("\n---", 3)
  if (end === -1) return { meta: {}, body: text }
  const raw = text.slice(3, end).trim()
  const meta: Record<string, string> = {}
  const lines = raw.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim() || /^\s/.test(line)) continue
    const index = line.indexOf(":")
    if (index === -1) continue
    const key = line.slice(0, index).trim()
    let value = line.slice(index + 1).trim()
    // YAML 块标量（`> / |`）：缩进行属于这个值，别把 ">" 当值。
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
      value = block[1] === "|"
        ? collected.join("\n").replace(/\n+$/, "")
        : collected.join(" ").replace(/\s+/g, " ").trim()
    } else {
      value = value.replace(/^["']|["']$/g, "")
    }
    if (key) meta[key] = value
  }
  return { meta, body: text.slice(end + 4).replace(/^\r?\n/, "") }
}

export function parseAgentMarkdown(text: string, fallbackName = "agent"): AgentDefinition {
  const { meta, body } = parseFrontmatter(text)
  const tools = meta.tools
    ? meta.tools.split(",").map((tool) => tool.trim()).filter(Boolean)
    : undefined
  return {
    name: meta.name || fallbackName,
    description: meta.description || "",
    mode: meta.mode === "subagent" ? "subagent" : "primary",
    model: meta.model || undefined,
    tools,
    prompt: body.trim(),
  }
}

export class AgentRegistry {
  private agents = new Map<string, AgentDefinition>()

  constructor(definitions: AgentDefinition[] = []) {
    for (const definition of definitions) this.agents.set(definition.name, definition)
  }

  register(definition: AgentDefinition): void {
    this.agents.set(definition.name, definition)
  }

  get(name: string): AgentDefinition | undefined {
    return this.agents.get(name)
  }

  list(mode?: AgentMode): AgentDefinition[] {
    const all = [...this.agents.values()]
    return mode ? all.filter((agent) => agent.mode === mode) : all
  }
}

export async function loadAgentRegistry(dir: string): Promise<AgentRegistry> {
  const registry = new AgentRegistry()
  let entries: string[]
  try {
    entries = await fs.readdir(dir)
  } catch {
    return registry
  }

  for (const entry of entries) {
    if (!entry.endsWith(".md")) continue
    const file = path.join(dir, entry)
    const text = await fs.readFile(file, "utf8")
    const definition = parseAgentMarkdown(text, entry.slice(0, -3))
    definition.file = file
    registry.register(definition)
  }
  return registry
}
