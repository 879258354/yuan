import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { getDataPaths, setDataRoot } from "../../../core/data/src/paths"
import { emptyState } from "../src/core/schema"
import {
  ageOfDay,
  appendDay,
  appendTurn,
  buildDayRecord,
  dayKey,
  daysFile,
  describeDays,
  maybeArchive,
  readDays,
  readTurns,
  recallDays,
} from "../src/core/diary"
import { runConsciousness } from "../src/layers/consciousness"

const ORIGINAL_ROOT = getDataPaths().root
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "yuan-diary-"))
// 固定本地时间：2026-03-01 12:00 / 2026-03-02 12:00
const DAY1 = new Date(2026, 2, 1, 12, 0, 0).getTime()
const DAY2 = new Date(2026, 2, 2, 12, 0, 0).getTime()

function freshRoot(name: string) {
  const r = path.join(ROOT, name)
  setDataRoot(r)
  fs.mkdirSync(path.dirname(daysFile()), { recursive: true })
  return r
}

beforeAll(() => {
  freshRoot("init")
})

afterAll(() => {
  setDataRoot(ORIGINAL_ROOT)
})

function streamEntry(at: number, text: string, emotion = "平静") {
  return { at, emotion, intent: "说", label: text.slice(0, 12), text }
}

describe("跨天归档 · 基础", () => {
  test("dayKey / ageOfDay 按本地零点算", () => {
    expect(ageOfDay(dayKey(DAY1), DAY2)).toBe(1)
    expect(ageOfDay(dayKey(DAY2), DAY2)).toBe(0)
  })

  test("buildDayRecord 从流里压出一天，appendDay/readDays 往返", () => {
    freshRoot("basic")
    const st = emptyState()
    st.layers = {
      l1: { brightness: {}, updatedAt: DAY1 },
      l2: { workspace: [], capacity: 7, updatedAt: DAY1 },
      l5: {
        stream: [
          streamEntry(DAY1, "你能不能帮我看下登录那块，报错了"),
          streamEntry(DAY1 + 60_000, "今天好累，不想动", "委屈"),
        ],
        arc: "有点低下去",
        updatedAt: DAY1,
      },
    }
    const rec = buildDayRecord(st, dayKey(DAY1), DAY2)
    expect(rec).not.toBeNull()
    expect(rec!.turns).toBe(2)
    expect(rec!.topics.length).toBeGreaterThan(0)
    expect(rec!.summary).toContain("2 句")
    expect(rec!.arc).toBe("有点低下去")

    appendDay(rec!)
    const days = readDays()
    expect(days.length).toBe(1)
    expect(days[0].day).toBe(dayKey(DAY1))
  })

  test("空的一天不产出记录", () => {
    freshRoot("empty-day")
    const st = emptyState()
    st.layers = {
      l1: { brightness: {}, updatedAt: DAY1 },
      l2: { workspace: [], capacity: 7, updatedAt: DAY1 },
      l5: { stream: [], arc: "", updatedAt: DAY1 },
    }
    expect(buildDayRecord(st, dayKey(DAY1), DAY2)).toBeNull()
  })
})

describe("跨天归档 · 滚动", () => {
  test("跨天归档一次，同一天不重复", () => {
    freshRoot("rolling")
    const st = emptyState()
    st.layers = {
      l1: { brightness: {}, updatedAt: DAY1 },
      l2: { workspace: [], capacity: 7, updatedAt: DAY1 },
      l5: { stream: [streamEntry(DAY1, "今天好累，不想动", "委屈")], arc: "一直没缓过来", updatedAt: DAY1 },
    }
    expect(maybeArchive(st, DAY2)).toBe(true)
    expect(st.layers?.l5?.lastDay).toBe(dayKey(DAY2))
    expect(maybeArchive(st, DAY2)).toBe(false)
    expect(readDays().length).toBe(1)
  })

  test("没有上一天的内容就不写空记录", () => {
    freshRoot("nothing")
    const st = emptyState()
    expect(maybeArchive(st, DAY2)).toBe(false)
    expect(readDays().length).toBe(0)
  })
})

describe("跨天归档 · 想起", () => {
  test("被问到「上次」才说，并按天说清楚", () => {
    freshRoot("ask")
    const st = emptyState()
    st.layers = {
      l1: { brightness: {}, updatedAt: DAY1 },
      l2: { workspace: [], capacity: 7, updatedAt: DAY1 },
      l5: { stream: [streamEntry(DAY1, "今天好累，不想动", "委屈")], arc: "一直没缓过来", updatedAt: DAY1 },
    }
    expect(maybeArchive(st, DAY2)).toBe(true)

    const lines = describeDays("上次聊得怎么样", DAY2)
    expect(lines.length).toBe(1)
    expect(lines[0]).toContain("上次（昨天）")
    expect(lines[0]).toContain("有点低下去")

    // 没被问、话题也不重合 → 不打扰
    expect(describeDays("今天天气不错", DAY2)).toEqual([])
  })

  test("被问到「上次」时连续带出最近两天", () => {
    freshRoot("two-days")
    const st = emptyState()
    const DAY3 = new Date(2026, 2, 3, 12, 0, 0).getTime()
    runConsciousness("第一天 登录报错", { st, save: false, now: DAY1 })
    runConsciousness("第二天 还是没好", { st, save: false, now: DAY2 })
    runConsciousness("第三天 在吗", { st, save: false, now: DAY3 })
    expect(readDays().length).toBe(2)

    const lines = describeDays("上次聊得怎么样", DAY3)
    expect(lines.length).toBe(2)
    expect(lines[0]).toContain("上次（前天）")
    expect(lines[1]).toContain("上次（昨天）")
  })

  test("话题重合会主动想起", () => {
    freshRoot("topic")
    const st = emptyState()
    st.layers = {
      l1: { brightness: {}, updatedAt: DAY1 },
      l2: { workspace: [], capacity: 7, updatedAt: DAY1 },
      l5: { stream: [streamEntry(DAY1, "你能不能帮我看下登录那块，报错了")], arc: "", updatedAt: DAY1 },
    }
    maybeArchive(st, DAY2)

    const lines = describeDays("登录那块后来怎么样了", DAY2)
    expect(lines.length).toBe(1)
    expect(lines[0]).toContain("想起 昨天")
    expect(recallDays("登录那块", 2, DAY2).length).toBe(1)
  })

  test("没有归档 → 什么都不说", () => {
    freshRoot("empty")
    expect(describeDays("上次聊得怎么样", DAY2)).toEqual([])
  })
})

describe("跨天归档 · 管线", () => {
  test("跨天第一次跑意识时自动归档上一天", () => {
    freshRoot("pipe")
    const st = emptyState()
    runConsciousness("今天好累，不想动", { st, save: false, now: DAY1 })
    runConsciousness("还是不想动", { st, save: false, now: DAY1 + 60_000 })
    expect(readDays().length).toBe(0)

    runConsciousness("在吗", { st, save: false, now: DAY2 })
    expect(st.layers?.l5?.lastDay).toBe(dayKey(DAY2))
    const days = readDays()
    expect(days.length).toBe(1)
    expect(days[0].day).toBe(dayKey(DAY1))
    expect(days[0].turns).toBe(2)

    // 同一天再跑不会重复归档
    runConsciousness("早上好", { st, save: false, now: DAY2 + 60_000 })
    expect(readDays().length).toBe(1)
  })
})

describe("跨天归档 · 逐日落盘", () => {
  test("appendTurn/readTurns 往返", () => {
    freshRoot("turns")
    appendTurn(dayKey(DAY1), streamEntry(DAY1, "第一句"))
    appendTurn(dayKey(DAY1), streamEntry(DAY1 + 1000, "第二句"))
    const turns = readTurns(dayKey(DAY1))
    expect(turns.length).toBe(2)
    expect(turns[0].text).toBe("第一句")
  })

  test("归档优先读落盘文件，不受 20 条上限影响", () => {
    freshRoot("filewins")
    for (let i = 0; i < 30; i++) appendTurn(dayKey(DAY1), streamEntry(DAY1 + i * 1000, `第 ${i} 句 登录报错`))
    // state 里只留最后 20 条（模拟滚动上限）
    const st = emptyState()
    st.layers = {
      l1: { brightness: {}, updatedAt: DAY1 },
      l2: { workspace: [], capacity: 7, updatedAt: DAY1 },
      l5: {
        stream: Array.from({ length: 20 }, (_, i) => streamEntry(DAY1 + (10 + i) * 1000, `第 ${10 + i} 句`)),
        arc: "",
        updatedAt: DAY1,
      },
    }
    const rec = buildDayRecord(st, dayKey(DAY1), DAY2)
    expect(rec).not.toBeNull()
    expect(rec!.turns).toBe(30)
  })

  test("没有落盘文件时回退到 state 缓冲", () => {
    freshRoot("fallback")
    const st = emptyState()
    st.layers = {
      l1: { brightness: {}, updatedAt: DAY1 },
      l2: { workspace: [], capacity: 7, updatedAt: DAY1 },
      l5: { stream: [streamEntry(DAY1, "只有缓冲里的一句")], arc: "", updatedAt: DAY1 },
    }
    const rec = buildDayRecord(st, dayKey(DAY1), DAY2)
    expect(rec!.turns).toBe(1)
  })

  test("管线：save:true 时逐句落盘，归档完整", () => {
    freshRoot("pipe-save")
    const st = emptyState()
    for (let i = 0; i < 30; i++) {
      runConsciousness(`第 ${i} 句 登录报错`, { st, save: true, now: DAY1 + i * 60_000 })
    }
    expect(readTurns(dayKey(DAY1)).length).toBe(30)

    runConsciousness("在吗", { st, save: true, now: DAY2 })
    const days = readDays()
    expect(days.length).toBe(1)
    expect(days[0].day).toBe(dayKey(DAY1))
    expect(days[0].turns).toBe(30)
  })
})
