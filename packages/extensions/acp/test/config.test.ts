import { describe, expect, test } from "bun:test"
import {
  buildOpencodeConfig,
  configDirFor,
  findCommand,
  detectAgentAuthState,
  maskKey,
  mergeConfig,
  normalizeConfig,
  normalizeSecrets,
  resolveAgentSecret,
  resolveArgv,
  type AcpAgentConfig,
} from "../src/config"

describe("acp/config 新字段", () => {
  test("normalizeConfig 保留 kind/model/configDir/timeoutMs/notes", () => {
    const cfg = normalizeConfig({
      agents: [
        { name: "oc", command: "opencode", args: ["acp"], kind: "opencode", model: "p/m", configDir: "x", timeoutMs: 5000, notes: "n", enabled: true },
      ],
    })
    expect(cfg.agents[0]).toMatchObject({ kind: "opencode", model: "p/m", configDir: "x", timeoutMs: 5000, notes: "n" })
  })

  test("kind 只认三种，乱写丢掉", () => {
    const cfg = normalizeConfig({ agents: [{ name: "a", command: "x", kind: "胡说" }] })
    expect(cfg.agents[0].kind).toBeUndefined()
  })

  test("resolveArgv：opencode 不加 --model，其他 agent 加，已有不重复", () => {
    expect(resolveArgv({ name: "a", command: "x", args: ["acp"], enabled: true, kind: "opencode", model: "p/m" })).toEqual(["acp"])
    expect(resolveArgv({ name: "a", command: "x", args: [], enabled: true, kind: "claude", model: "sonnet" })).toEqual(["--model", "sonnet"])
    expect(resolveArgv({ name: "a", command: "x", args: [], enabled: true, model: "sonnet" })).toEqual(["--model", "sonnet"])
    expect(resolveArgv({ name: "a", command: "x", args: ["--model", "old"], enabled: true, model: "new" })).toEqual(["--model", "old"])
  })

  test("maskKey 脱敏", () => {
    expect(maskKey("")).toBe("")
    expect(maskKey("sk-1234567890")).toBe("sk-1****7890")
    expect(maskKey("abc")).toBe("****")
  })

  test("buildOpencodeConfig 拆 provider/model，缺 provider 返回 null", () => {
    const cfg = buildOpencodeConfig({ provider: "longcat-25", model: "longcat-2.5", baseURL: "https://x/v1", apiKey: "sk-1" })
    expect(cfg).not.toBeNull()
    expect(cfg!.model).toBe("longcat-25/longcat-2.5")
    const provider = (cfg!.provider as any)["longcat-25"]
    expect(provider.options.baseURL).toBe("https://x/v1")
    expect(provider.options.apiKey).toBe("sk-1")
    expect(provider.models).toEqual({ "longcat-2.5": { name: "longcat-2.5" } })

    const slash = buildOpencodeConfig({ model: "p/m" })
    expect(slash!.model).toBe("p/m")

    expect(buildOpencodeConfig({ model: "只有模型没有provider" })).toBeNull()
    expect(buildOpencodeConfig({})).toBeNull()
  })

  test("configDirFor：默认在 acp/configs/<name>，支持相对与绝对", () => {
    expect(configDirFor("D:/data", { name: "oc", command: "x", args: [], enabled: true })).toBe("D:\\data\\acp\\configs\\oc")
    expect(configDirFor("D:/data", { name: "oc", command: "x", args: [], enabled: true, configDir: "mydir" })).toBe("D:\\data\\mydir")
    expect(configDirFor("D:/data", { name: "oc", command: "x", args: [], enabled: true, configDir: "E:/abs" })).toBe("E:\\abs")
  })

  test("normalizeSecrets 丢掉空条目，读不到回默认", () => {
    const s = normalizeSecrets({ agents: { oc: { provider: "p", model: "m", apiKey: "k" }, bad: {}, junk: 1 } })
    expect(Object.keys(s.agents)).toEqual(["oc"])
    expect(s.agents.oc).toEqual({ provider: "p", model: "m", apiKey: "k" })
    expect(normalizeSecrets(null).agents).toEqual({})
  })
})

describe("acp/config：外部 AI 配置状态检测（readiness 预检）", () => {
  const agent: AcpAgentConfig = { name: "opencode", command: "opencode", args: ["acp"], enabled: true, kind: "opencode" }
  const withSec = (agents: Record<string, unknown>) => ({ version: 1, agents } as any)

  test("完全没配 → none", () => {
    expect(detectAgentAuthState(agent, withSec({}))).toBe("none")
    // 有条目但三项全空也视为完全没配
    expect(detectAgentAuthState(agent, withSec({ opencode: {} }))).toBe("none")
  })

  test("只配了部分关键项 → auth_required", () => {
    // 缺 key
    expect(detectAgentAuthState(agent, withSec({ opencode: { provider: "p", model: "m" } }))).toBe("auth_required")
    // 缺 model
    expect(detectAgentAuthState(agent, withSec({ opencode: { provider: "p", apiKey: "k" } }))).toBe("auth_required")
    // 缺 provider
    expect(detectAgentAuthState(agent, withSec({ opencode: { model: "m", apiKey: "k" } }))).toBe("auth_required")
  })

  test("齐全 → ready", () => {
    const s = withSec({ opencode: { provider: "p", model: "m", baseURL: "https://x/v1", apiKey: "sk-1" } })
    expect(detectAgentAuthState(agent, s)).toBe("ready")
    // 空 key 也视为未配
    expect(detectAgentAuthState(agent, withSec({ opencode: { provider: "p", model: "m", apiKey: "" } }))).toBe("auth_required")
  })

  test("判定是纯函数，不依赖顺序与多余字段", () => {
    const s = withSec({ opencode: { provider: "p", model: "m", apiKey: "k", baseURL: "x" } })
    const a = detectAgentAuthState(agent, s)
    expect(a).toBe("ready")
    // 重复调用结果一致
    expect(detectAgentAuthState(agent, s)).toBe(a)
  })
})

describe("acp/config：复用元主 LLM（resolveAgentSecret）", () => {
  const noReuse = () => null
  const main = () => ({ provider: "", model: "ernie-5.5-flash-preview", baseURL: "https://api.example.com/v1", apiKey: "sk-main" })
  const ocLookup = (id: string) => (id === "opencode" ? { supportsReuseLLM: true } : null)
  const empty: any = { provider: "", model: "", baseURL: "", apiKey: "" }

  test("用户显式配过 → 用用户的，不覆盖", () => {
    const r = resolveAgentSecret({ provider: "p", model: "m", apiKey: "k" }, "opencode", true, ocLookup, main)
    expect(r.reused).toBe(false)
    expect(r.secret).toMatchObject({ provider: "p", model: "m", apiKey: "k" })
  })

  test("没配 + 开复用 + 支持复用 + 主配置齐 → 用主配置", () => {
    const r = resolveAgentSecret(empty, "opencode", true, ocLookup, main)
    expect(r.reused).toBe(true)
    expect(r.secret.model).toBe("ernie-5.5-flash-preview")
    expect(r.secret.baseURL).toBe("https://api.example.com/v1")
    expect(r.secret.apiKey).toBe("sk-main")
  })

  test("关复用 → 不复用", () => {
    const r = resolveAgentSecret(empty, "opencode", false, ocLookup, main)
    expect(r.reused).toBe(false)
  })

  test("不支持复用的 agent（claude 等）→ 不复用", () => {
    const r = resolveAgentSecret(empty, "claude", true, ocLookup, main)
    expect(r.reused).toBe(false)
  })

  test("主配置缺 key 或 model → 不复用", () => {
    const r = resolveAgentSecret(empty, "opencode", true, ocLookup, () => ({ provider: "", model: "", baseURL: "x", apiKey: "" }))
    expect(r.reused).toBe(false)
  })

  test("主配置读取器为 null → 不复用", () => {
    const r = resolveAgentSecret(empty, "opencode", true, ocLookup, noReuse)
    expect(r.reused).toBe(false)
  })
})

describe("acp/config", () => {
  test("坏配置退回默认，不炸", () => {
    expect(normalizeConfig(null).agents.length).toBeGreaterThan(0)
    expect(normalizeConfig({}).agents.length).toBeGreaterThan(0)
    expect(normalizeConfig({ agents: "不是数组" }).agents.length).toBeGreaterThan(0)
  })

  test("缺名字/命令的条目被丢掉", () => {
    const cfg = normalizeConfig({ agents: [{ name: "", command: "x" }, { name: "a", command: "" }, { name: "ok", command: "x", args: ["acp"] }] })
    expect(cfg.agents.map((a) => a.name)).toEqual(["ok"])
  })

  test("同名只留一条", () => {
    const cfg = normalizeConfig({ agents: [{ name: "a", command: "x" }, { name: "a", command: "y" }] })
    expect(cfg.agents.length).toBe(1)
    expect(cfg.agents[0].command).toBe("x")
  })

  test("mergeConfig 保存的覆盖默认，默认里没有的追加", () => {
    const base = normalizeConfig({ agents: [{ name: "opencode", command: "opencode", args: ["acp"] }, { name: "gemini", command: "gemini", args: ["--acp"] }] })
    const saved = normalizeConfig({ agents: [{ name: "opencode", command: "D:/bin/opencode.exe", args: ["acp"] }, { name: "mine", command: "my-agent", args: [] }] })
    const merged = mergeConfig(saved, base)
    expect(merged.agents.map((a) => a.name).sort()).toEqual(["gemini", "mine", "opencode"])
    expect(merged.agents.find((a) => a.name === "opencode")!.command).toBe("D:/bin/opencode.exe")
  })

  test("findCommand 找得到绝对路径，找不到返回 null", () => {
    expect(findCommand(process.execPath)).toBe(process.execPath)
    expect(findCommand("definitely-not-a-real-command-xyz")).toBeNull()
    expect(findCommand("")).toBeNull()
  })
})
