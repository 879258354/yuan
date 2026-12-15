// 电脑控制工具（一个入口，action 分派）
//
// 方法论来自 Windows-Use / winctl / OmniParser 收敛出的四步循环：感知 → 定位 → 动作 → 验证。
// 铁律：
//   1. 动手前先看清楚，动完再确认，不假设成功
//   2. 截图带 grid 时，图上的数字就是真实屏幕坐标，直接拿来点
//   3. 能用快捷键（key）就不点像素
//   4. 切窗口用 focus，它会校验；不要在不确定前台窗口时打字
import type { KernelTool } from "../../../core/tools/src/kernel-tools"
import * as fs from "fs"
import * as path from "path"
import * as w32 from "./win32"
import { capture } from "./capture"
import { listWindows, findWindow, focusWindow, setClipboard, getClipboard, launch, uiaFind, uiaInvoke, uiaFocused, listDialogs, gridScan, getCellInfo, selRect, readGrid, frameSeed, frameDiff, annotateWindow, ensureSheetDoc, applySheetFormat, darkLines, cropWindow, windowRect, type DialogInfo, type ScreenGrid } from "./windows"
import { perceive, sceneText, preflight, buildMarks, marksText, shadowAppend, shadowStats, repairScene, type Mark } from "./fsd"
import { readSheetState, inferSpec } from "./table/struct"
import { audit as auditTable, colName } from "./table/audit"
import { normalize as normalizeSpec } from "./table/spec"
import { planFormat, planRepair, columnsFromRows } from "./table/exec"
import { lookReport } from "./table/visual"
import { DRAW_PLANS } from "./draw/plans"
import { classifyApp, type AppProfile } from "./apps"
import { overlayShow } from "./overlay"

const ENV_READONLY = process.env.YUAN_COMPUTER_READONLY === "1"
// 由设置页控制（每次组装工具时同步），env 优先级更高
let FORCE_READONLY = ENV_READONLY

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const pause = (fast: number, demo: number) => sleep(w32.getPace() === "demo" ? demo : fast)

// 重复动作检测：同一动作同一参数连着调用太多次 = 卡循环
let lastSig = ""
let repeatCount = 0

// ===== 按应用自动切策略 =====
// 前台窗口变了才重新识别，避免每次动作都枚举进程。
let appHwnd = 0
let appCache: AppProfile | null = null
let appTitle = ""
let appExe = ""
let appCls = ""
let shotCount = 0
// 本任务里 launch 打开的新窗口，cleanup 时只关这些，不碰用户原有的
let launched: number[] = []
// Set-of-Mark 编号缓存：click_mark 用，60 秒或换窗口后失效
let markCache: { at: number; hwnd: number; marks: Mark[] } | null = null
// 最近一次由我们准备的表格文档名：WPS 多标签时 COM 的"活动工作簿"可能和
// 显示的不是同一个，读结构/套格式都按这个名字绑定，避免读错表。
let sheetBook = ""

async function appNow(force = false): Promise<AppProfile> {
  const fg = w32.foregroundWindow()
  if (!force && fg === appHwnd && appCache) return appCache
  let win: any = null
  try {
    const list = await listWindows()
    win = list.find((x) => x.hwnd === fg) || null
  } catch {}
  appHwnd = fg
  appTitle = win?.title || ""
  appExe = win?.exe || ""
  appCls = win?.cls || ""
  appCache = classifyApp(appExe, appTitle, appCls)
  return appCache
}

/** 把鼠标移到当前选中的单元格上（靠绿色边框识别，全屏也能准确定位）
 *  注意：selrect 在 PowerShell 里扫全屏像素要 3 秒以上，默认关闭，只在 YUAN_SELRECT=1 时启用。 */
const SELRECT_ON = process.env.YUAN_SELRECT === "1"
let selFail = 0

async function moveToSelection() {
  if (!SELRECT_ON || selFail >= 1) return
  try {
    const r = await selRect(w32.foregroundWindow())
    if (!r) {
      selFail++
      return
    }
    selFail = 0
    const cx = r.x + Math.round(r.w / 2)
    const cy = r.y + Math.round(r.h / 2)
    await w32.click(cx, cy)
  } catch {}
}

/**
 * 把光标确定地移到起始格：先 Esc 退出编辑态，再 Ctrl+Home 回 A1，再按地址走。
 * 全程只用键盘，不依赖名称框 / UIA —— WPS 的 UIA 经常读不到，靠它反而会跳错格。
 */
async function goStart(addr: string) {
  const a = splitAddr(addr) || { col: 1, row: 1 }
  await w32.hotkey("esc").catch(() => {})
  await w32.hotkey("ctrl+home")
  await new Promise<void>((r) => setTimeout(r, 40))
  for (let i = 1; i < a.col; i++) await w32.hotkey("right")
  for (let i = 1; i < a.row; i++) await w32.hotkey("down")
}

/** 屏幕网格里的某一格：直接给出可点的矩形（不等列宽也准） */
function gridCell(g: ScreenGrid, addr: string): { x: number; y: number; w: number; h: number } | null {
  const a = splitAddr(addr)
  if (!a) return null
  const i = a.col - 1
  const j = a.row - 1
  if (i < 0 || j < 0 || i + 1 >= g.cols.length || j + 1 >= g.rows.length) return null
  const x = g.cols[i]
  const y = g.rows[j]
  const w = g.cols[i + 1] - x
  const h = g.rows[j + 1] - y
  if (w < 8 || h < 6) return null
  return { x, y, w, h }
}

/** 真的用鼠标点这个格子（位置来自屏幕网格，跟列宽/缩放无关） */
async function clickCellReal(addr: string, emit: (s: string) => void): Promise<boolean> {
  try {
    const g = await readGrid(w32.foregroundWindow())
    if (!g) return false
    const r = gridCell(g, addr)
    if (!r) return false
    emit(`正在点 ${addr}`)
    await w32.moveTo(r.x + Math.round(r.w / 2), r.y + Math.round(r.h / 2))
    await w32.click(r.x + Math.round(r.w / 2), r.y + Math.round(r.h / 2))
    return true
  } catch {
    return false
  }
}

/** 把网格画成文字，模型据此知道现在能看到哪些格子 */
function gridText(g: ScreenGrid): string {
  const cols = g.cols.length - 1
  const rows = g.rows.length - 1
  const cw = g.cols[1] - g.cols[0]
  const rh = g.rows[1] - g.rows[0]
  const lastCol = g.cols[cols]
  const lastRow = g.rows[rows]
  return `网格：可见 ${cols} 列 × ${rows} 行（第 1 列起点 x=${g.cols[0]}，第 1 行起点 y=${g.rows[0]}，列宽约 ${cw}，行高约 ${rh}），右下到 (${lastCol},${lastRow})。click_cell 用地址直接点。`
}
async function readSelection(): Promise<string> {
  const old = await getClipboard().catch(() => "")
  let got = ""
  for (let i = 0; i < 3 && !got; i++) {
    await w32.hotkey("ctrl+c")
    await new Promise<void>((r) => setTimeout(r, 120 + i * 100))
    got = String((await getClipboard().catch(() => "")) || "")
  }
  await w32.hotkey("esc").catch(() => {})
  if (old) setTimeout(() => { setClipboard(old).catch(() => {}) }, 400)
  return got.replace(/\r\n/g, "\n").trim()
}

/** 让鼠标跟着操作走：优先追输入光标（caret），其次追焦点控件中心。
 *  每一步都调，不分快慢模式——否则用户会看到"指针一直不动，不知道在操作哪里"。 */
async function followFocus() {
  try {
    // 1) 输入光标：记事本、表格单元格编辑时最准
    const c = w32.caretScreen()
    if (c && c.x > 0 && c.y > 0) {
      await w32.moveTo(c.x + 14, c.y + 16)
      return
    }
    // 2) 焦点控件矩形：按钮、输入框
    const f = await uiaFocused()
    if (f && f.w >= 4 && f.h >= 4 && f.w <= 900 && f.h <= 700) {
      await w32.moveTo(f.x + f.w / 2, f.y + f.h / 2)
    }
  } catch {}
}

function guard() {
  if (!w32.available()) {
    throw new Error("当前进程无法调用 Win32（需要 Windows 桌面会话，且不是服务/无桌面环境）")
  }
}

// ===== 弹窗处理 =====
// 错误框/警告框会抢焦点，把后面的操作全部打偏。
// 只在"前台窗口不是上次 focus 的那个"时才去查对话框，平时零开销。
const ERROR_TITLE = /\.NET|错误|异常|Error|Exception|警告|Warning|无法|失败|崩溃/i

async function clickDialogButton(d: DialogInfo): Promise<boolean> {
  // 顺序很重要：优先"取消/关闭/退出"，绝不去点"保存"，避免丢数据
  for (const label of ["取消", "不保存", "关闭", "退出", "Close", "Cancel", "No", "确定", "OK"]) {
    try {
      const r = await uiaInvoke(d.hwnd, label)
      if (r.via === "invoke") return true
    } catch {}
  }
  // 兜底：点右上角关闭
  const w = (await listWindows().catch(() => [])).find((x) => x.hwnd === d.hwnd)
  if (!w || w.rect.width < 40) return false
  await w32.click(w.rect.x + w.rect.width - 22, w.rect.y + 12)
  return true
}

/** 判断前台是不是一个"弹出来挡路的小窗口"（不含 WinUI 应用内对话框） */
async function foregroundPopup(): Promise<DialogInfo | null> {
  const last = w32.getLastFocus()
  const fg = w32.foregroundWindow()
  if (!fg) return null
  if (last && fg === last) return null
  const w = (await listWindows().catch(() => [])).find((x) => x.hwnd === fg)
  if (!w || w.rect.width < 80) return null
  const sc = w32.screen()
  const small = w.rect.width < sc.width * 0.72 && w.rect.height < sc.height * 0.72
  if (!small) return null
  return { hwnd: fg, title: w.title, pid: w.pid, exe: w.exe || "" }
}

/** 自动关掉挡路的弹窗（错误框、警告框、确认框），然后把焦点还给原来的窗口 */
async function autoDismissError(): Promise<string | null> {
  try {
    const pop = await foregroundPopup()
    if (!pop) return null
    // 只自动处理错误/警告类；正常确认框留给模型决定
    if (!ERROR_TITLE.test(pop.title || "")) return null
    const back = w32.getLastFocus()
    try { await focusWindow(pop.hwnd) } catch {}
    await sleep(90)
    const ok = await clickDialogButton(pop)
    await sleep(140)
    if (back && w32.foregroundWindow() !== back) {
      try { await w32.focus(back) } catch {}
    }
    return ok ? pop.title || "弹窗" : null
  } catch {
    return null
  }
}

function guardWrite() {
  if (FORCE_READONLY) throw new Error("电脑控制处于只读模式，只能截图和查看")
  // 急停：Ctrl+Alt+Q。每次动手前检查，按下后本动作立刻放弃
  w32.checkPanic()
}

/**
 * 放慢演示模式下，禁止一切"抄近路"的批量粘贴。
 * 用户要的是看得见的一步一步：点单元格 → 打字 → Tab 下一格。
 * 光在提示词里说没用，模型照样会选更省事的路，所以在工具层直接拦。
 */
function denyBulk(what: string) {
  if (w32.getPace() !== "demo") return
  throw new Error(
    `放慢演示模式下不能用${what}。请像人一样一步步来：` +
      `action=type 逐字输入，Tab/方向键（action=key）逐个单元格推进，` +
      `要选一整片区域就 action=drag 拖选。`,
  )
}

/** 长文本走剪贴板粘贴：比逐字符输入快一个数量级，也不会被输入法吞 */
const PUNCT_RE = /[，。、；：？！“”‘’（）【】《》〈〉…—～·,.;:?!"'()\[\]{}<>\/\\|`~+=_*&^%$#@]/

async function typeSmart(text: string) {
  const s = String(text ?? "")
  if (!s) return
  const demo = w32.getPace() === "demo"
  // 只有"必须粘贴"才走剪贴板：含标点/非 ASCII/多行/长文本。
  // 纯英文数字直接逐字注入，省掉一次剪贴板往返（这是表格填数的主要耗时）。
  const needsPaste = PUNCT_RE.test(s) || /[^\x00-\x7F]/.test(s) || s.includes("\n") || s.length > 40
  const usePaste = demo ? (s.includes("\n") || s.length > 40 || PUNCT_RE.test(s)) : needsPaste
  if (usePaste) {
    const old = await getClipboard().catch(() => "")
    await setClipboard(s)
    await w32.hotkey("ctrl+v")
    // 等粘贴落进单元格再返回，否则紧接着的 Tab/Enter 会让内容跑到下一格
    await new Promise<void>((r) => setTimeout(r, 60))
    // 还回原来的剪贴板，但只在内容还是我们写进去的时候（别覆盖用户新复制的东西）
    if (old) {
      setTimeout(async () => {
        try {
          const now = await getClipboard()
          if (now === s) await setClipboard(old)
        } catch {}
      }, 900)
    }
    return
  }
  await w32.typeText(s)
}

/**
 * 整块写入：把二维数组拼成「Tab 分列、换行分行」，一次 Ctrl+V 灌进表格。
 * Excel/WPS 粘贴时会自动按 Tab/换行分格 —— 无论多少格都只要一次粘贴，不再逐格等。
 */
async function pasteGrid(grid: any[][], emit: (s: string) => void): Promise<number> {
  let cells = 0
  const text = grid
    .map((r) => {
      const row = Array.isArray(r) ? r : [r]
      return row
        .map((v) => {
          if (String(v ?? "") !== "") cells++
          return String(v ?? "").replace(/[\t\r\n]+/g, " ")
        })
        .join("\t")
    })
    .join("\r\n")
  const old = await getClipboard().catch(() => "")
  await setClipboard(text)
  emit("正在写入表格")
  await w32.hotkey("ctrl+v")
  // 粘贴是异步的：等它落格（一次，不再每格等）
  await new Promise<void>((r) => setTimeout(r, 120))
  if (old) {
    setTimeout(async () => {
      try {
        const now = await getClipboard()
        if (now === text) await setClipboard(old)
      } catch {}
    }, 900)
  }
  return cells
}

function shotText(s: Awaited<ReturnType<typeof capture>>): string {
  const [rw, rh] = s.real
  const [sw, sh] = s.sent
  const [ox, oy] = s.origin
  let t = `截图：真实画面 ${rw}×${rh} @(${ox},${oy})，发给你的是 ${sw}×${sh}（scale=${s.scale}）。`
  if (s.grid) {
    t += `\n图中网格标注的数字就是真实屏幕坐标，点它直接用那个数字，不要换算。`
  } else {
    t += `\n如果从图片上量像素：x_real=${ox}+x_image/${s.scale}，y_real=${oy}+y_image/${s.scale}。不确定就加 grid:true 重新截一张。`
  }
  t += `\n操作完成后必须再截一张确认结果。`
  return t
}

function stepLabel(st: any): string {
  const a = String(st.action || "")
  if (a === "click") return `点击 (${st.x},${st.y})`
  if (a === "click_element") return `点「${st.name || ""}」`
  if (a === "type") return `输入 ${String(st.text || "").slice(0, 12)}`
  if (a === "key") return `按 ${st.key || ""}`
  if (a === "drag") return "拖选"
  if (a === "wait") return "停顿"
  if (a === "scroll") return "滚动"
  return a || "动作"
}

/** 把 rows / columns 两种入参统一成二维数组 + 填充顺序 */
function normalizeGrid(args: Record<string, any>): { grid: any[][]; order: "row" | "col" } {
  const rows = Array.isArray(args.rows) ? args.rows : []
  const columns = Array.isArray(args.columns) ? args.columns : null
  const order: "row" | "col" = String(args.order || "row").toLowerCase() === "col" ? "col" : "row"
  if (rows.length) return { grid: rows.map((r: any) => (Array.isArray(r) ? r : [r])), order }
  if (columns && columns.length) {
    const maxLen = Math.max(...columns.map((c: any) => (Array.isArray(c) ? c.length : 1)))
    const grid: any[][] = []
    for (let r = 0; r < maxLen; r++) {
      grid.push(columns.map((c: any) => (Array.isArray(c) ? (c[r] ?? "") : "")))
    }
    return { grid, order: "col" }
  }
  return { grid: [], order }
}

/** 在网格线里找包含 coord 的那一格，返回第 index 格的中心（超出范围返回 null） */
function cellCenter(bounds: number[], coord: number, index: number): number | null {
  let start = -1
  for (let k = 0; k < bounds.length - 1; k++) {
    if (coord >= bounds[k] && coord < bounds[k + 1]) {
      start = k
      break
    }
  }
  if (start < 0) return null
  const j = start + index
  if (j < 0 || j + 1 >= bounds.length) return null
  return Math.round((bounds[j] + bounds[j + 1]) / 2)
}

/**
 * 纯鼠标填表：点一格 → 打字 → 点下一格。
 * 列宽不等也能点准：先扫一次真实网格线，按每列/每行的实际位置点中心。
 */
async function mouseFill(
  hwnd: number,
  pid: number,
  x: number,
  y: number,
  rows: any[][],
  emit: (s: string) => void,
  cellW = 0,
  cellH = 0,
  order: "row" | "col" = "row",
): Promise<{ ok: boolean; cells: number }> {
  // 像素扫描在这个界面不稳定（会把工具栏的线当成网格线），先关掉：
  // 用固定格距 + 可传 cellW/cellH。列宽不等的情况见后续方案（名称框定位）。
  if (!cellW) cellW = 123
  if (!cellH) cellH = 37
  const xs: number[] = []
  const ys: number[] = []
  const useGrid = false

  const posX = (c: number) => (useGrid ? cellCenter(xs, x, c) ?? x + c * cellW : x + c * cellW)
  const posY = (r: number) => (useGrid ? cellCenter(ys, y, r) ?? y + r * cellH : y + r * cellH)

  await w32.click(x, y)
  await pause(20, 60)

  const maxCols = Math.max(...rows.map((r) => (Array.isArray(r) ? r.length : 1)))
  let cells = 0

  const doCell = async (r: number, c: number, text: string) => {
    w32.checkTakeover()
    if (!(r === 0 && c === 0)) {
      emit(`正在点第 ${r + 1} 行第 ${c + 1} 列`)
      await w32.click(posX(c), posY(r))
      await pause(60, 110)
    }
    if (text) {
      await typeSmart(text)
      cells++
    }
  }

  if (order === "col") {
    for (let c = 0; c < maxCols; c++) {
      for (let r = 0; r < rows.length; r++) {
        const row = Array.isArray(rows[r]) ? rows[r] : [rows[r]]
        if (c >= row.length) continue
        await doCell(r, c, String(row[c] ?? ""))
      }
      await pause(30, 80)
    }
  } else {
    for (let r = 0; r < rows.length; r++) {
      const row = Array.isArray(rows[r]) ? rows[r] : [rows[r]]
      for (let c = 0; c < row.length; c++) await doCell(r, c, String(row[c] ?? ""))
      await pause(30, 80)
    }
  }
  return { ok: true, cells }
}

// ===== 应用学习：第一次用时扫一遍控件，存相对位置，之后直接复用 =====
const APPS_DIR = path.join(process.env.YUAN_DATA_DIR || path.join(process.cwd(), "data"), "computer", "apps")
let APPS_DIR_CUR = APPS_DIR

function appKeyOf(exe: string, cls: string): string {
  const e = String(exe || "app").replace(/\.exe$/i, "")
  const c = String(cls || "").replace(/[^A-Za-z0-9_.-]/g, "")
  return `${e}_${c}`
}
function appProfilePath(exe: string, cls: string): string {
  return path.join(APPS_DIR_CUR, `${appKeyOf(exe, cls)}.json`)
}
function loadAppProfile(exe: string, cls: string): any | null {
  try {
    return JSON.parse(fs.readFileSync(appProfilePath(exe, cls), "utf8"))
  } catch {
    return null
  }
}
function saveAppProfile(exe: string, cls: string, data: any) {
  try {
    fs.mkdirSync(APPS_DIR_CUR, { recursive: true })
    fs.writeFileSync(appProfilePath(exe, cls), JSON.stringify(data, null, 2), "utf8")
  } catch {}
}

/** 扫一遍当前窗口的控件，记成「名字 → 相对位置」，窗口缩放也能还原 */
async function learnApp(hwnd: number, win: any, emit: (s: string) => void): Promise<any> {
  emit(`正在学习「${win?.title || win?.exe || "应用"}」的控件`)
  const els = await uiaFind({ hwnd, pid: win?.pid || 0, max: 260, deep: true }).catch(() => [])
  const controls: Record<string, any> = {}
  const r = win?.rect || { x: 0, y: 0, width: 1, height: 1 }
  for (const e of els) {
    if (!e.name || e.w < 4 || e.h < 4) continue
    const key = `${e.type}:${e.name}`.slice(0, 80)
    if (controls[key]) continue
    controls[key] = {
      type: e.type,
      name: e.name,
      rel: [Number(((e.x - r.x) / Math.max(1, r.width)).toFixed(4)), Number(((e.y - r.y) / Math.max(1, r.height)).toFixed(4))],
      relW: Number((e.w / Math.max(1, r.width)).toFixed(4)),
      relH: Number((e.h / Math.max(1, r.height)).toFixed(4)),
    }
  }
  const profile = {
    exe: win?.exe || "",
    cls: win?.cls || "",
    title: win?.title || "",
    windowSize: [r.width, r.height],
    learnedAt: Date.now(),
    controlCount: Object.keys(controls).length,
    controls,
  }
  saveAppProfile(win?.exe || "", win?.cls || "", profile)
  return profile
}
// 相对坐标 = (点 - 窗口左上) / 窗口宽高。窗口大小变了按比例还原，不会偏。
const MENU_STORE_DEFAULT = path.join(process.env.YUAN_DATA_DIR || path.join(process.cwd(), "data"), "computer", "menus.json")
let MENU_STORE = MENU_STORE_DEFAULT

function loadMenus(): Record<string, any> {
  try {
    return JSON.parse(fs.readFileSync(MENU_STORE, "utf8"))
  } catch {
    return {}
  }
}
function saveMenus(db: Record<string, any>) {
  try {
    fs.mkdirSync(path.dirname(MENU_STORE), { recursive: true })
    fs.writeFileSync(MENU_STORE, JSON.stringify(db, null, 2), "utf8")
  } catch {}
}

// ===== 表格地址 / 名称框定位 =====
function splitAddr(a: string): { col: number; row: number } | null {
  const m = /^([A-Za-z]{1,3})([0-9]{1,7})$/.exec(String(a || "").trim())
  if (!m) return null
  let col = 0
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64)
  return { col, row: Number(m[2]) }
}
function numToCol(n: number): string {
  let s = ""
  let v = n
  while (v > 0) {
    const m = (v - 1) % 26
    s = String.fromCharCode(65 + m) + s
    v = Math.floor((v - 1) / 26)
  }
  return s
}
function addrOf(col: number, row: number): string {
  return `${numToCol(col)}${row}`
}

/** 名称框位置：第一次扫一次存进应用档案，之后直接读缓存（窗口尺寸差 3% 内视为同一布局） */
async function nameBoxOf(hwnd: number, pid: number): Promise<{ x: number; y: number; w: number; h: number } | null> {
  try {
    const win = (await listWindows().catch(() => [])).find((w) => w.hwnd === hwnd)
    if (win) {
      const prof = loadAppProfile(win.exe || "", win.cls || "")
      const cached = prof?.calib
      if (cached?.nameBox && Math.abs(Number(cached.windowSize?.[0]) - win.rect.width) <= win.rect.width * 0.03) {
        return cached.nameBox
      }
    }
  } catch {}
  const info = await getCellInfo(hwnd, pid).catch(() => null)
  if (!info || info.nameBox.x <= 0) return null
  try {
    const win = (await listWindows().catch(() => [])).find((w) => w.hwnd === hwnd)
    if (win) {
      const db = loadAppProfile(win.exe || "", win.cls || "") || { exe: win.exe, cls: win.cls, controls: {} }
      db.calib = { nameBox: info.nameBox, windowSize: [win.rect.width, win.rect.height], at: Date.now() }
      saveAppProfile(win.exe || "", win.cls || "", db)
    }
  } catch {}
  return info.nameBox
}

/** 用名称框跳到指定单元格：跟列宽/行高/窗口大小都无关，绝对准 */
async function gotoCell(hwnd: number, pid: number, addr: string, emit: (s: string) => void): Promise<boolean> {
  // 关键：单元格还在编辑状态时，点名称框会被忽略 —— 先按 Enter 提交
  await w32.hotkey("enter").catch(() => {})
  await pause(20, 60)

  // 第一次进入这个应用时标定过名称框位置，直接复用（省掉每次 UIA 扫描）
  const nb = await nameBoxOf(hwnd, pid)
  if (!nb || nb.x <= 0) return false

  for (let attempt = 0; attempt < 2; attempt++) {
    emit(`正在定位 ${addr}`)
    await w32.click(nb.x + Math.round(nb.w / 2), nb.y + Math.round(nb.h / 2), "left", attempt === 0 ? 1 : 2)
    await pause(30, 80)
    await w32.hotkey("ctrl+a")
    await w32.typeText(addr)
    await w32.hotkey("enter")
    await pause(20, 60)

    const after = await getCellInfo(hwnd, pid).catch(() => null)
    if (after && after.addr.toUpperCase() === addr.toUpperCase()) {
      // 跳完立刻把鼠标带回这个格子（不要停在名称框上）
      await moveToSelection()
      return true
    }
  }
  return false
}

/**
 * 表格填充：逐格用名称框定位 + 输入，最后逐格读回校验。
 * 不依赖坐标，列宽不等、窗口缩放都不影响。
 */
async function cellFill(
  hwnd: number,
  pid: number,
  startAddr: string,
  grid: any[][],
  order: "row" | "col",
  emit: (s: string) => void,
  verify: "all" | "last" | "none",
): Promise<{ ok: boolean; cells: number; mismatches: string[] }> {
  const start = splitAddr(startAddr) || { col: 1, row: 1 }
  if (!(await gotoCell(hwnd, pid, startAddr, emit))) return { ok: false, cells: 0, mismatches: [] }

  const need: Array<{ addr: string; text: string }> = []
  const maxCols = Math.max(...grid.map((r) => (Array.isArray(r) ? r.length : 1)))
  if (order === "col") {
    for (let c = 0; c < maxCols; c++) {
      for (let r = 0; r < grid.length; r++) {
        const row = Array.isArray(grid[r]) ? grid[r] : [grid[r]]
        if (c >= row.length) continue
        if (r > 0 && c === 0) await moveToSelection()
                const text = String(row[c] ?? "")
        if (text) need.push({ addr: addrOf(start.col + c, start.row + r), text })
      }
    }
  } else {
    for (let r = 0; r < grid.length; r++) {
      const row = Array.isArray(grid[r]) ? grid[r] : [grid[r]]
      for (let c = 0; c < row.length; c++) {
        if (r > 0 && c === 0) await moveToSelection()
                const text = String(row[c] ?? "")
        if (text) need.push({ addr: addrOf(start.col + c, start.row + r), text })
      }
    }
  }

  let cells = 0
  for (const item of need) {
    w32.checkTakeover()
    await gotoCell(hwnd, pid, item.addr, emit)
    await w32.typeText(item.text)
    await w32.hotkey("enter").catch(() => {}) // 提交，避免下一格点名称框被忽略
    cells++
  }

  const mismatches: string[] = []
  if (verify !== "none") {
    emit("正在核对内容")
    const toCheck = verify === "all" ? need : need.slice(-1)
    for (const item of toCheck) {
      await gotoCell(hwnd, pid, item.addr, () => {})
      const info = await getCellInfo(hwnd, pid).catch(() => null)
      const got = (info?.value ?? "").trim()
      if (got !== item.text.trim()) mismatches.push(`${item.addr}: 期望「${item.text}」实际「${got}」`)
    }
  }

  return { ok: true, cells, mismatches }
}

/** 有没有对话框挡在目标前面（通用判断，不依赖具体应用） */
async function blockedBy(): Promise<{ hwnd: number; title: string } | null> {
  try {
    const fg = w32.foregroundWindow()
    const last = w32.getLastFocus()

    // ① 最快：目标窗口被禁用 → 一定是模态框挡着（不用查 UIA）
    if (last && !w32.isEnabled(last)) {
      return { hwnd: fg || last, title: "对话框（窗口被禁用）" }
    }

    // ① 应用内对话框：焦点落在「确定/取消/保存…」这类按钮上，说明有个模态框开着
    const f = await uiaFocused().catch(() => null)
    if (f && /^(确定|取消|是|否|保存|不保存|关闭|放弃|重试|OK|Cancel|Yes|No|Save|Close|Retry)$/.test(f.name || "")) {
      return { hwnd: fg, title: `对话框（焦点在「${f.name}」）` }
    }

    // ② 独立弹窗：前台换了，而且是个小窗口
    if (!last || !fg || fg === last) return null
    const w = (await listWindows().catch(() => [])).find((x) => x.hwnd === fg)
    if (!w) return null
    const sc = w32.screen()
    const small = w.rect.width < sc.width * 0.75 && w.rect.height < sc.height * 0.75
    if (!small) return null
    return { hwnd: fg, title: w.title || "对话框" }
  } catch {
    return null
  }
}

/** 挡住时：截图 + 说明一起回给模型，让它自己看着点 */
async function blockedReply(b: { hwnd: number; title: string }): Promise<string> {
  try {
    const s = await capture({ maxWidth: 1100 })
    return (
      `@@IMG@@${JSON.stringify({ images: [{ mime: s.mime, path: s.path, title: "挡住操作的对话框" }] })}\n` +
      `被「${b.title}」挡住了，动作没有执行。先看截图，用 click 点到它上面的按钮（取消/不保存/关闭/确定），` +
      `点完用 state 确认它消失了再继续。`
    )
  } catch {
    return `被「${b.title}」挡住了，动作没有执行。先用 dismiss 或截图看看这个对话框。`
  }
}

// 本进程内已经触发过学习的应用，避免每个动作都扫一遍
let learnedKeys = new Set<string>()

/** 根据启动目标猜已有窗口（避免重复开会话） */
function targetMatcher(target: string): ((w: { title: string; exe?: string }) => boolean) | null {
  const t = String(target || "").toLowerCase().trim()
  if (!t) return null
  const exe = (w: { exe?: string }) => String(w.exe || "").toLowerCase()
  if (/^(excel|et)$/.test(t)) return (w) => /^(excel|et)$/.test(exe(w)) || /WPS\s*表格|工作簿|Excel/i.test(w.title)
  if (/^(wps|word|winword)$/.test(t)) return (w) => /^(wps|winword|word)$/.test(exe(w)) || /WPS\s*文字|文档|Word/i.test(w.title)
  if (/^(notepad)$/.test(t)) return (w) => /notepad/i.test(exe(w)) || /记事本|Notepad/i.test(w.title)
  if (/^(chrome|msedge|edge|firefox)$/.test(t)) return (w) => new RegExp(`^(${t})$`, "i").test(exe(w))
  if (t.length >= 2) return (w) => w.title.toLowerCase().includes(t)
  return null
}

/** 在名称框里输入任意范围（如 A:C / A1:C5），用来选整列 */
async function selectRange(hwnd: number, pid: number, addr: string, emit: (s: string) => void): Promise<boolean> {
  const nb = await nameBoxOf(hwnd, pid)
  if (!nb || nb.x <= 0) return false
  emit(`正在选中 ${addr}`)
  await w32.click(nb.x + Math.round(nb.w / 2), nb.y + Math.round(nb.h / 2))
  await pause(20, 60)
  await w32.hotkey("ctrl+a")
  await w32.typeText(addr)
  await w32.hotkey("enter")
  await pause(40, 80)
  return true
}

/** 自动调整列宽：Excel/WPS 的 Alt+H → O → I */
async function autoFitColumns(hwnd: number, pid: number, cols: string, emit: (s: string) => void): Promise<boolean> {
  if (!(await selectRange(hwnd, pid, cols, emit))) return false
  emit("正在自动调整列宽")
  await w32.hotkey("alt+h")
  await pause(50, 120)
  await w32.hotkey("o")
  await pause(50, 120)
  await w32.hotkey("i")
  await pause(100, 180)
  return true
}

/** 给选中区域加所有框线：Excel/WPS 的 Alt+H → B → A */
async function addBorders(hwnd: number, pid: number, range: string, emit: (s: string) => void): Promise<boolean> {
  if (!(await selectRange(hwnd, pid, range, emit))) return false
  emit("正在加框线")
  await w32.hotkey("alt+h")
  await pause(50, 120)
  await w32.hotkey("b")
  await pause(50, 120)
  await w32.hotkey("a")
  await pause(100, 180)
  return true
}

export interface ComputerOptions {
  /** 只读：只允许截图/读控件，禁止点击、输入、启动 */
  readonly?: boolean
  /** 节奏：fast 干活优先，demo 放慢（鼠标滑动、逐字输入都变慢，肉眼能跟上） */
  pace?: "fast" | "demo"
  /** 数据目录：菜单学习结果存在这里 */
  dataDir?: string
}

/** Catmull-Rom 插值：少量控制点 → 密集折线（鼠标画出来才平滑） */
function catmullRom(pts: Array<[number, number]>, step = 0.12): Array<[number, number]> {
  if (pts.length < 3) return pts
  const P: Array<[number, number]> = [pts[0], ...pts, pts[pts.length - 1]]
  const out: Array<[number, number]> = []
  for (let i = 1; i < P.length - 2; i++) {
    const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2]
    for (let t = 0; t < 1; t += step) {
      const t2 = t * t, t3 = t2 * t
      const x = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3)
      const y = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
      out.push([x, y])
    }
  }
  out.push(pts[pts.length - 1])
  return out
}

export function computerTool(options: ComputerOptions = {}): KernelTool {  FORCE_READONLY = options.readonly === true || ENV_READONLY
  if (options.dataDir) {
    MENU_STORE = path.join(options.dataDir, "computer", "menus.json")
    APPS_DIR_CUR = path.join(options.dataDir, "computer", "apps")
  }
  const DATA_DIR = options.dataDir || process.env.YUAN_DATA_DIR || path.join(process.cwd(), "data")
  const SHOT_DIR = path.join(process.env.TEMP || process.env.TMPDIR || ".", "yuan-computer")
  const demo = options.pace === "demo"
  w32.setPace(demo ? "demo" : "fast")
  // 每个任务重置截图计数（应用策略里的张数上限按任务算）
  shotCount = 0
  appHwnd = 0
  appCache = null
  launched = []
  lastSig = ""
  repeatCount = 0
  learnedKeys = new Set<string>()

  const demoHint = demo
    ? "【放慢演示中】用户要看着你实时操作，不是看你把结果生成好再打开。硬规则：" +
      "① 严禁用脚本/命令先生成成品文件再打开（例如 python 生成 xlsx、bash 写 csv 再 start 打开）——必须打开空白程序，在界面里做；" +
      "② 做表格**只调用一次 action=table**（传 app + rows），它会新建、Ctrl+Home 定位 A1、整表填完；" +
      "不要截图、不要算坐标、不要分步；" +
      "③ 其它连续操作（选区、加粗、改格式）用 action=sequence 打包成一次调用，例如 " +
      "[{action:'key',key:'ctrl+home'},{action:'key',key:'shift+right'},{action:'key',key:'ctrl+b'}]；" +
      "④ 绝不 action=clipboard 写入、绝不 key ctrl+v（会被拒绝）；" +
      "⑤ 只在全部做完后截一次图确认；整个任务最多 2 张截图，定位优先用 action=read/find（文字结果，不耗图片 token）。"
    : ""

  return {
    name: "computer",
    description:
      "操作本机桌面：看屏幕、点鼠标、打字、按键、滚动、拖拽、管窗口、开程序、读写剪贴板。" +
      "定位**优先**用 read/find 读控件（UIA 无障碍树：精确、快、**不耗图片 token**），读不到再用 screenshot 点像素；" +
      "点控件用 click_element（按控件名，窗口被遮住也能点）；点裸坐标用 click。" +
      "用法：先看（read 或 screenshot）→ 再动手 → 动完再看一眼确认。" +
      "截图可带 grid:true，图上数字就是真实屏幕坐标。坐标一律是真实屏幕物理像素（左上为 0,0，多屏可能为负）。" +
      "**做表格直接一条命令**：action=table {app:'excel', rows:[[\"物品\",\"数量\"],[\"牙刷\",\"2\"]]} —— " +
      "它会打开程序、新建、先 Esc 退出编辑态再 Ctrl+Home 回到 A1（只用键盘，不碰名称框/UIA），然后把整张表**一次粘贴**填满，" +
      "再自动加粗表头、自适应列宽、加框线，最后回到 A1。想核对实际内容就传 verify:true（复制回来逐行比）。" +
      "只有明确要“看着她一格一格敲”才传 cells:true（慢但看得清）。" +
      "表格单元格 WPS/Excel 不暴露给 UIA，所以改用**屏幕网格**：action=grid 量出每列每行的真实像素边界，" +
      "action=click_cell {addr:'C3'} 就按这个网格把鼠标精确点到 C3 中心（实测列宽不等、缩放都不偏）。" +
      "fill/table 会先点中起始格再写入，鼠标始终落在真实格子上。" +
      "action=table_audit 是表格体检（只读）：用 COM 回读界面上的边框/字重/对齐/列宽/数字格式，" +
      "和版式规范逐项比对，直接指出「哪条边、哪一列」不对，并给 0~100 分（>=90 好，>=75 可接受，<75 重做）。" +
      "改完表一定先 table_audit，不要凭感觉说「已经做好了」。" +
      "action=table_fix 会按体检结果只修失败项（不整表重来），每轮修完重新回读打分。" +
      "action=table_look 是视觉核验：沿每条应有的线取屏幕像素，判断看起来是实线/虚线/没线，" +
      "并附一张表格 1:1 裁切图。属性对不等于看得见——填充太浅、线被盖住只有它能发现。" +
      "**手绘用 draw，一次画完整张**：给 rect（画布屏幕矩形）和 paths（每条 points 是 0~1 归一化坐标，4~40 个点），" +
      "执行器自动插值成平滑曲线，可 mirror:true 左右对称。不要用 click 一点一点描，那样又慢又抖。" +
      "常见图形用 plan（目前有 cat），一条命令画完猫脸。整张插画/大图再考虑 render（Python 算笔触出 PNG）。" +
      "**闭环模式（FSD 式）**：action=perceive 一次读六路（窗口/网格/弹窗/焦点/剪贴板/环境）返回一行状态；" +
      "action=marks 把可点目标编号画在图上（Set-of-Mark），action=click_mark {id:N} 按编号点；" +
      "action=drive {goal, plan:[...]} 按宏动作序列闭环执行——每步前查弹窗/前台/网格，每步后比对画面变化，" +
      "失败自动关弹窗、拉前台、最大化再重试；每步落一条影子数据（action=shadow 可看统计）。" +
      "执行纪律：能一次做完就一次做完，步骤之间不要解释、不要反复看屏幕，整个任务尽量 3 次工具调用内完成。" +
      "**铁律：不许连续单步**。同一件事如果需要两次以上单独的 computer 调用（逐格输入、逐个按键、逐个按钮），就是错误用法——" +
      "建表必须用 action=table（打开+新建+填表+表头加粗一次完成），其它连续动作必须用 action=sequence 打包。" +
      "单次调用只用于：先看一眼、或失败后补救。" +
      "急停：按住 Ctrl+Alt+Q，下一步动作立即放弃。" +
      "会按应用自动选策略：编辑器/终端这类 UIA 读得到的尽量不截图，表格/游戏这类才允许截图（分辨率与张数也按应用限制）。" +
      "**做错了要自己收拾**：点错/跳错页先 action=back（Esc）或 action=undo（Ctrl+Z），再用 action=state 核对当前位置；" +
      "开错应用用 action=close 关掉；任务结束用 action=cleanup 关闭你自己打开过的窗口（不动用户原有的）。" +
      "切换页面后不确定就 action=state 看一眼前台标题和焦点控件，再继续。" +
      "**弹窗会自动处理**：错误框/警告框抢焦点时会先关掉（点退出/关闭/×）、再把焦点还给原窗口；" +
      "遇到其它对话框（保存/确认）用 action=dismiss 手动关，别硬点。" +
      (demoHint ? " " + demoHint : ""),
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          description:
            "screenshot | screen | perceive | marks | click_mark | drive | shadow | table_audit | table_fix | table_look | draw | render | grid | cursor | move | click | click_cell | drag | scroll | type | key | clipboard | windows | focus | launch | read | find | click_element | wait | sequence | fill | table | profile | state | close | cleanup | undo | back | dismiss | menu_click | goto_cell | read_cell | learn | known | nav",
        },
        steps: {
          type: "array",
          description:
            "sequence 用：按顺序执行的步骤数组，每项形如 {action:'click',x,y} / {action:'type',text} / {action:'key',key:'tab'}。一次最多 80 步。",
          items: { type: "object" },
        },
        rows: {
          type: "array",
          description: "要填的二维数组（按行）。例如 [[\"物品\",\"数量\"],[\"牙刷\",\"2\"]]。",
          items: { type: "array", items: { type: "string" } },
        },
        columns: {
          type: "array",
          description: "按列的二维数组：每项是一整列。序号 1..5 这种竖排数据用这个，例如 [[1,2,3,4,5]]。",
          items: { type: "array", items: { type: "string" } },
        },
        order: {
          type: "string",
          description: "填充顺序：row（一行一行，默认）| col（一列一列）。",
        },
        app: {
          type: "string",
          description: "table 用：要打开的表格程序，例如 excel / et / wps。留空则用当前窗口。",
        },
        new: {
          type: "boolean",
          description: "table 用：是否先新建一个空白表（默认 true）。",
        },
        cellW: { type: "number", description: "fill/table 鼠标模式：单元格宽（像素）。不填自动识别，识别失败用 123。" },
        cellH: { type: "number", description: "fill/table 鼠标模式：单元格高（像素）。不填自动识别，识别失败用 37。" },
        mouse: { type: "boolean", description: "fill/table 用：true 才用鼠标逐格点选（慢）；默认走一次粘贴，最快。" },
        cells: { type: "boolean", description: "fill/table 用：true 则一格一格敲（看得清、慢），默认整块粘贴。" },
        boldHeader: { type: "boolean", description: "table 用：是否把第一行表头加粗（默认 true）。" },
        rect: { type: "object", description: "draw 用：画布在屏幕上的矩形 {x,y,w,h}。用 state 或截图里的真实坐标。" },
        plan: { type: "string", description: "render 用：出图方案（cat）。draw 用：预置笔画方案（cat）。" },
        size: { type: "number", description: "render 用：画布边长，默认 1024。" },
        out: { type: "string", description: "render 用：输出 PNG 路径，默认写到数据目录 computer/renders/。" },
        open: { type: "boolean", description: "render 用：生成后直接用默认程序打开（装了 PS 就是 PS）。" },
        hwnd: { type: "number", description: "draw 用：目标窗口句柄。给了就先抢焦点并校验，避免画到别的窗口。" },
        canvas: { type: "boolean", description: "draw 用：没给 rect 时，自动找窗口里的文档页当画布。" },
        paths: {
          type: "array",
          description:
            "draw 用：路径数组。每条 {points:[[x,y],...]}，坐标是相对 rect 的 0~1 归一化值（左上 0,0，右下 1,1）。" +
            "一条路径 4~40 个控制点即可，执行器会自动插值成平滑曲线。可选 close:true 闭合。",
        },
        mirror: { type: "boolean", description: "draw 用：true 则每条路径再画一遍左右镜像（画对称的脸/图案）。" },
        smooth: { type: "boolean", description: "draw 用：默认 true（Catmull-Rom 平滑）；false 则按折线直连。" },
        stepMs: { type: "number", description: "draw 用：每两个插值点之间的停顿（毫秒），默认 4。越小越快。" },
        preset: { type: "string", description: "table / table_audit / table_fix / table_look 用：版式 threeLine / grid / zebra。table 建完会按它自检并返回真实分数。" },
        book: { type: "string", description: "表格类动作用：指定工作簿名（WPS 多标签时防止读到别的表）。默认沿用最近一次建表的工作簿。" },
        menu: { type: "string", description: "menu_click 用：菜单名，如 文件。" },
        item: { type: "string", description: "menu_click 用：菜单项名，如 另存为。" },
        relX: { type: "number", description: "menu_click 用：菜单项相对窗口的横向比例 0~1（读不到时提供，会记住）。" },
        relY: { type: "number", description: "menu_click 用：菜单项相对窗口的纵向比例 0~1。" },
        desktop: { type: "boolean", description: "read/find 用：从整个桌面搜索（找弹窗/菜单里的控件）。" },
        forceRel: { type: "boolean", description: "menu_click 用：跳过 UIA，直接用相对坐标点（自绘菜单）。" },
        dir: { type: "string", description: "nav 用：left/right/up/down/home/end/pgup/pgdown。" },
        times: { type: "number", description: "nav 用：重复几次。" },
        addr: { type: "string", description: "goto_cell / click_cell 用：单元格地址，如 B3。" },
        start: { type: "string", description: "fill/table 用：起始单元格，默认 A1。" },
        id: { type: "number", description: "click_mark 用：marks 返回的编号。" },
        plan: {
          type: "array",
          description:
            "drive 用：宏动作序列，每项就是一个普通 computer 参数对象，例如 [{action:'table',app:'excel',rows:[[...]]},{action:'perceive'}]。会逐步做安全仲裁、差异验证和失败自愈。",
          items: { type: "object" },
        },
        goal: { type: "string", description: "drive 用：这次任务要干什么（写进影子数据，便于复盘）。" },
        repair: { type: "number", description: "drive 用：每步最多自愈重试几次，默认 2。" },
        days: { type: "number", description: "shadow 用：统计最近几天，默认 7。" },
        preset: { type: "string", description: "table_audit 用：版式预设 threeLine / grid / zebra，默认 threeLine。" },
        spec: { type: "object", description: "table_audit 用：完整版式规范（columns/header/borders 等），给了就覆盖 preset 默认值。" },
        verify: { type: "boolean", description: "fill/table 用：true 逐格核对，false 不核对，默认只核对最后一格（快）。" },
        x: { type: "number", description: "屏幕 x（真实像素）" },
        y: { type: "number", description: "屏幕 y（真实像素）" },
        width: { type: "number", description: "截图区域宽（配合 x/y/height 用；不填=全屏）" },
        height: { type: "number", description: "截图区域高" },
        grid: { type: "boolean", description: "截图叠加真实坐标网格，定位更准" },
        gridStep: { type: "number", description: "网格间距，默认 200" },
        maxWidth: { type: "number", description: "截图最长边，默认按应用类型给" },
        force: { type: "boolean", description: "截图超出该应用张数上限时，强制再截一张" },
        button: { type: "string", description: "left | right | middle，默认 left" },
        count: { type: "number", description: "点击次数，1 或 2（双击）" },
        fromX: { type: "number", description: "拖拽起点 x" },
        fromY: { type: "number", description: "拖拽起点 y" },
        toX: { type: "number", description: "拖拽终点 x（也可用 x/y）" },
        toY: { type: "number", description: "拖拽终点 y" },
        delta: { type: "number", description: "滚动格数，正数向上，负数向下" },
        text: { type: "string", description: "type 时要打的文字；clipboard 写模式的内容" },
        key: { type: "string", description: "快捷键，如 ctrl+s / alt+tab / enter / tab" },
        mode: { type: "string", description: "clipboard 动作：read（默认）| write" },
        hwnd: { type: "number", description: "focus / close 的窗口句柄（来自 windows）" },
        title: { type: "string", description: "focus / close 用标题片段匹配窗口" },
        target: { type: "string", description: "launch 的目标：程序名 / 路径 / 网址" },
        name: { type: "string", description: "read/find/click_element 的控件名（按钮上的字）" },
        type: { type: "string", description: "控件类型过滤，如 Button / Edit / MenuItem" },
        max: { type: "number", description: "read/find 最多返回多少条，默认 read 120 / find 40" },
        substring: { type: "boolean", description: "find 时按包含匹配而不是精确匹配" },
        seconds: { type: "number", description: "wait 秒数" },
        ms: { type: "number", description: "wait 毫秒数" },
      },
      required: ["action"],
    },
    async execute(baseArgs, ctx) {
      // 实时状态：前端状态条 + 屏幕角落实时显示"在操作哪个应用、干什么"
      const emit = (label: string) => {
        try { ctx?.onEvent?.({ type: "tool_work", name: "computer", done: 1, total: 0, rate: 0, unit: "", label }) } catch {}
        const appLabel = appCache && appCache.kind !== "generic" ? appCache.label : ""
        overlayShow(appLabel ? `元正在操作：${appLabel} · ${label}` : `元正在操作 · ${label}`)
      }

      // 第一次碰这个应用就学一遍（不依赖 focus/launch，直接操作也学）
      const ensureLearned = async () => {
        try {
          await appNow()
          const key = `${appExe}|${appCls}`
          if (!appExe && !appCls) return
          if (learnedKeys.has(key)) return
          learnedKeys.add(key)
          if (loadAppProfile(appExe, appCls)) return
          const fg = w32.foregroundWindow()
          const win = (await listWindows().catch(() => [])).find((w) => w.hwnd === fg)
          if (win) await learnApp(fg, win, emit)
        } catch {}
      }

      // 单步执行（sequence 内部复用同一条链路）
      const runOne = async (args: Record<string, any>): Promise<string> => {
        const action = String(args.action || "").trim().toLowerCase()

        // 所有会动手的动作前，先确保当前应用学过
        if (/^(click|type|key|fill|table|click_element|goto_cell|menu_click|drag|scroll)$/.test(action)) {
          await ensureLearned()
        }

        if (action === "screenshot") {
          const profile = await appNow()
          if (args.force !== true && shotCount >= profile.maxShots) {
            return `本任务截图已达上限（${profile.maxShots} 张 · ${profile.label}）。${profile.advice} 确实需要再加一张就传 force=true。`
          }
          emit(`正在看屏幕（${profile.label}）`)
          const s = await capture({
            full: !(Number(args.width) > 0 && Number(args.height) > 0),
            x: Number(args.x) || 0,
            y: Number(args.y) || 0,
            width: Number(args.width) || 0,
            height: Number(args.height) || 0,
            grid: args.grid === undefined ? profile.grid : args.grid === true,
            gridStep: Number(args.gridStep) || 200,
            maxWidth: Number(args.maxWidth) || profile.shotWidth,
          })
          shotCount++
          let extra = ""
          if (profile.kind === "spreadsheet") {
            try {
              const g = await readGrid(w32.foregroundWindow())
              if (g) extra = `\n${gridText(g)}`
            } catch {}
          }
          return `@@IMG@@${JSON.stringify({ images: [{ mime: s.mime, path: s.path, title: "屏幕" }] })}\n${shotText(s)}${extra}`
        }

        if (action === "profile") {
          const profile = await appNow(true)
          return JSON.stringify(
            {
              app: appTitle,
              exe: appExe,
              kind: profile.kind,
              label: profile.label,
              uia: profile.uia,
              shotWidth: profile.shotWidth,
              grid: profile.grid,
              maxShots: profile.maxShots,
              advice: profile.advice,
            },
            null,
            2,
          )
        }

        if (action === "screen") {
          guard()
          return JSON.stringify({ screen: w32.screen(), cursor: w32.cursor() }, null, 2)
        }

        if (action === "cursor") {
          guard()
          const c = w32.cursor()
          return `光标在 (${c.x}, ${c.y})`
        }

        if (action === "move") {
          guard(); guardWrite()
          emit(`正在移动到 (${Math.round(Number(args.x) || 0)}, ${Math.round(Number(args.y) || 0)})`)
          await w32.moveTo(Number(args.x) || 0, Number(args.y) || 0)
          return `已移动到 (${Math.round(Number(args.x) || 0)}, ${Math.round(Number(args.y) || 0)})`
        }

        if (action === "click") {
          guard(); guardWrite()
          emit(`正在点击 (${Math.round(Number(args.x) || 0)}, ${Math.round(Number(args.y) || 0)})`)
          await w32.click(Number(args.x) || 0, Number(args.y) || 0, String(args.button || "left"), Number(args.count) || 1)
          return `已点击 (${Math.round(Number(args.x) || 0)}, ${Math.round(Number(args.y) || 0)}) ${args.button || "left"} ×${Number(args.count) || 1}`
        }

        if (action === "drag") {
          guard(); guardWrite()
          emit("正在拖拽")
          const x1 = Number(args.fromX ?? args.x) || 0
          const y1 = Number(args.fromY ?? args.y) || 0
          const x2 = Number(args.toX) || 0
          const y2 = Number(args.toY) || 0
          await w32.drag(x1, y1, x2, y2, String(args.button || "left"))
          return `已拖拽 (${x1},${y1}) → (${x2},${y2})`
        }

        if (action === "scroll") {
          guard(); guardWrite()
          emit("正在滚动")
          w32.scroll(Number(args.delta) || 1)
          return `已滚动 ${Number(args.delta) || 1} 格`
        }

        if (action === "type") {
          guard(); guardWrite()
          const block = await blockedBy()
          if (block) return await blockedReply(block)
          const closed = await autoDismissError()
          await w32.ensureFocus()
          // 先到、再打：指针先滑到光标处，稍等一下让眼睛跟上，文字才出现
          await followFocus()
          await pause(15, 80)
          const text = String(args.text ?? "")
          emit(`正在输入 ${text.length} 个字符`)
          await typeSmart(text)
          // 表格里输完立刻回车提交：不然单元格还在编辑态，下一次点击/跳格会被吞掉
          if (appCache && appCache.kind === "spreadsheet" && args.commit !== false) {
            await w32.hotkey("enter")
          }
          return `已输入 ${text.length} 个字符${closed ? `（已自动关闭弹窗：${closed}）` : ""}`
        }

        if (action === "key") {
          guard(); guardWrite()
          const blockK = await blockedBy()
          if (blockK && !/^(esc|escape|enter|tab|alt\+n|alt\+y)$/i.test(String(args.key || ""))) return await blockedReply(blockK)
          const closed = await autoDismissError()
          await w32.ensureFocus()
          const k = String(args.key || "")
          if (/(^|\+)ctrl\+v$|ctrl\+shift\+v/i.test(k.replace(/\s/g, ""))) denyBulk("剪贴板粘贴（Ctrl+V）")
          const NAV = /^(tab|enter|up|down|left|right|home|end|pageup|pagedown|ctrl\+home)$/i
          // 非换焦点的按键：先把指针带到当前控件再按
          if (!NAV.test(k)) await followFocus()
          emit(`正在按 ${k}`)
          await w32.hotkey(k)
          // 换完焦点，等它落定再把指针带去新位置（下一步动作前就位）
          if (NAV.test(k)) {
            await sleep(pause(40, 120))
            await followFocus()
          }
          return `已按 ${k}${closed ? `（已自动关闭弹窗：${closed}）` : ""}`
        }

        if (action === "clipboard") {
          guard()
          const mode = String(args.mode || "read").toLowerCase()
          if (mode === "write") {
            guardWrite()
            denyBulk("写入剪贴板")
            await setClipboard(String(args.text ?? ""))
            return "已写入剪贴板"
          }
          const v = await getClipboard()
          return v ? `剪贴板：${v}` : "剪贴板为空"
        }

        if (action === "read" || action === "find") {
          guard()
          emit(action === "read" ? "正在读控件" : `正在找「${args.name || ""}」`)
          let hwnd = Number(args.hwnd) || 0
          if (!hwnd) hwnd = w32.foregroundWindow()
          const list = await uiaFind({
            hwnd,
            name: String(args.name || ""),
            type: String(args.type || ""),
            max: Number(args.max) || (action === "read" ? 40 : 20),
            substring: args.substring === true,
            deep: args.deep === true,
            desktop: args.desktop === true,
          })
          if (!list.length) return "没读到可交互控件（可能是自绘界面/游戏/浏览器画布），改用 screenshot 看画面"
          return list
            .map((e) => `${e.type} | ${e.name || "(无名)"} | ${e.w}×${e.h}@(${e.x},${e.y})${e.enabled ? "" : " [禁用]"}`)
            .join("\n")
        }

        if (action === "click_element") {
          guard(); guardWrite()
          const name = String(args.name || "")
          if (!name) throw new Error("click_element 需要 name（控件名）")
          let hwnd = Number(args.hwnd) || 0
          if (!hwnd) hwnd = w32.foregroundWindow()
          // 用户要求每一步都用鼠标：先拿到控件矩形，再用鼠标点中心
          let found = await uiaFind({ hwnd, name, max: 1 }).catch(() => [])
          let el = found[0]
          if (!el) {
            // 菜单/对话框是独立弹窗，不属于主窗口子树 → 退到桌面级搜索
            found = await uiaFind({ hwnd, name, max: 1, desktop: true }).catch(() => [])
            el = found[0]
          }
          if (!el) {
            // 还是没有 → 查上次学习记下来的相对位置（自绘界面靠这个）
            const win = (await listWindows().catch(() => [])).find((w) => w.hwnd === hwnd)
            const prof = loadAppProfile(win?.exe || "", win?.cls || "")
            const rec = prof
              ? Object.values(prof.controls || {}).find((c: any) => c && (c.name === name || String(c.name || "").includes(name)))
              : null
            if (win && rec) {
              const rx = Number((rec as any).rel?.[0]) || 0
              const ry = Number((rec as any).rel?.[1]) || 0
              const rw = Number((rec as any).relW) || 0
              const rh = Number((rec as any).relH) || 0
              const cx = win.rect.x + Math.round(rx * win.rect.width + (rw * win.rect.width) / 2)
              const cy = win.rect.y + Math.round(ry * win.rect.height + (rh * win.rect.height) / 2)
              emit(`正在点「${name}」`)
              await w32.click(cx, cy)
              return `已点击「${name}」（来自学习记录，相对位置 ${rx}, ${ry}）`
            }
          }
          if (el && el.w > 4 && el.h > 4) {
            const cx = el.x + Math.round(el.w / 2)
            const cy = el.y + Math.round(el.h / 2)
            emit(`正在点「${name}」`)
            await w32.click(cx, cy)
            // 顺手记进学习档案：名字 + 相对位置（下次连 UIA 扫描都省了）
            try {
              const win = (await listWindows().catch(() => [])).find((w) => w.hwnd === hwnd)
              if (win) {
                const db = loadAppProfile(win.exe || "", win.cls || "") || { exe: win.exe, cls: win.cls, controls: {} }
                db.controls = db.controls || {}
                db.controls[`${el.type}:${el.name}`] = {
                  type: el.type,
                  name: el.name,
                  rel: [Number(((el.x - win.rect.x) / Math.max(1, win.rect.width)).toFixed(4)), Number(((el.y - win.rect.y) / Math.max(1, win.rect.height)).toFixed(4))],
                  relW: Number((el.w / Math.max(1, win.rect.width)).toFixed(4)),
                  relH: Number((el.h / Math.max(1, win.rect.height)).toFixed(4)),
                }
                db.controlCount = Object.keys(db.controls).length
                db.learnedAt = Date.now()
                saveAppProfile(win.exe || "", win.cls || "", db)
              }
            } catch {}
            return `已用鼠标点击「${name}」(${cx}, ${cy})`
          }
          emit(`正在点「${name}」`)
          const r = await uiaInvoke(hwnd, name)
          if (r.via === "rect" && r.x != null && r.y != null) {
            await w32.click(r.x, r.y, String(args.button || "left"), 1)
            return `已点击控件「${name}」（按坐标 ${r.x},${r.y}）`
          }
          return `已点击控件「${name}」（InvokePattern，窗口被遮住也能点）`
        }

        if (action === "wait") {
          const sec = Number(args.seconds)
          const ms = Math.min(30000, Math.max(50, sec > 0 ? sec * 1000 : Number(args.ms) || 500))
          await sleep(ms)
          return `已等待 ${ms}ms`
        }

        if (action === "windows") {
          const list = await listWindows()
          if (!list.length) return "没有可见的主窗口"
          return list
            .map((w) => `${w.title} | hwnd=${w.hwnd} | pid=${w.pid} | ${w.rect.width}×${w.rect.height}@(${w.rect.x},${w.rect.y})`)
            .join("\n")
        }

        if (action === "focus") {
          guard(); guardWrite()
          emit(args.title ? `正在切窗口 ${args.title}` : "正在切窗口")
          let hwnd = Number(args.hwnd) || 0
          if (!hwnd) {
            const hit = await findWindow(String(args.title || ""))
            if (!hit) throw new Error(`没找到标题包含「${args.title || ""}」的窗口`)
            hwnd = hit.hwnd
          }
          await focusWindow(hwnd)
          // 全屏的先还原成 2/3 屏，别把整个桌面盖住
          await w32.fitWindow(hwnd)
          const prof = await appNow(true)
          // 第一次用这个应用：先学一遍控件位置，之后直接复用
          let learned = ""
          if (!loadAppProfile(appExe, appCls)) {
            const w = (await listWindows().catch(() => [])).find((x) => x.hwnd === hwnd)
            if (w) {
              const lp = await learnApp(hwnd, w, emit).catch(() => null)
              if (lp) learned = ` 首次使用，已学习 ${lp.controlCount} 个控件位置。`
            }
          }
          return `已切到窗口 hwnd=${hwnd} 并确认在前台（${prof.label} · UIA ${prof.uia}）。${prof.advice}${learned}`
        }

        if (action === "launch") {
          guardWrite()
          const tgt = String(args.target || "")
          emit(`正在启动 ${tgt}`)
          // 已经有同类窗口就直接复用，不再新开（多窗口会让定位产生歧义）
          const matcher = targetMatcher(tgt)
          if (matcher) {
            const exist = (await listWindows().catch(() => [])).find((w) => matcher(w) && w.rect.width > 300)
            if (exist) {
              try {
                await focusWindow(exist.hwnd)
                await w32.fitWindow(exist.hwnd)
                const p0 = await appNow(true)
                return `已复用已打开的「${exist.title}」（不再新开）。${p0.advice}`
              } catch {}
            }
          }
          const before = new Set((await listWindows().catch(() => [])).map((w) => w.hwnd))
          const target = await launch(String(args.target || ""))
          await pause(500, 1000)
          const after = await listWindows().catch(() => [])
          for (const w of after) if (!before.has(w.hwnd)) launched.push(w.hwnd)
          // 新开的程序拉到前台、缩成 2/3 屏，让你看得到它在动
          const fresh = after.find((w) => !before.has(w.hwnd))
          if (fresh) {
            try {
              await focusWindow(fresh.hwnd)
              await w32.fitWindow(fresh.hwnd)
            } catch {}
          }
          const prof = await appNow(true)
          return `已启动：${target}（当前前台：${prof.label}）。${prof.advice}`
        }

        // 关窗口 / 清理误开的程序
        if (action === "close") {
          guard(); guardWrite()
          let hwnd = Number(args.hwnd) || 0
          let name = String(args.title || "")
          if (!hwnd) {
            const hit = await findWindow(name)
            if (!hit) throw new Error(`没找到标题包含「${name}」的窗口`)
            hwnd = hit.hwnd
            name = hit.title
          }
          emit(`正在关闭 ${name || "hwnd=" + hwnd}`)
          const ok = await w32.closeWindow(hwnd)
          launched = launched.filter((h) => h !== hwnd)
          if (ok) return `已关闭：${name || "hwnd=" + hwnd}`

          // 窗口还在：多半弹了「是否保存」。默认选「不保存」（绝不点保存）
          await pause(200, 400)
          const labels = args.discard === false ? ["取消"] : ["不保存", "否", "No", "Don't Save", "放弃"]
          // 先试主窗口内的应用内对话框（WPS 的保存框就挂在主窗口树上）
          for (const lb of labels) {
            try {
              const r = await uiaInvoke(hwnd, lb)
              if (r.via === "invoke") {
                await pause(300, 500)
                return `已关闭：${name || "hwnd=" + hwnd}（弹了保存框，已选「${lb}」）`
              }
            } catch {}
          }
          // 再试独立弹窗
          const pop = await foregroundPopup().catch(() => null)
          if (pop) {
            for (const lb of labels) {
              try {
                const r = await uiaInvoke(pop.hwnd, lb)
                if (r.via === "invoke") {
                  await pause(300, 500)
                  return `已关闭：${name || "hwnd=" + hwnd}（弹了保存框，已选「${lb}」）`
                }
              } catch {}
            }
          }
          // 再试快捷键：WPS 保存框按钮带加速键（保存(S) / 不保存(N) / 取消）
          try {
            await focusWindow(hwnd)
            await w32.hotkey("alt+n")
            await pause(400, 700)
            const gone = !(await listWindows().catch(() => [])).some((w) => w.hwnd === hwnd)
            if (gone) return `已关闭：${name || "hwnd=" + hwnd}（保存框选「不保存」）`
          } catch {}
          return `已发送关闭，但窗口还在（可能弹了保存/确认框）。截图看看，需要就处理确认框。`
        }

        if (action === "cleanup") {
          guard(); guardWrite()
          const targets = [...launched]
          if (!targets.length) return "本任务没有打开过新窗口"
          const done: string[] = []
          for (const h of targets) {
            try {
              const ok = await w32.closeWindow(h)
              done.push(ok ? `已关 hwnd=${h}` : `没关掉 hwnd=${h}（可能有确认框）`)
            } catch (e: any) {
              done.push(`失败 hwnd=${h}: ${e.message}`)
            }
          }
          launched = []
          return done.join("\n")
        }

        // 点错了就退回去
        if (action === "undo") {
          guard(); guardWrite()
          await w32.ensureFocus()
          emit("正在撤销")
          await w32.hotkey("ctrl+z")
          return "已按 Ctrl+Z"
        }

        if (action === "back") {
          guard(); guardWrite()
          await w32.ensureFocus()
          emit("正在返回")
          await w32.hotkey("esc")
          return "已按 Esc 返回"
        }

        // 我在哪：前台窗口 + 焦点控件 + 光标，纯文字，不耗图片 token
        if (action === "state" || action === "verify") {
          guard()
          const profile = await appNow(true)
          const focus = await uiaFocused().catch(() => null)
          const c = w32.cursor()
          return [
            `前台：${appTitle || "(无)"}  [${appExe || "?"}]`,
            `应用类型：${profile.label}（UIA ${profile.uia}）`,
            focus
              ? `焦点控件：${focus.type}「${focus.name}」${focus.enabled ? "" : " [禁用]"}`
              : "焦点控件：读不到（自绘界面，或焦点不在窗口里）",
            `光标：(${c.x}, ${c.y})`,
          ].join("\n")
        }

        // 关弹窗：错误框/警告框/保存框都能处理，关掉之后回到原来的窗口
        if (action === "dismiss") {
          guard(); guardWrite()
          const fg = w32.foregroundWindow()
          const back = w32.getLastFocus() || fg
          const sc = w32.screen()
          const wins = await listWindows().catch(() => [])
          const fgw = wins.find((x) => x.hwnd === fg)

          const targets: DialogInfo[] = (await listDialogs()).slice()
          const smallFg = !!(fgw && fgw.rect.width < sc.width * 0.72 && fgw.rect.height < sc.height * 0.72)
          if (smallFg && !targets.some((d) => d.hwnd === fg)) {
            targets.push({ hwnd: fg, title: fgw!.title, pid: fgw!.pid, exe: fgw!.exe || "" })
          }

          if (!targets.length) {
            // WinUI 这种应用内对话框不是独立窗口：直接在前台窗口里找按钮
            for (const label of ["取消", "不保存", "关闭", "退出", "No", "Cancel"]) {
              try {
                const r = await uiaInvoke(fg, label)
                if (r.via === "invoke") return `已点「${label}」关闭对话框`
              } catch {}
            }
            // 读不到按钮：把画面交给模型，让它自己点
            return await blockedReply({ hwnd: fg, title: "对话框" })
          }

          const done: string[] = []
          for (const d of targets) {
            emit(`正在关弹窗「${d.title || "对话框"}」`)
            try { await focusWindow(d.hwnd) } catch {}
            await pause(80, 160)
            const ok = await clickDialogButton(d)
            done.push(`${d.title || "弹窗"}：${ok ? "已关闭" : "没关掉"}`)
            await pause(20, 60)
          }
          if (back && w32.foregroundWindow() !== back) {
            try { await w32.focus(back) } catch {}
          }
          return done.join("\n")
        }

        // 整张表一次填完：点起始格 → 逐格输入 → Tab 换列 → Enter 换行。
        if (action === "fill") {
          guard(); guardWrite()
          const blockF = await blockedBy()
          if (blockF) return await blockedReply(blockF)
          await autoDismissError()
          await w32.ensureFocus()
          const { grid: rows, order } = normalizeGrid(args)
          if (!rows.length) throw new Error("fill 需要 rows 或 columns，例如 [[\"物品\",\"数量\"],[\"牙刷\",\"2\"]]")
          if (rows.length > 200) throw new Error("fill 一次最多 200 行")
          const x = Number(args.x) || 0
          const y = Number(args.y) || 0
          // 默认走键盘连续填：只定位一次起点，然后 type → Tab → Enter。
          // 比每格跳名称框快 3~4 倍，鼠标也不会一直停在名称框上。
          if (args.via !== "namebox") {
            const startAddr = String(args.start || "A1")
            const tFill = Date.now()
            let c2 = 0
            await goStart(startAddr)
            if (args.mouse !== false) await clickCellReal(startAddr, emit)
            if (args.cells === true) {
              // 逐格敲（看得清但慢）：只在明确要求时用
              for (let r = 0; r < rows.length; r++) {
                const row = Array.isArray(rows[r]) ? rows[r] : [rows[r]]
                for (let c = 0; c < row.length; c++) {
                  w32.checkTakeover()
                  const text = String(row[c] ?? "")
                  if (text) {
                    await typeSmart(text)
                    c2++
                  }
                  if (c < row.length - 1) await w32.hotkey("tab")
                }
                if (r < rows.length - 1) await w32.hotkey("enter")
              }
            } else {
              // 默认：整块一次粘贴，瞬间填满
              c2 = await pasteGrid(rows, emit)
            }
            if (args.verify === true) {
              // 把粘贴后的区域复制回来，和预期逐行比（不读 UIA）
              const got = await readSelection()
              const want = rows
                .map((r) => (Array.isArray(r) ? r : [r]).map((v) => String(v ?? "")).join("\t"))
                .join("\n")
              const cost = ((Date.now() - tFill) / 1000).toFixed(1)
              if (!got) return `已填 ${c2} 格，用时 ${cost}s（读回为空：选区可能不在表内，粘贴本身已完成）`
              if (got === want.trim()) return `已填 ${c2} 格，读回一致，用时 ${cost}s`
              const bad = []
              const gl = got.split("\n")
              const wl = want.split("\n")
              for (let i = 0; i < wl.length; i++) if ((gl[i] ?? "") !== wl[i]) bad.push(`第 ${i + 1} 行 期望「${wl[i]}」实际「${gl[i] ?? ""}」`)
              return `已填 ${c2} 格，用时 ${cost}s，但读回不符：\n${bad.slice(0, 6).join("\n")}`
            }
            return `已填 ${c2} 格，用时 ${((Date.now() - tFill) / 1000).toFixed(1)}s`
          }

          // 表格优先：名称框逐格定位 + 逐格核对（不依赖坐标）
          if (args.via !== "click" && args.mouse !== true) {
            const fg = w32.foregroundWindow()
            const pid = (await listWindows().catch(() => [])).find((w) => w.hwnd === fg)?.pid || 0
            const cr = await cellFill(fg, pid, String(args.start || "A1"), rows, order, emit, args.verify === true ? "all" : args.verify === false ? "none" : "last").catch(() => null)
            if (cr && cr.ok) {
              return `已填 ${cr.cells} 格${cr.mismatches.length ? `\n核对不符（${cr.mismatches.length} 处）：\n${cr.mismatches.join("\n")}` : "，逐格核对通过"}`
            }
          }
          if (x > 0 && y > 0 && args.mouse !== false) {
            const fg = w32.foregroundWindow()
            const pid = (await listWindows().catch(() => [])).find((w) => w.hwnd === fg)?.pid || 0
            const mr = await mouseFill(fg, pid, x, y, rows, emit, Number(args.cellW) || 0, Number(args.cellH) || 0, order)
            if (mr.ok) return `已用鼠标逐格点选并填入 ${rows.length} 行 / ${mr.cells} 个格子`
          }
          emit(`正在填表（${rows.length} 行）`)
          await w32.click(x, y)
          await pause(20, 60)
          let cells = 0
          for (let r = 0; r < rows.length; r++) {
            const row = Array.isArray(rows[r]) ? rows[r] : [rows[r]]
            for (let c = 0; c < row.length; c++) {
              // 先换格、把指针带过去，再输入——保证"鼠标先到，字后到"
              if (!(r === 0 && c === 0)) {
                if (c === 0) await w32.hotkey("enter")
                else await w32.hotkey("tab")
                await followFocus()
                await pause(40, 110)
              }
              if (r > 0 && c === 0) await moveToSelection()
                const text = String(row[c] ?? "")
              if (text) {
                await typeSmart(text)
                cells++
              }
              if (args.emitCells) emit(`正在填 ${r + 1}/${rows.length} 行 · ${c + 1}/${row.length} 列`)
            }
            await pause(20, 70)
          }
          return `已填 ${rows.length} 行 / ${cells} 个格子（从 (${x},${y}) 开始，Tab 换列、Enter 换行）`
        }

        // 八方向移动：左/右/上/下/行首/行尾/翻页
        if (action === "nav") {
          guard(); guardWrite()
          await w32.ensureFocus()
          const map: Record<string, string> = {
            left: "left", right: "right", up: "up", down: "down",
            home: "home", end: "end", pgup: "pageup", pgdown: "pagedown",
            "行首": "home", "行尾": "end",
          }
          const key = map[String(args.dir || "down").toLowerCase()] || "down"
          const times = Math.max(1, Math.min(60, Number(args.times) || 1))
          emit(`正在${key} ×${times}`)
          for (let i = 0; i < times; i++) {
            w32.checkTakeover()
            await w32.hotkey(key)
          }
          await followFocus()
          return `已${key} ×${times}`
        }

        // 学习当前应用：扫控件并记下相对位置，之后直接复用
        if (action === "learn") {
          guard(); guardWrite()
          const fg = w32.foregroundWindow()
          const win = (await listWindows().catch(() => [])).find((w) => w.hwnd === fg)
          if (!win) throw new Error("拿不到当前窗口（先 focus 目标窗口）")
          const p = await learnApp(fg, win, emit)
          return `已学习「${win.title}」：记录 ${p.controlCount} 个控件（${win.exe}|${win.cls}），下次直接用`
        }

        if (action === "known") {
          const fg = w32.foregroundWindow()
          const win = (await listWindows().catch(() => [])).find((w) => w.hwnd === fg)
          if (!win) return "拿不到当前窗口"
          const p = loadAppProfile(win.exe || "", win.cls || "")
          if (!p) return `还没学习过「${win.title}」`
          const names = Object.values(p.controls || {})
            .map((c: any) => String(c.name || ""))
            .filter(Boolean)
            .slice(0, 8)
          return `已学习过「${win.title}」：${p.controlCount} 个控件${names.length ? `（如：${names.join("、")}）` : ""}`
        }

        // 加框线（画表格线）
        if (action === "border") {
          guard(); guardWrite()
          const range = String(args.range || "A1:C3").trim()
          const fg = w32.foregroundWindow()
          const pid = (await listWindows().catch(() => [])).find((w) => w.hwnd === fg)?.pid || 0
          const okB = await addBorders(fg, pid, range, emit)
          return okB ? `已给 ${range} 加框线` : "读不到名称框，加不了框线"
        }

        // 自动调整列宽
        if (action === "autofit") {
          guard(); guardWrite()
          const cols = String(args.cols || "A:Z").trim()
          const fg = w32.foregroundWindow()
          const pid = (await listWindows().catch(() => [])).find((w) => w.hwnd === fg)?.pid || 0
          const okA = await autoFitColumns(fg, pid, cols, emit)
          return okA ? `已自动调整列宽（${cols}）` : "读不到名称框，调不了列宽"
        }

        // 看屏幕网格：返回当前能看到多少列/行、每列每行的真实边界
        if (action === "grid") {
          guard()
          const g = await readGrid(w32.foregroundWindow()).catch(() => null)
          if (!g) throw new Error("没认出网格（先 focus 表格窗口，并确保它没被遮住）")
          return gridText(g)
        }

        // 用屏幕网格直接点某一格（真鼠标点击，不是名称框）
        if (action === "click_cell") {
          guard(); guardWrite()
          const addr = String(args.addr || "").trim()
          if (!splitAddr(addr)) throw new Error("click_cell 需要 addr，例如 B2")
          await w32.ensureFocus()
          const ok = await clickCellReal(addr, emit)
          if (!ok) throw new Error("网格里没有这一格（可能不在可见范围）")
          return `已用鼠标点中 ${addr}`
        }

        // 定位到单元格：名称框输入地址，鼠标点名称框 + 键盘输入
        if (action === "goto_cell") {
          guard(); guardWrite()
          const addr = String(args.addr || "").trim()
          if (!splitAddr(addr)) throw new Error("goto_cell 需要 addr，例如 B2")
          const fg = w32.foregroundWindow()
          const pid = (await listWindows().catch(() => [])).find((w) => w.hwnd === fg)?.pid || 0
          const ok = await gotoCell(fg, pid, addr, emit)
          if (!ok) throw new Error("读不到名称框（这个应用可能不是表格）")
          const info = await getCellInfo(fg, pid).catch(() => null)
          return `已定位 ${addr}（名称框显示 ${info?.addr || "?"}）`
        }

        // 读当前单元格：名称框地址 + 编辑栏内容
        if (action === "read_cell") {
          guard()
          const fg = w32.foregroundWindow()
          const pid = (await listWindows().catch(() => [])).find((w) => w.hwnd === fg)?.pid || 0
          const info = await getCellInfo(fg, pid).catch(() => null)
          if (!info) throw new Error("读不到表格信息（不是表格，或名称框不可见）")
          return `${info.addr || "?"} = ${info.value ? info.value : "(空)"}`
        }

        // 一把梭：打开表格程序 → 新建 → 回到 A1 → 整表填完。
        // 全程键盘定位（Ctrl+Home），不需要截图、不需要算坐标，一次调用搞定。
        if (action === "table") {
          guard(); guardWrite()
          const blockT = await blockedBy()
          if (blockT) return await blockedReply(blockT)
          await autoDismissError()
          const { grid: rows, order } = normalizeGrid(args)
          if (!rows.length) throw new Error("table 需要 rows 或 columns，例如 [[\"物品\",\"数量\"],[\"牙刷\",\"2\"]]")
          if (rows.length > 200) throw new Error("table 一次最多 200 行")
          const appTarget = String(args.app || "").trim()

          // 表格应用走 COM 准备文档：保证「我们在界面上打的字」和「我们读回的结构」
          // 是同一个文档，否则多开一个 WPS 进程就会读错对象。
          let sheetPrepared = false
          if (appTarget) {
            const isSheet = /excel|^et$|wps|表格|电子表格|spreadsheet/i.test(appTarget)
            if (isSheet) {
              emit("正在准备表格文档")
              // 先关上一轮自己建的文档，再建新的：WPS 的工作簿名会复用（关掉"工作簿3"后
              // 新开的还可能叫"工作簿3"），先关后建才不会误关正在用的那个。
              if (args.closeBook) {
                await applySheetFormat([{ op: "closeBook", name: String(args.closeBook) }]).catch(() => {})
              }
              const doc = await ensureSheetDoc(args.new !== false)
              sheetPrepared = true
              sheetBook = doc.book || ""
              if (doc.hwnd) {
                launched.push(doc.hwnd)
                await focusWindow(doc.hwnd)
                await w32.fitWindow(doc.hwnd)
                await sleep(pause(400, 700))
              }
            } else {
              emit(`正在打开 ${appTarget}`)
              const before = new Set((await listWindows().catch(() => [])).map((w) => w.hwnd))
              await launch(appTarget)
              let win: any = null
              for (let i = 0; i < 24; i++) {
                await sleep(500)
                const after = await listWindows().catch(() => [])
                win = after.find((w) => !before.has(w.hwnd)) || null
                if (win) break
              }
              if (win) {
                launched.push(win.hwnd)
                emit(`正在切到 ${win.title}`)
                await focusWindow(win.hwnd)
                await w32.fitWindow(win.hwnd)
              } else {
                // 没识别到新窗口：至少把当前前台缩一下，别占满屏
                try { await w32.fitWindow(w32.foregroundWindow()) } catch {}
              }
              await sleep(pause(600, 900))
            }
          }

          const prof = await appNow(true)
          if (!sheetPrepared) {
            emit(`正在新建表格（${prof.label}）`)
            if (args.new !== false) {
              await w32.hotkey("ctrl+n")
              await sleep(pause(600, 900))
            }
          }

          // 先算好列数，填完用来选表头
          let cols = 1
          for (const r of rows) cols = Math.max(cols, Array.isArray(r) ? r.length : 1)

          const startAddr = String(args.start || "A1")
          if (args.via === "namebox") {
            const fg = w32.foregroundWindow()
            const pid = (await listWindows().catch(() => [])).find((w) => w.hwnd === fg)?.pid || 0
            const cr = await cellFill(fg, pid, startAddr, rows, order, emit, args.verify === true ? "all" : args.verify === false ? "none" : "last")
            if (cr.ok) {
              return `已建表：${cr.cells} 格${cr.mismatches.length ? `\n核对不符（${cr.mismatches.length} 处）：\n${cr.mismatches.join("\n")}` : "，逐格核对通过"}`
            }
          }

          const tFill = Date.now()
          emit(`正在填表（${rows.length} 行）`)
          let cells = 0
          let mx = Number(args.x) || 0
          let my = Number(args.y) || 0
          if (!mx || !my) {
            const fgw = (await listWindows().catch(() => [])).find((w) => w.hwnd === w32.foregroundWindow())
            if (fgw) {
              mx = fgw.rect.x + 106
              my = fgw.rect.y + 378
            }
          }
          let usedMouse = false
          if (mx > 0 && my > 0 && args.mouse === true) {
            const fg = w32.foregroundWindow()
            const pid = (await listWindows().catch(() => [])).find((w) => w.hwnd === fg)?.pid || 0
            const mr = await mouseFill(fg, pid, mx, my, rows, emit, Number(args.cellW) || 0, Number(args.cellH) || 0, order)
            usedMouse = mr.ok
            cells = mr.cells
          }
          if (!usedMouse) {
            await goStart(startAddr)
            if (args.mouse !== false) await clickCellReal(startAddr, emit)
            if (args.cells === true) {
              // 逐格敲（看得清但慢）：只有明确要求才走
              for (let r = 0; r < rows.length; r++) {
                const row = Array.isArray(rows[r]) ? rows[r] : [rows[r]]
                for (let c = 0; c < row.length; c++) {
                  const text = String(row[c] ?? "")
                  if (text) {
                    await typeSmart(text)
                    cells++
                  }
                  if (c < row.length - 1) await w32.hotkey("tab")
                }
                if (r < rows.length - 1) await w32.hotkey("enter")
              }
            } else {
              // 默认：整块一次粘贴，瞬间填满
              cells = await pasteGrid(rows, emit)
            }
          }

          // 格式化：优先 COM（确定、可验证），COM 不可用再退回功能区快捷键。
          // 功能区序列在 WPS 上会静默丢键 —— 返回"我按了"，屏幕上什么都没变。
          let bolded = false
          let fitted = ""
          let bordered = ""
          let fmtMode = "ui"
          let activeSpec: any = null
          try {
            const given = args.spec && typeof args.spec === "object" ? args.spec : {}
            const spec = normalizeSpec({
              preset: (args.preset as any) || "grid",
              columns: columnsFromRows(rows),
              ...given,
            })
            activeSpec = spec
            if (args.boldHeader === false) spec.header.bold = false
            if (args.border === false) {
              spec.borders.outer = "none"
              spec.borders.headerBottom = "none"
              spec.borders.insideH = "none"
              spec.borders.insideV = "none"
            }
            emit(`正在套用格式（${spec.name}）`)
            const fr = await applySheetFormat(planFormat(spec, rows.length, cols), sheetBook)
            if (fr.errors.length) throw new Error(fr.errors[0])
            bolded = spec.header.bold
            fitted = "，列宽已按规范设置"
            bordered = `，已套用${spec.name}`
            fmtMode = "com"
          } catch (e: any) {
            if (args.boldHeader !== false && cols > 1) {
              emit("正在给表头加粗")
              await w32.hotkey("esc").catch(() => {})
              await w32.hotkey("ctrl+home")
              for (let i = 1; i < cols; i++) await w32.hotkey("shift+right")
              await w32.hotkey("ctrl+b")
              bolded = true
            }
            if (args.autofit !== false) {
              emit("正在自动调整列宽")
              await w32.hotkey("esc").catch(() => {})
              await w32.hotkey("ctrl+home")
              await pause(60, 120)
              await w32.hotkey("ctrl+shift+end")
              await pause(90, 160)
              for (const k of ["alt+h", "o", "i"]) {
                await w32.hotkey(k)
                await pause(140, 240)
              }
              fitted = "，列宽已尝试自适应"
            }
            if (args.border !== false) {
              emit("正在加框线")
              await w32.hotkey("esc").catch(() => {})
              await w32.hotkey("ctrl+home")
              await pause(60, 120)
              await w32.hotkey("ctrl+shift+end")
              await pause(90, 160)
              for (const k of ["alt+h", "b", "a"]) {
                await w32.hotkey(k)
                await pause(140, 240)
              }
              bordered = "，已尝试加框线（COM 不可用）"
            }
          }
          void fmtMode

          // 收尾回到 A1，并把选区取消（避免留下"虚线框"）
          await w32.hotkey("esc").catch(() => {})
          await w32.hotkey("ctrl+home")

          // 自检 + 自修：读回真实状态 → 审计 → 只修失败项 → 再读再审计（最多 2 轮）。
          // 绝不凭"我按了键"就报成功。
          let truth = ""
          let before = -1
          let lastRep: any = null
          try {
            const end = `A1:${colName(cols)}${rows.length}`
            const spec = activeSpec || normalizeSpec({ preset: (args.preset as any) || "grid", columns: columnsFromRows(rows) })
            let st = await readSheetState(end, sheetBook)
            let rep = auditTable(spec, st)
            before = rep.score
            lastRep = rep
            let rounds = 0
            while (rep.score < 90 && rounds < 2) {
              rounds++
              const ops = planRepair(spec, rows.length, cols, rep, st)
              if (!ops.length) break
              emit(`正在修复 ${rep.fail} 项（第 ${rounds} 轮）`)
              await applySheetFormat(ops, sheetBook).catch(() => ({ done: 0, errors: [] }))
              st = await readSheetState(end, sheetBook)
              rep = auditTable(spec, st)
              lastRep = rep
            }
            const headBold = st.cells["A1"]?.bold === true
            let edges = 0
            for (const c of Object.values(st.cells)) {
              edges += ([c.edges.top, c.edges.right, c.edges.bottom, c.edges.left] as string[]).filter((e) => e !== "none").length
            }
            const fixed = before !== rep.score ? `（自修 ${before}→${rep.score}）` : ""
            truth = `｜自检：表头${headBold ? "已加粗" : "未加粗"}，边框 ${edges} 条，体检 ${rep.score} 分${fixed}（${rep.verdict}，${rep.fail} 项待修）`
          } catch {
            truth = "｜自检跳过（COM 读不到，WPS/Excel 未运行？）"
          }

          const cost = ((Date.now() - tFill) / 1000).toFixed(1)
          const left = lastRep && lastRep.fail ? "｜未修好：" + lastRep.items.filter((i: any) => !i.pass).slice(0, 3).map((i: any) => i.area).join("、") : ""
          return `已建表${usedMouse ? "（鼠标逐格）" : ""}：${rows.length} 行 / ${cells} 个格子${bolded ? "，表头已加粗" : ""}${fitted}${bordered}${truth}${left}，用时 ${cost}s${sheetBook ? `｜book=${sheetBook}` : ""}`
        }

        // ===== 表格体检（只读，不改任何东西）=====
        // 用 COM 把界面上的样式读回来，和版式规范逐项比对，指到「哪条边、哪一列」。
        if (action === "table_audit") {
          guard()
          emit("正在体检表格")
          const book = String(args.book || "") || sheetBook
          const range = String(args.range || "").trim()
          const st = await readSheetState(range || undefined, book)
          const preset = String(args.preset || "threeLine") as any
          const given = args.spec && typeof args.spec === "object" ? args.spec : {}
          const spec = normalizeSpec({ preset, ...given })
          if (!spec.columns.length) spec.columns = inferSpec(st).columns
          const rep = auditTable(spec, st)
          const bad = rep.items.filter((i) => !i.pass)
          const head = `表格体检 ${st.range || `${st.rows}×${st.cols}`}（${spec.name}）`
          const line1 = `分数 ${rep.score} / 100 · ${rep.verdict}${rep.hardPass ? "" : " · 有硬伤"} · ${rep.fail} 项待修`
          const body = bad.map((i) => `${i.level === "gate" ? "✗" : "△"} ${i.area}：期望 ${i.expect}，实际 ${i.actual}`)
          const tail = bad.length ? `（${rep.items.length - bad.length}/${rep.items.length} 项通过）` : "全部通过"
          return [head, line1, "", ...body, "", tail].join("\n").replace(/\n\n\n/g, "\n\n")
        }

        // ===== 表格修复（只改报告列出的失败项）=====
        if (action === "table_fix") {
          guard(); guardWrite()
          emit("正在修复表格")
          const book = String(args.book || "") || sheetBook
          const range = String(args.range || "").trim()
          let st = await readSheetState(range || undefined, book)
          const preset = String(args.preset || "threeLine") as any
          const given = args.spec && typeof args.spec === "object" ? args.spec : {}
          const spec = normalizeSpec({ preset, ...given })
          if (!spec.columns.length) spec.columns = inferSpec(st).columns
          const before = auditTable(spec, st)
          if (!before.fail) return `表格体检 ${before.score} 分，无需修复`

          const log: string[] = [`修复前 ${before.score} 分（${before.fail} 项）`]
          let rep = before
          let rounds = 0
          while (rep.score < 90 && rounds < 3) {
            rounds++
            const ops = planRepair(spec, st.rows, st.cols, rep, st)
            if (!ops.length) break
            const fr = await applySheetFormat(ops, book)
            st = await readSheetState(range || undefined, book)
            rep = auditTable(spec, st)
            log.push(`第 ${rounds} 轮：执行 ${fr.done} 条${fr.errors.length ? `（失败 ${fr.errors.length}）` : ""} → ${rep.score} 分（${rep.fail} 项）`)
          }
          const left = rep.items.filter((i) => !i.pass)
          const tail = left.length
            ? ["", "仍未修好：", ...left.map((i) => `✗ ${i.area}：期望 ${i.expect}，实际 ${i.actual}`)]
            : ["", "全部通过"]
          return [...log, ...tail].join("\n")
        }

        // ===== 表格视觉核验（看屏幕，不信属性）=====
        // 结构审计读的是 COM 属性；这里在抓图上找「长黑线」，
        // 只数用户真正看得见的框线，再和规范要求的条数比。
        if (action === "table_look") {
          guard()
          emit("正在看表格实际显示")
          const book = String(args.book || "") || sheetBook
          const doc = await ensureSheetDoc(false)
          let hwnd = Number(args.hwnd) || doc.hwnd
          if (!hwnd) throw new Error("找不到表格窗口（先把 WPS/Excel 打开）")
          await focusWindow(hwnd).catch(() => {})
          await w32.fitWindow(hwnd).catch(() => {})
          await sleep(700)

          const range = String(args.range || "").trim()
          const st = await readSheetState(range || undefined, book)
          const preset = String(args.preset || "threeLine") as any
          const given = args.spec && typeof args.spec === "object" ? args.spec : {}
          const spec = normalizeSpec({ preset, ...given })
          if (!spec.columns.length) spec.columns = inferSpec(st).columns

          // 把选区挪到表外：绿色选框会被当成深色线，干扰"画了哪些框线"的判断
          await applySheetFormat([{ op: "select", range: `A${st.rows + 2}` }], book).catch(() => {})
          await sleep(200)

          let dark = await darkLines(hwnd, 60).catch(() => ({ h: [], v: [] }))
          let rep = lookReport(spec, st, dark)
          // 刚建完表/切完 tab 时 PrintWindow 可能还拿到上一帧，看不到线就再取一次
          if (!rep.ok) {
            await sleep(600)
            dark = await darkLines(hwnd, 60).catch(() => ({ h: [], v: [] }))
            rep = lookReport(spec, st, dark)
          }
          const head = `表格视觉 ${st.range}（${spec.name}）`

          let img = ""
          if (args.image !== false && rep.box) {
            try {
              fs.mkdirSync(SHOT_DIR, { recursive: true })
              const out = path.join(SHOT_DIR, `table-${Date.now()}.png`)
              // 抓图坐标是窗口内的；裁切用的是屏幕坐标，这里按窗口原点换算
              const origin = await windowRect(hwnd)
              const pad = 12
              // 顶部框线有时识别不到（会被 WPS 画在很淡的一行上），把表头那一行补回来
              const rowH = rep.box.h / Math.max(1, st.rows - 1)
              const cropY = rep.box.y - Math.round(rowH) - pad
              const cr = await cropWindow(
                hwnd,
                {
                  x: origin.x + rep.box.x - pad,
                  y: origin.y + cropY,
                  w: rep.box.w + pad * 2,
                  h: rep.box.h + Math.round(rowH) + pad * 2,
                },
                out,
              )
              img = `\n@@IMG@@${JSON.stringify({ images: [{ mime: "image/png", path: cr.path, title: "表格 1:1" }] })}`
            } catch {}
          }
          return [head, rep.text].filter(Boolean).join("\n") + img
        }

        // ===== 手绘：一串归一化路径 → 平滑笔划（PS / 画图 / 白板都能用）=====
        // 一次调用画完整张图：模型只给「点」，执行器负责插值成密集折线再按下-移动-抬起，
        // 所以线条是平滑的，不会像逐点点击那样一顿一顿。
        if (action === "draw") {
          guard(); guardWrite()
          const rect: any = args.rect && typeof args.rect === "object" ? args.rect : null
          // 需要自动找文档页时显式传 canvas:true；默认还是用调用方给的 rect（更可控）
          let autoRect: { x: number; y: number; w: number; h: number } | null = null
          const targetHwnd0 = Number(args.hwnd) || 0
          if (!rect && targetHwnd0 && args.canvas === true) {
            const wr = await windowRect(targetHwnd0).catch(() => null)
            const pr = await whiteRect(targetHwnd0).catch(() => null)
            if (wr && pr && pr.w > 40 && pr.h > 40) {
              const pad = Math.round(Math.min(pr.w, pr.h) * 0.03)
              autoRect = { x: wr.x + pr.x + pad, y: wr.y + pr.y + pad, w: pr.w - pad * 2, h: pr.h - pad * 2 }
            }
          }
          const planName = String(args.plan || "").trim()
          const planPaths = planName ? DRAW_PLANS[planName] : null
          if (planName && !planPaths) throw new Error(`draw 没有这个方案：${planName}（可用：${Object.keys(DRAW_PLANS).join(", ")}）`)
          const paths: any[] = planPaths || (Array.isArray(args.paths) ? args.paths : [])
          const box: any = rect || autoRect
          if (!box) throw new Error("draw 需要 rect:{x,y,w,h}（要自动找文档页就加 canvas:true）")
          if (!paths.length) throw new Error("draw 需要 paths:[{points:[[x,y],...]}]")
          // 指定了窗口就先把焦点要回来：鼠标事件会落到别的窗口上，画了也白画
          const targetHwnd = Number(args.hwnd) || 0
          if (targetHwnd) {
            await focusWindow(targetHwnd).catch(() => {})
            await sleep(350)
            w32.ensureFocus()
          }
          const X = Number(box.x) || 0
          const Y = Number(box.y) || 0
          const W = Number(box.w ?? box.width) || 0
          const H = Number(box.h ?? box.height) || 0
          if (W <= 0 || H <= 0) throw new Error("draw 的 rect 宽高必须大于 0")
          const mirror = args.mirror === true
          const smooth = args.smooth !== false
          const stepMs = Math.max(0, Math.min(20, Number(args.stepMs) || 4))
          const toScreen = (p: [number, number]): [number, number] => [X + p[0] * W, Y + p[1] * H]

          let strokes = 0
          let points = 0
          let i = 0
          for (const raw of paths) {
            i++
            w32.checkTakeover()
            const pts = (Array.isArray(raw?.points) ? raw.points : [])
              .map((q: any) => [Number(q?.[0]) || 0, Number(q?.[1]) || 0] as [number, number])
              .filter((q: [number, number]) => Number.isFinite(q[0]) && Number.isFinite(q[1]))
            if (pts.length < 2) continue
            let line = smooth ? catmullRom(pts) : pts
            if (raw?.close === true) line = [...line, line[0]]
            const screen = line.map(toScreen)
            emit(`正在画第 ${i}/${paths.length} 笔`)
            points += await w32.stroke(screen, { stepMs })
            strokes++
            if (mirror) {
              const m = line.map(([x, y]) => [X + (1 - x) * W, Y + y * H] as [number, number])
              points += await w32.stroke(m, { stepMs })
              strokes++
            }
          }
          return `已画 ${strokes} 笔 / ${points} 个点（画布 ${Math.round(W)}×${Math.round(H)}${mirror ? "，左右对称" : ""}）`
        }

        // ===== 出图：笔触由 Python 算，一次生成整张（毫秒~秒级）=====
        // 逐笔在 PS 里画一笔要 400ms+，整张要几小时；同样的笔触光栅化只要几秒。
        if (action === "render") {
          guard()
          const plan = String(args.plan || "cat").trim() || "cat"
          const size = Math.max(256, Math.min(4096, Number(args.size) || 1024))
          const outPath =
            String(args.out || "").trim() ||
            path.join(DATA_DIR, "computer", "renders", `${plan}-${Date.now()}.png`)
          fs.mkdirSync(path.dirname(outPath), { recursive: true })
          const script = path.join(import.meta.dir, "..", "py", "paint.py")
          if (!fs.existsSync(script)) throw new Error(`找不到渲染脚本：${script}`)
          emit(`正在生成 ${plan}`)
          const t0 = Date.now()
          const proc = Bun.spawn({
            cmd: ["python", script, plan, outPath, String(size)],
            stdout: "pipe",
            stderr: "pipe",
          })
          const [outText, errText] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
          ])
          const code = await proc.exited
          if (code !== 0) throw new Error(`渲染失败：${(errText || outText).trim().slice(0, 300)}`)
          let meta: any = {}
          try {
            meta = JSON.parse(outText.trim().split(/\r?\n/).pop() || "{}")
          } catch {}
          const ms = Number(meta.ms) || Date.now() - t0
          if (args.open) await launch(outPath).catch(() => {})
          return (
            `已生成 ${plan} ${size}×${size}，${ms}ms，${meta.strokes ?? "?"} 笔 → ${outPath}` +
            `\n@@IMG@@${JSON.stringify({ images: [{ mime: "image/png", path: outPath, title: `${plan} ${size}` }] })}`
          )
        }

        // ===== FSD 式闭环 =====
        // 感知：六路传感器合成一个场景（不耗图片 token）
        if (action === "perceive") {
          guard()
          const s = await perceive(Number(args.hwnd) || 0)
          return sceneText(s)
        }

        // Set-of-Mark：把可点的元素编号画在图上，之后按编号点
        if (action === "marks") {
          guard()
          const s = await perceive(Number(args.hwnd) || 0)
          if (!s.win) throw new Error("没有可标记的窗口（先 focus 目标窗口）")
          emit("正在标记屏幕元素")
          const marks = await buildMarks(s, Number(args.max) || 30)
          fs.mkdirSync(SHOT_DIR, { recursive: true })
          const out = path.join(SHOT_DIR, `marks-${Date.now()}.png`)
          const boxes = marks.map((m) => [m.x, m.y, m.w, m.h, m.id] as [number, number, number, number, number])
          await annotateWindow(s.win.hwnd, boxes, out)
          markCache = { at: Date.now(), hwnd: s.win.hwnd, marks }
          return (
            `@@IMG@@${JSON.stringify({ images: [{ mime: "image/png", path: out, title: "已标记屏幕" }] })}\n` +
            `图上红框编号就是可点目标，直接 click_mark {id:N} 点第 N 个。\n${sceneText(s)}\n${marksText(marks)}`
          )
        }

        if (action === "click_mark") {
          guard(); guardWrite()
          const id = Number(args.id ?? args.mark) || 0
          if (!id) throw new Error("click_mark 需要 id（来自 action=marks）")
          const c = markCache
          if (!c || Date.now() - c.at > 60000) throw new Error("编号已过期，先 action=marks 重新标记")
          const m = c.marks.find((x) => x.id === id)
          if (!m) throw new Error(`没有编号 ${id}（当前 ${c.marks.length} 个）`)
          emit(`正在点「${m.label}」`)
          await w32.ensureFocus()
          const cx = m.x + Math.round(m.w / 2)
          const cy = m.y + Math.round(m.h / 2)
          await w32.moveTo(cx, cy)
          await w32.click(cx, cy)
          return `已按编号 ${id}「${m.label}」点击 (${cx},${cy})`
        }

        // 影子数据统计：哪类动作成功率高、平均多久
        if (action === "shadow") {
          guard()
          const st = shadowStats(DATA_DIR, Number(args.days) || 7)
          if (!st.total) return "影子数据为空（还没跑过 drive）"
          const rows = st.byAction.slice(0, 10).map((a) => `${a.action}：${a.n} 次，失败 ${a.fail}，均 ${a.avgMs}ms`)
          return `影子记录 ${st.total} 步（成功 ${st.ok} / 失败 ${st.fail}），平均 ${st.avgMs}ms\n${rows.join("\n")}`
        }

        // 闭环执行：逐宏动作 → 每步前仲裁 → 每步后差异验证 → 失败自愈 → 影子记录
        if (action === "drive") {
          guard(); guardWrite()
          const plan: any[] = Array.isArray(args.plan) ? args.plan : Array.isArray(args.steps) ? args.steps : []
          if (!plan.length) throw new Error("drive 需要 plan，例如 [{action:'table',app:'excel',rows:[[...]]}]")
          const goal = String(args.goal || "").slice(0, 80)
          const hwndHint = Number(args.hwnd) || 0
          const mr = Number(args.repair)
          const maxRepair = Number.isFinite(mr) ? Math.max(0, Math.min(3, mr)) : 2
          const log: string[] = []
          const tAll = Date.now()

          for (let i = 0; i < plan.length; i++) {
            const st = plan[i] || {}
            const name = String(st.action || "?").toLowerCase()
            const tag = `${i + 1}/${plan.length}·${name}`
            let done = false

            for (let attempt = 0; attempt <= maxRepair && !done; attempt++) {
              w32.checkTakeover()
              const scene = await perceive(hwndHint)
              const selfFix = name === "focus" || name === "launch" || name === "dismiss" || name === "cleanup"
              const v = selfFix ? { verdict: "go" as const, reason: "self-fix" } : preflight(scene)
              if (v.verdict === "stop") {
                log.push(`${tag} 停下：${v.reason}`)
                return `未完成（安全仲裁）\n${log.join("\n")}\n${sceneText(scene)}`
              }
              if (v.verdict === "repair") {
                if (v.repair === "dismiss") {
                  emit("正在关掉挡路的弹窗")
                  const first = scene.dialogs[0]
                  let why: string | null = null
                  if (first) {
                    const clicked = await clickDialogButton(first).catch(() => false)
                    if (clicked) why = `关掉了「${first.title || "弹窗"}」`
                  }
                  if (!why) why = await autoDismissError().catch(() => null)
                  await sleep(160)
                  if (!why) {
                    log.push(`${tag} 停下：弹窗关不掉（${first?.title || "未知"}）`)
                    return `未完成：有弹窗关不掉，需要你判断\n${log.join("\n")}\n${sceneText(scene)}`
                  }
                  log.push(`${tag} 自愈：${why}`)
                } else {
                  const hw = scene.win?.hwnd || hwndHint
                  if (!hw && v.repair !== "escape") return `未完成：${v.reason}，且没有可操作窗口`
                  log.push(`${tag} 自愈：${await repairScene(v.repair!, hw)}（${v.reason}）`)
                }
                continue
              }

              const target = scene.win?.hwnd || 0
              if (target) await frameSeed(target)
              const ts = Date.now()
              let ok = true
              let res = ""
              try {
                res = await runOne(st)
              } catch (e: any) {
                ok = false
                res = `失败：${e?.message || e}`
              }
              const dt = Date.now() - ts
              const d = target ? await frameDiff(target).catch(() => null) : null
              const changed = !d || d.seed ? "" : `，画面变化 ${d.pct}%`
              const clean = String(res).replace(/^@@IMG@@[^\n]*\n?/, "").replace(/\s+/g, " ").slice(0, 120)
              log.push(`${tag} ${ok ? "完成" : "出错"} ${dt}ms${changed}｜${clean}`)
              shadowAppend(DATA_DIR, {
                t: Date.now(),
                goal,
                step: tag,
                action: name,
                ok,
                ms: dt,
                pct: d?.pct,
                changed: d?.changed ? `${d.changed.x},${d.changed.y},${d.changed.w}×${d.changed.h}` : undefined,
                risks: scene.risks,
                detail: clean,
              })
              if (ok) { done = true; break }
              if (attempt < maxRepair) log.push(`${tag} 重试 ${attempt + 1}/${maxRepair}`)
            }

            if (!done) {
              const s2 = await perceive(hwndHint)
              return `未完成：第 ${i + 1} 步「${name}」重试 ${maxRepair} 次仍失败\n${log.join("\n")}\n${sceneText(s2)}`
            }
          }

          return `闭环完成 ${plan.length} 步，用时 ${((Date.now() - tAll) / 1000).toFixed(1)}s\n${log.join("\n")}`
        }

        // 菜单点击：先点菜单（UIA），再按「学到的相对坐标」点菜单项。
        // 自绘菜单（WPS 就是）读不到 UIA，第一次给 relX/relY，之后自动记住。
        if (action === "menu_click") {
          guard(); guardWrite()
          const menu = String(args.menu || "").trim()
          const item = String(args.item || "").trim()
          if (!menu || !item) throw new Error("menu_click 需要 menu 和 item，例如 {menu:'文件', item:'另存为'}")

          const fg = w32.foregroundWindow()
          const win = (await listWindows().catch(() => [])).find((w) => w.hwnd === fg)
          if (!win) throw new Error("拿不到当前窗口（先 focus 目标窗口）")

          emit(`正在点「${menu}」菜单`)
          const menuHits = await uiaFind({ hwnd: fg, name: menu, max: 1 }).catch(() => [])
          const mEl = menuHits[0]
          if (!mEl || mEl.w < 4) throw new Error(`找不到菜单「${menu}」`)
          await w32.click(mEl.x + Math.round(mEl.w / 2), mEl.y + Math.round(mEl.h / 2))
          await pause(400, 700)

          // 先试桌面级 UIA（有些应用的菜单能被读到）
          // WPS 这类自绘菜单 UIA 能"找到"但点了没反应，直接走相对坐标
          const selfDrawn = /^(et|wps|wpp)$/i.test(win.exe || "")
          const desktopHits = args.forceRel === true || selfDrawn ? [] : await uiaFind({ name: item, max: 1, desktop: true }).catch(() => [])
          const dEl = desktopHits[0]
          if (dEl && dEl.w > 4) {
            emit(`正在点「${item}」`)
            await w32.click(dEl.x + Math.round(dEl.w / 2), dEl.y + Math.round(dEl.h / 2))
            return `已点击「${menu} → ${item}」（UIA 定位）`
          }

          const key = `${win.exe || ""}|${win.cls || ""}`
          const db = loadMenus()
          const saved = db[key]?.items?.[item]
          let rx = Number(args.relX)
          let ry = Number(args.relY)
          if (!(rx > 0 && ry > 0) && saved) {
            rx = Number(saved.rel?.[0])
            ry = Number(saved.rel?.[1])
          }
          if (!(rx > 0 && ry > 0)) {
            throw new Error(
              `菜单项「${item}」读不到（自绘菜单）。请给我相对坐标 relX/relY（0~1，相对窗口左上），` +
                `例如 relX:0.133, relY:0.042；我会记住，下次直接点。`,
            )
          }
          const x = win.rect.x + Math.round(rx * win.rect.width)
          const y = win.rect.y + Math.round(ry * win.rect.height)
          emit(`正在点「${menu} → ${item}」`)
          await w32.click(x, y)

          if (!db[key]) db[key] = { items: {} }
          db[key].items = db[key].items || {}
          db[key].items[item] = { rel: [rx, ry], windowSize: [win.rect.width, win.rect.height], at: Date.now() }
          saveMenus(db)
          return `已点击「${menu} → ${item}」（相对坐标 ${rx.toFixed(3)}, ${ry.toFixed(3)}，已记住）`
        }

        throw new Error(`未知 action: ${action}`)
      }

      const top = String(baseArgs?.action || "").trim().toLowerCase()

      // 重复动作拦截：同一动作同一参数连着做太多次，多半是卡在循环里
      // （典型：目标页早就切过去了，还在反复 focus / 切页面）
      try {
        const sig = top + ":" + JSON.stringify(baseArgs || {})
        if (sig === lastSig) repeatCount++
        else {
          lastSig = sig
          repeatCount = 1
        }
        // 只读动作反复做不拦：它们本来就是"多看几眼"，不会把界面搞乱
        const readonlyAction =
          top === "screenshot" || top === "state" || top === "verify" || top === "perceive" ||
          top === "marks" || top === "grid" || top === "shadow" || top === "read" || top === "find" || top === "windows"
        if (repeatCount >= 3 && !readonlyAction) {
          return `同样的动作已经连续做了 ${repeatCount} 次（${top}），看起来卡在循环里。已停下：先 action=state 看当前在哪，再换个方式，或直接收尾。`
        }
      } catch {}

      // 连续动作：一次调用里按顺序做多步，省掉每步一次模型往返。
      // 每一步照样走真实输入（滑动、逐字、停顿），用户看得见。
      if (top === "sequence") {
        guard(); guardWrite()
        await autoDismissError()
        const steps: any[] = Array.isArray(baseArgs.steps) ? baseArgs.steps : []
        if (!steps.length) {
          throw new Error("sequence 需要 steps 数组，例如 [{action:'click',x:100,y:200},{action:'type',text:'物品'},{action:'key',key:'tab'}]")
        }
        if (steps.length > 80) throw new Error("sequence 一次最多 80 步")
        const out: string[] = []
        for (let i = 0; i < steps.length; i++) {
          const st = steps[i]
          if (!st || !st.action) continue
          w32.checkPanic()
          w32.checkTakeover()
          emit(`${i + 1}/${steps.length} ${stepLabel(st)}`)
          out.push(`${i + 1}. ${await runOne(st)}`)
        }
        return out.join("\n")
      }

      return runOne(baseArgs || {})
    },
  }
}


