// 百度网盘（网页接口，cookie 鉴权）
// 扫码登录拿到 BDUSS/STOKEN 后走这条路：不需要开放平台应用，不设 /apps 目录限制。
import * as fs from "fs"
import * as path from "path"
import type { CloudDriver, ConnectResult, RemoteEntry } from "../types"
import { joinRel, dirName, baseName, md5 } from "../utils"

const PAN = "https://pan.baidu.com"
const PCS = "https://c3.pcs.baidu.com/rest/2.0/pcs/superfile2"

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"

export class BaiduCookieDriver implements CloudDriver {
  readonly id = "baidu" as const
  readonly label = "百度网盘"

  private bdstoken = ""
  private tokenAt = 0

  constructor(
    private readonly creds: Record<string, string>,
    private readonly remoteDir: string,
  ) {}

  private get cookie(): string {
    const c = String(this.creds.cookie || "")
    if (!c) throw new Error("缺少登录 cookie（点「扫码登录」）")
    return c
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      cookie: this.cookie,
      "user-agent": UA,
      referer: "https://pan.baidu.com/",
      ...extra,
    }
  }

  private cloudPath(rel: string): string {
    return "/" + joinRel(this.remoteDir, rel)
  }

  private async apiJson(url: string, init: RequestInit = {}): Promise<any> {
    const res = await fetch(url, init)
    const text = await res.text()
    let data: any = {}
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      throw new Error(`百度返回了非 JSON：${text.slice(0, 120)}`)
    }
    return data
  }

  private async token(): Promise<string> {
    if (this.bdstoken && Date.now() - this.tokenAt < 10 * 60_000) return this.bdstoken
    const data = await this.apiJson(
      `${PAN}/api/gettemplatevariable?clienttype=0&app_id=250528&web=1&fields=${encodeURIComponent(
        '["bdstoken","sign","timestamp"]',
      )}`,
      { headers: this.headers() },
    )
    const t = String(data?.result?.bdstoken || "")
    if (!t) throw new Error("百度 cookie 已失效，请重新扫码登录")
    this.bdstoken = t
    this.tokenAt = Date.now()
    return t
  }

  private async postForm(url: string, fields: Record<string, string>): Promise<any> {
    return this.apiJson(url, {
      method: "POST",
      headers: this.headers({ "content-type": "application/x-www-form-urlencoded" }),
      body: new URLSearchParams(fields).toString(),
    })
  }

  async connect(): Promise<ConnectResult> {
    const token = await this.token()
    const data = await this.apiJson(
      `${PAN}/api/quota?checkfree=1&checkexpire=1&clienttype=0&app_id=250528&web=1&bdstoken=${encodeURIComponent(token)}`,
      { headers: this.headers() },
    )
    if (data?.errno && data.errno !== 0) throw new Error(`百度网盘：${data.errmsg || data.errno}`)
    return { account: "百度网盘", detail: "cookie 有效" }
  }

  async ensureDir(relPath: string): Promise<void> {
    const token = await this.token()
    const full = this.cloudPath(relPath)
    let acc = ""
    for (const seg of full.split("/").filter(Boolean)) {
      acc += "/" + seg
      const data = await this.postForm(
        `${PAN}/api/create?a=commit&channel=chunlei&app_id=250528&web=1&bdstoken=${encodeURIComponent(token)}`,
        { path: acc, isdir: "1", block_list: "[]", size: "0" },
      )
      // errno 0 = 建成；-8 = 已存在；其它交给后面的上传/列表暴露
      if (data?.errno && data.errno !== 0 && data.errno !== -8 && data.errno !== -9) {
        throw new Error(`百度建目录失败：${data.errmsg || data.errno}`)
      }
    }
  }

  async list(relDir: string): Promise<RemoteEntry[]> {
    const token = await this.token()
    const start = this.cloudPath(relDir)
    const baseRel = joinRel(relDir)
    const out: RemoteEntry[] = []
    const walk = async (dir: string, prefix: string) => {
      for (let page = 1; page <= 50; page++) {
        const qs = new URLSearchParams({
          order: "name",
          desc: "0",
          showempty: "0",
          web: "1",
          page: String(page),
          num: "1000",
          dir,
          t: String(Date.now()),
          channel: "chunlei",
          app_id: "250528",
          bdstoken: token,
        })
        const data = await this.apiJson(`${PAN}/api/list?${qs.toString()}`, { headers: this.headers() })
        if (data?.errno && data.errno !== 0) throw new Error(`百度列表失败：${data.errmsg || data.errno}`)
        const list = data?.list || []
        for (const item of list) {
          const name = String(item.server_filename || "")
          const rel = prefix ? `${prefix}/${name}` : name
          if (Number(item.isdir) === 1) {
            await walk(String(item.path), rel)
          } else {
            out.push({
              path: rel,
              dir: false,
              size: Number(item.size) || 0,
              mtime: Number(item.server_mtime || 0) * 1000,
              id: String(item.fs_id),
            })
          }
        }
        if (list.length < 1000) break
      }
    }
    await walk(start, baseRel)
    return out
  }

  async upload(localPath: string, relPath: string, mtimeMs: number): Promise<RemoteEntry> {
    const token = await this.token()
    const rel = joinRel(relPath)
    await this.ensureDir(dirName(rel))
    const cloud = this.cloudPath(rel)
    const buf = fs.readFileSync(localPath)
    const block = md5(buf)

    const pre = await this.postForm(
      `${PAN}/api/precreate?a=commit&channel=chunlei&app_id=250528&web=1&bdstoken=${encodeURIComponent(token)}`,
      {
        path: cloud,
        size: String(buf.length),
        isdir: "0",
        autoinit: "1",
        block_list: JSON.stringify([block]),
        target_path: dirName(cloud),
      },
    )
    if (pre?.errno && pre.errno !== 0) throw new Error(`百度预上传失败：${pre.errmsg || pre.errno}`)
    const uploadId = String(pre?.uploadid || "")

    const upQs = new URLSearchParams({
      method: "upload",
      app_id: "250528",
      channel: "chunlei",
      clienttype: "0",
      web: "1",
      path: cloud,
      uploadid: uploadId,
      partseq: "0",
    })
    const form = new FormData()
    form.append("file", new Blob([new Uint8Array(buf)]), baseName(rel))
    const upRes = await fetch(`${PCS}?${upQs.toString()}`, {
      method: "POST",
      headers: this.headers(),
      body: form,
    })
    if (!upRes.ok) throw new Error(`上传到百度失败：${upRes.status}`)

    const created = await this.postForm(
      `${PAN}/api/create?a=commit&channel=chunlei&app_id=250528&web=1&bdstoken=${encodeURIComponent(token)}`,
      {
        path: cloud,
        size: String(buf.length),
        isdir: "0",
        rtype: "1",
        uploadid: uploadId,
        block_list: JSON.stringify([block]),
      },
    )
    if (created?.errno && created.errno !== 0) {
      throw new Error(`百度创建文件失败：${created.errmsg || created.errno}`)
    }
    return { path: rel, dir: false, size: buf.length, mtime: mtimeMs, id: String(created?.fs_id || "") }
  }

  async download(entry: RemoteEntry, localPath: string): Promise<void> {
    const token = await this.token()
    const vars = await this.apiJson(
      `${PAN}/api/gettemplatevariable?clienttype=0&app_id=250528&web=1&fields=${encodeURIComponent(
        '["sign","timestamp"]',
      )}`,
      { headers: this.headers() },
    )
    const sign = String(vars?.result?.sign || "")
    const timestamp = String(vars?.result?.timestamp || "")
    const qs = new URLSearchParams({
      sign,
      timestamp,
      fidlist: JSON.stringify([Number(entry.id)]),
      type: "dlink",
      channel: "chunlei",
      web: "1",
      app_id: "250528",
      bdstoken: token,
    })
    const data = await this.apiJson(`${PAN}/api/download?${qs.toString()}`, { headers: this.headers() })
    if (data?.errno && data.errno !== 0) throw new Error(`百度取下载地址失败：${data.errmsg || data.errno}`)
    const dlink = String(data?.dlink?.[0]?.dlink || data?.dlink?.[0] || "")
    if (!dlink) throw new Error("百度没有返回下载地址")
    const res = await fetch(dlink, { headers: this.headers() })
    if (!res.ok) throw new Error(`从百度下载失败：${res.status}`)
    fs.mkdirSync(path.dirname(localPath), { recursive: true })
    fs.writeFileSync(localPath, Buffer.from(await res.arrayBuffer()))
  }

  async remove(entry: RemoteEntry): Promise<void> {
    const token = await this.token()
    const data = await this.postForm(
      `${PAN}/api/filemanager?opera=delete&async=0&channel=chunlei&app_id=250528&web=1&bdstoken=${encodeURIComponent(
        token,
      )}`,
      { filelist: JSON.stringify([this.cloudPath(entry.path)]) },
    )
    if (data?.errno && data.errno !== 0) throw new Error(`百度删除失败：${data.errmsg || data.errno}`)
  }
}
