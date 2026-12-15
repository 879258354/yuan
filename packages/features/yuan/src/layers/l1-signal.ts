/* L1 信号层 · 觉亮度
   给每个节点算一个 0~1 的「亮度」：语义相关是闸门，再乘强度/使用/新鲜度与情绪一致增益。
   纯函数，无 IO。亮度决定谁能进 L2 意识台。
   - 无关的强记忆不会被点亮（relevance=0 时最高也只有 0.16）
   - 文件路径/附件/子代理这类噪音不进意识台 */
import { bigrams } from "../core/text"
import type { YuanNode, YuanState } from "../core/schema"
import { candidates, getIndex } from "./l1-index"

const DAY_MS = 86400000
// 路径/附件/子代理这类「诊断记录」不是能想起来的事，别进意识台
const NOISE_TITLE = /文件路径|attachments|^子代理--|[A-Za-z]:\\|根目录|数据目录|目录[：:]|chats\/|knowledge\/|：.*\/|\/.*：/
// 虚词/口头上文：「什么、怎么、我吗」这类 gram 在每句话里都有，
// 按 IDF 会被当成稀有词而蹭亮不相关的节点（例如「…什么.md」），算相关前先滤掉
const STOP_GRAMS = new Set([
  "什么", "怎么", "怎样", "如何", "吗", "呢", "吧", "啊", "呀", "哦", "嗯",
  "我", "你", "他", "她", "它", "我们", "你们", "他们", "咱们",
  "的", "了", "是", "在", "有", "和", "就", "也", "都", "而", "及", "与", "或",
  "这个", "那个", "一个", "自己", "现在", "最近", "今天", "昨天", "明天",
  "上次", "之前", "以后", "因为", "所以", "但是", "如果", "虽然", "要是",
  "挺", "很", "非常", "有点", "比较", "一下", "一些", "一样",
])

export function contentGrams(query: string): Set<string> {
  const q = new Set(bigrams(query))
  for (const g of STOP_GRAMS) q.delete(g)
  return q
}

/* 标题/标签算「正脸」，正文只是佐证：
   长段正文里偶然撞上一个词组不算相关，否则一段长文能蹭亮所有话题。
   查询短的时候（「意识是什么」只有 4 个 gram）旧口径要求「撞上 2 个」太苛刻，
   意识台几乎永远空着；改用 IDF 加权覆盖：稀有的 gram（df 小）权重大，
   常见 gram（「用户」「记忆」）权重小，再要求覆盖到了门槛才算相关。 */
export function relevanceOf(q: Set<string>, n: YuanNode, df: Map<string, number>, nodeCount: number): number {
  const total = [...q].reduce((s, g) => s + Math.log(1 + nodeCount / (1 + (df.get(g) || 0))), 0)
  if (!total) return 0
  const idf = (g: string) => Math.log(1 + nodeCount / (1 + (df.get(g) || 0)))
  const head = `${n.title || ""} ${(n.tags || []).join(" ")}`
  let hit = 0
  for (const g of new Set(bigrams(head))) if (q.has(g)) hit += idf(g)
  // 正文最多补 30%，避免长文蹭亮
  let textHit = 0
  for (const g of new Set(bigrams(n.text || ""))) if (q.has(g)) textHit += idf(g)
  const cov = (hit + Math.min(textHit, total * 0.3)) / total
  return cov >= 0.2 ? Math.min(1, cov * 1.8) : 0
}

export function computeBrightness(st: YuanState, query: string, now = Date.now()): Record<string, number> {
  const q = contentGrams(query)
  const mood = st.mood?.current || "平静"
  // 先用倒排挑出「标题/标签撞上了」的节点；没撞上的 relevance 必为 0，不用细算
  const idx = getIndex(st.nodes || {})
  const cand = q.size ? candidates(idx, q) : new Set<string>()
  const out: Record<string, number> = {}
  for (const n of Object.values(st.nodes || {})) {
    if (!n || !n.id) continue
    if (NOISE_TITLE.test(n.title || "")) continue
    const relevance = cand.has(n.id) ? relevanceOf(q, n, idx.df, idx.count) : 0
    const idleDays = Math.max(0, now - (n.lastUsed || n.createdAt || now)) / DAY_MS
    const recency = Math.exp(-idleDays / 30)
    const base = 0.4 * (n.strength || 0) + 0.25 * Math.min((n.use || 0) / 20, 1) + 0.15 * recency
    // 语义相关当闸门：无关的强记忆进不了意识台
    let b = base * (0.25 + 0.75 * relevance)
    // 横切调制：情绪一致的内容更容易被想起（mood-congruent recall）
    if (n.emo && n.emo === mood) b *= 1.15
    out[n.id] = +Math.max(0, Math.min(1, b)).toFixed(4)
  }
  return out
}
