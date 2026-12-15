// 样本库：从规范生成「正例」，再从正例变异出「反例」。
//
// 反例不靠人画：改一个属性就得到一个带标签的坏例。这样 10 分钟能出几十个样本，
// 而且每个样本都知道「错在哪一条」。

import { type TableSpec, type HAlign } from "./spec"
import { addrOf, colName, expandBorders, textWidth } from "./audit"
import type { CellEdges, CellState, SheetState } from "./contracts"

const NONE: CellEdges = { top: "none", right: "none", bottom: "none", left: "none" }

function blank(addr: string): CellState {
  return { addr, value: "", bold: false, fontSize: 11, hAlign: "left", numberFormat: "", fill: null, edges: { ...NONE } }
}

/** 第一个带数字格式的列，作为「数字列」 */
function numberColIndex(spec: TableSpec): number {
  const i = spec.columns.findIndex((c) => !!c.format)
  return i >= 0 ? i : 1
}

/** 按规范生成一张完全合格的表格状态（正例 / golden） */
export function makeGolden(spec: TableSpec, data: string[][]): SheetState {
  const rows = data.length
  const cols = Math.max(...data.map((r) => r.length))
  const cells: Record<string, CellState> = {}

  for (let r = 1; r <= rows; r++) {
    for (let c = 1; c <= cols; c++) {
      const addr = addrOf(r, c)
      const cell = blank(addr)
      cell.value = data[r - 1]?.[c - 1] ?? ""
      if (r === 1) {
        cell.bold = spec.header.bold
        cell.hAlign = spec.header.align
        cell.fill = spec.header.fill
      } else {
        const col = spec.columns[c - 1]
        cell.hAlign = (col?.align || (col?.format ? spec.body.numberAlign : spec.body.textAlign)) as HAlign
        cell.numberFormat = col?.format || ""
        if (spec.stripe && r % 2 === 1) cell.fill = spec.stripe
      }
      cells[addr] = cell
    }
  }

  // 边框：规范里要画的边，逐格填上
  for (const chk of expandBorders(spec, rows, cols)) {
    if (chk.style === "none") continue
    for (const [r, c, edge] of chk.cells) {
      const cell = cells[addrOf(r, c)]
      if (cell) cell.edges[edge] = chk.style
    }
  }

  const colWidths = Array.from({ length: cols }, (_, i) => {
    const w = spec.columns[i]?.width
    if (typeof w === "number") return w
    const maxText = data.reduce((m, row) => Math.max(m, textWidth(row[i] ?? "")), 0)
    return Math.max(6, maxText + 2)
  })

  return {
    sheet: "Sheet1",
    range: `A1:${addrOf(rows, cols)}`,
    rows,
    cols,
    cells,
    colWidths,
    rowHeights: Array.from({ length: rows }, () => spec.rowHeight),
  }
}

export type MutationKind =
  | "extra-border"
  | "dashed-header"
  | "no-header-line"
  | "uneven-row"
  | "no-bold"
  | "number-left"
  | "general-format"
  | "extra-fill"
  | "overflow"

export interface BadSample {
  kind: MutationKind
  label: string
  severity: "fatal" | "ugly" | "minor"
  state: SheetState
  /** 期望被审计检出的 item id */
  expectFail: string[]
}

function clone(st: SheetState): SheetState {
  return {
    ...st,
    cells: Object.fromEntries(Object.entries(st.cells).map(([k, v]) => [k, { ...v, edges: { ...v.edges } }])),
    colWidths: [...st.colWidths],
    rowHeights: [...st.rowHeights],
  }
}

export function mutate(spec: TableSpec, base: SheetState, kind: MutationKind): BadSample {
  const st = clone(base)
  const R = st.rows
  const C = st.cols
  const dataRows = Math.max(0, R - 1)
  const nCol = numberColIndex(spec)
  const nLetter = colName(nCol + 1)

  const setEdge = (r: number, c: number, edge: keyof CellEdges, style: CellEdges[keyof CellEdges]) => {
    const cell = st.cells[addrOf(r, c)]
    if (cell) cell.edges[edge] = style
  }

  switch (kind) {
    case "extra-border": {
      const addr = addrOf(R + 1, 1)
      const cell = blank(addr)
      cell.edges.top = "thin"
      st.cells[addr] = cell
      return { kind, label: "表格下方多出一条横线", severity: "fatal", state: st, expectFail: ["b-outside"] }
    }
    case "dashed-header": {
      for (let c = 1; c <= C; c++) setEdge(1, c, "bottom", "dashed")
      return { kind, label: "表头下边框用了虚线", severity: "ugly", state: st, expectFail: ["b-header-bottom"] }
    }
    case "no-header-line": {
      for (let c = 1; c <= C; c++) {
        setEdge(1, c, "bottom", "none")
        setEdge(2, c, "top", "none")
      }
      return { kind, label: "缺表头分隔线", severity: "fatal", state: st, expectFail: ["b-header-bottom"] }
    }
    case "uneven-row": {
      if (dataRows >= 2) st.rowHeights[2] = (st.rowHeights[2] || 26) + 14
      return { kind, label: "某一行明显偏高", severity: "ugly", state: st, expectFail: ["row-height"] }
    }
    case "no-bold": {
      for (let c = 1; c <= C; c++) {
        const cell = st.cells[addrOf(1, c)]
        if (cell) cell.bold = false
      }
      return { kind, label: "表头没有加粗", severity: "fatal", state: st, expectFail: ["h-bold"] }
    }
    case "number-left": {
      const cell = st.cells[addrOf(2, nCol + 1)]
      if (cell) cell.hAlign = "left"
      return { kind, label: "数字列居左（应右对齐）", severity: "ugly", state: st, expectFail: [`align-${nLetter}`] }
    }
    case "general-format": {
      for (let r = 2; r <= R; r++) {
        const cell = st.cells[addrOf(r, nCol + 1)]
        if (cell) cell.numberFormat = ""
      }
      return { kind, label: "数字格式变成 General", severity: "minor", state: st, expectFail: [`fmt-${nLetter}`] }
    }
    case "extra-fill": {
      const cell = st.cells[addrOf(2, 1)]
      if (cell) cell.fill = "#FFFF00"
      return { kind, label: "数据区多出一块黄色填充", severity: "ugly", state: st, expectFail: ["fill-extra"] }
    }
    case "overflow": {
      const cell = st.cells[addrOf(2, nCol + 1)]
      if (cell) {
        cell.value = "1234567890123456789012345"
        st.colWidths[nCol] = 4
      }
      return { kind, label: "数字太长把列撑爆（显示 ###/溢出）", severity: "fatal", state: st, expectFail: ["overflow"] }
    }
  }
}

/** 生成一整套反例（9 种），供校准与单测使用 */
export function makeBadSet(spec: TableSpec, base: SheetState): BadSample[] {
  const kinds: MutationKind[] = [
    "extra-border",
    "dashed-header",
    "no-header-line",
    "uneven-row",
    "no-bold",
    "number-left",
    "general-format",
    "extra-fill",
    "overflow",
  ]
  return kinds.map((k) => mutate(spec, base, k))
}
