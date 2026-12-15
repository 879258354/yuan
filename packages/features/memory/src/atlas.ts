// Atlas：把知识库页面编译成只读的 WIKI.md 目录，注入时只带目录不带正文，省 token。
import type { MemoryStore } from "./memory"

export interface AtlasPage {
  title?: string
  kind?: string
  tags?: string[]
  content?: string
  updatedAt?: string
}

const KIND_LABEL: Record<string, string> = {
  wiki: "知识库",
  note: "我的笔记",
  "book-summary": "读书沉淀",
}

function summaryOf(content?: string): string {
  const text = String(content || "")
    .replace(/^---[\s\S]*?---/, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, "$1")
    .replace(/[#>*`_~-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return text.length > 70 ? text.slice(0, 70) + "…" : text
}

export function buildWikiDirectory(pages: AtlasPage[], maxChars = 4800): string {
  const groups = new Map<string, AtlasPage[]>()
  for (const p of pages) {
    if (!p || !p.title) continue
    const kind = String(p.kind || "wiki")
    const label = KIND_LABEL[kind] || "其他"
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label)!.push(p)
  }
  const total = pages.filter((p) => p?.title).length
  const lines: string[] = [`# 知识目录`, "", `共 ${total} 页。按主题列出，正文请用 search_wiki 检索。`]
  const order = ["知识库", "我的笔记", "读书沉淀", "其他"]
  for (const label of order) {
    const list = groups.get(label)
    if (!list?.length) continue
    lines.push("", `## ${label}（${list.length}）`)
    const sorted = list.slice().sort((a, b) => String(a.title).localeCompare(String(b.title), "zh"))
    for (const p of sorted) {
      const tags = Array.isArray(p.tags) && p.tags.length ? ` · ${p.tags.slice(0, 4).join("/")}` : ""
      const sum = summaryOf(p.content)
      lines.push(`- [[${p.title}]]${tags}${sum ? ` — ${sum}` : ""}`)
    }
  }
  let out = lines.join("\n") + "\n"
  if (out.length > maxChars) {
    out = out.slice(0, maxChars)
    const cut = out.lastIndexOf("\n")
    out = (cut > 0 ? out.slice(0, cut) : out) + "\n…（目录已截断，用 search_wiki 查完整内容）\n"
  }
  return out
}

export function syncWikiDirectory(store: MemoryStore, pages: AtlasPage[], maxChars = store.config.wikiBudgetTokens * 4): boolean {
  const next = buildWikiDirectory(pages, Math.max(1200, maxChars))
  if (next === store.readWiki()) return false
  store.writeRawWiki(next)
  return true
}
