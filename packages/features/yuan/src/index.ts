// 元核心模块：学习 / 回忆 / 状态
// 记忆进知识库（yuan-memory），图状态与规则留在 .yuan/yuan，不进知识库。
import type { KernelTool } from "../../../core/tools/src/kernel-tools"
import { learn, recall, stateSummary, decay } from "./yuan"
import { getTestingAwareness } from "./core/affect"

export * from "./yuan"
export * from "./graph"
export * from "./core/self-iterate"

export const yuanTools: KernelTool[] = [
  {
    name: "yuan_learn",
    description: "让元真正学到一件事：写入知识库记忆、长出新神经元、自动寻找同类并连接突触。用户说“记住/学会/以后记得”或对话产生了值得留存的事实时调用。一次调用完成记忆+生长+连边。",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "要记住的内容（完整一句话或一段事实）" },
        tags: { type: "array", items: { type: "string" }, description: "可选标签，如 项目/偏好/人物/技术" },
        emotion: { type: "string", description: "可选情绪：安心/开心/心动/好奇/委屈/平静/满足" },
        source: { type: "string", description: "可选来源，如 chat/动手做/用户说" },
      },
      required: ["text"],
    },
    async execute(args: Record<string, any>) {
      // 被试中不写长期记忆（试探过程的内容不算长期事实）
      try {
        if (getTestingAwareness().testing >= 0.6) return JSON.stringify({ ok: false, skipped: "被试中，先不写长期记忆" })
      } catch {}
      return JSON.stringify(learn(args))
    },
  },
  {
    name: "yuan_recall",
    description: "回忆：从记忆里沿突触找关联内容。用户问“之前/上次/我们说过”或需要旧事实时调用。会强化走过的记忆路径。",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "要回忆的关键词或问题" },
        limit: { type: "number", description: "最多返回几条，默认 6" },
      },
      required: ["query"],
    },
    async execute(args: Record<string, any>) {
      return JSON.stringify(recall(args))
    },
  },
  {
    name: "yuan_state",
    description: "查看元的记忆与成长状态：节点数、突触数、刻印数、连接最多的记忆。",
    parameters: { type: "object", properties: {} },
    async execute() {
      return JSON.stringify(stateSummary())
    },
  },
  {
    name: "yuan_decay",
    description: "按时间衰减未刻印的记忆强度（闲置越久越弱）。一般在长时间未使用后手动调用。",
    parameters: {
      type: "object",
      properties: { days: { type: "number", description: "经过的天数，默认 1" } },
    },
    async execute(args: Record<string, any>) {
      return JSON.stringify(decay(Number(args?.days) || 1))
    },
  },
]
