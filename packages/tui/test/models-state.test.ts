import { describe, expect, test } from "bun:test"
import { buildModelListState, classifyModelFetch, describeModelFetch, statusReason } from "../src/models-state"

describe("classifyModelFetch", () => {
  test("域名没了 / 断网 → dns（今天这个坑就是它）", () => {
    expect(classifyModelFetch("ENOTFOUND api.example.com")).toBe("dns")
    expect(classifyModelFetch("getaddrinfo ENOTFOUND api.example.com")).toBe("dns")
    expect(classifyModelFetch("connect ECONNREFUSED 127.0.0.1:443")).toBe("dns")
    expect(classifyModelFetch("fetch failed: Unable to connect")).toBe("dns")
    expect(classifyModelFetch("连不上，请检查网络")).toBe("dns")
  })

  test("401/403 → auth", () => {
    expect(classifyModelFetch("HTTP 401")).toBe("auth")
    expect(classifyModelFetch("unauthorized", 401)).toBe("auth")
    expect(classifyModelFetch("Invalid token", 403)).toBe("auth")
    expect(classifyModelFetch("无效的AppId: sk")).toBe("auth")
  })

  test("404 → not_found", () => {
    expect(classifyModelFetch("HTTP 404")).toBe("not_found")
    expect(classifyModelFetch("Not Found", 404)).toBe("not_found")
  })

  test("429 → rate_limit", () => {
    expect(classifyModelFetch("HTTP 429")).toBe("rate_limit")
    expect(classifyModelFetch("too many requests")).toBe("rate_limit")
  })

  test("5xx → server", () => {
    expect(classifyModelFetch("HTTP 502", 502)).toBe("server")
    expect(classifyModelFetch("bad gateway", 503)).toBe("server")
  })

  test("超时 → timeout", () => {
    expect(classifyModelFetch("The operation timed out")).toBe("timeout")
    expect(classifyModelFetch("ETIMEDOUT")).toBe("timeout")
  })

  test("状态码优先于文本里的模糊词", () => {
    // 500 里也可能带 "not found"，但按状态码算服务器错误
    expect(classifyModelFetch("upstream says not found", 500)).toBe("server")
  })

  test("认不出的兜底 unknown", () => {
    expect(classifyModelFetch("something weird")).toBe("unknown")
    expect(classifyModelFetch("")).toBe("unknown")
  })
})

describe("describeModelFetch", () => {
  test("每种失败都有标题、建议、原始报错", () => {
    const d = describeModelFetch("ENOTFOUND api.example.com")
    expect(d.kind).toBe("dns")
    expect(d.title).toBe("地址连不上")
    expect(d.hint).toContain("地址")
    expect(d.raw).toBe("ENOTFOUND api.example.com")
    expect(d.label).toBeTruthy()
  })

  test("原始报错过长时截断", () => {
    const d = describeModelFetch("x".repeat(500))
    expect(d.raw.length).toBeLessThanOrEqual(120)
  })
})

describe("statusReason", () => {
  test("给出 HTTP 状态码", () => {
    expect(statusReason(401)).toBe("HTTP 401")
  })
})

describe("buildModelListState", () => {
  test("成功：原样返回模型列表，ok=true", () => {
    const s = buildModelListState({ fetched: ["longcat-2.5", "glm-5.3"], current: "longcat-2.5" })
    expect(s.ok).toBe(true)
    expect(s.models).toEqual(["longcat-2.5", "glm-5.3"])
    expect(s.error).toBeUndefined()
  })

  test("失败（域名没了）：models 为空 + 带原因，绝不只回一个模型", () => {
    const s = buildModelListState({
      fetched: [],
      current: "longcat-2.5",
      failure: { raw: "ENOTFOUND api.example.com" },
    })
    expect(s.ok).toBe(false)
    expect(s.models).toEqual([])
    expect(s.error?.kind).toBe("dns")
    expect(s.note).toContain("地址连不上")
    // 关键：不能让界面看起来像「这个站就一个模型」
    expect(s.note).toContain("地址")
  })

  test("失败（401）：提示密钥", () => {
    const s = buildModelListState({ fetched: [], current: "x", failure: { raw: "HTTP 401", status: 401 } })
    expect(s.error?.kind).toBe("auth")
    expect(s.note).toContain("密钥")
  })

  test("空列表（地址对但没返回模型）：bad_body，提示手填", () => {
    const s = buildModelListState({ fetched: [], current: "auto" })
    expect(s.ok).toBe(false)
    expect(s.error?.kind).toBe("bad_body")
    expect(s.note).toContain("手填")
  })

  test("过滤空字符串模型名", () => {
    const s = buildModelListState({ fetched: ["a", "", "b"], current: "a" })
    expect(s.models).toEqual(["a", "b"])
    expect(s.ok).toBe(true)
  })
})