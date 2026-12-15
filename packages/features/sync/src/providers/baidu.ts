// 百度网盘（开放平台 API，access_token 鉴权）
// 凭据：accessToken（必需）；refreshToken + clientId + clientSecret 可选，过期自动刷新
// 应用只能访问 /apps/<应用名> 下的目录，remoteDir 默认 /apps/元同步
import * as fs from "fs"
import * as path from "path"
import type { CloudDriver, ConnectResult, RemoteEntry } from "../types"
import { fetchJson, joinRel, dirName, baseName, md5 } from "../utils"

const PAN = "https://pan.baidu.com/rest/2.0/xpan"
const PCS = "https://d.pcs.baidu.com/rest/2.0/pcs/superfile2"

export class BaiduDriver implements CloudDriver {
  readonly id = "baidu" as const
  readonly label = "百度网盘"

  private accessToken = ""

  constructor(
    private readonly creds: Record<string, string>,
    private readonly remoteDir: string,
  ) {}

  private async ensureToken(): Promise<string> {
    if (this.accessToken) return this.accessToken
    const direct = String(this.creds.accessToken || "")
    const refresh = String(this.creds.refreshToken || "")
    const clientId = String(this.creds.clientId || "")
    const clientSecret = String(this.creds.clientSecret || "")
    if (refresh && clientId && clientSecret) {
      const qs = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refresh,
        client_id: clientId,
        client_secret: clientSecret,
      })
      const data = await fetchJson(`https://openapi.baidu.com/oauth/2.0/token?${qs.toString()}`)
      if (!data.access_token) throw new Error("百度网盘刷新 access_token 失败")
      this.accessToken = String(data.access_token)
      return this.accessToken
    }
    if (!direct) throw new Error("缺少 accessToken（或 refreshToken + clientId + clientSecret）")
    this.accessToken = direct
    return direct
  }

  private cloudPath(rel: string): string {
    return "/" + joinRel(this.remoteDir, rel)
  }

  private async api<T = any>(apiPath: string, params: Record<string, string>): Promise<T> {
    const token = await this.ensureToken()
    const qs = new URLSearchParams({ ...params, access_token: token })
    return fetchJson(`${PAN}/${apiPath}?${qs.toString()}`)
  }

  private async form<T = any>(apiPath: string, fields: Record<string, string>): Promise<T> {
    const token = await this.ensureToken()
    const qs = new URLSearchParams({ access_token: token })
    const body = new URLSearchParams(fields)
    return fetchJson(`${PAN}/${apiPath}?${qs.toString()}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    })
  }

  async connect(): Promise<ConnectResult> {
    const token = await this.ensureToken()
    const data = await fetchJson(`https://pan.baidu.com/rest/2.0/xpan/nas?method=uinfo&access_token=${encodeURIComponent(token)}`)
    if (data?.errno && data.errno !== 0) throw new Error(`百度网盘：${data.errmsg || data.errno}`)
    return { account: String(data?.baidu_name || data?.netdisk_name || "百度网盘"), detail: this.cloudPath("") }
  }

  private async ensurePath(relDir: string): Promise<void> {
    const full = this.cloudPath(relDir)
    const segs = full.split("/").filter(Boolean)
    let acc = ""
    for (const seg of segs) {
      acc += "/" + seg
      try {
        await this.form("file", { method: "create", path: acc, isdir: "1", rtype: "1" })
      } catch {
        // 已存在会返回错误，忽略；真正的失败会在后续上传/list 暴露
      }
    }
  }

  async ensureDir(relPath: string): Promise<void> {
    await this.ensurePath(relPath)
  }

  async list(relDir: string): Promise<RemoteEntry[]> {
    const cloudRoot = this.cloudPath(relDir)
    const baseRel = joinRel(relDir)
    const out: RemoteEntry[] = []
    const walk = async (dir: string, prefix: string) => {
      let start = 0
      for (let page = 0; page < 50; page++) {
        const data = await this.api("file", {
          method: "list",
          dir,
          start: String(start),
          limit: "1000",
          web: "1",
        })
        if (data?.errno && data.errno !== 0) throw new Error(`百度网盘 list：${data.errmsg || data.errno}`)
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
        start += 1000
      }
    }
    await walk(cloudRoot, baseRel)
    return out
  }

  async upload(localPath: string, relPath: string, mtimeMs: number): Promise<RemoteEntry> {
    const rel = joinRel(relPath)
    await this.ensurePath(dirName(rel))
    const cloud = this.cloudPath(rel)
    const buf = fs.readFileSync(localPath)
    const block = md5(buf)

    const pre = await this.form("file", {
      method: "precreate",
      path: cloud,
      size: String(buf.length),
      isdir: "0",
      autoinit: "1",
      rtype: "1",
      block_list: JSON.stringify([block]),
    })
    if (pre?.errno && pre.errno !== 0) throw new Error(`百度网盘预上传失败：${pre.errmsg || pre.errno}`)
    const uploadId = String(pre?.uploadid || "")

    const token = await this.ensureToken()
    const qs = new URLSearchParams({
      method: "upload",
      access_token: token,
      type: "tmpfile",
      path: cloud,
      uploadid: uploadId,
      partseq: "0",
    })
    const form = new FormData()
    form.append("file", new Blob([new Uint8Array(buf)]), baseName(rel))
    const upRes = await fetch(`${PCS}?${qs.toString()}`, { method: "POST", body: form })
    if (!upRes.ok) throw new Error(`上传到百度网盘失败：${upRes.status}`)

    const created = await this.form("file", {
      method: "create",
      path: cloud,
      size: String(buf.length),
      isdir: "0",
      rtype: "1",
      uploadid: uploadId,
      block_list: JSON.stringify([block]),
    })
    if (created?.errno && created.errno !== 0) throw new Error(`百度网盘创建文件失败：${created.errmsg || created.errno}`)
    return { path: rel, dir: false, size: buf.length, mtime: mtimeMs, id: String(created?.fs_id || "") }
  }

  async download(entry: RemoteEntry, localPath: string): Promise<void> {
    const data = await this.api("file", { method: "filemetas", dlink: "1", fsids: JSON.stringify([Number(entry.id)]) })
    const dlink = String(data?.list?.[0]?.dlink || "")
    if (!dlink) throw new Error("百度网盘没有返回下载地址")
    const token = await this.ensureToken()
    const url = dlink.includes("?") ? `${dlink}&access_token=${encodeURIComponent(token)}` : `${dlink}?access_token=${encodeURIComponent(token)}`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`从百度网盘下载失败：${res.status}`)
    fs.mkdirSync(path.dirname(localPath), { recursive: true })
    fs.writeFileSync(localPath, Buffer.from(await res.arrayBuffer()))
  }

  async remove(entry: RemoteEntry): Promise<void> {
    const data = await this.form("file", {
      method: "filemanager",
      opera: "delete",
      async: "0",
      filelist: JSON.stringify([this.cloudPath(entry.path)]),
    })
    if (data?.errno && data.errno !== 0) throw new Error(`百度网盘删除失败：${data.errmsg || data.errno}`)
  }
}
