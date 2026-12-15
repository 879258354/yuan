// 常驻 PowerShell 助手：进程只起一次，命令走 stdin/stdout 一行一个 JSON。
//
// 为什么要常驻：新起一个 powershell.exe + Add-Type 编译 C# 每次约 1.5 秒，
// 截图从 1.7s 降到 0.1s 级别，靠的就是不重复付这笔启动成本。
import * as path from "path"

const PS1 = path.join(import.meta.dir, "helper.ps1")
const IDLE_MS = 10 * 60 * 1000

type Resolver = { resolve: (v: any) => void; reject: (e: any) => void; timer: any }

let proc: any = null
let ready = false
let pending: Resolver | null = null
let bootWait: { resolve: () => void; reject: (e: any) => void; timer: any } | null = null
let idleTimer: any = null
let chain: Promise<any> = Promise.resolve()

// 非 ASCII 一律转义成 \uXXXX：PS 5.1 的重定向 stdin 按 ANSI 解码，直接塞中文会乱码
function asciiJson(obj: any): string {
  return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))
}

function killProc() {
  try { proc?.kill() } catch {}
  proc = null
  ready = false
}

function dispatch(line: string) {
  let msg: any
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  if (msg && msg.ready) {
    ready = true
    if (bootWait) {
      clearTimeout(bootWait.timer)
      const b = bootWait
      bootWait = null
      b.resolve()
    }
    return
  }
  const p = pending
  if (!p) return
  pending = null
  clearTimeout(p.timer)
  if (msg && msg.ok === false) p.reject(new Error(String(msg.error || "helper 执行失败")))
  else p.resolve(msg)
}

async function pump(stream: ReadableStream<Uint8Array>) {
  const dec = new TextDecoder()
  let acc = ""
  try {
    for await (const chunk of stream as any) {
      acc += dec.decode(chunk, { stream: true })
      let idx: number
      while ((idx = acc.indexOf("\n")) >= 0) {
        const line = acc.slice(0, idx).replace(/\r$/, "")
        acc = acc.slice(idx + 1)
        if (line.trim()) dispatch(line)
      }
    }
  } catch {}
  // 进程退出：让所有在等的人失败，下次调用自动重启
  ready = false
  proc = null
  if (bootWait) {
    clearTimeout(bootWait.timer)
    const b = bootWait
    bootWait = null
    b.reject(new Error("PowerShell 助手启动失败"))
  }
  if (pending) {
    const p = pending
    pending = null
    clearTimeout(p.timer)
    p.reject(new Error("PowerShell 助手已退出"))
  }
}

function start(): Promise<void> {
  proc = Bun.spawn({
    cmd: ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", PS1],
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  })
  pump(proc.stdout).catch(() => {})
  // 别让助手进程把宿主进程吊住不退出（服务里无所谓，脚本/测试里很关键）
  try { proc.unref?.() } catch {}

  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      bootWait = null
      killProc()
      reject(new Error("PowerShell 助手启动超时（30s）"))
    }, 30000)
    bootWait = { resolve, reject, timer }
  })
}

async function ensure() {
  if (proc && ready) return
  if (bootWait) {
    // 正在启动：等它
    await new Promise<void>((resolve, reject) => {
      const iv = setInterval(() => {
        if (ready) { clearInterval(iv); resolve() }
      }, 20)
      setTimeout(() => { clearInterval(iv); reject(new Error("等待助手启动超时")) }, 30000)
    })
    return
  }
  await start()
}

function touchIdle() {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => killProc(), IDLE_MS)
  if (idleTimer.unref) idleTimer.unref()
}

/** 发一条命令，等一行 JSON 回复。内部串行，绝不并发写同一个 stdin。 */
export function ask(payload: Record<string, any>, timeoutMs = 25000): Promise<any> {
  const run = async () => {
    await ensure()
    touchIdle()
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending = null
        killProc()
        reject(new Error(`助手响应超时（${timeoutMs}ms）：${payload.cmd}`))
      }, timeoutMs)
      pending = { resolve, reject, timer }
      try {
        proc.stdin.write(asciiJson(payload) + "\n")
        proc.stdin.flush()
      } catch (e: any) {
        clearTimeout(timer)
        pending = null
        killProc()
        reject(e)
      }
    })
  }
  const p = chain.then(run, run)
  chain = p.then(() => undefined, () => undefined)
  return p
}

export function shutdown() {
  killProc()
}

// 宿主退出时别把 PowerShell 助手留成孤儿
try {
  process.on("exit", () => shutdown())
  process.on("SIGINT", () => { shutdown(); process.exit(0) })
  process.on("SIGTERM", () => { shutdown(); process.exit(0) })
} catch {}
