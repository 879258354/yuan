// 电脑控制 · Win32 输入层
//
// 做法照搬 winctl-mcp（MIT）的 src/winctl/winapi.py，要点全保留：
//   1. 进程启动即设 DPI 感知 —— 不设的话 125%/150% 缩放下坐标全错，点偏
//   2. 一律走 SendInput（不用已废弃的 mouse_event）
//   3. 文本按 UTF-16 单元逐个注入，间隔 15ms —— winctl 实测 3ms 会串字（"winctl"→"nnnctl"）
//   4. 拖拽插值移动 —— 瞬移会被应用忽略，拖不起来
//   5. 切换窗口后**校验**，不假设成功（发到错误窗口是最严重的失败）
import { dlopen, ptr, FFIType } from "bun:ffi"

const IS_WIN = process.platform === "win32"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Symbols = Record<string, (...args: any[]) => any>

let u: Symbols = {}
let k32: Symbols = {}
let loaded = false

if (IS_WIN) {
  try {
    const lib = dlopen("user32.dll", {
      SetProcessDpiAwarenessContext: { args: [FFIType.i64], returns: FFIType.i32 },
      GetSystemMetrics: { args: [FFIType.i32], returns: FFIType.i32 },
      GetCursorPos: { args: [FFIType.ptr], returns: FFIType.i32 },
      SetCursorPos: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
      SendInput: { args: [FFIType.u32, FFIType.ptr, FFIType.i32], returns: FFIType.u32 },
      GetForegroundWindow: { args: [], returns: FFIType.u64 },
      SetForegroundWindow: { args: [FFIType.u64], returns: FFIType.i32 },
      GetWindowRect: { args: [FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
      IsWindow: { args: [FFIType.u64], returns: FFIType.i32 },
      GetAsyncKeyState: { args: [FFIType.i32], returns: FFIType.i16 },
      ShowWindow: { args: [FFIType.u64, FFIType.i32], returns: FFIType.i32 },
      PostMessageW: { args: [FFIType.u64, FFIType.u32, FFIType.u64, FFIType.u64], returns: FFIType.i32 },
      SetWindowPos: { args: [FFIType.u64, FFIType.u64, FFIType.i32, FFIType.i32, FFIType.i32, FFIType.i32, FFIType.u32], returns: FFIType.i32 },
      GetCaretPos: { args: [FFIType.ptr], returns: FFIType.i32 },
      ClientToScreen: { args: [FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
      GetLastInputInfo: { args: [FFIType.ptr], returns: FFIType.i32 },
      IsWindowEnabled: { args: [FFIType.u64], returns: FFIType.i32 },
    })
    u = lib.symbols as Symbols
    try {
      k32 = dlopen("kernel32.dll", { GetTickCount: { args: [], returns: FFIType.u32 } }).symbols as Symbols
    } catch {}
    // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
    try { u.SetProcessDpiAwarenessContext(-4) } catch {}
    loaded = true
  } catch (e) {
    console.error("[computer] user32.dll 加载失败:", e)
  }
}

export function available(): boolean {
  return loaded
}

function need() {
  if (!loaded) throw new Error("当前环境无法调用 Win32（仅支持 Windows 桌面会话）")
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

// 操作节奏：fast = 干活优先；demo = 放慢，鼠标滑过去、字一个个打，肉眼能跟上
let PACE: "fast" | "demo" = "fast"
export function setPace(p: string) {
  PACE = p === "demo" ? "demo" : "fast"
}
export function getPace(): "fast" | "demo" {
  return PACE
}
function pace(fastMs: number, demoMs: number): number {
  return PACE === "demo" ? demoMs : fastMs
}

const INPUT_SIZE = 40
const KEYEVENTF_KEYUP = 0x0002
const KEYEVENTF_UNICODE = 0x0004

// 单条 INPUT 的缓冲（鼠标 / 按键）
const one = new Uint8Array(INPUT_SIZE)
const oneView = new DataView(one.buffer)
// 两条 INPUT 的缓冲（Unicode 按下+抬起一次投递）
const pair = new Uint8Array(INPUT_SIZE * 2)
const pairView = new DataView(pair.buffer)

// INPUT.type
const INPUT_MOUSE = 0
const INPUT_KEYBOARD = 1

// MOUSEEVENTF
const MF_LEFTDOWN = 0x0002
const MF_LEFTUP = 0x0004
const MF_RIGHTDOWN = 0x0008
const MF_RIGHTUP = 0x0010
const MF_MIDDLEDOWN = 0x0020
const MF_MIDDLEUP = 0x0040
const MF_WHEEL = 0x0800

function mouseInput(dx: number, dy: number, data: number, flags: number) {
  markSynthetic()
  one.fill(0)
  oneView.setUint32(0, INPUT_MOUSE, true)
  oneView.setInt32(8, dx, true) // dx @8
  oneView.setInt32(12, dy, true) // dy @12
  oneView.setUint32(16, data >>> 0, true) // mouseData @16
  oneView.setUint32(20, flags >>> 0, true) // dwFlags @20
  u.SendInput(1, ptr(one), INPUT_SIZE)
}

function keyInput(vk: number, scan: number, flags: number) {
  markSynthetic()
  one.fill(0)
  oneView.setUint32(0, INPUT_KEYBOARD, true)
  oneView.setUint16(8, vk, true) // wVk @8
  oneView.setUint16(10, scan, true) // wScan @10
  oneView.setUint32(12, flags >>> 0, true) // dwFlags @12
  u.SendInput(1, ptr(one), INPUT_SIZE)
}

// 一个 UTF-16 单元 = 一次 SendInput（按下+抬起），符合 winctl 的实测结论
function sendUnicodeUnit(code: number) {
  markSynthetic()
  pair.fill(0)
  pairView.setUint32(0, INPUT_KEYBOARD, true)
  pairView.setUint16(10, code, true)
  pairView.setUint32(12, KEYEVENTF_UNICODE, true)

  const o = INPUT_SIZE
  pairView.setUint32(o, INPUT_KEYBOARD, true)
  pairView.setUint16(o + 10, code, true)
  pairView.setUint32(o + 12, (KEYEVENTF_UNICODE | KEYEVENTF_KEYUP) >>> 0, true)

  u.SendInput(2, ptr(pair), INPUT_SIZE)
}

function buttonFlags(button: string): [number, number] {
  switch ((button || "left").toLowerCase()) {
    case "right":
      return [MF_RIGHTDOWN, MF_RIGHTUP]
    case "middle":
      return [MF_MIDDLEDOWN, MF_MIDDLEUP]
    default:
      return [MF_LEFTDOWN, MF_LEFTUP]
  }
}

// ---- 屏幕 ----
const SM_XVIRTUALSCREEN = 76
const SM_YVIRTUALSCREEN = 77
const SM_CXVIRTUALSCREEN = 78
const SM_CYVIRTUALSCREEN = 79

export function screen() {
  need()
  return {
    left: u.GetSystemMetrics(SM_XVIRTUALSCREEN),
    top: u.GetSystemMetrics(SM_YVIRTUALSCREEN),
    width: u.GetSystemMetrics(SM_CXVIRTUALSCREEN),
    height: u.GetSystemMetrics(SM_CYVIRTUALSCREEN),
  }
}

export function cursor() {
  need()
  const b = new Uint8Array(8)
  u.GetCursorPos(ptr(b))
  const v = new DataView(b.buffer)
  return { x: v.getInt32(0, true), y: v.getInt32(4, true) }
}

/**
 * 当前前台窗口里输入光标（caret）的屏幕坐标。
 * 记事本 / 表格编辑框这类"整个文档是一个控件"的应用，靠 carem 位置才能知道在打哪。
 */
export function caretScreen(): { x: number; y: number } | null {
  need()
  try {
    const fg = Number(u.GetForegroundWindow())
    if (!fg) return null
    const b = new Uint8Array(8)
    if (!u.GetCaretPos(ptr(b))) return null
    const v = new DataView(b.buffer)
    const cx = v.getInt32(0, true)
    const cy = v.getInt32(4, true)
    if (cx === 0 && cy === 0) return null
    u.ClientToScreen(fg, ptr(b))
    const sx = v.getInt32(0, true)
    const sy = v.getInt32(4, true)
    if (sx === 0 && sy === 0) return null
    return { x: sx, y: sy }
  } catch {
    return null
  }
}

// ---- 鼠标 ----
/**
 * 滑动到目标点：分段移动 + easeOut，肉眼能看见指针走过去。
 * 之前直接 SetCursorPos 瞬移，看起来像"什么都没发生"，用户以为没在操作。
 */
export async function moveTo(x: number, y: number) {
  need()
  const tx = Math.round(x)
  const ty = Math.round(y)
  const cur = cursor()
  const dx = tx - cur.x
  const dy = ty - cur.y
  const dist = Math.hypot(dx, dy)
  if (dist < 2) {
    u.SetCursorPos(tx, ty)
    return
  }
  const steps = Math.max(6, Math.min(PACE === "demo" ? 26 : 14, Math.round(dist / (PACE === "demo" ? 45 : 70))))
  const delay = pace(6, 10)
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const e = 1 - Math.pow(1 - t, 3)
    u.SetCursorPos(Math.round(cur.x + dx * e), Math.round(cur.y + dy * e))
    await sleep(delay)
  }
  u.SetCursorPos(tx, ty)
}

export async function click(x: number, y: number, button = "left", count = 1) {
  need()
  await moveTo(x, y)
  await sleep(pace(40, 100))
  const [down, up] = buttonFlags(button)
  const times = Math.max(1, Math.min(3, Math.round(count)))
  for (let i = 0; i < times; i++) {
    mouseInput(0, 0, 0, down)
    await sleep(pace(18, 40))
    mouseInput(0, 0, 0, up)
    if (i < times - 1) await sleep(pace(35, 120))
  }
  await sleep(pace(16, 80))
}

export async function drag(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  button = "left",
) {  need()
  await moveTo(x1, y1)
  await sleep(pace(40, 200))
  const [down, up] = buttonFlags(button)
  mouseInput(0, 0, 0, down)
  await sleep(pace(60, 220))
  // 插值：直接瞬移目标点，多数应用收不到 drag 开始
  const dist = Math.hypot(x2 - x1, y2 - y1)
  const steps = Math.max(8, Math.min(80, Math.round(dist / (PACE === "demo" ? 20 : 12))))
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const e = 1 - Math.pow(1 - t, 3)
    u.SetCursorPos(Math.round(x1 + (x2 - x1) * e), Math.round(y1 + (y2 - y1) * e))
    await sleep(pace(10, 22))
  }
  await sleep(pace(50, 220))
  mouseInput(0, 0, 0, up)
}

/** 沿一串屏幕点画一笔：按下 → 逐点移动 → 抬起。点由调用方先插值成密集折线 */
export async function stroke(points: Array<[number, number]>, opts: { button?: string; stepMs?: number } = {}): Promise<number> {
  need()
  if (!points.length) return 0
  const [down, up] = buttonFlags(opts.button || "left")
  const step = Math.max(0, Math.min(30, Number(opts.stepMs) || 4))
  u.SetCursorPos(Math.round(points[0][0]), Math.round(points[0][1]))
  await sleep(pace(16, 50))
  mouseInput(0, 0, 0, down)
  await sleep(pace(8, 24))
  let n = 0
  for (let i = 1; i < points.length; i++) {
    u.SetCursorPos(Math.round(points[i][0]), Math.round(points[i][1]))
    n++
    if (step && (i & 1) === 0) await sleep(step)
  }
  await sleep(pace(10, 30))
  mouseInput(0, 0, 0, up)
  await sleep(pace(8, 24))
  return n
}

export function scroll(delta: number) {  need()
  // 正数向上，负数向下；一格 = 120
  mouseInput(0, 0, Math.round(delta * 120), MF_WHEEL)
}

// ---- 键盘 ----
const VK: Record<string, number> = {
  ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5b, meta: 0x5b,
  enter: 0x0d, return: 0x0d, tab: 0x09, esc: 0x1b, escape: 0x1b,
  space: 0x20, backspace: 0x08, delete: 0x2e, del: 0x2e, insert: 0x2d,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  capslock: 0x14, printscreen: 0x2c,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75,
  f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7a, f12: 0x7b,
  "+": 0xbb, "-": 0xbd, ",": 0xbc, ".": 0xbe, "/": 0xbf,
}

export async function hotkey(combo: string) {
  need()
  const parts = String(combo || "")
    .toLowerCase()
    .split("+")
    .map((s) => s.trim())
    .filter(Boolean)
  if (!parts.length) throw new Error("按键组合为空")

  const codes = parts.map((p) => {
    if (VK[p]) return VK[p]
    if (p.length === 1) return p.toUpperCase().charCodeAt(0)
    throw new Error(`无法识别的按键: ${p}`)
  })

  for (const c of codes) {
    keyInput(c, 0, 0)
    await sleep(14)
  }
  for (const c of [...codes].reverse()) {
    keyInput(c, 0, KEYEVENTF_KEYUP)
    await sleep(14)
  }
  await sleep(pace(8, 80))
}

/** 逐 UTF-16 单元输入（中文、emoji 都靠这个，绕开输入法）。
 *  演示节奏下每个字间隔拉长，肉眼能看见它在打字。 */
export async function typeText(text: string, delay?: number) {
  need()
  const s = String(text ?? "")
  const gap = delay && delay > 0 ? delay : pace(15, 45)
  for (let i = 0; i < s.length; i++) {
    sendUnicodeUnit(s.charCodeAt(i))
    await sleep(gap)
  }
}

// ---- 窗口 ----
export function foregroundWindow(): number {
  need()
  return Number(u.GetForegroundWindow())
}

export function windowRect(hwnd: number) {
  need()
  const b = new Uint8Array(16)
  u.GetWindowRect(hwnd, ptr(b))
  const v = new DataView(b.buffer)
  const left = v.getInt32(0, true)
  const top = v.getInt32(4, true)
  const right = v.getInt32(8, true)
  const bottom = v.getInt32(12, true)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** 切到目标窗口并校验；失败直接抛错，绝不把按键打进错误窗口 */
export async function focus(hwnd: number) {
  need()
  const h = Number(hwnd)
  if (!h || !u.IsWindow(h)) throw new Error("窗口不存在或已关闭")
  // Windows 只允许「刚产生过用户输入」的进程调用 SetForegroundWindow。
  // 前台锁偶尔会挡住，所以重试几次，并顺手把最小化的窗口还原。
  for (let attempt = 0; attempt < 3; attempt++) {
    try { u.ShowWindow(h, 9) } catch {} // SW_RESTORE
    await sleep(60)

    keyInput(0x12, 0, 0)
    await sleep(12)
    keyInput(0x12, 0, KEYEVENTF_KEYUP)
    await sleep(12)

    u.SetForegroundWindow(h)
    await sleep(140)

    if (foregroundWindow() === h) {
      lastFocus = h
      return true
    }
  }

  throw new Error("切换到目标窗口失败（被系统前台锁挡住，或窗口已最小化）")
}

// 最近一次 focus 的窗口。打字前校验，避免"焦点跑了还把内容打进别的程序"。
let lastFocus = 0

export function getLastFocus(): number {
  return lastFocus
}

/** 窗口被模态对话框禁用时返回 false（比查 UIA 便宜得多） */
export function isEnabled(hwnd: number): boolean {
  if (!loaded || !hwnd) return true
  try {
    return !!u.IsWindowEnabled(Number(hwnd))
  } catch {
    return true
  }
}

export function checkFocus() {  if (!lastFocus) return
  if (foregroundWindow() !== lastFocus) {
    throw new Error("前台窗口已经不是刚才 focus 的那个了。为避免把内容打进别的程序，先 action=focus 重新确认窗口再继续")
  }
}

/** 比 checkFocus 温和：焦点跑了就先尝试切回来，切不回来才报错 */export async function ensureFocus() {
  need()
  if (!lastFocus) return
  // 目标窗口已经关了/换了：清掉，别一直去切一个不存在的窗口
  if (!u.IsWindow(lastFocus)) {
    lastFocus = 0
    return
  }
  if (foregroundWindow() === lastFocus) return
  const h = lastFocus
  for (let i = 0; i < 2; i++) {
    try { u.ShowWindow(h, 9) } catch {}
    keyInput(0x12, 0, 0)
    await sleep(12)
    keyInput(0x12, 0, KEYEVENTF_KEYUP)
    await sleep(12)
    u.SetForegroundWindow(h)
    await sleep(140)
    if (foregroundWindow() === h) return
  }
  throw new Error("前台窗口已经被切走，且切不回来。先 action=focus 重新指定窗口再继续")
}

const WM_CLOSE = 0x0010

/**
 * 把窗口摆成全屏（最大化）。
 * 之前缩到 2/3 屏是为了"看得见别的"，但实测窗口化会让工具栏折叠、坐标不稳，
 * 现在统一最大化：布局固定，定位更准。
 */
export async function fitWindow(hwnd: number) {
  need()
  const h = Number(hwnd)
  if (!h || !u.IsWindow(h)) return false
  try { u.ShowWindow(h, 9) } catch {} // SW_RESTORE（先还原，最小化状态才能最大化）
  await sleep(60)
  try { u.ShowWindow(h, 3) } catch {} // SW_MAXIMIZE
  await sleep(120)
  return true
}

/** 关窗口：发 WM_CLOSE，让应用自己走「是否保存」的流程（不暴力杀进程） */
export async function closeWindow(hwnd: number): Promise<boolean> {
  need()
  const h = Number(hwnd)
  if (!h || !u.IsWindow(h)) return true
  u.PostMessageW(h, WM_CLOSE, 0, 0)
  for (let i = 0; i < 12; i++) {
    await sleep(100)
    if (!u.IsWindow(h)) {
      if (lastFocus === h) lastFocus = 0
      return true
    }
  }
  return false
}

// ---- 用户接管检测 ----
// GetLastInputInfo 记录全系统最后一次输入时间。我们每次注入输入都记一笔，
// 之后如果发现「系统最后输入时间」比我们最后一次注入还新，说明是用户在动鼠标/键盘。
let lastSynthTick = 0

function markSynthetic() {
  try {
    lastSynthTick = Number(k32.GetTickCount ? k32.GetTickCount() : Date.now()) >>> 0
  } catch {}
}

/** 用户是不是刚动过鼠标/键盘（我们注入之后又有新输入） */
export function userTookOver(): boolean {
  if (!loaded || !lastSynthTick) return false
  try {
    const b = new Uint8Array(8)
    const v = new DataView(b.buffer)
    v.setUint32(0, 8, true)
    if (!u.GetLastInputInfo(ptr(b))) return false
    const last = v.getUint32(4, true)
    // 32 位 tick 会回绕，统一按无符号比较
    const now = Number(k32.GetTickCount ? k32.GetTickCount() : Date.now()) >>> 0
    const sinceSynthetic = (now - lastSynthTick) >>> 0
    const sinceLastInput = (now - last) >>> 0
    // 距上次输入的时间比距我们注入的时间更短 → 中间有别人的输入
    return sinceLastInput + 60 < sinceSynthetic
  } catch {
    return false
  }
}

export class UserTookOver extends Error {
  constructor() {
    super("用户接管了鼠标/键盘，已停止操作")
    this.name = "UserTookOver"
  }
}

export function checkTakeover() {
  if (userTookOver()) throw new UserTookOver()
}

// ---- 急停 ----
const VK_CONTROL = 0x11
const VK_MENU = 0x12
const VK_Q = 0x51

/**
 * 急停键 Ctrl+Alt+Q。每个动作执行前检查一次。
 * 动作粒度是几十~几百毫秒，所以按下后最多再走完当前这一下就停。
 */
export function panicPressed(): boolean {
  if (!loaded) return false
  try {
    const down = (vk: number) => (Number(u.GetAsyncKeyState(vk)) & 0x8000) !== 0
    return down(VK_CONTROL) && down(VK_MENU) && down(VK_Q)
  } catch {
    return false
  }
}

export class PanicStop extends Error {
  constructor() {
    super("已触发急停（Ctrl+Alt+Q），本轮操作停止")
    this.name = "PanicStop"
  }
}

export function checkPanic() {
  if (panicPressed()) throw new PanicStop()
}

