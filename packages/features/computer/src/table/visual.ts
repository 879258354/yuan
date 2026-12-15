// 视觉通道：不读属性，直接看屏幕上画出来的是什么。
//
// 做法：在 PrintWindow 抓图上找「长黑线」。WPS 的默认网格线是浅灰（亮度 ~200），
// 真实边框是深色（亮度 <120），所以找到的长线就是用户真正看得见的框线。
// 这条路径不依赖坐标对齐 —— 网格扫描差几像素也不影响结论。

import type { TableSpec } from "./spec"
import type { SheetState } from "./contracts"

export interface DarkLine {
  /** 横线是 y，竖线是 x（窗口内坐标） */
  at: number
  from: number
  to: number
}

/** 规范要求「应该有几条横线、几条竖线」 */
export function expectedLines(spec: TableSpec, rows: number, cols: number): { h: number; v: number } {
  const R = Math.max(1, rows)
  const C = Math.max(1, cols)
  let h = 0
  let v = 0
  if (spec.borders.outer !== "none") {
    h += 2
    v += 2
  }
  if (R >= 2 && spec.borders.headerBottom !== "none") h += 1
  if (R >= 3 && spec.borders.insideH !== "none") h += R - 2
  if (C >= 2 && spec.borders.insideV !== "none") v += C - 1
  return { h, v }
}

/** 只保留「够长」的线，过滤掉文字、箭头、其它小表残留 */
export function longLines(lines: DarkLine[]): DarkLine[] {
  const len = (l: DarkLine) => Math.abs(l.to - l.from)
  const max = lines.reduce((m, l) => Math.max(m, len(l)), 0)
  if (max < 60) return []
  return lines.filter((l) => len(l) >= max * 0.6)
}

export interface LookResult {
  ok: boolean
  /** 看到的横线 / 竖线条数 */
  hSeen: number
  vSeen: number
  /** 规范要求 */
  hWant: number
  vWant: number
  /** 边框包围盒（窗口内坐标），没有线时是 null */
  box: { x: number; y: number; w: number; h: number } | null
  text: string
}

export function lookReport(spec: TableSpec, st: SheetState, dark: { h: DarkLine[]; v: DarkLine[] }): LookResult {
  const hs = longLines(dark.h)
  const vs = longLines(dark.v)
  const want = expectedLines(spec, st.rows, st.cols)
  // 只做「有没有画出来」的底线判断：一条都没有 → 肯定不对。
  // 条数统计受缩放/抗锯齿影响，作为参考给出，不当成硬判定。
  const ok = (want.h === 0 || hs.length > 0) && (want.v === 0 || vs.length > 0)

  const hLen = hs.length ? Math.round(hs.reduce((s, l) => s + Math.abs(l.to - l.from), 0) / hs.length) : 0
  const vLen = vs.length ? Math.round(vs.reduce((s, l) => s + Math.abs(l.to - l.from), 0) / vs.length) : 0

  let box: LookResult["box"] = null
  const all = [...hs.map((l) => [l.from, l.to]), ...vs.map((l) => [l.from, l.to])]
  if (all.length) {
    const ys = hs.map((l) => l.at)
    const xs = vs.map((l) => l.at)
    const x0 = Math.min(...xs, ...all.map((a) => a[0]))
    const x1 = Math.max(...xs, ...all.map((a) => a[1]))
    const y0 = Math.min(...ys, ...hs.map((l) => l.at))
    const y1 = Math.max(...ys)
    if (x1 > x0 && y1 > y0) box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }

  const notes: string[] = []
  if (!ok) {
    if (want.h > 0 && hs.length === 0) notes.push("✗ 一条横框线都没看到 —— 属性可能写了，屏幕上没画出来")
    if (want.v > 0 && vs.length === 0) notes.push("✗ 一条竖框线都没看到 —— 属性可能写了，屏幕上没画出来")
  }

  const head = `视觉：横线 ${hs.length} 条（均长 ${hLen}px）· 竖线 ${vs.length} 条（均长 ${vLen}px）· 规范参考 ${want.h}/${want.v}`
  const tail = ok ? "线已经画出来了（条数以 1:1 图为准）" : ""
  return {
    ok,
    hSeen: hs.length,
    vSeen: vs.length,
    hWant: want.h,
    vWant: want.v,
    box,
    text: [head, ...notes, tail].filter(Boolean).join("\n"),
  }
}
