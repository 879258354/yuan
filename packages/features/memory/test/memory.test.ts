import { describe, expect, test } from "bun:test"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"
import { MemoryStore, MemoryModuleManager, Consolidator, DreamEngine, buildWikiDirectory, executeMemoryTool, executeMemoryRecall } from "../src"

function tmpStore(config = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "yuan-memory-"))
  const store = new MemoryStore(root, { ...config, historyBudgetTokens: 500, wikiBudgetTokens: 300 })
  return { root, store }
}

function cleanup(root: string) {
  try { fs.rmSync(root, { recursive: true, force: true }) } catch {}
}

describe("MemoryStore", () => {
  test("add / dedupe / replace / remove / archive", () => {
    const { root, store } = tmpStore()
    try {
      expect(store.add("user", "喜欢简洁的中文回答")).toContain("已新增")
      expect(store.add("user", "喜欢简洁的中文回答")).toContain("已存在")
      expect(store.add("user", "常用路径 E:\\demo")).toContain("已新增")
      const id = store.entries("user")[0].id
      expect(store.replace("user", id, "偏好简洁、先结论后细节的中文回答")).toContain("已替换")
      expect(store.read("user")).toContain("先结论")
      expect(store.remove("user", "E:\\demo")).toContain("删除")
      expect(store.listArchive().length).toBe(2)
      expect(store.entries("user").length).toBe(1)
      const archived = store.listArchive().find((a) => a.text.includes("E:\\demo"))!
      expect(store.restoreArchive(archived.id)).toContain("已新增")
      expect(store.entries("user").length).toBe(2)
    } finally { cleanup(root) }
  })

  test("budget refuses growth but allows shortening", () => {
    const { root, store } = tmpStore({ userBudgetChars: 120 })
    try {
      store.write("user", "# USER\n\n- 短条目\n")
      expect(store.add("user", "这是一条很长很长的记忆".repeat(20))).toContain("超出")
      expect(store.replace("user", "短条目", "更短")).toContain("已替换")
    } finally { cleanup(root) }
  })

  test("prompt context contains long-term files and pending history only", () => {
    const { root, store } = tmpStore()
    try {
      store.add("user", "用户是独立开发者")
      store.add("core", "用户希望被称呼为老板")
      store.add("memory", "项目运行在 3001 端口")
      store.appendHistory("昨天完成了 Obsidian 导入", "chat-1")
      const ctx = store.buildPromptContext()
      expect(ctx).toContain("CORE（永久核心")
      expect(ctx).toContain("用户希望被称呼为老板")
      expect(ctx).toContain("用户是独立开发者")
      expect(ctx).toContain("项目运行在 3001 端口")
      expect(ctx).toContain("Obsidian 导入")
      store.setCursor(1)
      expect(store.buildPromptContext()).not.toContain("Obsidian 导入")
    } finally { cleanup(root) }
  })

  test("prompt context injects only relevant memory entries when query given", () => {
    const { root, store } = tmpStore()
    try {
      store.add("memory", "项目运行在 3001 端口")
      store.add("memory", "部署文档放在 docs 目录")
      store.add("memory", "用户偏好中文回答")
      const ctx = store.buildPromptContext("项目运行在哪个端口")
      expect(ctx).toContain("相关记忆")
      expect(ctx).toContain("3001 端口")
      // 不相关的条目不再全量灌入
      expect(ctx).not.toContain("部署文档放在 docs")
      expect(ctx).not.toContain("用户偏好中文回答")
      // 无查询时仍保留全量（子代理等场景需要完整背景）
      expect(store.buildPromptContext()).toContain("部署文档放在 docs")
    } finally { cleanup(root) }
  })

  test("真实检索会累计命中，常提的越来越强", () => {
    const { root, store } = tmpStore()
    try {
      store.add("memory", "项目运行在 3001 端口")
      const id = store.entries("memory").find((e) => e.text.includes("3001"))!.id
      expect(store.statsOf("memory", id).hits).toBe(0)
      store.buildRetrievalContext("项目运行在哪个端口")
      expect(store.statsOf("memory", id).hits).toBe(1)
      store.buildRetrievalContext("项目运行在哪个端口")
      expect(store.statsOf("memory", id).hits).toBe(2)
      // CORE/SOUL 已整份注入，相关条目不再重复列在「相关记忆」里（省 token）
      store.add("core", "永远先给结论，项目运行在 3001 端口")
      const ctx = store.buildRetrievalContext("项目运行在哪个端口")
      expect(ctx).toContain("CORE（永久核心")
      const related = ctx.split("### 相关记忆")[1] || ""
      expect(related).not.toContain("永远先给结论")
    } finally { cleanup(root) }
  })

  test("完全不相关的高频记忆不占位置（相关度是闸门）", () => {
    const { root, store } = tmpStore()
    try {
      store.add("memory", "用户喜欢猫")
      store.add("memory", "项目运行在 3001 端口")
      const catId = store.entries("memory").find((e) => e.text.includes("猫"))!.id
      for (let i = 0; i < 30; i++) store.recordHit("memory", catId)
      const ranked = store.rankedEntries("项目运行在哪个端口", 8)
      expect(ranked.some((r) => r.text.includes("猫"))).toBe(false)
      // 再常提，只要这轮没提到，也不塞进上下文
      expect(store.buildRetrievalContext("项目运行在哪个端口")).not.toContain("喜欢猫")
    } finally { cleanup(root) }
  })

  test("IDF 排序：提到独有词的条目排在只共享常见词的前面", () => {
    const { root, store } = tmpStore()
    try {
      // 「项目」满库都是，「端口」只有这条有
      for (const t of ["项目方向一", "项目方向二", "项目方向三", "项目方向四"]) store.add("memory", t)
      store.add("memory", "Web 端口 3002，服务用 start-server.cmd 启动")
      const ranked = store.rankedEntries("项目跑在哪个端口", 8)
      expect(ranked.length).toBeGreaterThan(0)
      expect(ranked[0].text).toContain("端口")
      const generic = ranked.findIndex((r) => r.text.includes("项目方向"))
      // 只共享「项目」的条目：要么被闸门挡掉，要么排在后面
      expect(generic === -1 || generic > 0).toBe(true)
    } finally { cleanup(root) }
  })

  test("记忆变了 IDF 缓存会失效，新增/删除立刻反映在检索里", () => {
    const { root, store } = tmpStore()
    try {
      store.add("memory", "服务端口 8080")
      store.add("memory", "Redis 做缓存")
      expect(store.rankedEntries("Redis 缓存", 3)[0]?.text).toContain("Redis")
      store.remove("memory", "Redis 做缓存")
      expect(store.rankedEntries("Redis 缓存", 3).some((r) => r.text.includes("Redis"))).toBe(false)
    } finally { cleanup(root) }
  })

  test("同义字面兜底：「唱歌」也能召回「点歌」（零 token）", () => {
    const { root, store } = tmpStore()
    try {
      store.add("memory", "用户喜欢即兴小调，可点歌")
      // 让「好」成为常见字（全库 > 2 次）：常见字不该进兜底词表
      for (const t of ["好的做法", "友好界面", "好事多磨"]) store.add("memory", t)
      // 「唱歌」和「点歌」一个 2-gram 都不共享，靠稀有单字「歌」兜底
      const ranked = store.rankedEntries("唱歌", 8)
      expect(ranked.some((r) => r.text.includes("点歌"))).toBe(true)
      expect(store.rankedEntries("你好", 8).length).toBe(0)
      expect(store.rankedEntries("谢谢", 8).length).toBe(0)
      expect(store.rankedEntries("今天天气怎么样", 8).length).toBe(0)
    } finally { cleanup(root) }
  })

  test("recall 换个说法也能用相关度兜底（零 token）", () => {
    const { root, store } = tmpStore()
    try {
      store.add("memory", "Web 服务用 start-server.cmd 启动")
      // 字面命中
      expect(store.recall("start-server")).toContain("start-server")
      // 换个说法，字面撞不上整句，靠 2-gram 相关度补
      const r = store.recall("怎么把服务跑起来")
      expect(r).toContain("start-server")
      expect(r).toContain("相关")
    } finally { cleanup(root) }
  })

  test("accepts object-shaped ops from weak models", () => {
    const { root, store } = tmpStore()
    try {
      const r = store.applyOps("user", {
        add: [{ text: "用户偏好先看结论" }],
        replace: [{ target: "不存在的条目", text: { text: "用户常用 Bun" } }],
      })
      expect(r.applied.length).toBe(2)
      expect(store.read("user")).toContain("用户偏好先看结论")
      expect(store.read("user")).toContain("用户常用 Bun")
    } finally { cleanup(root) }
  })

  test("ambiguous replace/remove does not silently add duplicates", () => {
    const { root, store } = tmpStore()
    try {
      store.write("user", "# USER\n\n- 偏好简洁\n- 偏好中文\n")
      const r = store.applyOps("user", { replace: [{ target: "偏好", text: "偏好英文" }] })
      expect(r.refused.length).toBe(1)
      expect(r.applied.length).toBe(0)
      expect(store.read("user")).not.toContain("偏好英文")
      expect(store.remove("user", "偏好")).toContain("不唯一")
    } finally { cleanup(root) }
  })

  test("memory tool and recall", () => {
    const { root, store } = tmpStore()
    try {
      expect(executeMemoryTool(store, { action: "add", file: "memory", text: "部署用 bun" })).toContain("已新增")
      expect(executeMemoryTool(store, { action: "list", file: "memory" })).toContain("部署用 bun")
      expect(executeMemoryTool(store, { action: "add", file: "core", text: "永远先给结论" })).toContain("已新增")
      expect(executeMemoryTool(store, { action: "remove", file: "core", target: "永远先给结论" })).toContain("只能新增")
      store.remove("memory", "部署用 bun")
      expect(executeMemoryRecall(store, { query: "部署" })).toContain("部署用 bun")
    } finally { cleanup(root) }
  })

  test("history is append-only and never trimmed", () => {
    const { root, store } = tmpStore({ maxHistoryEntries: 2 })
    try {
      store.appendHistory("第一条", "chat-1")
      store.appendHistory("第二条", "chat-1")
      store.appendHistory("第三条", "chat-1")
      // 历史永久保留，不删除、不因超过上限而裁剪
      expect(store.readHistory().map((e) => e.content)).toEqual(["第一条", "第二条", "第三条"])
      // 不产生重复的归档副本
      expect(fs.existsSync(path.join(root, "history-archive.jsonl"))).toBe(false)
    } finally { cleanup(root) }
  })
})

describe("Consolidator", () => {
  test("compresses old messages into history and advances pointer", async () => {
    const { root, store } = tmpStore()
    try {
      const session: any = {
        id: "chat-1", title: "t", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        messages: Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `消息 ${i} 内容` })),
      }
      const c = new Consolidator({ store, model: "fake", chat: async () => ({ content: "SNIP: 测试\n- [durable] 用户在做 Yuan" }), saveSession: () => {} })
      expect(c.shouldConsolidate(session)).toBe(true)
      expect(await c.maybeConsolidate(session)).toBe(true)
      expect(session.memoryConsolidated).toBeGreaterThan(0)
      const h = store.readHistory()
      expect(h.length).toBe(1)
      expect(h[0].content).toContain("Yuan")
      expect(h[0].prompt_visible).toBe(true)
    } finally { cleanup(root) }
  })

  test("falls back to RAW when the model fails", async () => {
    const { root, store } = tmpStore()
    try {
      const session: any = {
        id: "chat-2", title: "t", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        messages: Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `原文 ${i}` })),
      }
      const c = new Consolidator({ store, model: "fake", chat: async () => { throw new Error("boom") }, saveSession: () => {} })
      await c.maybeConsolidate(session)
      expect(store.readHistory()[0].content).toContain("[RAW]")
      expect(store.readHistory()[0].content).toContain("原文")
    } finally { cleanup(root) }
  })
})

describe("DreamEngine", () => {
  test("applies ops, advances cursor, and reuses memory", async () => {
    const { root, store } = tmpStore()
    try {
      store.appendHistory("用户说以后都用中文回答", "chat-1")
      store.appendHistory("项目路径是 E:\\demo", "chat-1")
      const dream = new DreamEngine({
        store, model: "fake",
        chat: async () => ({ content: JSON.stringify({ user: { add: ["用户偏好中文回答"] }, memory: { add: ["项目路径 E:\\demo"] }, soul: { add: [] } }) }),
      })
      const r = await dream.run(true)
      expect(r.status).toBe("ok")
      expect(store.read("user")).toContain("用户偏好中文回答")
      expect(store.read("memory")).toContain("E:\\demo")
      expect(store.getCursor()).toBe(2)
    } finally { cleanup(root) }
  })

  test("core only accepts additions and survives Dream", async () => {
    const { root, store } = tmpStore()
    try {
      store.add("core", "底线：不替用户做危险操作")
      const coreId = store.entries("core")[0].id
      store.appendHistory("用户说以后都先给结论", "chat-1")
      const dream = new DreamEngine({
        store, model: "fake",
        chat: async () => ({ content: JSON.stringify({ core: { add: ["用户要求永远先给结论"], remove: [coreId] }, user: { add: [] }, memory: { add: [] }, soul: { add: [] } }) }),
      })
      const r = await dream.run(true)
      expect(r.status).toBe("ok")
      expect(store.read("core")).toContain("用户要求永远先给结论")
      expect(store.read("core")).toContain("不替用户做危险操作")
      expect(store.getCursor()).toBe(1)
    } finally { cleanup(root) }
  })

  test("keeps the cursor when the model output is not JSON", async () => {
    const { root, store } = tmpStore()
    try {
      store.appendHistory("一条归档", "chat-1")
      const dream = new DreamEngine({ store, model: "fake", chat: async () => ({ content: "我整理好了" }) })
      const r = await dream.run(true)
      expect(r.status).toBe("error")
      expect(store.getCursor()).toBe(0)
      expect(store.loadDreamState().stuckRuns).toBe(1)
    } finally { cleanup(root) }
  })
})

test("atlas groups pages by kind and caps length", () => {
  const md = buildWikiDirectory([
    { title: "Alpha", kind: "wiki", tags: ["a"], content: "第一页内容" },
    { title: "日记", kind: "note", tags: [], content: "今天" },
  ], 400)
  expect(md).toContain("## 知识库（1）")
  expect(md).toContain("## 我的笔记（1）")
  expect(md.length).toBeLessThan(500)
})

describe("MemoryModuleManager（一个项目一个模块）", () => {
  function tmpManager() {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "yuan-memmod-"))
    const global = new MemoryStore(base, { historyBudgetTokens: 500, wikiBudgetTokens: 300 })
    const mgr = new MemoryModuleManager(base, global)
    return { base, global, mgr }
  }

  test("模块存储只维护 MEMORY，不持有全局身份", () => {
    const { base, global, mgr } = tmpManager()
    try {
      const mod = mgr.store("项目A")
      expect(mod.isModule).toBe(true)
      expect(mod.read("core")).toBe("")
      expect(mod.read("soul")).toBe("")
      expect(mod.read("user")).toBe("")
      // 模块目录不生成身份文件
      expect(fs.existsSync(path.join(mod.root, "CORE.md"))).toBe(false)
      expect(fs.existsSync(path.join(mod.root, "MEMORY.md"))).toBe(true)
      // 模块只能写 MEMORY，不能碰全局身份
      expect(mod.add("core", "身份")).toContain("全局身份")
      expect(mod.add("memory", "项目A 用 3001")).toContain("已新增")
      // 模块与全局互不干扰；不同项目互不干扰
      expect(global.read("memory")).not.toContain("项目A 用 3001")
      expect(mgr.store("项目A").read("memory")).toContain("项目A 用 3001")
      expect(mgr.store("项目B").read("memory")).not.toContain("项目A 用 3001")
      // 无项目 → 全局
      expect(mgr.store(undefined)).toBe(global)
      expect(mgr.store("")).toBe(global)
      // list 包含已建模块
      const ids = mgr.list().map((m) => m.id)
      expect(ids).toContain("项目A")
      expect(ids).toContain("项目B")
    } finally { cleanup(base) }
  })

  test("buildProjectRetrievalContext 注入全局身份 + 本项目模块记忆", () => {
    const { base, global, mgr } = tmpManager()
    try {
      const mod = mgr.store("项目A")
      global.add("core", "用户希望被称呼为老板")
      global.add("user", "用户是独立开发者")
      mod.add("memory", "项目A 部署在 3001 端口")
      const ctx = global.buildProjectRetrievalContext("项目A 部署在哪个端口", mod, 8)
      expect(ctx).toContain("CORE（永久核心")
      expect(ctx).toContain("用户希望被称呼为老板")
      expect(ctx).toContain("USER（用户画像）")
      expect(ctx).toContain("用户是独立开发者")
      expect(ctx).toContain("本项目相关记忆")
      expect(ctx).toContain("3001 端口")
      // 没 module 时等价 buildRetrievalContext
      expect(global.buildProjectRetrievalContext("x", undefined, 8)).toBe(global.buildRetrievalContext("x", 8))
    } finally { cleanup(base) }
  })

  test("buildProjectPromptContext 注入全局身份 + 模块 MEMORY/归档/知识目录", () => {
    const { base, global, mgr } = tmpManager()
    try {
      const mod = mgr.store("项目A")
      global.add("user", "用户偏好中文")
      mod.add("memory", "项目A 的关键路径 E:\\项目A\\src")
      mod.appendHistory("项目A 完成了模块化改造", "chat-1")
      const ctx = global.buildProjectPromptContext(mod)
      expect(ctx).toContain("USER（用户画像）")
      expect(ctx).toContain("用户偏好中文")
      expect(ctx).toContain("本项目 MEMORY")
      expect(ctx).toContain("E:\\项目A\\src")
      expect(ctx).toContain("本项目对话归档")
      expect(ctx).toContain("模块化改造")
    } finally { cleanup(base) }
  })

  test("recallAcross 合并模块 + 全局身份", () => {
    const { base, global, mgr } = tmpManager()
    try {
      const mod = mgr.store("项目A")
      global.add("user", "用户是独立开发者")
      mod.add("memory", "项目A 用 Bun 运行")
      const r = global.recallAcross("Bun", mod, 8)
      expect(r).toContain("项目A 用 Bun 运行")
      // 无 module 等价 recall
      expect(global.recallAcross("Bun", undefined, 8)).toBe(global.recall("Bun", 8))
    } finally { cleanup(base) }
  })

  test("Consolidator resolveStore 把项目会话归档到模块", async () => {
    const { base, global, mgr } = tmpManager()
    try {
      const mod = mgr.store("项目A")
      const session: any = {
        id: "chat-p1", projectId: "项目A", title: "t", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        messages: Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `项目A 消息 ${i}` })),
      }
      const c = new Consolidator({
        store: global, model: "fake",
        chat: async () => ({ content: "SNIP: 项目A 的归档" }),
        saveSession: () => {},
        resolveStore: (s) => (s?.projectId ? mgr.store(s.projectId) : undefined),
      })
      expect(await c.maybeConsolidate(session)).toBe(true)
      expect(mod.readHistory().length).toBe(1)
      expect(global.readHistory().length).toBe(0)
    } finally { cleanup(base) }
  })

  test("DreamEngine 在模块存储上整理进模块 MEMORY", async () => {
    const { base, global, mgr } = tmpManager()
    try {
      const mod = mgr.store("项目A")
      mod.appendHistory("项目A 说以后用中文回答", "chat-p1")
      const dream = new DreamEngine({
        store: mod, model: "fake",
        chat: async () => ({ content: JSON.stringify({ user: { add: [] }, memory: { add: ["项目A 偏好中文回答"] }, soul: { add: [] } }) }),
      })
      const r = await dream.run(true)
      expect(r.status).toBe("ok")
      expect(mod.read("memory")).toContain("项目A 偏好中文回答")
      expect(mod.getCursor()).toBe(1)
      // 全局身份不受影响
      expect(global.read("memory")).not.toContain("项目A 偏好中文回答")
    } finally { cleanup(base) }
  })
})
