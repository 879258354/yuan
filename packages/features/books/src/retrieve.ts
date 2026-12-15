// 本地全文检索（无模型调用）：把书切成语义段落，按关键词重叠打分。
// 目标是用尽量少的 token 取回与话题最相关的原文片段。

export interface PassageHit {
  index: number
  text: string
  score: number
}

// 中文用双字切片，英文/数字用整词，兼顾召回与精度。
export function tokenizeQuery(query: string): string[] {
  const s = String(query || "").toLowerCase()
  const terms = new Set<string>()
  for (const w of s.match(/[a-z0-9_]{2,}/g) || []) terms.add(w)
  const cjk = s.replace(/[^\u3400-\u9fff]+/g, " ")
  for (const seg of cjk.split(/\s+/)) {
    if (!seg) continue
    if (seg.length === 1) { terms.add(seg); continue }
    for (let i = 0; i + 1 < seg.length; i++) terms.add(seg.slice(i, i + 2))
  }
  return [...terms].filter(Boolean)
}

export function splitPassages(text: string, size = 700, overlap = 120): string[] {
  const clean = String(text || "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()
  if (!clean) return []
  if (clean.length <= size) return [clean]
  const out: string[] = []
  let i = 0
  while (i < clean.length) {
    let end = Math.min(clean.length, i + size)
    if (end < clean.length) {
      const slice = clean.slice(i, end)
      const cut = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf("。"), slice.lastIndexOf(". "))
      if (cut > size * 0.5) end = i + cut + 1
    }
    const part = clean.slice(i, end).trim()
    if (part) out.push(part)
    if (end >= clean.length) break
    i = Math.max(i + 1, end - overlap)
  }
  return out
}

export function scorePassage(passage: string, terms: string[], rawQuery: string): number {
  const lower = passage.toLowerCase()
  let score = 0
  for (const t of terms) {
    if (!t) continue
    let idx = lower.indexOf(t)
    let count = 0
    while (idx !== -1 && count < 12) {
      count++
      idx = lower.indexOf(t, idx + t.length)
    }
    if (count) score += count * (t.length >= 2 ? 2 : 1)
  }
  const q = String(rawQuery || "").trim().toLowerCase()
  if (q.length >= 2 && lower.includes(q)) score += 6
  return score / Math.sqrt(Math.max(1, passage.length / 400))
}

export function searchPassages(text: string, query: string, k = 4): PassageHit[] {
  const terms = tokenizeQuery(query)
  if (!terms.length) return []
  const passages = splitPassages(text)
  return passages
    .map((t, index) => ({ index, text: t, score: scorePassage(t, terms, query) }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, k))
}
