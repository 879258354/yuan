/* L3 预测层 · 先猜再对
   人听一句话会先有预期：「他大概还会说这件事」「他应该是要我做点什么」。
   下一句来了，拿实际去对：对得上没感觉，对不上才会「咦」。
   预期落盘（Prior），所以这个「没想到」是真的、跨轮有效。

   三个成分：话题是否延续（权重最高）、意图是否变了、语气是否换了。
   不设「误差水位」——那玩意儿会被高误差吃平，越聊越不惊讶；
   改成「上一句有实质内容 + 这次对不上 + 五分钟内没惊讶过」，更像人。
   纯函数，零 token。 */
import { bigrams, jaccard } from "../core/text"
import type { Percept, Prior, WorkspaceItem } from "../core/schema"

const clamp = (n: number) => +Math.max(0, Math.min(1, n)).toFixed(3)
export const SURPRISE_ERROR = 0.75
export const SURPRISE_COOLDOWN_MS = 5 * 60 * 1000

export function makePrior(query: string, percept: Percept, _workspace: WorkspaceItem[], now = Date.now()): Prior {
  const label = percept.heard[0] || String(query || "").trim().slice(0, 12)
  return {
    topics: bigrams(query).slice(0, 8),
    label: label.slice(0, 12),
    intent: percept.intent,
    mood: percept.emotion,
    at: now,
  }
}

export function measureError(prior: Prior, query: string, percept: Percept): number {
  if (!prior.topics.length) return 0
  const topic = 1 - jaccard(prior.topics, bigrams(query))
  const intentShift = prior.intent !== percept.intent ? 1 : 0
  // 「平静」是默认值，不算语气变化
  const moodShift =
    !!prior.mood && prior.mood !== "平静" && percept.emotion !== "平静" && prior.mood !== percept.emotion ? 1 : 0
  return clamp(0.55 * topic + 0.25 * intentShift + 0.2 * moodShift)
}

/* 只有「上一句确实说了点东西」才谈得上预期：
   「在吗」这种随口一句，猜错了也没什么好吃惊的。 */
export function substantialPrior(prior: Prior | null): boolean {
  return !!prior && prior.topics.length >= 3 && prior.label.length >= 6
}

export function isSurprised(error: number, prior: Prior | null, now = Date.now(), lastAt = 0): boolean {
  return substantialPrior(prior) && error >= SURPRISE_ERROR && now - lastAt >= SURPRISE_COOLDOWN_MS
}

export function describeSurprise(prior: Prior | null, error: number, now = Date.now(), lastAt = 0): string[] {
  if (!isSurprised(error, prior, now, lastAt)) return []
  return [`- 我本来以为你还会接着说「${prior!.label}」，结果拐到别处了`]
}
