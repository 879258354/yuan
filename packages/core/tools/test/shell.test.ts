import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { runShell, runShellSync } from "../src/shell"

describe("shared shell runner", () => {
  test("async runner returns exit code and output", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-shell-"))
    try {
      const r = await runShell("echo hello", { cwd: root, timeoutMs: 10000 })
      expect(r.code).toBe(0)
      expect(r.stdout.trim()).toBe("hello")
      expect(r.timedOut).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("sync runner returns exit code and output", () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-shell-"))
    try {
      const r = runShellSync("echo hello", { cwd: root, timeoutMs: 10000 })
      expect(r.code).toBe(0)
      expect(r.stdout.trim()).toBe("hello")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("does not hang when a detached child keeps the output handle", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-shell-"))
    try {
      const command = process.platform === "win32"
        ? 'cd /d %TEMP% & start "" /b ping -n 30 127.0.0.1 & echo done'
        : "cd /tmp; sleep 30 & echo done"
      const started = Date.now()
      const r = await runShell(command, { cwd: root, timeoutMs: 10000 })
      expect(Date.now() - started).toBeLessThan(10000)
      expect(r.code).toBe(0)
      expect(r.stdout).toContain("done")

      const started2 = Date.now()
      const r2 = runShellSync(command, { cwd: root, timeoutMs: 10000 })
      expect(Date.now() - started2).toBeLessThan(10000)
      expect(r2.code).toBe(0)
      expect(r2.stdout).toContain("done")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
