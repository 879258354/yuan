import { describe, expect, test } from "bun:test"
import { PermissionManager } from "../src"

describe("PermissionManager", () => {
  test("last matching rule wins", () => {
    const manager = new PermissionManager({
      rules: [
        { tool: "*", effect: "allow" },
        { tool: "bash", pattern: "rm *", effect: "deny" },
        { tool: "bash", pattern: "git *", effect: "allow" },
      ],
      defaultEffect: "ask",
    })

    expect(manager.check({ tool: "read_file", pattern: "/tmp/a" })).toBe("allow")
    expect(manager.check({ tool: "bash", pattern: "rm -rf /" })).toBe("deny")
    expect(manager.check({ tool: "bash", pattern: "git status" })).toBe("allow")
    expect(manager.check({ tool: "bash", pattern: "npm install" })).toBe("allow")
  })

  test("asks when no rule matches", async () => {
    let asked = 0
    const manager = new PermissionManager({
      rules: [{ tool: "bash", pattern: "ls*", effect: "allow" }],
      defaultEffect: "ask",
      ask: async () => {
        asked++
        return true
      },
    })

    expect((await manager.authorize({ tool: "write_file", pattern: "a.txt" })).allowed).toBe(true)
    expect(asked).toBe(1)
  })

  test("denies when ask handler rejects or is missing", async () => {
    const withReject = new PermissionManager({
      rules: [],
      ask: async () => false,
    })
    expect((await withReject.authorize({ tool: "bash" })).allowed).toBe(false)

    const noHandler = new PermissionManager({ rules: [] })
    expect((await noHandler.authorize({ tool: "bash" })).allowed).toBe(false)
  })

  test("matches file paths by wildcard and basename", () => {
    const manager = new PermissionManager({
      rules: [
        { tool: "*", effect: "allow" },
        { tool: "write_file", pattern: "*.env", effect: "deny" },
      ],
    })
    expect(manager.check({ tool: "write_file", pattern: "/project/.env" })).toBe("deny")
    expect(manager.check({ tool: "write_file", pattern: "/project/a.ts" })).toBe("allow")
  })
})
