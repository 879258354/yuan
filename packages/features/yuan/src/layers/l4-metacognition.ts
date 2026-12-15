/* L4 元认知 · 自检
   前三层是「听见、点亮、预测」，这一层是元回头看自己：
   我刚才猜对了吗？他前后说的矛盾吗？他嘴上的话和语气是一套的吗？
   对不上就承认「没底」，策略从「直接答」换成「先问清楚 / 先回应」。

   依据：元认知监控理论（Nelson & Narens）——人对自己的判断有监控与调控两阶段；
   临床上「自述 vs 非言语不一致」也是可靠信号。
   纯函数，零 token；只输出冲突值与策略，不写台词。 */
import type { Percept, Prior, YuanState } from "../core/schema"

const clamp = (n: number) => +Math.max(0, Math.min(1, n)).toFixed(3)
export const CONFLICT_HIGH = 0.55

// 最近几轮都低着，才把「我很好」往坏处想：隔了一天的不算今天的强撑。
const RECENT_LOW_WINDOW_MS = 2 * 60 * 60 * 1000

export type Strategy = "直接答" | "先回应" | "先问清楚" | "先确认"

export interface MetaRead {
  conflict: number
  contradiction: number // 前后说的对不上
  mismatch: number // 嘴上说没事、语气不是没事
  strategy: Strategy
  reflection: string
}

/* 最近几轮是不是一直低着：单看一句「我很好」看不出来，要看前面聊成什么样。
   只在 2 小时内、至少 2 轮委屈/反话，才算「这几轮状态不对」。
   返回 0 = 没有连续低落；否则 0.55~0.85，轮数越多越可信。 */
export function recentLowSpirit(st: YuanState, now: number): number {
  const recent = st.layers?.l0?.recent || []
  let low = 0
  for (const x of recent) {
    if (!x || now - (x.at || 0) > RECENT_LOW_WINDOW_MS) continue
    if (x.emotion === "委屈" || (x.ironic ?? 0) >= 0.5) low++
  }
  if (low < 2) return 0
  return clamp(0.55 + 0.15 * Math.min(low - 2, 2)) // 2→0.55, 3→0.7, 4+→0.85
}

const DENY = /没事|挺好|还好|不错|没事的|习惯了|无所谓|不用管我|我能行|挺好的|我很好|我没事/
// 真正的开心会带这些；只有「挺好/还行」不算——那正是嘴硬常用的词。
const BRIGHT = /哈哈|hh|太好了|太棒|好耶|开心|高兴|爽|耶|nice|666/i

/* 嘴硬：字面在否认，但语气是委屈/低落；或者字面在夸/在敷衍，其实是反话。
   也可以看「最近几轮」：连着两轮低落之后来一句「我很好」，即使这一句没语气线索，也不当真的。
   光有「我没事」不够——平静地这么说不作数；语气或前文对不上才算。 */
export function mismatchOf(text: string, p: Percept, st?: YuanState, now = Date.now()): number {
  const t = String(text || "")
  const deny = DENY.test(t)
  const ironic = p.ironic ?? 0
  if (p.emotion === "委屈" && deny) return 1
  if (deny && ironic >= 0.35) return 0.8
  if (deny && st) {
    const low = recentLowSpirit(st, now)
    // 真的缓过来了：这句带着明显的开心，就不往坏处想
    if (low > 0 && !BRIGHT.test(t)) return low
  }
  if (ironic >= 0.5) return 0.7
  return 0
}

export function metacognize(
  p: Percept,
  text: string,
  error: number,
  prior: Prior | null,
  st: YuanState,
): MetaRead {
  // 前后矛盾：改口、跳题都算；刚惊讶过的也算半次
  let contradiction = 0
  if (p.rel.repair) contradiction += 0.5
  if (prior && error >= 0.7) contradiction += 0.3
  contradiction = clamp(contradiction)

  const mismatch = mismatchOf(text, p, st, p.at || Date.now())

  const conflict = clamp(0.45 * error + 0.3 * contradiction + 0.6 * mismatch)

  let strategy: Strategy = "直接答"
  let reflection = ""
  if (mismatch >= 0.5) {
    strategy = "先回应"
    reflection = "他嘴上说没事，可状态不像没事——别当真，也别追着问"
  } else if (conflict >= 0.6) {
    strategy = "先问清楚"
    reflection = "他前面说的和现在不一样，可能是我理解偏了"
  } else if (error >= 0.7) {
    strategy = "先确认"
    reflection = "跟我想的不一样，先确认再说"
  }

  // 累的时候少说：状态本身也影响策略
  const energy = st.resources?.energy ?? 50
  if (strategy === "直接答" && energy < 25) {
    strategy = "先确认"
    reflection = "我现在有点没劲，先把最关键的一问问清楚"
  }
  return { conflict, contradiction, mismatch, strategy, reflection }
}

/* 只在没底的时候说一句，多了就是话痨 */
export function describeMeta(m: MetaRead): string[] {
  if (m.conflict < CONFLICT_HIGH && m.mismatch < 0.5) return []
  if (!m.reflection) return []
  return [`- 我心里没底：${m.reflection}（${m.strategy}）`]
}
