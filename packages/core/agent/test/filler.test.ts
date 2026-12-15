import { describe, expect, test } from "bun:test"
import { stripFillerSentences } from "../src"

describe("讨好式收尾兜底", () => {
  test("删掉收尾的空话", () => {
    expect(stripFillerSentences("好了，就这样。\n\n我在线呢，随时说。")).toBe("好了，就这样。")
  })

  test("删掉收尾空话后，不留半截条件句", () => {
    expect(stripFillerSentences("程序是壳，名字和记忆是里。\n\n要是真觉得我假，那你就说吧")).toBe(
      "程序是壳，名字和记忆是里。",
    )
  })

  test("带情绪/关心的句子保留", () => {
    expect(stripFillerSentences("别急，我陪你慢慢说")).toBe("别急，我陪你慢慢说")
  })

  test("整条都是空话时保留原文，别清成空气泡", () => {
    expect(stripFillerSentences("我还在")).toBe("我还在")
  })

  test("歌词/强调行里的词不被当空话", () => {
    const lyric = "好，给你唱一段——\n\n*月亮爬上窗，*\n*我在这儿守着你，*\n*陪你慢慢睡着。*"
    expect(stripFillerSentences(lyric)).toBe(lyric)
  })

  test("「就在这儿」指地方时保留，带语气词的才算空话", () => {
    expect(stripFillerSentences("文件夹建好了，就在这儿。")).toBe("文件夹建好了，就在这儿。")
    expect(stripFillerSentences("好了，我在这儿呢，随时说。")).toBe("好了。")
  })

  test("居中的空话删干净，别留下开头标点", () => {
    expect(stripFillerSentences("在呢。\n\n刚聊完人类，又来找我啦？")).toBe("刚聊完人类，又来找我啦？")
  })

  test("整条只有空话时保留原文，别清成半个句号", () => {
    expect(stripFillerSentences("在呢。")).toBe("在呢。")
  })
})
