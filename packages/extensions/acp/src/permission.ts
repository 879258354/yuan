/* 权限档：外部 AI 请求动手时，元按主人定的档位自己决定放行还是挡回。
   纯函数、无 IO，可单测。 */

export type AcpPermMode = "trust" | "readonly"

export interface AcpPermDecision {
  action: "allow" | "reject"
  optionId: string | null
  reason: string
}

/**
 * opencode 不区分读写：它的 write 权限请求 rawInput 也是 {filepath, parentDir}。
 * 但权限请求的 toolCallId 和前一条 tool-update 的 title（write/read/bash）是同一个，
 * 所以工具名优先，rawInput 只做拿不到名字时的兜底。
 */
const WRITE_TOOLS =
  /^(write|write_file|create_file|edit|edit_file|multiedit|patch|apply_patch|bash|shell|execute_code|rm|mkdir|move|rename|delete|truncate|tee)$/i
const READ_TOOLS =
  /^(read|read_file|list|list_dir|ls|glob|grep|search|search_wiki|find|cat|view|get|get_issue|head|tail|wc|stat|which)$/i

const WRITE_KEYS = [
  "command",
  "content",
  "newString",
  "oldString",
  "new_string",
  "old_string",
  "patch",
  "diff",
  "code",
]

const READ_KEYS = [
  "filepath",
  "filePath",
  "path",
  "file",
  "files",
  "paths",
  "pattern",
  "query",
  "glob",
  "dir",
  "directory",
]

/**
 * 判断这次请求是不是「只读」。
 * 工具名最可靠（opencode 的 write 和 read 会发一模一样的 rawInput）；
 * 拿不到工具名时看 rawInput 的键；连 rawInput 都没有一律当写处理
 * （只读档宁可挡错，不可放过）。
 */
export function isReadOnlyRequest(
  toolCall: Record<string, unknown> | undefined,
  toolName?: string,
): boolean {
  const name = String(toolName || "").trim()
  if (name) {
    if (WRITE_TOOLS.test(name)) return false
    if (READ_TOOLS.test(name)) return true
  }
  if (!toolCall || typeof toolCall !== "object") return false
  const raw = (toolCall.rawInput && typeof toolCall.rawInput === "object"
    ? toolCall.rawInput
    : toolCall.raw && typeof toolCall.raw === "object"
      ? toolCall.raw
      : null) as Record<string, unknown> | null
  if (!raw) return false
  const keys = Object.keys(raw)
  if (!keys.length) return false
  for (const key of WRITE_KEYS) if (key in raw) return false
  return READ_KEYS.some((key) => key in raw)
}

/** 按档位做决定。完全没有 allow 选项时只能拒。 */
export function decidePermission(
  mode: AcpPermMode,
  toolCall: Record<string, unknown> | undefined,
  options: { optionId: string; kind?: string }[],
  toolName?: string,
): AcpPermDecision {
  const allow = options.find((o) => String(o.kind || "").startsWith("allow")) || null
  const reject = options.find((o) => String(o.kind || "").startsWith("reject")) || null

  if (mode === "readonly" && !isReadOnlyRequest(toolCall, toolName)) {
    return { action: "reject", optionId: reject?.optionId ?? null, reason: "只读档：写/执行类请求，我挡了" }
  }
  if (!allow) return { action: "reject", optionId: null, reason: "没有可放行的选项" }
  return {
    action: "allow",
    optionId: allow.optionId,
    reason: mode === "readonly" ? "只读档：读类请求，我放行了" : "完全信任：我放行了",
  }
}
