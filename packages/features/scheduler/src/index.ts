// 元的定时任务
//
// 两种调度：
//   cloud  —— 元服务在跑的时候自己按时间触发（不需要系统配合，改完立刻生效）
//   system —— 注册成 Windows 计划任务，元没开也会跑（脚本直接执行动作）
//
// 三种动作：
//   ssh    —— 连到一台保存好的 SSH 主机执行命令
//   shell  —— 本机命令
//   http   —— 请求一个 URL
//
// 数据都在 <dataDir>/schedules/ 下，路径统一走 getDataPaths()

import * as fs from "fs"
import * as path from "path"
import { spawn, spawnSync } from "child_process"
import { getDataPaths } from "../../../core/data/src/paths"

export type ScheduleSpec =
  | { kind: "every"; minutes: number }
  | { kind: "hourly"; hours: number; minute: number }
  | { kind: "daily"; hour: number; minute: number }
  | { kind: "weekly"; weekday: number; hour: number; minute: number }

export type JobAction =
  | { type: "ssh"; hostId: string; command: string }
  | { type: "shell"; command: string; cwd?: string }
  | { type: "http"; url: string; method?: string; body?: string }

export interface SchedulerJob {
  id: string
  name: string
  enabled: boolean
  mode: "cloud" | "system"
  schedule: ScheduleSpec
  action: JobAction
  createdAt: number
  updatedAt: number
  nextRunAt?: number
  lastRunAt?: number
  lastStatus?: "ok" | "error" | "running"
  lastOutput?: string
  systemTaskName?: string
}

export interface SshHost {
  id: string
  name: string
  host: string
  port: number
  user: string
  keyPath?: string
  note?: string
  createdAt: number
  lastCheckAt?: number
  lastCheckOk?: boolean
  lastCheckMsg?: string
}

interface Store {
  jobs: SchedulerJob[]
  hosts: SshHost[]
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]
const WEEKDAY_CODES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"]

let store: Store = { jobs: [], hosts: [] }
let timer: ReturnType<typeof setInterval> | null = null
let loaded = false
const runningJobs = new Set<string>()

function paths() {
  return getDataPaths().schedules
}

function ensureDirs() {
  for (const d of [paths().root, paths().scripts]) {
    try {
      fs.mkdirSync(d, { recursive: true })
    } catch {}
  }
}

function readJson<T>(file: string, fallback: T): T {
  try {
    const raw = fs.readFileSync(file, "utf-8").replace(/^\uFEFF/, "")
    if (!raw.trim()) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeJson(file: string, data: any) {
  ensureDirs()
  const tmp = file + ".tmp"
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8")
  fs.renameSync(tmp, file)
}

function load() {
  if (loaded) return
  ensureDirs()
  store.jobs = readJson<SchedulerJob[]>(paths().jobs, [])
  store.hosts = readJson<SshHost[]>(paths().ssh, [])
  loaded = true
}

function saveJobs() {
  writeJson(paths().jobs, store.jobs)
}

function saveHosts() {
  writeJson(paths().ssh, store.hosts)
}

function newId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

// ---------------- 时间计算 ----------------

const MIN = 60_000

/** 从 from 开始，算下一次该触发的时间 */
export function computeNext(spec: ScheduleSpec, from = Date.now()): number {
  const d = new Date(from)
  switch (spec.kind) {
    case "every": {
      const n = Math.max(1, Math.min(1440, Math.floor(spec.minutes || 1)))
      return from + n * MIN
    }
    case "hourly": {
      const step = Math.max(1, Math.min(23, Math.floor(spec.hours || 1)))
      const minute = Math.max(0, Math.min(59, Math.floor(spec.minute || 0)))
      const t = new Date(from)
      t.setSeconds(0, 0)
      t.setMinutes(minute)
      if (t.getTime() <= from) t.setHours(t.getHours() + 1)
      let guard = 0
      while (t.getHours() % step !== 0 && guard++ < 48) {
        t.setHours(t.getHours() + 1)
        t.setMinutes(minute)
      }
      return t.getTime()
    }
    case "daily": {
      const t = new Date(from)
      t.setSeconds(0, 0)
      t.setHours(clamp(spec.hour, 0, 23), clamp(spec.minute, 0, 59), 0, 0)
      if (t.getTime() <= from) t.setDate(t.getDate() + 1)
      return t.getTime()
    }
    case "weekly": {
      const weekday = clamp(spec.weekday, 0, 6)
      const t = new Date(from)
      t.setSeconds(0, 0)
      t.setHours(clamp(spec.hour, 0, 23), clamp(spec.minute, 0, 59), 0, 0)
      let add = (weekday - t.getDay() + 7) % 7
      if (add === 0 && t.getTime() <= from) add = 7
      t.setDate(t.getDate() + add)
      return t.getTime()
    }
  }
  return from + 60 * MIN
}

function clamp(v: any, min: number, max: number) {
  const n = Number(v)
  if (!Number.isFinite(n)) return min
  return Math.max(min, Math.min(max, Math.round(n)))
}

export function describeSchedule(spec: ScheduleSpec): string {
  switch (spec?.kind) {
    case "every":
      return `每 ${spec.minutes} 分钟`
    case "hourly":
      return `每 ${spec.hours} 小时（第 ${spec.minute} 分）`
    case "daily":
      return `每天 ${pad(spec.hour)}:${pad(spec.minute)}`
    case "weekly":
      return `每${WEEKDAYS[spec.weekday] || "周"} ${pad(spec.hour)}:${pad(spec.minute)}`
  }
  return "未设置"
}

function pad(n: number) {
  return String(Math.max(0, Math.floor(n || 0))).padStart(2, "0")
}

// ---------------- 执行 ----------------

function quote(s: string): string {
  return `"${String(s).replace(/"/g, '\\"')}"`
}

function sshCommandFor(host: SshHost, command: string): { file: string; args: string[] } {
  const args = [
    "-p",
    String(host.port || 22),
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=12",
    "-o",
    "StrictHostKeyChecking=accept-new",
  ]
  if (host.keyPath) args.push("-i", host.keyPath)
  const target = `${host.user}@${host.host}`
  // 远程命令统一交给远端 sh，避免 "-" 开头被 ssh 当成参数
  args.push(target, `sh -lc ${quote(command)}`)
  return { file: "ssh", args }
}

function spawnCapture(file: string, args: string[], cwd?: string, timeoutMs = 180_000): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    let out = ""
    let done = false
    const finish = (ok: boolean, extra?: string) => {
      if (done) return
      done = true
      resolve({ ok, output: (out + (extra ? "\n" + extra : "")).slice(-16_000) })
    }
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(file, args, { cwd, windowsHide: true, shell: false })
    } catch (e: any) {
      resolve({ ok: false, output: String(e?.message || e) })
      return
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {}
      finish(false, `[超时 ${Math.round(timeoutMs / 1000)}s，已终止]`)
    }, timeoutMs)

    child.stdout?.on("data", (b) => {
      out += String(b)
      if (out.length > 64_000) out = out.slice(-32_000)
    })
    child.stderr?.on("data", (b) => {
      out += String(b)
      if (out.length > 64_000) out = out.slice(-32_000)
    })
    child.on("error", (e: any) => {
      clearTimeout(timer)
      finish(false, String(e?.message || e))
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      finish(code === 0, code === 0 ? "" : `[退出码 ${code}]`)
    })
  })
}

async function executeAction(action: JobAction): Promise<{ ok: boolean; output: string }> {
  if (action.type === "ssh") {
    const host = store.hosts.find((h) => h.id === action.hostId)
    if (!host) return { ok: false, output: "找不到这台 SSH 主机（可能被删了）" }
    const cmd = sshCommandFor(host, action.command)
    return spawnCapture(cmd.file, cmd.args)
  }
  if (action.type === "shell") {
    if (!action.command?.trim()) return { ok: false, output: "命令为空" }
    const isWin = process.platform === "win32"
    const file = isWin ? process.env.ComSpec || "cmd.exe" : "/bin/sh"
    const args = isWin ? ["/d", "/s", "/c", action.command] : ["-c", action.command]
    return spawnCapture(file, args, action.cwd || undefined)
  }
  if (action.type === "http") {
    if (!action.url?.trim()) return { ok: false, output: "URL 为空" }
    try {
      const res = await fetch(action.url, {
        method: (action.method || "GET").toUpperCase(),
        body: action.body || undefined,
        headers: action.body ? { "Content-Type": "application/json" } : undefined,
        signal: AbortSignal.timeout(60_000),
      })
      const text = await res.text().catch(() => "")
      return { ok: res.ok, output: `HTTP ${res.status}\n${text.slice(0, 4000)}` }
    } catch (e: any) {
      return { ok: false, output: String(e?.message || e) }
    }
  }
  return { ok: false, output: "未知动作" }
}

function appendRun(job: SchedulerJob, ok: boolean, output: string, trigger: "cloud" | "system" | "manual") {
  try {
    ensureDirs()
    const line = JSON.stringify({
      id: job.id,
      name: job.name,
      at: Date.now(),
      trigger,
      ok,
      output: output.slice(0, 4000),
    })
    fs.appendFileSync(paths().runs, line + "\n", "utf-8")
    // 日志只留最近 500 条
    const raw = fs.readFileSync(paths().runs, "utf-8")
    if (raw.length > 400_000) {
      const lines = raw.trim().split("\n").slice(-500)
      fs.writeFileSync(paths().runs, lines.join("\n") + "\n", "utf-8")
    }
  } catch {}
}

/** 立刻执行一个任务（云调度和手动运行都走这里） */
export async function runJob(id: string, trigger: "cloud" | "system" | "manual" = "manual") {
  load()
  const job = store.jobs.find((j) => j.id === id)
  if (!job) throw new Error("任务不存在")
  if (runningJobs.has(id)) return { ok: false, output: "上一次还在跑，本次跳过", skipped: true }

  runningJobs.add(id)
  job.lastStatus = "running"
  job.lastRunAt = Date.now()
  saveJobs()

  let result: { ok: boolean; output: string }
  try {
    result = await executeAction(job.action)
  } catch (e: any) {
    result = { ok: false, output: String(e?.message || e) }
  }

  runningJobs.delete(id)
  job.lastStatus = result.ok ? "ok" : "error"
  job.lastOutput = result.output.slice(0, 8000)
  if (job.mode === "cloud") job.nextRunAt = computeNext(job.schedule, Date.now())
  saveJobs()
  appendRun(job, result.ok, result.output, trigger)
  return result
}

// ---------------- 系统定时（Windows 计划任务） ----------------

function systemTaskName(job: SchedulerJob) {
  return `YUAN-${job.id}`
}

function buildSystemScript(job: SchedulerJob): string {
  const logFile = path.join(paths().scripts, `${job.id}.log`)
  let body = ""
  if (job.action.type === "ssh") {
    const host = store.hosts.find((h) => h.id === job.action.hostId)
    if (!host) throw new Error("找不到 SSH 主机")
    const parts = ["-p", String(host.port || 22), "-o", "BatchMode=yes", "-o", "ConnectTimeout=12", "-o", "StrictHostKeyChecking=accept-new"]
    if (host.keyPath) parts.push("-i", `"${host.keyPath}"`)
    parts.push(`${host.user}@${host.host}`)
    // 远程命令整体加引号；cmd 里双引号用 "" 转义
    const remote = String(job.action.command).replace(/"/g, '""')
    body = `ssh ${parts.join(" ")} "${remote}"`
  } else if (job.action.type === "shell") {
    body = job.action.command
  } else {
    body = `curl -s -m 60 -X ${job.action.method || "GET"} ${job.action.url}`
  }
  return [
    "@echo off",
    "chcp 65001 >nul",
    `rem 元的定时任务：${job.name}`,
    `echo. >> "${logFile}"`,
    `echo [%date% %time%] ${job.name} >> "${logFile}"`,
    `${body} >> "${logFile}" 2>&1`,
    "",
  ].join("\r\n")
}

function schtasksBase() {
  return process.platform === "win32"
}

function scheduleArgs(spec: ScheduleSpec): string[] {
  switch (spec.kind) {
    case "every":
      return ["/SC", "MINUTE", "/MO", String(Math.max(1, spec.minutes))]
    case "hourly":
      return ["/SC", "HOURLY", "/MO", String(Math.max(1, spec.hours)), "/ST", `${pad(spec.minute)}:00`]
    case "daily":
      return ["/SC", "DAILY", "/ST", `${pad(spec.hour)}:${pad(spec.minute)}`]
    case "weekly":
      return ["/SC", "WEEKLY", "/D", WEEKDAY_CODES[clamp(spec.weekday, 0, 6)], "/ST", `${pad(spec.hour)}:${pad(spec.minute)}`]
  }
  return []
}

/** 把任务写进 Windows 计划任务；返回给前端看的输出 */
export function syncToSystem(id: string): { ok: boolean; output: string } {
  load()
  if (!schtasksBase()) return { ok: false, output: "系统定时目前只支持 Windows" }
  const job = store.jobs.find((j) => j.id === id)
  if (!job) return { ok: false, output: "任务不存在" }
  if (job.action.type === "http") return { ok: false, output: "系统定时暂不支持 HTTP 动作，请用云定时" }

  ensureDirs()
  const script = path.join(paths().scripts, `${job.id}.cmd`)
  const taskName = systemTaskName(job)
  try {
    fs.writeFileSync(script, buildSystemScript(job), "utf-8")
  } catch (e: any) {
    return { ok: false, output: `写脚本失败：${e?.message || e}` }
  }

  // 先删旧的，避免同名冲突（不存在会报错，忽略）
  spawnSync("schtasks", ["/Delete", "/F", "/TN", taskName], { windowsHide: true })

  const args = ["/Create", "/F", "/TN", taskName, "/TR", script, ...scheduleArgs(job.schedule)]
  const r = spawnSync("schtasks", args, { windowsHide: true, encoding: "utf-8" })
  const output = `${r.stdout || ""}${r.stderr || ""}`.trim()
  const ok = r.status === 0
  job.systemTaskName = ok ? taskName : undefined
  job.updatedAt = Date.now()
  saveJobs()
  return { ok, output: output || (ok ? "已写入系统计划任务" : "schtasks 执行失败") }
}

export function removeFromSystem(id: string): { ok: boolean; output: string } {
  load()
  if (!schtasksBase()) return { ok: false, output: "系统定时目前只支持 Windows" }
  const job = store.jobs.find((j) => j.id === id)
  if (!job) return { ok: false, output: "任务不存在" }
  const taskName = job.systemTaskName || systemTaskName(job)
  const r = spawnSync("schtasks", ["/Delete", "/F", "/TN", taskName], { windowsHide: true, encoding: "utf-8" })
  const output = `${r.stdout || ""}${r.stderr || ""}`.trim()
  const ok = r.status === 0 || /cannot find|找不到/i.test(output)
  job.systemTaskName = undefined
  job.updatedAt = Date.now()
  saveJobs()
  return { ok, output: output || "已移除" }
}

// ---------------- CRUD ----------------

export function listJobs(): SchedulerJob[] {
  load()
  return store.jobs
    .slice()
    .sort((a, b) => (a.nextRunAt || 0) - (b.nextRunAt || 0))
    .map((j) => ({ ...j }))
}

export function getJob(id: string) {
  load()
  return store.jobs.find((j) => j.id === id)
}

export function saveJob(input: Partial<SchedulerJob> & { name: string }): SchedulerJob {
  load()
  const now = Date.now()
  const id = input.id || newId("job")
  const existing = store.jobs.find((j) => j.id === id)

  const job: SchedulerJob = {
    id,
    name: String(input.name || "未命名").trim().slice(0, 60),
    enabled: input.enabled !== false,
    mode: input.mode === "system" ? "system" : "cloud",
    schedule: normalizeSchedule(input.schedule as ScheduleSpec),
    action: normalizeAction(input.action as JobAction),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    systemTaskName: existing?.systemTaskName,
    lastRunAt: existing?.lastRunAt,
    lastStatus: existing?.lastStatus,
    lastOutput: existing?.lastOutput,
  }
  job.nextRunAt = job.mode === "cloud" ? computeNext(job.schedule, now) : undefined

  if (existing) Object.assign(existing, job)
  else store.jobs.push(job)
  saveJobs()
  return job
}

export function deleteJob(id: string): boolean {
  load()
  const i = store.jobs.findIndex((j) => j.id === id)
  if (i < 0) return false
  const job = store.jobs[i]
  if (job.systemTaskName) removeFromSystem(id)
  store.jobs.splice(i, 1)
  saveJobs()
  return true
}

export function toggleJob(id: string, enabled?: boolean): SchedulerJob | null {
  load()
  const job = store.jobs.find((j) => j.id === id)
  if (!job) return null
  job.enabled = typeof enabled === "boolean" ? enabled : !job.enabled
  job.updatedAt = Date.now()
  if (job.enabled && job.mode === "cloud") job.nextRunAt = computeNext(job.schedule, Date.now())
  saveJobs()
  return job
}

function normalizeSchedule(s: ScheduleSpec): ScheduleSpec {
  const kind = (s as any)?.kind
  if (kind === "every") return { kind: "every", minutes: clamp((s as any).minutes, 1, 1440) }
  if (kind === "hourly") return { kind: "hourly", hours: clamp((s as any).hours, 1, 23), minute: clamp((s as any).minute, 0, 59) }
  if (kind === "weekly") return { kind: "weekly", weekday: clamp((s as any).weekday, 0, 6), hour: clamp((s as any).hour, 0, 23), minute: clamp((s as any).minute, 0, 59) }
  return { kind: "daily", hour: clamp((s as any)?.hour, 0, 23), minute: clamp((s as any)?.minute, 0, 59) }
}

function normalizeAction(a: JobAction): JobAction {
  const type = (a as any)?.type
  if (type === "ssh") return { type: "ssh", hostId: String((a as any).hostId || ""), command: String((a as any).command || "") }
  if (type === "shell") return { type: "shell", command: String((a as any).command || ""), cwd: (a as any).cwd || undefined }
  if (type === "http") return { type: "http", url: String((a as any).url || ""), method: ((a as any).method || "GET").toUpperCase(), body: (a as any).body || undefined }
  return { type: "shell", command: "" }
}

// ---------------- SSH 主机 ----------------

export function listHosts(): SshHost[] {
  load()
  return store.hosts.map((h) => ({ ...h }))
}

export function saveHost(input: Partial<SshHost> & { name: string; host: string }): SshHost {
  load()
  const id = input.id || newId("ssh")
  const now = Date.now()
  const host: SshHost = {
    id,
    name: String(input.name || "未命名").trim().slice(0, 60),
    host: String(input.host || "").trim(),
    port: clamp(input.port, 1, 65535) || 22,
    user: String(input.user || "root").trim(),
    keyPath: String(input.keyPath || "").trim() || undefined,
    note: String(input.note || "").trim().slice(0, 200) || undefined,
    createdAt: now,
    lastCheckAt: input.lastCheckAt,
    lastCheckOk: input.lastCheckOk,
    lastCheckMsg: input.lastCheckMsg,
  }
  const existing = store.hosts.find((h) => h.id === id)
  if (existing) {
    host.createdAt = existing.createdAt
    Object.assign(existing, host)
  } else {
    store.hosts.push(host)
  }
  saveHosts()
  return host
}

export function deleteHost(id: string): boolean {
  load()
  const i = store.hosts.findIndex((h) => h.id === id)
  if (i < 0) return false
  store.hosts.splice(i, 1)
  saveHosts()
  return true
}

export async function testHost(id: string): Promise<{ ok: boolean; output: string }> {
  load()
  const host = store.hosts.find((h) => h.id === id)
  if (!host) return { ok: false, output: "主机不存在" }
  const cmd = sshCommandFor(host, "echo YUAN_OK && uname -a")
  const r = await spawnCapture(cmd.file, cmd.args, undefined, 30_000)
  host.lastCheckAt = Date.now()
  host.lastCheckOk = r.ok && /YUAN_OK/.test(r.output)
  host.lastCheckMsg = r.output.slice(0, 600)
  saveHosts()
  return { ok: host.lastCheckOk, output: r.output }
}

// ---------------- 调度循环 ----------------

export function startScheduler() {
  load()
  if (timer) return
  // 启动时把云定时任务的下次时间补上
  const now = Date.now()
  let dirty = false
  for (const job of store.jobs) {
    if (job.mode !== "cloud") continue
    if (!job.enabled) continue
    if (!job.nextRunAt || job.nextRunAt < now - 6 * 60 * MIN) {
      job.nextRunAt = computeNext(job.schedule, now)
      dirty = true
    }
  }
  if (dirty) saveJobs()

  timer = setInterval(tick, 20_000)
  console.log(`[Scheduler] 云定时已启动，${store.jobs.filter((j) => j.mode === "cloud" && j.enabled).length} 个任务`)
}

export function stopScheduler() {
  if (timer) clearInterval(timer)
  timer = null
}

async function tick() {
  load()
  const now = Date.now()
  let dirty = false
  for (const job of store.jobs) {
    if (!job.enabled || job.mode !== "cloud") continue
    if (!job.nextRunAt) {
      job.nextRunAt = computeNext(job.schedule, now)
      dirty = true
      continue
    }
    if (now >= job.nextRunAt) {
      if (runningJobs.has(job.id)) continue
      // 先把下次时间推走，避免同一分钟内反复触发
      job.nextRunAt = computeNext(job.schedule, now)
      dirty = true
      console.log(`[Scheduler] 触发「${job.name}」`)
      void runJob(job.id, "cloud").catch((e) => console.log(`[Scheduler] 运行失败：${e?.message || e}`))
    }
  }
  if (dirty) saveJobs()
}

/** 最近的执行记录（倒序） */
export function recentRuns(limit = 50) {
  try {
    const raw = fs.readFileSync(paths().runs, "utf-8")
    return raw
      .trim()
      .split("\n")
      .filter(Boolean)
      .slice(-Math.max(1, limit))
      .reverse()
      .map((l) => {
        try {
          return JSON.parse(l)
        } catch {
          return null
        }
      })
      .filter(Boolean)
  } catch {
    return []
  }
}
