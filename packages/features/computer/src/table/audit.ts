// 审计器：把规范展开成「每条边 / 每个属性」的检查项，再和回读的结构真值逐项比对。
//
// 这一层是纯函数，不碰 Windows、不碰文件，所以能被单元测试彻底覆盖。

import { RANK, FAMILY, ZH, trimColor, type BorderStyle, type TableSpec } from "./spec"
import type { AuditItem, CellState, Report, SheetState } from "./contracts"

export type EdgeName = "top" | "right" | "bottom" | "left"

/** 估算显示宽度：中文全角按 2 个字符算 */
export function textWidth(s: string): number {
  let w = 0
  for (const ch of s) {
    w += /[\u1100-\u115f\u2e80-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1
  }
  return w
}

export function colName(n: number): string {
  let s = ""
  let x = n
  while (x > 0) {
    const r = (x - 1) % 26
    s = String.fromCharCode(65 + r) + s
    x = Math.floor((x - 1) / 26)
  }
  return s
}

/** 1 基行列 → "A1" */
export function addrOf(row: number, col: number): string {
  return colName(col) + row
}

export function parseAddr(addr: string): { row: number; col: number } | null {
  const m = /^([A-Z]+)(\d+)$/.exec(String(addr).trim().toUpperCase())
  if (!m) return null
  let col = 0
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64)
  return { row: Number(m[2]), col }
}

/** 一条「应该是什么样」的检查项，cells 是它覆盖的所有格子边 */
export interface EdgeCheck {
  id: string
  area: string
  level: "gate" | "score"
  weight: number
  style: BorderStyle
  cells: Array<[number, number, EdgeName]>
}

function cellAt(st: SheetState, r: number, c: number): CellState | undefined {
  return st.cells[addrOf(r, c)]
}

/**
 * 取一条边的实际值。Excel 里 A1 的下边框和 A2 的上边框是同一条线，
 * 谁画得更重就以谁为准；否则后画的看不到。
 */
export function edgeActual(st: SheetState, r: number, c: number, edge: EdgeName): BorderStyle {
  const self = (cellAt(st, r, c)?.edges?.[edge] || "none") as BorderStyle
  let nb: BorderStyle = "none"
  if (edge === "top" && r > 1) nb = (cellAt(st, r - 1, c)?.edges?.bottom || "none") as BorderStyle
  if (edge === "bottom") nb = (cellAt(st, r + 1, c)?.edges?.top || "none") as BorderStyle
  if (edge === "left" && c > 1) nb = (cellAt(st, r, c - 1)?.edges?.right || "none") as BorderStyle
  if (edge === "right") nb = (cellAt(st, r, c + 1)?.edges?.left || "none") as BorderStyle
  return RANK[nb] > RANK[self] ? nb : self
}

/** 边是否达标：虚线族不能顶替实线族，粗细可以超出 */
export function edgePass(expect: BorderStyle, actual: BorderStyle): boolean {
  if (expect === "none") return actual === "none"
  if (actual === "none") return false
  if (FAMILY[actual] !== FAMILY[expect]) return false
  return RANK[actual] >= RANK[expect]
}

/** 规范 → 检查项清单 */
export function expandBorders(spec: TableSpec, rows: number, cols: number): EdgeCheck[] {
  const out: EdgeCheck[] = []
  const R = Math.max(1, rows)
  const C = Math.max(1, cols)
  const colRange = (r: number, e: EdgeName) => Array.from({ length: C }, (_, i) => [r, i + 1, e] as [number, number, EdgeName])
  const rowRange = (c: number, e: EdgeName) => Array.from({ length: R }, (_, i) => [i + 1, c, e] as [number, number, EdgeName])

  const add = (id: string, area: string, style: BorderStyle, level: "gate" | "score", weight: number, cells: Array<[number, number, EdgeName]>) => {
    if (!cells.length) return
    out.push({ id, area, style, level, weight, cells })
  }

  add("b-outer-top", `A1:${addrOf(1, C)}.top`, spec.borders.outer, "gate", 12, colRange(1, "top"))
  add("b-outer-bottom", `${addrOf(R, 1)}:${addrOf(R, C)}.bottom`, spec.borders.outer, "gate", 12, colRange(R, "bottom"))
  add("b-outer-left", `A1:${addrOf(R, 1)}.left`, spec.borders.outer, "score", 6, rowRange(1, "left"))
  add("b-outer-right", `${addrOf(1, C)}:${addrOf(R, C)}.right`, spec.borders.outer, "score", 6, rowRange(C, "right"))

  if (R >= 2) add("b-header-bottom", `${addrOf(1, 1)}:${addrOf(1, C)}.bottom`, spec.borders.headerBottom, "gate", 14, colRange(1, "bottom"))

  const innerRows: Array<[number, number, EdgeName]> = []
  for (let r = 2; r <= R - 1; r++) for (let c = 1; c <= C; c++) innerRows.push([r, c, "bottom"])
  add("b-inside-h", `A2:${addrOf(Math.max(2, R - 1), C)}.bottom`, spec.borders.insideH, "score", 9, innerRows)

  const innerCols: Array<[number, number, EdgeName]> = []
  for (let c = 1; c <= C - 1; c++) for (let r = 1; r <= R; r++) innerCols.push([r, c, "right"])
  add("b-inside-v", `${addrOf(1, 1)}:${addrOf(R, Math.max(1, C - 1))}.right`, spec.borders.insideV, "score", 9, innerCols)

  return out
}

/** 区域外是否有多余边框（最常见的丑：线画到表外） */
export function outsideBorderCells(st: SheetState): string[] {
  const bad: string[] = []
  for (const [addr, cell] of Object.entries(st.cells)) {
    const pos = parseAddr(addr)
    if (!pos) continue
    if (pos.row <= st.rows && pos.col <= st.cols) continue
    const e = cell.edges
    if (e && (e.top !== "none" || e.right !== "none" || e.bottom !== "none" || e.left !== "none")) bad.push(addr)
  }
  return bad
}

function sameColor(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a && !b) return true
  if (!a || !b) return false
  return trimColor(a) === trimColor(b)
}

/** 每类缺陷的扣分。宁可扣狠一点：误报好表比漏报坏表更伤信任 */
export function penaltyOf(id: string): number {
  if (id.startsWith("align-")) return 15
  if (id.startsWith("fmt-")) return 12
  if (id === "b-outer-top" || id === "b-outer-bottom") return 14
  if (id === "b-outer-left" || id === "b-outer-right") return 8
  if (id === "b-header-bottom") return 16
  if (id === "b-inside-h" || id === "b-inside-v") return 12
  if (id === "b-outside") return 14
  if (id === "h-bold") return 12
  if (id === "h-align") return 10
  if (id === "h-fill") return 8
  if (id === "col-width") return 12
  if (id === "row-height") return 15
  if (id === "stripe") return 8
  if (id === "fill-extra") return 15
  if (id === "overflow") return 12
  return 8
}

/** 主入口：规范 vs 结构真值 → 报告 */
export function audit(spec: TableSpec, st: SheetState): Report {
  const items: AuditItem[] = []
  const R = Math.max(1, st.rows)
  const C = Math.max(1, st.cols)

  // ---- 边框：逐条边检查 ----
  for (const chk of expandBorders(spec, R, C)) {
    let bad: string[] = []
    let seen: BorderStyle = "none"
    for (const [r, c, edge] of chk.cells) {
      const actual = edgeActual(st, r, c, edge)
      if (!edgePass(chk.style, actual)) {
        bad.push(addrOf(r, c) + "." + edge)
        if (FAMILY[actual] !== "none") seen = actual
      }
    }
    const actualText = bad.length === 0 ? ZH[chk.style] : bad.length === chk.cells.length ? "无" : `不一致（${bad.length}/${chk.cells.length} 处，如 ${bad[0]}）`
    items.push({
      id: chk.id,
      area: chk.area,
      expect: ZH[chk.style],
      actual: actualText,
      level: chk.level,
      weight: chk.weight,
      pass: bad.length === 0,
    })
  }

  // ---- 区域外多余线 ----
  const outside = outsideBorderCells(st)
  items.push({
    id: "b-outside",
    area: `区域外（>${R} 行 或 >${C} 列）`,
    expect: "无边框",
    actual: outside.length ? `${outside.length} 处：${outside.slice(0, 4).join("、")}` : "无",
    level: "gate",
    weight: 12,
    pass: outside.length === 0,
  })

  // ---- 表头：加粗 / 对齐 / 填充 ----
  const headerCells = Array.from({ length: C }, (_, i) => cellAt(st, 1, i + 1))
  if (spec.header.bold) {
    const notBold = headerCells.filter((c) => !c || !c.bold).length
    items.push({
      id: "h-bold",
      area: `A1:${addrOf(1, C)}`,
      expect: "加粗",
      actual: notBold ? `${notBold}/${C} 格未加粗` : "加粗",
      level: "gate",
      weight: 8,
      pass: notBold === 0,
    })
  }
  {
    const wrong = headerCells.filter((c) => !c || c.hAlign !== spec.header.align).length
    items.push({
      id: "h-align",
      area: `A1:${addrOf(1, C)}`,
      expect: spec.header.align,
      actual: wrong ? `${wrong}/${C} 格不符` : spec.header.align,
      level: "score",
      weight: 5,
      pass: wrong === 0,
    })
  }
  if (spec.header.fill) {
    const wrong = headerCells.filter((c) => !sameColor(c?.fill, spec.header.fill)).length
    items.push({
      id: "h-fill",
      area: `A1:${addrOf(1, C)}`,
      expect: trimColor(spec.header.fill),
      actual: wrong ? `${wrong}/${C} 格不符` : trimColor(spec.header.fill),
      level: "score",
      weight: 4,
      pass: wrong === 0,
    })
  }

  // ---- 数字列：对齐 / 格式 ----
  const first = st.cells[addrOf(1, 1)]
  void first
  for (let i = 0; i < C; i++) {
    const col = spec.columns[i]
    const letter = colName(i + 1)
    const want = col?.align || (col?.format ? spec.body.numberAlign : spec.body.textAlign)
    if (!col) continue
    let wrong = 0
    for (let r = 2; r <= R; r++) {
      const c = cellAt(st, r, i + 1)
      if (!c) continue
      if (c.hAlign !== want) wrong++
    }
    if (want === spec.body.numberAlign || col.align) {
      items.push({
        id: `align-${letter}`,
        area: `${letter}2:${letter}${R}`,
        expect: want,
        actual: wrong ? `${wrong} 格不符` : want,
        level: "score",
        weight: 6,
        pass: wrong === 0,
      })
    }
    if (col.format) {
      let bad = 0
      for (let r = 2; r <= R; r++) {
        const c = cellAt(st, r, i + 1)
        if (!c) continue
        if ((c.numberFormat || "") !== col.format) bad++
      }
      items.push({
        id: `fmt-${letter}`,
        area: `${letter}2:${letter}${R}`,
        expect: col.format,
        actual: bad ? `${bad} 格是 General/其它` : col.format,
        level: "score",
        weight: 5,
        pass: bad === 0,
      })
    }
  }

  // ---- 列宽 ----
  // 规范里的 width 是「至少这么宽」：内容放不下时该列必须更宽，
  // 否则会把「溢出」和「列宽不符」判成互相矛盾的两条，修好一个坏另一个。
  {
    const bad: string[] = []
    const wantOf = (i: number): number => {
      const col = spec.columns[i]
      let need = 0
      for (let r = 1; r <= R; r++) {
        const cell = cellAt(st, r, i + 1)
        if (cell?.value) need = Math.max(need, textWidth(cell.value) + 2)
      }
      return Math.max(typeof col?.width === "number" ? col.width : 0, need)
    }
    spec.columns.forEach((col, i) => {
      const actual = st.colWidths[i]
      if (actual == null) return
      const want = wantOf(i)
      if (!want) return
      if (actual < want - 1) bad.push(`${colName(i + 1)} 至少 ${want}，实际 ${actual}`)
      else if (actual > want + 12) bad.push(`${colName(i + 1)} 过宽 ${actual}（够用 ${want}）`)
    })
    if (spec.columns.some((c) => typeof c.width === "number")) {
      items.push({
        id: "col-width",
        area: "列宽",
        expect: spec.columns.map((c, i) => (typeof c.width === "number" ? `${colName(i + 1)}=${c.width}` : "")).filter(Boolean).join(" "),
        actual: bad.length ? bad.join("；") : "符合",
        level: "score",
        weight: 8,
        pass: bad.length === 0,
      })
    }
  }

  // ---- 行高 ----
  {
    const off = st.rowHeights.filter((h) => Math.abs(h - spec.rowHeight) > 2).length
    items.push({
      id: "row-height",
      area: `1:${R} 行`,
      expect: `${spec.rowHeight}pt ±2`,
      actual: off ? `${off} 行不符` : `${spec.rowHeight}pt`,
      level: "score",
      weight: 5,
      pass: off === 0,
    })
  }

  // ---- 斑马纹 ----
  if (spec.stripe) {
    const odd = Array.from({ length: Math.max(0, Math.floor((R - 1) / 2)) }, (_, k) => 3 + k * 2).filter((r) => r <= R)
    const wrong = odd.filter((r) => !sameColor(cellAt(st, r, 1)?.fill, spec.stripe)).length
    items.push({
      id: "stripe",
      area: `隔行填充 ${trimColor(spec.stripe)}`,
      expect: trimColor(spec.stripe),
      actual: wrong ? `${wrong} 行不符` : "符合",
      level: "score",
      weight: 4,
      pass: wrong === 0,
    })
  }

  // ---- 数据区多余填充（简洁：不该有第二个颜色） ----
  {
    const allowed = spec.stripe ? trimColor(spec.stripe) : ""
    const extra: string[] = []
    for (let r = 2; r <= R; r++) {
      for (let c = 1; c <= C; c++) {
        const cell = cellAt(st, r, c)
        if (!cell?.fill) continue
        if (trimColor(cell.fill) !== allowed) extra.push(cell.addr)
      }
    }
    items.push({
      id: "fill-extra",
      area: "数据区填充",
      expect: allowed ? `只允许 ${allowed}` : "无填充",
      actual: extra.length ? `${extra.length} 格多余：${extra.slice(0, 4).join("、")}` : "无",
      level: "score",
      weight: 6,
      pass: extra.length === 0,
    })
  }

  // ---- 内容溢出（文字比列宽还宽 → 显示 ### 或被切断） ----
  {
    const bad: string[] = []
    for (let r = 1; r <= R; r++) {
      for (let c = 1; c <= C; c++) {
        const cell = cellAt(st, r, c)
        if (!cell || !cell.value) continue
        const w = st.colWidths[c - 1]
        if (w == null) continue
        if (cell.value.includes("###") || textWidth(cell.value) > w + 1) {
          bad.push(`${cell.addr}（内容 ${textWidth(cell.value)} > 列宽 ${w}）`)
        }
      }
    }
    items.push({
      id: "overflow",
      area: `A1:${addrOf(R, C)}`,
      expect: "内容不超出列宽",
      actual: bad.length ? `${bad.length} 处：${bad.slice(0, 3).join("；")}` : "无",
      level: "gate",
      weight: 10,
      pass: bad.length === 0,
    })
  }

  // ---- 汇总：扣分制，一项缺陷直接扣分（比加权和更符合"一眼看出丑"） ----
  const hardPass = items.every((i) => i.level !== "gate" || i.pass)
  const penalty = items.filter((i) => !i.pass).reduce((s, i) => s + penaltyOf(i.id), 0)
  let score = Math.max(0, 100 - penalty)
  if (!hardPass) score = Math.min(score, 69)
  const verdict: Report["verdict"] = score >= 90 ? "good" : score >= 75 ? "ok" : "bad"
  const fixes = items.filter((i) => !i.pass).map((i) => `[${i.level}] ${i.area}：期望 ${i.expect}，实际 ${i.actual}`)

  return { score, verdict, hardPass, items, fail: items.filter((i) => !i.pass).length, fixes }
}
