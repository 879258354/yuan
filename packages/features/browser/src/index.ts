// 浏览器内核：Playwright 跑在 Node sidecar 进程里。
// Bun 与 Playwright 的 CDP 传输层不兼容（ws 的 'unexpected-response' 事件在 Bun 里没实现），
// 直接 launchPersistentContext 在 Bun 下永远起不来；同一台机器 Node 下 0.3s 就能起来。
// 本文件只负责 sidecar 进程管理 + JSON-RPC，对上层暴露与原来一致的 API。

import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { fileURLToPath } from "node:url"

export interface BrowserResult {
  ok: boolean
  output: string
  error?: string
}

export interface BrowserTab {
  id: string
  url: string
  title: string
  active: boolean
}

export const VIEWPORT = { width: 1280, height: 800 }

const SIDECAR_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "sidecar.mjs")
const CALL_TIMEOUT = Number(process.env.YUAN_BROWSER_CALL_TIMEOUT || 45000)

type Listener<T> = (data: T) => void

let frameListener: Listener<string> | null = null
let pageWatcher: Listener<{ loading: boolean; url: string }> | null = null
let downloadWatcher: Listener<{ name: string; path: string }> | null = null

export function setFrameListener(fn: Listener<string> | null): void {
  frameListener = fn
}

export function setPageWatcher(fn: Listener<{ loading: boolean; url: string }> | null): void {
  pageWatcher = fn
}

export function setDownloadWatcher(fn: Listener<{ name: string; path: string }> | null): void {
  downloadWatcher = fn
}

interface Pending {
  resolve: (value: any) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

let child: ChildProcess | null = null
let childDead = true
let spawnPromise: Promise<void> | null = null
let nextId = 1
let buffer = ""
const pending = new Map<number, Pending>()

// 进程退出时带走 sidecar，避免留下孤儿 Node 进程。
process.on("exit", () => {
  if (child) {
    try { child.kill() } catch {}
  }
})

function findNodePath(): string | null {
  const explicit = process.env.YUAN_NODE_PATH
  if (explicit && fs.existsSync(explicit)) return explicit
  // 系统没装 Node 时，回落到机器上常见的内置 Node：playwright-go 自带、fnm/nvm 目录。
  // 注意 bun 的 node 包装器不支持执行脚本，必须排除（路径含 bun-node）。
  const local = (process.env.LOCALAPPDATA || "").replace(/\\/g, "/")
  const home = (os.homedir() || "").replace(/\\/g, "/")
  const extra: string[] = []
  if (local) {
    extra.push(`${local}/ms-playwright-go/1.57.0/node.exe`)
    try {
      for (const dir of fs.readdirSync(`${local}/ms-playwright-go`)) {
        extra.push(`${local}/ms-playwright-go/${dir}/node.exe`)
      }
    } catch {}
    extra.push(`${local}/Programs/nodejs/node.exe`, `${local}/fnm/node-versions`)
  }
  if (home) extra.push(`${home}/scoop/apps/nodejs/current/node.exe`, `${home}/.nvm/versions/node`)
  const candidates = [
    "node",
    "node.exe",
    "C:/Program Files/nodejs/node.exe",
    "C:/Program Files (x86)/nodejs/node.exe",
    ...extra,
  ].filter((item) => !item.includes("bun-node"))
  for (const candidate of candidates) {
    try {
      const result = spawnSync(candidate, ["--version"], { encoding: "utf-8", timeout: 5000 })
      if (result.status === 0 && /^v\d+/.test(String(result.stdout || "").trim())) return candidate
    } catch {}
  }
  return null
}

function killChild(): void {
  for (const item of pending.values()) {
    clearTimeout(item.timer)
    item.reject(new Error("浏览器进程已退出"))
  }
  pending.clear()
  if (child) {
    try { child.kill() } catch {}
  }
  child = null
  childDead = true
  spawnPromise = null
}

function startChild(): Promise<void> {
  if (child && !childDead) return Promise.resolve()
  if (spawnPromise) return spawnPromise
  const nodePath = findNodePath()
  if (!nodePath) {
    return Promise.reject(new Error("未找到 Node.js；浏览器功能需要 Node 进程（Playwright 不兼容 Bun）"))
  }

  spawnPromise = new Promise<void>((resolve, reject) => {
    let spawned: ChildProcess
    try {
      spawned = spawn(nodePath, [SIDECAR_PATH], { stdio: ["pipe", "pipe", "pipe"] })
    } catch (e) {
      spawnPromise = null
      reject(e instanceof Error ? e : new Error(String(e)))
      return
    }
    child = spawned
    childDead = false
    const stdout = spawned.stdout
    const stderr = spawned.stderr
    const stdin = spawned.stdin
    if (!stdout || !stderr || !stdin) {
      killChild()
      reject(new Error("浏览器 sidecar 管道初始化失败"))
      return
    }
    stdout.setEncoding("utf-8")
    stdout.on("data", (chunk: string) => {
      buffer += chunk
      let idx = buffer.indexOf("\n")
      while (idx >= 0) {
        const line = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 1)
        if (line.trim()) handleLine(line)
        idx = buffer.indexOf("\n")
      }
    })
    stderr.setEncoding("utf-8")
    stderr.on("data", (chunk: string) => {
      const text = String(chunk).trim()
      if (text) console.log("[BrowserSidecar]", text)
    })
    spawned.on("exit", (code, signal) => {
      const wasAlive = !childDead
      killChild()
      if (wasAlive) console.log(`[BrowserSidecar] 进程退出 code=${code ?? "-"} signal=${signal ?? "-"}`)
    })
    spawned.on("error", (e) => {
      console.log("[BrowserSidecar] 启动失败:", e?.message || e)
      killChild()
    })
    resolve()
  })
  return spawnPromise
}

function handleLine(line: string): void {
  let msg: any
  try { msg = JSON.parse(line) } catch { return }
  if (!msg || typeof msg !== "object") return
  if (typeof msg.event === "string") {
    if (msg.event === "frame") frameListener?.(String(msg.data || ""))
    else if (msg.event === "loading") pageWatcher?.(msg.data as { loading: boolean; url: string })
    else if (msg.event === "download") downloadWatcher?.(msg.data as { name: string; path: string })
    return
  }
  if (typeof msg.id === "number") {
    const item = pending.get(msg.id)
    if (!item) return
    pending.delete(msg.id)
    clearTimeout(item.timer)
    if (msg.ok) item.resolve(msg.result)
    else item.reject(new Error(msg.error || "浏览器操作失败"))
  }
}

async function call<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  await startChild()
  const stdin = child?.stdin
  if (childDead || !child || !stdin) throw new Error("浏览器进程不可用")
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`浏览器操作超时：${method}`))
    }, CALL_TIMEOUT)
    pending.set(id, { resolve, reject, timer })
    try {
      stdin.write(JSON.stringify({ id, method, params }) + "\n")
    } catch (e) {
      pending.delete(id)
      clearTimeout(timer)
      reject(e instanceof Error ? e : new Error(String(e)))
    }
  })
}

// === 以下是对上层暴露的 API，语义与 sidecar 直连时一致 ===

export async function browserOpen(url: string): Promise<BrowserResult> {
  return (await call("open", { url: String(url || "") })) as BrowserResult
}

export async function browserSnapshot(): Promise<BrowserResult> {
  return (await call("snapshot")) as BrowserResult
}

export async function browserClick(target: string): Promise<BrowserResult> {
  return (await call("click", { target: String(target || "") })) as BrowserResult
}

export async function browserFill(target: string, text: string): Promise<BrowserResult> {
  return (await call("fill", { target: String(target || ""), text: String(text ?? "") })) as BrowserResult
}

export async function browserPress(key: string): Promise<BrowserResult> {
  return (await call("press", { key: String(key || "Enter") })) as BrowserResult
}

export async function browserScroll(direction: string): Promise<BrowserResult> {
  return (await call("scroll", { direction: String(direction || "down") })) as BrowserResult
}

export async function browserScreenshot(): Promise<BrowserResult> {
  return (await call("screenshot")) as BrowserResult
}

export async function browserClose(): Promise<BrowserResult> {
  try {
    return (await call("close")) as BrowserResult
  } catch (e: any) {
    return { ok: false, output: "", error: String(e?.message || e) }
  }
}

export async function browserStatus(): Promise<{ running: boolean; url: string }> {
  if (childDead || !child) return { running: false, url: "" }
  try {
    return (await call("status")) as { running: boolean; url: string }
  } catch {
    return { running: false, url: "" }
  }
}

export async function panelTabs(): Promise<BrowserTab[]> {
  if (childDead || !child) return []
  try {
    return ((await call("panelTabs")) as BrowserTab[]) || []
  } catch {
    return []
  }
}

export async function panelNewTab(url?: string): Promise<BrowserTab[]> {
  return ((await call("panelNewTab", { url: String(url || "") })) as BrowserTab[]) || []
}

export async function panelSwitchTab(id: string): Promise<BrowserTab[]> {
  return ((await call("panelSwitchTab", { id: String(id || "") })) as BrowserTab[]) || []
}

export async function panelCloseTab(id: string): Promise<BrowserTab[]> {
  return ((await call("panelCloseTab", { id: String(id || "") })) as BrowserTab[]) || []
}

export async function panelNavigate(url: string): Promise<{ ok: boolean; url: string; error?: string }> {
  return (await call("panelNavigate", { url: String(url || "") })) as { ok: boolean; url: string; error?: string }
}

export async function panelUrl(): Promise<string> {
  if (childDead || !child) return ""
  try {
    return String(((await call("panelUrl")) as string) || "")
  } catch {
    return ""
  }
}

export async function panelGoBack(): Promise<string> {
  return String(((await call("panelGoBack")) as string) || "")
}

export async function panelGoForward(): Promise<string> {
  return String(((await call("panelGoForward")) as string) || "")
}

export async function panelReload(): Promise<string> {
  return String(((await call("panelReload")) as string) || "")
}

export async function panelStop(): Promise<void> {
  await call("panelStop")
}

export async function panelInsertText(text: string): Promise<void> {
  await call("panelInsertText", { text: String(text || "") })
}

export async function panelSetZoom(factor: number): Promise<number> {
  return Number((await call("panelSetZoom", { factor: Number(factor) || 1 })) as number) || 1
}

export async function dispatchClick(x: number, y: number): Promise<void> {
  await call("dispatchClick", { x: Number(x) || 0, y: Number(y) || 0 })
}

export async function dispatchScroll(x: number, y: number, deltaY: number): Promise<void> {
  await call("dispatchScroll", { x: Number(x) || 0, y: Number(y) || 0, dy: Number(deltaY) || 0 })
}

export async function dispatchKey(key: string): Promise<void> {
  await call("dispatchKey", { key: String(key || "Enter") })
}

export async function dispatchText(text: string): Promise<void> {
  await call("dispatchText", { text: String(text || "") })
}

export async function startScreencast(): Promise<{ ok: boolean; error?: string }> {
  return (await call("startScreencast")) as { ok: boolean; error?: string }
}

export async function stopScreencast(): Promise<void> {
  await call("stopScreencast")
}

export async function restartScreencast(): Promise<void> {
  await call("restartScreencast")
}
