export type PartType = "text" | "reasoning" | "tool" | "file" | "patch" | "snapshot" | "step-start" | "step-finish" | "compaction"

export interface PartBase {
  id: string
  type: PartType
  time: { created: number; updated?: number }
}

export interface TextPart extends PartBase {
  type: "text"
  text: string
}

export interface ReasoningPart extends PartBase {
  type: "reasoning"
  text: string
}

export interface ToolPart extends PartBase {
  type: "tool"
  callID: string
  tool: string
  state: {
    status: "pending" | "running" | "completed" | "error"
    input?: Record<string, any>
    output?: string
    error?: string
    title?: string
    // 截图类工具的产出：只存磁盘路径，请求时再读成 base64，避免会话 JSON 被图片撑大
    images?: { mime: string; path: string; title?: string }[]
  }
}

export interface FilePart extends PartBase {
  type: "file"
  mime: string
  filename?: string
  url?: string
}

export interface PatchPart extends PartBase {
  type: "patch"
  hash: string
  files: string[]
}

export interface SnapshotPart extends PartBase {
  type: "snapshot"
  snapshot: string
}

// 一步 = 一次模型调用。OpenCode 用它切分「思考 → 说明 → 工具」的边界：
//   step-start → (reasoning / text / tool)* → step-finish(reason)
export interface StepStartPart extends PartBase {
  type: "step-start"
  snapshot?: string
}

export interface StepFinishPart extends PartBase {
  type: "step-finish"
  reason: "stop" | "tool-calls" | "length" | "unknown"
  duration?: number
  tokens?: { input?: number; output?: number; reasoning?: number; total?: number }
}

export interface CompactionPart extends PartBase {
  type: "compaction"
  auto?: boolean
  overflow?: boolean
  tailStartID?: string
}

export type Part = TextPart | ReasoningPart | ToolPart | FilePart | PatchPart | SnapshotPart | StepStartPart | StepFinishPart | CompactionPart

export interface Message {
  id: string
  sessionID: string
  role: "user" | "assistant" | "system"
  time: { created: number; completed?: number }
  providerID?: string
  modelID?: string
  error?: string
  parts: Part[]
}

export interface Session {
  id: string
  projectID?: string
  directory: string
  title: string
  parentID?: string
  time: { created: number; updated: number }
  messages: Message[]
}

export interface CreateSessionInput {
  title?: string
  directory: string
  projectID?: string
  parentID?: string
}

export interface CreateMessageInput {
  role: Message["role"]
  providerID?: string
  modelID?: string
  parts?: Part[]
}
