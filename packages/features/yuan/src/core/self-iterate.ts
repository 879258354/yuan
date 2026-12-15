/* 元 · 自我迭代（纯函数部分）：改自己的 rules 时做安全校验。
   无副作用、无 IO，可单测。IO（备份 / 写盘 / 记账）留在 server.ts。

   起因：元以前用 bash/PowerShell 拼字符串改 rules，给 CORE.md 加了 UTF-8 BOM，
   frontmatter 的 --- 不在行首，解析和校验全废。所以「改规则」必须有守卫：
   find 唯一匹配、写后 frontmatter 还在行首、字段不许变少。 */

export interface RuleEdit {
  find: string
  replace: string
  all?: boolean
}

export interface RuleEditResult {
  ok: boolean
  text?: string
  error?: string
  changed: number
}

/** 去掉 UTF-8 BOM：PowerShell 写文件时常顺手加，加了 frontmatter 就废了 */
export function stripBom(text: string): string {
  return String(text ?? "").charCodeAt(0) === 0xfeff ? String(text).slice(1) : String(text ?? "")
}

/** 数 frontmatter 里的字段数（没有 frontmatter 返回 0） */
export function frontmatterKeyCount(text: string): number {
  const t = String(text ?? "")
  if (!t.startsWith("---\n")) return 0
  const end = t.indexOf("\n---", 3)
  if (end < 0) return 0
  return (t.slice(3, end).match(/^[a-zA-Z_]+:/gm) || []).length
}

/** 应用一组替换（顺序执行），并可选在末尾追加。校验失败返回 error，不改。 */
export function applyRuleEdit(before: string, edits: RuleEdit[], append?: string): RuleEditResult {
  const source = stripBom(before)
  let out = source
  let changed = 0
  const list = Array.isArray(edits) ? edits : []
  for (const edit of list) {
    const find = String(edit?.find ?? "")
    if (!find) return { ok: false, changed, error: "edits 里有一条 find 是空的" }
    const first = out.indexOf(find)
    if (first < 0) return { ok: false, changed, error: `没找到要改的内容：${find.slice(0, 60)}` }
    if (!edit?.all) {
      const second = out.indexOf(find, first + find.length)
      if (second >= 0) return { ok: false, changed, error: `这段内容出现了多次（${find.slice(0, 40)}…），写全一点或 all:true` }
    }
    out = out.split(find).join(String(edit?.replace ?? ""))
    changed++
  }
  if (append != null && String(append)) {
    out = out.replace(/\s*$/, "") + "\n\n" + String(append).trim() + "\n"
    changed++
  }
  if (out === source) return { ok: false, changed, error: "内容没变，不用改" }
  // 写后校验：frontmatter 必须还在行首，字段不能变少（防止把文件改坏）
  if (source.startsWith("---\n") && !out.startsWith("---\n")) {
    return { ok: false, changed, error: "改完 frontmatter 的 --- 不在行首了，已放弃这次修改" }
  }
  if (frontmatterKeyCount(out) < frontmatterKeyCount(source)) {
    return { ok: false, changed, error: "改完 frontmatter 字段变少了，已放弃这次修改" }
  }
  return { ok: true, text: out, changed }
}
