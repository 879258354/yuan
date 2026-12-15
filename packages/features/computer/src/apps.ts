// 按应用类型决定"看"的方式，从而决定 token 花多少。
//
// 思路：能用无障碍树（UIA）读的，就完全不截图——文字结果便宜得多；
// 读不到控件的（表格网格、游戏、自绘界面）才允许截图，并且给不同的分辨率和张数上限。
// 目标：不牺牲操作完整性，只把"看"的成本压到这类应用的下限。

export type AppKind =
  | "spreadsheet"
  | "document"
  | "presentation"
  | "browser"
  | "editor"
  | "terminal"
  | "chat"
  | "media"
  | "game"
  | "generic"

export interface AppProfile {
  kind: AppKind
  label: string
  /** UIA 能读到多少：rich 基本够用 / partial 只读到框架 / none 只能看画面 */
  uia: "rich" | "partial" | "none"
  /** 截图兜底：分辨率 + 是否默认叠网格 */
  shotWidth: number
  grid: boolean
  /** 一个任务里最多允许截几张（超了要求改用 read） */
  maxShots: number
  /** 给模型的策略提示 */
  advice: string
}

const PROFILES: Record<AppKind, AppProfile> = {
  spreadsheet: {
    kind: "spreadsheet",
    label: "电子表格",
    uia: "partial",
    shotWidth: 1200,
    grid: true,
    maxShots: 3,
    advice: "网格坐标截图一次就够；之后用 fill 一次填完，别反复截图。",
  },
  document: {
    kind: "document",
    label: "文档",
    uia: "partial",
    shotWidth: 1100,
    grid: false,
    maxShots: 2,
    advice: "优先 read 找控件；正文靠键输入，不要整篇截图。",
  },
  presentation: {
    kind: "presentation",
    label: "演示文稿",
    uia: "partial",
    shotWidth: 1200,
    grid: false,
    maxShots: 3,
    advice: "版面靠截图确认一次，内容用键盘输入。",
  },
  browser: {
    kind: "browser",
    label: "浏览器",
    uia: "partial",
    shotWidth: 1200,
    grid: false,
    maxShots: 3,
    advice: "页面内容截图看；按钮优先 read/find 定位。",
  },
  editor: {
    kind: "editor",
    label: "编辑器",
    uia: "rich",
    shotWidth: 1000,
    grid: false,
    maxShots: 1,
    advice: "UIA 读得到控件，尽量不截图；用 read/find + 快捷键。",
  },
  terminal: {
    kind: "terminal",
    label: "终端",
    uia: "rich",
    shotWidth: 1000,
    grid: false,
    maxShots: 1,
    advice: "直接跑命令拿输出，不要截图。",
  },
  chat: {
    kind: "chat",
    label: "聊天",
    uia: "partial",
    shotWidth: 1100,
    grid: false,
    maxShots: 2,
    advice: "输入框用 read/find 定位，输入用 type。",
  },
  media: {
    kind: "media",
    label: "媒体",
    uia: "none",
    shotWidth: 1000,
    grid: false,
    maxShots: 1,
    advice: "多数操作用快捷键，不需要看画面。",
  },
  game: {
    kind: "game",
    label: "游戏/画布",
    uia: "none",
    shotWidth: 1400,
    grid: true,
    maxShots: 8,
    advice: "读不到控件，只能靠截图定位；网格坐标直接用。",
  },
  generic: {
    kind: "generic",
    label: "通用",
    uia: "partial",
    shotWidth: 1200,
    grid: false,
    maxShots: 3,
    advice: "先 read 看有没有控件，没有再截图。",
  },
}

// 进程名 / 标题 → 应用类型。先看进程名，再看标题。
const EXE_RULES: Array<[RegExp, AppKind]> = [
  [/^(et|excel|numbers|scalc|libreoffice.*calc)$/i, "spreadsheet"],
  [/^(wps|winword|word|soffice|swriter|notion|typora|obsidian|notepad)$/i, "document"],
  [/^(wpp|powerpnt|keynote|simpress)$/i, "presentation"],
  [/^(chrome|msedge|firefox|brave|opera|vivaldi|arc|360se|qqbrowser)$/i, "browser"],
  [/^(code|cursor|devenv|idea|webstorm|pycharm|sublime_text|notepad\+\+|vim|nvim|emacs|zed|opencode|yuan)$/i, "editor"],
  [/^(windowsterminal|cmd|powershell|pwsh|wt|conhost|mintty|alacritty|wezterm)$/i, "terminal"],
  [/^(wechat|weixin|qq|telegram|discord|slack|whatsapp|feishu|lark|dingtalk)$/i, "chat"],
  [/^(potplayermini64|potplayer|vlc|mpc-hc|wmplayer|spotify|foobar2000|cloudmusic|qqmusic)$/i, "media"],
  [/^(steam|epicgameslauncher|wegame)$/i, "game"],
]

// 窗口类名比进程名更准（Office / 浏览器 / 终端都能直接认出来）
const CLASS_RULES: Array<[RegExp, AppKind]> = [
  [/^XLMAIN$/i, "spreadsheet"],
  [/^OpusApp$/i, "document"],
  [/^PPTFrameClass$/i, "presentation"],
  [/^Notepad$/i, "document"],
  [/^ConsoleWindowClass$/i, "terminal"],
  [/^CASCADIA_HOSTING_WINDOW_CLASS$/i, "terminal"],
]

const TITLE_RULES: Array<[RegExp, AppKind]> = [
  [/wps\s*表格|excel|sheets/i, "spreadsheet"],
  [/wps\s*文字|word|文档/i, "document"],
  [/wps\s*演示|powerpoint|幻灯片/i, "presentation"],
  [/chrome|edge|firefox|浏览器/i, "browser"],
  [/visual studio code|cursor|编辑器/i, "editor"],
  [/终端|terminal|命令提示符|powershell/i, "terminal"],
]

export function classifyApp(exe: string, title: string, cls = ""): AppProfile {
  const e = String(exe || "").replace(/\.exe$/i, "").trim()
  const c = String(cls || "")

  // 类名优先：Office / 记事本 / 控制台都能直接认出来
  for (const [re, kind] of CLASS_RULES) if (c && re.test(c)) return PROFILES[kind]
  // Chromium 系窗口类：是浏览器还是 Electron 应用，看进程名
  if (/^(Chrome_WidgetWin_1|MozillaWindowClass)$/i.test(c)) {
    return /^(chrome|msedge|firefox|brave|opera|vivaldi|arc|360se|qqbrowser)$/i.test(e) ? PROFILES.browser : PROFILES.generic
  }

  for (const [re, kind] of EXE_RULES) if (e && re.test(e)) return PROFILES[kind]
  const t = String(title || "")
  for (const [re, kind] of TITLE_RULES) if (t && re.test(t)) return PROFILES[kind]
  return PROFILES.generic
}

export function allProfiles(): AppProfile[] {
  return Object.values(PROFILES)
}
