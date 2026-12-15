import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { loadAgentRegistry, parseAgentMarkdown } from "../src"

describe("agent definitions", () => {
  test("parses frontmatter and prompt", () => {
    const definition = parseAgentMarkdown(
      [
        "---",
        "name: build",
        "description: writes code",
        "mode: primary",
        "model: gpt-4",
        "tools: read_file, patch",
        "---",
        "You build things.",
      ].join("\n"),
    )
    expect(definition).toMatchObject({
      name: "build",
      description: "writes code",
      mode: "primary",
      model: "gpt-4",
      tools: ["read_file", "patch"],
      prompt: "You build things.",
    })
  })

  test("falls back to filename and primary mode", () => {
    const definition = parseAgentMarkdown("just a prompt", "explore")
    expect(definition.name).toBe("explore")
    expect(definition.mode).toBe("primary")
    expect(definition.prompt).toBe("just a prompt")
  })

  test("loads markdown agents from a directory", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-agents-"))
    try {
      mkdirSync(join(root, "agents"), { recursive: true })
      writeFileSync(join(root, "agents", "plan.md"), "---\nmode: primary\n---\nPlan first.")
      writeFileSync(join(root, "agents", "explore.md"), "---\nmode: subagent\n---\nExplore.")
      writeFileSync(join(root, "agents", "notes.txt"), "ignored")

      const registry = await loadAgentRegistry(join(root, "agents"))
      expect(registry.list()).toHaveLength(2)
      expect(registry.get("explore")?.mode).toBe("subagent")
      expect(registry.list("primary").map((a) => a.name)).toEqual(["plan"])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("missing directory yields an empty registry", async () => {
    const registry = await loadAgentRegistry(join(tmpdir(), "yuan-missing-agents-dir"))
    expect(registry.list()).toHaveLength(0)
  })
})
