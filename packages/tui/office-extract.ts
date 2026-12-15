// Office 附件文本预提取：pptx/docx/xlsx 本质是 zip，这里直接解包提取可见文本，
// 让模型/子代理不用自己解析二进制（read 读出来是乱码），也不至于只看目录就复述旧结论。
import { inflateRawSync } from "zlib"
import { readFileSync } from "fs"

const EOCD_SIG = 0x06054b50
const CD_SIG = 0x02014b50
const LOCAL_SIG = 0x04034b50

interface ZipEntry {
  name: string
  method: number
  dataOffset: number
  compSize: number
}

function findZipEntries(buf: Buffer): ZipEntry[] {
  // 从末尾向前找 EOCD 签名
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65536); i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return []
  const count = buf.readUInt16LE(eocd + 10)
  let off = buf.readUInt32LE(eocd + 16)
  const entries: ZipEntry[] = []
  for (let n = 0; n < count; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== CD_SIG) break
    const method = buf.readUInt16LE(off + 10)
    const compSize = buf.readUInt32LE(off + 20)
    const nameLen = buf.readUInt16LE(off + 28)
    const extraLen = buf.readUInt16LE(off + 30)
    const commentLen = buf.readUInt16LE(off + 32)
    const localOffset = buf.readUInt32LE(off + 42)
    const name = buf.toString("utf8", off + 46, off + 46 + nameLen).replace(/\\/g, "/")
    // local header: 解析 data 起始位置
    let dataOffset = localOffset + 30
    if (localOffset + 4 <= buf.length && buf.readUInt32LE(localOffset) === LOCAL_SIG) {
      const lNameLen = buf.readUInt16LE(localOffset + 26)
      const lExtraLen = buf.readUInt16LE(localOffset + 28)
      dataOffset = localOffset + 30 + lNameLen + lExtraLen
    }
    entries.push({ name, method, dataOffset, compSize })
    off += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

function readEntry(buf: Buffer, entry: ZipEntry): Buffer {
  const slice = buf.subarray(entry.dataOffset, entry.dataOffset + entry.compSize)
  if (entry.method === 0) return slice
  if (entry.method === 8) {
    try {
      return inflateRawSync(slice)
    } catch {
      return Buffer.alloc(0)
    }
  }
  return Buffer.alloc(0)
}

// 抓 <a:t>（pptx）/<w:t>（docx）/<t>（xlsx）里的文本
function textOfXml(xml: string): string {
  const out: string[] = []
  const re = /<(?:a:t|w:t|t)(?:\s[^>]*)?>([\s\S]*?)<\/(?:a:t|w:t|t)>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml))) out.push(m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/_x([0-9A-Fa-f]{4})_/g, (_s, h) => String.fromCodePoint(parseInt(h, 16))))
  return out.join(" ")
}

function pptxText(buf: Buffer): string {
  const entries = findZipEntries(buf)
  const slides = entries
    .filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.name))
    .sort((a, b) => parseInt(a.name.match(/\d+/)?.[0] || "0") - parseInt(b.name.match(/\d+/)?.[0] || "0"))
  const parts: string[] = []
  for (const e of slides) {
    const xml = readEntry(buf, e).toString("utf8")
    const text = textOfXml(xml).trim()
    if (text) parts.push(`【第${e.name.match(/\d+/)?.[0] || "?"}页】${text}`)
  }
  return parts.join("\n")
}

function docxText(buf: Buffer): string {
  const entry = findZipEntries(buf).find((e) => e.name === "word/document.xml")
  if (!entry) return ""
  const xml = readEntry(buf, entry).toString("utf8")
  // 段落级换行
  return xml
    .split(/<\/w:p>/)
    .map((para) => textOfXml(para))
    .filter((s) => s.trim())
    .join("\n")
}

function xlsxText(buf: Buffer): string {
  const entries = findZipEntries(buf)
  // sharedStrings：单元格共享文本池
  const shared: string[] = []
  const ss = entries.find((e) => e.name === "xl/sharedStrings.xml")
  if (ss) {
    const xml = readEntry(buf, ss).toString("utf8")
    const re = /<si[^>]*>([\s\S]*?)<\/si>/g
    let m: RegExpExecArray | null
    while ((m = re.exec(xml))) {
      const inner = textOfXml(m[1]).trim()
      shared.push(inner)
    }
  }
  const sheets = entries
    .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name))
    .sort((a, b) => parseInt(a.name.match(/\d+/)?.[0] || "0") - parseInt(b.name.match(/\d+/)?.[0] || "0"))
  const parts: string[] = []
  for (const e of sheets) {
    const xml = readEntry(buf, e).toString("utf8")
    const cells: string[] = []
    // <c r="A1" t="s"><v>0</v></c> → shared[0]；t="inlineStr" → <is><t>
    const re = /<c[^>]*r="([A-Z]+\d+)"[^>]*>([\s\S]*?)<\/c>/g
    let m: RegExpExecArray | null
    while ((m = re.exec(xml))) {
      const ref = m[1]
      const body = m[2]
      const t = /<v>([\s\S]*?)<\/v>/.exec(body)
      const isInline = /<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/.exec(body)
      let val = ""
      if (isInline) {
        val = isInline[1].trim()
      } else if (t) {
        const idx = parseInt(t[1], 10)
        if (!Number.isNaN(idx) && shared[idx] !== undefined) val = shared[idx]
        else val = t[1]
      }
      if (val) cells.push(`${ref}:${val}`)
    }
    if (cells.length) parts.push(`【${e.name.match(/\d+/)?.[0] || "?"}】\n${cells.join("\n")}`)
  }
  return parts.join("\n\n")
}

// 通用 HTML/XHTML 去标签（epub 章节、网页正文都走它）
export function stripHtml(html: string): string {
  return String(html || "")
    .replace(/<(script|style|head|noscript)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|blockquote|figcaption)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

// 规范化 zip 内相对路径（去掉 ./、解开 ../）
function normalizeZipPath(p: string): string {
  const out: string[] = []
  for (const seg of String(p).replace(/\\/g, "/").split("/")) {
    if (!seg || seg === ".") continue
    if (seg === "..") out.pop()
    else out.push(seg)
  }
  return out.join("/")
}

// epub 本质是 zip：container.xml → .opf → spine 顺序 → 逐个 xhtml 去标签
function epubText(buf: Buffer): string {
  const entries = findZipEntries(buf)
  const byName = (n: string) => entries.find((e) => e.name.toLowerCase() === n.toLowerCase())
  let opfPath = ""
  const container = byName("META-INF/container.xml")
  if (container) {
    const m = /<rootfile[^>]*full-path="([^"]+)"/i.exec(readEntry(buf, container).toString("utf8"))
    if (m) opfPath = m[1]
  }
  if (!opfPath) {
    const opf = entries.find((e) => /\.opf$/i.test(e.name))
    if (opf) opfPath = opf.name
  }
  if (!opfPath) return ""
  const opfEntry = byName(opfPath)
  if (!opfEntry) return ""
  const opf = readEntry(buf, opfEntry).toString("utf8")
  const baseDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : ""
  const manifest: Record<string, string> = {}
  const itemRe = /<item\b[^>]*>/gi
  let m: RegExpExecArray | null
  while ((m = itemRe.exec(opf))) {
    const id = /\bid="([^"]+)"/i.exec(m[0])?.[1]
    const href = /\bhref="([^"]+)"/i.exec(m[0])?.[1]
    if (id && href) manifest[id] = decodeURIComponent(href)
  }
  const order: string[] = []
  const refRe = /<itemref\b[^>]*idref="([^"]+)"/gi
  while ((m = refRe.exec(opf))) {
    const href = manifest[m[1]]
    if (href) order.push(href)
  }
  const files = order.length ? order : Object.values(manifest).filter((h) => /\.(x?html?|htm)$/i.test(h))
  const parts: string[] = []
  for (const href of files) {
    const full = normalizeZipPath(baseDir + href)
    const e = byName(full) || entries.find((x) => normalizeZipPath(x.name) === full)
    if (!e) continue
    const text = stripHtml(readEntry(buf, e).toString("utf8"))
    if (text) parts.push(text)
  }
  return parts.join("\n\n")
}

// PDF：复用前端同一份 pdf.js（vendor），逐页取文字层
export async function extractPdfText(absPath: string): Promise<string> {
  let buf: Buffer
  try { buf = readFileSync(absPath) } catch { return "" }
  try {
    const pdfjs: any = await import(new URL("./web/vendor/pdf.min.mjs", import.meta.url).href)
    try { (globalThis as any).pdfjsWorker = await import(new URL("./web/vendor/pdf.worker.min.mjs", import.meta.url).href) } catch {}
    const task = pdfjs.getDocument({ data: new Uint8Array(buf), useWorkerFetch: false, isEvalSupported: false, disableFontFace: true })
    const doc = await task.promise
    const parts: string[] = []
    for (let i = 1; i <= doc.numPages; i++) {
      try {
        const page = await doc.getPage(i)
        const tc = await page.getTextContent()
        const s = (tc.items || []).map((x: any) => x.str || "").join(" ").replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim()
        if (s) parts.push(s)
        try { page.cleanup?.() } catch {}
      } catch {}
    }
    try { await doc.destroy() } catch {}
    return parts.join("\n\n")
  } catch {
    return ""
  }
}

const MAX = 6000

export function extractOfficeText(absPath: string): string {
  const ext = absPath.toLowerCase().split(".").pop() || ""
  let buf: Buffer
  try {
    buf = readFileSync(absPath)
  } catch {
    return ""
  }
  let text = ""
  if (ext === "pptx") text = pptxText(buf)
  else if (ext === "docx") text = docxText(buf)
  else if (ext === "xlsx") text = xlsxText(buf)
  else return ""
  text = text.replace(/\s+/g, " ").trim()
  if (!text) return ""
  return text.length > MAX ? text.slice(0, MAX) + "…（截断）" : text
}

// 不截断的 office 全文（精读学习用）
export function extractOfficeFullText(absPath: string): string {
  const ext = absPath.toLowerCase().split(".").pop() || ""
  let buf: Buffer
  try {
    buf = readFileSync(absPath)
  } catch {
    return ""
  }
  let text = ""
  if (ext === "pptx") text = pptxText(buf)
  else if (ext === "docx") text = docxText(buf)
  else if (ext === "xlsx") text = xlsxText(buf)
  return text.replace(/[ \t]+/g, " ").trim()
}

// 统一按扩展名抽取任意电子书/文档的全文
export async function extractBookText(absPath: string): Promise<string> {
  const ext = absPath.toLowerCase().split(".").pop() || ""
  if (["txt", "md", "markdown", "csv", "json", "log"].includes(ext)) {
    try { return readFileSync(absPath, "utf-8") } catch { return "" }
  }
  if (ext === "pdf") return await extractPdfText(absPath)
  if (ext === "epub") {
    try { return epubText(readFileSync(absPath)) } catch { return "" }
  }
  if (ext === "docx" || ext === "pptx" || ext === "xlsx") return extractOfficeFullText(absPath)
  return ""
}
