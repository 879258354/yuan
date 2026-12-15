// FSD 式闭环（显式端到端）：照着特斯拉 FSD 的结构做，不训练神经网络，
// 但把「一路感知 → 统一场景 → 仲裁 → 动作 → 验证 → 影子数据」这套骨架搬过来。
//
// 对应关系：
//   8 路摄像头        → 窗口 / 表格网格 / 弹窗 / 焦点控件 / 剪贴板 / 画面差异 六路"传感器"
//   HydraNet 多头     → 每路独立解析，共用一次窗口枚举（特征共享）
//   BEV 向量空间      → Scene：每个元素都带真实屏幕坐标和稳定编号
//   分层规划          → plan：宏动作序列（打开→填表→校验），不是单点点击
//   安全监控 / 仲裁   → preflight：接管、弹窗、前台漂移、窗口过小
//   影子模式          → shadow/*.jsonl：记录每次动作前后变化，成功路径可复用
//   语言解释          → sceneText / 每步结果都写明"看到了什么、为什么停下"
import * as fs from "fs"
import * as path from "path"
import * as w32 from "./win32"
import { listWindows, readGrid, listDialogs, uiaFocused, uiaFind, getClipboard, type WinInfo, type DialogInfo, type ScreenGrid } from "./windows"
import { ask } from "./helper"
import { classifyApp } from "./apps"

export interface Head {
  ms: number
  ok: boolean
  error?: string
}

export interface Scene {
  at: number
  ms: number
  win: WinInfo | null
  fgHwnd: number
  fg: boolean
  fgKnown: boolean
  fgTitle: string
  fgCls: string
  fgDialog: boolean
  label: string
  kind: string
  grid: ScreenGrid | null
  dialogs: DialogInfo[]
  focus: { type: string; name: string; x: number; y: number; w: number; h: number } | null
  clip: string
  risks: string[]
  heads: Record<string, Head>
}

async function head<T>(heads: Record<string, Head>, name: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  const t = Date.now()
  try {
    const v = await fn()
    heads[name] = { ms: Date.now() - t, ok: true }
    return v
  } catch (e: any) {
    heads[name] = { ms: Date.now() - t, ok: false, error: String(e?.message || e) }
    return fallback
  }
}

/** 六路感知合成一个场景（顺序执行，助手是单通道的；单路都在 10~200ms） */
export async function perceive(hwndHint = 0): Promise<Scene> {
  const t0 = Date.now()
  const heads: Record<string, Head> = {}

  const wins = await head(heads, "windows", () => listWindows(), [] as WinInfo[])
  const fgHwnd = w32.foregroundWindow()
  const win = wins.find((w) => w.hwnd === hwndHint) || wins.find((w) => w.hwnd === fgHwnd) || null
  const profile = win ? classifyApp(win.exe || "", win.cls || "") : null
  const isSheet = profile?.kind === "spreadsheet"

  const grid = isSheet && win ? await head(heads, "grid", () => readGrid(win.hwnd), null) : null
  const dialogs = await head(heads, "dialogs", () => listDialogs(), [] as DialogInfo[])
  const focus = await head(heads, "focus", () => uiaFocused(), null)
  const clip = await head(heads, "clipboard", () => getClipboard(), "")
  const fgw = await head(heads, "fgwin", () => ask({ cmd: "fgwin" }, 8000), null as any)

  const risks: string[] = []
  const fgKnown = wins.some((w) => w.hwnd === fgHwnd)
  const fgTitle = String(fgw?.title || "")
  const fgCls = String(fgw?.cls || "")
  // 桌面/任务栏不是对话框；其它"不在窗口列表里"的前台窗口基本就是模态框
  const shell = /^(Progman|WorkerW|Shell_TrayWnd|Shell_SecondaryTrayWnd|Windows\.UI\.Core\.CoreWindow|SysShadow)$/i
  const fgDialog = !!fgHwnd && !shell.test(fgCls) && !fgKnown && (fgCls === "#32770" || fgTitle.length > 0)

  if (dialogs.length) risks.push(`有 ${dialogs.length} 个弹窗挡住：${dialogs.map((d) => d.title || "未命名").join("、")}`)
  if (fgDialog) risks.push(`前台是对话框「${fgTitle || fgCls}」（多半是另存为/确认框）`)
  else if (win && fgHwnd && fgHwnd !== win.hwnd) risks.push("前台不是目标窗口（打字会落到别处）")
  if (isSheet && !grid) risks.push("认不出表格网格（窗口可能被遮住 / 没最大化）")
  if (win && win.rect.width > 0 && win.rect.width < 900) risks.push("目标窗口偏小（建议最大化）")

  return {
    at: Date.now(),
    ms: Date.now() - t0,
    win,
    fgHwnd,
    fg: !!win && fgHwnd === win.hwnd,
    fgKnown,
    fgTitle,
    fgCls,
    fgDialog,
    label: profile?.label || "未知应用",
    kind: profile?.kind || "generic",
    grid,
    dialogs,
    focus,
    clip: String(clip || ""),
    risks,
    heads,
  }
}

/** 一行字说清现在的状态（不耗图片 token） */
export function sceneText(s: Scene): string {
  const parts: string[] = []
  parts.push(`场景 ${s.ms}ms`)
  if (s.win) parts.push(`窗口「${s.win.title}」${s.label}${s.fg ? "（前台）" : "（不在前台）"}`)
  else parts.push("没有目标窗口")
  if (s.grid) parts.push(`网格 ${s.grid.cols.length - 1} 列 × ${s.grid.rows.length - 1} 行`)
  if (s.focus) parts.push(`焦点 ${s.focus.type}${s.focus.name ? `「${s.focus.name}」` : ""}`)
  if (s.dialogs.length) parts.push(`${s.dialogs.length} 个弹窗`)
  const slow = Object.entries(s.heads)
    .filter(([, h]) => h.ms >= 300)
    .map(([k, h]) => `${k} ${h.ms}ms`)
  if (slow.length) parts.push(`慢头：${slow.join("、")}`)
  return parts.join("；") + (s.risks.length ? `\n风险：${s.risks.join("；")}` : "")
}

export type Repair = "dismiss" | "focus" | "maximize" | "escape"

export interface Verdict {
  verdict: "go" | "repair" | "stop"
  reason: string
  repair?: Repair
}

/** 安全监控 / 仲裁：能不能动手，不能就先修什么 */
export function preflight(s: Scene, opts: { allowDialog?: boolean; sheet?: boolean } = {}): Verdict {
  if (s.dialogs.length && !opts.allowDialog) {
    return { verdict: "repair", reason: `弹窗挡住（${s.dialogs[0].title || "未命名"}）`, repair: "dismiss" }
  }
  // 模态对话框（另存为/打印）通常不是独立进程主窗口，枚举不到，只能靠 Esc 退
  if (s.fgDialog) return { verdict: "repair", reason: `前台是模态对话框（${s.fgTitle || s.fgCls}）`, repair: "escape" }
  if (s.win && !s.fg) return { verdict: "repair", reason: "目标窗口不在前台", repair: "focus" }
  if ((opts.sheet ?? s.kind === "spreadsheet") && s.win && !s.grid) {
    return { verdict: "repair", reason: "表格网格认不出来", repair: "maximize" }
  }
  return { verdict: "go", reason: "ok" }
}

export interface Mark {
  id: number
  kind: "dialog" | "control" | "cell"
  label: string
  x: number
  y: number
  w: number
  h: number
}

function colName(n: number): string {
  let s = ""
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

/** 把可点的东西编号（Set-of-Mark）：弹窗优先，其次窗口里的控件 */
export async function buildMarks(s: Scene, limit = 30): Promise<Mark[]> {
  const marks: Mark[] = []

  for (const d of s.dialogs) {
    if (!d.hwnd) continue
    try {
      const r = w32.windowRect(d.hwnd)
      if (r.width < 20 || r.height < 20) continue
      marks.push({ id: marks.length + 1, kind: "dialog", label: d.title || "弹窗", x: r.x, y: r.y, w: r.width, h: r.height })
    } catch {}
  }

  if (!s.win) return marks.slice(0, limit)
  const win = s.win
  const els = await uiaFind({ hwnd: win.hwnd, max: 80 }).catch(() => [])
  const seen = new Set<string>()
  const usable = els
    .filter((e) => e.w >= 8 && e.h >= 8 && (e.name || "").trim().length > 0 && e.enabled)
    .filter((e) => e.x >= win.rect.x && e.y >= win.rect.y && e.x + e.w <= win.rect.x + win.rect.width + 2 && e.y + e.h <= win.rect.y + win.rect.height + 2)
    .sort((a, b) => a.y - b.y || a.x - b.x)

  for (const e of usable) {
    const key = `${e.name}|${e.x}|${e.y}`
    if (seen.has(key)) continue
    seen.add(key)
    const label = e.name.trim().slice(0, 16)
    if (marks.some((m) => m.label === label && Math.abs(m.x - e.x) < 6 && Math.abs(m.y - e.y) < 6)) continue
    marks.push({ id: marks.length + 1, kind: "control", label, x: e.x, y: e.y, w: e.w, h: e.h })
    if (marks.length >= limit) break
  }

  // 表格应用读不到控件（WPS 整块自绘）：退一步把左上几个格子编号，照样能按编号点
  if (marks.length < 3 && s.grid) {
    const g = s.grid
    const cols = Math.min(5, g.cols.length - 1)
    const rows = Math.min(4, g.rows.length - 1)
    for (let j = 0; j < rows && marks.length < limit; j++) {
      for (let i = 0; i < cols && marks.length < limit; i++) {
        marks.push({
          id: marks.length + 1,
          kind: "cell",
          label: `${colName(i + 1)}${j + 1}`,
          x: g.cols[i],
          y: g.rows[j],
          w: g.cols[i + 1] - g.cols[i],
          h: g.rows[j + 1] - g.rows[j],
        })
      }
    }
  }

  return marks
}

export function marksText(marks: Mark[]): string {
  if (!marks.length) return "没有可编号的元素（这个窗口的控件读不到，用 grid / click_cell 或快捷键）"
  return marks.map((m) => `${m.id}. ${m.kind === "dialog" ? "弹窗" : m.kind === "cell" ? "格子" : "控件"}「${m.label}」@${m.x},${m.y} ${m.w}×${m.h}`).join("\n")
}

export interface ShadowRec {
  t: number
  goal: string
  step: string
  action: string
  ok: boolean
  ms: number
  pct?: number
  changed?: string
  risks?: string[]
  detail?: string
}

/** 影子模式：每次动作落一条，之后能统计哪类步骤最容易失败 */
export function shadowAppend(dataDir: string, rec: ShadowRec) {
  try {
    const dir = path.join(dataDir, "computer", "shadow")
    fs.mkdirSync(dir, { recursive: true })
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, "")
    fs.appendFileSync(path.join(dir, `${day}.jsonl`), JSON.stringify(rec) + "\n")
  } catch {}
}

export interface ShadowStats {
  total: number
  ok: number
  fail: number
  avgMs: number
  byAction: Array<{ action: string; n: number; fail: number; avgMs: number }>
}

/** 读影子数据：哪类动作成功率高、平均多久 */
export function shadowStats(dataDir: string, limitDays = 7): ShadowStats {
  const dir = path.join(dataDir, "computer", "shadow")
  const out: ShadowStats = { total: 0, ok: 0, fail: 0, avgMs: 0, byAction: [] }
  let lines: string[] = []
  try {
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".jsonl"))
      .sort()
      .slice(-limitDays)
    for (const f of files) lines = lines.concat(fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean))
  } catch {
    return out
  }
  const agg = new Map<string, { n: number; fail: number; ms: number }>()
  let msTotal = 0
  for (const line of lines) {
    let r: ShadowRec
    try {
      r = JSON.parse(line)
    } catch {
      continue
    }
    out.total++
    if (r.ok) out.ok++
    else out.fail++
    msTotal += Number(r.ms) || 0
    const a = agg.get(r.action) || { n: 0, fail: 0, ms: 0 }
    a.n++
    if (!r.ok) a.fail++
    a.ms += Number(r.ms) || 0
    agg.set(r.action, a)
  }
  out.avgMs = out.total ? Math.round(msTotal / out.total) : 0
  out.byAction = [...agg.entries()]
    .map(([action, v]) => ({ action, n: v.n, fail: v.fail, avgMs: Math.round(v.ms / v.n) }))
    .sort((a, b) => b.n - a.n)
  return out
}

/** 自愈动作：关弹窗 / 拉前台 / 最大化 / Esc 退出模态框 */
export async function repairScene(repair: Repair, hwnd: number): Promise<string> {
  if (repair === "escape") {
    await w32.hotkey("esc").catch(() => {})
    await new Promise((r) => setTimeout(r, 180))
    await w32.hotkey("esc").catch(() => {})
    await new Promise((r) => setTimeout(r, 200))
    return "已按 Esc 退出对话框"
  }
  if (repair === "focus") {
    await w32.focus(hwnd)
    await new Promise((r) => setTimeout(r, 250))
    return "已拉回前台"
  }
  if (repair === "maximize") {
    await w32.fitWindow(hwnd)
    await new Promise((r) => setTimeout(r, 400))
    return "已最大化"
  }
  return "交给上层关弹窗"
}
