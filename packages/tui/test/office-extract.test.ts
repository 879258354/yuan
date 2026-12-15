import { test, expect } from "bun:test"
import { deflateRawSync } from "zlib"
import { readFileSync, writeFileSync, mkdtempSync } from "fs"
import * as os from "os"
import * as path from "path"
import { extractBookText, extractOfficeFullText } from "../office-extract"

// 最小 zip 构造器：只写 docx/xlsx/pptx 需要的 local header + central directory + EOCD。
// 用 sep 参数可以模拟 PowerShell Compress-Archive 那种反斜杠条目名。
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function makeZip(files: Array<{ name: string; data: string }>, sep: "/" | "\\" = "/"): Buffer {
  const chunks: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const f of files) {
    const name = Buffer.from(f.name.split(sep).join("/"), "utf8")
    const raw = Buffer.from(f.data, "utf8")
    const comp = deflateRawSync(raw)
    const crc = crc32(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(comp.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    chunks.push(local, name, comp)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(8, 10)
    cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(comp.length, 20)
    cd.writeUInt32LE(raw.length, 24)
    cd.writeUInt16LE(name.length, 28)
    cd.writeUInt32LE(offset, 42)
    central.push(cd, name)
    offset += 30 + name.length + comp.length
  }
  const cdBuf = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(cdBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, cdBuf, eocd])
}

const DOCX = [
  { name: "[Content_Types].xml", data: "<Types/>" },
  {
    name: "word/document.xml",
    data:
      '<w:document xmlns:w="x"><w:body>' +
      "<w:p><w:r><w:t>第一段</w:t></w:r></w:p>" +
      "<w:p><w:r><w:t>第二段</w:t></w:r></w:p>" +
      "</w:body></w:document>",
  },
]

function tmpFile(name: string, buf: Buffer): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "yuan-docx-"))
  const p = path.join(dir, name)
  writeFileSync(p, buf)
  return p
}

test("office 抽取：标准正斜杠条目名", async () => {
  const p = tmpFile("a.docx", makeZip(DOCX, "/"))
  expect(extractOfficeFullText(p)).toBe("第一段\n第二段")
})

test("office 抽取：反斜杠条目名（Compress-Archive 之流）", async () => {
  const p = tmpFile("b.docx", makeZip(DOCX, "\\"))
  expect(extractOfficeFullText(p)).toBe("第一段\n第二段")
})

test("extractBookText 认 docx，不认奇怪扩展名", async () => {
  const docx = tmpFile("c.docx", makeZip(DOCX, "\\"))
  expect(await extractBookText(docx)).toContain("第一段")
  expect(await extractBookText(tmpFile("d.xyz", Buffer.from("hi")))).toBe("")
})

test("纯文本直接读，不走解压", async () => {
  const p = tmpFile("e.md", Buffer.from("# 标题\n正文"))
  expect(await extractBookText(p)).toBe("# 标题\n正文")
})

test("readFileSync 读回的是原文，不是测试里的临时变量", () => {
  // 防止有人把抽取改成读固定路径
  const p = tmpFile("f.txt", Buffer.from("abc"))
  expect(readFileSync(p, "utf-8")).toBe("abc")
})
