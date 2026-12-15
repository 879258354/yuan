import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { PermissionManager } from "../../permission/src"
import { SnapshotStore } from "../../snapshot/src"
import { executeKernelTool, listKernelTools } from "../src/kernel-tools"

function setup() {
  const root = mkdtempSync(join(tmpdir(), "yuan-tools-"))
  mkdirSync(join(root, "src"), { recursive: true })
  writeFileSync(join(root, "src", "a.ts"), "export const a = 1\n// needle\n")
  writeFileSync(join(root, "src", "b.md"), "needle in markdown\n")
  return {
    root,
    snapshots: new SnapshotStore({ root: join(root, ".yuan", "snapshots"), workdir: root }),
  }
}

describe("kernel tools", () => {
  test("registers the kernel tools", () => {
    expect(listKernelTools().map((t) => t.name).sort()).toEqual([
      "bash",
      "delete",
      "glob",
      "grep",
      "list",
      "patch",
      "question",
      "read",
      "task",
      "todo",
      "webfetch",
      "write",
    ])
  })

  test("executes extra tools supplied at runtime", async () => {
    const { root } = setup()
    try {
      const extra = [{
        name: "memory",
        description: "test tool",
        parameters: { type: "object" as const, properties: {} },
        execute: async () => "remembered",
      }]
      const out = await executeKernelTool("memory", {}, { projectRoot: root }, extra)
      expect(out).toBe("remembered")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("read returns line numbers and respects offset", async () => {
    const { root } = setup()
    try {
      const out = await executeKernelTool(
        "read",
        { path: "src/a.ts", offset: 2, limit: 1 },
        { projectRoot: root },
      )
      expect(out).toBe("2: // needle")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("write creates files and snapshots", async () => {
    const { root, snapshots } = setup()
    try {
      const out = await executeKernelTool(
        "write",
        { path: "src/new/file.ts", content: "export const x = 1\n" },
        { projectRoot: root, snapshots },
      )
      expect(out).toContain("wrote")
      expect(readFileSync(join(root, "src", "new", "file.ts"), "utf8")).toContain("x = 1")
      expect(await snapshots.list()).toHaveLength(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("list shows directories", async () => {
    const { root } = setup()
    try {
      const out = await executeKernelTool("list", { path: "." }, { projectRoot: root })
      expect(out).toContain("src/")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("bash returns exit code and output", async () => {
    const { root } = setup()
    try {
      const out = await executeKernelTool(
        "bash",
        { command: "echo hello" },
        { projectRoot: root },
      )
      expect(out).toContain("exit: 0")
      expect(out).toContain("hello")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("bash does not hang when a detached child keeps the output handle", async () => {
    const { root } = setup()
    try {
      // start / sleep 出来的后台进程会继承 stdout 句柄，shell 自己退出了管道也不关闭。
      // 旧实现会永久挂住，界面因此报「网络错误」。
      const command = process.platform === "win32"
        ? 'cd /d %TEMP% & start "" /b ping -n 30 127.0.0.1 & echo done'
        : "cd /tmp; sleep 30 & echo done"
      const started = Date.now()
      const out = await executeKernelTool(
        "bash",
        { command, timeout: 10000 },
        { projectRoot: root },
      )
      expect(Date.now() - started).toBeLessThan(15000)
      expect(out).toContain("exit: 0")
      expect(out).toContain("done")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("bash reads sub-1000 timeout as seconds, not milliseconds", async () => {
    const { root } = setup()
    try {
      // 模型常填 600 表示 600 秒；旧实现当成 600ms（再被夹到 1s）会把长任务秒掐。
      const command = process.platform === "win32"
        ? "ping -n 3 127.0.0.1 >nul & echo slow-done"
        : "sleep 2; echo slow-done"
      const started = Date.now()
      const out = await executeKernelTool(
        "bash",
        { command, timeout: 3 },
        { projectRoot: root },
      )
      expect(Date.now() - started).toBeGreaterThan(1500)
      expect(out).toContain("exit: 0")
      expect(out).toContain("slow-done")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("grep filters by include", async () => {
    const { root } = setup()
    try {
      const out = await executeKernelTool(
        "grep",
        { pattern: "needle", include: "*.ts" },
        { projectRoot: root },
      )
      expect(out).toContain("src/a.ts:2")
      expect(out).not.toContain("b.md")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("glob finds nested files", async () => {
    const { root } = setup()
    try {
      const out = await executeKernelTool("glob", { pattern: "**/*.md" }, { projectRoot: root })
      expect(out).toBe("src/b.md")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("patch writes and snapshots", async () => {
    const { root, snapshots } = setup()
    try {
      const out = await executeKernelTool(
        "patch",
        { file: "src/a.ts", oldString: "a = 1", newString: "a = 2" },
        { projectRoot: root, snapshots },
      )
      expect(out).toContain("patched")
      expect(readFileSync(join(root, "src", "a.ts"), "utf8")).toContain("a = 2")
      expect(await snapshots.list()).toHaveLength(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("todo persists per session", async () => {
    const { root } = setup()
    try {
      const written = await executeKernelTool(
        "todo",
        { action: "write", todos: [{ content: "ship", status: "in_progress" }] },
        { projectRoot: root, sessionID: "ses_1" },
      )
      expect(written).toContain("ship")
      const read = await executeKernelTool(
        "todo",
        { action: "list" },
        { projectRoot: root, sessionID: "ses_1" },
      )
      expect(read).toContain("in_progress")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("webfetch strips html and uses injected fetch", async () => {
    const { root } = setup()
    try {
      const out = await executeKernelTool(
        "webfetch",
        { url: "https://example.com" },
        {
          projectRoot: root,
          fetch: (async () =>
            new Response("<h1>Hello</h1><script>x()</script>", {
              headers: { "content-type": "text/html" },
            })) as any,
        },
      )
      expect(out).toContain("Hello")
      expect(out).not.toContain("x()")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("permission deny blocks execution", async () => {
    const { root } = setup()
    try {
      const permission = new PermissionManager({
        rules: [{ tool: "patch", effect: "deny" }],
        defaultEffect: "allow",
      })
      const out = await executeKernelTool(
        "patch",
        { file: "src/a.ts", oldString: "a = 1", newString: "a = 9" },
        { projectRoot: root, permission },
      )
      expect(out).toContain("permission denied")
      expect(readFileSync(join(root, "src", "a.ts"), "utf8")).toContain("a = 1")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("path escape is rejected", async () => {
    const { root } = setup()
    try {
      const out = await executeKernelTool(
        "patch",
        { file: "../escape.txt", oldString: "", newString: "x" },
        { projectRoot: root },
      )
      expect(out).toContain("outside project")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("outside read asks for authorization and works when approved", async () => {
    const { root } = setup()
    const outside = mkdtempSync(join(tmpdir(), "yuan-outside-"))
    try {
      writeFileSync(join(outside, "note.txt"), "outside-content\n")
      const asked: string[] = []
      const permission = new PermissionManager({
        defaultEffect: "allow",
        ask: async (req) => {
          asked.push(String(req.pattern || ""))
          return true
        },
      })
      const out = await executeKernelTool(
        "read",
        { path: join(outside, "note.txt") },
        { projectRoot: root, permission },
      )
      expect(out).toContain("outside-content")
      expect(asked).toHaveLength(1)
      expect(asked[0]).toContain("note.txt")
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })

  test("outside read is rejected when the user declines", async () => {
    const { root } = setup()
    const outside = mkdtempSync(join(tmpdir(), "yuan-outside-"))
    try {
      writeFileSync(join(outside, "note.txt"), "outside-content\n")
      const permission = new PermissionManager({
        defaultEffect: "allow",
        ask: async () => false,
      })
      const out = await executeKernelTool(
        "read",
        { path: join(outside, "note.txt") },
        { projectRoot: root, permission },
      )
      expect(out).toContain("path outside project")
      expect(out).not.toContain("outside-content")
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })

  test("outside read is rejected when nobody can authorize", async () => {
    const { root } = setup()
    const outside = mkdtempSync(join(tmpdir(), "yuan-outside-"))
    try {
      writeFileSync(join(outside, "note.txt"), "outside-content\n")
      const out = await executeKernelTool(
        "read",
        { path: join(outside, "note.txt") },
        { projectRoot: root },
      )
      expect(out).toContain("path outside project")
      expect(out).not.toContain("outside-content")
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })

  test("outside read still honors an explicit deny rule", async () => {
    const { root } = setup()
    const outside = mkdtempSync(join(tmpdir(), "yuan-outside-"))
    try {
      writeFileSync(join(outside, "note.txt"), "outside-content\n")
      const permission = new PermissionManager({
        defaultEffect: "allow",
        rules: [{ tool: "read", effect: "deny" }],
        ask: async () => true,
      })
      const out = await executeKernelTool(
        "read",
        { path: join(outside, "note.txt") },
        { projectRoot: root, permission },
      )
      expect(out).toContain("permission denied")
      expect(out).not.toContain("outside-content")
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })

  test("outside grep asks once for the directory", async () => {
    const { root } = setup()
    const outside = mkdtempSync(join(tmpdir(), "yuan-outside-"))
    try {
      writeFileSync(join(outside, "note.txt"), "needle outside\n")
      let asks = 0
      const permission = new PermissionManager({
        defaultEffect: "allow",
        ask: async () => {
          asks++
          return true
        },
      })
      const out = await executeKernelTool(
        "grep",
        { pattern: "needle", path: outside },
        { projectRoot: root, permission },
      )
      expect(out).toContain("needle outside")
      expect(asks).toBe(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })
})
