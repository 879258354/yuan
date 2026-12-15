// 域无关的判定契约。三个域（表格 / 修图 / 游戏）都只说这几种话，
// 换域只换 Sensor / Actor / Judge 的实现，判定结果的结构不变。

import type { BorderStyle, HAlign } from "./spec"

export interface CellEdges {
  top: BorderStyle
  right: BorderStyle
  bottom: BorderStyle
  left: BorderStyle
}

export interface CellState {
  addr: string
  /** 显示值（数字已格式化后） */
  value: string
  bold: boolean
  fontSize: number
  hAlign: HAlign
  /** 数字格式，如 "#,##0.00"，空串 = General */
  numberFormat: string
  /** #RRGGBB 或 null */
  fill: string | null
  edges: CellEdges
}

/** 表格的结构真值：一次回读能拿到的全部样式信息 */
export interface SheetState {
  sheet: string
  /** "A1:C6" */
  range: string
  rows: number
  cols: number
  /** key = 单元格地址 */
  cells: Record<string, CellState>
  /** 字符宽度，按列索引（0 基） */
  colWidths: number[]
  /** 磅值，按行索引（0 基） */
  rowHeights: number[]
}

/** 一条检查项。area 必须精确到「哪个区间 + 哪条边」，否则无法修复 */
export interface AuditItem {
  id: string
  area: string
  expect: string
  actual: string
  level: "gate" | "score"
  weight: number
  pass: boolean
}

export interface Report {
  score: number
  verdict: "good" | "ok" | "bad"
  hardPass: boolean
  items: AuditItem[]
  fail: number
  /** 只含失败项的修复建议，直接可交给 repairer */
  fixes: string[]
}
