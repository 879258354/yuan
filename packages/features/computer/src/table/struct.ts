// 结构回读：通过 WPS/Excel 的 COM 接口，把「界面上现在长什么样」读成 SheetState。
//
// 这是让表格域第一次能「看见自己画了什么」的关键传感器。没有它，所有判断都只能靠猜。

import { ask } from "../helper"
import type { CellState, SheetState } from "./contracts"
import type { BorderStyle, HAlign, TableSpec } from "./spec"

const STYLES: BorderStyle[] = ["none", "thin", "medium", "thick", "double", "dashed", "dotted"]

function style(v: any): BorderStyle {
  const s = String(v || "none")
  return (STYLES.includes(s as BorderStyle) ? s : "thin") as BorderStyle
}

function align(v: any): HAlign {
  const s = String(v || "left")
  return (s === "center" || s === "right" ? s : "left") as HAlign
}

function nums(a: any): number[] {
  if (Array.isArray(a)) return a.map((n) => Number(n) || 0)
  if (typeof a === "number") return [a]
  return []
}

/** 读当前活动表的样式真值。range 省略时读 UsedRange */
export async function readSheetState(range?: string, book?: string): Promise<SheetState> {
  const res = await ask({ cmd: "sheetstate", range: range || "", book: book || "" }, 40000)
  if (!res || res.ok !== true) throw new Error(String(res?.error || "结构回读失败"))

  const cells: Record<string, CellState> = {}
  const raw = res.cells && typeof res.cells === "object" ? res.cells : {}
  for (const [addr, c] of Object.entries<any>(raw)) {
    cells[addr] = {
      addr,
      value: String(c?.value ?? ""),
      bold: c?.bold === true,
      fontSize: Number(c?.fontSize) || 11,
      hAlign: align(c?.hAlign),
      numberFormat: String(c?.numberFormat ?? ""),
      fill: c?.fill ? String(c.fill) : null,
      edges: {
        top: style(c?.edges?.top),
        right: style(c?.edges?.right),
        bottom: style(c?.edges?.bottom),
        left: style(c?.edges?.left),
      },
    }
  }

  return {
    sheet: String(res.sheet || ""),
    range: String(res.range || range || ""),
    rows: Number(res.rows) || 0,
    cols: Number(res.cols) || 0,
    cells,
    colWidths: nums(res.colWidths),
    rowHeights: nums(res.rowHeights),
  }
}

/**
 * 没给规范时，从表头反推一个最小规范：只填列标题，不动线型/列宽。
 * 这样 table_audit 可以「只体检、不假设」，先看现状。
 */
export function inferSpec(st: SheetState): Pick<TableSpec, "columns"> {
  const columns = Array.from({ length: st.cols }, (_, i) => {
    const addr = String.fromCharCode(65 + i) + "1"
    return { title: st.cells[addr]?.value || "" }
  })
  return { columns }
}

/** 全角算 2：只在需要估宽时用，避免把中文表头误报成溢出 */
export function isNumericText(v: string): boolean {
  const s = v.replace(/[,%￥$¥\s]/g, "")
  return s.length > 0 && /^-?\d+(\.\d+)?$/.test(s)
}
