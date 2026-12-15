/* ACP 客户端：拉起一个外部 AI 进程（如 `opencode acp`），用 stdio 上的
   换行分隔 JSON-RPC 跟它对话。一个客户端 = 一个进程 = 一个会话，正对应界面上的一个小窗口。 */

import { EventEmitter } from "events"
import { spawn, type ChildProcess } from "child_process"
import * as fs from "fs"
import * as path from "path"
import {
  ACP_PROTOCOL_VERSION,
  type AcpInitializeResult,
  type AcpJsonRpcMessage,
  type AcpPermissionOption,
  type AcpSessionNewResult,
  type AcpSessionPromptResult,
} from "./types"
import { type AcpAgentConfig, resolveArgv } from "./config"
import { describeUpdate, encodeMessage, pushChunk, type UiUpdate } from "./framing"
import { findCommand } from "./config"

export type AcpStatus = "idle" | "starting" | "ready" | "running" | "error" | "closed"

export type AcpEvent =
  | { type: "status"; status: AcpStatus; error?: string }
  | { type: "agent"; name: string; version: string }
  | { type: "update"; update: UiUpdate }
  | { type: "permission"; sessionId: string; toolCallId?: string; options: AcpPermissionOption[]; toolCall?: Record<string, unknown> }
  | { type: "done"; stopReason: string }
  | { type: "error"; message: string }

export interface AcpClientOptions {
  config: AcpAgentConfig
  /** 会话工作目录（ACP 要求绝对路径） */
  cwd: string
  /** 单条消息（session/prompt 等）超时，默认 30 秒；派活时由元给足 */
  timeoutMs?: number
  /** prompt 的空闲超时：多久没有新进度才算断，默认 10 分钟；有事件就一直续 */
  promptIdleMs?: number
  /** 握手（initialize）超时，默认 30 秒——握手卡住和干活卡住是两回事 */
  handshakeTimeoutMs?: number
  onError?: (message: string) => void
}

interface Pending {
  resolve: (value: any) => void
  reject: (reason: any) => void
  timer: ReturnType<typeof setTimeout | typeof setInterval>
  /** 空闲计时：收到这个会话的任何通知就重置，避免长任务被固定超时误杀 */
  touch?: () => void
}

/** Windows 上 .cmd/.bat 得交给 cmd 跑；返回 [命令, 参数] */
export function buildSpawnCommand(command: string, args: string[]): { command: string; args: string[] } {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(command)) {
    const quoted = [command, ...args].map((part) => (/^\s*$/.test(part) ? '""' : `"${part.replace(/"/g, '\\"')}"`)).join(" ")
    return { command: "cmd.exe", args: ["/d", "/s", "/c", quoted] }
  }
  return { command, args }
}

export class AcpClient extends EventEmitter {
  private proc: ChildProcess | null = null
  private buffer = ""
  private seq = 0
  private pending = new Map<number | string, Pending>()
  private status: AcpStatus = "idle"
  private sessionId = ""
  private agentInfo: { name: string; version: string } = { name: "", version: "" }
  private permission: { id: number | string; params: any } | null = null
  private stderrTail = ""
  private readonly timeoutMs: number
  private readonly handshakeTimeoutMs: number
  private readonly promptIdleMs: number
  // 外部 AI 通过 ACP 让元开的终端（terminal/create 起的进程）
  private terminals = new Map<string, {
    proc: ChildProcess
    output: string
    truncated: boolean
    exit: { exitCode: number | null; signal: string | null } | null
    waiters: ((r: { exitCode: number | null; signal: string | null }) => void)[]
  }>()
  private termSeq = 0

  constructor(private options: AcpClientOptions) {
    super()
    this.timeoutMs = options.timeoutMs || 30_000
    this.handshakeTimeoutMs = options.handshakeTimeoutMs || 30_000
    this.promptIdleMs = options.promptIdleMs || 20 * 60_000
  }

  get currentStatus(): AcpStatus {
    return this.status
  }

  get currentSessionId(): string {
    return this.sessionId
  }

  get agent(): { name: string; version: string } {
    return this.agentInfo
  }

  /** 待批准的权限请求（界面上要弹给它看） */
  get pendingPermission(): { id: number | string; sessionId: string; toolCallId?: string; options: AcpPermissionOption[] } | null {
    if (!this.permission) return null
    const p = this.permission.params || {}
    return {
      id: this.permission.id,
      sessionId: String(p.sessionId || ""),
      toolCallId: typeof p.toolCallId === "string" ? p.toolCallId : undefined,
      options: Array.isArray(p.permissions) ? (p.permissions as AcpPermissionOption[]) : [],
    }
  }

  private setStatus(status: AcpStatus, error?: string) {
    this.status = status
    this.emit("event", { type: "status", status, error } satisfies AcpEvent)
  }

  private send(message: unknown) {
    const stdin = this.proc?.stdin
    if (!stdin || stdin.destroyed) throw new Error("外部 AI 进程已退出")
    stdin.write(encodeMessage(message))
  }

  private request(method: string, params?: unknown, timeoutMs?: number): Promise<any> {
    const id = ++this.seq
    const wait = timeoutMs || this.timeoutMs
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} 超时（${wait}ms）`))
      }, wait)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.send({ jsonrpc: "2.0", id, method, params })
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error)
      }
    })
  }

  /**
   * 空闲超时的请求：只要 agent 还在发 session/update 就不算超时。
   * 用来跑 prompt —— 写大文件、读大文件、跑构建本来就可能几分钟，
   * 固定 30 秒会把正常任务判成「超时断开」。
   */
  private requestIdle(method: string, params: unknown, idleMs: number): Promise<any> {
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      let last = Date.now()
      const timer = setInterval(() => {
        if (Date.now() - last <= idleMs) return
        clearInterval(timer)
        this.pending.delete(id)
        reject(new Error(`${method} 空闲超时（${Math.round(idleMs / 1000)} 秒没有新进度）`))
      }, 2000)
      this.pending.set(id, { resolve, reject, timer, touch: () => { last = Date.now() } })
      try {
        this.send({ jsonrpc: "2.0", id, method, params })
      } catch (error) {
        clearInterval(timer)
        this.pending.delete(id)
        reject(error)
      }
    })
  }

  private notify(method: string, params?: unknown) {
    try {
      this.send({ jsonrpc: "2.0", method, params })
    } catch (error) {
      this.emit("event", { type: "error", message: String((error as Error)?.message || error) } satisfies AcpEvent)
    }
  }

  /** 拉起进程并完成 ACP 握手 */
  async start(): Promise<void> {
    if (this.proc) return
    const { config, cwd } = this.options
    const resolved = findCommand(config.command) || config.command
    const spawnTarget = buildSpawnCommand(resolved, resolveArgv(config))
    this.setStatus("starting")
    try {
      this.proc = spawn(spawnTarget.command, spawnTarget.args, {
        cwd: path.resolve(cwd),
        env: { ...process.env, ...(config.env || {}) },
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      })
    } catch (error) {
      this.setStatus("error", String((error as Error)?.message || error))
      throw error
    }

    this.proc.stdout?.on("data", (chunk: Buffer) => this.onChunk(chunk.toString()))
    this.proc.stderr?.on("data", (chunk: Buffer) => {
      this.stderrTail = (this.stderrTail + chunk.toString()).slice(-2000)
    })
    this.proc.on("exit", (code, signal) => {
      this.proc = null
      this.failAllPending(new Error(`外部 AI 进程退出（code=${code ?? ""} signal=${signal ?? ""}）`))
      if (this.status !== "error") this.setStatus("closed")
    })
    this.proc.on("error", (error) => {
      this.setStatus("error", String(error?.message || error))
      this.emit("event", { type: "error", message: String(error?.message || error) } satisfies AcpEvent)
    })

    const result = (await this.request("initialize", {
      protocolVersion: ACP_PROTOCOL_VERSION,
      // 之前这里全声明 false：外部 AI 想读文件/开终端时，元一律回「不支持」，
      // 于是长文件读不出来、终端起不来。现在真正实现这几项能力。
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
    }, this.handshakeTimeoutMs)) as AcpInitializeResult

    this.agentInfo = {
      name: String(result?.agentInfo?.name || config.name),
      version: String(result?.agentInfo?.version || ""),
    }
    this.notify("initialized", {})
    this.setStatus("ready")
    this.emit("event", { type: "agent", ...this.agentInfo } satisfies AcpEvent)
  }

  /** 建会话（cwd 必须是绝对路径） */
  async newSession(cwd?: string): Promise<string> {
    const dir = path.resolve(cwd || this.options.cwd)
    const result = (await this.request("session/new", { cwd: dir, mcpServers: [] })) as AcpSessionNewResult
    if (!result?.sessionId) throw new Error("外部 AI 没返回 sessionId")
    this.sessionId = String(result.sessionId)
    return this.sessionId
  }

  /**
   * 接回一个已有会话（进程重启 / 服务重启后用）。
   * ACP 的 session/load 会把远端会话历史带回来，之后可以继续 prompt。
   */
  async loadSession(sessionId: string, cwd?: string): Promise<string> {
    const dir = path.resolve(cwd || this.options.cwd)
    const result = (await this.request("session/load", {
      sessionId,
      cwd: dir,
      mcpServers: [],
    })) as any
    this.sessionId = String(result?.sessionId || sessionId)
    return this.sessionId
  }

  /** 发一条消息，流式收更新；resolve 时给结束原因 */
  async prompt(text: string): Promise<{ stopReason: string }> {
    if (!this.sessionId) throw new Error("还没有会话，先 newSession")
    this.setStatus("running")
    try {
      // 用空闲超时：写大文件/读大文件/跑构建期间一直有 session/update，就不算断。
      const result = (await this.requestIdle("session/prompt", {
        sessionId: this.sessionId,
        prompt: [{ type: "text", text }],
      }, this.promptIdleMs)) as AcpSessionPromptResult
      this.setStatus("ready")
      const stopReason = String(result?.stopReason || "end_turn")
      this.emit("event", { type: "done", stopReason } satisfies AcpEvent)
      return { stopReason }
    } catch (error) {
      let msg = String((error as Error)?.message || error)
      // 带上 stderr 尾部：超时/错误时元原来只拿到一句「超时」，看不到「模型接口 500」这类线索
      const stderr = (this.stderr || "").trim()
      if (stderr) msg += `\n[stderr 尾部]：${stderr.slice(-500)}`
      this.setStatus("error", msg)
      throw new Error(msg)
    }
  }

  /** 打断当前这轮 */
  cancel(): void {
    if (!this.sessionId) return
    this.notify("session/cancel", { sessionId: this.sessionId })
  }

  /** 回权限审批：optionId 为 null 表示拒绝 */
  respondPermission(optionId: string | null): void {
    if (!this.permission) return
    const id = this.permission.id
    const outcome = optionId
      ? { outcome: "selected", optionId }
      : { outcome: "rejected" }
    this.permission = null
    this.send({ jsonrpc: "2.0", id, result: { outcome } })
  }

  private onChunk(chunk: string) {
    const { lines, rest } = pushChunk(this.buffer, chunk)
    this.buffer = rest
    for (const line of lines) {
      let message: AcpJsonRpcMessage
      try {
        message = JSON.parse(line)
      } catch {
        // 非 JSON 输出（agent 自己往 stdout 打的东西）别当成致命错误
        continue
      }
      this.onMessage(message)
    }
  }

  private onMessage(message: AcpJsonRpcMessage) {
    const anyMessage = message as any
    if (anyMessage.method && anyMessage.id !== undefined) {
      // agent 主动请求宿主做事：权限审批 / 读写文件 / 开终端
      this.touchIdle()
      if (anyMessage.method === "session/request_permission") {
        this.permission = { id: anyMessage.id, params: anyMessage.params }
        const p = (anyMessage.params || {}) as Record<string, unknown>
        // opencode 发的是 options，ACP 规范写的是 permissions —— 两个都认
        const rawOptions = Array.isArray(p.options) ? p.options : Array.isArray(p.permissions) ? p.permissions : []
        const toolCall = (p.toolCall && typeof p.toolCall === "object" ? p.toolCall : undefined) as Record<string, unknown> | undefined
        this.emit("event", {
          type: "permission",
          sessionId: String(p.sessionId || ""),
          // opencode 把 toolCallId 放在 toolCall 里，规范放在顶层 —— 两处都认
          toolCallId: typeof p.toolCallId === "string" ? p.toolCallId : typeof toolCall?.toolCallId === "string" ? (toolCall?.toolCallId as string) : undefined,
          options: rawOptions as AcpPermissionOption[],
          toolCall,
        } satisfies AcpEvent)
        return
      }
      // 不支持的请求：明确回错，别让 agent 干等
      if (anyMessage.method === "fs/read_text_file") {
        this.handleReadFile(anyMessage.id, anyMessage.params || {})
        return
      }
      if (anyMessage.method === "fs/write_text_file") {
        this.handleWriteFile(anyMessage.id, anyMessage.params || {})
        return
      }
      if (String(anyMessage.method).startsWith("terminal/")) {
        this.handleTerminal(anyMessage.id, String(anyMessage.method), anyMessage.params || {})
        return
      }
      try {
        this.send({ jsonrpc: "2.0", id: anyMessage.id, error: { code: -32601, message: `not supported: ${anyMessage.method}` } })
      } catch {}
      return
    }
    if (anyMessage.method) {
      this.touchIdle()
      if (anyMessage.method === "session/update") {
        const params = (anyMessage.params || {}) as { sessionId?: string; update?: any }
        const ui = describeUpdate(params.update)
        if (ui) this.emit("event", { type: "update", update: ui } satisfies AcpEvent)
      }
      return
    }
    const waiter = anyMessage.id !== undefined ? this.pending.get(anyMessage.id) : undefined
    if (!waiter) return
    this.pending.delete(anyMessage.id)
    clearTimeout(waiter.timer as any)
    clearInterval(waiter.timer as any)
    if (anyMessage.error) waiter.reject(new Error(anyMessage.error.message || "外部 AI 返回错误"))
    else waiter.resolve(anyMessage.result)
  }

  /** 空闲计时：任何来自 agent 的通知/请求都算“还活着” */
  private touchIdle() {
    for (const p of this.pending.values()) p.touch?.()
  }

  private reply(id: number | string, result: unknown) {
    try {
      this.send({ jsonrpc: "2.0", id, result })
    } catch {}
  }

  private replyError(id: number | string, message: string) {
    try {
      this.send({ jsonrpc: "2.0", id, error: { code: -32000, message } })
    } catch {}
  }

  /** 只允许会话目录内的路径：别让外部 AI 借宿主的权限读全盘 */
  private safePath(p: unknown): string {
    const root = path.resolve(this.options.cwd)
    const abs = path.resolve(root, String(p || ""))
    if (abs !== root && !abs.startsWith(root + path.sep)) {
      throw new Error(`路径在会话目录之外：${p}`)
    }
    return abs
  }

  /** ACP 的 fs/read_text_file：按行读，大文件不会一次塞爆 */
  private handleReadFile(id: number | string, params: any) {
    try {
      const abs = this.safePath(params.path ?? params.filePath)
      const raw = fs.readFileSync(abs, "utf8")
      const lines = raw.split(/\r?\n/)
      const startLine = Math.max(1, Number(params.line || 1))
      const limit = Math.max(1, Math.min(5000, Number(params.limit || 2000)))
      const from = startLine - 1
      const seg = lines.slice(from, from + limit)
      const more = lines.length - (from + seg.length)
      const content = seg.join("\n") + (more > 0 ? `\n…（还有 ${more} 行，传 line=${from + seg.length + 1} 继续读）` : "")
      this.reply(id, { content })
    } catch (e: any) {
      this.replyError(id, String(e?.message || e))
    }
  }

  /** ACP 的 fs/write_text_file */
  private handleWriteFile(id: number | string, params: any) {
    try {
      const abs = this.safePath(params.path ?? params.filePath)
      const content = String(params.content ?? "")
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, content, "utf8")
      this.reply(id, null)
    } catch (e: any) {
      this.replyError(id, String(e?.message || e))
    }
  }

  /** ACP 的 terminal/*：外部 AI 想跑命令时，由元起一个受控进程 */
  private handleTerminal(id: number | string, method: string, params: any) {
    try {
      if (method === "terminal/create") {
        const terminalId = `term-${++this.termSeq}`
        const command = String(params.command || "")
        if (!command) return this.replyError(id, "command 为空")
        const args = Array.isArray(params.args) ? params.args.map(String) : []
        const cwd = params.cwd ? this.safePath(params.cwd) : path.resolve(this.options.cwd)
        const limit = Math.max(4096, Math.min(1024 * 1024, Number(params.outputByteLimit || 200_000)))
        const isWin = process.platform === "win32"
        const proc = spawn(command, args, {
          cwd,
          env: { ...process.env, ...(params.env || {}) },
          windowsHide: true,
          // Windows 上让 .cmd/内置命令（dir 等）也能跑
          shell: isWin,
        })
        const rec = { proc, output: "", truncated: false, exit: null as any, waiters: [] as any[] }
        const push = (b: Buffer) => {
          rec.output += b.toString()
          if (rec.output.length > limit) {
            rec.output = rec.output.slice(-limit)
            rec.truncated = true
          }
        }
        proc.stdout?.on("data", push)
        proc.stderr?.on("data", push)
        proc.on("exit", (exitCode, signal) => {
          rec.exit = { exitCode, signal }
          for (const fn of rec.waiters.splice(0)) {
            try { fn(rec.exit) } catch {}
          }
        })
        this.terminals.set(terminalId, rec)
        return this.reply(id, { terminalId })
      }

      const terminalId = String(params.terminalId || "")
      const rec = this.terminals.get(terminalId)
      if (!rec) return this.replyError(id, `没有这个终端：${terminalId}`)

      if (method === "terminal/output") {
        return this.reply(id, {
          output: rec.output,
          truncated: rec.truncated,
          ...(rec.exit ? { exitStatus: rec.exit } : {}),
        })
      }
      if (method === "terminal/wait_for_exit") {
        if (rec.exit) return this.reply(id, rec.exit)
        rec.waiters.push((r: any) => this.reply(id, r))
        return
      }
      if (method === "terminal/kill" || method === "terminal/release") {
        try { rec.proc.kill() } catch {}
        if (method === "terminal/release") this.terminals.delete(terminalId)
        return this.reply(id, null)
      }
      this.replyError(id, `未知终端方法：${method}`)
    } catch (e: any) {
      this.replyError(id, String(e?.message || e))
    }
  }

  private failAllPending(error: Error) {
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer as any)
      clearInterval(waiter.timer as any)
      waiter.reject(error)
    }
    this.pending.clear()
  }

  /** 断开进程 */
  kill(): void {
    const proc = this.proc
    this.proc = null
    for (const [tid, rec] of [...this.terminals.entries()]) {
      try { rec.proc.kill() } catch {}
      this.terminals.delete(tid)
    }
    this.failAllPending(new Error("已断开外部 AI"))
    if (proc && !proc.killed) {
      try {
        proc.stdin?.end()
        proc.kill()
      } catch {}
    }
    this.setStatus("closed")
  }

  get stderr(): string {
    return this.stderrTail
  }
}
