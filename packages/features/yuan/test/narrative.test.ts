import { describe, expect, test } from "bun:test"
import { emptyState } from "../src/core/schema"
import { perceive } from "../src/layers/perception"
import { runConsciousness } from "../src/layers/consciousness"
import { describeNarrative, narrate } from "../src/layers/l5-narrative"
import type { MetaRead } from "../src/layers/l4-metacognition"

const NOW = 1_800_000_000_000

function narr(texts: string[], error = 0) {
  const recent = texts.slice(0, -1).map((t, i) => perceive(t, { now: NOW + i * 60_000 }))
  const p = perceive(texts[texts.length - 1], { now: NOW + texts.length * 60_000 })
  const meta = { conflict: 0, contradiction: 0, mismatch: 0, strategy: "直接答", reflection: "" } as MetaRead
  return narrate(p, meta, recent, null, error, NOW + texts.length * 60_000)
}

describe("L5 叙事自我", () => {
  test("一直低着 → 没缓过来", () => {
    expect(narr(["今天好累", "还是不想动", "唉"]).arc).toBe("一直没缓过来")
  })

  test("低着然后松了 → 缓过来一点了", () => {
    expect(narr(["今天好累", "还是不想动", "先吃饭吧"]).arc).toBe("缓过来一点了")
  })

  test("从好到坏 → 低下去", () => {
    expect(narr(["哈哈今天不错", "但是有点累"]).arc).toBe("有点低下去")
  })

  test("平着的不编故事", () => {
    expect(narr(["项目进度怎么样", "明天开会"]).arc).toBe("")
  })

  test("跳题被拐弯", () => {
    expect(narr(["登录那块报错了", "先吃饭吧？"], 0.8).arc).toBe("被拐了个弯")
  })

  test("只有走势才注入", () => {
    expect(describeNarrative(narr(["项目进度怎么样", "明天开会"]))).toEqual([])
    expect(describeNarrative(narr(["今天好累", "还是不想动", "唉"]))[0]).toContain("我这几轮")
  })
})

describe("L5 叙事自我 · 管线", () => {
  test("流会累积、封顶、落盘", () => {
    const st = emptyState()
    runConsciousness("今天好累", { st, save: false, now: NOW })
    runConsciousness("还是不想动", { st, save: false, now: NOW + 60_000 })
    const r3 = runConsciousness("唉", { st, save: false, now: NOW + 120_000 })
    expect(st.layers?.l5?.stream.length).toBe(3)
    expect(st.layers?.l5?.arc).toBe("一直没缓过来")
    expect(describeNarrative(r3.narrative)[0]).toContain("我这几轮")

    for (let i = 0; i < 30; i++) runConsciousness("嗯", { st, save: false, now: NOW + 200_000 + i * 60_000 })
    expect(st.layers?.l5?.stream.length).toBe(20)
  })
})
