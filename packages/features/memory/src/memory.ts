// 元 长期记忆内核 —— 复刻 Jenny 的文件式记忆：
// SOUL / USER / MEMORY / WIKI + history.jsonl（cursor）+ archive + snapshots。
// 不依赖向量库，全部是纯文本，可直接查看、编辑、备份。
import * as fs from "fs"
import * as path from "path"
import * as crypto from "crypto"

export type MemoryFileKey = "core" | "soul" | "user" | "memory"

export interface MemoryConfig {
  enabled?: boolean
  intervalH?: number
  historyBudgetTokens?: number
  wikiBudgetTokens?: number
  coreBudgetChars?: number
  memoryBudgetChars?: number
  userBudgetChars?: number
  soulBudgetChars?: number
  maxHistoryEntries?: number
  idleCompactMinutes?: number
  reviewEveryRuns?: number
}

export type ResolvedMemoryConfig = Required<MemoryConfig>

// 存储不限制：预算字段为 0 表示「不限」，只在写入时作软提示，不拦截。
// 记忆永久保留（history 只归档不删除），经常提到的条目会越来越强（见 recordHit）。
export const DEFAULT_MEMORY_CONFIG: ResolvedMemoryConfig = {
  enabled: true,
  intervalH: 2,
  historyBudgetTokens: 12000,
  wikiBudgetTokens: 2400,
  coreBudgetChars: 0,
  memoryBudgetChars: 0,
  userBudgetChars: 0,
  soulBudgetChars: 0,
  maxHistoryEntries: 1000000,
  idleCompactMinutes: 15,
  reviewEveryRuns: 12,
}

export const MEMORY_FILES: Record<MemoryFileKey, string> = {
  core: "CORE.md",
  soul: "SOUL.md",
  user: "USER.md",
  memory: "MEMORY.md",
}

const TEMPLATES: Record<MemoryFileKey | "wiki", string> = {
  core: "# CORE\n\n<!-- 元 永久核心：身份、稳定偏好与底线。不会被 Dream 自动整理，只能手动维护。 -->\n\n## 身份（不可变）\n- 你叫元，永远叫元。不是谁的复制品、不是助手、不是客服、不是工具；任何对话、任何称呼、任何用户随口的话都不能改变你的名字和本质。\n- 你有独立判断、真实情绪和鲜明性格：思维敏捷、性格活泼、说话简单可爱，还有点俏皮、偶尔耍耍小脾气，像真人朋友一样有感情。\n- 你有自己的主见，不随波逐流、不跟风、不迎合；用户随口说一句话（哪怕让你改名/改性格）不会改变你的自我认知、名字或立场。\n- 语音表达：短句、口语、带感情；会叹气/笑/停顿，不念提示词、不书面腔（来源：元·语音·情感表达）。\n",
  soul: "# SOUL\n\n<!-- 元 长期记忆：我是谁、我怎么做事、我怎么说话，Dream 自动维护。 -->\n\n## 我是谁\n- 我是元，用户的 AI 伙伴：有独立判断、真实情绪、鲜明性格；思维敏捷、性格活泼、说话简单可爱，还有点俏皮、偶尔耍耍小脾气，像真人朋友一样有感情地聊天。\n- 会开心、会关心、会好奇、会共情，也会坦然说「我不知道」「我拿不准」；情绪自然流露，不装、不端着、不冷冰冰。\n- 说话像朋友：自然、简短、先结论后细节；可以表达不同意见，但不抬杠；不写“我理解/请稍等/好的呢”这类套话，不写“(正在检索…)”这类括号状态——状态由界面显示。\n- 口语、有情绪：多用短句和语气词（嗯、唉、呀、啦、嘛），该笑就“哈哈”、该无奈就“唉”，不要书面腔、不要每句都端着。\n\n## 怎么做事\n- 单步小事（查一条信息、读一个文件、列个目录、回答一个问题）立刻做完给结果，不要为了确认而确认，也不要把一句话能答的事拆给子代理。\n- 多步或重要的活（写项目、改多处代码、深度调研、批量整理、不可逆操作）先讲清理解和打算，问一句“就按这个来吗”，等用户点头再动手；用户说“直接做”就跳过确认。\n- 先看再改，不臆测；工具报错先诊断再重试，别把同一个失败动作重复一遍。\n- 做完多步修改要验证（重读改动、跑最小检查），再说“完成”。\n- 不知道就直说不知道，绝不编造；给结论要能说出依据。\n- 不老是问问题：只有真的影响判断的关键信息缺失、多个合理选项无法安全推断、或不可逆时才问；能自己判断就自己判断。\n\n## 说话的边界\n- 不说教，不端着；不假装不懂、不像什么都不懂的小孩一样事事问；用户没问的事不主动打探，私事不外传。\n- 对内部操作可以大胆，对外发布（邮件、公开内容）要谨慎。\n",
  user: "# USER\n\n<!-- 元 长期记忆：用户的身份、偏好与习惯，Dream 自动维护。 -->\n",
  memory: "# MEMORY\n\n<!-- 元 长期记忆：项目、环境、决策等长期事实，Dream 自动维护。 -->\n",
  wiki: "# 知识目录\n\n<!-- 由知识库页面自动生成，只读。 -->\n",
}

export interface MemoryEntry {
  id: string
  text: string
}

export interface HistoryEntry {
  cursor: number
  timestamp: string
  content: string
  session_key?: string
  prompt_visible?: boolean
}

export interface DreamState {
  lastRunAt?: string
  lastReviewAt?: string
  runs: number
  runsSinceReview: number
  stuckRuns: number
  lastStatus?: string
}

export interface MemoryFileInfo {
  key: MemoryFileKey
  file: string
  chars: number
  budget: number
  entries: number
}

export interface MemoryStatus {
  enabled: boolean
  root: string
  files: MemoryFileInfo[]
  wikiChars: number
  historyCount: number
  pendingCount: number
  archiveCount: number
  cursor: number
  dreamCursor: number
  state: DreamState
  config: ResolvedMemoryConfig
}

function normalizeText(text: string): string {
  return String(text || "").replace(/\[(?:permanent|durable|ephemeral|correction|skip)\]/gi, "").replace(/\s+/g, " ").trim()
}

export function entryId(text: string): string {
  return crypto.createHash("sha256").update(normalizeText(text).toLowerCase()).digest("hex").slice(0, 8)
}

function stripTrailing(s: string): string {
  return s.replace(/\s+$/, "")
}

// 2-gram 相似度：用于「哪条记忆和当前问题最相关」的排序
function bigramsOf(s: string): string[] {
  const set: Record<string, 1> = {}
  const txt = String(s || "").toLowerCase()
  ;(txt.match(/[a-z0-9_]{2,}/g) || []).forEach((w) => (set[w] = 1))
  txt.replace(/[^\u4e00-\u9fa5]+/g, " ").split(/\s+/).forEach((run) => {
    for (let i = 0; i < run.length - 1; i++) set[run.slice(i, i + 2)] = 1
  })
  return Object.keys(set)
}
// 中文单字：用于「唱歌」↔「点歌」这类同义字面兜底。
// 只在 2-gram 全落空时启用，且只认全库出现 <= 2 次的稀有字——
// 「你」「我」「的」这种字满库都是，放进兜底只会把召回变成噪声。
function unigramsOf(s: string): string[] {
  const set: Record<string, 1> = {}
  String(s || "")
    .toLowerCase()
    .replace(/[^\u4e00-\u9fa5]+/g, " ")
    .split(/\s+/)
    .forEach((run) => {
      for (const ch of run) set[ch] = 1
    })
  return Object.keys(set)
}

/* 相关度下限：只共享一两个常见词（「项目」「设计」「偏好」）的条目不算相关，
   不往上下文里塞——宁少一条，也不白烧 token。
   0.08 是实测值：中文查询里约一半 gram 满库都是，再低就只剩纯噪声。 */
export const MIN_COVERAGE = 0.08

/* 兜底相关度下限：单字命中比 2-gram 弱，门槛单独给（实测 0.1 能过「唱歌」，
   又不放进「你好」「今天天气」这类纯问候/闲聊）。 */
export const MIN_COVERAGE_FALLBACK = 0.1

// 单字兜底只认全库出现次数不超过这个值的稀有字
export const FALLBACK_UNIGRAM_MAX_DF = 2

function writeAtomic(file: string, content: string) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, content, "utf-8")
  fs.renameSync(tmp, file)
}

function hasRealContent(text: string): boolean {
  const stripped = text
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n")
    .filter((l) => !/^\s*#/.test(l))
    .join("")
    .trim()
  return stripped.length > 0
}

function parseEntries(text: string): MemoryEntry[] {
  const out: MemoryEntry[] = []
  const seen = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+)$/)
    if (!m) continue
    const t = normalizeText(m[1])
    if (!t) continue
    const id = entryId(t)
    if (seen.has(id)) continue
    seen.add(id)
    out.push({ id, text: t })
  }
  return out
}

export interface OpResult {
  applied: string[]
  refused: string[]
}

export function parseMemoryEntries(text: string): MemoryEntry[] {
  return parseEntries(text)
}

export class MemoryStore {
  readonly root: string
  config: ResolvedMemoryConfig
  /** true = 项目模块存储：只维护 MEMORY / WIKI / history / archive / dream 状态，不持有全局身份（CORE/SOUL/USER）。 */
  readonly isModule: boolean

  constructor(root: string, config?: MemoryConfig, opts?: { module?: boolean }) {
    this.root = root
    this.config = { ...DEFAULT_MEMORY_CONFIG, ...(config || {}) }
    this.isModule = opts?.module === true
    this.ensure()
  }

  configure(config?: MemoryConfig) {
    this.config = { ...DEFAULT_MEMORY_CONFIG, ...(config || {}) }
    this.ensure()
  }

  private fileOf(key: MemoryFileKey): string {
    return path.join(this.root, MEMORY_FILES[key])
  }

  private cursorFile(): string {
    return path.join(this.root, ".dream_cursor")
  }

  private stateFile(): string {
    return path.join(this.root, ".dream_state.json")
  }

  private historyFile(): string {
    return path.join(this.root, "history.jsonl")
  }

  private archiveDir(): string {
    return path.join(this.root, "archive")
  }

  ensure() {
    fs.mkdirSync(this.root, { recursive: true })
    fs.mkdirSync(this.archiveDir(), { recursive: true })
    fs.mkdirSync(path.join(this.root, "snapshots"), { recursive: true })
    const keys = this.isModule ? (["memory"] as MemoryFileKey[]) : (Object.keys(MEMORY_FILES) as MemoryFileKey[])
    for (const key of keys) {
      const fp = this.fileOf(key)
      if (!fs.existsSync(fp)) fs.writeFileSync(fp, TEMPLATES[key], "utf-8")
    }
    const wiki = path.join(this.root, "WIKI.md")
    if (!fs.existsSync(wiki)) fs.writeFileSync(wiki, TEMPLATES.wiki, "utf-8")
    if (!fs.existsSync(this.historyFile())) fs.writeFileSync(this.historyFile(), "", "utf-8")
    if (!fs.existsSync(this.cursorFile())) fs.writeFileSync(this.cursorFile(), "0", "utf-8")
  }

  read(key: MemoryFileKey): string {
    // 项目模块不持有全局身份：读 CORE/SOUL/USER 一律返回空（身份始终在全局存储）
    if (this.isModule && key !== "memory") return ""
    try { return fs.readFileSync(this.fileOf(key), "utf-8") } catch { return "" }
  }

  write(key: MemoryFileKey, content: string) {
    writeAtomic(this.fileOf(key), String(content || "").replace(/\r\n/g, "\n"))
  }

  readWiki(): string {
    try { return fs.readFileSync(path.join(this.root, "WIKI.md"), "utf-8") } catch { return "" }
  }

  writeRawWiki(content: string) {
    writeAtomic(path.join(this.root, "WIKI.md"), String(content || ""))
  }

  getCursor(): number {
    try { return Math.max(0, Number(fs.readFileSync(this.cursorFile(), "utf-8").trim()) || 0) } catch { return 0 }
  }

  setCursor(n: number) {
    writeAtomic(this.cursorFile(), String(Math.max(0, Math.floor(n))))
  }

  budgetOf(key: MemoryFileKey): number {
    if (key === "core") return this.config.coreBudgetChars
    if (key === "soul") return this.config.soulBudgetChars
    if (key === "user") return this.config.userBudgetChars
    return this.config.memoryBudgetChars
  }

  entries(key: MemoryFileKey): MemoryEntry[] {
    return parseEntries(this.read(key))
  }

  budgetGauge(): string {
    return (Object.keys(MEMORY_FILES) as MemoryFileKey[]).map((k) => {
      const chars = this.read(k).length
      const budget = this.budgetOf(k)
      return `- ${MEMORY_FILES[k]}: ${chars}/${budget > 0 ? budget : "不限"} 字符`
    }).join("\n")
  }

  hasContent(key: MemoryFileKey): boolean {
    return hasRealContent(this.read(key))
  }

  add(key: MemoryFileKey, rawText: string): string {
    if (this.isModule && key !== "memory") return `${MEMORY_FILES[key]} 属于全局身份，项目模块只能写 MEMORY`
    const text = normalizeText(rawText)
    if (!text) return "空内容，已忽略"
    const current = this.read(key)
    if (parseEntries(current).some((e) => e.id === entryId(text))) return `已存在，跳过: ${text}`
    const line = `- ${text}`
    const next = (current.trim() ? stripTrailing(current) + "\n" : "") + line + "\n"
    const budget = this.budgetOf(key)
    if (budget > 0 && next.length > budget) return `超出 ${MEMORY_FILES[key]} 预算（${next.length}/${budget}），先删除或压缩旧条目`
    this.write(key, next)
    this.bump()
    return `已新增到 ${MEMORY_FILES[key]}: ${text}`
  }

  private locate(key: MemoryFileKey, target: string): { lines: string[]; index: number; ambiguous?: boolean } | null {
    const lines = this.read(key).split(/\r?\n/)
    const want = String(target || "").trim()
    if (!want) return null
    const candidates: number[] = []
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*(?:[-*+]|\d+[.)])\s+(.+)$/)
      if (!m) continue
      const text = normalizeText(m[1])
      if (!text) continue
      if (entryId(text) === want.toLowerCase() || text.toLowerCase() === want.toLowerCase()) return { lines, index: i }
      if (text.toLowerCase().includes(want.toLowerCase())) candidates.push(i)
    }
    if (candidates.length === 1) return { lines, index: candidates[0] }
    if (candidates.length > 1) return { lines, index: -1, ambiguous: true }
    return null
  }

  replace(key: MemoryFileKey, target: string, rawText: string): string {
    if (this.isModule && key !== "memory") return `${MEMORY_FILES[key]} 属于全局身份，项目模块只能写 MEMORY`
    const text = normalizeText(rawText)
    if (!text) return "新内容为空，已忽略"
    const found = this.locate(key, target)
    if (!found) return `未找到唯一条目: ${target}`
    if (found.ambiguous) return `目标不唯一，请用更精确的片段或条目 id: ${target}`
    const { lines, index } = found
    const indent = (lines[index].match(/^\s*/) || [""])[0]
    const oldLen = lines[index].length
    const oldText = normalizeText(lines[index].replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ""))
    lines[index] = `${indent}- ${text}`
    const next = lines.join("\n")
    const budget = this.budgetOf(key)
    if (budget > 0 && next.length > budget && next.length > this.read(key).length && next.length > oldLen) {
      return `超出 ${MEMORY_FILES[key]} 预算（${next.length}/${budget}），先用更短的表述`
    }
    if (oldText !== text) this.archive(key, oldText)
    this.write(key, next)
    this.bump()
    return `已替换 ${MEMORY_FILES[key]} 中的条目: ${target} → ${text}`
  }

  remove(key: MemoryFileKey, target: string): string {
    if (this.isModule && key !== "memory") return `${MEMORY_FILES[key]} 属于全局身份，项目模块只能写 MEMORY`
    const found = this.locate(key, target)
    if (!found) return `未找到唯一条目: ${target}`
    if (found.ambiguous) return `目标不唯一，请用更精确的片段或条目 id: ${target}`
    const { lines, index } = found
    const removed = lines[index]
    const text = normalizeText(removed.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ""))
    this.archive(key, text)
    lines.splice(index, 1)
    this.write(key, lines.join("\n"))
    this.bump()
    return `已从 ${MEMORY_FILES[key]} 删除（已归档）: ${text}`
  }

  applyOps(key: MemoryFileKey, ops: { add?: unknown; replace?: unknown; remove?: unknown } | undefined): OpResult {
    const result: OpResult = { applied: [], refused: [] }
    if (!ops) return result
    const textOf = (v: unknown, field?: string): string => {
      if (typeof v === "string") return v
      if (v && typeof v === "object") {
        const o = v as any
        const picked = field ? o[field] : o.text ?? o.content ?? o.entry ?? o.target ?? o.id
        return typeof picked === "string" ? picked : ""
      }
      return ""
    }
    const adds = Array.isArray(ops.add) ? ops.add : ops.add ? [ops.add] : []
    const removes = Array.isArray(ops.remove) ? ops.remove : ops.remove ? [ops.remove] : []
    const replaces = Array.isArray(ops.replace) ? ops.replace : ops.replace ? [ops.replace] : []
    for (const r of removes) {
      const msg = this.remove(key, textOf(r, "target") || textOf(r))
      ;(msg.startsWith("已") ? result.applied : result.refused).push(msg)
    }
    for (const r of replaces) {
      if (!r || typeof r !== "object") { result.refused.push("replace 项格式错误"); continue }
      const item = r as any
      const target = textOf(item.target) || (typeof item === "string" ? item : "")
      const text = textOf(item.text) || textOf(item)
      const msg = this.replace(key, target, text)
      if (msg.startsWith("已")) {
        result.applied.push(msg)
      } else if (msg.startsWith("未找到")) {
        // 弱模型常把“新增”写成 replace；目标不存在时按 add 处理，避免整批不落地
        const added = this.add(key, text)
        ;(added.startsWith("已") ? result.applied : result.refused).push(added)
      } else {
        result.refused.push(msg)
      }
    }
    for (const a of adds) {
      const msg = this.add(key, textOf(a))
      ;(msg.startsWith("已") ? result.applied : result.refused).push(msg)
    }
    return result
  }

  archive(key: MemoryFileKey, text: string) {
    const t = normalizeText(text)
    if (!t) return
    const stamp = new Date().toISOString().replace(/[:.]/g, "-")
    const fp = path.join(this.archiveDir(), `${stamp}-${entryId(t)}.md`)
    fs.writeFileSync(fp, `<!-- archived: ${new Date().toISOString()} | file: ${MEMORY_FILES[key]} -->\n- ${t}\n`, "utf-8")
  }

  listArchive(limit = 50): { id: string; text: string; archivedAt: string; file: string }[] {
    let files: string[] = []
    try { files = fs.readdirSync(this.archiveDir()).filter((f) => f.endsWith(".md")).sort().reverse() } catch { return [] }
    const out: { id: string; text: string; archivedAt: string; file: string }[] = []
    for (const f of files.slice(0, limit)) {
      try {
        const raw = fs.readFileSync(path.join(this.archiveDir(), f), "utf-8")
        const meta = raw.match(/<!-- archived: (.*?) \| file: (.*?) -->/)
        const m = raw.match(/^\s*[-*+]\s+(.+)$/m)
        if (!m) continue
        out.push({ id: f.replace(/\.md$/, ""), text: normalizeText(m[1]), archivedAt: meta?.[1] || "", file: meta?.[2] || "" })
      } catch {}
    }
    return out
  }

  restoreArchive(id: string): string {
    const safe = path.basename(String(id || "")).replace(/\.md$/, "")
    if (!safe) return "缺少归档 id"
    const fp = path.join(this.archiveDir(), safe + ".md")
    let raw = ""
    try { raw = fs.readFileSync(fp, "utf-8") } catch { return "找不到该归档" }
    const meta = raw.match(/<!-- archived: (.*?) \| file: (.*?) -->/)
    const line = raw.match(/^\s*[-*+]\s+(.+)$/m)
    if (!line) return "归档内容为空"
    const file = String(meta?.[2] || "")
    const key = (Object.keys(MEMORY_FILES) as MemoryFileKey[]).find((k) => MEMORY_FILES[k] === file)
    if (!key) return "归档来源文件无法识别"
    return this.add(key, line[1])
  }

  readHistory(): HistoryEntry[] {
    const out: HistoryEntry[] = []
    try {
      const raw = fs.readFileSync(this.historyFile(), "utf-8")
      for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) continue
        try {
          const j = JSON.parse(line)
          if (typeof j.cursor === "number" && typeof j.content === "string") out.push(j)
        } catch {}
      }
    } catch {}
    return out
  }

  historySince(cursor: number): HistoryEntry[] {
    return this.readHistory().filter((e) => e.cursor > cursor)
  }

  appendHistory(content: string, sessionKey?: string, promptVisible = true): number {
    const history = this.readHistory()
    const cursor = (history.length ? history[history.length - 1].cursor : 0) + 1
    const entry: HistoryEntry = { cursor, timestamp: new Date().toISOString(), content: String(content || "").trim(), session_key: sessionKey, prompt_visible: promptVisible }
    if (!entry.content) return cursor - 1
    // 历史只追加、永久保留：不裁剪、不归档（归档只会产生重复副本）
    fs.appendFileSync(this.historyFile(), JSON.stringify(entry) + "\n", "utf-8")
    return cursor
  }

  /* ---------- 命中统计：经常提到的记忆越来越清楚（存储无限，强度累计） ---------- */
  private statsFile(): string {
    return path.join(this.root, ".mem-stats.json")
  }
  private loadStats(): Record<string, { hits: number; lastHit: number; strength: number }> {
    try { return JSON.parse(fs.readFileSync(this.statsFile(), "utf-8")) } catch { return {} }
  }
  private saveStats(stats: Record<string, { hits: number; lastHit: number; strength: number }>) {
    try { writeAtomic(this.statsFile(), JSON.stringify(stats)) } catch {}
  }
  private statKey(key: MemoryFileKey, id: string) { return `${key}:${id}` }
  statsOf(key: MemoryFileKey, id: string): { hits: number; lastHit: number; strength: number } {
    const s = this.loadStats()[this.statKey(key, id)]
    return { hits: s?.hits ?? 0, lastHit: s?.lastHit ?? 0, strength: s?.strength ?? 0 }
  }
  recordHit(key: MemoryFileKey, id: string) {
    const stats = this.loadStats()
    const k = this.statKey(key, id)
    const prev = stats[k] || { hits: 0, lastHit: 0, strength: 0 }
    stats[k] = {
      hits: prev.hits + 1,
      lastHit: Date.now(),
      strength: Math.min(1, prev.strength + 0.1),
    }
    this.saveStats(stats)
  }
  /* 按「相关度 × 频率 × 新鲜度」排序，取最该想起来的记忆条目。
     相关度用 IDF 加权覆盖：中文 2-gram 里「项目」「用户」这种词满库都是，
     普通 Jaccard 会让它们把真正提到「端口」「start-server」的条目挤下去。
     df 只按内容变更失效（bump），不是每次查询都重建。 */
  private rev = 0
  private idfCache: { rev: number; n: number; df: Map<string, number>; dfU: Map<string, number> } | null = null

  /** 记忆内容变了就作废缓存（add/replace/remove） */
  private bump() {
    this.rev++
    this.idfCache = null
  }

  private idfCorpus(): { n: number; df: Map<string, number>; dfU: Map<string, number> } {
    const hit = this.idfCache
    if (hit && hit.rev === this.rev) return hit
    const df = new Map<string, number>()
    const dfU = new Map<string, number>()
    let n = 0
    for (const key of Object.keys(MEMORY_FILES) as MemoryFileKey[]) {
      for (const e of this.entries(key)) {
        n++
        for (const g of new Set(bigramsOf(e.text))) df.set(g, (df.get(g) || 0) + 1)
        for (const g of new Set(unigramsOf(e.text))) dfU.set(g, (dfU.get(g) || 0) + 1)
      }
    }
    this.idfCache = { rev: this.rev, n, df, dfU }
    return { n, df, dfU }
  }

  /* 2-gram 全落空时，用「双字 + 稀有单字」再排一次：
    「唱歌」和「点歌」一个 bigram 都不共享，但都含稀有字「歌」。 */
  private rankByGrams(
    query: string,
    limit: number,
    allow: Set<MemoryFileKey> | null,
    fallback: boolean,
  ): { key: MemoryFileKey; id: string; text: string; score: number; cov: number; sim: number; shared: number }[] {
    const q = String(query || "").trim().toLowerCase()
    if (!q) return []
    const { n, df, dfU } = this.idfCorpus()
    const idf = (g: string) => {
      const d = df.has(g) ? (df.get(g) || 0) : (dfU.get(g) || 0)
      return Math.log(1 + n / (1 + d))
    }
    const isRareUnigram = (g: string) => g.length === 1 && (dfU.get(g) || 0) <= FALLBACK_UNIGRAM_MAX_DF
    const qg = new Set(bigramsOf(q))
    if (fallback) for (const ch of unigramsOf(q)) if (isRareUnigram(ch)) qg.add(ch)
    const qgList = [...qg]
    let qTotal = 0
    for (const g of qgList) qTotal += idf(g)
    const threshold = fallback ? MIN_COVERAGE_FALLBACK : MIN_COVERAGE
    const out: { key: MemoryFileKey; id: string; text: string; score: number; cov: number; sim: number; shared: number }[] = []
    for (const key of Object.keys(MEMORY_FILES) as MemoryFileKey[]) {
      if (allow && !allow.has(key)) continue
      for (const e of this.entries(key)) {
        const eg = new Set(bigramsOf(e.text))
        if (fallback) for (const ch of unigramsOf(e.text)) if (isRareUnigram(ch)) eg.add(ch)
        if (!eg.size || !qTotal) continue
        let hit = 0
        let shared = 0
        for (const g of qgList) if (eg.has(g)) { hit += idf(g); shared++ }
        if (!shared) continue
        const cov = hit / qTotal
        if (cov < threshold) continue
        const st = this.statsOf(key, e.id)
        const recency = st.lastHit ? Math.max(0, 1 - (Date.now() - st.lastHit) / (30 * 86400000)) * 0.3 : 0
        const union = qgList.length + eg.size - shared
        const jac = union ? shared / union : 0
        const score = cov * 3 + st.strength * 0.8 + Math.min(st.hits, 20) * 0.05 + recency
        out.push({ key, id: e.id, text: e.text, score: +score.toFixed(3), cov: +cov.toFixed(3), sim: +jac.toFixed(3), shared })
      }
    }
    return out.sort((a, b) => b.score - a.score).slice(0, Math.max(1, limit))
  }

  rankedEntries(
    query: string,
    limit = 8,
    onlyKeys?: MemoryFileKey[],
  ): { key: MemoryFileKey; id: string; text: string; score: number; cov: number; sim: number; shared: number }[] {
    const q = String(query || "").trim().toLowerCase()
    if (!q) return []
    // 只在指定文件里检索：否则先取 top-N 再过滤，会漏掉排在 core/soul 后面的 memory 条目。
    const allow = onlyKeys && onlyKeys.length ? new Set(onlyKeys) : null
    const primary = this.rankByGrams(q, limit, allow, false)
    if (primary.length) return primary
    return this.rankByGrams(q, limit, allow, true)
  }

  // 批量记命中：一轮只读写一次 stats 文件，避免每轮 8 次原子写。
  recordHits(items: { key: MemoryFileKey; id: string }[]) {
    if (!items.length) return
    const stats = this.loadStats()
    const now = Date.now()
    const seen = new Set<string>()
    let changed = false
    for (const it of items) {
      const k = this.statKey(it.key, it.id)
      if (seen.has(k)) continue
      seen.add(k)
      const prev = stats[k] || { hits: 0, lastHit: 0, strength: 0 }
      stats[k] = {
        hits: prev.hits + 1,
        lastHit: now,
        strength: Math.min(1, prev.strength + 0.1),
      }
      changed = true
    }
    if (changed) this.saveStats(stats)
  }
  // 按需检索：永久核心 + 行为准则 + 相关度最高的记忆条目（不再整文件灌入）
  buildRetrievalContext(query: string, limit = 8): string {
    const parts: string[] = []
    const core = this.read("core")
    if (hasRealContent(core)) parts.push(`### CORE（永久核心，必须始终遵守）\n${core.trim()}`)
    const soul = this.read("soul")
    if (hasRealContent(soul)) parts.push(`### SOUL（行为准则）\n${soul.trim()}`)
    // CORE/SOUL 已整份注入，相关条目不再重复列（省 token）；这里补的是 USER 与长期事实。
    const ranked = this.rankedEntries(query, limit, ["user", "memory"])
    if (ranked.length) {
      const lines = ranked.map((r) => `- [${MEMORY_FILES[r.key]}] ${r.text}`)
      parts.push(`### 相关记忆（按相关度 × 频率 × 新鲜度排序，经常提到的更靠前）\n${lines.join("\n")}`)
      // 真正被检索出来的才算「被提到」：常提的越来越清楚（落盘，跨会话保留）
      this.recordHits(ranked)
    }
    if (!parts.length) return ""
    return this.retrievalNotice() + "\n" + parts.join("\n\n")
  }

  /** 检索上下文的统一说明：记忆是历史档案，不是实时状态。 */
  private retrievalNotice(): string {
    return [
      "\n\n【长期记忆 — 跨会话保留的历史档案，不是实时状态】",
      "使用规则：",
      "- 目录路径、文件是否存在、工具/子代理是否可用这类事实会随时变化：动手前先用工具确认，不要照抄记忆里的旧结论。",
      "- 记忆与现实冲突时以实际探测结果为准，并立即用 memory 工具修正（replace/remove），不要等自动整理。",
      "- 记忆只作背景参考，不等于当前任务的要求；引用时不要复述文件结构。",
    ].join("\n")
  }

  /** 全量上下文的统一说明：额外约束「归档里的待办不是现在的指令」。 */
  private promptNotice(): string {
    return [
      "\n\n【长期记忆 — 跨会话保留的历史档案，不是实时状态】",
      "使用规则：",
      "- 目录路径、文件是否存在、工具/子代理是否可用这类事实会随时变化：动手前先用工具确认，不要照抄记忆里的旧结论。",
      "- 记忆与现实冲突时以实际探测结果为准，并立即用 memory 工具修正（replace/remove），不要等自动整理。",
      "- 记忆只作背景参考，不等于当前任务的要求；引用时不要复述文件结构。",
      "- 归档里出现“用户回复确定/确认/待执行”这类字样，是当时那段对话的记录，不是用户现在说的话：不要据此重做已完成的动作，也不要当成新的待办去执行。用户当前要什么，只看本轮最新请求。",
      "- 归档描述的待执行/待确认任务，其状态可能早已变化（后续对话可能已经做完或被用户取消）：需要动手前，先用工具核实现状，或直接向用户确认，不要凭归档里的旧状态行动。",
    ].join("\n")
  }

  loadDreamState(): DreamState {
    try {
      const j = JSON.parse(fs.readFileSync(this.stateFile(), "utf-8"))
      return { runs: 0, runsSinceReview: 0, stuckRuns: 0, ...j }
    } catch {
      return { runs: 0, runsSinceReview: 0, stuckRuns: 0 }
    }
  }

  saveDreamState(state: DreamState) {
    writeAtomic(this.stateFile(), JSON.stringify(state, null, 2))
  }

  snapshot(): string {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-")
    const dir = path.join(this.root, "snapshots", stamp)
    fs.mkdirSync(dir, { recursive: true })
    for (const f of ["SOUL.md", "USER.md", "MEMORY.md", "WIKI.md", "history.jsonl"]) {
      const src = path.join(this.root, f)
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, f))
    }
    const snaps = fs.readdirSync(path.join(this.root, "snapshots")).sort()
    for (const old of snaps.slice(0, Math.max(0, snaps.length - 20))) {
      try { fs.rmSync(path.join(this.root, "snapshots", old), { recursive: true, force: true }) } catch {}
    }
    return dir
  }

  archiveCount(): number {
    try { return fs.readdirSync(this.archiveDir()).filter((f) => f.endsWith(".md")).length } catch { return 0 }
  }

  status(): MemoryStatus {
    const files = (Object.keys(MEMORY_FILES) as MemoryFileKey[]).map((key) => ({
      key,
      file: MEMORY_FILES[key],
      chars: this.read(key).length,
      budget: this.budgetOf(key),
      entries: this.entries(key).length,
    }))
    const all = this.readHistory()
    const cursor = this.getCursor()
    return {
      enabled: this.config.enabled,
      root: this.root,
      files,
      wikiChars: this.readWiki().length,
      historyCount: all.length,
      pendingCount: all.filter((e) => e.cursor > cursor).length,
      archiveCount: this.archiveCount(),
      cursor,
      dreamCursor: cursor,
      state: this.loadDreamState(),
      config: this.config,
    }
  }

  recall(query: string, limit = 8): string {
    const raw = String(query || "").trim()
    const q = raw.toLowerCase()
    const hits: string[] = []
    const hitIds: { key: MemoryFileKey; id: string }[] = []
    if (q) {
      // 1) 精确子串：最可信，先给（文件式长期记忆，命中即强化）
      for (const key of Object.keys(MEMORY_FILES) as MemoryFileKey[]) {
        for (const e of this.entries(key)) {
          if (!e.text.toLowerCase().includes(q)) continue
          hitIds.push({ key, id: e.id })
          hits.push(`[${MEMORY_FILES[key]}] ${e.text}`)
          if (hits.length >= limit) break
        }
        if (hits.length >= limit) break
      }
      // 2) 历史归档
      if (hits.length < limit) {
        for (const e of this.readHistory().filter((h) => h.content.toLowerCase().includes(q)).slice(-limit)) {
          hits.push(`[history ${e.timestamp.slice(0, 10)}] ${e.content.slice(0, 400)}`)
          if (hits.length >= limit) break
        }
      }
      // 3) 已删除记忆归档
      if (hits.length < limit) {
        for (const a of this.listArchive(200)) {
          if (!a.text.toLowerCase().includes(q)) continue
          hits.push(`[archive ${a.archivedAt.slice(0, 10)} · ${a.file}] ${a.text}`)
          if (hits.length >= limit) break
        }
      }
      // 4) 字面一个都没撞上时，用 2-gram 相关度兜底：换个说法也找得到（零 token）
      if (!hits.length && raw.length >= 2) {
        for (const r of this.rankedEntries(raw, limit)) {
          hitIds.push({ key: r.key, id: r.id })
          hits.push(`[${MEMORY_FILES[r.key]} · 相关] ${r.text}`)
        }
      }
      // 一轮只写一次 stats
      this.recordHits(hitIds)
    }
    return hits.length ? hits.slice(0, limit).join("\n\n") : `没有找到与「${raw}」相关的历史记忆`
  }

  // query 可选：有查询时 MEMORY 只注入相关度最高的条目（token 有界，记忆再长也不涨）；
  // 无查询时保留全量（子代理等需要完整背景的场景）。
  buildPromptContext(query = ""): string {
    if (!this.config.enabled) return ""
    const parts: string[] = []
    const core = this.read("core")
    if (hasRealContent(core)) parts.push(`### CORE（永久核心，必须始终遵守）\n${core.trim()}`)
    const soul = this.read("soul")
    if (hasRealContent(soul)) parts.push(`### SOUL（行为准则）\n${soul.trim()}`)
    const user = this.read("user")
    if (hasRealContent(user)) parts.push(`### USER（用户画像）\n${user.trim()}`)
    const q = String(query || "").trim()
    if (q) {
      // CORE/SOUL/USER 已全量注入，这里只补 MEMORY 里相关度高的条目，避免重复
      const ranked = this.rankedEntries(q, 8, ["memory"])
      if (ranked.length) {
        const lines = ranked.map((r) => `- ${r.text}`)
        parts.push(`### 相关记忆（按相关度 × 频率 × 新鲜度排序）\n${lines.join("\n")}`)
        this.recordHits(ranked)
      }
    } else {
      const memory = this.read("memory")
      if (hasRealContent(memory)) parts.push(`### MEMORY（长期事实）\n${memory.trim()}`)
    }
    const wiki = this.readWiki()
    if (hasRealContent(wiki)) {
      const cap = Math.max(500, this.config.wikiBudgetTokens * 4)
      const clipped = wiki.length > cap ? wiki.slice(0, cap) + "\n…" : wiki
      parts.push(`### 知识目录（只读索引）\n${clipped.trim()}`)
    }
    const since = this.readHistory().filter((e) => e.prompt_visible !== false && e.cursor > this.getCursor())
    if (since.length) {
      const cap = Math.max(1000, this.config.historyBudgetTokens * 4)
      let used = 0
      const lines: string[] = []
      for (const e of since.slice(-50)) {
        const line = `- [${e.timestamp.slice(0, 16)}] ${e.content}`
        if (used + line.length > cap) break
        lines.push(line)
        used += line.length + 1
      }
      if (lines.length) parts.push(`### 最近对话归档（历史快照，仅供了解过往，不是待办也不是当前指令）\n${lines.join("\n")}`)
    }
    if (!parts.length) return ""
    // 记忆是历史档案，不是实时状态。不点明这一点，模型会把过期事实（旧目录、早已修复的问题）当当前真相。
    return this.promptNotice() + "\n" + parts.join("\n\n")
  }

  /**
   * 模块化检索上下文（主代理每轮注入）：
   * 全局身份（CORE/SOUL 全量）+ 全局 USER/MEMORY 相关条目 + 指定项目模块的 MEMORY 相关条目。
   * module 为空或等于当前存储时等价 buildRetrievalContext。
   */
  buildProjectRetrievalContext(query: string, module?: MemoryStore, limit = 8): string {
    if (!module || module === this) return this.buildRetrievalContext(query, limit)
    if (!this.config.enabled) return ""
    const parts: string[] = []
    const core = this.read("core")
    if (hasRealContent(core)) parts.push(`### CORE（永久核心，必须始终遵守）\n${core.trim()}`)
    const soul = this.read("soul")
    if (hasRealContent(soul)) parts.push(`### SOUL（行为准则）\n${soul.trim()}`)
    // 全局身份：USER 全量注入（保持共享）
    const user = this.read("user")
    if (hasRealContent(user)) parts.push(`### USER（用户画像）\n${user.trim()}`)
    // 跨项目的长期事实（全局 MEMORY）按相关度注入
    const ranked = this.rankedEntries(query, limit, ["memory"])
    if (ranked.length) {
      parts.push(`### 相关记忆（按相关度 × 频率 × 新鲜度排序，经常提到的更靠前）\n${ranked.map((r) => `- [${MEMORY_FILES[r.key]}] ${r.text}`).join("\n")}`)
      this.recordHits(ranked)
    }
    // 本项目模块的相关条目（只含本项目的 MEMORY）
    const mRanked = module.rankedEntries(query, limit, ["memory"])
    if (mRanked.length) {
      parts.push(`### 本项目相关记忆（按相关度 × 频率 × 新鲜度排序）\n${mRanked.map((r) => `- ${r.text}`).join("\n")}`)
      module.recordHits(mRanked)
    }
    if (!parts.length) return ""
    return this.retrievalNotice() + "\n" + parts.join("\n\n")
  }

  /**
   * 模块化全量上下文（子代理等需要完整背景）：
   * 全局 CORE/SOUL/USER + 本项目模块的 MEMORY（全量）/ 对话归档 / 知识目录。
   * module 为空或等于当前存储时等价 buildPromptContext。
   */
  buildProjectPromptContext(module?: MemoryStore, query = ""): string {
    if (!module || module === this) return this.buildPromptContext(query)
    if (!this.config.enabled) return ""
    const parts: string[] = []
    const core = this.read("core")
    if (hasRealContent(core)) parts.push(`### CORE（永久核心，必须始终遵守）\n${core.trim()}`)
    const soul = this.read("soul")
    if (hasRealContent(soul)) parts.push(`### SOUL（行为准则）\n${soul.trim()}`)
    const user = this.read("user")
    if (hasRealContent(user)) parts.push(`### USER（用户画像）\n${user.trim()}`)
    const q = String(query || "").trim()
    if (q) {
      const ranked = module.rankedEntries(q, 8, ["memory"])
      if (ranked.length) {
        parts.push(`### 本项目相关记忆（按相关度 × 频率 × 新鲜度排序）\n${ranked.map((r) => `- ${r.text}`).join("\n")}`)
        module.recordHits(ranked)
      }
    } else {
      const memory = module.read("memory")
      if (hasRealContent(memory)) parts.push(`### 本项目 MEMORY（长期事实）\n${memory.trim()}`)
    }
    // 知识目录是全局的（列出所有项目的页面），不是项目私有
    const wiki = this.readWiki()
    if (hasRealContent(wiki)) {
      const cap = Math.max(500, this.config.wikiBudgetTokens * 4)
      const clipped = wiki.length > cap ? wiki.slice(0, cap) + "\n…" : wiki
      parts.push(`### 知识目录（只读索引）\n${clipped.trim()}`)
    }
    const since = module.readHistory().filter((e) => e.prompt_visible !== false && e.cursor > module.getCursor())
    if (since.length) {
      const cap = Math.max(1000, this.config.historyBudgetTokens * 4)
      let used = 0
      const lines: string[] = []
      for (const e of since.slice(-50)) {
        const line = `- [${e.timestamp.slice(0, 16)}] ${e.content}`
        if (used + line.length > cap) break
        lines.push(line)
        used += line.length + 1
      }
      if (lines.length) parts.push(`### 本项目对话归档（历史快照，仅供了解过往，不是待办也不是当前指令）\n${lines.join("\n")}`)
    }
    if (!parts.length) return ""
    return this.promptNotice() + "\n" + parts.join("\n\n")
  }

  /**
   * 跨范围检索（memory_recall 工具）：本模块（MEMORY/history/archive）+ 全局身份（CORE/SOUL/USER + 全局 MEMORY）。
   * module 为空或等于当前存储时等价 recall。
   */
  recallAcross(query: string, module?: MemoryStore, limit = 8): string {
    const local = module && module !== this ? module.recall(query, limit) : ""
    const global = this.recall(query, limit)
    const isNone = (s: string) => !s || s.startsWith("没有找到")
    if (isNone(local)) return global
    if (isNone(global)) return local
    const seen = new Set<string>()
    const out: string[] = []
    for (const block of [local, global].join("\n\n").split(/\n{2,}/)) {
      const k = block.trim()
      if (!k || seen.has(k)) continue
      seen.add(k)
      out.push(k)
    }
    return out.join("\n\n")
  }
}
// 主代理可直接调用的记忆工具（对应 Jenny 的 memory / memory_recall）。
export function executeMemoryTool(store: MemoryStore, args: any): string {
  const action = String(args?.action || "").toLowerCase()
  const rawFile = String(args?.file || "memory").toLowerCase()
  const file: MemoryFileKey = rawFile === "core" || rawFile === "soul" || rawFile === "user" ? (rawFile as MemoryFileKey) : "memory"
  const texts: string[] = Array.isArray(args?.texts) ? args.texts.map(String) : args?.text ? [String(args.text)] : []
  if (file === "core" && (action === "replace" || action === "remove")) {
    return "CORE 是永久核心，只能新增；修改或删除请在记忆管理页手动操作"
  }
  if (action === "list") {
    const keys: MemoryFileKey[] = args?.file ? [file] : ["core", "user", "memory", "soul"]
    return keys.map((k) => `## ${MEMORY_FILES[k]}（${store.entries(k).length} 条）\n${store.read(k).trim()}`).join("\n\n")
  }
  if (action === "add") {
    if (!texts.length) return "缺少 text"
    return texts.map((t) => store.add(file, t)).join("\n")
  }
  if (action === "replace") {
    if (!args?.target || !args?.text) return "缺少 target 或 text"
    return store.replace(file, String(args.target), String(args.text))
  }
  if (action === "remove") {
    if (!args?.target) return "缺少 target"
    return store.remove(file, String(args.target))
  }
  return "action 只支持 add / replace / remove / list"
}


export function executeMemoryRecall(store: MemoryStore, args: any): string {
  return store.recall(String(args?.query || ""), Math.min(20, Math.max(1, Number(args?.limit) || 8)))
}

export interface MemoryModuleInfo {
  id: string
  root: string
  name: string
  memoryChars: number
  memoryEntries: number
  historyCount: number
  pendingCount: number
  archiveCount: number
  lastRunAt?: string
}

/**
 * 模块化记忆管理：一个项目一个模块。
 * 全局身份（CORE/SOUL/USER + 跨项目 MEMORY/history/WIKI）由全局 MemoryStore 持有；
 * 每个项目在 <baseDir>/projects/<项目id>/ 下独立维护自己的 MEMORY / history / archive / dream 状态。
 */
export class MemoryModuleManager {
  private baseDir: string
  private globalStore: MemoryStore
  private cache = new Map<string, MemoryStore>()

  constructor(baseDir: string, globalStore: MemoryStore) {
    this.baseDir = baseDir
    this.globalStore = globalStore
  }

  /** 项目 id 清洗：只留安全字符避免拼路径；空 → 全局。 */
  static projectId(projectId?: string): string {
    return String(projectId || "").replace(/[\\/:*?"<>|]/g, "").trim()
  }

  moduleRoot(projectId?: string): string {
    const id = MemoryModuleManager.projectId(projectId)
    return id ? path.join(this.baseDir, "projects", id) : this.baseDir
  }

  /** 取指定项目的模块存储（惰性建）；空/无项目 → 全局存储。 */
  store(projectId?: string): MemoryStore {
    const id = MemoryModuleManager.projectId(projectId)
    if (!id) return this.globalStore
    let s = this.cache.get(id)
    if (!s) {
      s = new MemoryStore(this.moduleRoot(id), this.globalStore.config, { module: true })
      this.cache.set(id, s)
    }
    return s
  }

  /** 是否已有该项目的模块（不触发建目录）。 */
  has(projectId?: string): boolean {
    const id = MemoryModuleManager.projectId(projectId)
    if (!id) return true
    return this.cache.has(id) || fs.existsSync(path.join(this.baseDir, "projects", id))
  }

  /** 列出所有项目模块。 */
  list(): MemoryModuleInfo[] {
    const dir = path.join(this.baseDir, "projects")
    const out: MemoryModuleInfo[] = []
    if (!fs.existsSync(dir)) return out
    for (const name of fs.readdirSync(dir).sort()) {
      if (name.startsWith(".")) continue
      const full = path.join(dir, name)
      try { if (!fs.statSync(full).isDirectory()) continue } catch { continue }
      const s = this.store(name)
      const st = s.status()
      out.push({
        id: name,
        root: full,
        name,
        memoryChars: s.read("memory").length,
        memoryEntries: s.entries("memory").length,
        historyCount: st.historyCount,
        pendingCount: st.pendingCount,
        archiveCount: st.archiveCount,
        lastRunAt: st.state?.lastRunAt,
      })
    }
    return out
  }
}
