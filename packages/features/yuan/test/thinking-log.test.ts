import { describe, expect, test } from "bun:test"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { readTailLines } from "../src/yuan"

describe("thinking.log 尾部读取", () => {
  test("大文件只读尾部，丢掉被截断的第一行", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "yuan-tail-"))
    const file = path.join(root, "thinking.log")
    try {
      const lines: string[] = []
      for (let i = 0; i < 2000; i++) lines.push(JSON.stringify({ at: i, prompt: `第 ${i} 条`, pad: "x".repeat(40) }))
      fs.writeFileSync(file, lines.join("\n") + "\n", "utf-8")

      const tail = readTailLines(file, 4096)
      expect(tail.length).toBeGreaterThan(0)
      expect(tail.length).toBeLessThan(2000)
      // 最后一行必须完整、可解析
      const last = JSON.parse(tail[tail.length - 1])
      expect(last.at).toBe(1999)
      // 第一行不能是被截断的半截 JSON
      expect(() => JSON.parse(tail[0])).not.toThrow()
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test("小文件整份读；空文件返回空", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "yuan-tail-"))
    const file = path.join(root, "thinking.log")
    try {
      fs.writeFileSync(file, '{"at":1}\n{"at":2}\n', "utf-8")
      expect(readTailLines(file, 4096).length).toBe(2)
      fs.writeFileSync(file, "", "utf-8")
      expect(readTailLines(file, 4096)).toEqual([])
      expect(readTailLines(path.join(root, "nope.log"))).toEqual([])
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
