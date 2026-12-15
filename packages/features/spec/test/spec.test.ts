import { expect, test } from "bun:test"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"
import { saveSpec } from "../src/spec"

function withTempRoot(run: (root: string) => void) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yuan-spec-"))
  try {
    run(root)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

test("saveSpec infers a missing name from the document heading", () => {
  withTempRoot((root) => {
    const spec = saveSpec(root, "  ", "# 需求文档：屏幕捕捉\n\n验收标准", "")

    expect(spec.name).toBe("屏幕捕捉")
    expect(spec.slug).toBe("屏幕捕捉")
    expect(spec.requirements).toContain("# 需求文档：屏幕捕捉")
  })
})

test("saveSpec uses a default name when the documents have no heading", () => {
  withTempRoot((root) => {
    const spec = saveSpec(root, undefined, "验收标准", "")

    expect(spec.name).toBe("项目需求规格")
    expect(spec.slug).toBe("项目需求规格")
    expect(spec.requirements).toContain("# 需求文档：项目需求规格")
  })
})
