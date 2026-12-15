import { describe, expect, test } from "bun:test"
import { emptyState, type YuanState } from "../src/core/schema"
import { perceive } from "../src/layers/perception"
import { runConsciousness } from "../src/layers/consciousness"
import { CONFLICT_HIGH, describeMeta, metacognize, mismatchOf } from "../src/layers/l4-metacognition"

const NOW = 1_800_000_000_000

function meta(text: string, error = 0, st?: YuanState) {
  const p = perceive(text, { now: NOW })
  return metacognize(p, text, error, null, st || emptyState())
}

describe("L4 元认知 · 自检", () => {
  test("嘴上说没事、语气是累 → 没底，先回应", () => {
    const m = meta("我没事，就是有点累")
    expect(m.mismatch).toBeGreaterThanOrEqual(0.5)
    expect(m.conflict).toBeGreaterThanOrEqual(CONFLICT_HIGH)
    expect(m.strategy).toBe("先回应")
    expect(describeMeta(m)[0]).toContain("没底")
  })

  test("真的没事 → 不打扰", () => {
    const m = meta("今天挺好的")
    expect(m.mismatch).toBe(0)
    expect(describeMeta(m)).toEqual([])
  })

  test("前后矛盾（改口）会抬高冲突", () => {
    const p = perceive("不是，我是说注册页", { now: NOW })
    expect(p.rel.repair).toBe(true)
    const m = metacognize(p, "不是，我是说注册页", 0.3, null, emptyState())
    expect(m.contradiction).toBeGreaterThanOrEqual(0.5)
    expect(m.conflict).toBeGreaterThan(0.2)
  })

  test("跳题 + 刚惊讶过 → 先确认", () => {
    const m = meta("算了，先吃饭吧", 0.8)
    expect(m.strategy).toBe("先确认")
  })

  test("累的时候少说：策略降级为先确认", () => {
    const st = emptyState()
    st.resources = { trust: 50, energy: 10 }
    const m = meta("项目进度怎么样", 0, st)
    expect(m.strategy).toBe("先确认")
    expect(m.reflection).toContain("没劲")
  })

  test("mismatchOf 只认字面否认 + 低落语气", () => {
    expect(mismatchOf("我没事，就是有点累", perceive("我没事，就是有点累", { now: NOW }))).toBeGreaterThan(0.5)
    expect(mismatchOf("我没事", perceive("我没事", { now: NOW }))).toBe(0)
  })

  test("反话/敷衍也算嘴和语气不是一套", () => {
    expect(mismatchOf("好好好，你说的都对", perceive("好好好，你说的都对", { now: NOW }))).toBeGreaterThan(0.5)
    expect(mismatchOf("呵呵", perceive("呵呵", { now: NOW }))).toBeGreaterThan(0.5)
    // 真心的夸奖不该被当成反话
    expect(mismatchOf("你做得真棒，谢谢你", perceive("你做得真棒，谢谢你", { now: NOW }))).toBe(0)
  })

  test("连着两轮低落之后说「我很好」→ 长样本也看出嘴硬", () => {
    const st = emptyState()
    runConsciousness("唉，心累", { st, save: false, now: NOW })
    runConsciousness("撑不住了", { st, save: false, now: NOW + 60_000 })
    const p = perceive("我很好", { now: NOW + 120_000 })
    // 这一句本身没有低落词，单看是「平静」——靠前面两轮才判得出来
    expect(p.emotion).toBe("平静")
    expect(mismatchOf("我很好", p, st, NOW + 120_000)).toBeGreaterThanOrEqual(0.5)
    const m = metacognize(p, "我很好", 0, null, st)
    expect(m.strategy).toBe("先回应")
  })

  test("只有一轮低落、或隔了一天 → 不硬判", () => {
    const st1 = emptyState()
    runConsciousness("唉，心累", { st: st1, save: false, now: NOW })
    expect(mismatchOf("我很好", perceive("我很好", { now: NOW + 60_000 }), st1, NOW + 60_000)).toBe(0)

    const st2 = emptyState()
    const DAY = 86400000
    runConsciousness("唉", { st: st2, save: false, now: NOW - DAY })
    runConsciousness("心累", { st: st2, save: false, now: NOW - DAY + 1000 })
    expect(mismatchOf("我很好", perceive("我很好", { now: NOW }), st2, NOW)).toBe(0)
  })

  test("真的开心起来就不往坏处想", () => {
    const st = emptyState()
    runConsciousness("唉，心累", { st, save: false, now: NOW })
    runConsciousness("撑不住了", { st, save: false, now: NOW + 60_000 })
    const p = perceive("哈哈我很好，太好了", { now: NOW + 120_000 })
    expect(mismatchOf("哈哈我很好，太好了", p, st, NOW + 120_000)).toBe(0)
  })
})

describe("L4 元认知 · 管线", () => {
  test("写入 state，且只在没底时注入一行", () => {
    const st = emptyState()
    runConsciousness("项目进度怎么样", { st, save: false, now: NOW })
    expect(st.layers?.l4?.strategy).toBe("直接答")
    const r2 = runConsciousness("我没事，就是有点累", { st, save: false, now: NOW + 60_000 })
    expect(r2.meta.strategy).toBe("先回应")
    expect(describeMeta(r2.meta).length).toBe(1)
  })
})
