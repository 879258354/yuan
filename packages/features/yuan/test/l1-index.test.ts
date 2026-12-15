import { describe, expect, test } from "bun:test"
import { bigrams } from "../src/core/text"
import { emptyState, type YuanNode, type YuanState } from "../src/core/schema"
import { computeBrightness, contentGrams, relevanceOf } from "../src/layers/l1-signal"
import { buildIndex, candidates, fingerprint, getIndex } from "../src/layers/l1-index"

const NOW = 1_800_000_000_000
const NOISE_TITLE = /文件路径|attachments|^子代理--|[A-Za-z]:\\|根目录|数据目录|目录[：:]|chats\/|knowledge\/|：.*\/|\/.*：/

function makeNode(id: string, title: string, extra: Partial<YuanNode> = {}): YuanNode {
  return {
    id,
    title,
    emo: "平静",
    layer: 0,
    strength: 0.6,
    use: 1,
    imprinted: false,
    createdAt: NOW - 1000,
    lastUsed: NOW - 1000,
    tags: [],
    text: title,
    ...extra,
  }
}

/* 旧的全扫实现，作为等价性参照：不用倒排预筛，直接对每个节点算 IDF 加权相关度 */
function refBrightness(st: YuanState, query: string, now: number): Record<string, number> {
  const q = contentGrams(query)
  const mood = st.mood?.current || "平静"
  const all = Object.values(st.nodes || {}).filter((n) => n && n.id)
  const df = new Map<string, number>()
  for (const n of all) {
    const head = `${n.title || ""} ${(n.tags || []).join(" ")}`
    for (const g of new Set(bigrams(head))) df.set(g, (df.get(g) || 0) + 1)
  }
  const out: Record<string, number> = {}
  for (const n of all) {
    if (!n || !n.id) continue
    if (NOISE_TITLE.test(n.title || "")) continue
    const relevance = relevanceOf(q, n, df, all.length)
    const idleDays = Math.max(0, now - (n.lastUsed || n.createdAt || now)) / 86400000
    const recency = Math.exp(-idleDays / 30)
    const base = 0.4 * (n.strength || 0) + 0.25 * Math.min((n.use || 0) / 20, 1) + 0.15 * recency
    let b = base * (0.25 + 0.75 * relevance)
    if (n.emo && n.emo === mood) b *= 1.15
    out[n.id] = +Math.max(0, Math.min(1, b)).toFixed(4)
  }
  return out
}

function manyNodes(n: number): YuanNode[] {
  const topics = ["项目进度", "登录报错", "注册页", "晚饭吃什么", "纳瓦尔宝典", "意识架构", "跨天归档", "词表扩展"]
  const out: YuanNode[] = []
  for (let i = 0; i < n; i++) {
    const t = topics[i % topics.length]
    out.push(makeNode(`n${i}`, i % 3 === 0 ? `${t} 第 ${i} 次` : `无关话题 ${i}`, {
      tags: i % 4 === 0 ? [t] : [],
      createdAt: NOW - 1000 - i,
      lastUsed: NOW - 1000 - i,
    }))
  }
  return out
}

describe("L1 索引 · 等价性", () => {
  test("索引路径与全扫结果一致（300 节点）", () => {
    const st = emptyState()
    st.nodes = Object.fromEntries(manyNodes(300).map((n) => [n.id, n]))
    for (const q of ["项目进度怎么样", "登录报错修好了吗", "晚饭", "完全无关的一句话"]) {
      const got = computeBrightness(st, q, NOW)
      const want = refBrightness(st, q, NOW)
      expect(got).toEqual(want)
    }
  })

  test("候选集只含标题/标签撞上的节点", () => {
    const st = emptyState()
    st.nodes = Object.fromEntries(manyNodes(50).map((n) => [n.id, n]))
    const idx = buildIndex(st.nodes)
    const cand = candidates(idx, "登录报错")
    expect(cand.size).toBeGreaterThan(0)
    for (const id of cand) {
      const n = st.nodes[id]
      const head = `${n.title} ${(n.tags || []).join(" ")}`
      expect(bigrams(head).some((g) => bigrams("登录报错").includes(g))).toBe(true)
    }
  })
})

describe("L1 意识台 · 短查询也能点亮", () => {
  test("「意识是什么」点亮讲意识的节点，虚词「什么」不蹭亮", () => {
    const st = emptyState()
    st.nodes = Object.fromEntries([
      makeNode("a", "用户曾向元提问意识问题。", { strength: 1, imprinted: true, use: 1 }),
      makeNode("b", "待办清单文件：下一步要做什么.md", { strength: 1, imprinted: true, use: 1 }),
    ].map((n) => [n.id, n]))
    const b = computeBrightness(st, "意识是什么", NOW)
    expect(b["a"]).toBeGreaterThan(0.25)
    expect(b["b"]).toBeLessThan(0.25)
  })
})

describe("L1 索引 · 缓存", () => {
  test("节点没变就复用同一个索引", () => {
    const st = emptyState()
    st.nodes = Object.fromEntries(manyNodes(10).map((n) => [n.id, n]))
    const a = getIndex(st.nodes)
    const b = getIndex(st.nodes)
    expect(a).toBe(b)
  })

  test("加节点后指纹变、索引重建", () => {
    const st = emptyState()
    st.nodes = Object.fromEntries(manyNodes(10).map((n) => [n.id, n]))
    const fp1 = fingerprint(st.nodes)
    const a = getIndex(st.nodes)
    st.nodes["extra"] = makeNode("extra", "新节点 项目进度", { createdAt: NOW + 5 })
    const fp2 = fingerprint(st.nodes)
    expect(fp2).not.toBe(fp1)
    const b = getIndex(st.nodes)
    expect(b).not.toBe(a)
    expect(candidates(b, "项目进度").has("extra")).toBe(true)
  })
})
