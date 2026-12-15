import { describe, expect, test } from "bun:test"
import { emptyState } from "../src/core/schema"
import { perceive } from "../src/layers/perception"
import { runConsciousness } from "../src/layers/consciousness"
import {
  SURPRISE_COOLDOWN_MS,
  SURPRISE_ERROR,
  describeSurprise,
  isSurprised,
  makePrior,
  measureError,
  substantialPrior,
} from "../src/layers/l3-prediction"

const NOW = 1_800_000_000_000

describe("L3 预测 · 误差", () => {
  test("接着同一件事说，误差低", () => {
    const a = perceive("登录那块报错了", { now: NOW })
    const prior = makePrior("登录那块报错了", a, [], NOW)
    const b = perceive("登录那块还是报错", { now: NOW + 1000 })
    expect(measureError(prior, "登录那块还是报错", b)).toBeLessThan(0.5)
  })

  test("换话题又换语气，误差高", () => {
    const a = perceive("登录那块报错了", { now: NOW })
    const prior = makePrior("登录那块报错了", a, [], NOW)
    const b = perceive("算了，先吃饭吧", { now: NOW + 1000 })
    expect(measureError(prior, "算了，先吃饭吧", b)).toBeGreaterThan(0.7)
  })

  test("只有语气变也算偏", () => {
    const a = perceive("这个方案能行", { now: NOW })
    const prior = makePrior("这个方案能行", a, [], NOW)
    const b = perceive("这个方案能行，唉……", { now: NOW + 1000 })
    expect(b.emotion).toBe("委屈")
    expect(measureError(prior, "这个方案能行，唉……", b)).toBeGreaterThanOrEqual(0.2)
  })
})

describe("L3 预测 · 什么时候才「咦」", () => {
  test("随口一句不构成预期", () => {
    const short = makePrior("在吗", perceive("在吗", { now: NOW }), [], NOW)
    expect(substantialPrior(short)).toBe(false)
    expect(isSurprised(0.95, short, NOW, 0)).toBe(false)
  })

  test("有实质内容 + 对不上 + 没刚惊讶过", () => {
    const prior = makePrior("登录那块报错了", perceive("登录那块报错了", { now: NOW }), [], NOW)
    expect(substantialPrior(prior)).toBe(true)
    expect(isSurprised(SURPRISE_ERROR + 0.1, prior, NOW, 0)).toBe(true)
    expect(isSurprised(0.5, prior, NOW, 0)).toBe(false)
    // 刚惊讶过就先憋着
    expect(isSurprised(0.95, prior, NOW, NOW - 1000)).toBe(false)
    expect(isSurprised(0.95, prior, NOW, NOW - SURPRISE_COOLDOWN_MS - 1)).toBe(true)
  })

  test("没有上一轮的预期就不说话", () => {
    expect(describeSurprise(null, 0.9, NOW, 0)).toEqual([])
  })
})

describe("L3 预测 · 管线", () => {
  test("第一轮没预期；第二轮有；跳题时会「咦」，且不会连着喊", () => {
    const st = emptyState()
    const r1 = runConsciousness("登录那块报错了", { st, save: false, now: NOW })
    expect(r1.error).toBe(0)
    expect(r1.surprised).toBe(false)
    expect(st.layers?.l3?.prior).not.toBeNull()

    const r2 = runConsciousness("登录那块还是报错", { st, save: false, now: NOW + 60_000 })
    expect(r2.error).toBeGreaterThan(0)
    expect(r2.error).toBeLessThan(0.6)
    expect(r2.surprised).toBe(false)

    const r3 = runConsciousness("算了，先吃饭吧", { st, save: false, now: NOW + 120_000 })
    expect(r3.error).toBeGreaterThan(0.7)
    expect(r3.surprised).toBe(true)
    expect(describeSurprise(r3.prior, r3.error, NOW + 120_000, 0)[0]).toContain("拐到别处")

    // 一分钟后又跳一次：还没到五分钟，不再喊
    const r4 = runConsciousness("我们聊点别的吧，说说那个页面", { st, save: false, now: NOW + 180_000 })
    expect(r4.surprised).toBe(false)
  })
})
