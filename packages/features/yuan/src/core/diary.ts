/* 跨天归档：把 L0–L5 的读数按天存成一份「日记」
   元不只是这一轮的人——他该记得上次那次聊到最后也没缓过来。
   追加写（append-only），不覆盖、不删除；读取只在被问到时才发生。
   路径统一走 getDataPaths()，不在模块顶层定死（测试可换目录）。 */
import * as fs from "node:fs"
import * as path from "node:path"
import { getDataPaths } from "../../../../core/data/src/paths"
import { bigrams } from "./text"
import { arcFrom } from "../layers/l5-narrative"
import type { DayRecord, StreamEntry, YuanState } from "./schema"

export function daysFile(): string {
  return getDataPaths().yuan.days
}

export function dayFile(day: string): string {
  return path.join(getDataPaths().yuan.daysDir, `${day}.jsonl`)
}

/* 每一天的原始流单独落盘：每句一行，追加写。
   这样「那天聊了什么」不依赖 state 里那个 20 条的滚动缓冲，多久都不会丢。 */
export function appendTurn(day: string, entry: StreamEntry): void {
  try {
    const f = dayFile(day)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.appendFileSync(f, JSON.stringify(entry) + "\n", "utf-8")
  } catch {}
}

export function readTurns(day: string): StreamEntry[] {
  try {
    const out: StreamEntry[] = []
    for (const l of fs.readFileSync(dayFile(day), "utf-8").split("\n")) {
      if (!l.trim()) continue
      try { out.push(JSON.parse(l)) } catch {}
    }
    return out
  } catch {
    return []
  }
}

export function dayKey(now = Date.now()): string {
  const d = new Date(now)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/* 某一天（YYYY-MM-DD）距今天几天——按本地零点算，避免把「今天」说成「昨天」 */
export function ageOfDay(day: string, now = Date.now()): number {
  const a = Date.parse(dayKey(now) + "T00:00:00")
  const b = Date.parse(day + "T00:00:00")
  if (isNaN(a) || isNaN(b)) return 999
  return Math.max(0, Math.floor((a - b) / 86400000))
}

export function readDays(limit = 60): DayRecord[] {
  try {
    const lines = fs.readFileSync(daysFile(), "utf-8").split("\n").filter(Boolean)
    const out: DayRecord[] = []
    for (const l of lines) {
      try { out.push(JSON.parse(l)) } catch {}
    }
    return out.slice(-limit)
  } catch {
    return []
  }
}

export function appendDay(rec: DayRecord): void {
  try {
    fs.appendFileSync(daysFile(), JSON.stringify(rec) + "\n", "utf-8")
  } catch {}
}

/* 从某一天的流里压出一条记录：聊了几句、聊到什么、最后什么走势
   优先读那一天的落盘文件（完整、不受 20 条上限影响）；
   老数据没有文件，回退到 state 里的滚动缓冲。 */
export function buildDayRecord(st: YuanState, day: string, now = Date.now()): DayRecord | null {
  const fileTurns = readTurns(day)
  const stream: StreamEntry[] = fileTurns.length
    ? fileTurns
    : (st.layers?.l5?.stream || []).filter((e) => dayKey(e.at) === day)
  if (!stream.length) return null
  const freq: Record<string, number> = {}
  const grams: string[] = []
  const seen = new Set<string>()
  for (const e of stream) {
    for (const g of bigrams(e.text || e.label || "")) {
      freq[g] = (freq[g] || 0) + 1
      if (!seen.has(g)) { seen.add(g); grams.push(g) }
    }
  }
  const topics = Object.entries(freq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([g]) => g)
  const last = stream[stream.length - 1]
  return {
    day,
    turns: stream.length,
    topics,
    grams: grams.slice(0, 60),
    arc: arcFrom(stream.map((e) => e.emotion)),
    summary: `聊了 ${stream.length} 句，最后是「${last.label || "没说什么"}」`,
    at: now,
  }
}

/* 跨天滚动：新的一天第一次跑意识时，把上一天归档（只归档一次）
   调用方负责把 l5.lastDay 写成今天。 */
export function maybeArchive(st: YuanState, now = Date.now()): boolean {
  const today = dayKey(now)
  const stream: StreamEntry[] = st.layers?.l5?.stream || []
  const lastDay = st.layers?.l5?.lastDay
  const pending = lastDay || (stream.length ? dayKey(stream[stream.length - 1].at) : "")
  if (st.layers?.l5) st.layers.l5.lastDay = today
  if (!pending || pending === today) return false
  const rec = buildDayRecord(st, pending, now)
  if (!rec) return false
  appendDay(rec)
  return true
}

/* 按话题找过去的某一天；只认「有重合」的，不硬凑。
   用覆盖率（问句的 2-gram 有多少落在那天里）而不是 jaccard——
   否则聊得越久的那天越难被想起。 */
export function recallDays(query: string, limit = 2, now = Date.now()): DayRecord[] {
  const q = [...new Set(bigrams(query))]
  if (q.length < 2) return []
  return readDays()
    .map((r) => {
      const g = new Set(r.grams.length ? r.grams : bigrams(`${r.topics.join(" ")} ${r.summary}`))
      let inter = 0
      for (const x of q) if (g.has(x)) inter++
      return { r, inter, score: inter / q.length }
    })
    .filter((x) => x.inter >= 2 && x.score >= 0.25 && ageOfDay(x.r.day, now) <= 60)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.r)
}

export const ASKS_PAST = /之前|上次|那天|以前|上回|上次聊|之前聊|上回聊|那天聊/

/* 只在被问到、或真对得上时才说。
   被问到「上次/之前」时带出最近两天（有内容才带）——人的回忆不会只停在前一天。 */
export function describeDays(query: string, now = Date.now()): string[] {
  const days = readDays()
  if (!days.length) return []
  const recent = days.filter((r) => ageOfDay(r.day, now) <= 60)
  if (!recent.length) return []

  const whenOf = (day: string) => {
    const a = ageOfDay(day, now)
    return a === 0 ? "今天" : a === 1 ? "昨天" : a === 2 ? "前天" : `${a} 天前`
  }

  if (ASKS_PAST.test(query)) {
    return recent.slice(-2).map((r) =>
      `- 上次（${whenOf(r.day)}）：${r.summary}${r.arc ? "，" + r.arc : ""}`)
  }

  const hits = recallDays(query, 2, now)
  return hits.map((r) =>
    `- 想起 ${whenOf(r.day)} 聊过：${r.summary}${r.arc ? "，" + r.arc : ""}`)
}
