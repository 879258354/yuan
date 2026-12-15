import { describe, expect, test } from "bun:test"
import {
  bigrams,
  emotionIntensity,
  emotionOf,
  hasOverlap,
  ironyOf,
  jaccard,
  layerOf,
  makeTitle,
  normTags,
  semanticTags,
} from "../src/core/text"
import { defaultAwareness, defaultMood, defaultResources, emptyState } from "../src/core/schema"

describe("core/text", () => {
  test("semanticTags 命中语义标签", () => {
    expect(semanticTags("我喜欢这个项目")).toContain("兴趣")
    expect(semanticTags("这是规矩，不能碰")).toContain("规矩")
    expect(semanticTags("")).toEqual([])
  })

  test("layerOf 分层", () => {
    expect(layerOf("这是底线，不可协商")).toBe(4)
    expect(layerOf("明天要交计划")).toBe(6)
    expect(layerOf("随便一句话")).toBe(2)
  })

  test("emotionOf 识别情绪", () => {
    expect(emotionOf("哈哈，太好了")).toBe("开心")
    expect(emotionOf("唉，好累，想哭")).toBe("委屈")
    expect(emotionOf("你好")).toBe("平静")
  })

  test("emotionIntensity 有基线且封顶 1", () => {
    expect(emotionIntensity("")).toBe(0.75)
    expect(emotionIntensity("太好了！！！")).toBeLessThanOrEqual(1)
  })

  test("ironyOf 认反话，不误伤真话", () => {
    expect(ironyOf("呵呵")).toBeGreaterThanOrEqual(0.5)
    expect(ironyOf("好好好，你说的都对")).toBeGreaterThanOrEqual(0.5)
    expect(ironyOf("你真行")).toBeGreaterThanOrEqual(0.4)
    expect(ironyOf("我没事，就是有点累")).toBeGreaterThanOrEqual(0.5)
    // 真心的夸奖/正常的没事不该被当成反话
    expect(ironyOf("你做得真棒，谢谢你")).toBe(0)
    expect(ironyOf("我没事")).toBe(0)
    expect(ironyOf("今天挺好的")).toBe(0)
  })

  test("LOW_SPIRIT 认口语低落词", () => {
    expect(emotionOf("最近有点心累")).toBe("委屈")
    expect(emotionOf("我快撑不住了")).toBe("委屈")
    expect(emotionOf("好焦虑，睡不着")).toBe("委屈")
    expect(emotionOf("一个人挺孤独的")).toBe("委屈")
    expect(emotionOf("今天挺好的")).toBe("满足")
    expect(emotionOf("我不累")).toBe("平静")
  })

  test("jaccard / bigrams / hasOverlap", () => {
    expect(jaccard(["a", "b"], ["b", "c"])).toBeCloseTo(1 / 3)
    expect(bigrams("项目进度")).toContain("项目")
    expect(hasOverlap("项目进度", "今天项目进度不错")).toBe(true)
    expect(hasOverlap("abc", "xyz")).toBe(false)
  })

  test("normTags / makeTitle", () => {
    expect(normTags("a, b c")).toEqual(["a", "b", "c"])
    expect(normTags(["x", " y ", ""])).toEqual(["x", "y"])
    const long = makeTitle("一二三四五六七八九十一二三四五六七八九十一二三四五")
    expect(long.endsWith("…")).toBe(true)
    expect(long.length).toBe(25)
  })
})

describe("core/schema", () => {
  test("默认值", () => {
    expect(defaultResources()).toEqual({ trust: 50, energy: 50 })
    expect(defaultAwareness().testing).toBe(0)
    expect(defaultMood().current).toBe("平静")
  })

  test("emptyState 结构稳定（M0 仍是 v1）", () => {
    const st = emptyState()
    expect(st.version).toBe(1)
    expect(st.nodes).toEqual({})
    expect(st.edges).toEqual([])
    expect(st.stats).toEqual({ learnCount: 0, recallCount: 0, ignoredCount: 0 })
    expect(st.awareness?.testing).toBe(0)
    expect(st.mood?.current).toBe("平静")
  })
})
