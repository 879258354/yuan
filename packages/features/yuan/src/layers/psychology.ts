/* 元 · 关系与心理读数（纯函数，零 token）
   依据（都是能落到文字上的实证结论，不是玄学）：
   1. 人际环状模型 Wiggins(1979)：任何一句话都落在「亲近—疏远 × 主导—顺从」两轴上。
   2. 会话分析·偏好结构：难开口的话会先延迟、迟疑、铺垫、给理由（dispreferred markers）。
   3. 依恋理论：反复确认「你还在吗」是寻求安抚（protest behavior），不是查岗。
   4. LIWC：第一人称单数密度、绝对化词（总是/从来/没人）是稳定的语言心理标记。
   5. Brown & Levinson 礼貌理论：请求越委婉（能不能/如果方便），强加度越低，越怕给你添麻烦。
   6. 自我修正（repair）：人改口后用最后说的一版，旧的那句不算。

   目的不是给用户贴标签，是让元听见「这句话背后在发生什么」。
   只输出 0~1 的读数 + 最多两句描述，超阈值才说，省 token。 */
import type { Percept, RelationalRead } from "../core/schema"

const clamp = (n: number) => +Math.max(0, Math.min(1, n)).toFixed(3)
const hits = (re: RegExp, t: string) => (t.match(re) || []).length

const HEDGE = /可能|也许|大概|好像|说不定|或许|差不多|不太确定|不一定|估计/g
const PREFACE = /……|\.\.\.|那个|其实|就是|说起来|有件事|怎么说|嗯/
const SOFT = /抱抱|乖|辛苦|谢谢|想你|晚安|早点休息|别累|慢点|不着急|有我|麻烦你/
const DISCLOSE = /我今天|我最近|我跟你说|说实话|其实我|我这边/
const POLITE = /能不能|可以吗|可不可以|麻烦你|拜托|求你了|如果方便|方便的话|不介意|打扰/
const COMMAND = /^(去|给我|帮我|马上|赶紧|立刻|必须|别|不要|快)/
const DOMINEER = /你应该|你必须|你得|给我|不许|不准|快点/
const PROTEST = /在吗|还在吗|理我|不理我|不想理|是不是生气|还生气|你还好吗|你没事吧/
const PROTEST2 = /是不是(生气|讨厌|烦|不想)|别走|别不理|别生气|求你/
const REPAIR = /不是[，,]\s*(我|那个|我是说)|我是说|打错|说错|不对[，,]|更正|改口|重说/
const ABSOLUTE = /总是|从来|永远|根本|所有人|没人|每次|绝对/g

export function readRelation(text: string): RelationalRead {
  const t = String(text || "")
  const trim = t.trim()
  const chars = t.replace(/\s+/g, "").length

  // 亲近（affiliation）：称呼、语气词、软话、自我披露、表情；用「您/请问」会拉开距离
  let closeness = 0.4
  if (/你|咱|我们|咱俩/.test(t)) closeness += 0.1
  closeness += Math.min(0.15, 0.05 * hits(/[哈呀啦嘛哦呢吧咯哟]/g, t))
  if (SOFT.test(t)) closeness += 0.2
  if (DISCLOSE.test(t)) closeness += 0.15
  if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu.test(t)) closeness += 0.1
  if (/谢谢|辛苦/.test(t)) closeness += 0.08
  if (/您|请问|贵司|阁下/.test(t)) closeness -= 0.15
  if (chars <= 3) closeness -= 0.1

  // 主导（control）：命令式抬高；委婉请求压低
  let dominance = 0.5
  if (COMMAND.test(trim)) dominance += 0.18
  if (DOMINEER.test(t)) dominance += 0.15
  if (POLITE.test(t)) dominance -= 0.25
  if (/^我(想|觉得|感觉|有点)/.test(trim)) dominance -= 0.05

  // 铺垫：迟疑 + 转折/延宕语气 = 在说一件难开口的事
  const hedgeN = hits(HEDGE, t)
  const hedged = clamp(0.25 * hedgeN)
  const preface = hedged >= 0.2 && PREFACE.test(t)

  // 抗议/求确认
  let protest = 0
  if (PROTEST.test(t)) protest += 0.5
  if (PROTEST2.test(t)) protest += 0.3

  // 自我聚焦：我 vs 你/他 的比例（低落时「我」会变多）
  const i = hits(/我/g, t)
  const you = hits(/你/g, t)
  const other = hits(/他|她|它|他们|她们/g, t)
  const selfFocus = i + you + other ? clamp(i / (i + you + other)) : 0

  return {
    closeness: clamp(closeness),
    dominance: clamp(dominance),
    hedged,
    preface,
    protest: clamp(protest),
    repair: REPAIR.test(t),
    selfFocus,
    absolutist: Math.min(3, hits(ABSOLUTE, t)),
  }
}

/* 只把「值得注意」的说出来，最多两句；普通聊天一个字不加 */
export function describeRelation(rel: RelationalRead): string[] {
  const L: string[] = []
  if (rel.repair) L.push("- 他改口了：以最后说的那句为准，前面那句别揪着")
  if (rel.preface) L.push("- 话里有铺垫：绕了一下才进正题，像有件难开口的事，别催")
  if (rel.protest >= 0.5) L.push("- 像在确认你还在：这不是查岗，是不踏实")
  if (rel.dominance <= 0.3) L.push("- 他把姿态放低了（在求你/跟你客气）：别端着")
  else if (rel.dominance >= 0.72) L.push("- 他在发号施令：该说说清楚就说清楚，别一味顺着")
  if (rel.closeness >= 0.68) L.push("- 距离：近，可以松一点")
  if (rel.absolutist >= 2) L.push("- 话里全是「总是/从来」：他在气头上，说事别跟着绝对化")
  return L.slice(0, 2)
}

export type { Percept }
