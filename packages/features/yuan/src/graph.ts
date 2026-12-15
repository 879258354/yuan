/* 元 · 星图（知识/记忆图谱）—— 持久化到 .yuan/yuan/graph.json
   - 先天 11 层骨架（固定架构）
   - 后天：知识库(笔记/wiki) + 元记忆(state) 长出的节点
   - 新节点自动与同类（标签重合）建立「突触」关联，并挂到所在层骨架
   - 每次 sync 只新增、不重排已存在节点；永久保存
*/
import * as fs from "node:fs"
import * as path from "node:path"
import { knowledgeManager } from "../../wiki/src/wiki"
import { loadState, stateDir } from "./yuan"

export function graphFile(): string { return path.join(stateDir(), "graph.json") }

/* 先天层骨架：名称 + 颜色 + 节点标题（与前端 LAYERS 对齐） */
export const SKELETON: { name: string; color: string; nodes: string[] }[] = [
  { name: "身体与工具", color: "#5fd4e8", nodes: ["眼睛", "耳朵", "嘴巴", "手", "身体与设备", "工具自知"] },
  { name: "主循环", color: "#c8a86a", nodes: ["感知", "心光", "动机", "目标簿", "心流", "学习", "行动", "说前核对", "后台节拍", "更新", "复盘", "你的意见", "交付", "验收", "记账", "追踪记录"] },
  { name: "陆地自己", color: "#6fcf97", nodes: ["识海·记忆", "状态", "关系·信任", "兴趣", "欲望", "品味", "做事笔记", "看法", "界面经验"] },
  { name: "世界层·外面", color: "#6f9bd8", nodes: ["事情怎么运作", "谁家的规定", "词什么意思", "现在什么时候", "我不懂的地方", "该去哪查"] },
  { name: "规矩层·底线", color: "#e0526a", nodes: ["绝不做", "要先问你", "可为谁破例", "两难裁决", "后果能否退", "对外算公开", "我的责任"] },
  { name: "元认知层", color: "#9a7bd0", nodes: ["我能做什么", "我做不了", "几成把握", "何时该问", "何时说不知"] },
  { name: "时间层·明天", color: "#e6a23c", nodes: ["今天到期", "在等谁", "我打算", "长期目标", "何时提醒", "错过了呢"] },
  { name: "社会层·别人", color: "#e07ab8", nodes: ["谁知道什么", "谁知道我", "什么关系", "别人看我", "谁可以信", "冲突怎么解", "对谁的承诺"] },
  { name: "代价层·消耗", color: "#3fd0c9", nodes: ["花了多少", "还够不够", "值不值", "重做代价", "掉线怎么办", "我的疲劳"] },
  { name: "锻炼·升级", color: "#f4d35e", nodes: ["4×5 直接套用", "35×48 被迫生长", "越动越聪明", "闲置会萎缩", "思考耗能", "疲劳=在长脑子"] },
  { name: "刻印·闸门", color: "#ff9db0", nodes: ["起跑线相同", "一次刻印", "刺激不够", "新鲜感加成", "重复加固", "挂靠旧路"] },
]

export interface GNode { id: string; title: string; layer: number; x: number; y: number; z: number; kind: string; tags: string[]; strength: number; createdAt: number }
export interface GEdge { a: string; b: string; type: string; strength: number }
export interface Graph { version: number; nodes: Record<string, GNode>; edges: GEdge[] }

/* 固定种子随机（骨架位置可复现） */
function mulberry(seed: number) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0
    let z = Math.imul(seed ^ seed >>> 15, 1 | seed)
    z = z + Math.imul(z ^ z >>> 7, 61 | z) ^ z
    return ((z ^ z >>> 14) >>> 0) / 4294967296
  }
}

function empty(): Graph { return { version: 1, nodes: {}, edges: [] } }

export function loadGraph(): Graph {
  try {
    const j = JSON.parse(fs.readFileSync(graphFile(), "utf-8"))
    return { version: 1, nodes: j.nodes || {}, edges: Array.isArray(j.edges) ? j.edges : [] }
  } catch { return empty() }
}
function saveGraph(g: Graph) {
  try {
    fs.mkdirSync(stateDir(), { recursive: true })
    const tmp = graphFile() + ".tmp"
    fs.writeFileSync(tmp, JSON.stringify(g, null, 2) + "\n", "utf-8")
    fs.renameSync(tmp, graphFile())
  } catch {}
}

const NL = SKELETON.length
const rnd = mulberry(20261029)
function placeSkeleton(li: number, j: number, n: number) {
  const sector = Math.PI * 2 / NL, a0 = -Math.PI / 2 + li * sector, spread = sector * 0.40
  const a = a0 + (n <= 1 ? 0 : (j / (n - 1) - 0.5) * 2 * spread) + (rnd() - 0.5) * 0.85
  const rad = 2200 + ((j * 0.6180339887) % 1) * 7200 + rnd() * 2400
  const x = Math.cos(a) * rad, y = Math.sin(a) * rad
  const z = (rnd() - 0.5) * 2 * (rad * 0.8) + Math.sin(a * 1.3) * 1200
  return { x, y, z }
}
function placeReal(li: number) {
  const sector = Math.PI * 2 / NL, a0 = -Math.PI / 2 + li * sector
  const a = a0 + (rnd() - 0.5) * sector * 0.9
  const rad = 2200 + rnd() * 6500
  const x = Math.cos(a) * rad, y = Math.sin(a) * rad
  const z = (rnd() - 0.5) * 2 * (rad * 0.7)
  return { x, y, z }
}

function edgeKey(a: string, b: string) { return a < b ? a + "|" + b : b + "|" + a }
// 通用标签（几乎所有记忆都带）不构成"相同属性"——否则所有记忆互连，引发无关联想
const GENERIC_TAGS = new Set(["对话", "记忆同步", "长期事实", "记忆", "用户画像", "自动"])
function tagOverlap(a: string[], b: string[]) {
  let n = 0
  for (const x of a) if (!GENERIC_TAGS.has(x) && b.includes(x)) n++
  return n
}
// 文字相似度（2-gram jaccard）：真正写的是同一件事才算相同属性
function textSim(a: string, b: string): number {
  const grams = (s: string) => {
    const set: Record<string, 1> = {}
    const txt = String(s || "").toLowerCase()
    ;(txt.match(/[a-z0-9_]{2,}/g) || []).forEach((w) => (set[w] = 1))
    txt.replace(/[^\u4e00-\u9fa5]+/g, " ").split(/\s+/).forEach((run) => {
      for (let i = 0; i < run.length - 1; i++) set[run.slice(i, i + 2)] = 1
    })
    return Object.keys(set)
  }
  const ga = grams(a), gb = grams(b)
  if (!ga.length || !gb.length) return 0
  const sb = new Set(gb)
  let inter = 0
  for (const x of ga) if (sb.has(x)) inter++
  return inter / (ga.length + gb.length - inter)
}
// 两节点是否"真的相关"：
//   骨架节点参与 = 同思考架构（层骨架/主干/挂点），保留；
//   真实节点之间 = 必须相同属性（共同非通用标签≥2 / 文字重合≥0.15），无关联的不连。
function reallyRelated(a: GNode, b: GNode): boolean {
  if (a.kind === "skeleton" || b.kind === "skeleton") return true
  const s = tagOverlap(a.tags || [], b.tags || [])
  const sim = textSim(a.title || "", b.title || "")
  return s >= 2 || sim >= 0.15
}
// 清理已存在的弱关联边：只有同架构（骨架）或相同属性（真实节点标签/文字重合）才保留
function pruneWeakEdges(g: Graph): number {
  let removed = 0
  const keep: GEdge[] = []
  for (const e of g.edges) {
    if (e.type === "trunk" || e.type === "stage" || e.type === "main") { keep.push(e); continue }
    const a = g.nodes[e.a], b = g.nodes[e.b]
    if (!a || !b) { removed++; continue }
    if (reallyRelated(a, b)) keep.push(e)
    else removed++
  }
  if (removed) g.edges = keep
  return removed
}
function nearestSameLayerSkeleton(g: Graph, li: number, node: GNode) {
  let best: GNode | null = null, bd = Infinity
  for (const id in g.nodes) {
    const o = g.nodes[id]
    if (o.kind !== "skeleton" || o.layer !== li) continue
    const d = Math.hypot(o.x - node.x, o.y - node.y, o.z - node.z)
    if (d < bd) { bd = d; best = o }
  }
  return best
}

const SYS = (id: string, title: string, space?: string) => {
  const sp = space || ""
  if (sp === "yuan-memory" || sp === "memory") return true
  if (/^子代理--/.test(id) || /^子代理--/.test(title)) return true
  if (id === "MEMORY" || id === "USER" || title === "MEMORY" || title === "USER") return true
  if (id === "书架与阅读" || id === "yuan-工作台总览") return true
  return false
}

/* 同步图谱：补全骨架、并入新知识与记忆、为新节点连突触，保存 */
export function syncGraph(): Graph {
  const g = loadGraph()
  const has = new Set<string>()
  for (const e of g.edges) has.add(edgeKey(e.a, e.b))
  let changed = false

  // 1) 先天骨架
  SKELETON.forEach((L, li) => {
    L.nodes.forEach((title, j) => {
      const id = "sk:" + li + ":" + title
      if (g.nodes[id]) return
      const p = placeSkeleton(li, j, L.nodes.length)
      g.nodes[id] = { id, title, layer: li, x: p.x, y: p.y, z: p.z, kind: "skeleton", tags: [], strength: 1, createdAt: Date.now() }
      changed = true
      // 同层相邻连成结构
      if (j > 0) {
        const prev = "sk:" + li + ":" + L.nodes[j - 1]
        const k = edgeKey(prev, id)
        if (!has.has(k)) { g.edges.push({ a: prev, b: id, type: li === 1 ? "stage" : "trunk", strength: 0.6 }); has.add(k) }
      }
    })
  })

  // 1.5) 核心「元·整合」根节点 + 每层主干：保证整图单连通、全部挂在核心上
  if (!g.nodes["soma"]) {
    g.nodes["soma"] = { id: "soma", title: "元·整合", layer: 1, x: 0, y: 0, z: 0, kind: "soma", tags: [], strength: 1, createdAt: Date.now() }
    changed = true
  }
  SKELETON.forEach((_L, li) => {
    let hub: GNode | null = null, bd = Infinity
    for (const id in g.nodes) {
      const o = g.nodes[id]
      if (o.kind === "skeleton" && o.layer === li) { const d = Math.hypot(o.x, o.y, o.z); if (d < bd) { bd = d; hub = o } }
    }
    if (hub) {
      const k = edgeKey("soma", hub.id)
      if (!has.has(k)) { g.edges.push({ a: "soma", b: hub.id, type: "trunk", strength: 0.6 }); has.add(k); changed = true }
    }
  })

  // 收集「新节点」，统一挂锚点 + 关联
  const fresh: GNode[] = []

  const addReal = (id: string, title: string, layer: number, kind: string, tags: string[], strength: number) => {
    if (g.nodes[id]) return
    const li = Math.max(0, Math.min(NL - 1, layer))
    const p = placeReal(li)
    const node: GNode = { id, title, layer: li, x: p.x, y: p.y, z: p.z, kind, tags, strength, createdAt: Date.now() }
    g.nodes[id] = node; changed = true; fresh.push(node)
  }

  // 2) 元记忆（state）
  try {
    const st = loadState()
    for (const n of Object.values(st.nodes)) {
      if (!n || !n.id) continue
      addReal("yh:" + n.id, n.title || "记忆", n.layer || 2, "memory", n.tags || [], n.strength || 0.5)
    }
  } catch {}

  // 3) 知识库（笔记/wiki，排除系统）
  try {
    for (const p of knowledgeManager.getAll()) {
      if (!p || !p.id) continue
      if (p.kind !== "note" && p.kind !== "wiki") continue
      if (SYS(p.id, p.title, p.space)) continue
      const layer = p.kind === "note" ? 2 : 3
      addReal("kb:" + p.id, p.title || "知识", layer, p.kind, p.tags || [], 0.5)
    }
  } catch {}

  // 4) 新节点：挂到同层最近骨架（同思考架构）+ 只与「相同属性」的旧节点连突触
  for (const node of fresh) {
    const anchor = nearestSameLayerSkeleton(g, node.layer, node)
    if (anchor) {
      const k = edgeKey(anchor.id, node.id)
      if (!has.has(k)) { g.edges.push({ a: anchor.id, b: node.id, type: "main", strength: 0.5 }); has.add(k) }
    }
    const scored: { id: string; s: number }[] = []
    for (const id in g.nodes) {
      const o = g.nodes[id]
      if (o.id === node.id || o.kind === "skeleton") continue
      // 相同属性：共同非通用标签≥2 或 文字重合≥0.15（无关联的不连）
      const s = tagOverlap(node.tags, o.tags)
      const sim = textSim(node.title || "", o.title || "")
      const sc = Math.max(s, sim * 3)
      if (s >= 2 || sim >= 0.15) scored.push({ id: o.id, s: sc })
    }
    scored.sort((a, b) => b.s - a.s)
    for (const c of scored.slice(0, 3)) {
      const k = edgeKey(c.id, node.id)
      if (has.has(k)) continue
      g.edges.push({ a: c.id, b: node.id, type: "assoc", strength: Math.min(1, 0.4 + c.s * 0.15) }); has.add(k)
    }
  }

  // 5) 清理已存在的弱关联边：只有同架构/相同属性才保留（引发联想）
  const pruned = pruneWeakEdges(g)
  if (pruned) changed = true

  if (changed) saveGraph(g)
  return g
}

/* 给接口用：层元信息 + 节点数组 + 边数组 */
export function getGraph() {
  const g = syncGraph()
  const nodes = Object.values(g.nodes)
  return {
    version: 1,
    layers: SKELETON.map((l) => ({ name: l.name, color: l.color })),
    nodes: nodes.map((n) => ({ id: n.id, title: n.title, layer: n.layer, x: +n.x.toFixed(1), y: +n.y.toFixed(1), z: +n.z.toFixed(1), kind: n.kind, tags: n.tags, strength: n.strength })),
    edges: g.edges.map((e) => ({ a: e.a, b: e.b, type: e.type, strength: e.strength })),
    count: nodes.length,
  }
}
