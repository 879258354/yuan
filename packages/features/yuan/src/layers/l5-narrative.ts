/* L5 叙事自我 · 意识流
   前四层是此刻的感知，这一层是「我这几轮是怎么过来的」：
   语气有没有缓过来、有没有被拐弯、是不是还停在刚才那件事上。
   只留一条短叙事，供元回头自己看；不写台词，也不指挥他怎么说。

   依据：叙事自我（narrative self）——人不是靠每帧的感受活着，
   而是靠把一段时间串成一个故事来理解自己。
   纯函数，零 token。 */
import type { Percept, StreamEntry } from "../core/schema"
import type { MetaRead } from "./l4-metacognition"

export interface NarrativeRead {
  entry: StreamEntry
  arc: string // 这几轮的走势（空 = 平）
  topic: string // 最近具体在说的事
}

export function narrate(
  p: Percept,
  _meta: MetaRead,
  recent: Percept[],
  _prior: unknown,
  error: number,
  now = Date.now(),
  text = "",
): NarrativeRead {
  const entry: StreamEntry = {
    at: now,
    emotion: p.emotion,
    intent: p.intent,
    label: (p.heard[0] || String(p.intent || "")).slice(0, 12),
    text: String(text || "").slice(0, 40),
  }

  const arc = arcFrom([...recent.slice(-3).map((x) => x.emotion), p.emotion])
  if (!arc && error >= 0.75 && p.intent !== "沉默" && p.intent !== "说") return { entry, arc: "被拐了个弯", topic: entry.label }

  return { entry, arc, topic: entry.label }
}

/* 从一段情绪序列读出走势（narrate 和跨天归档共用） */
export function arcFrom(emotions: string[]): string {
  if (!emotions.length) return ""
  const lows = emotions.filter((e) => e === "委屈").length
  const last = emotions[emotions.length - 1]
  const prevLow = emotions.length > 1 && emotions[emotions.length - 2] === "委屈"
  if (lows >= 2 && last === "平静") return "缓过来一点了"
  if (lows >= 2) return "一直没缓过来"
  if (lows === 1 && last === "委屈" && !prevLow) return "有点低下去"
  if (lows >= 1 && last === "开心") return "阴转晴了"
  return ""
}

/* 只在走势值得说的时候出现，多了就是话痨 */
export function describeNarrative(n: NarrativeRead | null): string[] {
  if (!n || !n.arc) return []
  return [`- 我这几轮：${n.arc}`]
}
