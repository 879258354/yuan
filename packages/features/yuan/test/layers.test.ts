import { describe, expect, test } from "bun:test"
import { emptyState, type YuanNode, type YuanState } from "../src/core/schema"
import { computeBrightness } from "../src/layers/l1-signal"
import { ignite } from "../src/layers/l2-workspace"
import { runConsciousness } from "../src/layers/consciousness"

const NOW = 1_800_000_000_000

function makeNode(id: string, text: string, extra: Partial<YuanNode> = {}): YuanNode {
  return {
    id,
    title: text.slice(0, 12),
    emo: "平静",
    layer: 2,
    strength: 0.5,
    use: 0,
    imprinted: false,
    createdAt: NOW,
    lastUsed: NOW,
    tags: [],
    text,
    ...extra,
  }
}

function baseState(nodes: YuanNode[]): YuanState {
  const st = emptyState()
  st.nodes = Object.fromEntries(nodes.map((n) => [n.id, n]))
  return st
}

describe("L1 觉亮度", () => {
  test("语义相关的节点更亮", () => {
    const st = baseState([
      makeNode("a", "项目进度正常，测试通过"),
      makeNode("b", "今天晚饭吃什么"),
    ])
    const b = computeBrightness(st, "项目进度怎么样", NOW)
    expect(b.a).toBeGreaterThan(b.b)
  })

  test("情绪一致的内容更亮（横切调制）", () => {
    const st = baseState([
      makeNode("a", "同一件事", { emo: "开心" }),
      makeNode("b", "同一件事", { emo: "委屈" }),
    ])
    st.mood = { current: "开心", intensity: 0.8, history: [], updatedAt: NOW }
    const b = computeBrightness(st, "随便说说", NOW)
    expect(b.a).toBeGreaterThan(b.b)
  })

  test("亮度封顶 0~1", () => {
    const st = baseState([makeNode("a", "项目", { strength: 1, use: 999, imprinted: true })])
    const b = computeBrightness(st, "项目", NOW)
    expect(b.a).toBeLessThanOrEqual(1)
    expect(b.a).toBeGreaterThanOrEqual(0)
  })
})

describe("L2 意识台", () => {
  test("按亮度排序、容量封顶、低于阈值不进", () => {
    const nodes = {
      a: makeNode("a", "A"),
      b: makeNode("b", "B"),
      c: makeNode("c", "C"),
      d: makeNode("d", "D"),
    }
    const ws = ignite({ a: 0.9, b: 0.8, c: 0.2, d: 0.7 }, nodes, { capacity: 2, threshold: 0.3, now: NOW })
    expect(ws.map((w) => w.id)).toEqual(["a", "b"])
    expect(ws[0].brightness).toBeGreaterThanOrEqual(ws[1].brightness)
  })

  test("宁缺毋滥：全低于阈值时为空", () => {
    const nodes = { a: makeNode("a", "A") }
    expect(ignite({ a: 0.1 }, nodes, { threshold: 0.3, now: NOW })).toEqual([])
  })
})

describe("意识管线 M1", () => {
  test("runConsciousness 计算并写回 layers（不落盘）", () => {
    const st = baseState([
      makeNode("a", "项目进度正常"),
      makeNode("b", "晚饭吃什么"),
    ])
    const r = runConsciousness("项目进度", { st, save: false, now: NOW })
    expect(r.workspace.length).toBeGreaterThan(0)
    expect(st.layers?.l1.brightness.a).toBeGreaterThan(0)
    expect(st.layers?.l2.workspace.map((w) => w.id)).toEqual(r.workspace.map((w) => w.id))
  })
})
