// 扫码登录：阿里云盘 / 夸克网盘 / 百度网盘
//
// 三家的共同套路：取一个二维码 token → 前端画码 → 手机 App 扫码确认 → 轮询拿到凭据。
// 凭据形态不同：
//   阿里云盘 → refresh_token（走开放平台换 access_token）
//   夸克网盘 → 一整串 cookie（__pus/__puus/...）
//   百度网盘 → BDUSS + STOKEN（网页接口 cookie 鉴权）
import qrcode from "qrcode-generator"
import type { SyncProviderId } from "./types"
import { fetchJson } from "./utils"

export type LoginState = "waiting" | "scanned" | "success" | "expired" | "error"

export interface LoginView {
  id: string
  provider: SyncProviderId
  state: LoginState
  qr: string
  scanUrl: string
  message: string
  createdAt: number
  expiresAt: number
  account?: string
  error?: string
}

export interface LoginResult extends LoginView {
  credentials?: Record<string, string>
}

interface Session extends LoginResult {
  /** 每家登录用到的临时参数 */
  raw: Record<string, any>
}

const TTL_MS = 180_000
const sessions = new Map<string, Session>()

function newId(): string {
  return `lg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function qrSvg(text: string): string {
  const qr = qrcode(0, "M")
  qr.addData(text)
  qr.make()
  return qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true })
}

function view(s: Session): LoginView {
  return {
    id: s.id,
    provider: s.provider,
    state: s.state,
    qr: s.qr,
    scanUrl: s.scanUrl,
    message: s.message,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    account: s.account,
    error: s.error,
  }
}

function cleanup(): void {
  const now = Date.now()
  for (const [id, s] of sessions) {
    if (now - s.createdAt > TTL_MS + 120_000) sessions.delete(id)
  }
}

// ---------- cookie 小工具 ----------

class CookieJar {
  readonly map = new Map<string, string>()

  absorb(res: Response): void {
    const anyHeaders = res.headers as any
    const list: string[] =
      typeof anyHeaders.getSetCookie === "function" ? anyHeaders.getSetCookie() : []
    for (const raw of list) {
      const first = String(raw).split(";")[0]
      const i = first.indexOf("=")
      if (i <= 0) continue
      this.map.set(first.slice(0, i).trim(), first.slice(i + 1).trim())
    }
  }

  header(): string {
    return [...this.map.entries()].map(([k, v]) => `${k}=${v}`).join("; ")
  }

  has(name: string): boolean {
    return this.map.has(name)
  }
}

async function getWithJar(jar: CookieJar, url: string, headers: Record<string, string> = {}): Promise<Response> {
  const res = await fetch(url, {
    headers: { cookie: jar.header(), "user-agent": UA, ...headers },
    redirect: "manual",
  })
  jar.absorb(res)
  // 处理 3xx：跟随一次，继续收 cookie
  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers.get("location")
    if (loc) {
      const next = new URL(loc, url).toString()
      const res2 = await fetch(next, {
        headers: { cookie: jar.header(), "user-agent": UA, ...headers },
        redirect: "manual",
      })
      jar.absorb(res2)
      return res2
    }
  }
  return res
}

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"

function uuid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === "x" ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

// ---------- 阿里云盘 ----------

async function startAliyun(): Promise<Session> {
  const qs = new URLSearchParams({
    appName: "aliyun_drive",
    fromSite: "52",
    appEntrance: "web",
    isMobile: "false",
    lang: "zh_CN",
    returnUrl: "",
    bizParams: "",
    "_bx-v": "2.0.31",
  })
  const data = await fetchJson(`https://passport.aliyundrive.com/newlogin/qrcode/generate.do?${qs.toString()}`, { signal: AbortSignal.timeout(15000) })
  const d = data?.content?.data
  if (!d?.codeContent) throw new Error("阿里云盘没有返回二维码")
  return {
    id: newId(),
    provider: "aliyun",
    state: "waiting",
    qr: qrSvg(String(d.codeContent)),
    scanUrl: String(d.codeContent),
    message: "用阿里云盘 App 扫码",
    createdAt: Date.now(),
    expiresAt: Date.now() + TTL_MS,
    raw: { ck: String(d.ck || ""), t: String(d.t || "") },
  }
}

async function pollAliyun(s: Session): Promise<void> {
  const body = new URLSearchParams({
    t: s.raw.t,
    ck: s.raw.ck,
    appName: "aliyun_drive",
    appEntrance: "web",
    isMobile: "false",
    lang: "zh_CN",
    returnUrl: "",
    fromSite: "52",
    bizParams: "",
    navlanguage: "zh-CN",
    navPlatform: "MacIntel",
  })
  const data = await fetchJson(
    "https://passport.aliyundrive.com/newlogin/qrcode/query.do?appName=aliyun_drive&fromSite=52&_bx-v=2.0.31",
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded; charset=UTF-8" },
      body: body.toString(),
      signal: AbortSignal.timeout(15000),
    },
  )
  const d = data?.content?.data || {}
  const status = String(d.qrCodeStatus || "")
  if (status === "NEW") s.message = "用阿里云盘 App 扫码"
  else if (status === "SCANED") {
    s.state = "scanned"
    s.message = "已扫码，请在手机上确认"
  } else if (status === "EXPIRED") {
    s.state = "expired"
    s.message = "二维码已过期，点刷新"
  } else if (status === "CANCELED") {
    s.state = "expired"
    s.message = "已取消登录"
  } else if (status === "CONFIRMED") {
    let biz: any = d.bizExt
    if (typeof biz === "string") {
      try {
        biz = JSON.parse(Buffer.from(biz, "base64").toString("utf-8"))
      } catch {
        biz = {}
      }
    }
    const r = biz?.pds_login_result || {}
    if (!r.refresh_token) throw new Error("扫码成功但没拿到 refresh_token")
    s.credentials = {
      refreshToken: String(r.refresh_token),
      driveId: String(r.default_drive_id || ""),
    }
    s.account = String(r.nick_name || r.user_name || "阿里云盘")
    s.state = "success"
    s.message = "登录成功"
  }
}

// ---------- 夸克网盘 ----------

const QUARK_QR_BASE = "https://su.quark.cn/4_eMHBJ"

async function startQuark(): Promise<Session> {
  const qs = new URLSearchParams({ client_id: "532", v: "1.2", request_id: uuid() })
  const data = await fetchJson(
    `https://uop.quark.cn/cas/ajax/getTokenForQrcodeLogin?${qs.toString()}`,
    { headers: { "user-agent": UA, referer: "https://pan.quark.cn/" }, signal: AbortSignal.timeout(15000) },
  )
  const token = data?.data?.members?.token
  if (!token) throw new Error("夸克没有返回二维码 token")
  const payload =
    `${QUARK_QR_BASE}?token=${encodeURIComponent(token)}&client_id=532&ssb=weblogin&uc_param_str=` +
    `&uc_biz_str=S:custom|OPT:SAREA@0|OPT:IMMERSIVE@1|OPT:BACK_BTN_STYLE@0`
  return {
    id: newId(),
    provider: "quark",
    state: "waiting",
    qr: qrSvg(payload),
    scanUrl: payload,
    message: "用夸克 App 扫码",
    createdAt: Date.now(),
    expiresAt: Date.now() + TTL_MS,
    raw: { token },
  }
}

async function pollQuark(s: Session): Promise<void> {
  const qs = new URLSearchParams({
    client_id: "532",
    v: "1.2",
    token: String(s.raw.token),
    request_id: uuid(),
  })
  const data = await fetchJson(
    `https://uop.quark.cn/cas/ajax/getServiceTicketByQrcodeToken?${qs.toString()}`,
    { headers: { "user-agent": UA, referer: "https://pan.quark.cn/" }, signal: AbortSignal.timeout(15000) },
  )
  const code = Number(data?.status)
  if (code === 50004001) {
    s.message = "用夸克 App 扫码"
    return
  }
  if (code === 50004002) {
    s.state = "expired"
    s.message = "二维码已过期，点刷新"
    return
  }
  if (code === 50004004) {
    s.state = "expired"
    s.message = "已取消登录"
    return
  }
  if (code !== 2000000) {
    s.state = "error"
    s.error = String(data?.message || `夸克返回 ${code}`)
    return
  }
  const ticket = data?.data?.members?.service_ticket
  if (!ticket) {
    s.state = "error"
    s.error = "夸克没有返回 service_ticket"
    return
  }
  s.state = "scanned"
  s.message = "正在换取登录状态…"
  const cookie = await exchangeQuarkTicket(String(ticket))
  if (!cookie) throw new Error("扫码成功但没换到 cookie")
  s.credentials = { cookie }
  s.account = "夸克网盘"
  s.state = "success"
  s.message = "登录成功"
}

/** ticket → cookie：必须同一个会话里按顺序走 5 步（参考 openlist-quark-scan） */
async function exchangeQuarkTicket(ticket: string): Promise<string> {
  const jar = new CookieJar()
  const base = { "user-agent": UA, referer: "https://pan.quark.cn/" }
  await getWithJar(jar, "https://uop.quark.cn/", base)
  await getWithJar(jar, "https://pan.quark.cn/", base)
  await getWithJar(
    jar,
    `https://pan.quark.cn/account/info?st=${encodeURIComponent(ticket)}&lw=scan`,
    base,
  )
  await getWithJar(
    jar,
    "https://pan.quark.cn/account/user_login_method_info?fr=pc&platform=pc",
    base,
  )
  await getWithJar(
    jar,
    "https://drive-pc.quark.cn/1/clouddrive/auth/pc/flush?pr=ucpro&fr=pc&uc_param_str=",
    { ...base, "content-type": "application/json" },
  )
  if (!jar.has("__pus") && !jar.has("__puus")) return ""
  return jar.header()
}

// ---------- 百度网盘 ----------

function parseJsonp(text: string): any {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start < 0 || end <= start) return {}
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return {}
  }
}

async function startBaidu(): Promise<Session> {
  const data = await fetchJson("https://passport.baidu.com/v2/api/getqrcode?lp=pc", {
    headers: { "user-agent": UA },
  })
  if (!data?.imgurl) throw new Error("百度没有返回二维码")
  const scanUrl = data.imgurl.startsWith("http") ? String(data.imgurl) : `https://${data.imgurl}`
  return {
    id: newId(),
    provider: "baidu",
    state: "waiting",
    qr: qrSvg(scanUrl),
    scanUrl,
    message: "用百度 App 扫码",
    createdAt: Date.now(),
    expiresAt: Date.now() + TTL_MS,
    raw: { sign: String(data.sign || "") },
  }
}

async function pollBaidu(s: Session): Promise<void> {
  const qs = new URLSearchParams({ channel_id: String(s.raw.sign), callback: "yuan" })
  let text = ""
  try {
    const res = await fetch(`https://passport.baidu.com/channel/unicast?${qs.toString()}`, {
      headers: { "user-agent": UA, referer: "https://passport.baidu.com/" },
      signal: AbortSignal.timeout(8000),
    })
    text = await res.text()
  } catch {
    // 百度这个接口是长轮询，没扫码就会挂到超时；当作「还没扫」继续下一轮
    s.message = "用百度 App 扫码"
    return
  }
  const outer = parseJsonp(text)
  if (!outer?.channel_v) {
    s.message = "用百度 App 扫码"
    return
  }
  let inner: any = outer.channel_v
  if (typeof inner === "string") {
    try {
      inner = JSON.parse(inner)
    } catch {
      inner = {}
    }
  }
  const v = String(inner?.v || "")
  if (!v) {
    s.message = "用百度 App 扫码"
    return
  }
  s.state = "scanned"
  s.message = "正在换取登录状态…"
  const jar = new CookieJar()
  const loginRes = await fetch(
    `https://passport.baidu.com/v3/login/main/qrbdusslogin?bduss=${encodeURIComponent(v)}&u=https%3A%2F%2Fpan.baidu.com%2F`,
    {
      headers: { "user-agent": UA, referer: "https://passport.baidu.com/" },
      redirect: "manual",
    },
  )
  jar.absorb(loginRes)
  let sessionJson: any = {}
  try {
    sessionJson = await loginRes.json()
  } catch {}
  const sess = sessionJson?.data?.session || {}
  if (sess.bduss) jar.map.set("BDUSS", String(sess.bduss))
  if (sess.stoken) jar.map.set("STOKEN", String(sess.stoken))
  if (!jar.has("BDUSS")) {
    s.message = "等待手机上确认…"
    s.state = "waiting"
    return
  }
  const cookie = jar.header()
  // 用 pan 的 bdstoken 接口验一下，没过就继续等
  try {
    const verify = await fetch(
      'https://pan.baidu.com/api/gettemplatevariable?clienttype=0&app_id=250528&web=1&fields=["bdstoken"]',
      { headers: { cookie, "user-agent": UA, referer: "https://pan.baidu.com/" } },
    )
    const j: any = await verify.json()
    if (!j?.result?.bdstoken) throw new Error("no bdstoken")
  } catch {
    s.message = "等待手机上确认…"
    s.state = "waiting"
    return
  }
  s.credentials = { cookie }
  s.account = "百度网盘"
  s.state = "success"
  s.message = "登录成功"
}

// ---------- 对外 ----------

export async function startLogin(provider: SyncProviderId): Promise<LoginView> {
  cleanup()
  let s: Session
  if (provider === "quark") s = await startQuark()
  else if (provider === "baidu") s = await startBaidu()
  else s = await startAliyun()
  sessions.set(s.id, s)
  return view(s)
}

export async function pollLogin(id: string): Promise<LoginResult | null> {
  const s = sessions.get(id)
  if (!s) return null
  if (s.state === "success" || s.state === "error") {
    if (s.state === "success") sessions.delete(id)
    return s
  }
  if (Date.now() > s.expiresAt) {
    s.state = "expired"
    s.message = "二维码已过期，点刷新"
    return s
  }
  const before = s.state
  try {
    if (s.provider === "quark") await pollQuark(s)
    else if (s.provider === "baidu") await pollBaidu(s)
    else await pollAliyun(s)
  } catch (e: any) {
    s.state = "error"
    s.error = String(e?.message || e)
    s.message = "登录失败"
  }
  if (s.state === "success") {
    sessions.delete(id)
    return s
  }
  if (s.state === "scanned" && before !== "scanned") {
    // 只是状态推进，继续轮询
  }
  return s
}
