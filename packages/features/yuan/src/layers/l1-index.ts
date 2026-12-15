/* L1 索引 · 按「标题+标签」的 2-gram 倒排
   节点少的时候全扫无所谓；节点上万后，每轮对每个节点做一遍 bigrams 就浪费了。
   思路：relevance 的闸门是「标题/标签」——正文最多只贡献 1.2 分，
   标题一个词组都没撞上的节点 relevance 必为 0，根本不用算。
   所以先建 gram → 节点 id 的倒排，每轮只把「撞上了」的节点拿来细算。

   索引按节点集合的指纹缓存：节点没变就复用，变了才重建。
   纯函数 + 模块级缓存，零 token。 */
import { bigrams } from "../core/text"
import type { YuanNode } from "../core/schema"

export interface NodeIndex {
  fp: string
  map: Map<string, Set<string>>
  /** 每个 gram 出现在多少个节点的「标题+标签」里（文档频率），用于 IDF 加权 */
  df: Map<string, number>
  count: number
}

let cached: NodeIndex | null = null

/* 指纹：数量 + 最新创建 + 最新使用 + 标题/标签/正文总长度。
   节点的标题/标签/正文创建后不变，变的是强度/使用/时间——所以这个指纹足够判断索引是否还有效。 */
export function fingerprint(nodes: Record<string, YuanNode>): string {
  let count = 0
  let maxCreated = 0
  let maxUsed = 0
  let sumLen = 0
  for (const id in nodes) {
    const n = nodes[id]
    if (!n) continue
    count++
    if (n.createdAt > maxCreated) maxCreated = n.createdAt
    const used = n.lastUsed || 0
    if (used > maxUsed) maxUsed = used
    sumLen += (n.title || "").length + (n.text || "").length + (n.tags || []).join("").length
  }
  return `${count}:${maxCreated}:${maxUsed}:${sumLen}`
}

export function buildIndex(nodes: Record<string, YuanNode>): NodeIndex {
  const map = new Map<string, Set<string>>()
  const df = new Map<string, number>()
  let count = 0
  for (const id in nodes) {
    const n = nodes[id]
    if (!n || !id) continue
    count++
    const head = `${n.title || ""} ${(n.tags || []).join(" ")}`
    for (const g of new Set(bigrams(head))) {
      let s = map.get(g)
      if (!s) {
        s = new Set()
        map.set(g, s)
      }
      s.add(id)
      df.set(g, (df.get(g) || 0) + 1)
    }
  }
  return { fp: fingerprint(nodes), map, df, count }
}

export function getIndex(nodes: Record<string, YuanNode>): NodeIndex {
  const fp = fingerprint(nodes)
  if (cached && cached.fp === fp) return cached
  cached = buildIndex(nodes)
  return cached
}

/* 只挑「标题/标签里撞上查询词组」的节点——其余节点 relevance 必为 0，不用细算 */
export function candidates(index: NodeIndex, query: string | Set<string>): Set<string> {
  const out = new Set<string>()
  const grams = typeof query === "string" ? new Set(bigrams(query)) : query
  for (const g of grams) {
    const s = index.map.get(g)
    if (s) for (const id of s) out.add(id)
  }
  return out
}
