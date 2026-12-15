// 窗口 / 剪贴板 / 启动程序：窗口枚举和剪贴板走常驻助手，前台切换走 Win32
import * as path from "path"
import { windowRect, focus as focusHwnd } from "./win32"
import { ask } from "./helper"

const GRID_PS1 = path.join(import.meta.dir, "gridscan.ps1")

export interface WinInfo {
  hwnd: number
  pid: number
  title: string
  exe?: string
  cls?: string
  rect: { x: number; y: number; width: number; height: number }
}

/** 列出有可见主窗口的进程 */
export async function listWindows(): Promise<WinInfo[]> {
  const res = await ask({ cmd: "windows" })
  const raw: any[] = Array.isArray(res?.windows) ? res.windows : []
  const list: WinInfo[] = []
  for (const w of raw) {
    const hwnd = Number(w.hwnd)
    if (!hwnd) continue
    let rect = { x: 0, y: 0, width: 0, height: 0 }
    try {
      rect = windowRect(hwnd)
    } catch {}
    list.push({ hwnd, pid: Number(w.pid) || 0, title: String(w.title || ""), exe: String(w.exe || ""), cls: String(w.cls || ""), rect })
  }
  return list
}

export function focusWindow(hwnd: number) {
  return focusHwnd(hwnd)
}

/** 按标题片段找窗口（不区分大小写），返回第一个匹配 */
export async function findWindow(titlePart: string): Promise<WinInfo | null> {
  const needle = String(titlePart || "").toLowerCase()
  if (!needle) return null
  const all = await listWindows()
  return all.find((w) => w.title.toLowerCase().includes(needle)) || null
}

export async function setClipboard(text: string) {
  await ask({ cmd: "clipset", text: String(text ?? "") })
}

export async function getClipboard(): Promise<string> {
  const res = await ask({ cmd: "clipget" })
  return String(res?.text ?? "").replace(/\r?\n$/, "")
}

/** 启动程序 / 打开文件 / 打开网址（Start-Process 覆盖三者） */
export async function launch(target: string) {
  const t = String(target || "").trim()
  if (!t) throw new Error("启动目标为空")
  await ask({ cmd: "launch", target: t })
  return t
}

// ---- UI Automation：精确读控件，比点像素准，也比截图省 token ----
export interface UiaElement {
  type: string
  name: string
  x: number
  y: number
  w: number
  h: number
  aid: string
  enabled: boolean
}

export interface UiaQuery {
  hwnd?: number
  name?: string
  type?: string
  max?: number
  substring?: boolean
  deep?: boolean
  pid?: number
  desktop?: boolean
}

export async function uiaFind(q: UiaQuery = {}): Promise<UiaElement[]> {
  const res = await ask({
    cmd: "uiafind",
    hwnd: Number(q.hwnd) || 0,
    pid: Number(q.pid) || 0,
    name: String(q.name || ""),
    type: String(q.type || ""),
    max: Number(q.max) || 60,
    substring: q.substring === true,
    deep: q.deep === true,
    desktop: q.desktop === true,
  })
  const arr: any[] = Array.isArray(res?.elements) ? res.elements : []
  return arr.map((e) => ({
    type: String(e.type || ""),
    name: String(e.name || ""),
    x: Number(e.x) || 0,
    y: Number(e.y) || 0,
    w: Number(e.w) || 0,
    h: Number(e.h) || 0,
    aid: String(e.aid || ""),
    enabled: e.enabled !== false,
  }))
}

/** 优先用 InvokePattern（窗口被遮住也能点），不支持则返回中心坐标交给鼠标 */
export async function uiaInvoke(hwnd: number, name: string, desktop = false): Promise<{ via: string; x?: number; y?: number }> {
  const res = await ask({ cmd: "uiainvoke", hwnd: Number(hwnd) || 0, name, desktop: desktop === true })
  if (res?.ok === false) throw new Error(String(res?.error || "控件调用失败"))
  return { via: String(res?.via || "invoke"), x: res?.x, y: res?.y }
}

/** 当前获得焦点的控件（用于确认"我真的在这个输入框里"），纯文字、不耗图片 token */
export async function uiaFocused(): Promise<{ type: string; name: string; aid: string; enabled: boolean; x: number; y: number; w: number; h: number } | null> {
  const res = await ask({ cmd: "uiafocused" })
  const f = res?.focused
  if (!f) return null
  return {
    type: String(f.type || ""),
    name: String(f.name || ""),
    aid: String(f.aid || ""),
    enabled: f.enabled !== false,
    x: Number(f.x) || 0,
    y: Number(f.y) || 0,
    w: Number(f.w) || 0,
    h: Number(f.h) || 0,
  }
}

export { closeWindow } from "./win32"

/** 读表格左上角"名称框"的当前地址（A1 / B3 …），用来反推单元格尺寸 */
export async function getCellAddress(hwnd: number, pid = 0): Promise<string | null> {
  const res = await ask({ cmd: "uiacell", hwnd: Number(hwnd) || 0, pid: Number(pid) || 0 })
  const addr = String(res?.addr || "").trim()
  return /^[A-Z]{1,3}[0-9]{1,7}$/.test(addr) ? addr : null
}

/** 从屏幕像素里识别表格单元格宽高（WPS/Excel 的格子不暴露给 UIA） */
export async function gridScan(
  rect?: { x: number; y: number; w: number; h: number },
  scanX?: number,
  scanY?: number,
): Promise<{ xs: number[]; ys: number[] } | null> {
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", GRID_PS1]
  if (rect) {
    args.push("-X", String(Math.round(rect.x)), "-Y", String(Math.round(rect.y)), "-W", String(Math.round(rect.w)), "-H", String(Math.round(rect.h)))
  }
  if (scanX && scanX > 0) args.push("-ScanX", String(Math.round(scanX)))
  if (scanY && scanY > 0) args.push("-ScanY", String(Math.round(scanY)))
  const proc = Bun.spawn({ cmd: ["powershell.exe", ...args], stdio: ["ignore", "pipe", "pipe"] })
  const out = await new Response(proc.stdout).text().catch(() => "")
  await proc.exited
  const line = out.trim().split(/\r?\n/).filter(Boolean).pop() || ""
  let res: any = null
  try {
    res = JSON.parse(line)
  } catch {
    return null
  }
  if (!res || res.ok === false) return null
  const xs: number[] = (Array.isArray(res.xs) ? res.xs : []).map((n: any) => Number(n)).filter((n: number) => n > 0)
  const ys: number[] = (Array.isArray(res.ys) ? res.ys : []).map((n: any) => Number(n)).filter((n: number) => n > 0)
  if (xs.length < 2 && ys.length < 2) return null
  return { xs, ys }
}

/** 读表格的「名称框地址」和「编辑栏内容」——用来定位和校验，不依赖坐标 */
export async function getCellInfo(hwnd: number, pid = 0): Promise<{ addr: string; value: string; nameBox: { x: number; y: number; w: number; h: number }; pid: number } | null> {
  // 偶尔会读不到（窗口刚切换/重绘中），重试一次再放弃
  for (let i = 0; i < 2; i++) {
    const res = await ask({ cmd: "uiaformula", hwnd: Number(hwnd) || 0, pid: Number(pid) || 0, name: "名称框" }).catch(() => null)
    if (res && res.ok !== false && Number(res.nameBoxX) > 0) {
      return {
        addr: String(res.addr || ""),
        value: String(res.value || ""),
        nameBox: { x: Number(res.nameBoxX) || 0, y: Number(res.nameBoxY) || 0, w: Number(res.nameBoxW) || 0, h: Number(res.nameBoxH) || 0 },
        pid: Number(pid) || 0,
      }
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  return null
}

/** 当前选中单元格的屏幕矩形（靠绿色边框识别），用于把鼠标移到格子上 */
export async function selRect(hwnd: number): Promise<{ x: number; y: number; w: number; h: number } | null> {
  const res = await ask({ cmd: "selrect", hwnd: Number(hwnd) || 0 }, 15000)
  const r = res?.rect
  if (!Array.isArray(r) || r.length < 4) return null
  const [x, y, w, h] = r.map((n: any) => Number(n) || 0)
  if (w < 10 || h < 8) return null
  return { x, y, w, h }
}

/** 屏幕网格：列边界、行边界、行号栏右边缘（都换算成真实屏幕坐标） */
export interface ScreenGrid {
  cols: number[]
  rows: number[]
  gutter: number
  active: { x: number; y: number; w: number; h: number } | null
  w: number
  h: number
}

export async function readGrid(hwnd: number): Promise<ScreenGrid | null> {
  const res = await ask({ cmd: "grid", hwnd: Number(hwnd) || 0 }, 20000)
  if (!res || res.ok !== true) return null
  const nums = (a: any) => (Array.isArray(a) ? a.map((n: any) => Number(n) || 0) : [])
  const cols = nums(res.cols)
  const rows = nums(res.rows)
  const gutter = Number(res.gutter) || 0
  if (cols.length < 2 || rows.length < 2) return null
  const a = res.active
  const active = Array.isArray(a) && a.length >= 4 ? { x: Number(a[0]), y: Number(a[1]), w: Number(a[2]), h: Number(a[3]) } : null
  return { cols: gutter > 0 ? [gutter, ...cols] : cols, rows, gutter, active, w: Number(res.w) || 0, h: Number(res.h) || 0 }
}

/** 确保有一个可操作的表格文档（COM 侧建/复用），返回它的窗口句柄 */
export interface SheetDoc {
  ok: boolean
  hwnd: number
  title: string
  book: string
  sheet: string
  created: boolean
}

export async function ensureSheetDoc(createNew: boolean): Promise<SheetDoc> {
  const res = await ask({ cmd: "sheetensure", new: createNew === true }, 45000)
  if (!res || res.ok !== true) throw new Error(String(res?.error || "无法准备表格文档"))
  return {
    ok: true,
    hwnd: Number(res.hwnd) || 0,
    title: String(res.title || ""),
    book: String(res.book || ""),
    sheet: String(res.sheet || ""),
    created: res.created === true,
  }
}

/** 按操作序列套用格式（COM）。返回实际成功条数，失败信息一并带回 */
export async function applySheetFormat(ops: any[], book?: string): Promise<{ done: number; errors: string[] }> {
  const res = await ask({ cmd: "sheetformat", ops, book: book || "" }, 45000)
  if (!res || res.ok !== true) throw new Error(String(res?.error || "套用格式失败"))
  return { done: Number(res.done) || 0, errors: Array.isArray(res.errors) ? res.errors.map(String) : [] }
}

/** 窗口里最大的一块近白区域（文档页），窗口内坐标 */
export async function whiteRect(hwnd: number): Promise<{ x: number; y: number; w: number; h: number } | null> {
  const res = await ask({ cmd: "whiterect", hwnd: Number(hwnd) || 0 }, 20000)
  if (!res || res.ok !== true) return null
  return { x: Number(res.x) || 0, y: Number(res.y) || 0, w: Number(res.w) || 0, h: Number(res.h) || 0 }
}

/** 窗口在屏幕上的矩形 */
export async function windowRect(hwnd: number): Promise<{ x: number; y: number; w: number; h: number }> {
  const res = await ask({ cmd: "winrect", hwnd: Number(hwnd) || 0 }, 15000)
  if (!res || res.ok !== true) throw new Error(String(res?.error || "取窗口位置失败"))
  return { x: Number(res.x) || 0, y: Number(res.y) || 0, w: Number(res.w) || 0, h: Number(res.h) || 0 }
}

/** 抓图里找长黑线（真实画出来的边框，网格线不算） */
export interface DarkLine {
  /** 横线是 y，竖线是 x（窗口内坐标） */
  at: number
  from: number
  to: number
}

export async function darkLines(hwnd: number, minLen = 80): Promise<{ h: DarkLine[]; v: DarkLine[] }> {
  const res = await ask({ cmd: "darklines", hwnd, min: minLen }, 30000)
  if (!res || res.ok !== true) throw new Error(String(res?.error || "找线失败"))
  const map = (a: any) => (Array.isArray(a) ? a : []).map((l: any) => ({ at: Number(l.at) || 0, from: Number(l.from) || 0, to: Number(l.to) || 0 }))
  return { h: map(res.h), v: map(res.v) }
}

/** 1:1 裁切窗口内的屏幕矩形，存成 PNG */
export async function cropWindow(hwnd: number, rect: { x: number; y: number; w: number; h: number }, out: string): Promise<{ path: string; w: number; h: number }> {
  const res = await ask({ cmd: "crop", hwnd, x: rect.x, y: rect.y, w: rect.w, h: rect.h, out }, 20000)
  if (!res || res.ok !== true) throw new Error(String(res?.error || "裁切失败"))
  return { path: String(res.path || out), w: Number(res.w) || 0, h: Number(res.h) || 0 }
}

/** 记录一帧画面（闭环验证的基线） */
export async function frameSeed(hwnd: number): Promise<void> {
  await ask({ cmd: "vframe", hwnd: Number(hwnd) || 0 }, 15000).catch(() => null)
}

/** 和上一帧比，返回真正变化的区域（证明动作有没有生效） */
export async function frameDiff(hwnd: number): Promise<{ changed: { x: number; y: number; w: number; h: number } | null; pct: number; seed: boolean } | null> {
  const res = await ask({ cmd: "vdiff", hwnd: Number(hwnd) || 0 }, 15000).catch(() => null)
  if (!res || res.ok !== true) return null
  const c = res.changed
  const changed = Array.isArray(c) && c.length >= 4 ? { x: Number(c[0]), y: Number(c[1]), w: Number(c[2]), h: Number(c[3]) } : null
  return { changed, pct: Number(res.pct) || 0, seed: res.seed === true }
}

/** 在窗口画面上画编号框（Set-of-Mark），返回图片路径 */
export async function annotateWindow(hwnd: number, boxes: Array<[number, number, number, number, number]>, outPath: string): Promise<{ ok: boolean; path: string; w: number; h: number }> {
  const spec = boxes.map((b) => `${Math.round(b[0])},${Math.round(b[1])},${Math.round(b[2])},${Math.round(b[3])},${b[4]}`).join(";")
  const res = await ask({ cmd: "annotate", hwnd: Number(hwnd) || 0, boxes: spec, path: outPath }, 20000)
  if (!res || res.ok !== true) throw new Error(String(res?.error || "标记失败"))
  return { ok: true, path: String(res.path || outPath), w: Number(res.w) || 0, h: Number(res.h) || 0 }
}

export interface DialogInfo {
  hwnd: number
  title: string
  pid: number
  exe: string
}

/** 列出当前弹出的模态对话框（Win32 对话框类 #32770） */
export async function listDialogs(): Promise<DialogInfo[]> {
  const res = await ask({ cmd: "dialogs" })
  const arr: any[] = Array.isArray(res?.dialogs) ? res.dialogs : []
  return arr.map((d) => ({
    hwnd: Number(d.hwnd) || 0,
    title: String(d.title || ""),
    pid: Number(d.pid) || 0,
    exe: String(d.exe || ""),
  }))
}
