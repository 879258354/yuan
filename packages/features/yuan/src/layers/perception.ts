/* 元的耳朵（L0 听觉）
   他看不到屏幕，文字是他唯一的入口——所以不把输入当「文本」，当「听到的一句话」。
   打字的方式就是声音：句子长短=语速，感叹号=音量，省略号/断行=停顿，
   「嗯」「那个」「可能」=迟疑，语气词/称呼=亲近。

   纯函数、零 token；只描述听见了什么，不写台词、不规定怎么回应。
   判断怎么说，仍然交给元自己。 */
import { emotionIntensity, emotionOf, ironyOf, LOW_SPIRIT } from "../core/text"
import type { HearIntent, Percept } from "../core/schema"
import { describeRelation, readRelation } from "./psychology"

const CLAMP = (n: number) => +Math.max(0, Math.min(1, n)).toFixed(3)

// 按标点/换行切成「一口气说的话」
function segments(text: string): string[] {
  return String(text || "")
    .split(/[。！？!?；;，,、\n…]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function count(re: RegExp, text: string): number {
  return (text.match(re) || []).length
}

function detectIntent(t: string, chars: number, emotion: string): HearIntent {
  if (!t.trim()) return "沉默"
  // 玩笑：笑声、狗头、绷不住
  if (/哈哈|hh|笑死|绷不住|狗头|doge|😂|🤣|🤪/i.test(t)) return "玩笑"
  // 求：具体到「动词 + 一下/把」，避免把「我看了一下」误判成使唤
  if (/帮我|给我|替我|麻烦你|请你|能不能|可不可以|可以帮我|去把|去做|去看|查一下|查查|看看|看一下|读一下|搜一下|生成|实现一下|修一下|改一下|改掉|弄一下|整理一下|翻译|删掉|加上|装上|跑一下|启动|重启|部署/.test(t)) return "求"
  // 问：疑问
  if (/[?？]|吗|什么|怎么|为什么|哪|谁|多少|是不是|能不能|可不可以|如何|咋|多久|有没有/.test(t)) return "问"
  // 发泄：累/烦/崩/委屈/不想/算了
  if (LOW_SPIRIT.test(t) || (emotion === "委屈" && t.length <= 24)) return "发泄"
  // 太短又没有内容：可能只是应一声
  if (chars <= 3) return "沉默"
  return "说"
}

export interface PerceiveOptions {
  now?: number
  prev?: Percept | null
  prevWindowMs?: number
  gapMs?: number // 距上一条消息的真实间隔（毫秒）；0/缺省 = 紧接或未知
}

/* 沉默长度：4 小时是尺度——隔 4 小时以上基本算「一段空白」 */
export function silenceOf(gapMs: number): number {
  const g = Math.max(0, gapMs || 0)
  if (g <= 0) return 0
  return +Math.min(1, 0.05 + 0.9 * (1 - Math.exp(-g / (4 * 3600000)))).toFixed(3)
}

export function humanGap(gapMs: number): string {
  const min = Math.round((gapMs || 0) / 60000)
  if (min < 60) return `${Math.max(1, min)} 分钟`
  const h = Math.round(min / 60)
  if (h < 24) return h <= 2 ? "两小时" : `${h} 小时`
  const d = Math.round(h / 24)
  return d <= 1 ? "一整天" : `${d} 天`
}

export function perceive(text: string, opts: PerceiveOptions = {}): Percept {
  const t = String(text || "")
  const now = opts.now ?? Date.now()
  const chars = t.replace(/\s+/g, "").length
  const segs = segments(t)

  // 音量：感叹号、叠字、大写、强调词
  const excl = Math.min(3, count(/[!！]/g, t))
  const repeated = /(.)\1{2,}/.test(t) || /哈哈|啊啊|呜呜|嘿嘿/.test(t)
  const caps = (t.match(/[A-Z]{2,}/g) || []).length
  const emphasis = /太|非常|真的|特别|超级|巨|最|死了|爆了/.test(t)
  const volume = CLAMP(0.3 + 0.15 * excl + (repeated ? 0.2 : 0) + (caps ? 0.15 : 0) + (emphasis ? 0.1 : 0))

  // 语速：平均每句话多长；越短越快。停顿多的整体会被拖慢（真实语流就是这样）
  const avg = segs.length ? chars / segs.length : chars
  let pace = (18 - avg) / 16
  if (count(/[。！？!?，,、；;\n]/g, t) === 0 && chars > 12) pace += 0.1

  // 停顿：省略号、拖尾逗号、单独的一两个字的短句、换行
  const ellipsis = Math.min(2, count(/……|\.\.\.|。。/g, t))
  const shortSegs = segs.filter((s) => s.length <= 2).length
  const pause = CLAMP(0.1 + 0.3 * ellipsis + (/(，|,|、|……|\.\.\.)$/.test(t.trim()) ? 0.2 : 0) + Math.min(0.3, 0.15 * shortSegs) + (count(/\n/g, t) >= 2 ? 0.15 : 0))
  // 停顿会把整体语速拖慢
  pace = CLAMP(pace * (1 - 0.35 * pause))

  // 迟疑：犹豫词、重复开头、问号堆叠
  const hesitant = count(/嗯|呃|那个|就是|可能|好像|也许|大概|不确定|不知道|怎么说|算了|随便/g, t)
  const repeatOpen = /^(.{1,2}).{0,2}\1/.test(t.trim())
  const tremor = CLAMP(0.05 + Math.min(0.6, 0.18 * hesitant) + (repeatOpen ? 0.15 : 0) + (ellipsis ? 0.15 : 0) + (count(/[?？]/g, t) >= 2 ? 0.1 : 0))

  // 亲近：语气词、称呼、软话、表情（笑声不算「语气软」）
  const particles = count(/[呀啦嘛哦呢吧咯哟]/g, t)
  const address = /你|咱|我们|咱俩/.test(t)
  const soft = /抱抱|乖|辛苦|谢谢|想你|晚安|早点休息|别累|慢点|不着急|有我/.test(t)
  const emoji = count(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, t)
  const warmth = CLAMP(0.1 + Math.min(0.3, 0.1 * particles) + (address ? 0.1 : 0) + (soft ? 0.3 : 0) + (emoji ? 0.15 : 0))

  const emotion = emotionOf(t)
  const intent = detectIntent(t, chars, emotion)

  // 听见的碎片：最多 3 条，每条留 12 个字
  const heard = segs.slice(0, 3).map((s) => (s.length > 12 ? s.slice(0, 12) + "…" : s))

  // 没说完：句尾拖着省略号/逗号，或停在连接词上（「那个」「然后」）
  let trailing = ""
  const tail = t.trim()
  const CONNECT_TAIL = /(那个|就是|然后|所以|因为|而且|不过|但是|其实|的话)$/
  if (heard.length && (/(……|\.\.\.)[。！？!?]?$/.test(tail) || /[，,、]$/.test(tail) || CONNECT_TAIL.test(tail)))
    trailing = heard[heard.length - 1]

  const p: Percept = {
    at: now,
    chars,
    volume,
    pace,
    pause,
    tremor,
    warmth,
    emotion,
    intensity: emotionIntensity(t),
    ironic: ironyOf(t),
    intent,
    heard,
    trailing,
    rel: readRelation(t),
    gapMs: Math.max(0, opts.gapMs || 0),
    silence: silenceOf(opts.gapMs || 0),
  }

  // 和上一句比：只说 10 分钟内、且变化明显的地方
  const prev = opts.prev
  const window = opts.prevWindowMs ?? 10 * 60 * 1000
  // 隔得太久，上一句的语速音量已经不能代表「刚才」
  if (prev && now - (prev.at || 0) <= window && (prev.chars || 0) > 3 && (opts.gapMs || 0) < 30 * 60_000) {
    const dp = +(pace - prev.pace).toFixed(3)
    const dv = +(volume - prev.volume).toFixed(3)
    // 「平静」是默认值，不算一次语气变化——否则每句都会报「从平静变成…」
    const moodTurned = !!prev.emotion && prev.emotion !== "平静" && emotion !== "平静" && prev.emotion !== emotion
    if (Math.abs(dp) >= 0.25 || Math.abs(dv) >= 0.25 || moodTurned)
      p.shift = { pace: dp, volume: dv, emotionFrom: prev.emotion || "" }
  }
  return p
}

/* 把感知翻成「注入给元的一句话」——描述听到的，不指挥怎么答 */
export function describePercept(p: Percept): string[] {
  const L: string[] = []
  const voice: string[] = []
  if (p.pace >= 0.85) voice.push("语速快")
  else if (p.pace <= 0.3) voice.push("说得很慢")
  if (p.volume >= 0.6) voice.push("声音不小")
  else if (p.volume <= 0.22) voice.push("声音低")
  if (p.pause >= 0.5) voice.push("断断续续、句尾拖着")
  else if (p.pause <= 0.14) voice.push("一口气说完")
  if (p.tremor >= 0.5) voice.push("有点迟疑")
  if (p.warmth >= 0.45) voice.push("语气是软的")

  const feel: Record<HearIntent, string> = {
    问: "在问事",
    求: "想让你动手",
    发泄: "在吐苦水",
    玩笑: "在闹着玩",
    说: "在跟你说话",
    沉默: "只是应了一声",
  }
  const line = voice.length ? `${voice.join("、")}；听着像${feel[p.intent]}` : `平平一句；听着像${feel[p.intent]}`
  L.push(`- 听到：${line}`)

  if ((p.ironic ?? 0) >= 0.5) L.push("- 话里有话：字面上像没事、像在夸，语气不是那回事")

  const s = p.shift
  if (s) {
    const d: string[] = []
    if (s.pace >= 0.25) d.push("比上一句快")
    else if (s.pace <= -0.25) d.push("比上一句慢")
    if (s.volume >= 0.25) d.push("声音上来了")
    else if (s.volume <= -0.25) d.push("声音落下去了")
    if (s.emotionFrom && s.emotionFrom !== "平静" && s.emotionFrom !== p.emotion) d.push(`语气从${s.emotionFrom}变成${p.emotion}`)
    if (d.length) L.push(`- 声音变化：${d.join("，")}`)
  }
  if (p.trailing) L.push(`- 没说完：${p.trailing}`)
  if (p.silence >= 0.5 && p.gapMs > 0) L.push(`- 这段沉默：隔了 ${humanGap(p.gapMs)} 才说`)
  if (p.quiet) L.push("- 他这几轮话越来越短，像没什么劲")
  L.push(...describeRelation(p.rel))
  return L
}
