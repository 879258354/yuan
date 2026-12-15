/* ACP（Agent Client Protocol）用到的协议结构。
   只声明我们真正读写的部分，协议里没列的字段用索引签名放行，避免被 agent 的新字段绊住。 */

export const ACP_PROTOCOL_VERSION = 1

export interface AcpCapabilityFs {
  readTextFile?: boolean
  writeTextFile?: boolean
}

export interface AcpClientCapabilities {
  fs?: AcpCapabilityFs
  terminal?: boolean
  [key: string]: unknown
}

export interface AcpInitializeParams {
  protocolVersion: number
  clientCapabilities: AcpClientCapabilities
}

export interface AcpAgentIdentity {
  name?: string
  version?: string
  [key: string]: unknown
}

export interface AcpAuthMethod {
  id: string
  name: string
  description?: string
  [key: string]: unknown
}

export interface AcpInitializeResult {
  protocolVersion: number
  agentCapabilities?: Record<string, unknown>
  authMethods?: AcpAuthMethod[]
  agentInfo?: AcpAgentIdentity
  [key: string]: unknown
}

export interface AcpSessionNewParams {
  cwd: string
  mcpServers?: unknown[]
  additionalDirectories?: string[]
  [key: string]: unknown
}

export interface AcpSessionNewResult {
  sessionId: string
  configOptions?: unknown[]
  [key: string]: unknown
}

export interface AcpTextContent {
  type: "text"
  text: string
}

export type AcpPromptContent = AcpTextContent | { type: string; [key: string]: unknown }

export interface AcpSessionPromptParams {
  sessionId: string
  prompt: AcpPromptContent[]
  [key: string]: unknown
}

export interface AcpSessionPromptResult {
  stopReason?: "end_turn" | "cancelled" | "max_tokens" | "refusal" | "auth_required" | string
  [key: string]: unknown
}

export interface AcpToolCallContent {
  type?: string
  text?: string
  [key: string]: unknown
}

export interface AcpToolCall {
  toolCallId: string
  title?: string
  kind?: string
  status?: "pending" | "in_progress" | "completed" | "failed" | string
  content?: AcpToolCallContent[]
  locations?: unknown[]
  raw?: Record<string, unknown>
  [key: string]: unknown
}

export interface AcpSessionUpdate {
  sessionUpdate: string
  content?: { type?: string; text?: string; [key: string]: unknown }
  toolCall?: AcpToolCall
  toolCallId?: string
  title?: string
  kind?: string
  status?: string
  entries?: unknown[]
  commands?: unknown[]
  [key: string]: unknown
}

export interface AcpSessionUpdateParams {
  sessionId: string
  update: AcpSessionUpdate
}

export interface AcpPermissionOption {
  optionId: string
  name?: string
  kind?: "allow_once" | "allow_always" | "reject_once" | string
  [key: string]: unknown
}

export interface AcpRequestPermissionParams {
  sessionId: string
  toolCallId?: string
  permissions?: AcpPermissionOption[]
  /** opencode 实际用的字段名（规范里叫 permissions） */
  options?: AcpPermissionOption[]
  toolCall?: AcpToolCall
  [key: string]: unknown
}

export interface AcpPermissionOutcome {
  outcome: "selected" | "rejected" | "cancelled" | string
  optionId?: string
}

export interface AcpJsonRpcRequest {
  jsonrpc: "2.0"
  id?: number | string
  method: string
  params?: unknown
}

export interface AcpJsonRpcResponse {
  jsonrpc: "2.0"
  id?: number | string
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

export interface AcpJsonRpcNotification {
  jsonrpc: "2.0"
  method: string
  params?: unknown
}

export type AcpJsonRpcMessage = AcpJsonRpcRequest | AcpJsonRpcResponse | AcpJsonRpcNotification
