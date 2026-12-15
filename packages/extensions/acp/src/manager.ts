/* ACP 管理器：多个外部 AI、多个会话；配置读写与进程生命周期。 */

import { EventEmitter } from "events"
import {
  type AcpAgentConfig,
  type AcpAgentSecret,
  type AcpAuthState,
  type AcpConfigFile,
  type AcpSecretsFile,
  buildOpencodeConfig,
  configDirFor,
  detectAgentAuthState,
  findCommand,
  isOpencodeAgent,
  loadConfig,
  loadSecrets,
  mergeConfig,
  normalizeConfig,
  resolveAgentSecret,
  saveConfig,
  saveSecrets,
  writeOpencodeConfig,
} from "./config"
import { catalogById } from "./catalog"
import { AcpClient, type AcpEvent, type AcpStatus } from "./client"

export interface AcpAgentInfo extends AcpAgentConfig {
  /** 命令在本机能不能找到 */
  available: boolean
  resolvedPath: string | null
}

export interface AcpSession {
  id: string
  agent: string
  cwd: string
  status: AcpStatus
  remoteSessionId: string
  createdAt: number
}

export class AcpManager extends EventEmitter {
  private config: AcpConfigFile | null = null
  private secrets: AcpSecretsFile | null = null
  private clients = new Map<string, AcpClient>()
  private cwdMap = new Map<string, string>()
  private createdAt = new Map<string, number>()
  private seq = 0
  /** 是否允许「外部 AI 没单独配 LLM 时，复用元主 LLM」兜底（参考 Oleafly experimentalProviders） */
  private reuseLLM = true
  /** 读取元主 LLM 配置（由 server 注入，返回 AcpAgentSecret 形状） */
  private mainLLM: (() => AcpAgentSecret | null) | null = null

  constructor(
    private configFile: string,
    /** 数据目录：用来放每个 agent 的独立配置和密钥 */
    private dataDir: string,
  ) {
    super()
  }

  /** 设置「复用主 LLM」开关 */
  setReuseLLM(on: boolean): void {
    this.reuseLLM = !!on
  }

  /** 注入元主 LLM 读取器（server 启动时调） */
  setMainLLM(getter: () => AcpAgentSecret | null): void {
    this.mainLLM = getter
  }

  private async ensureConfig(): Promise<AcpConfigFile> {
    if (!this.config) this.config = mergeConfig(await loadConfig(this.configFile))
    return this.config
  }

  private async ensureSecrets(): Promise<AcpSecretsFile> {
    if (!this.secrets) this.secrets = await loadSecrets(`${this.dataDir}/acp/secrets.json`)
    return this.secrets
  }

  /** 某个 agent 的密钥（没配返回空对象） */
  async secretOf(name: string): Promise<AcpAgentSecret> {
    const secrets = await this.ensureSecrets()
    return secrets.agents[name] || {}
  }

  /**
   * 这个 agent 实际生效的 LLM 配置：优先用户在设置里显式配的；
   * 完全没配且开了「复用主 LLM」时，用元主配置兜底（参考 Oleafly experimentalProviders）。
   * 只有 opencode 这类支持自定义 provider 的 agent 才会复用。
   */
  async effectiveSecret(name: string): Promise<{ secret: AcpAgentSecret; reused: boolean }> {
    const secrets = await this.ensureSecrets()
    return resolveAgentSecret(secrets.agents[name] || {}, name, this.reuseLLM, catalogById, this.mainLLM)
  }

  /** 某个 agent 的 LLM 配置状态（readiness 预检用）：none / auth_required / ready */
  async getAgentAuthState(name: string): Promise<AcpAuthState> {
    const config = await this.ensureConfig()
    const agent = config.agents.find((a) => a.name === name)
    if (!agent) return "none"
    const { secret, reused } = await this.effectiveSecret(name)
    // 复用主 LLM 生效时视为 ready（能生成独立配置，派活能跑通）
    if (reused) return "ready"
    const secrets: AcpSecretsFile = { version: 1, agents: { [name]: secret } }
    return detectAgentAuthState(agent, secrets)
  }

  /**
   * 给 agent 备好运行环境：opencode 这类走独立配置目录，用 XDG_CONFIG_HOME 指过去；
   * 主人自己的 opencode 配置完全不受影响。返回要交给客户端的 env。
   */
  private async prepareEnv(agent: AcpAgentConfig): Promise<{ env: Record<string, string>; configDir?: string }> {
    const env: Record<string, string> = { ...(agent.env || {}) }
    if (!isOpencodeAgent(agent)) return { env }
    // 用「实际生效」的密钥（含复用主 LLM 兜底），没生成得出配置才回退到裸 env
    const { secret } = await this.effectiveSecret(agent.name)
    const config = buildOpencodeConfig(secret)
    if (!config) return { env }
    const dir = configDirFor(this.dataDir, agent)
    await writeOpencodeConfig(dir, secret)
    env.XDG_CONFIG_HOME = dir
    return { env, configDir: dir }
  }

  async listAgents(): Promise<AcpAgentInfo[]> {
    const config = await this.ensureConfig()
    return config.agents.map((agent) => {
      const resolved = findCommand(agent.command)
      return { ...agent, available: !!resolved, resolvedPath: resolved }
    })
  }

  async setEnabled(name: string, enabled: boolean): Promise<void> {
    const config = await this.ensureConfig()
    const agent = config.agents.find((a) => a.name === name)
    if (!agent) throw new Error(`没有这个外部 AI：${name}`)
    agent.enabled = enabled
    await saveConfig(this.configFile, config)
  }

  async addAgent(raw: Partial<AcpAgentConfig> & { name: string; command: string }): Promise<AcpAgentConfig> {
    const config = await this.ensureConfig()
    const clean = normalizeConfig({
      agents: [
        {
          ...raw,
          args: Array.isArray(raw.args) ? raw.args : [],
          enabled: raw.enabled !== false,
        },
      ],
    }).agents[0]
    config.agents = [...config.agents.filter((a) => a.name !== clean.name), clean]
    await saveConfig(this.configFile, config)
    return clean
  }

  /** 全量更新一个 agent（名字不变） */
  async updateAgent(name: string, patch: Partial<AcpAgentConfig>): Promise<AcpAgentConfig> {
    const config = await this.ensureConfig()
    const current = config.agents.find((a) => a.name === name)
    if (!current) throw new Error(`没有这个外部 AI：${name}`)
    const clean = normalizeConfig({ agents: [{ ...current, ...patch, name }] }).agents[0]
    config.agents = config.agents.map((a) => (a.name === name ? clean : a))
    await saveConfig(this.configFile, config)
    return clean
  }

  /** 写某个 agent 的 LLM 密钥；空值表示清掉 */
  async setSecret(name: string, secret: AcpAgentSecret): Promise<AcpAgentSecret> {
    const secrets = await this.ensureSecrets()
    const merged: AcpAgentSecret = { ...(secrets.agents[name] || {}) }
    for (const key of ["provider", "model", "baseURL", "apiKey"] as const) {
      const value = secret[key]
      if (typeof value === "string" && value.trim()) merged[key] = value.trim()
      else delete merged[key]
    }
    if (Object.keys(merged).length) secrets.agents[name] = merged
    else delete secrets.agents[name]
    await saveSecrets(`${this.dataDir}/acp/secrets.json`, secrets)
    return merged
  }

  /** 试跑：拉起 → 握手 → 关，返回 agent 名/版本/耗时 */
  async testAgent(name: string): Promise<{
    ok: boolean
    name: string
    version: string
    ms: number
    error?: string
    stderr?: string
  }> {
    const config = await this.ensureConfig()
    const agent = config.agents.find((a) => a.name === name)
    if (!agent) throw new Error(`没有这个外部 AI：${name}`)
    const resolved = findCommand(agent.command)
    if (!resolved) return { ok: false, name: agent.name, version: "", ms: 0, error: `找不到命令：${agent.command}` }
    const { env } = await this.prepareEnv(agent)
    const client = new AcpClient({
      config: { ...agent, env },
      cwd: agent.cwd || this.dataDir,
      // 试跑只握手，用短超时；别让它干等
      handshakeTimeoutMs: agent.timeoutMs || 30_000,
    })
    const started = Date.now()
    try {
      await client.start()
      return { ok: true, name: client.agent.name, version: client.agent.version, ms: Date.now() - started }
    } catch (error: any) {
      return {
        ok: false,
        name: agent.name,
        version: "",
        ms: Date.now() - started,
        error: String(error?.message || error),
        stderr: client.stderr.slice(0, 500),
      }
    } finally {
      client.kill()
    }
  }

  /** 拉某个 agent 的模型列表（走它自己的 baseURL，OpenAI 兼容 /models） */
  async listModels(name: string): Promise<{ models: string[]; error?: string }> {
    // 用「实际生效」的密钥（含复用主 LLM 兜底）：未单独配 secret 的 agent（如 opencode）
    // 复用主 LLM 时，baseURL/apiKey 来自元主配置，否则拉列表时没地址会直接报「没填 baseURL」。
    const { secret } = await this.effectiveSecret(name)
    const baseURL = String(secret.baseURL || "").trim().replace(/\/+$/, "")
    const apiKey = String(secret.apiKey || "")
    if (!baseURL) {
      return { models: [], error: "没填 baseURL（且未配置复用主 LLM 的地址）" }
    }
    try {
      const res = await fetch(`${baseURL}/models`, {
        headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
      })
      if (!res.ok) return { models: [], error: `HTTP ${res.status}` }
      const data = (await res.json()) as any
      const models = Array.isArray(data?.data)
        ? data.data.map((m: any) => String(m?.id || m?.name || "")).filter(Boolean)
        : []
      return { models }
    } catch (error: any) {
      return { models: [], error: String(error?.message || error) }
    }
  }

  async removeAgent(name: string): Promise<void> {
    const config = await this.ensureConfig()
    config.agents = config.agents.filter((a) => a.name !== name)
    await saveConfig(this.configFile, config)
    const secrets = await this.ensureSecrets()
    if (secrets.agents[name]) {
      delete secrets.agents[name]
      await saveSecrets(`${this.dataDir}/acp/secrets.json`, secrets)
    }
    for (const [id, client] of [...this.clients.entries()]) {
      if (client.agent.name === name) this.stop(id)
    }
  }

  /** 拉起一个外部 AI 会话；事件通过 onEvent 回调交给调用方转发 */
  async start(
    agentName: string,
    cwd: string,
    onEvent?: (sessionID: string, event: AcpEvent) => void,
    /** 这一轮单条消息的超时；握手超时另算（agent.timeoutMs） */
    timeoutMs?: number,
  ): Promise<AcpSession> {
    const config = await this.ensureConfig()
    const agent = config.agents.find((a) => a.name === agentName && a.enabled)
    if (!agent) throw new Error(`没有启用的外部 AI：${agentName}`)
    if (!findCommand(agent.command)) throw new Error(`找不到命令：${agent.command}`)

    const { env } = await this.prepareEnv(agent)
    const id = `acp-${++this.seq}-${Date.now().toString(36)}`
    const client = new AcpClient({
      config: { ...agent, env },
      cwd,
      timeoutMs: timeoutMs || agent.timeoutMs,
      handshakeTimeoutMs: agent.timeoutMs || 30_000,
      // prompt 用空闲超时：只要外部 AI 还在发进度就不算断（大文件/长任务不再 30 秒被杀）
      promptIdleMs: Math.max(20 * 60_000, Number(timeoutMs || 0) || 0),
    })
    this.clients.set(id, client)
    this.cwdMap.set(id, cwd)
    this.createdAt.set(id, Date.now())
    if (onEvent) {
      client.on("event", (event: AcpEvent) => {
        try {
          onEvent(id, event)
        } catch {}
      })
    }
    try {
      await client.start()
      const remoteSessionId = await client.newSession(cwd)
      return {
        id,
        agent: agent.name,
        cwd,
        status: client.currentStatus,
        remoteSessionId,
        createdAt: this.createdAt.get(id) || Date.now(),
      }
    } catch (error) {
      this.stop(id)
      throw error
    }
  }

  /**
   * 接回一个断掉的会话：重新拉起进程，用 session/load 把远端会话接上。
   * 服务重启、进程被杀之后，靠这个继续干活，而不是从零再来。
   */
  async resume(
    id: string,
    agentName: string,
    cwd: string,
    remoteSessionId: string,
    onEvent?: (sessionID: string, event: AcpEvent) => void,
    timeoutMs?: number,
  ): Promise<AcpSession> {
    const config = await this.ensureConfig()
    const agent = config.agents.find((a) => a.name === agentName && a.enabled)
    if (!agent) throw new Error(`没有启用的外部 AI：${agentName}`)
    if (!findCommand(agent.command)) throw new Error(`找不到命令：${agent.command}`)
    if (!remoteSessionId) throw new Error("这个会话没有可接回的远端 id")

    // 同一个逻辑会话 id：前端不用换窗口，事件流继续往这条会话里写
    this.stop(id)
    const { env } = await this.prepareEnv(agent)
    const client = new AcpClient({
      config: { ...agent, env },
      cwd,
      timeoutMs: timeoutMs || agent.timeoutMs,
      handshakeTimeoutMs: agent.timeoutMs || 30_000,
      promptIdleMs: Math.max(20 * 60_000, Number(timeoutMs || 0) || 0),
    })
    this.clients.set(id, client)
    this.cwdMap.set(id, cwd)
    if (!this.createdAt.get(id)) this.createdAt.set(id, Date.now())
    if (onEvent) {
      client.on("event", (event: AcpEvent) => {
        try {
          onEvent(id, event)
        } catch {}
      })
    }
    try {
      await client.start()
      const sessionId = await client.loadSession(remoteSessionId, cwd)
      return {
        id,
        agent: agent.name,
        cwd,
        status: client.currentStatus,
        remoteSessionId: sessionId,
        createdAt: this.createdAt.get(id) || Date.now(),
      }
    } catch (error) {
      this.stop(id)
      throw error
    }
  }

  get(id: string): AcpClient | undefined {
    return this.clients.get(id)
  }

  /** 给一个已存在的会话挂事件回调（不新建进程）；返回取消函数 */
  listen(id: string, cb: (event: AcpEvent) => void): () => void {
    const client = this.clients.get(id)
    if (!client) return () => {}
    client.on("event", cb)
    return () => {
      client.off("event", cb)
    }
  }

  sessions(): AcpSession[] {
    return [...this.clients.entries()].map(([id, client]) => ({
      id,
      agent: client.agent.name || id,
      cwd: this.cwdMap.get(id) || "",
      status: client.currentStatus,
      remoteSessionId: client.currentSessionId,
      createdAt: this.createdAt.get(id) || 0,
    }))
  }

  async prompt(id: string, text: string): Promise<{ stopReason: string }> {
    const client = this.clients.get(id)
    if (!client) throw new Error(`没有这个会话：${id}`)
    return client.prompt(text)
  }

  cancel(id: string): void {
    this.clients.get(id)?.cancel()
  }

  respondPermission(id: string, optionId: string | null): void {
    this.clients.get(id)?.respondPermission(optionId)
  }

  stop(id: string): void {
    const client = this.clients.get(id)
    if (!client) return
    this.clients.delete(id)
    this.cwdMap.delete(id)
    this.createdAt.delete(id)
    try { client.kill() } catch {}
  }

  async stopAll(): Promise<void> {
    for (const id of [...this.clients.keys()]) this.stop(id)
  }
}
