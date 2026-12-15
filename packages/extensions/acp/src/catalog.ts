/* 外部 AI（ACP）内置目录：复刻 Oleafly `catalog.rs` 的 BUILTINS 思路。
   14 种 agent，分两类：
   - Native：直接命令（opencode 等），其中 opencode 支持「复用元主 LLM」生成独立配置
   - Bridge：走 npx 包桥接（claude/codex/gemini/pi），走各自认证，不支持自定义 LLM
   本模块只做「定义 + 本机 CLI 检测 + 按目录注册成 AcpAgentConfig」，不做真安装（下载/校验）。 */

import { findCommand } from "./config"
import type { AcpAgentConfig, AcpAgentKind } from "./config"

/** 内置 agent 目录条目（复刻 Oleafly AgentDefinition 的精简版） */
export interface AcpCatalogEntry {
  /** 目录 id，如 "opencode" */
  id: string
  /** 显示名，如 "OpenCode" */
  name: string
  /** 一句话说明 */
  description: string
  /** 目录版本 */
  version: string
  /** 分发方式：native=直接命令 / bridge=npx 包 */
  kind: "native" | "bridge"
  /** native：命令名（如 "opencode"）；bridge：npx 包名（如 "@agentclientprotocol/claude-agent-acp@0.95.0"） */
  program: string
  /** 启动参数（native 如 ["acp"]；bridge 的 args 如 ["--experimental-acp"]） */
  args: string[]
  /** bridge：包里实际的可执行名（如 "claude-agent-acp"） */
  cmd?: string
  /** bridge：需要的 Node 大版本 */
  node?: number
  /** 生成 AcpAgentConfig 时的 kind 字段（opencode 走独立配置，claude 透传 --model） */
  agentKind: AcpAgentKind
  /** 是否支持「复用元主 LLM」生成独立配置（只有 opencode 这类支持自定义 provider） */
  supportsReuseLLM: boolean
  /** 安装指引（本机没装时提示） */
  installHint: string
}

/** 14 种内置 agent（复刻 Oleafly BUILTINS，版本号照抄） */
export const CATALOG: AcpCatalogEntry[] = [
  { id: "claude", name: "Claude Code", description: "走自家账号和权限（不支持自定义 LLM）。", version: "0.95.0", kind: "bridge", program: "@agentclientprotocol/claude-agent-acp@0.95.0", args: [], cmd: "claude-agent-acp", node: 22, agentKind: "claude", supportsReuseLLM: false, installHint: "用 `npm i -g @agentclientprotocol/claude-agent-acp@0.95.0` 装桥接包，或 `claude` 登录自家账号" },
  { id: "codex", name: "Codex CLI", description: "走自家账号和权限（不支持自定义 LLM）。", version: "2.2.2", kind: "bridge", program: "@agentclientprotocol/codex-acp@2.2.2", args: [], cmd: "codex-acp", node: 20, agentKind: "claude", supportsReuseLLM: false, installHint: "用 `npm i -g @agentclientprotocol/codex-acp@2.2.2` 装桥接包，或 `codex` 登录自家账号" },
  { id: "gemini", name: "Gemini CLI", description: "走自家账号和权限（不支持自定义 LLM）。", version: "0.64.0", kind: "bridge", program: "@google/gemini-cli@0.64.0", args: ["--experimental-acp"], cmd: "gemini", node: 20, agentKind: "claude", supportsReuseLLM: false, installHint: "用 `npm i -g @google/gemini-cli@0.64.0` 装，或 `gemini` 登录自家账号" },
  { id: "pi", name: "Pi", description: "走自家账号和权限（不支持自定义 LLM）。", version: "0.0.34", kind: "bridge", program: "pi-acp@0.0.34", args: [], cmd: "pi-acp", node: 22, agentKind: "claude", supportsReuseLLM: false, installHint: "用 `npm i -g pi-acp@0.0.34` 装桥接包" },
  { id: "opencode", name: "OpenCode", description: "直接 ACP，支持用元主 LLM（复用配置）。", version: "1.19.3", kind: "native", program: "opencode", args: ["acp"], agentKind: "opencode", supportsReuseLLM: true, installHint: "用 `npm i -g opencode-ai` 或官方安装脚本装" },
  { id: "openclaw", name: "OpenClaw", description: "直接 ACP，走自家账号。", version: "2026.9.2", kind: "native", program: "openclaw", args: ["acp"], agentKind: "generic", supportsReuseLLM: false, installHint: "按 OpenClaw 官方文档安装" },
  { id: "cline", name: "Cline", description: "直接 ACP，走自家账号。", version: "3.0.61", kind: "native", program: "cline", args: ["--acp"], agentKind: "generic", supportsReuseLLM: false, installHint: "按 Cline 官方文档安装" },
  { id: "hermes", name: "Hermes Agent", description: "直接 ACP，走自家账号。", version: "0.22.2", kind: "native", program: "hermes", args: ["acp"], agentKind: "generic", supportsReuseLLM: false, installHint: "按 Hermes 官方文档安装" },
  { id: "codebuddy", name: "CodeBuddy", description: "直接 ACP，走自家账号。", version: "2.146.0", kind: "native", program: "codebuddy", args: ["--acp"], agentKind: "generic", supportsReuseLLM: false, installHint: "按 CodeBuddy 官方文档安装" },
  { id: "kimi", name: "Kimi Code", description: "直接 ACP，走自家账号。", version: "1.52.0", kind: "native", program: "kimi", args: ["acp"], agentKind: "generic", supportsReuseLLM: false, installHint: "按 Kimi Code 官方文档安装" },
  { id: "grok", name: "Grok Build", description: "直接 ACP，走自家账号。", version: "1.0.63", kind: "native", program: "grok", args: ["agent", "stdio"], agentKind: "generic", supportsReuseLLM: false, installHint: "按 Grok Build 官方文档安装" },
  { id: "cursor", name: "Cursor", description: "直接 ACP，走自家账号。", version: "2026.10.16", kind: "native", program: "cursor-agent", args: ["acp"], agentKind: "generic", supportsReuseLLM: false, installHint: "按 Cursor 官方文档安装" },
  { id: "deepseek", name: "DeepSeek Harness", description: "直接 ACP，走自家账号。", version: "0.1.2-rc.1", kind: "native", program: "dsh", args: ["--profile", "acp"], agentKind: "generic", supportsReuseLLM: false, installHint: "按 DeepSeek Harness 官方文档安装" },
  { id: "qoder", name: "Qoder", description: "直接 ACP，走自家账号。", version: "1.1.45", kind: "native", program: "qodercli", args: ["--acp"], agentKind: "generic", supportsReuseLLM: false, installHint: "按 Qoder 官方文档安装" },
]

/** 目录条目 → AcpAgentConfig（name 用目录 id，保证与 secrets/config 对应） */
export function catalogEntryToConfig(entry: AcpCatalogEntry): AcpAgentConfig {
  return {
    name: entry.id,
    command: entry.kind === "bridge" ? entry.cmd || entry.program : entry.program,
    args: entry.kind === "bridge" ? [] : [...entry.args],
    enabled: true,
    kind: entry.agentKind,
  }
}

/** 目录条目（含本机是否装了 CLI） */
export interface AcpCatalogItem extends AcpCatalogEntry {
  /** 本机能不能找到对应命令 */
  installed: boolean
  /** 找到的路径（没装 null） */
  resolvedPath: string | null
}

/** 扫一遍目录，检测每种 agent 本机装没装（纯查询，无副作用） */
export function listCatalog(): AcpCatalogItem[] {
  return CATALOG.map((entry) => {
    // native 检测主命令；bridge 检测 cmd（包内可执行名）或包名
    const probe = entry.kind === "bridge" ? entry.cmd || entry.program : entry.program
    const found = findCommand(probe)
    return { ...entry, installed: !!found, resolvedPath: found }
  })
}

/** 按目录 id 找条目 */
export function catalogById(id: string): AcpCatalogEntry | null {
  return CATALOG.find((e) => e.id === id) || null
}
