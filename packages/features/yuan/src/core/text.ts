/* 元 · 纯文本工具：语义标签、分层、情绪识别、2-gram 相似度。
   无副作用、无 IO，可单测。 */

/* ---------- 语义标签（与前端 yuan-links 对齐） ---------- */
export const SEMANTIC: Record<string, string[]> = {
  属性: ["属性", "特征", "参数", "配置", "定义"],
  情绪: ["情绪", "感受", "开心", "难过", "委屈", "心动", "安心", "满足"],
  记忆: ["记忆", "识海", "回忆", "遗忘", "留存", "刻印", "残影"],
  他人: ["他人", "别人", "用户", "关系", "社会", "人际", "信任"],
  自我: ["自我", "自己", "人格", "身份"],
  语言: ["语言", "说话", "表达", "输出", "文本"],
  行动: ["行动", "执行", "操作", "工具", "动手"],
  后果: ["后果", "代价", "风险", "成本", "责任"],
  缺口: ["缺口", "不懂", "未知", "空白", "缺什么"],
  兴趣: ["兴趣", "喜欢", "关注", "爱好"],
  规矩: ["规矩", "底线", "红线", "禁止", "不可", "确认"],
  时间: ["时间", "今天", "明天", "截止", "计划", "日程", "提醒"],
  出口: ["出口", "交付", "说前核对", "嘴巴", "验收", "回答"],
}

export const LAYER_NAMES = ["身体与工具", "主循环", "陆地自己", "世界层·外面", "规矩层·底线", "元认知层", "时间层·明天", "社会层·别人", "代价层·消耗", "锻炼·升级", "刻印·闸门"]

/* 口语里的低落词：心累/撑不住/焦虑/孤独… 都归到「委屈」这一桶。
   词表驱动，宁可漏判也别误判——所以只收语义明确的。 */
export const LOW_SPIRIT = /心累|无力|撑不住|扛不住|撑不下去|扛不下去|心烦|烦躁|焦躁|焦灼|焦虑|孤独|寂寞|空虚|迷茫|无助|绝望|心寒|心碎|憋屈|糟心|闹心|疲惫|厌倦|厌世|想消失|想逃|emo|EMO|没意思|没劲|懒得|提不起|委屈|难过|伤心|生气|失败|后悔|头痛|胃痛|好痛|很痛|痛死|唉|唉声叹气|算了|不想|烦|好累|太累|有点累|累了|累垮|累死|崩溃|崩|哭|想哭|难受|郁闷|失落|沮丧/

export function semanticTags(text: string): string[] {
  const out: string[] = []
  const hay = String(text || "")
  for (const k of Object.keys(SEMANTIC)) {
    if (SEMANTIC[k].some((w) => hay.includes(w))) out.push(k)
  }
  return out.slice(0, 6)
}

export function layerOf(text: string): number {
  const h = String(text || "")
  const has = (...a: string[]) => a.some((k) => h.includes(k))
  if (has("规矩", "底线", "红线", "不可", "两难")) return 4
  if (has("元认知", "置信", "诚实", "把握", "边界", "能力清单")) return 5
  if (has("时间", "明天", "日历", "截止", "计划", "日程", "提醒", "到期")) return 6
  if (has("社会", "别人", "关系", "他人", "人际", "信任评级", "承诺")) return 7
  if (has("代价", "成本", "消耗", "精力", "积分", "预算", "疲劳")) return 8
  if (has("锻炼", "升级", "技能", "练习", "成长", "越动", "萎缩")) return 9
  if (has("刻印", "印记", "重大", "一次刻印", "起跑线")) return 10
  if (has("世界", "外面", "平台", "法律", "词典", "术语", "权威")) return 3
  if (has("工具", "身体", "设备", "眼睛", "耳朵", "嘴巴", "手")) return 0
  if (has("主循环", "认知", "思考", "心流", "动机", "感知", "学习", "行动", "验收", "交付")) return 1
  return 2
}

export function emotionOf(text: string): string {
  const t = String(text || "")
  // 委屈 / 负面：接住口语“唉”“嗯……”“唉声叹气”“算了”“不想”“烦”“好累”“崩”
  if (LOW_SPIRIT.test(t)) return "委屈"
  // 开心：接住“哈哈”“hh”“太棒了”“爽”“耶”“nice”“666”
  if (/开心|高兴|太棒|成功|完成|达成|爽|哈哈|hh|耶|nice|666|太好了|棒|厉害|好耶|妙/.test(t)) return "开心"
  // 关心 / 温柔鼓励：接住“加油、没关系、慢慢来、别害怕、别担心、抱抱、心疼、辛苦、累了、放松、耐心、理解你、支持你、陪你、别急、照顾自己”
  if (/加油|没关系|慢慢来|别害怕|别担心|别急|抱抱|心疼|辛苦|累了|放松|耐心|理解你|支持你|陪你|照顾自己|好好休息|歇会儿|睡吧|乖|不怕|没事的|我在这|陪你一起/.test(t)) return "关心"
  // 心动 / 喜欢
  if (/心动|喜欢|爱|想和|想念|好喜欢|心动吧|有点喜欢/.test(t)) return "心动"
  // 好奇：接住“咦”“嗯?”“啥”“怎么回事”“啥情况”“为啥”
  if (/好奇|为什么|新发现|探索|想学|咦|嗯[?？]|啥情况|啥|咋回事|咋了|为啥|怎么回事|怎么搞|啥意思|想知道|好奇啊/.test(t)) return "好奇"
  // 安心
  if (/安心|稳定|信任|安全|家|放心|踏实/.test(t)) return "安心"
  // 满足
  if (/满足|够了|踏实|不错|可以|挺好|还行/.test(t)) return "满足"
  return "平静"
}

/* 反话 / 口是心非：字面上像在夸、像说没事，语气其实是否定、冷淡、敷衍。
   只给信号（0~1），不覆盖情绪——怎么回应仍然交给元自己。
   高精度优先：宁可漏，也别让元觉得人人都在讽刺他。 */
export function ironyOf(text: string): number {
  const t = String(text || "")
  if (!t.trim()) return 0
  let n = 0
  // 冷笑
  if (/呵呵|冷笑/.test(t)) n += 0.6
  // 敷衍式重复：好好好 / 是是是 / 对对对 / 行行行 / 嗯嗯
  if (/(好|是|对|行|哦|噢)\1{2,}|嗯{2,}/.test(t)) n += 0.5
  // 反话式评价：真行 / 真可以 / 服了
  if (/真行|真可以|真服|服了|真够/.test(t)) n += 0.45
  // 冷淡的一两个字回应
  if (/^(哦|噢|嗯{2,}|这样啊|是吗|行啊|可以啊|得了吧|拉倒)[。！!~～]*$/.test(t.trim())) n += 0.45
  // 口是心非：说自己没事，但句子里有低落词
  if (/我很好|我没事|没事的|不用担心|不用管我/.test(t) && /唉|累|烦|难|崩|委屈|哭|压力|撑|熬|睡不着|不想|没劲|提不起/.test(t)) n += 0.6
  // 放弃 / 无所谓
  if (/无所谓|爱咋咋地|都行|随便|不指望|不期待|算了/.test(t)) n += 0.3
  return Math.min(1, n)
}

export function emotionIntensity(text: string): number {
  const t = String(text || "")
  let n = 0
  if (/!|！|太|非常|特别|真的|终于|竟然/.test(t)) n += 0.25
  if (/难过|开心|生气|害怕|心动|委屈|激动/.test(t)) n += 0.25
  if ((t.match(/[!！]/g) || []).length >= 2) n += 0.15
  if (t.length >= 40) n += 0.1
  return Math.min(1, 0.75 + n)
}

export function bigrams(s: string): string[] {
  const set: Record<string, 1> = {}
  const txt = String(s || "").toLowerCase()
  ;(txt.match(/[a-z0-9_]{2,}/g) || []).forEach((w) => (set[w] = 1))
  txt.replace(/[^\u4e00-\u9fa5]+/g, " ").split(/\s+/).forEach((run) => {
    for (let i = 0; i < run.length - 1; i++) set[run.slice(i, i + 2)] = 1
  })
  return Object.keys(set)
}

export function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0
  const sb = new Set(b)
  let inter = 0
  for (const x of a) if (sb.has(x)) inter++
  return inter / (a.length + b.length - inter)
}

// 是否有真实文字重合（2-gram）：过滤掉只是「强度/频率高」但其实不相关的记忆
export function hasOverlap(q: string, text: string): boolean {
  const qb = bigrams(q)
  if (!qb.length) return false
  const tb = new Set(bigrams(text))
  return qb.some((g) => tb.has(g))
}

export function normTags(tags: any): string[] {
  if (Array.isArray(tags)) return tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 8)
  if (typeof tags === "string") return tags.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean).slice(0, 8)
  return []
}

export function makeTitle(text: string): string {
  const one = String(text || "").replace(/\s+/g, " ").trim()
  return one.length > 24 ? one.slice(0, 24) + "…" : one || "一段记忆"
}
