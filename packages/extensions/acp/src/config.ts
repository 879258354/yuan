/* 外部 AI（ACP agent）配置：默认值、归一化、读写。
   配置落在数据目录外的 .yuan/acp.json —— 它是「本机装了哪些 AI」，不随项目/数据目录走。
   密钥不在这里：放数据目录的 acp/secrets.json，再由元生成每个 agent 专属的配置目录
   （用 XDG_CONFIG_HOME 指过去），所以主人自己的 opencode/claude 配置一点不动。 */

import * as fs from "fs"
import * as path from "path"

/** agent 类型：决定「LLM 配置怎么落地」。opencode 走独立配置目录，generic 只透传参数。 */
export type AcpAgentKind = "opencode" | "claude" | "generic"

export interface AcpAgentConfig {
  /** 界面显示名，如 opencode */
  name: string
  /** 可执行文件，如 opencode 或绝对路径 */
  command: string
  /** 启动参数，ACP 一般就是 ["acp"] */
  args: string[]
  env?: Record<string, string>
  /** 不填则用会话工作目录 */
  cwd?: string
  enabled: boolean
  kind?: AcpAgentKind
  /** 便捷字段：认 --model 的 agent 会透传（opencode 不用，它走独立配置） */
  model?: string
  /** 专属配置目录（绝对路径，或相对数据目录）；不填则用 acp/configs/<name> */
  configDir?: string
  /** 握手超时（毫秒） */
  timeoutMs?: number
  notes?: string
}

export interface AcpConfigFile {
  version: 1
  agents: AcpAgentConfig[]
}

/* ---------------- 密钥（数据目录 acp/secrets.json） ---------------- */

export interface AcpAgentSecret {
  provider?: string
  model?: string
  baseURL?: string
  apiKey?: string
}

export interface AcpSecretsFile {
  version: 1
  agents: Record<string, AcpAgentSecret>
}

export function defaultSecretsFile(): AcpSecretsFile {
  return { version: 1, agents: {} }
}

function cleanSecret(raw: unknown): AcpAgentSecret {
  if (!raw || typeof raw !== "object") return {}
  const o = raw as Record<string, unknown>
  const out: AcpAgentSecret = {}
  for (const key of ["provider", "model", "baseURL", "apiKey"] as const) {
    const v = o[key]
    if (typeof v === "string" && v.trim()) out[key] = v.trim()
  }
  return out
}

export function normalizeSecrets(raw: unknown): AcpSecretsFile {
  const agentsRaw = (raw as Record<string, unknown> | null)?.agents
  if (!agentsRaw || typeof agentsRaw !== "object") return defaultSecretsFile()
  const agents: Record<string, AcpAgentSecret> = {}
  for (const [name, value] of Object.entries(agentsRaw as Record<string, unknown>)) {
    const clean = cleanSecret(value)
    if (Object.keys(clean).length) agents[name] = clean
  }
  return { version: 1, agents }
}

export async function loadSecrets(file: string): Promise<AcpSecretsFile> {
  try {
    return normalizeSecrets(JSON.parse(await fs.promises.readFile(file, "utf8")))
  } catch {
    return defaultSecretsFile()
  }
}

export async function saveSecrets(file: string, secrets: AcpSecretsFile): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true })
  await fs.promises.writeFile(file, JSON.stringify(secrets, null, 2) + "\n", "utf8")
}

/** 密钥脱敏，给界面用 */
export function maskKey(key: string): string {
  const s = String(key || "")
  if (!s) return ""
  if (s.length <= 8) return "****"
  return `${s.slice(0, 4)}****${s.slice(-4)}`
}

/* ---------------- 默认配置 ---------------- */

export const DEFAULT_AGENTS: AcpAgentConfig[] = [
  { name: "opencode", command: "opencode", args: ["acp"], enabled: true, kind: "opencode" },
]

export function defaultConfigFile(): AcpConfigFile {
  return { version: 1, agents: DEFAULT_AGENTS.map((a) => ({ ...a, args: [...a.args] })) }
}

const KINDS: AcpAgentKind[] = ["opencode", "claude", "generic"]

/** 判定某个 agent 是不是 opencode 类：显式 kind 或命令名是 opencode（兼容老配置没写 kind 的情况） */
export function isOpencodeAgent(agent: Pick<AcpAgentConfig, "kind" | "command">): boolean {
  if (agent.kind === "opencode") return true
  if (!agent.kind && String(agent.command || "").trim() === "opencode") return true
  return false
}

function cleanAgent(raw: unknown): AcpAgentConfig | null {
  if (!raw || typeof raw !== "object") return null
  const o = raw as Record<string, unknown>
  const name = typeof o.name === "string" ? o.name.trim() : ""
  const command = typeof o.command === "string" ? o.command.trim() : ""
  if (!name || !command) return null
  const args = Array.isArray(o.args) ? o.args.filter((a): a is string => typeof a === "string") : []
  const env =
    o.env && typeof o.env === "object"
      ? Object.fromEntries(
          Object.entries(o.env as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
        )
      : undefined
  const kindRaw = typeof o.kind === "string" ? o.kind.trim() : ""
  const timeoutRaw = Number(o.timeoutMs)
  return {
    name,
    command,
    args,
    env,
    cwd: typeof o.cwd === "string" && o.cwd.trim() ? o.cwd.trim() : undefined,
    enabled: o.enabled !== false,
    kind: (KINDS as string[]).includes(kindRaw) ? (kindRaw as AcpAgentKind) : undefined,
    model: typeof o.model === "string" && o.model.trim() ? o.model.trim() : undefined,
    configDir: typeof o.configDir === "string" && o.configDir.trim() ? o.configDir.trim() : undefined,
    timeoutMs: Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : undefined,
    notes: typeof o.notes === "string" && o.notes.trim() ? o.notes.trim() : undefined,
  }
}

/** 把读到的任意 JSON 归一成合法配置；坏条目直接丢，坏到没救就用默认。 */
export function normalizeConfig(raw: unknown): AcpConfigFile {
  if (!raw || typeof raw !== "object") return defaultConfigFile()
  const agentsRaw = (raw as Record<string, unknown>).agents
  if (!Array.isArray(agentsRaw)) return defaultConfigFile()
  const seen = new Set<string>()
  const agents: AcpAgentConfig[] = []
  for (const item of agentsRaw) {
    const agent = cleanAgent(item)
    if (!agent || seen.has(agent.name)) continue
    seen.add(agent.name)
    agents.push(agent)
  }
  if (!agents.length) return defaultConfigFile()
  return { version: 1, agents }
}

/** 已保存配置叠在默认之上：默认里的 agent 用保存的覆盖，保存里多出来的追加。 */
const DEFAULT_AGENTS_CFG = defaultConfigFile()

export function mergeConfig(saved: AcpConfigFile, base: AcpConfigFile = DEFAULT_AGENTS_CFG): AcpConfigFile {
  const byName = new Map<string, AcpAgentConfig>()
  for (const agent of base.agents) byName.set(agent.name, { ...agent, args: [...agent.args] })
  for (const agent of saved.agents) byName.set(agent.name, agent)
  return { version: 1, agents: [...byName.values()] }
}

export async function loadConfig(file: string): Promise<AcpConfigFile> {
  try {
    const text = await fs.promises.readFile(file, "utf8")
    return normalizeConfig(JSON.parse(text))
  } catch {
    return defaultConfigFile()
  }
}

export async function saveConfig(file: string, config: AcpConfigFile): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true })
  await fs.promises.writeFile(file, JSON.stringify(config, null, 2) + "\n", "utf8")
}

/** 命令在本机是否可用（用 PATH 找，找不到返回 null） */
export function findCommand(command: string): string | null {
  if (!command) return null
  if (path.isAbsolute(command)) return fs.existsSync(command) ? command : null
  try {
    const found = (Bun as any)?.which?.(command)
    if (typeof found === "string" && found) return found
  } catch {}
  const dirs = String(process.env.PATH || "").split(path.delimiter).filter(Boolean)
  for (const dir of dirs) {
    for (const ext of process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""]) {
      const full = path.join(dir, command + ext)
      try {
        if (fs.existsSync(full)) return full
      } catch {}
    }
  }
  return null
}

/* ---------------- 启动参数与独立配置 ---------------- */

/**
 * 最终启动参数。opencode 的 `acp` 子命令不认 --model（实测会打印 help 后退出），
 * 所以它的模型走独立配置；认 --model 的 agent（claude 等）才在这里追加。
 */
export function resolveArgv(agent: AcpAgentConfig): string[] {
  const argv = [...(agent.args || [])]
  const model = String(agent.model || "").trim()
  if (!model || isOpencodeAgent(agent)) return argv
  if (argv.includes("--model") || argv.includes("-m")) return argv
  return [...argv, "--model", model]
}

/** 这个 agent 的专属配置目录 */
export function configDirFor(dataDir: string, agent: AcpAgentConfig): string {
  const explicit = String(agent.configDir || "").trim()
  const base = path.isAbsolute(explicit)
    ? explicit
    : explicit
      ? path.join(dataDir, explicit)
      : path.join(dataDir, "acp", "configs", agent.name)
  return path.resolve(base)
}

/**
 * 生成一份 opencode.json（纯函数，无 IO）。
 * model 可以写 "provider/model"，也可以只写 model 再单独给 provider。
 * 没有 provider 生成不了，返回 null。
 */
export function buildOpencodeConfig(secret: AcpAgentSecret): Record<string, unknown> | null {
  const modelRaw = String(secret.model || "").trim()
  if (!modelRaw) return null
  let provider = String(secret.provider || "").trim()
  let modelName = modelRaw
  const slash = modelRaw.indexOf("/")
  if (slash > 0) {
    if (!provider) provider = modelRaw.slice(0, slash)
    modelName = modelRaw.slice(slash + 1)
  }
  if (!provider || !modelName) return null

  const options: Record<string, unknown> = { setCacheKey: true }
  if (secret.baseURL) options.baseURL = String(secret.baseURL).trim()
  if (secret.apiKey) options.apiKey = String(secret.apiKey)

  return {
    $schema: "https://opencode.ai/config.json",
    model: `${provider}/${modelName}`,
    provider: {
      [provider]: {
        npm: "@ai-sdk/openai-compatible",
        options,
        models: { [modelName]: { name: modelName } },
      },
    },
  }
}

/** 把密钥写成这个 agent 专属的 opencode 配置；返回写出的文件路径，没东西可写返回 null */
export async function writeOpencodeConfig(dir: string, secret: AcpAgentSecret): Promise<string | null> {
  const config = buildOpencodeConfig(secret)
  if (!config) return null
  await fs.promises.mkdir(dir, { recursive: true })
  const file = path.join(dir, "opencode.json")
  await fs.promises.writeFile(file, JSON.stringify(config, null, 2) + "\n", "utf8")
  return file
}

/* ---------------- ACP 配置状态（参考 Oleafly 的 readiness 预检） ---------------- */

/** 外部 AI 的 LLM 配置状态：none=完全没配 / auth_required=配了部分缺关键项 / ready=齐全 */
export type AcpAuthState = "none" | "auth_required" | "ready"

/**
 * 判定某个外部 AI 的 LLM 配置是否就绪（纯函数，不碰 IO，靠密钥文件推断）。
 * 派活前调它提前知道能不能直接干活：
 * - none：secrets 里这个 agent 完全没配（opencode 会回退到主人自己的全局配置，可能用不上也不安全）
 * - auth_required：缺 provider/model/key 任一关键项（生成不了独立配置，会卡在模型超时）
 * - ready：provider/model/apiKey 齐全，能生成独立 opencode 配置，正常派活
 * 参考 Oleafly 的 readiness 机制：配置不对时早失败、早给原因，不干等超时。
 */
export function detectAgentAuthState(agent: AcpAgentConfig, secrets: AcpSecretsFile): AcpAuthState {
  const s = secrets.agents[agent.name] || {}
  const hasProvider = !!String(s.provider || "").trim()
  const hasModel = !!String(s.model || "").trim()
  const hasKey = !!String(s.apiKey || "").trim()
  // 完全没配：没条目或三个关键项全空 → none（opencode 会回退到主人全局配置，不可控）
  if (!hasProvider && !hasModel && !hasKey) return "none"
  // 只配了部分关键项 → 生成不了独立配置，会卡在模型超时
  if (!hasProvider || !hasModel || !hasKey) return "auth_required"
  return "ready"
}

/* ---------------- 复用元主 LLM（参考 Oleafly experimentalProviders） ---------------- */

/**
 * 解析某个 agent 实际要用的 LLM 配置（纯函数，无 IO）。
 * 规则：
 * - 用户在设置里显式配过（provider/model/apiKey 任一非空）→ 用用户的，绝不自动覆盖（用户选定即用）
 * - 完全没配、且开了「复用主 LLM」、且该 agent 支持复用（只有 opencode 这类支持自定义 provider）、
 *   且元主配置里有 apiKey/baseURL/model → 用元主配置兜底（这样 opencode 没单独配也能派活）
 * - 其它情况 → 原样返回，交给预检拦
 */
export function resolveAgentSecret(
  secret: AcpAgentSecret,
  agentName: string,
  reuseLLM: boolean,
  catalogLookup: (id: string) => { supportsReuseLLM: boolean } | null,
  mainLLM: (() => AcpAgentSecret | null) | null,
): { secret: AcpAgentSecret; reused: boolean } {
  const has = !!String(secret?.provider || "").trim()
    || !!String(secret?.model || "").trim()
    || !!String(secret?.apiKey || "").trim()
  if (has) return { secret: { provider: "", model: "", baseURL: "", apiKey: "", ...secret }, reused: false }
  if (!reuseLLM || !mainLLM) return { secret: { provider: "", model: "", baseURL: "", apiKey: "", ...secret }, reused: false }
  if (!catalogLookup(agentName)?.supportsReuseLLM) return { secret: { provider: "", model: "", baseURL: "", apiKey: "", ...secret }, reused: false }
  const main = mainLLM()
  if (!main || !String(main.apiKey || "").trim() || !String(main.model || "").trim()) return { secret: { provider: "", model: "", baseURL: "", apiKey: "", ...secret }, reused: false }
  return {
    secret: { provider: "", model: "", baseURL: "", apiKey: "", ...main },
    reused: true,
  }
}
