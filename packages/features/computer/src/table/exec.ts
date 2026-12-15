// 执行器：把版式规范翻译成一组确定的格式操作，交给 WPS/Excel 的 COM 执行。
//
// 为什么不用功能区快捷键：Alt+H → B → A 这种序列在 WPS 上会静默丢键
// （返回"我按了"，屏幕上什么都没变）。COM 改的是同一个运行中的文档，界面立刻可见，
// 而且每一步都能在改完立刻读回验证。

import { type BorderStyle, type HAlign, type TableSpec } from "./spec"
import { type Report, type SheetState } from "./contracts"
import { addrOf, colName, textWidth } from "./audit"

export type FormatOp =
  | { op: "clearBorders"; range: string }
  | { op: "border"; range: string; edge: "out" | "top" | "bottom" | "left" | "right" | "insideH" | "insideV"; style: BorderStyle }
  | { op: "bold"; range: string; on: boolean }
  | { op: "align"; range: string; h: HAlign }
  | { op: "format"; range: string; code: string }
  | { op: "fill"; range: string; color: string | null }
  | { op: "colWidth"; col: number; w: number }
  | { op: "rowHeight"; from: number; to: number; h: number }

/** 把规范落成可执行的操作序列。清边框在前，再逐条画，顺序不能反 */
export function planFormat(spec: TableSpec, rows: number, cols: number): FormatOp[] {
  const ops: FormatOp[] = []
  const R = Math.max(1, rows)
  const C = Math.max(1, cols)
  const all = `A1:${addrOf(R, C)}`

  ops.push({ op: "clearBorders", range: all })

  const b = spec.borders
  if (b.outer !== "none") ops.push({ op: "border", range: all, edge: "out", style: b.outer })
  if (R >= 2 && b.headerBottom !== "none") {
    ops.push({ op: "border", range: `A1:${addrOf(1, C)}`, edge: "bottom", style: b.headerBottom })
  }
  // 内部线必须给整块区域：只给子区域会漏掉最后一行/列与相邻格之间的那条线
  if (R >= 3 && b.insideH !== "none") {
    ops.push({ op: "border", range: all, edge: "insideH", style: b.insideH })
  }
  if (C >= 2 && b.insideV !== "none") {
    ops.push({ op: "border", range: all, edge: "insideV", style: b.insideV })
  }

  const head = `A1:${addrOf(1, C)}`
  if (spec.header.bold) ops.push({ op: "bold", range: head, on: true })
  ops.push({ op: "align", range: head, h: spec.header.align })
  if (spec.header.fill) ops.push({ op: "fill", range: head, color: spec.header.fill })
  // 斑马纹：只填奇数数据行（第 3、5、7… 行），与审计的判定保持一致
  if (spec.stripe) {
    for (let r = 3; r <= R; r += 2) ops.push({ op: "fill", range: `A${r}:${addrOf(r, C)}`, color: spec.stripe })
  }

  for (let i = 0; i < C; i++) {
    const col = spec.columns[i]
    const letter = colName(i + 1)
    const body = `${letter}2:${letter}${R}`
    if (R < 2) break
    if (col?.format) {
      ops.push({ op: "align", range: body, h: spec.body.numberAlign })
      ops.push({ op: "format", range: body, code: col.format })
    } else if (col?.align) {
      ops.push({ op: "align", range: body, h: col.align })
    } else if (col) {
      ops.push({ op: "align", range: body, h: spec.body.textAlign })
    }
    if (typeof col?.width === "number") ops.push({ op: "colWidth", col: i + 1, w: col.width })
  }

  ops.push({ op: "rowHeight", from: 1, to: R, h: spec.rowHeight })
  return ops
}

/** 从表格数据推断列定义（标题取表头行），给没写 columns 时兜底 */
export function columnsFromRows(rows: any[][]): TableSpec["columns"] {
  const head = Array.isArray(rows[0]) ? rows[0] : []
  return head.map((t: any) => ({ title: String(t ?? "") }))
}

/**
 * 修复器：只针对报告里失败的项生成操作。
 *
 * 原则：不做「整表重来」。整表重做会把已经对的列宽 / 填充 / 边框一起冲掉，
 * 还会在用户手动微调后覆盖人家。这里严格按 id 定位到「哪条边、哪一列」。
 */
export function planRepair(spec: TableSpec, rows: number, cols: number, rep: Report, st?: SheetState): FormatOp[] {
  const R = Math.max(1, rows)
  const C = Math.max(1, cols)
  const all = `A1:${addrOf(R, C)}`
  const head = `A1:${addrOf(1, C)}`
  const ops: FormatOp[] = []
  const fail = new Set(rep.items.filter((i) => !i.pass).map((i) => i.id))
  const b = spec.borders

  const borderOps = (): FormatOp[] => {
    const out: FormatOp[] = []
    if (b.outer !== "none") out.push({ op: "border", range: all, edge: "out", style: b.outer })
    if (R >= 2 && b.headerBottom !== "none") out.push({ op: "border", range: head, edge: "bottom", style: b.headerBottom })
    if (R >= 3 && b.insideH !== "none") out.push({ op: "border", range: all, edge: "insideH", style: b.insideH })
    if (C >= 2 && b.insideV !== "none") out.push({ op: "border", range: all, edge: "insideV", style: b.insideV })
    return out
  }

  // 线画到表外：先把「表 + 外扩一格」整块清干净，再按规范重画（外扩区不落任何线）
  if (fail.has("b-outside")) {
    ops.push({ op: "clearBorders", range: `A1:${addrOf(R + 1, C + 1)}` })
    ops.push(...borderOps())
    for (const id of ["b-outer-top", "b-outer-bottom", "b-outer-left", "b-outer-right", "b-header-bottom", "b-inside-h", "b-inside-v"]) fail.delete(id)
  }

  if (fail.has("b-outer-top")) ops.push({ op: "border", range: all, edge: "top", style: b.outer })
  if (fail.has("b-outer-bottom")) ops.push({ op: "border", range: all, edge: "bottom", style: b.outer })
  if (fail.has("b-outer-left")) ops.push({ op: "border", range: all, edge: "left", style: b.outer })
  if (fail.has("b-outer-right")) ops.push({ op: "border", range: all, edge: "right", style: b.outer })
  if (fail.has("b-header-bottom") && R >= 2) ops.push({ op: "border", range: head, edge: "bottom", style: b.headerBottom })
  if (fail.has("b-inside-h") && R >= 3) ops.push({ op: "border", range: all, edge: "insideH", style: b.insideH })
  if (fail.has("b-inside-v") && C >= 2) ops.push({ op: "border", range: all, edge: "insideV", style: b.insideV })

  if (fail.has("h-bold")) ops.push({ op: "bold", range: head, on: spec.header.bold })
  if (fail.has("h-align")) ops.push({ op: "align", range: head, h: spec.header.align })
  if (fail.has("h-fill") && spec.header.fill) ops.push({ op: "fill", range: head, color: spec.header.fill })

  // 数据区多余填充：清掉，再补回斑马纹该有的行
  if (fail.has("fill-extra")) {
    if (R >= 2) ops.push({ op: "fill", range: `A2:${addrOf(R, C)}`, color: null })
    if (spec.stripe) for (let r = 3; r <= R; r += 2) ops.push({ op: "fill", range: `A${r}:${addrOf(r, C)}`, color: spec.stripe })
  }

  // 斑马纹：只补奇数数据行
  if (fail.has("stripe") && spec.stripe) {
    for (let r = 3; r <= R; r += 2) ops.push({ op: "fill", range: `A${r}:${addrOf(r, C)}`, color: spec.stripe })
  }

  // 列：对齐 / 数字格式 / 列宽
  for (let i = 0; i < C; i++) {
    const col = spec.columns[i]
    if (!col) continue
    const letter = colName(i + 1)
    const body = `${letter}2:${letter}${R}`
    const want = col.align || (col.format ? spec.body.numberAlign : spec.body.textAlign)
    if (fail.has(`align-${letter}`) && R >= 2) ops.push({ op: "align", range: body, h: want })
    if (fail.has(`fmt-${letter}`) && col.format && R >= 2) ops.push({ op: "format", range: body, code: col.format })
  }

  if (fail.has("col-width")) {
    spec.columns.forEach((col, i) => {
      let need = 0
      if (st) for (let r = 1; r <= R; r++) {
        const cell = st.cells[addrOf(r, i + 1)]
        if (cell?.value) need = Math.max(need, textWidth(cell.value) + 2)
      }
      const want = Math.max(typeof col.width === "number" ? col.width : 0, need)
      const cur = st?.colWidths[i]
      if (want > 0 && (cur == null || Math.abs(cur - want) > 1)) ops.push({ op: "colWidth", col: i + 1, w: want })
    })
  }

  // 内容溢出：列宽不足以放下内容 → 加宽到能放下（不改内容，只改宽度）
  if (fail.has("overflow") && st) {
    for (let c = 1; c <= C; c++) {
      let need = 0
      for (let r = 1; r <= R; r++) {
        const cell = st.cells[addrOf(r, c)]
        if (cell?.value) need = Math.max(need, textWidth(cell.value))
      }
      const cur = st.colWidths[c - 1]
      if (need > 0 && cur != null && need > cur) ops.push({ op: "colWidth", col: c, w: need + 2 })
    }
  }

  if (fail.has("row-height")) ops.push({ op: "rowHeight", from: 1, to: R, h: spec.rowHeight })
  return ops
}
