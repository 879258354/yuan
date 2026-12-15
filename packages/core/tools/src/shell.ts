// 共享的 Shell 执行器：web 内核的 bash 工具、TUI/legacy 的 bash、子代理的 bash 都走这里。
//
// 两个关键点，改之前先记住：
// 1. 输出重定向到临时文件，不用管道。命令里 start 出来的 GUI/后台进程会继承 stdout
//    句柄，shell 自己退出了管道也不 EOF，new Response(proc.stdout).text() 会永久挂住
//    （表现为命令一直在跑、界面误报「网络错误」）。
// 2. Windows 上把命令写进临时 .cmd 再执行：cmd 会拆坏命令里的双引号，
//    而且 && / 重定向在批处理里原生可用，不用再猜 shell 语法。

import { promises as fs, openSync, closeSync, readSync, readFileSync, statSync, unlinkSync, writeFileSync } from "fs"
import { spawnSync } from "child_process"
import * as path from "path"
import * as os from "os"

export interface ShellResult {
  code: number
  stdout: string
  stderr: string
  timedOut: boolean
}

// 读命令输出日志：超长时保留头尾（尾部通常是错误/结果），中间省略。
function readLogFile(file: string, maxBytes: number): string {
  try {
    const size = statSync(file).size
    if (size <= maxBytes) return readFileSync(file, "utf8")
    const tailBytes = Math.floor(maxBytes / 2)
    const headBytes = maxBytes - tailBytes
    const fd = openSync(file, "r")
    try {
      const head = Buffer.allocUnsafe(headBytes)
      const tail = Buffer.allocUnsafe(tailBytes)
      readSync(fd, head, 0, headBytes, 0)
      readSync(fd, tail, 0, tailBytes, size - tailBytes)
      return head.toString("utf8") + "\n…（中间省略）…\n" + tail.toString("utf8")
    } finally {
      closeSync(fd)
    }
  } catch {
    return ""
  }
}

export interface ShellOptions {
  cwd: string
  /** 毫秒。默认 120000，夹在 5s–600s 之间。 */
  timeoutMs?: number
  signal?: AbortSignal
  /** 执行期采样：输出日志累积字节数与已耗时(ms)，供前端显示真实速度/活动状态 */
  onProgress?: (info: { bytes: number; elapsedMs: number }) => void
}

/** 跑一条命令，等它结束，返回退出码与输出。超时会 kill 进程。 */
export async function runShell(command: string, options: ShellOptions): Promise<ShellResult> {
  const timeout = Math.min(Math.max(5000, Number(options.timeoutMs) || 120000), 600000)
  const cwd = options.cwd
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const outFile = path.join(os.tmpdir(), `yuan-out-${stamp}.log`)
  const errFile = path.join(os.tmpdir(), `yuan-err-${stamp}.log`)
  const outFd = openSync(outFile, "w")
  const errFd = openSync(errFile, "w")
  const dropFds = () => { try { closeSync(outFd) } catch {}; try { closeSync(errFd) } catch {} }
  const dropLogs = () => { try { unlinkSync(outFile) } catch {}; try { unlinkSync(errFile) } catch {} }

  let proc: any
  let cleanup: () => void = () => {}
  let stdout = ""
  let stderr = ""
  let code = 1
  let timedOut = false
  try {
    if (process.platform === "win32") {
      const bat = path.join(os.tmpdir(), `yuan-cmd-${stamp}.cmd`)
      await fs.writeFile(bat, `@echo off\r\n${command}\r\nexit /b %errorlevel%\r\n`, "utf8")
      proc = Bun.spawn(["cmd.exe", "/d", "/s", "/c", bat], { cwd, stdout: outFd, stderr: errFd, env: process.env })
      cleanup = () => { try { unlinkSync(bat) } catch {} }
    } else {
      proc = Bun.spawn(["/bin/bash", "-lc", command], { cwd, stdout: outFd, stderr: errFd, env: process.env })
    }

    const startedAt = Date.now()
    const timer = setTimeout(() => {
      timedOut = true
      try { proc.kill() } catch {}
    }, timeout)
    // 真实进度采样：定期读输出日志大小（命令 stdout/stderr 都重定向到这里），
    // 前端据此算输出速度、判断命令是否还在产出。无总量命令用它表达真实活动。
    const progressTimer = options.onProgress ? setInterval(() => {
      try {
        const bytes = (statSync(outFile).size || 0) + (statSync(errFile).size || 0)
        options.onProgress!({ bytes, elapsedMs: Date.now() - startedAt })
      } catch {}
    }, 300) : null
    const onAbort = () => { try { proc.kill() } catch {} }
    options.signal?.addEventListener("abort", onAbort, { once: true })

    code = await proc.exited
    clearTimeout(timer)
    if (progressTimer) clearInterval(progressTimer)
    options.signal?.removeEventListener("abort", onAbort)
    stdout = readLogFile(outFile, 1024 * 1024)
    stderr = readLogFile(errFile, 512 * 1024)
  } finally {
    dropFds()
    cleanup()
    dropLogs()
  }
  return { code, stdout, stderr, timedOut }
}

/** 同步版：给 TUI / legacy 里仍是同步签名的 bash 用，同样的临时文件方案。 */
export function runShellSync(command: string, options: { cwd: string; timeoutMs?: number }): ShellResult {
  const timeout = Math.min(Math.max(5000, Number(options.timeoutMs) || 120000), 600000)
  const cwd = options.cwd
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const outFile = path.join(os.tmpdir(), `yuan-out-${stamp}.log`)
  const errFile = path.join(os.tmpdir(), `yuan-err-${stamp}.log`)
  const outFd = openSync(outFile, "w")
  const errFd = openSync(errFile, "w")
  let code = 1
  let timedOut = false
  let stdout = ""
  let stderr = ""
  try {
    let cmd: string
    let cmdArgs: string[]
    let bat: string | null = null
    if (process.platform === "win32") {
      bat = path.join(os.tmpdir(), `yuan-cmd-${stamp}.cmd`)
      writeFileSync(bat, `@echo off\r\n${command}\r\nexit /b %errorlevel%\r\n`, "utf8")
      cmd = "cmd.exe"
      cmdArgs = ["/d", "/s", "/c", bat]
    } else {
      cmd = "/bin/bash"
      cmdArgs = ["-lc", command]
    }
    const r = spawnSync(cmd, cmdArgs, {
      cwd,
      timeout,
      stdio: ["ignore", outFd, errFd],
      env: process.env,
    })
    if (bat) { try { unlinkSync(bat) } catch {} }
    code = typeof r.status === "number" ? r.status : 1
    timedOut = String(r.error?.message || "").includes("ETIMEDOUT")
    stdout = readLogFile(outFile, 1024 * 1024)
    stderr = readLogFile(errFile, 512 * 1024)
  } finally {
    try { closeSync(outFd) } catch {}
    try { closeSync(errFd) } catch {}
    try { unlinkSync(outFile) } catch {}
    try { unlinkSync(errFile) } catch {}
  }
  return { code, stdout, stderr, timedOut }
}

/** 长驻命令（dev server / watch）后台启动后立即返回，不等待输出。 */
export async function spawnBackground(command: string, cwd: string): Promise<void> {
  const bat = path.join(os.tmpdir(), `yuan-bg-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.cmd`)
  if (process.platform === "win32") {
    await fs.writeFile(bat, `@echo off\r\ncd /d "${cwd}"\r\n${command}\r\n`, "utf8")
    const child = Bun.spawn(["cmd.exe", "/d", "/s", "/c", "start", "", "/b", bat], {
      cwd,
      stdout: "ignore",
      stderr: "ignore",
      env: process.env,
    })
    ;(child as any).unref?.()
  } else {
    const child = Bun.spawn(["/bin/bash", "-lc", `nohup ${command} >/dev/null 2>&1 &`], {
      cwd,
      stdout: "ignore",
      stderr: "ignore",
      env: process.env,
    })
    ;(child as any).unref?.()
  }
}
