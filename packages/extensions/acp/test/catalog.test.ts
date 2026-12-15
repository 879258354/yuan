import { describe, expect, test } from "bun:test"
import { CATALOG, catalogById, catalogEntryToConfig, listCatalog } from "../src/catalog"

describe("acp/catalog 内置目录", () => {
  test("有 14 种 agent，id 唯一", () => {
    expect(CATALOG.length).toBe(14)
    const ids = CATALOG.map((e) => e.id)
    expect(new Set(ids).size).toBe(14)
  })

  test("native 与 bridge 分类正确", () => {
    const native = CATALOG.filter((e) => e.kind === "native")
    const bridge = CATALOG.filter((e) => e.kind === "bridge")
    expect(native.length).toBe(10)
    expect(bridge.length).toBe(4)
    // bridge 的 4 种都标注不支持复用 LLM
    for (const b of bridge) expect(b.supportsReuseLLM).toBe(false)
  })

  test("opencode 支持复用 LLM，且是 opencode kind", () => {
    const oc = catalogById("opencode")
    expect(oc).not.toBeNull()
    expect(oc!.supportsReuseLLM).toBe(true)
    expect(oc!.agentKind).toBe("opencode")
    expect(oc!.args).toEqual(["acp"])
  })

  test("catalogEntryToConfig 生成可用的 agent 配置", () => {
    const oc = catalogEntryToConfig(catalogById("opencode")!)
    expect(oc).toMatchObject({ name: "opencode", command: "opencode", args: ["acp"], kind: "opencode", enabled: true })
    const claude = catalogEntryToConfig(catalogById("claude")!)
    expect(claude).toMatchObject({ name: "claude", command: "claude-agent-acp", kind: "claude", enabled: true })
  })

  test("listCatalog 返回全部带 installed 字段（本机 opencode 应可用）", () => {
    const items = listCatalog()
    expect(items.length).toBe(14)
    for (const item of items) {
      expect(typeof item.installed).toBe("boolean")
    }
    // opencode 在本机装了（项目一直在用）
    const oc = items.find((e) => e.id === "opencode")
    expect(oc!.installed).toBe(true)
    expect(oc!.resolvedPath).toBeTruthy()
  })
})
