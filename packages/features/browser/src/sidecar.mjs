// 浏览器 sidecar：在 Node 进程里跑 Playwright。
// 为什么需要它：Playwright 的 CDP 传输依赖 ws 的 'unexpected-response' 事件，
// 这个事件在 Bun 里没实现，导致 launchPersistentContext 在 Bun 下永远起不来
// （同一台机器、同一个 Chrome，Node 下 0.3s 就能起来）。
// 协议：stdin/stdout 上的换行分隔 JSON。
//   请求 {"id":1,"method":"open","params":{...}}
//   响应 {"id":1,"ok":true,"result":{...}} | {"id":1,"ok":false,"error":"..."}
//   事件 {"event":"frame"|"loading"|"download","data":{...}}

import { chromium } from "playwright-core"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"

const VIEWPORT = { width: 1280, height: 800 }

let context = null
let page = null
let cdp = null
let screencasting = false
let tabs = []
let activeTabId = ""
let tabIdSeq = 0
let startingPage = null

function emit(event, data) {
  try { process.stdout.write(JSON.stringify({ event, data }) + "\n") } catch {}
}

function respond(id, ok, result, error) {
  try {
    process.stdout.write(JSON.stringify(ok ? { id, ok, result: result === undefined ? null : result } : { id, ok, error: String(error || "") }) + "\n")
  } catch {}
}

function executablePath() {
  const candidates = [
    process.env.YUAN_BROWSER_PATH,
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  ].filter(Boolean)
  return candidates.find((item) => fs.existsSync(item)) || null
}

function newTabId() {
  tabIdSeq += 1
  return `t${Date.now().toString(36)}${tabIdSeq}`
}

function attachPage(target) {
  target.setDefaultTimeout(30000)
  const notify = (loading) => emit("loading", { loading, url: target.isClosed() ? "" : target.url() })
  target.on("framenavigated", () => notify(true))
  target.on("domcontentloaded", () => notify(false))
  target.on("load", () => notify(false))
  target.on("popup", (popup) => {
    const record = { id: newTabId(), page: popup }
    tabs.push(record)
    activeTabId = record.id
    page = popup
    attachPage(popup)
    void restartScreencast()
  })
  target.on("download", async (download) => {
    try {
      const name = download.suggestedFilename() || "download"
      const dir = path.join(os.homedir(), "Downloads")
      fs.mkdirSync(dir, { recursive: true })
      const saved = path.join(dir, name)
      await download.saveAs(saved)
      emit("download", { name, path: saved })
    } catch (e) {
      emit("download", { name: "下载失败", path: String(e && e.message ? e.message : e) })
    }
  })
}

async function createPage() {
  if (!context) {
    const exe = executablePath()
    const profile = process.env.YUAN_BROWSER_PROFILE || path.join(os.homedir(), ".yuan", "browser-profile")
    fs.mkdirSync(profile, { recursive: true })
    context = await chromium.launchPersistentContext(profile, {
      ...(exe ? { executablePath: exe } : {}),
      headless: process.env.YUAN_BROWSER_HEADED !== "1",
      viewport: { width: VIEWPORT.width, height: VIEWPORT.height },
      args: ["--disable-blink-features=AutomationControlled", "--window-size=1280,800"],
      timeout: Number(process.env.YUAN_BROWSER_LAUNCH_TIMEOUT || 20000),
    })
  }
  tabs = tabs.filter((record) => !record.page.isClosed())
  if (!tabs.length) {
    const first = context.pages().find((item) => !item.isClosed()) || (await context.newPage())
    const record = { id: newTabId(), page: first }
    tabs.push(record)
    activeTabId = record.id
    page = first
    attachPage(first)
  } else {
    const current = tabs.find((record) => record.id === activeTabId) || tabs[0]
    activeTabId = current.id
    page = current.page
  }
  return page
}

async function ensurePage() {
  if (page && !page.isClosed()) return page
  if (!startingPage) {
    startingPage = createPage().finally(() => { startingPage = null })
  }
  return startingPage
}

async function ensureCdp() {
  await ensurePage()
  if (!cdp) cdp = await context.newCDPSession(page)
  return cdp
}

async function startScreencastInternal(session) {
  session.on("Page.screencastFrame", async (event) => {
    try { await session.send("Page.screencastFrameAck", { sessionId: event.sessionId }) } catch {}
    emit("frame", String(event.data || ""))
  })
  await session.send("Page.startScreencast", {
    format: "jpeg",
    quality: 70,
    maxWidth: VIEWPORT.width,
    maxHeight: VIEWPORT.height,
    everyNthFrame: 1,
  })
  screencasting = true
}

async function startScreencast() {
  try {
    const session = await ensureCdp()
    if (!screencasting) await startScreencastInternal(session)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) }
  }
}

async function restartScreencast() {
  try {
    if (cdp && screencasting) await cdp.send("Page.stopScreencast")
  } catch {}
  screencasting = false
  cdp = null
  try {
    const session = await ensureCdp()
    await startScreencastInternal(session)
  } catch {}
}

async function stopScreencast() {
  try {
    if (cdp && screencasting) await cdp.send("Page.stopScreencast")
  } catch {}
  screencasting = false
}

function panelTabs() {
  tabs = tabs.filter((record) => !record.page.isClosed())
  return tabs.map((record) => ({
    id: record.id,
    url: record.page.url(),
    title: record.page.url(),
    active: record.id === activeTabId,
  }))
}

async function panelNewTab(url) {
  await ensurePage()
  const created = await context.newPage()
  const record = { id: newTabId(), page: created }
  tabs.push(record)
  activeTabId = record.id
  page = created
  attachPage(created)
  if (url && /^https?:\/\//i.test(String(url).trim())) {
    await created.goto(String(url).trim(), { waitUntil: "domcontentloaded" }).catch(() => {})
  }
  await restartScreencast()
  return panelTabs()
}

async function panelSwitchTab(id) {
  const record = tabs.find((item) => item.id === id && !item.page.isClosed())
  if (!record) return panelTabs()
  activeTabId = record.id
  page = record.page
  await restartScreencast()
  return panelTabs()
}

async function panelCloseTab(id) {
  const index = tabs.findIndex((item) => item.id === id)
  if (index >= 0) {
    const [record] = tabs.splice(index, 1)
    try { await record.page.close() } catch {}
  }
  tabs = tabs.filter((item) => !item.page.isClosed())
  if (!tabs.length) {
    page = null
    cdp = null
    screencasting = false
    return []
  }
  if (activeTabId === id || !tabs.some((item) => item.id === activeTabId)) {
    activeTabId = tabs[0].id
    page = tabs[0].page
    await restartScreencast()
  }
  return panelTabs()
}

async function panelNavigate(url) {
  const target = String(url || "").trim()
  if (!/^https?:\/\//i.test(target)) return { ok: false, url: "", error: "只支持 http(s) 网址" }
  try {
    const targetPage = await ensurePage()
    await targetPage.goto(target, { waitUntil: "domcontentloaded" })
    return { ok: true, url: targetPage.url() }
  } catch (e) {
    return { ok: false, url: "", error: String(e && e.message ? e.message : e) }
  }
}

async function panelUrl() {
  return page && !page.isClosed() ? page.url() : ""
}

async function dispatchClick(x, y) {
  const session = await ensureCdp()
  await session.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 })
  await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 })
}

async function dispatchScroll(x, y, deltaY) {
  const session = await ensureCdp()
  await session.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY })
}

async function dispatchKey(key) {
  const targetPage = await ensurePage()
  await targetPage.keyboard.press(String(key || "Enter"))
}

async function dispatchText(text) {
  const targetPage = await ensurePage()
  await targetPage.keyboard.type(String(text || ""))
}

async function panelGoBack() {
  const targetPage = await ensurePage()
  await targetPage.goBack().catch(() => {})
  return targetPage.url()
}

async function panelGoForward() {
  const targetPage = await ensurePage()
  await targetPage.goForward().catch(() => {})
  return targetPage.url()
}

async function panelReload() {
  const targetPage = await ensurePage()
  await targetPage.reload().catch(() => {})
  return targetPage.url()
}

async function panelStop() {
  try {
    const session = await ensureCdp()
    await session.send("Page.stopLoading")
  } catch {}
}

async function panelInsertText(text) {
  if (!text) return
  const session = await ensureCdp()
  await session.send("Input.insertText", { text: String(text) })
}

async function panelSetZoom(factor) {
  const value = Math.min(2, Math.max(0.5, Number(factor) || 1))
  const targetPage = await ensurePage()
  await targetPage.evaluate((z) => {
    document.documentElement.style.zoom = String(z)
  }, value).catch(() => {})
  return value
}

const SNAPSHOT_SCRIPT = `(() => {
  const out = []
  const seen = new Set()
  let n = 0
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"
  }
  const push = (el, role) => {
    if (!el || seen.has(el) || !visible(el)) return
    seen.add(el)
    const ref = "e" + (++n)
    el.setAttribute("data-yuan-ref", ref)
    const text = String(el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.title || "").trim().replace(/\\s+/g, " ").slice(0, 80)
    out.push(role + " [" + ref + "] " + text)
  }
  document.querySelectorAll("a[href]").forEach((el) => push(el, "link"))
  document.querySelectorAll("button, [role=button], input[type=submit], input[type=button]").forEach((el) => push(el, "button"))
  document.querySelectorAll("input:not([type=hidden]), textarea, select, [contenteditable=true]").forEach((el) => push(el, "input"))
  const body = String(document.body && document.body.innerText || "").replace(/\\n{3,}/g, "\\n\\n").slice(0, 4000)
  return "URL: " + location.href + "\\nTitle: " + document.title + "\\n\\n[interactive]\\n" + out.join("\\n") + "\\n\\n[text]\\n" + body
})()`

async function snapshotOf(target) {
  return (await target.evaluate(SNAPSHOT_SCRIPT)) || ""
}

function refSelector(target) {
  const value = String(target || "").trim()
  if (/^e\d+$/.test(value)) return `[data-yuan-ref="${value}"]`
  return value
}

async function browserOpen(url) {
  const target = String(url || "").trim()
  if (!/^https?:\/\//i.test(target)) return { ok: false, output: "", error: "只支持 http(s) 网址" }
  try {
    const targetPage = await ensurePage()
    await targetPage.goto(target, { waitUntil: "domcontentloaded" })
    return { ok: true, output: await snapshotOf(targetPage) }
  } catch (e) {
    return { ok: false, output: "", error: String(e && e.message ? e.message : e) }
  }
}

async function browserSnapshot() {
  try {
    const targetPage = await ensurePage()
    return { ok: true, output: await snapshotOf(targetPage) }
  } catch (e) {
    return { ok: false, output: "", error: String(e && e.message ? e.message : e) }
  }
}

async function browserClick(target) {
  const selector = refSelector(target)
  if (!selector) return { ok: false, output: "", error: "需要 ref（如 e12）或选择器" }
  try {
    const targetPage = await ensurePage()
    await targetPage.locator(selector).first().click()
    await targetPage.waitForLoadState("domcontentloaded").catch(() => {})
    await targetPage.waitForTimeout(500)
    return { ok: true, output: await snapshotOf(targetPage) }
  } catch (e) {
    return { ok: false, output: "", error: String(e && e.message ? e.message : e) }
  }
}

async function browserFill(target, text) {
  const selector = refSelector(target)
  if (!selector) return { ok: false, output: "", error: "需要 ref（如 e12）或选择器" }
  try {
    const targetPage = await ensurePage()
    await targetPage.locator(selector).first().fill(String(text ?? ""))
    return { ok: true, output: "filled" }
  } catch (e) {
    return { ok: false, output: "", error: String(e && e.message ? e.message : e) }
  }
}

async function browserPress(key) {
  try {
    const targetPage = await ensurePage()
    await targetPage.keyboard.press(String(key || "Enter"))
    await targetPage.waitForTimeout(300)
    return { ok: true, output: await snapshotOf(targetPage) }
  } catch (e) {
    return { ok: false, output: "", error: String(e && e.message ? e.message : e) }
  }
}

async function browserScroll(direction) {
  try {
    const targetPage = await ensurePage()
    const delta = /up|上/i.test(String(direction)) ? -800 : 800
    await targetPage.mouse.wheel(0, delta)
    await targetPage.waitForTimeout(300)
    return { ok: true, output: await snapshotOf(targetPage) }
  } catch (e) {
    return { ok: false, output: "", error: String(e && e.message ? e.message : e) }
  }
}

async function browserScreenshot() {
  try {
    const targetPage = await ensurePage()
    const dir = path.join(os.tmpdir(), "yuan-browser")
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, `shot-${Date.now()}.png`)
    await targetPage.screenshot({ path: file })
    return { ok: true, output: file }
  } catch (e) {
    return { ok: false, output: "", error: String(e && e.message ? e.message : e) }
  }
}

async function browserClose() {
  try {
    if (context) await context.close()
  } catch {}
  context = null
  page = null
  cdp = null
  screencasting = false
  tabs = []
  activeTabId = ""
  return { ok: true, output: "closed" }
}

const methods = {
  ping: async () => ({ ok: true }),
  status: async () => ({ running: Boolean(context), url: page && !page.isClosed() ? page.url() : "" }),
  open: (p) => browserOpen(p.url),
  snapshot: () => browserSnapshot(),
  click: (p) => browserClick(p.target),
  fill: (p) => browserFill(p.target, p.text),
  press: (p) => browserPress(p.key),
  scroll: (p) => browserScroll(p.direction),
  screenshot: () => browserScreenshot(),
  close: () => browserClose(),
  panelTabs: () => panelTabs(),
  panelNewTab: (p) => panelNewTab(p.url),
  panelSwitchTab: (p) => panelSwitchTab(p.id),
  panelCloseTab: (p) => panelCloseTab(p.id),
  panelNavigate: (p) => panelNavigate(p.url),
  panelUrl: () => panelUrl(),
  panelGoBack: () => panelGoBack(),
  panelGoForward: () => panelGoForward(),
  panelReload: () => panelReload(),
  panelStop: () => panelStop(),
  panelInsertText: (p) => panelInsertText(p.text),
  panelSetZoom: (p) => panelSetZoom(p.factor),
  dispatchClick: (p) => dispatchClick(p.x, p.y),
  dispatchScroll: (p) => dispatchScroll(p.x, p.y, p.dy),
  dispatchKey: (p) => dispatchKey(p.key),
  dispatchText: (p) => dispatchText(p.text),
  startScreencast: () => startScreencast(),
  stopScreencast: () => stopScreencast(),
  restartScreencast: () => restartScreencast(),
}

// 串行执行：Playwright 在同一批 page 对象上的并发操作容易互相踩，保持和原来
// 单进程异步一致的顺序语义。
let queue = Promise.resolve()

function handleLine(line) {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (!msg || typeof msg !== "object") return
  const { id, method } = msg
  const params = msg.params || {}
  queue = queue.then(async () => {
    try {
      const fn = methods[method]
      if (!fn) {
        if (id !== undefined) respond(id, false, null, `unknown method: ${method}`)
        return
      }
      const result = await fn(params)
      if (id !== undefined) respond(id, true, result)
    } catch (e) {
      if (id !== undefined) respond(id, false, null, String(e && e.message ? e.message : e))
    }
  })
}

let inputBuffer = ""
process.stdin.setEncoding("utf-8")
process.stdin.on("data", (chunk) => {
  inputBuffer += chunk
  let idx
  while ((idx = inputBuffer.indexOf("\n")) >= 0) {
    const line = inputBuffer.slice(0, idx)
    inputBuffer = inputBuffer.slice(idx + 1)
    if (line.trim()) handleLine(line)
  }
})
process.stdin.on("end", () => process.exit(0))
