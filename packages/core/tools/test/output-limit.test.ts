import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { executeKernelTool } from "../src/kernel-tools"

describe("tool output limits", () => {
  test("read returns the full file by default (no 8000-char cut)", async () => {
    const root = mkdtempSync(join(tmpdir(), "yuan-limit-"))
    try {
      const body = Array.from({ length: 600 }, (_, i) => `line ${i} ${"x".repeat(30)}`).join("\n")
      writeFileSync(join(root, "big.txt"), body)
      const out = await executeKernelTool("read", { path: "big.txt" }, { projectRoot: root })
      expect(out.length).toBeGreaterThan(8000)
      expect(out).toContain("line 599")
      expect(out).not.toContain("已截断")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
