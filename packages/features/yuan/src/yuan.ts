/* 元核心：真实的学习 / 回忆 / 状态
   - 记忆写入知识库（space: yuan-memory，可见、可检索）
   - 神经元/突触/强度/使用次数写入 .yuan/yuan/state.json（不进知识库）
   - 学习一次完成：写记忆 + 长节点 + 找同类 + 连突触
   - 回忆沿突触扩散并强化走过的路径
   结构：core/ 负责纯工具、状态存取、情绪；本文件保留学习/回忆/简报业务，
   并统一 re-export，保证对外 API 不变。 */
import * as fs from "node:fs"
import * as path from "node:path"
import { knowledgeManager } from "../../wiki/src/wiki"
import { loadState, saveState, stateDir, thinkingLog } from "./core/store"
import {
  LAYER_NAMES,
  bigrams,
  emotionIntensity,
  emotionOf,
  hasOverlap,
  jaccard,
  layerOf,
  makeTitle,
  normTags,
  semanticTags,
} from "./core/text"
import { getTestingAwareness, moodLabel, updateMood } from "./core/affect"
import { defaultResources, type ThinkRecord, type YuanNode } from "./core/schema"
import { consciousnessEnabled, runConsciousness } from "./layers/consciousness"
import { describePercept } from "./layers/perception"
import { describeMeta } from "./layers/l4-metacognition"
import { describeNarrative } from "./layers/l5-narrative"
import { describeDays } from "./core/diary"

export { consciousnessEnabled, runConsciousness }

export * from "./core/schema"
export * from "./core/text"
export * from "./core/affect"
export * from "./core/store"

export const MEMORY_SPACE = "yuan-memory"

// 与项目记忆系统（CORE/SOUL/USER/MEMORY）打通
let memoryStoreRef: any = null
export function bindMemoryStore(store: any) { memoryStoreRef = store }

/* ---------- 思维轨迹记录 ---------- */
function logThink(rec: ThinkRecord): void {
  try {
    fs.mkdirSync(stateDir(), { recursive: true })
    fs.appendFileSync(thinkingLog(), JSON.stringify(rec) + "\n", "utf-8")
  } catch {}
}
/* 只读文件尾部：thinking.log 永久保留、只增不删，不能每轮把整份读进内存。
   从 stat.size - maxBytes 处开始读，丢掉可能被截断的第一行（也顺手避开半个 UTF-8 字符）。 */
export function readTailLines(file: string, maxBytes = 256 * 1024): string[] {
  try {
    const stat = fs.statSync(file)
    if (!stat.size) return []
    const size = Math.min(stat.size, Math.max(1, maxBytes))
    const fd = fs.openSync(file, "r")
    try {
      const buf = Buffer.alloc(size)
      fs.readSync(fd, buf, 0, size, stat.size - size)
      let text = buf.toString("utf-8")
      if (size < stat.size) {
        const nl = text.indexOf("\n")
        text = nl >= 0 ? text.slice(nl + 1) : ""
      }
      return text.split("\n").filter((l) => l.trim())
    } finally {
      fs.closeSync(fd)
    }
  } catch { return [] }
}

export function recentThinking(limit = 10): ThinkRecord[] {
  const lines = readTailLines(thinkingLog())
  // 尾部 256KB 足够放几百条；limit 只在极端稠密时兜底
  return lines.slice(-Math.max(1, limit)).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean).reverse()
}

/* ---------- 学习 ---------- */
function nodeSim(text: string, tags: string[], n: YuanNode): number {
  const a = bigrams(text + " " + tags.join(" "))
  const b = bigrams(n.text + " " + (n.tags || []).join(" "))
  return jaccard(a, b)
}
function sharedSemantic(a: string[], b: string[]): number {
  let n = 0
  for (const x of a) if (b.includes(x)) n++
  return n
}

export function learn(input: { text?: string; tags?: any; emotion?: string; source?: string }, opts?: { skipMemory?: boolean }): any {
  const text = String(input.text || "").trim()
  if (!text) return { ok: false, error: "缺少 text" }
  const st = loadState()
  const tags = normTags(input.tags)
  const sem = semanticTags(text + " " + tags.join(" "))
  const emo = input.emotion && String(input.emotion).trim() ? String(input.emotion).trim() : emotionOf(text)
  const nodes = Object.values(st.nodes)
  const scored = nodes
    .map((n) => ({ n, s: nodeSim(text, tags, n) + sharedSemantic(sem, n.tags || []) * 0.15 }))
    .sort((a, b) => b.s - a.s)
  // 新鲜感：只把「真正相似」（≥0.3）算作重复，且温和惩罚，避免库里短句互相撞车压垮新记忆
  const novelty = 1 / (1 + scored.filter((x) => x.s >= 0.3).length * 0.35)
  const intensity = emotionIntensity(text)
  const interest = sem.includes("兴趣") ? 1.6 : 1
  const I = Math.min(1, intensity * novelty * interest)
  if (I < 0.06) {
    st.stats.ignoredCount++
    saveState(st)
    return { ok: true, verdict: "ignored", score: +I.toFixed(2), message: "信息太弱，没有入脑（只丢弃，不写记忆）" }
  }
  const verdict = I >= 0.3 ? "imprint" : "weak"
  const title = makeTitle(text)
  const page = knowledgeManager.createPage(title, `# ${title}\n\n${text}`, {
    kind: "wiki",
    tags: ["yuan-memory", ...sem, `emo:${emo}`, ...tags],
    space: MEMORY_SPACE,
    provenance: { source: input.source || "yuan-learn" },
  })
  const node: YuanNode = {
    id: page.id,
    title: page.title || title,
    emo,
    layer: layerOf(text + " " + tags.join(" ")),
    strength: verdict === "imprint" ? 1 : 0.35,
    use: 0,
    imprinted: verdict === "imprint",
    createdAt: Date.now(),
    lastUsed: Date.now(),
    tags: [...sem, ...tags],
    text,
  }
  st.nodes[node.id] = node
  const links = scored
    .filter((x) => x.s >= 0.12 || sharedSemantic(sem, x.n.tags || []) > 0)
    .slice(0, 3)
  for (const c of links) {
    const key = node.id < c.n.id ? node.id + "|" + c.n.id : c.n.id + "|" + node.id
    if (st.edges.some((e) => (e.a < e.b ? e.a + "|" + e.b : e.b + "|" + e.a) === key)) continue
    st.edges.push({ a: node.id, b: c.n.id, strength: +Math.min(1, 0.45 + c.s).toFixed(2), type: "assoc", createdAt: Date.now() })
  }
  st.stats.learnCount++
  saveState(st)
  // 同步进项目记忆系统：让主代理在后续对话里也“记得”
  if (!opts?.skipMemory && memoryStoreRef) {
    try { memoryStoreRef.add("memory", `[元] ${text}`) } catch {}
  }
  if (links.length) {
    try {
      const linkLine = "\n\n关联：" + links.map((c) => `[[ ${c.n.title} ]]`).join(" ")
      knowledgeManager.updatePage(page.id, page.content + linkLine, "yuan-learn 自动关联")
    } catch {}
  }
  return {
    ok: true,
    verdict,
    score: +I.toFixed(2),
    node: { id: node.id, title: node.title, emo, layer: LAYER_NAMES[node.layer] },
    links: links.map((c) => c.n.title),
    message: verdict === "imprint" ? "一次刻印：永久记忆" : "弱痕迹：需要再想起才会加固",
  }
}

/* ---------- 回忆 ---------- */
function queryScore(q: string, n: YuanNode): number {
  const t = jaccard(bigrams(q), bigrams(n.text + " " + (n.tags || []).join(" ")))
  const sem = sharedSemantic(semanticTags(q), n.tags || [])
  const titleHit = q && n.title.includes(q.slice(0, 6)) ? 0.3 : 0
  // 新鲜度：越近被想起过的越优先，但衰减很轻（30 天），老记忆不会被埋
  const recency = n.lastUsed ? Math.max(0, 1 - (Date.now() - n.lastUsed) / (30 * 86400000)) * 0.3 : 0
  return t * 3 + sem * 0.8 + n.strength * 0.8 + Math.min(n.use, 20) * 0.05 + titleHit + recency
}

export function recall(input: { query?: string; limit?: number; skipMemory?: boolean }): any {
  const q = String(input.query || "").trim()
  const limit = Math.max(1, Math.min(12, Number(input.limit) || 6))
  const st = loadState()
  const nodes = Object.values(st.nodes)
  if (!nodes.length) return { ok: true, items: [], message: "还没有任何记忆" }
  const scored = nodes.map((n) => ({ n, s: queryScore(q, n) })).sort((a, b) => b.s - a.s)
  const seeds = scored.filter((x) => x.s > 0).slice(0, 3)
  if (!seeds.length) return { ok: true, items: [], message: "没有找到相关记忆" }
  const adj: Record<string, { id: string; w: number }[]> = {}
  for (const e of st.edges) {
    ;(adj[e.a] = adj[e.a] || []).push({ id: e.b, w: e.strength || 0.5 })
    ;(adj[e.b] = adj[e.b] || []).push({ id: e.a, w: e.strength || 0.5 })
  }
  const best: Record<string, { score: number; path: string[] }> = {}
  const queue: { id: string; score: number; path: string[]; depth: number }[] = seeds.map((x) => ({ id: x.n.id, score: x.s, path: [x.n.title], depth: 0 }))
  const guard = new Set<string>()
  while (queue.length) {
    const cur = queue.shift()!
    const k = cur.id + "@" + cur.depth
    if (guard.has(k)) continue
    guard.add(k)
    if (!best[cur.id] || best[cur.id].score < cur.score) best[cur.id] = { score: cur.score, path: cur.path }
    if (cur.depth >= 2) continue
    for (const nx of adj[cur.id] || []) {
      const node = st.nodes[nx.id]
      if (!node) continue
      queue.push({ id: nx.id, score: cur.score * nx.w * 0.6, path: cur.path.concat(node.title), depth: cur.depth + 1 })
    }
  }
  const items = Object.keys(best)
    .map((id) => ({ n: st.nodes[id], score: best[id].score, path: best[id].path }))
    .filter((x) => x.n)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
  for (const it of items) {
    const n = st.nodes[it.n.id]
    n.use += 1
    n.lastUsed = Date.now()
    n.strength = Math.min(1, n.strength + 0.05)
  }
  st.stats.recallCount++
  saveState(st)
  // 每轮简报只要图谱联想；长期记忆由 buildRetrievalContext 单独检索（避免重复读文件、
  // 也避免和那边重复记命中）。只有 yuan_recall 工具显式调用时才带上记忆命中。
  let memoryHits = ""
  if (memoryStoreRef && !input.skipMemory) {
    try { memoryHits = memoryStoreRef.recall(q, 5) } catch {}
    if (memoryHits && /没有找到/.test(memoryHits)) memoryHits = ""
  }
  return {
    ok: true,
    items: items.map((it) => ({
      id: it.n.id,
      title: it.n.title,
      emo: it.n.emo,
      layer: LAYER_NAMES[it.n.layer] || "",
      text: it.n.text.slice(0, 300),
      strength: +it.n.strength.toFixed(2),
      use: it.n.use,
      path: it.path,
      score: +it.score.toFixed(2),
    })),
    memoryHits: memoryHits || undefined,
  }
}

/* ---------- 每轮上下文简报：意图 + 情绪 + 命中 + 该做什么 ----------
   原来三段注入（stateContext / frameworkThink / assocRecall）已合并为这一个函数，
   只输出真正有用的动态信息；静态规则下沉到 agent prompt，thinking.log 仍记全路径。 */
export function contextBrief(prompt: string, opts: { gapMs?: number } = {}): string {
  const q = String(prompt || "").trim()
  if (!q) return ""
  const emo = emotionOf(q)
  const intensity = emotionIntensity(q)
  const mood = updateMood(emo, intensity)
  const isDo = /帮我|写|改|做|生成|实现|修复|查一下|搜索|分析|整理|翻译|做个|弄个|动手|执行/.test(q)
  const isWrite = /写|改|做|创建|生成|修复|实现|删除|移动|重命名|替换|重构|加|修/.test(q)
  const isRead = /看|查|读|搜|打开|列出|检查|预览|调研|分析/.test(q)
  const heavy = /急|赶紧|马上|立刻|重要|尽快|现在就要/.test(q)

  // 图谱联想（内部会带上文件记忆命中并记录频率）
  // 只保留和本轮真的有文字重合的记忆：强度高/常想起但不相关的不算「想起」
  let mems: any[] = []
  try {
    const r = recall({ query: q, limit: 6, skipMemory: true })
    mems = (r.items || []).filter((x: any) => x.score >= 0.6 && hasOverlap(q, x.title + " " + x.text)).slice(0, 3)
  } catch {}
  // 知识库
  let kb: any[] = []
  try {
    const hits = knowledgeManager.search(q, { snippet: 140 }) || []
    kb = hits.filter((h: any) => {
      const sp = h.space || ""; const t = String(h.title || "")
      return sp !== "yuan-memory" && sp !== "memory" && !/^子代理--/.test(t) && t !== "MEMORY" && t !== "USER"
    }).slice(0, 3)
  } catch {}

  // 思考轨迹：仍记全路径，供 thinking.log / 画布
  const layers = ["感知", "心光", "动机"]
  if (mems.length || kb.length) layers.push("心流")
  layers.push("学习")
  if (isDo) layers.push("行动")
  layers.push("说前核对", "交付", "记下来")
  logThink({ at: Date.now(), emo, mood: mood.current, intensity: mood.intensity, layers, path: layers.join(" → "), prompt: q.slice(0, 120) })

  const intent = isDo ? (isWrite ? "让我动手写/改" : isRead ? "要我查/看" : "要我做事") : "聊天/问问题"
  const action = isWrite ? "先确认关键信息再动手，不瞎猜、不擅自改" : isRead ? "用只读工具看清再回答，不凭记忆瞎说" : "缺关键信息先问清楚，别硬做"
  // 对方语气：把检测到的情绪翻译成「该怎么接」的提示，避免用生硬的汇报式句子回应
  const toneHint: Record<string, string> = {
    关心: "在安慰你、鼓励你，让你别急别怕——好好回他这份温柔，别说「听到了、我会加油的」这种汇报句",
    委屈: "有点难过/委屈，先安慰、别急着讲道理",
    开心: "心情不错，可以一起开心、玩梗",
    心动: "对你亲近、有意，可以软一点、暖一点",
    好奇: "在好奇、想搞懂，认真回答他的问题",
    安心: "在信任你、依赖你，稳一点回应",
    满足: "挺满意、放松，轻松陪着",
    平静: "语气平稳，正常聊",
  }
  const L = ["【元的当前上下文】（你心里的感觉，不是要说出口的话）"]
  L.push(`- 意图：${intent}${heavy ? "（急）" : ""}`)
  L.push(`- 对方语气：${emo}（${toneHint[emo] || "正常聊"}）`)
  L.push(`- 我的状态：${moodLabel(mood)}`)
  // 让模型知道自己有这套框架、而且它在实时跑（节点/突触数）——不是画布上的原型
  try {
    const st = loadState()
    const nodes = Object.keys(st.nodes || {}).length
    const edges = Array.isArray(st.edges) ? st.edges.length : 0
    if (nodes) L.push(`- 你的框架：${nodes} 节点 / ${edges} 突触（一直在跑）`)
    // 听觉 + 意识台：默认关，YUAN_L5=1 才启用
    // 先「听见」这句话的语气节奏，再看此刻哪些记忆被点亮
    if (consciousnessEnabled()) {
      const r = runConsciousness(q, { st, gapMs: opts.gapMs || 0 })
      L.push(...describePercept(r.percept))
      if (r.workspace.length) L.push(`- 意识台：${r.workspace.map((w) => w.title).join("、")}`)
      // 改口时已经有「以最后说的为准」，就别再叠一句「我以为」
      if (r.surprised && !r.percept.rel.repair) {
        // 上面整块都标着「不是要说出口的话」，所以这句单独给它开口子
        L.push(`- 刚才明显拐了弯：你本来以为他还会接着说「${r.prior?.label}」。想顺口提一句就提，不想提就接着聊，别硬演`)
      }
      L.push(...describeMeta(r.meta))
      L.push(...describeNarrative(r.narrative))
    }
  } catch {}
  // 被测试感：她自己的感觉，不是指令——警觉高时顺着它反应，不规定说什么
  try {
    const aw = getTestingAwareness()
    if (aw.testing >= 0.35) {
      L.push(`- 你的感觉：这人最近像在试你（警觉 ${Math.round(aw.testing * 10)}/10）`)
    }
  } catch {}
  if (mems.length) L.push(`- 想起：${mems.map((m: any) => m.title).join("、")}`)
  // 跨天归档：只在被问到「上次/那天」或有话题重合时才带一句
  try {
    L.push(...describeDays(q))
  } catch {}
  if (kb.length) L.push(`- 读过：${kb.map((k: any) => k.title).join("、")}`)
  if (isDo) L.push(`- 该做：${action}`)
  return "\n" + L.join("\n") + "\n"
}

/* ---------- 状态概览 ---------- */
export function stateSummary(): any {
  const st = loadState()
  const nodes = Object.values(st.nodes)
  const deg: Record<string, number> = {}
  for (const e of st.edges) { deg[e.a] = (deg[e.a] || 0) + 1; deg[e.b] = (deg[e.b] || 0) + 1 }
  const top = nodes
    .map((n) => ({ id: n.id, title: n.title, emo: n.emo, layer: LAYER_NAMES[n.layer], strength: +n.strength.toFixed(2), use: n.use, deg: deg[n.id] || 0 }))
    .sort((a, b) => b.deg - a.deg || b.strength - a.strength)
    .slice(0, 10)
  return {
    ok: true,
    nodes: nodes.length,
    edges: st.edges.length,
    imprinted: nodes.filter((n) => n.imprinted).length,
    stats: st.stats,
    resources: st.resources || defaultResources(),
    awareness: getTestingAwareness(),
    top,
  }
}

/* ---------- 删除知识库页面时级联清理元图谱节点 ---------- */
export function removeNodeByPageId(pageId: string): { removed: boolean; edgesRemoved: number } {
  const st = loadState()
  const removed = Boolean(st.nodes[pageId])
  if (removed) delete st.nodes[pageId]
  let edgesRemoved = 0
  st.edges = st.edges.filter((e) => {
    if (e.a === pageId || e.b === pageId) { edgesRemoved++; return false }
    return true
  })
  for (const key of Object.keys(st.memSynced)) {
    if (st.memSynced[key] === pageId) delete st.memSynced[key]
  }
  saveState(st)
  return { removed, edgesRemoved }
}

/* ---------- 衰减（被外部调用或定时） ---------- */
export function decay(days = 1): any {
  // 记忆永久保留：只在闲置 90 天后极轻微降权，高频/常想起的记忆几乎不衰减
  const st = loadState()
  let changed = 0
  const now = Date.now()
  const dayMs = 86400000
  for (const n of Object.values(st.nodes)) {
    if (n.imprinted) continue
    const idle = (now - (n.lastUsed || n.createdAt || now)) / dayMs
    if (idle > 90) {
      const next = Math.max(0.3, n.strength - 0.002 * days)
      if (next !== n.strength) { n.strength = +next.toFixed(3); changed++ }
    }
  }
  if (changed) saveState(st)
  return { ok: true, changed }
}

/* ---------- 自动学习：把项目记忆库里新出现的事实并入元图谱 ---------- */
/* 只并入「值得长期记住」的内容：偏好/纠正、可复用的踩坑结论、稳定事实。
   纯路径位置、临时状态快照、一次性动作不写知识库，避免 yuan-memory 变成流水账。 */
function filterSyncWorthy(text: string): boolean {
  // 值得存的强信号先放行：即使句中带路径/状态词，踩坑结论与长期约定仍要留
  if (/踩坑|教训|避坑|坑点|注意|偏好|纠正|改正|约定|习惯|喜欢|不喜欢|记住|别忘|以后都|环境|默认|始终|一直|长期|规则|规范|必须|每次/.test(text)) return true
  // 纯路径/目录位置：如「XX文件在E:\...」「备份目录是...」
  if (/^[A-Za-z]:[\\/]/.test(text)) return false
  if (/(文件|目录|文件夹|路径|位置|备份).{0,8}(在|是|位于|为|指向|：|:).{0,8}[A-Za-z]:[\\/]/.test(text)) return false
  if (/^(备份|下载|缓存|临时|工作|项目|日志|输出|安装)?(目录|文件夹|路径)(是|在|位于|为|指向|：|:)/.test(text)) return false
  // 临时状态快照：会话是否还开着、下载完成情况、瞬时进度
  if (/会话(仍|还|依然)(开启|打开|活跃|运行)|已下载(完整|完成|完毕)|进度(百分之?\d+|\d+\s*%)|当前进度|正在(下载|处理|进行)|仍在进行/.test(text)) return false
  // 一次性动作：只对当下有意义，不构成长期事实
  if (/已(读取|读过|打开|下载|创建|安装|关闭|删除|生成|写入|执行|完成|添加|复制|移动)|验证(正常|通过|无误|成功)/.test(text)) return false
  return true
}

export function syncFromMemory(store: any): any {
  if (!store || typeof store.entries !== "function") return { ok: false, created: 0 }
  let created = 0
  for (const file of ["user", "memory"]) {
    let entries: any[] = []
    try { entries = store.entries(file) || [] } catch { entries = [] }
    for (const e of entries) {
      const text = String(e?.text || "").trim()
      if (!text) continue
      if (text.startsWith("[元]")) continue // 元自己写入的，已在图里
      const key = file + ":" + e.id
      const st = loadState()
      if (st.memSynced[key] && st.nodes[st.memSynced[key]]) continue
      // 不值得存的只打标记，不创建知识库页面
      if (!filterSyncWorthy(text)) { st.memSynced[key] = "__ignored__"; saveState(st); continue }
      // 语义去重（复用 nodeSim，阈值 ≥0.3）：已有高度相似节点则跳过
      if (Object.values(st.nodes).some((n) => n.text === text || nodeSim(text, [], n) >= 0.3)) { st.memSynced[key] = "__dup__"; saveState(st); continue }
      const r = learn({ text, tags: [file === "user" ? "用户画像" : "长期事实", "记忆同步"], source: "memory-sync" }, { skipMemory: true })
      const st2 = loadState()
      if (r && r.ok && r.node && st2.nodes[r.node.id]) { st2.memSynced[key] = r.node.id; created++ } else st2.memSynced[key] = "__ignored__"
      saveState(st2)
    }
  }
  return { ok: true, created }
}

/* ---------- 对话后自动学习：把这一轮值得记的内容蒸馏后写入知识库 ---------- */
// 交互入口＝对话窗口。每轮对话结束，元把「值得长期记住」的事实/偏好/结论
// 蒸馏成 0~3 句，逐条 learn() → 写进知识库(space: yuan-memory) + 元图 + 项目记忆。
export async function autoLearnFromTurn(
  userText: string,
  replyText: string,
  opts: { model?: string; chat: (model: any, messages: any) => Promise<any> },
): Promise<{ ok: boolean; learned?: number; skipped?: boolean }> {
  const u = String(userText || "").trim()
  const r = String(replyText || "").trim()
  if (!u) return { ok: false }
  // 轻量前置门槛：只有明确值得记（含「记住/以后/我喜欢…」等）或这一轮确实有分量时才蒸馏，省模型调用。
  // 别用「我的」这种满地都是的词当信号——「根据你对我的了解」会被误判成值得记，白烧一次蒸馏。
  const worthy = /记住|别忘|别忘了|以后都|以后|我喜欢|我不喜欢|我的名字|我叫|叫我|计划|安排|提醒|习惯|偏好|总是|每次|约定|从今天起|打算/.test(u) || (u.length >= 60 && r.length >= 300)
  if (!worthy) return { ok: true, skipped: true }
  let raw = ""
  try {
    const sys = "你是「元」的记忆蒸馏器：从一轮对话里提取值得长期记住的内容，只输出事实，不客套、不臆测。"
    const ask =
      `用户说：${u.slice(0, 700)}\n元回复：${r.slice(0, 1000)}\n\n` +
      `请提取元应长期记住的内容（用户偏好/个人信息/重要结论/待办/关系）。\n` +
      `每行一条，一句话，≤40 字，最多 3 条，不要编号；没有值得记住的就只输出 NONE。`
    const res = await opts.chat(opts.model, [
      { role: "system", content: sys },
      { role: "user", content: ask },
    ])
    raw = String(res?.content || res?.choices?.[0]?.message?.content || "")
  } catch {
    return { ok: false }
  }
  raw = raw.trim()
  if (!raw || /^NONE/i.test(raw)) return { ok: true, learned: 0 }
  const lines = raw
    .split(/\n+/)
    .map((s) => s.replace(/^[-*•·\d.、)）\s]+/, "").trim())
    .filter((s) => s.length >= 4 && !/^NONE/i.test(s))
    .slice(0, 3)
  let learned = 0
  for (const line of lines) {
    const res = learn({ text: line, tags: ["对话"], source: "chat" })
    if (res && res.ok && res.verdict !== "ignored") learned++
  }
  return { ok: true, learned }
}

/* ---------- 周期重连：新记忆进来后，旧节点之间也补连 ---------- */
export function relink(maxPer = 6): any {
  const st = loadState()
  const nodes = Object.values(st.nodes)
  if (nodes.length < 2) return { ok: true, added: 0 }
  const deg: Record<string, number> = {}
  const has = new Set<string>()
  const key = (a: string, b: string) => (a < b ? a + "|" + b : b + "|" + a)
  for (const e of st.edges) {
    deg[e.a] = (deg[e.a] || 0) + 1; deg[e.b] = (deg[e.b] || 0) + 1
    has.add(key(e.a, e.b))
  }
  let added = 0
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j]
      if (has.has(key(a.id, b.id))) continue
      if ((deg[a.id] || 0) >= maxPer || (deg[b.id] || 0) >= maxPer) continue
      const sim = nodeSim(a.text, a.tags || [], b) + sharedSemantic(a.tags || [], b.tags || []) * 0.15
      if (sim < 0.12) continue
      st.edges.push({ a: a.id, b: b.id, strength: +Math.min(1, 0.45 + sim).toFixed(2), type: "assoc", createdAt: Date.now() })
      deg[a.id] = (deg[a.id] || 0) + 1; deg[b.id] = (deg[b.id] || 0) + 1
      has.add(key(a.id, b.id)); added++
    }
  }
  if (added) saveState(st)
  return { ok: true, added }
}

/* ---------- 维护：重连 + 衰减 ---------- */
export function maintenance(): any {
  const r = relink()
  const d = decay(1)
  return { ok: true, added: r.added, decayed: d.changed }
}

/* ---------- 自主开口（克制的心声） ---------- */
function initFile(): string { return path.join(stateDir(), "initiative.json") }
function thoughtFile(): string { return path.join(stateDir(), "thoughts.json") }
export interface Initiative {
  enabled: boolean
  minIdleMinutes: number
  minHours: number
  maxPerDay: number
  quietStart: number
  quietEnd: number
}
const DEFAULT_INIT: Initiative = { enabled: true, minIdleMinutes: 25, minHours: 8, maxPerDay: 2, quietStart: 23, quietEnd: 8 }
function readJson(file: string, def: any): any {
  try { return { ...def, ...JSON.parse(fs.readFileSync(file, "utf-8")) } } catch { return { ...def } }
}
function writeJson(file: string, obj: any): void {
  try {
    fs.mkdirSync(stateDir(), { recursive: true })
    const tmp = file + ".tmp"
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", "utf-8")
    fs.renameSync(tmp, file)
  } catch {}
}
export function getInitiative(): Initiative { return readJson(initFile(), DEFAULT_INIT) }
export function setInitiative(patch: Partial<Initiative>): Initiative {
  const s = { ...getInitiative(), ...(patch || {}) }
  writeJson(initFile(), s)
  return s
}
export function latestThought(): any {
  const t = readJson(thoughtFile(), { last: null, day: "", count: 0, dismissedAt: 0 })
  return t.last || null
}
export function dismissThought(): any {
  const t = readJson(thoughtFile(), { last: null, day: "", count: 0, dismissedAt: 0 })
  t.dismissedAt = Date.now()
  writeJson(thoughtFile(), t)
  return t.last || null
}
export function recentMemoryTexts(limit = 6): any[] {
  const st = loadState()
  const all = Object.values(st.nodes)
  const good = all.filter((n) => !/文件路径|attachments|[A-Za-z]:\\/.test(n.title))
  return (good.length ? good : all)
    .sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0) || b.strength - a.strength)
    .slice(0, limit)
    .map((n) => ({ title: n.title, text: n.text, emo: n.emo, layer: LAYER_NAMES[n.layer] || "" }))
}
function inQuiet(hour: number, s: Initiative): boolean {
  if (s.quietStart === s.quietEnd) return false
  return s.quietStart < s.quietEnd ? (hour >= s.quietStart && hour < s.quietEnd) : (hour >= s.quietStart || hour < s.quietEnd)
}
function saveThought(text: string, now: number): any {
  const t = readJson(thoughtFile(), { last: null, day: "", count: 0, dismissedAt: 0 })
  const day = new Date(now).toISOString().slice(0, 10)
  if (t.day !== day) { t.day = day; t.count = 0 }
  t.last = { text, at: now }
  t.count = (t.count || 0) + 1
  writeJson(thoughtFile(), t)
  return t.last
}
function cleanThought(text: string): string {
  return String(text || "")
    .trim()
    .replace(/^```[\s\S]*?\n/, "")
    .replace(/^["“”']|["“”']$/g, "")
    .split("\n").map((s) => s.trim()).filter(Boolean)[0] || ""
    .slice(0, 120)
}
export async function maybeThink(idleOk: boolean, generate: () => Promise<string> | string): Promise<any> {
  const s = getInitiative()
  if (!s.enabled || !idleOk) return null
  const now = Date.now()
  if (inQuiet(new Date(now).getHours(), s)) return null
  const t = readJson(thoughtFile(), { last: null, day: "", count: 0, dismissedAt: 0 })
  if (t.last && now - t.last.at < s.minHours * 3600e3) return null
  if (t.dismissedAt && now - t.dismissedAt < 24 * 3600e3) return null
  const day = new Date(now).toISOString().slice(0, 10)
  if (t.day === day && (t.count || 0) >= s.maxPerDay) return null
  let text = ""
  try { text = cleanThought(await generate()) } catch { return null }
  if (!text) return null
  return saveThought(text, now)
}
export async function forceThink(generate: () => Promise<string> | string): Promise<any> {
  let text = ""
  try { text = cleanThought(await generate()) } catch { return null }
  if (!text) return null
  return saveThought(text, Date.now())
}
