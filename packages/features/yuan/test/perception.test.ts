import { describe, expect, test } from "bun:test"
import { emptyState } from "../src/core/schema"
import { describePercept, humanGap, perceive, silenceOf } from "../src/layers/perception"
import { describeRelation, readRelation } from "../src/layers/psychology"
import { runConsciousness } from "../src/layers/consciousness"

const NOW = 1_800_000_000_000

describe("听觉 · 声音特征", () => {
  test("感叹号和强调词会抬高音量", () => {
    const loud = perceive("这也太好用了吧！！！", { now: NOW })
    const flat = perceive("这个还行", { now: NOW })
    expect(loud.volume).toBeGreaterThan(flat.volume)
    expect(loud.volume).toBeGreaterThan(0.6)
  })

  test("句子越短语速越快", () => {
    const fast = perceive("在吗", { now: NOW })
    const slow = perceive("明天下午三点开会，记得把材料带上", { now: NOW })
    expect(fast.pace).toBeGreaterThan(slow.pace)
  })

  test("省略号和短句让步子断续、迟疑", () => {
    const p = perceive("嗯……那个，我可能不行", { now: NOW })
    expect(p.pause).toBeGreaterThanOrEqual(0.5)
    expect(p.tremor).toBeGreaterThanOrEqual(0.5)
  })

  test("只有真的拖尾才算没说完", () => {
    expect(perceive("我今天可能去不了，那个……", { now: NOW }).trailing).not.toBe("")
    expect(perceive("这个功能已经做完了", { now: NOW }).trailing).toBe("")
  })

  test("沉默长度与说法", () => {
    expect(silenceOf(0)).toBe(0)
    expect(silenceOf(5 * 60_000)).toBeLessThan(0.2)
    expect(silenceOf(6 * 3600_000)).toBeGreaterThan(0.5)
    expect(humanGap(6 * 3600_000)).toContain("小时")
    expect(humanGap(26 * 3600_000)).toContain("天")
  })

  test("长时间沉默会被听见", () => {
    const lines = describePercept(perceive("在吗", { now: NOW, gapMs: 6 * 3600_000 }))
    expect(lines.some((l) => l.includes("这段沉默"))).toBe(true)
    const line = lines.find((l) => l.includes("这段沉默")) || ""
    expect(line.length).toBeLessThan(40)
  })

  test("一口气说完的句子没有停顿", () => {
    const p = perceive("这个功能已经做完了", { now: NOW })
    expect(p.pause).toBeLessThan(0.3)
  })
})

describe("听觉 · 听出意图", () => {
  test("分类", () => {
    expect(perceive("帮我改一下这个文件", { now: NOW }).intent).toBe("求")
    expect(perceive("为什么天空是蓝的？", { now: NOW }).intent).toBe("问")
    expect(perceive("今天好累，不想动了", { now: NOW }).intent).toBe("发泄")
    expect(perceive("最近有点心累", { now: NOW }).intent).toBe("发泄")
    expect(perceive("哈哈哈你猜", { now: NOW }).intent).toBe("玩笑")
    expect(perceive("嗯", { now: NOW }).intent).toBe("沉默")
  })

  test("情绪与强度沿用词表", () => {
    const p = perceive("唉，好累，想哭", { now: NOW })
    expect(p.emotion).toBe("委屈")
    expect(p.intensity).toBeGreaterThan(0.7)
  })
})

describe("听觉 · 句间变化", () => {
  test("音量突然上来会被听见", () => {
    const a = perceive("我想问个事", { now: NOW })
    const b = perceive("快点！！", { now: NOW + 60_000, prev: a })
    expect(b.shift).toBeDefined()
    expect(b.shift!.volume).toBeGreaterThan(0)
  })

  test("上一句太短就不比（没有可比的声音）", () => {
    const a = perceive("嗯", { now: NOW })
    const b = perceive("快点！！", { now: NOW + 60_000, prev: a })
    expect(b.shift).toBeUndefined()
  })

  test("隔太久就不比了", () => {
    const a = perceive("我想问个事", { now: NOW })
    const b = perceive("快点！！", { now: NOW + 30 * 60_000, prev: a })
    expect(b.shift).toBeUndefined()
  })

  test("连续三轮都很短 → 参与度在掉", () => {
    const st = emptyState()
    let r = runConsciousness("在", { st, save: false, now: NOW })
    r = runConsciousness("嗯", { st, save: false, now: NOW + 1000 })
    r = runConsciousness("哦", { st, save: false, now: NOW + 2000 })
    expect(r.percept.quiet).toBe(true)
    expect(r.workspace).toEqual([])
  })
})

describe("心理学读数", () => {
  test("人际环状：亲近与主导", () => {
    const close = readRelation("谢谢你呀，我最近有点累")
    expect(close.closeness).toBeGreaterThanOrEqual(0.68)

    const polite = readRelation("能不能帮我看一下，麻烦你了")
    expect(polite.dominance).toBeLessThanOrEqual(0.3)

    const bossy = readRelation("赶紧给我改掉")
    expect(bossy.dominance).toBeGreaterThan(0.72)
  })

  test("难开口的话有铺垫（偏好结构）", () => {
    const rel = readRelation("嗯……那个，其实我可能不行")
    expect(rel.preface).toBe(true)
    expect(rel.hedged).toBeGreaterThan(0)
  })

  test("求确认不是查岗（依恋抗议行为）", () => {
    expect(readRelation("你是不是生气了，还在吗").protest).toBeGreaterThanOrEqual(0.5)
    expect(readRelation("明天开会").protest).toBe(0)
  })

  test("改口、自我聚焦、绝对化", () => {
    expect(readRelation("不是，我是说另一个文件").repair).toBe(true)
    expect(readRelation("我觉得我不行，我什么都不想干").selfFocus).toBeGreaterThan(0.5)
    expect(readRelation("我总是这样，从来没人管我").absolutist).toBeGreaterThanOrEqual(2)
  })

  test("描述最多两句，普通聊天不加话", () => {
    expect(describeRelation(readRelation("明天下午开会")).length).toBe(0)
    const many = describeRelation(readRelation("嗯……那个，其实我可能不行，你是不是生气了，还在吗"))
    expect(many.length).toBeLessThanOrEqual(2)
  })
})

describe("注入文本", () => {
  test("第一行是听到，且不夹带原文长段", () => {
    const text = "嗯……那个，其实我可能不行"
    const lines = describePercept(perceive(text, { now: NOW }))
    expect(lines[0].startsWith("- 听到：")).toBe(true)
    for (const l of lines) expect(l.length).toBeLessThan(70)
  })

  test("反话会多一行「话里有话」，真话不加", () => {
    const ironic = describePercept(perceive("呵呵", { now: NOW }))
    expect(ironic.some((l) => l.includes("话里有话"))).toBe(true)
    const plain = describePercept(perceive("明天下午开会", { now: NOW }))
    expect(plain.some((l) => l.includes("话里有话"))).toBe(false)
  })
})
