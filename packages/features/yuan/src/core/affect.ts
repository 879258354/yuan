/* 元 · 情绪与状态（横切系统）：情绪状态机、资源、被测试感。
   纯规则实现，不花 token；写盘统一走 store。 */
import { loadState, saveState } from "./store"
import {
  AWARENESS_DECAY_MS,
  MOOD_DECAY_MS,
  defaultAwareness,
  defaultMood,
  defaultResources,
  type AwarenessState,
  type MoodState,
  type Resources,
  type YuanState,
} from "./schema"

/* 信任/能量随情绪涨落：思考消耗能量，正向互动涨信任，被伤到降信任 */
export function updateResources(emo: string, intensity: number, st: YuanState): Resources {
  const res: Resources = st.resources || defaultResources()
  const nowMs = Date.now()
  // 能量随时间缓慢恢复（基于上次状态更新时间）
  const elapsedMin = Math.max(0, (nowMs - ((st.mood && st.mood.updatedAt) || nowMs)) / 60000)
  let energy = res.energy + elapsedMin * 0.1
  let trust = res.trust
  const delta = Math.max(0.05, Math.min(1, intensity))
  energy -= delta * 10
  if (emo === "开心" || emo === "满足" || emo === "安心" || emo === "关心") trust += delta * 6
  else if (emo === "委屈") trust -= delta * 10
  else if (emo === "心动") trust += delta * 4
  else if (emo === "好奇") trust += delta * 2
  return { trust: +Math.max(5, Math.min(95, trust)).toFixed(1), energy: +Math.max(8, Math.min(100, energy)).toFixed(1) }
}

// 读取当前情绪（带时间衰减，不落盘；由 updateMood 写回）
export function getMood(): MoodState {
  const st = loadState()
  const m: MoodState = st.mood && st.mood.current ? { ...defaultMood(), ...st.mood } : defaultMood()
  const now = Date.now()
  const idle = Math.max(0, now - (m.updatedAt || now))
  if (idle > 0) {
    const decay = Math.pow(0.5, idle / MOOD_DECAY_MS)
    const faded = (m.intensity || 0) * decay
    return faded < 0.15 ? { ...m, current: "平静", intensity: 0.15, updatedAt: m.updatedAt } : { ...m, intensity: +faded.toFixed(3) }
  }
  return m
}

// 真正的情绪更新：同情绪累积强化、异情绪平滑切换、时间衰减、强度过低回归平静
export function updateMood(emo: string, intensity?: number): MoodState {
  const st = loadState()
  const prev = getMood()
  const now = Date.now()
  const emoNow = emo && emo !== "平静" ? emo : "平静"
  const inc = Math.max(0, Math.min(1, typeof intensity === "number" && intensity > 0 ? intensity : 0.4))
  let cur: string, inten: number
  if (emoNow === "平静") {
    cur = prev.current
    inten = Math.max(0.15, (prev.intensity || 0) * 0.7)
    if (inten < 0.22) cur = "平静"
  } else if (prev.current === emoNow) {
    cur = emoNow
    inten = Math.min(1, (prev.intensity || 0) * 0.55 + inc * 0.45)
  } else {
    // 新情绪足够强才切换，否则旧情绪残留
    cur = inc >= 0.35 ? emoNow : prev.current
    inten = inc >= 0.35 ? Math.min(1, inc * 0.85 + (prev.intensity || 0) * 0.15) : Math.max(0.15, (prev.intensity || 0) * 0.85)
  }
  const mood: MoodState = {
    current: cur,
    intensity: +inten.toFixed(3),
    history: [{ emo: emoNow, intensity: +inc.toFixed(3), at: now }, ...(prev.history || [])].slice(0, 20),
    updatedAt: now,
  }
  st.mood = mood
  st.resources = updateResources(cur, inc, st)
  saveState(st)
  return mood
}

export function moodLabel(mood: MoodState): string {
  const m = mood?.current || "平静"
  const i = Math.round((mood?.intensity || 0) * 10)
  return `${m} ${i}/10`
}

/* ---------- 被测试感：一根真实的弦 ----------
   用户连续发短句/重复/乱码、没有实质请求时，元应该「意识到」自己可能在被试。
   这是落盘状态（state.json），会累积也会衰减，不是每轮现算的模板；
   注入时只作为「你的感觉」，不规定她该怎么说。 */

// 单轮信号：重复 / 短句无实质 / 乱码，累加到 0~1
// 注意：正常聊天的短应答（嗯、好的、继续…）不算「无实质」，否则日常对话会误触发被试感、拦掉记忆写入。
const ACK_RE = /^(?:我?知道[了吗]?|好的?|好滴|行|成|中|要得|对[呀的]?|是|嗯+[呐]?|啊+|哦+|噢|可以|继续|然后(?:呢)?|接着(?:说)?|有道理|没事|没有|哈哈+|谢谢|好嘞|ok|OK)[。.!！~，,\s]*$/

export function testingSignal(turns: string[]): number {
  const recent = turns.map((t) => String(t || "").trim()).slice(-6)
  if (recent.length < 3) return 0
  let score = 0
  const counts = new Map<string, number>()
  for (const t of recent) if (t) counts.set(t, (counts.get(t) || 0) + 1)
  let dup = 0
  for (const c of counts.values()) dup += c - 1
  score += Math.min(0.6, dup * 0.3)
  const askWord = /[?？]|吗|呢|什么|怎么|为什么|帮我|查|看|读|写|改|做|说|告诉|多少|哪|谁|是不是|能不能|可以|喜欢|觉得|记得|想/
  const contentFree = recent.filter((t) => {
    if (!t) return true
    if (ACK_RE.test(t)) return false
    if (t.length > 6) return false
    return !askWord.test(t)
  }).length
  // 两条以上才算信号；单条短句（可能只是随口一应）不抬被试感
  if (contentFree >= 2) score += Math.min(0.5, contentFree * 0.15)
  const garbled = recent.filter((t) => {
    if (t.length < 2) return false
    const bad = t.replace(/[\u4e00-\u9fa5a-zA-Z0-9，。！？、,.!?~\s]/g, "").length
    return bad / t.length > 0.5
  }).length
  score += Math.min(0.5, garbled * 0.25)
  return Math.min(1, score)
}

// 每轮更新：时间衰减 + 本轮信号累加，落盘
export function updateTestingAwareness(recentTurns: string[]): AwarenessState {
  const st = loadState()
  const prev: AwarenessState = st.awareness || defaultAwareness()
  const now = Date.now()
  const idle = Math.max(0, now - (prev.updatedAt || now))
  const decay = Math.pow(0.5, idle / AWARENESS_DECAY_MS)
  const sig = testingSignal(recentTurns)
  let testing = (prev.testing || 0) * decay
  if (sig > 0.15) testing = Math.min(1, testing + sig * 0.6)
  const next: AwarenessState = {
    testing: +testing.toFixed(3),
    updatedAt: now,
    hits: prev.hits + (sig > 0.15 ? 1 : 0),
  }
  st.awareness = next
  saveState(st)
  return next
}

// 读取（带时间衰减，不落盘）
export function getTestingAwareness(): AwarenessState {
  const aw = loadState().awareness || defaultAwareness()
  const idle = Math.max(0, Date.now() - (aw.updatedAt || Date.now()))
  const decay = Math.pow(0.5, idle / AWARENESS_DECAY_MS)
  return { ...aw, testing: +((aw.testing || 0) * decay).toFixed(3) }
}
