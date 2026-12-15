import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"
import { SyncEngine } from "../src/engine"
import { MemoryDriver } from "../src/providers/memory"
import { SyncStore, DEFAULT_CONFIG } from "../src/store"

let tmp = ""
let dataRoot = ""
let store: SyncStore
let driver: MemoryDriver
let engine: SyncEngine

function write(rel: string, content: string) {
  const abs = path.join(dataRoot, ...rel.split("/"))
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content, "utf-8")
  return abs
}

function read(rel: string): string {
  return fs.readFileSync(path.join(dataRoot, ...rel.split("/")), "utf-8")
}

function cloudWrite(rel: string, content: string) {
  driver.files.set(rel, { buf: Buffer.from(content, "utf-8"), mtime: Date.now() + 5000 })
}

function cloudRead(rel: string): string {
  return driver.files.get(rel)?.buf.toString("utf-8") || ""
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "yuan-sync-"))
  dataRoot = path.join(tmp, "data")
  fs.mkdirSync(path.join(dataRoot, "knowledge", "pages"), { recursive: true })
  store = new SyncStore(path.join(tmp, "sync"))
  store.saveConfig({ ...DEFAULT_CONFIG, enabled: true, provider: "aliyun", remoteDir: "/元同步" })
  driver = new MemoryDriver()
  engine = new SyncEngine({
    store,
    dataRoot,
    driverFactory: () => driver,
  })
})

afterEach(() => {
  try {
    fs.rmSync(tmp, { recursive: true, force: true })
  } catch {}
})

describe("网盘同步引擎", () => {
  test("首次同步：本地上传", async () => {
    write("knowledge/pages/a.md", "# A\n\n第一版")
    const run = await engine.run("test")
    expect(run.ok).toBe(true)
    expect(run.uploaded).toBe(1)
    expect(cloudRead("knowledge/pages/a.md")).toContain("第一版")
  })

  test("云端新文件下载到本地", async () => {
    cloudWrite("knowledge/pages/b.md", "# B\n\n手机写的")
    const run = await engine.run("test")
    expect(run.downloaded).toBe(1)
    expect(read("knowledge/pages/b.md")).toContain("手机写的")
  })

  test("本地修改上传，云端修改下载", async () => {
    write("knowledge/pages/a.md", "# A\n\nv1")
    await engine.run("test")

    write("knowledge/pages/a.md", "# A\n\nv2-电脑改")
    await engine.run("test")
    expect(cloudRead("knowledge/pages/a.md")).toContain("v2-电脑改")

    cloudWrite("knowledge/pages/a.md", "# A\n\nv3-手机改")
    await engine.run("test")
    expect(read("knowledge/pages/a.md")).toContain("v3-手机改")
  })

  test("两边都改：保留本地并备份远端", async () => {
    write("knowledge/pages/a.md", "# A\n\nbase")
    await engine.run("test")

    write("knowledge/pages/a.md", "# A\n\nlocal-change")
    cloudWrite("knowledge/pages/a.md", "# A\n\nremote-change-different-size")
    const run = await engine.run("test")

    expect(run.conflicts).toBe(1)
    expect(read("knowledge/pages/a.md")).toContain("local-change")
    expect(cloudRead("knowledge/pages/a.md")).toContain("local-change")
    const backups = fs.readdirSync(store.conflictsDir)
    expect(backups.length).toBe(1)
    expect(fs.readFileSync(path.join(store.conflictsDir, backups[0]), "utf-8")).toContain("remote-change-different-size")
  })

  test("删除双向传播（本地删 → 云端删）", async () => {
    write("knowledge/pages/a.md", "# A")
    await engine.run("test")
    fs.unlinkSync(path.join(dataRoot, "knowledge/pages/a.md"))

    // 删掉本地目录里的文件后立刻同步；state 里还有记录 → 删除传播
    const run = await engine.run("test")
    expect(run.removed).toBe(1)
    expect(driver.files.has("knowledge/pages/a.md")).toBe(false)
  })

  test("删除双向传播（云端删 → 本地删）", async () => {
    write("knowledge/pages/a.md", "# A")
    await engine.run("test")
    driver.files.delete("knowledge/pages/a.md")

    const run = await engine.run("test")
    expect(run.removed).toBe(1)
    expect(fs.existsSync(path.join(dataRoot, "knowledge/pages/a.md"))).toBe(false)
  })

  test("无变化时第二次同步全部跳过", async () => {
    write("knowledge/pages/a.md", "# A")
    write("knowledge/books/b.json", "{}")
    await engine.run("test")
    const run = await engine.run("test")
    expect(run.uploaded).toBe(0)
    expect(run.downloaded).toBe(0)
    expect(run.skipped).toBe(2)
  })

  test("状态落盘后可恢复", async () => {
    write("knowledge/pages/a.md", "# A")
    await engine.run("test")
    const saved = store.loadState()
    expect(Object.keys(saved.files).length).toBe(1)
    const reloaded = new SyncStore(path.join(tmp, "sync"))
    expect(Object.keys(reloaded.loadState().files).length).toBe(1)
  })
})
