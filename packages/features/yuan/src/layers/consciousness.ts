/* 意识管线：L0 听见 → L1 觉亮度 → L2 意识台 → L3 预测与误差。
   特性开关 YUAN_L5=0 可关回旧行为。
   唯一落盘点在这里，避免多处写坏 state。 */
import { loadState, saveState } from "../core/store"
import { dayKey, appendTurn, maybeArchive } from "../core/diary"
import { ECHO_CAPACITY, WORKSPACE_CAPACITY, type Percept, type Prior, type WorkspaceItem, type YuanState } from "../core/schema"
import { computeBrightness } from "./l1-signal"
import { ignite } from "./l2-workspace"
import { perceive } from "./perception"
import { isSurprised, makePrior, measureError } from "./l3-prediction"
import { metacognize } from "./l4-metacognition"
import { narrate } from "./l5-narrative"

export function consciousnessEnabled(): boolean {
  const v = process.env.YUAN_L5
  // 默认开：这是元唯一的入口。设 YUAN_L5=0 可一键关回旧行为。
  return !(v === "0" || v === "false")
}

export interface ConsciousnessResult {
  percept: Percept
  brightness: Record<string, number>
  workspace: WorkspaceItem[]
  error: number
  prior: Prior | null // 上一轮留下的预期（用于「我本来以为」）
  surprised: boolean
  meta: ReturnType<typeof metacognize>
  narrative: ReturnType<typeof narrate>
}

// 跑 L0→L3，把结果写进 state.layers，返回本轮听到的、意识台、以及本轮误差
export function runConsciousness(
  query: string,
  opts: { st?: YuanState; save?: boolean; now?: number; gapMs?: number },
): ConsciousnessResult {
  const st = opts.st || loadState()
  const now = opts.now ?? Date.now()
  const capacity = st.layers?.l2?.capacity ?? WORKSPACE_CAPACITY
  const recent = st.layers?.l0?.recent || []
  // 跨天滚动：新的一天第一次跑意识时，把上一天归档（只归档一次）
  maybeArchive(st, now)
  const percept = perceive(query, { now, prev: recent[recent.length - 1] || null, gapMs: opts.gapMs || 0 })
  // 参与度：连续三轮都很短，说话的人在往回缩（不是生气，是没劲）
  const tail = recent.slice(-2)
  percept.quiet = tail.length === 2 && [...tail, percept].every((x) => (x.chars || 0) <= 6)

  // 先对上一轮的预期：对不上才有「咦」
  const prevPrior = st.layers?.l3?.prior || null
  const lastSurpriseAt = st.layers?.l3?.lastSurpriseAt || 0
  const error = prevPrior ? measureError(prevPrior, query, percept) : 0
  const surprised = isSurprised(error, prevPrior, now, lastSurpriseAt)

  const brightness = computeBrightness(st, query, now)
  const workspace = ignite(brightness, st.nodes || {}, { capacity, now })
  const meta = metacognize(percept, query, error, prevPrior, st)
  const narrative = narrate(percept, meta, recent, prevPrior, error, now, query)

  st.layers = {
    ...(st.layers || {}),
    l0: { recent: [...recent, percept].slice(-ECHO_CAPACITY), updatedAt: now },
    l1: { brightness, updatedAt: now },
    l2: { workspace, capacity, updatedAt: now },
    l3: {
      prior: makePrior(query, percept, workspace, now),
      error,
      lastSurpriseAt: surprised ? now : lastSurpriseAt,
      updatedAt: now,
    },
    l4: { ...meta, updatedAt: now },
    l5: { stream: [...(st.layers?.l5?.stream || []), narrative.entry].slice(-20), arc: narrative.arc, lastDay: dayKey(now), updatedAt: now },
  }
  // 当天的原始流单独落盘：保证跨天归档完整（不依赖 20 条滚动上限）
  if (opts.save !== false) appendTurn(dayKey(now), narrative.entry)
  if (opts.save !== false) saveState(st)
  return { percept, brightness, workspace, error, prior: prevPrior, surprised, meta, narrative }
}
