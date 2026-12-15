// 第二层：Dream —— 定期把 history.jsonl 里的增量归档整理进 SOUL / USER / MEMORY。
// 复刻 Jenny：批量 20 条、单条截断 500、cursor 只在干净落地时前进、写前快照、
// 预算超限拒写、每 N 次跑一次 review 瘦身。
import * as fs from "fs"
import * as path from "path"
import { MemoryStore, MEMORY_FILES, parseMemoryEntries, type MemoryFileKey } from "./memory"
import { dreamPrompt, reviewPrompt } from "./prompts"
import type { ChatFn } from "./consolidator"

export interface DreamConfig {
  batchSize: number
  maxEntryChars: number
  intervalH: number
  reviewEveryRuns: number
}

const DEFAULT_CONFIG: DreamConfig = {
  batchSize: 20,
  maxEntryChars: 1500,
  intervalH: 2,
  reviewEveryRuns: 12,
}

export interface DreamDeps {
  store: MemoryStore
  model: string
  chat: ChatFn
  log?: (msg: string) => void
  config?: Partial<DreamConfig>
  /** 外部闸门：返回 true 就跳过这轮整理（例如元正被测试，别往长期记忆里塞试探性内容） */
  gate?: () => boolean
}

export interface DreamResult {
  status: "ok" | "skipped" | "noop" | "error" | "busy"
  message: string
  processed?: number
  applied?: string[]
  refused?: string[]
  reviewed?: boolean
}

function extractJson(text: string): any {
  const raw = String(text || "").replace(/^```[a-zA-Z0-9_-]*\n?/, "").replace(/```\s*$/, "").trim()
  const start = raw.indexOf("{")
  const end = raw.lastIndexOf("}")
  if (start === -1 || end <= start) throw new Error("没有找到 JSON 对象")
  return JSON.parse(raw.slice(start, end + 1))
}

function applyArk(store: MemoryStore, key: MemoryFileKey, ops: any): { applied: string[]; refused: string[] } {
  if (!ops || typeof ops !== "object") return { applied: [], refused: [] }
  return store.applyOps(key, ops)
}

export class DreamEngine {
  private deps: DreamDeps
  private config: DreamConfig
  private running = false
  private timer: any = null
  private kickoff: any = null

  constructor(deps: DreamDeps) {
    this.deps = deps
    this.config = {
      ...DEFAULT_CONFIG,
      ...(deps.config || {}),
      intervalH: deps.store.config.intervalH,
      reviewEveryRuns: deps.store.config.reviewEveryRuns,
    }
  }

  configure(config?: Partial<DreamConfig>) {
    this.config = {
      ...DEFAULT_CONFIG,
      ...(config || {}),
      intervalH: this.deps.store.config.intervalH,
      reviewEveryRuns: this.deps.store.config.reviewEveryRuns,
    }
  }

  setModel(model: string) {
    this.deps.model = model
  }

  private log(msg: string) {
    this.deps.log?.(msg)
    try { fs.appendFileSync(path.join(this.deps.store.root, "dream.log"), `[${new Date().toISOString()}] ${msg}\n`, "utf-8") } catch {}
  }

  start() {
    if (this.timer) return
    this.kickoff = setTimeout(() => { this.run().catch((e) => this.log(`[Memory] Dream 启动失败: ${e?.message || e}`)) }, 90000)
    this.timer = setInterval(() => { this.run().catch((e) => this.log(`[Memory] Dream 定时失败: ${e?.message || e}`)) }, 10 * 60 * 1000)
    this.kickoff?.unref?.()
    this.timer?.unref?.()
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    if (this.kickoff) clearTimeout(this.kickoff)
    this.timer = null
    this.kickoff = null
  }

  isRunning(): boolean {
    return this.running
  }

  async run(force = false): Promise<DreamResult> {
    const store = this.deps.store
    if (!store.config.enabled) return { status: "skipped", message: "长期记忆已关闭" }
    if (this.running) return { status: "busy", message: "Dream 正在运行" }
    const state = store.loadDreamState()
    // 闸门：元意识到自己正在被试时，试探性的话不算长期事实，别写进记忆
    if (this.deps.gate && this.deps.gate()) {
      return { status: "skipped", message: "这会儿像在被试，先不整理长期记忆" }
    }
    const since = store.historySince(store.getCursor()).filter((e) => e.prompt_visible !== false)
    if (!since.length) return { status: "noop", message: "没有新的对话归档" }
    if (!force && state.lastRunAt) {
      const elapsedH = (Date.now() - new Date(state.lastRunAt).getTime()) / 3600000
      if (elapsedH < this.config.intervalH) {
        return { status: "skipped", message: `距上次整理 ${elapsedH.toFixed(1)}h，未到 ${this.config.intervalH}h` }
      }
    }

    this.running = true
    try {
      const batch = since.slice(0, this.config.batchSize)
      const lastCursor = batch[batch.length - 1].cursor
      store.snapshot()
      const historyText = batch.map((e) => {
        const text = e.content.length > this.config.maxEntryChars
          ? e.content.slice(0, this.config.maxEntryChars) + "…"
          : e.content
        return `[cursor ${e.cursor} | ${e.timestamp.slice(0, 16)} | session ${e.session_key || "?"}]\n${text}`
      }).join("\n\n")

      let reviewed = false
      if (!force && state.runsSinceReview >= this.config.reviewEveryRuns) {
        try {
          reviewed = await this.review()
          if (reviewed) {
            state.runsSinceReview = 0
            state.lastReviewAt = new Date().toISOString()
          }
        } catch (e: any) {
          this.log(`[Memory] Review 失败: ${e?.message || e}`)
        }
      }

      let parsed: any
      try {
        const resp = await this.deps.chat(this.deps.model, [
          { role: "system", content: dreamPrompt(store.budgetGauge()) },
          { role: "user", content: `新增对话归档（${batch.length} 条）：\n\n${historyText}` },
        ])
        parsed = extractJson(resp?.content || "")
      } catch (e: any) {
        state.stuckRuns = (state.stuckRuns || 0) + 1
        state.lastStatus = `parse/chat failed: ${e?.message || e}`
        store.saveDreamState(state)
        this.log(`[Memory] Dream 未能落地（cursor 保持 ${store.getCursor()}）: ${e?.message || e}`)
        return { status: "error", message: `整理失败，下轮重试: ${e?.message || e}` }
      }

      const applied: string[] = []
      const refused: string[] = []
      let appliedOther = 0
      let refusedOther = 0
      for (const key of ["core", "user", "memory", "soul"] as const) {
        const ops = key === "core" ? { add: parsed?.core?.add } : parsed?.[key]
        const r = applyArk(store, key, ops)
        applied.push(...r.applied.map((x) => `${MEMORY_FILES[key]}: ${x}`))
        refused.push(...r.refused.map((x) => `${MEMORY_FILES[key]}: ${x}`))
        if (key === "core") continue
        appliedOther += r.applied.length
        refusedOther += r.refused.length
      }

      let advanced = true
      if (refusedOther > 0 && appliedOther === 0) {
        advanced = false
        state.stuckRuns = (state.stuckRuns || 0) + 1
        state.lastStatus = `budget refused: ${refused.slice(0, 3).join(" | ")}`
      }
      if (advanced) {
        store.setCursor(lastCursor)
        state.runs = (state.runs || 0) + 1
        state.runsSinceReview = (state.runsSinceReview || 0) + 1
        state.stuckRuns = 0
        state.lastRunAt = new Date().toISOString()
        state.lastStatus = `ok: +${applied.length}${refused.length ? ` / refused ${refused.length}` : ""}`
        store.saveDreamState(state)
        this.log(`[Memory] Dream 完成：处理 ${batch.length} 条，写入 ${applied.length} 条${refused.length ? `，拒写 ${refused.length} 条（预算）` : ""}`)
      } else {
        store.saveDreamState(state)
        this.log(`[Memory] Dream 全部被预算拒绝，cursor 保持 ${store.getCursor()}`)
      }

      return {
        status: advanced ? "ok" : "error",
        message: advanced ? `整理完成：${batch.length} 条归档，写入 ${applied.length} 条` : "条目未能落地（未找到目标或超出预算），下轮重试",
        processed: batch.length,
        applied,
        refused,
        reviewed,
      }
    } finally {
      this.running = false
    }
  }

  private async review(): Promise<boolean> {
    const store = this.deps.store
    const old: Record<"soul" | "user" | "memory", string> = {
      soul: store.read("soul"),
      user: store.read("user"),
      memory: store.read("memory"),
    }
    const core = store.read("core")
    const resp = await this.deps.chat(this.deps.model, [
      { role: "system", content: reviewPrompt() },
      { role: "user", content: `CORE（只读，不得修改）:\n${core}\n\nUSER:\n${old.user}\n\nMEMORY:\n${old.memory}\n\nSOUL:\n${old.soul}` },
    ])
    const j = extractJson(resp?.content || "")
    let changed = false
    for (const key of ["user", "memory"] as const) {
      const next = typeof j?.[key] === "string" ? j[key].trim() : ""
      if (!next || !next.includes("- ")) continue
      if (next.length >= old[key].length) continue
      const nextIds = new Set(parseMemoryEntries(next).map((e) => e.id))
      for (const e of parseMemoryEntries(old[key])) {
        if (!nextIds.has(e.id)) store.archive(key, e.text)
      }
      store.write(key, next + "\n")
      changed = true
    }
    if (typeof j?.soul === "string" && j.soul.trim() && j.soul.trim().length < old.soul.length) {
      store.write("soul", j.soul.trim() + "\n")
      changed = true
    }
    if (changed) this.log("[Memory] Review 完成：已合并重复并删除过期条目")
    return changed
  }
}
