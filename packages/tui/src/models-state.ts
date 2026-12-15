/**
 * 模型列表拉取的「人话」化。
 *
 * 起因（2026-11-16）：地址 `api.example.com` 的 api 子域被删（NXDOMAIN），
 * `/api/models` 拉不到列表，就静默回退成「只剩配置里那一个模型」。
 * 主人看到的现象是「它能拉很多，怎么就一个？」——完全看不出是地址死了。
 *
 * 所以这里的规矩是：**拉不动必须说清楚为什么**，宁可显示一个红字提示，
 * 也不能让人以为「这个站就一个模型」。
 */

/** 拉取失败的分类 */
export type ModelFetchKind =
  | "no_url"        // 根本没填地址
  | "dns"           // 域名解析不了（域名没了/写错了/没网）
  | "auth"          // 401/403：密钥不对或过期
  | "not_found"     // 404：地址对但路径不对（比如少了 /v1）
  | "rate_limit"    // 429：太频繁
  | "server"        // 5xx：对面挂了
  | "timeout"       // 连太久没回
  | "bad_body"      // 回了 200 但不是模型列表
  | "unknown"       // 其他

export interface ModelFetchFailure {
  kind: ModelFetchKind
  /** 原始报错（简短，给日志用） */
  raw: string
  /** 给主人看的标题 */
  title: string
  /** 给主人看的建议（下一步怎么做） */
  hint: string
  /** 分类名，前端拿它决定图标/颜色 */
  label: string
}

/** 从「报错文本 + 可选 HTTP 状态码」判断是哪种失败。纯函数，方便单测。 */
export function classifyModelFetch(raw: string, status?: number): ModelFetchKind {
  const m = String(raw || "").trim()
  if (!m && !status) return "unknown"
  // 明确的 HTTP 状态码优先：它们比文本里的模糊词可信
  if (status === 401 || status === 403) return "auth"
  if (status === 404) return "not_found"
  if (status === 429) return "rate_limit"
  if (typeof status === "number" && status >= 500) return "server"
  // DNS / 连不上：这类报错最常见的是域名没了、机器没网。
  // 注意放在 5xx 文本判断之前：某些代理会回「502 Bad Gateway」，但根因其实是解析不到。
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|ENETDOWN|\bdns\b|resolve|找不到服务器|无法连接|连不上|unable to connect|connect (?:failed|timeout)|network is unreachable|unreachable/i.test(m)) {
    return "dns"
  }
  // 超时
  if (/timeout|timed out|ETIMEDOUT|超时|deadline/i.test(m)) return "timeout"
  if (/unauthor|invalid[_ ]?(api[_ ]?key|token)|密钥|无效.*key|无效的AppId|missing_api_key|authentication/i.test(m)) return "auth"
  if (/\b401\b|\b403\b/.test(m)) return "auth"
  if (/\b404\b|not found/i.test(m)) return "not_found"
  if (/\b429\b|too many requests|rate.?limit|请求过于频繁|限流/i.test(m)) return "rate_limit"
  if (/\b5\d\d\b|internal server error|bad gateway|service unavailable|gateway timeout/i.test(m)) return "server"
  if (/bad.?json|unexpected token|not json|不是.*json|invalid json/i.test(m)) return "bad_body"
  return "unknown"
}

const TITLES: Record<ModelFetchKind, string> = {
  no_url: "地址没填",
  dns: "地址连不上",
  auth: "密钥不被接受",
  not_found: "地址写错了",
  rate_limit: "请求太频繁",
  server: "对面服务器挂了",
  timeout: "对面没回应",
  bad_body: "这个地址不是模型接口",
  unknown: "拉取失败",
}

const HINTS: Record<ModelFetchKind, string> = {
  no_url: "去设置里填一个模型地址",
  dns: "检查一下设置里的地址，或者看看是不是断网了",
  auth: "密钥不对或过期了，去设置里换一把",
  not_found: "多半是少了 /v1 这样的后缀",
  rate_limit: "等一会儿再点刷新",
  server: "过会儿再试，或者换个地址",
  timeout: "过会儿再试，或者换个地址",
  bad_body: "确认这个地址的接口是 /v1/models",
  unknown: "去设置里看看地址和密钥",
}

/** 把失败整理成给主人看的三段（标题 / 建议 / 原始报错）。 */
export function describeModelFetch(raw: string, status?: number): ModelFetchFailure {
  const kind = classifyModelFetch(raw, status)
  const detail = String(raw || "").trim().slice(0, 120)
  return {
    kind,
    raw: detail,
    title: TITLES[kind] || TITLES.unknown,
    hint: HINTS[kind] || HINTS.unknown,
    label: detail || TITLES[kind],
  }
}

/** HTTP 状态码 → 人话原因（响应体没给有用信息时用） */
export function statusReason(status: number): string {
  return `HTTP ${status}`
}

export interface ModelListState {
  /** 拉到的模型名（失败时为空数组） */
  models: string[]
  /** 有没有拉成功 */
  ok: boolean
  /** 失败详情（成功时 undefined） */
  error?: ModelFetchFailure
  /** 给界面用的一句话 */
  note?: string
}

/**
 * 组装 /api/models 的返回。纯函数：传入「拉到的列表 / 失败原因」，决定界面看到什么。
 *
 * 关键规矩：拉失败时**不许**只回一个模型名就完事，必须把原因带上。
 */
export function buildModelListState(input: {
  fetched: string[]
  current: string
  failure?: { raw: string; status?: number }
}): ModelListState {
  if (input.failure) {
    const err = describeModelFetch(input.failure.raw, input.failure.status)
    return { models: [], ok: false, error: err, note: `${err.title}：${err.hint}` }
  }
  const models = (input.fetched || []).filter(Boolean)
  if (!models.length) {
    const bare: ModelFetchFailure = {
      kind: "bad_body",
      raw: "",
      title: "这个地址没返回模型",
      hint: "确认地址能打开，或者直接在设置里手填模型名",
      label: "空列表",
    }
    return { models: [], ok: false, error: bare, note: `${bare.title}：${bare.hint}` }
  }
  return { models, ok: true }
}