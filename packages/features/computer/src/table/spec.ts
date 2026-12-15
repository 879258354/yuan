// 表格版式契约（五轴闭集）。
//
// 这一层只回答「应该长什么样」，不回答「怎么画」——执行器和审计器各自翻译。
// 五轴：骨架（列宽/行高）、文字（字重/对齐）、线条（外框/表头线/内线）、
//       色彩（表头填充/斑马纹）、留白（内边距/列宽余量）。

export type BorderStyle = "none" | "thin" | "medium" | "thick" | "double" | "dashed" | "dotted"
export type HAlign = "left" | "center" | "right"

export interface ColumnSpec {
  key?: string
  title: string
  /** 字符宽度（Excel ColumnWidth）；"auto" = 执行器自适应，审计跳过 */
  width?: number | "auto"
  align?: HAlign
  /** 数字格式，如 "#,##0.00"；存在即代表这一列是数字列 */
  format?: string
}

export interface TableSpec {
  name: string
  columns: ColumnSpec[]
  header: { bold: boolean; fill: string | null; align: HAlign }
  borders: {
    outer: BorderStyle
    headerBottom: BorderStyle
    insideH: BorderStyle
    insideV: BorderStyle
  }
  body: { textAlign: HAlign; numberAlign: HAlign }
  /** 斑马纹填充色，null = 不隔行 */
  stripe: string | null
  rowHeight: number
  /** 单元格左右内边距（px），用于列宽余量检查 */
  padding: number
}

/** 线型粗细等级：用于判断「实际是否够粗」 */
export const RANK: Record<BorderStyle, number> = {
  none: 0,
  dotted: 1,
  dashed: 1,
  thin: 1,
  medium: 2,
  thick: 3,
  double: 3,
}

/** 线型族：实线族 / 虚线族，跨族即判错（该实线结果是虚线） */
export const FAMILY: Record<BorderStyle, "none" | "solid" | "dash"> = {
  none: "none",
  thin: "solid",
  medium: "solid",
  thick: "solid",
  double: "solid",
  dashed: "dash",
  dotted: "dash",
}

export const ZH: Record<BorderStyle, string> = {
  none: "无",
  thin: "细实线",
  medium: "中实线",
  thick: "粗实线",
  double: "双线",
  dashed: "虚线",
  dotted: "点线",
}

export const BORDER_STYLES: BorderStyle[] = ["none", "thin", "medium", "thick", "double", "dashed", "dotted"]

/** 四套版式：默认三线表；需逐格核对用 grid；行数多才用 zebra；交付用 report（表头填充 + 斑马纹 + 全框线） */
export const PRESETS: Record<"threeLine" | "grid" | "zebra" | "report", TableSpec> = {
  threeLine: {
    name: "三线表",
    columns: [],
    header: { bold: true, fill: null, align: "center" },
    borders: { outer: "medium", headerBottom: "thin", insideH: "none", insideV: "none" },
    body: { textAlign: "left", numberAlign: "right" },
    stripe: null,
    rowHeight: 26,
    padding: 12,
  },
  grid: {
    name: "全框线",
    columns: [],
    header: { bold: true, fill: null, align: "center" },
    borders: { outer: "medium", headerBottom: "thin", insideH: "thin", insideV: "thin" },
    body: { textAlign: "left", numberAlign: "right" },
    stripe: null,
    rowHeight: 26,
    padding: 12,
  },
  zebra: {
    name: "斑马纹",
    columns: [],
    header: { bold: true, fill: "#F2F2F2", align: "center" },
    borders: { outer: "medium", headerBottom: "thin", insideH: "none", insideV: "none" },
    body: { textAlign: "left", numberAlign: "right" },
    stripe: "#F3F4F6",
    rowHeight: 26,
    padding: 12,
  },
  // 交付版式：表头有底色、隔行浅灰、全框线、行高略大——不用再"看美不美"
  report: {
    name: "报表",
    columns: [],
    header: { bold: true, fill: "#DCE6F1", align: "center" },
    borders: { outer: "medium", headerBottom: "medium", insideH: "thin", insideV: "thin" },
    body: { textAlign: "left", numberAlign: "right" },
    stripe: "#F3F4F6",
    rowHeight: 28,
    padding: 14,
  },
}

const HEX = /^#[0-9a-fA-F]{6}$/

function merge<T>(base: T, patch: any): T {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return (patch === undefined ? base : patch)
  const out: any = Array.isArray(base) ? [...(base as any)] : { ...(base as any) }
  for (const k of Object.keys(patch)) {
    const v = patch[k]
    if (v === undefined) continue
    out[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(out[k] ?? {}, v) : v
  }
  return out as T
}

/** 用预设补全缺省字段；columns 不合并（由调用方给出） */
export function normalize(input: Partial<TableSpec> & { preset?: keyof typeof PRESETS } = {}): TableSpec {
  const base = PRESETS[input.preset || "threeLine"]
  const merged = merge(base, input)
  if (Array.isArray(input.columns)) merged.columns = input.columns.map((c) => ({ ...c }))
  return merged
}

function isHex(v: string | null | undefined): boolean {
  return v == null || HEX.test(trimColor(v))
}

/** 把 #fff / FFFFFF / #FFFFFF 统一成 #FFFFFF */
export function trimColor(v: string | null | undefined): string {
  if (!v) return ""
  let s = String(v).trim()
  if (!s.startsWith("#")) s = "#" + s
  if (s.length === 4) s = "#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]
  return s.toUpperCase()
}

/** 校验规范本身是否合法（不是校验表格）。返回问题列表，空数组 = 通过 */
export function validate(spec: TableSpec): string[] {
  const errs: string[] = []
  if (!spec.columns.length) errs.push("columns 为空：至少给一列")
  spec.columns.forEach((c, i) => {
    if (!String(c.title || "").trim()) errs.push(`第 ${i + 1} 列缺少 title`)
    if (typeof c.width === "number" && (c.width < 4 || c.width > 120)) errs.push(`第 ${i + 1} 列宽 ${c.width} 超出 4~120`)
  })
  if (spec.rowHeight < 16 || spec.rowHeight > 120) errs.push(`rowHeight ${spec.rowHeight} 超出 16~120`)
  if (spec.padding < 0 || spec.padding > 48) errs.push(`padding ${spec.padding} 超出 0~48`)
  for (const [k, v] of Object.entries(spec.borders)) {
    if (!BORDER_STYLES.includes(v as BorderStyle)) errs.push(`borders.${k} 不是合法线型：${v}`)
  }
  if (!isHex(spec.header.fill)) errs.push(`header.fill 不是 #RRGGBB：${spec.header.fill}`)
  if (!isHex(spec.stripe)) errs.push(`stripe 不是 #RRGGBB：${spec.stripe}`)
  return errs
}
