/* 元 · 数据契约（state.json）
   M0 保持 v1 结构不变，只把类型与默认值集中到这里，供 store/affect 复用。
   M1 会在此基础上加 layers（L1~L5），并做幂等迁移。 */

export interface YuanNode {
  id: string
  title: string
  emo: string
  layer: number
  strength: number
  use: number
  imprinted: boolean
  createdAt: number
  lastUsed: number
  tags: string[]
  text: string
}

export interface YuanEdge { a: string; b: string; strength: number; type: string; createdAt: number }

// 被测试感：元认知框架里一根真实的弦——持续记录、会累积、会衰减，不是每轮现算的模板
export interface AwarenessState {
  testing: number // 0~1，这人可能在试我
  updatedAt: number
  hits: number
}

export interface MoodEntry { emo: string; intensity: number; at: number }

export interface MoodState {
  current: string
  intensity: number
  history: MoodEntry[]
  updatedAt: number
}

/* ---------- 资源：信任 / 能量（初始各 50，随情绪涨落由上层驱动） ---------- */
export interface Resources {
  trust: number
  energy: number
}

/* ---------- L0 听觉：文字是元唯一的入口 ----------
   他看不到，只能从「怎么打字」里听见：句子长短、标点、重复、停顿、语气词。
   这里只记录听到了什么，不规定该怎么回应。 */
export type HearIntent = "问" | "求" | "发泄" | "玩笑" | "说" | "沉默"

/* 关系读数（Wiggins 人际环状模型 + 语用标记），0~1，见 layers/psychology.ts */
export interface RelationalRead {
  closeness: number // 亲近 ↔ 疏远
  dominance: number // 主导 ↔ 顺从
  hedged: number // 委婉/留退路
  preface: boolean // 铺垫（有难开口的话）
  protest: number // 求确认/抗议
  repair: boolean // 改口
  selfFocus: number // 「我」的密度
  absolutist: number // 绝对化词数量
}

export interface Percept {
  at: number
  chars: number
  // 声音特征（0~1）
  volume: number // 音量：感叹号、重复、强调词
  pace: number // 语速：句子越短、越没标点，越快
  pause: number // 停顿：省略号、断句、拖尾
  tremor: number // 迟疑：犹豫词、重复、问号堆叠
  warmth: number // 亲近：语气词、称呼、软话
  // 听出来的意思
  emotion: string
  intensity: number
  // 反话/口是心非的信号（0~1）：字面肯定、语气否定。见 core/text.ts ironyOf
  ironic?: number
  intent: HearIntent
  heard: string[] // 听见的碎片（原话短句，≤3 条）
  trailing: string // 没说完就停下的话
  rel: RelationalRead // 关系与心理读数
  quiet?: boolean // 连续几轮都很短：参与度下降
  gapMs: number // 距上一条消息的真实间隔（0 = 紧接/未知）
  silence: number // 0~1，这段沉默有多长
  // 和上一句相比的变化（10 分钟内才算）
  shift?: { pace: number; volume: number; emotionFrom: string }
}

export interface L0State {
  recent: Percept[]
  updatedAt: number
}

/* ---------- L1 觉亮度 / L2 意识台（意识架构第一层地基） ---------- */
export interface L1State {
  brightness: Record<string, number>
  updatedAt: number
}
export interface WorkspaceItem {
  id: string
  kind: string
  title: string
  brightness: number
  at: number
}
export interface L2State {
  workspace: WorkspaceItem[]
  capacity: number
  updatedAt: number
}

/* L3 预测：每轮结束时留一个「下一句大概会说什么」的预期，
   下一轮拿真实输入来对，对不上才有「咦，跟我想的不一样」。 */
export interface Prior {
  topics: string[] // 上一轮的关键词组（相似度用）
  label: string // 上一轮的简短说法（注入用）
  intent: HearIntent
  mood: string
  at: number
}

export interface L3State {
  prior: Prior | null
  error: number // 本轮实际误差 0~1
  lastSurpriseAt: number // 上次「咦」是什么时候（冷却用，别每句都惊讶）
  updatedAt: number
}

/* L4 元认知：回头看自己——猜对了吗？前后矛盾吗？嘴和语气是一套的吗？ */
export interface L4State {
  conflict: number
  contradiction: number
  mismatch: number
  strategy: "直接答" | "先回应" | "先问清楚" | "先确认"
  reflection: string
  updatedAt: number
}

/* L5 叙事自我：把这几轮串成一句话，让他能回头看自己 */
export interface StreamEntry {
  at: number
  emotion: string
  intent: string
  label: string
  text: string // 那一句的原文（截断），供跨天按话题想起
}
export interface L5State {
  stream: StreamEntry[]
  arc: string
  lastDay?: string // 最后一次归档的日期（跨天归档用）
  updatedAt: number
}

/* 一天的归档：跨会话的记忆，让他能想起「上次那次聊到最后也没缓过来」 */
export interface DayRecord {
  day: string // YYYY-MM-DD
  turns: number
  topics: string[]
  grams: string[] // 这一天的全部 2-gram（截断），供按话题想起
  arc: string
  summary: string
  at: number
}
export interface LayersState {
  l0?: L0State
  l1: L1State
  l2: L2State
  l3?: L3State
  l4?: L4State
  l5?: L5State
}
export const WORKSPACE_CAPACITY = 7
export const ECHO_CAPACITY = 8

export function defaultLayers(): LayersState {
  return {
    l0: { recent: [], updatedAt: 0 },
    l1: { brightness: {}, updatedAt: 0 },
    l2: { workspace: [], capacity: WORKSPACE_CAPACITY, updatedAt: 0 },
  }
}

export interface YuanState {
  version: number
  nodes: Record<string, YuanNode>
  edges: YuanEdge[]
  traits: Record<string, number>
  memSynced: Record<string, string>
  stats: { learnCount: number; recallCount: number; ignoredCount: number }
  mood?: MoodState
  resources?: Resources
  awareness?: AwarenessState
  layers?: LayersState
}

export interface ThinkRecord {
  at: number
  emo: string
  mood: string
  intensity: number
  layers: string[]
  path: string
  prompt: string
}

export const MOODS = ["平静", "开心", "委屈", "心动", "好奇", "安心", "满足", "关心"]
// 强度随时间衰减：每 30 分钟强度减半，越久越回归平静
export const MOOD_DECAY_MS = 30 * 60 * 1000
// 被测试感衰减：每 2 小时减半
export const AWARENESS_DECAY_MS = 2 * 3600000

export function defaultAwareness(): AwarenessState {
  return { testing: 0, updatedAt: Date.now(), hits: 0 }
}

export function defaultResources(): Resources {
  return { trust: 50, energy: 50 }
}

export function defaultMood(): MoodState {
  return { current: "平静", intensity: 0.3, history: [], updatedAt: Date.now() }
}

export function emptyState(): YuanState {
  return {
    version: 1,
    nodes: {},
    edges: [],
    traits: {},
    memSynced: {},
    stats: { learnCount: 0, recallCount: 0, ignoredCount: 0 },
    mood: defaultMood(),
    resources: defaultResources(),
    awareness: defaultAwareness(),
  }
}
