// 单入口任务工具：把「多步操作」编译成一段程序，之后本地回放。
//
// 为什么需要它：让模型一步步点，每一步都要一次往返 + 一段结果留在上下文里，
// 成本随步数平方增长。这里把「怎么操作」编译一次存到磁盘，执行时模型不参与，
// 回传只有一行摘要；细节全部落在 runs/*.json，需要时再读。
//
// 程序格式（macros/<name>.json）：
//   { name, kind, version, defaults, steps, createdAt, updatedAt, runs }
// steps 里的参数支持 $var 占位，运行时的 args 覆盖 defaults。

import * as fs from "fs"
import * as path from "path"
import type { KernelTool, KernelToolContext } from "../../../core/tools/src/kernel-tools"

export interface ProgramToolOptions {
  /** 底层 computer 工具，所有实际动作都走它 */
  computer: KernelTool
  dataDir: string
  readonly?: boolean
}

interface Program {
  name: string
  kind: "sheet-build" | "steps"
  version: number
  defaults: Record<string, any>
  steps: Array<Record<string, any>>
  createdAt: string
  updatedAt: string
  runs: number
  lastScore?: number
  lastOk?: boolean
  lastAt?: string
  /** 上一轮自己建的工作簿名：下一轮开始时关掉它，避免标签页堆积 */
  lastBook?: string
}

interface StepLog {
  op: string
  action?: string
  ms: number
  ok: boolean
  out: string
}

const MAX_OUT = 2000
const MIN_SCORE = 90

/** 预置程序：不用编译，直接 run，参数覆盖即可 */
export const TEMPLATES: Record<string, { preset: string; note: string }> = {
  "wps-report": { preset: "report", note: "交付报表：表头底色 + 斑马纹 + 全框线（默认推荐）" },
  "wps-three-line": { preset: "threeLine", note: "三线表（学术/简洁）" },
  "wps-grid": { preset: "grid", note: "全框线（逐格核对）" },
  "wps-zebra": { preset: "zebra", note: "斑马纹（行数多时用）" },
}

/** 没被替换掉的 $var：当作"没传"，不要原样丢给下层（那会变成非法参数） */
function unresolved(v: any): boolean {
  return typeof v === "string" && /^\$[A-Za-z0-9_]+$/.test(v)
}

function stripUnresolved(obj: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(obj || {})) {
    if (unresolved(v)) continue
    out[k] = v
  }
  return out
}

function nowISO(): string {
  return new Date().toISOString()
}

function stamp(): string {
  return nowISO().replace(/[:.]/g, "-").replace("T", "_").replace("Z", "")
}

function safeName(name: string): string {
  return String(name || "task").trim().replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 60) || "task"
}

/** 从体检文本里取分数与待修项 */
export function parseAudit(text: string): { score: number; fail: number; verdict: string } {
  const s = /分数\s*(\d+)\s*\/\s*100/.exec(text)
  const f = /(\d+)\s*项待修/.exec(text)
  const v = /·\s*(good|ok|bad)\b/.exec(text)
  return {
    score: s ? Number(s[1]) : -1,
    fail: f ? Number(f[1]) : -1,
    verdict: v ? v[1] : "",
  }
}

/** 把 $var 换成实际参数；没有对应参数就保留原样（运行时会报缺参） */
export function fill(value: any, vars: Record<string, any>): any {
  if (typeof value === "string") {
    const m = /^\$([A-Za-z0-9_]+)$/.exec(value)
    // 缺参时保留原样，别悄悄变成 undefined（那会变成"参数没传但也不报错"）
    if (m) return m[1] in vars ? vars[m[1]] : value
    return value.replace(/\$([A-Za-z0-9_]+)/g, (all, k) => (k in vars ? String(vars[k]) : all))
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, vars))
  if (value && typeof value === "object") {
    const out: Record<string, any> = {}
    for (const [k, v] of Object.entries(value)) out[k] = fill(v, vars)
    return out
  }
  return value
}

/** 默认程序：建表 → 体检 →（不够分）修复 → 再体检 */
function sheetProgram(name: string, defaults: Record<string, any>): Program {
  const t = nowISO()
  return {
    name,
    kind: "sheet-build",
    version: 1,
    defaults: { preset: "threeLine", ...defaults },
    steps: [
      { op: "call", action: "table", args: { app: "excel", new: true, preset: "$preset", spec: "$spec", rows: "$rows", closeBook: "$closeBook" } },
      { op: "audit", min: MIN_SCORE, fix: true, preset: "$preset", spec: "$spec", range: "$range" },
    ],
    createdAt: t,
    updatedAt: t,
    runs: 0,
  }
}

export function programTool(options: ProgramToolOptions): KernelTool {
  const dataDir = options.dataDir || process.env.YUAN_DATA_DIR || path.join(process.cwd(), "data")
  const macroDir = path.join(dataDir, "computer", "macros")
  const runDir = path.join(dataDir, "computer", "runs")

  function ensureDirs() {
    fs.mkdirSync(macroDir, { recursive: true })
    fs.mkdirSync(runDir, { recursive: true })
  }

  function programPath(name: string): string {
    return path.join(macroDir, `${safeName(name)}.json`)
  }

  function load(name: string): Program | null {
    try {
      const raw = fs.readFileSync(programPath(name), "utf8")
      const p = JSON.parse(raw)
      if (!p || !Array.isArray(p.steps)) return null
      return p as Program
    } catch {
      return null
    }
  }

  function save(p: Program) {
    ensureDirs()
    p.updatedAt = nowISO()
    fs.writeFileSync(programPath(p.name), JSON.stringify(p, null, 2), "utf8")
  }

  function writeRun(name: string, payload: any): string {
    ensureDirs()
    const file = path.join(runDir, `${stamp()}-${safeName(name)}.json`)
    fs.writeFileSync(file, JSON.stringify(payload, null, 2), "utf8")
    return path.relative(dataDir, file).replace(/\\/g, "/")
  }

  async function call(action: string, args: Record<string, any>, ctx: KernelToolContext): Promise<string> {
    return String(await options.computer.execute({ action, ...args }, ctx))
  }

  function oneLine(s: string): string {
    return String(s || "").replace(/\s+/g, " ").trim()
  }

  /** 执行一段程序。返回一行摘要，细节落盘 */
  async function runProgram(p: Program, runArgs: Record<string, any>, ctx: KernelToolContext): Promise<string> {
    const t0 = Date.now()
    const vars = { ...p.defaults, ...runArgs }
    if (p.lastBook && !("closeBook" in vars)) vars.closeBook = p.lastBook
    const logs: StepLog[] = []
    let score = -1
    let fail = -1
    let verdict = ""
    let lastOut = ""

    const record = (op: string, started: number, ok: boolean, out: string, action?: string) => {
      logs.push({ op, action, ms: Date.now() - started, ok, out: String(out).slice(0, MAX_OUT) })
    }

    for (const raw of p.steps) {
      const step = fill(raw, vars)
      const started = Date.now()
      const op = String(step.op || "")

      try {
        if (op === "call") {
          const action = String(step.action || "")
          if (!action) {
            record(op, started, false, "缺少 action")
            return finish(false, "E_PROGRAM", "step 缺少 action")
          }
          const out = await call(action, stripUnresolved(step.args || {}), ctx)
          lastOut = out
          if (action === "table") {
            const bm = /book=([^\s｜]+)/.exec(out)
            if (bm) p.lastBook = bm[1]
          }
          const ok = !/^(错误|失败)/.test(out.trim())
          record(op, started, ok, out, action)
          if (!ok) return finish(false, "E_STEP", `${action} 失败`)
          continue
        }

        if (op === "audit") {
          const range = unresolved(step.range) ? undefined : step.range
          const preset = unresolved(step.preset) ? vars.preset || "threeLine" : step.preset
          const spec = unresolved(step.spec) ? vars.spec : step.spec
          const auditArgs: Record<string, any> = { preset }
          if (range) auditArgs.range = range
          if (spec) auditArgs.spec = spec
          let out = await call("table_audit", auditArgs, ctx)
          let a = parseAudit(out)
          record(op, started, a.score >= 0, out, "table_audit")

          // 读不到分数就是失败，不能当成"通过"（假成功比失败更糟）
          if (a.score < 0) return finish(false, "E_AUDIT_READ", oneLine(out).slice(0, 120))

          if (a.score < Number(step.min || MIN_SCORE) && step.fix !== false) {
            const t1 = Date.now()
            const fixOut = await call("table_fix", auditArgs, ctx)
            record("fix", t1, true, fixOut, "table_fix")
            out = await call("table_audit", auditArgs, ctx)
            a = parseAudit(out)
            record("audit", Date.now(), a.score >= 0, out, "table_audit")
          }

          score = a.score
          fail = a.fail
          verdict = a.verdict
          lastOut = out
          if (score >= 0 && score < Number(step.min || MIN_SCORE)) {
            return finish(false, "E_AUDIT", `score=${score} fail=${fail}`)
          }
          continue
        }

        if (op === "look") {
          const out = await call("table_look", { range: step.range || vars.range, preset: step.preset || vars.preset, spec: step.spec || vars.spec }, ctx)
          record(op, started, true, out, "table_look")
          lastOut = out
          continue
        }

        record(op, started, false, `未知 op: ${op}`)
        return finish(false, "E_OP", `未知 op ${op}`)
      } catch (e: any) {
        // 下层抛异常（比如 COM 读不到）也要变成一行失败，不能把整个任务炸掉
        record(op, started, false, String(e?.message || e))
        return finish(false, "E_EXC", oneLine(String(e?.message || e)).slice(0, 120))
      }
    }

    return finish(true, "", "")

    function finish(ok: boolean, code: string, detail: string): string {
      const ms = Date.now() - t0
      p.runs = (p.runs || 0) + 1
      p.lastScore = score
      p.lastOk = ok
      p.lastAt = nowISO()
      save(p)

      const ref = writeRun(p.name, {
        name: p.name,
        version: p.version,
        ok,
        code: code || undefined,
        detail: detail || undefined,
        score,
        fail,
        verdict,
        args: runArgs,
        ms,
        steps: logs,
        at: nowISO(),
      })

      if (ok) {
        const extra = score >= 0 ? ` score=${score}${fail >= 0 ? ` fail=${fail}` : ""}` : ""
        return `ok ${p.name}${extra} t=${(ms / 1000).toFixed(1)}s ref=${ref}`
      }
      // 失败只回「能改变决定的三样」：错误码、哪一步、细节；其余在 ref 里
      const badStep = logs.findIndex((l) => !l.ok)
      return `E_${code.replace(/^E_/, "")} ${p.name} step=${badStep + 1} ${oneLine(detail).slice(0, 120)} ref=${ref}`
    }
  }

  return {
    name: "program",
    description:
      "Compile once, then replay a multi-step desktop task locally (build a table, apply a layout, verify it). " +
      "One call does the whole thing and returns a single line; details go to a run file. " +
      "do=compile builds the program from args (after that no model is needed), do=run executes it, " +
      "do=status shows the last run, do=list lists programs, do=look returns a 1:1 image of the table, " +
      "do=repair merges a patch into the program. " +
      "Built-in templates can be run directly without compile: wps-report (header fill + zebra + grid, use this by default), " +
      "wps-three-line, wps-grid, wps-zebra. " +
      "score=100 means done — do not re-check or judge how it looks. " +
      "Prefer this over calling computer table/table_audit/table_fix step by step.",
    parameters: {
      type: "object",
      properties: {
        do: { type: "string", description: "compile | run | status | list | look | repair" },
        name: { type: "string", description: "程序名或模板名，默认 wps-report" },
        args: {
          type: "object",
          description: "运行参数：rows / preset / spec / range。模板直接 run 时传 rows 即可。",
        },
        patch: { type: "object", description: "repair 用：合并进程序的字段（defaults / steps / kind）" },
      },
      required: ["do"],
    },
    async execute(args, ctx) {
      const action = String(args.do || "run")
      const name = safeName(String(args.name || "wps-report"))
      const runArgs = args.args && typeof args.args === "object" ? args.args : {}

      if (action === "list") {
        ensureDirs()
        const files = fs.readdirSync(macroDir).filter((f) => f.endsWith(".json"))
        const saved = files.map((f) => {
          const p = load(f.replace(/\.json$/, ""))
          if (!p) return `${f} (unreadable)`
          return `${p.name} v${p.version} runs=${p.runs} last=${p.lastOk === undefined ? "-" : p.lastOk ? "ok" : "fail"}${p.lastScore != null ? ` score=${p.lastScore}` : ""}`
        })
        const builtin = Object.entries(TEMPLATES)
          .filter(([k]) => !files.includes(`${k}.json`))
          .map(([k, v]) => `${k} (template: ${v.note})`)
        const all = [...saved, ...builtin]
        return all.length ? all.join("\n") : "no programs"
      }

      if (action === "compile") {
        if (options.readonly) return "E_READONLY compile 需要写权限"
        const existing = load(name)
        const kind = String((args as any).kind || existing?.kind || "sheet-build")
        const tpl = TEMPLATES[name]
        let p: Program
        if (kind === "steps" && Array.isArray((args as any).steps)) {
          p = existing || sheetProgram(name, {})
          p.steps = (args as any).steps
          p.kind = "steps"
          p.version = (existing?.version || 0) + 1
          p.defaults = { ...(p.defaults || {}), ...runArgs }
        } else {
          p = sheetProgram(name, { ...(tpl ? { preset: tpl.preset } : {}), ...runArgs })
          p.version = (existing?.version || 0) + 1
        }
        save(p)
        return `compiled ${p.name} v${p.version} steps=${p.steps.length} kind=${p.kind} ref=${path.relative(dataDir, programPath(p.name)).replace(/\\/g, "/")}`
      }

      if (action === "repair") {
        if (options.readonly) return "E_READONLY repair 需要写权限"
        const p = load(name)
        if (!p) return `E_NOPROGRAM ${name}`
        const patch = args.patch && typeof args.patch === "object" ? args.patch : {}
        if (patch.defaults && typeof patch.defaults === "object") p.defaults = { ...p.defaults, ...patch.defaults }
        if (Array.isArray(patch.steps)) p.steps = patch.steps
        if (typeof patch.kind === "string") p.kind = patch.kind
        p.version = (p.version || 0) + 1
        save(p)
        return `repaired ${p.name} v${p.version} steps=${p.steps.length}`
      }

      if (action === "status") {
        const p = load(name)
        if (!p) return `E_NOPROGRAM ${name}`
        ensureDirs()
        const files = fs
          .readdirSync(runDir)
          .filter((f) => f.endsWith(`-${safeName(name)}.json`))
          .sort()
        const last = files.length ? JSON.parse(fs.readFileSync(path.join(runDir, files[files.length - 1]), "utf8")) : null
        if (!last) return `${p.name} v${p.version} runs=${p.runs} no runs yet`
        const bad = (last.steps || []).filter((s: any) => !s.ok)
        return `${p.name} v${p.version} runs=${p.runs} last=${last.ok ? "ok" : "fail"} score=${last.score} t=${(last.ms / 1000).toFixed(1)}s${bad.length ? ` bad=${bad.map((s: any) => s.op).join(",")}` : ""} ref=computer/runs/${files[files.length - 1]}`
      }

      if (action === "look") {
        const p = load(name)
        const preset = runArgs.preset || p?.defaults?.preset || "threeLine"
        const spec = runArgs.spec || p?.defaults?.spec
        const range = runArgs.range || p?.defaults?.range
        return call("table_look", { preset, spec, range }, ctx)
      }

      // run
      if (options.readonly) return "E_READONLY run 需要写权限"
      let p = load(name)
      if (!p) {
        // 还没有程序：模板直接给预设，其余用参数生成（真正落盘在跑完之后，避免留下空壳）
        const tpl = TEMPLATES[name]
        p = sheetProgram(name, { ...(tpl ? { preset: tpl.preset } : {}), ...runArgs })
      }
      if (!runArgs.rows && p.kind === "sheet-build" && !p.defaults?.rows) {
        return `E_NOARGS ${p.name} 需要 args.rows`
      }
      return runProgram(p, runArgs, ctx)
    },
  }
}

