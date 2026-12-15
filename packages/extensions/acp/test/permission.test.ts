import { describe, expect, test } from "bun:test"
import { decidePermission, isReadOnlyRequest } from "../src/permission"

const OPTS = [
  { optionId: "once", kind: "allow_once" },
  { optionId: "always", kind: "allow_always" },
  { optionId: "reject", kind: "reject_once" },
]

describe("acp/permission", () => {
  test("rawInput 带 command / content 的算写，只带路径的算读", () => {
    expect(isReadOnlyRequest({ rawInput: { filepath: "a/b.md", parentDir: "a" } })).toBe(true)
    expect(isReadOnlyRequest({ rawInput: { filePath: "a/b.md", content: "x" } })).toBe(false)
    expect(isReadOnlyRequest({ rawInput: { command: "echo hi" } })).toBe(false)
    expect(isReadOnlyRequest({ rawInput: { filePath: "a", oldString: "x", newString: "y" } })).toBe(false)
    // 拿不到 rawInput 一律当写（只读档宁可挡错）
    expect(isReadOnlyRequest(undefined)).toBe(false)
    expect(isReadOnlyRequest({ title: "某个目录" })).toBe(false)
    expect(isReadOnlyRequest({ rawInput: {} })).toBe(false)
  })

  // opencode 的 write 权限请求 rawInput 跟 read 一模一样（只有 filepath/parentDir），
  // 必须靠权限请求前那条 tool-update 的工具名分辨读写
  test("工具名优先：write/bash 算写，read/list 算读", () => {
    const same = { rawInput: { filepath: "a/b.md", parentDir: "a" } }
    expect(isReadOnlyRequest(same, "read")).toBe(true)
    expect(isReadOnlyRequest(same, "write")).toBe(false)
    expect(isReadOnlyRequest(same, "bash")).toBe(false)
    expect(isReadOnlyRequest(same, "edit")).toBe(false)
    expect(isReadOnlyRequest(same, "list_dir")).toBe(true)
    // 认不出的名字才回退去看 rawInput
    expect(isReadOnlyRequest(same, "")).toBe(true)
    expect(isReadOnlyRequest({ rawInput: { command: "x" } }, "")).toBe(false)
  })

  test("完全信任：一律放行", () => {
    expect(decidePermission("trust", { rawInput: { command: "rm -rf /" } }, OPTS)).toMatchObject({
      action: "allow",
      optionId: "once",
    })
  })

  test("只读档：读放行、写挡回", () => {
    expect(decidePermission("readonly", { rawInput: { filepath: "a/b.md" } }, OPTS).action).toBe("allow")
    const denied = decidePermission("readonly", { rawInput: { command: "echo hi" } }, OPTS)
    expect(denied.action).toBe("reject")
    expect(denied.optionId).toBe("reject")
  })

  test("只读档：报文一样时按工具名挡回 write", () => {
    const same = { rawInput: { filepath: "a/b.md", parentDir: "a" } }
    expect(decidePermission("readonly", same, OPTS, "read").action).toBe("allow")
    const denied = decidePermission("readonly", same, OPTS, "write")
    expect(denied.action).toBe("reject")
    expect(denied.reason).toContain("只读档")
  })

  test("没有 allow 选项只能拒", () => {
    const d = decidePermission("trust", undefined, [{ optionId: "reject", kind: "reject_once" }])
    expect(d.action).toBe("reject")
    expect(d.optionId).toBeNull()
  })
})
