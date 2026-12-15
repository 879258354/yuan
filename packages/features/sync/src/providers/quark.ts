// 夸克网盘（网页端接口，cookie 鉴权）
// 凭据：cookie —— 浏览器登录 pan.quark.cn 后复制整段 Cookie
// 注意：非官方开放 API，接口变动时可能需要调整。
import * as fs from "fs"
import * as path from "path"
import type { CloudDriver, ConnectResult, RemoteEntry } from "../types"
import { fetchJson, joinRel, dirName, baseName, md5, sha1 } from "../utils"

const BASE = "https://drive.quark.cn/1/clouddrive"
const Q = "pr=ucpro&fr=pc"

export class QuarkDriver implements CloudDriver {
  readonly id = "quark" as const
  readonly label = "夸克网盘"

  private dirIds = new Map<string, string>()
  private rootFid = "0"

  constructor(
    private readonly creds: Record<string, string>,
    private readonly remoteDir: string,
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const cookie = String(this.creds.cookie || "")
    if (!cookie) throw new Error("缺少 cookie")
    return {
      cookie,
      "content-type": "application/json",
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
      referer: "https://pan.quark.cn/",
      origin: "https://pan.quark.cn",
      ...extra,
    }
  }

  private async api<T = any>(apiPath: string, body: any, method = "POST"): Promise<T> {
    const url = `${BASE}/${apiPath}${apiPath.includes("?") ? "&" : "?"}${Q}`
    const data = await fetchJson(url, {
      method,
      headers: this.headers(),
      body: method === "GET" ? undefined : JSON.stringify(body || {}),
    })
    if (data && typeof data.code === "number" && data.code !== 0) {
      throw new Error(`夸克网盘 ${data.code}：${data.message || "请求失败"}`)
    }
    return data
  }

  async connect(): Promise<ConnectResult> {
    await this.api("file/sort?pdir_fid=0&_page=1&_size=1&_fetch_total=1", null, "GET")
    return { account: "夸克网盘", detail: "cookie 有效" }
  }

  private async findDir(parentFid: string, name: string): Promise<string | null> {
    let page = 1
    for (let i = 0; i < 50; i++) {
      const data = await this.api(
        `file/sort?pdir_fid=${encodeURIComponent(parentFid)}&_page=${page}&_size=200&_fetch_total=1`,
        null,
        "GET",
      )
      const list = data?.data?.list || []
      for (const item of list) {
        const isDir = item?.dir === true || item?.file_type === 1 || item?.file_type === "1"
        if (isDir && String(item.file_name) === name) return String(item.fid)
      }
      if (list.length < 200) break
      page++
    }
    return null
  }

  private async ensurePath(relDir: string): Promise<string> {
    let acc = ""
    let fid = this.rootFid
    const full = joinRel(this.remoteDir, relDir)
    for (const seg of full.split("/").filter(Boolean)) {
      acc = acc ? `${acc}/${seg}` : seg
      const known = this.dirIds.get(acc)
      if (known) {
        fid = known
        continue
      }
      const found = await this.findDir(fid, seg)
      if (found) {
        fid = found
      } else {
        const created = await this.api("file", {
          pdir_fid: fid,
          file_name: seg,
          dir_path: "",
          dir_init_lock: false,
        })
        const newFid = String(created?.data?.fid || "")
        if (!newFid) throw new Error(`创建夸克目录失败：${seg}`)
        fid = newFid
      }
      this.dirIds.set(acc, fid)
    }
    return fid
  }

  async ensureDir(relPath: string): Promise<void> {
    await this.ensurePath(relPath)
  }

  async list(relDir: string): Promise<RemoteEntry[]> {
    const startFid = await this.ensurePath(relDir)
    const baseRel = joinRel(relDir)
    const out: RemoteEntry[] = []
    const walk = async (fid: string, prefix: string) => {
      let page = 1
      for (let i = 0; i < 50; i++) {
        const data = await this.api(
          `file/sort?pdir_fid=${encodeURIComponent(fid)}&_page=${page}&_size=200&_fetch_total=1`,
          null,
          "GET",
        )
        const list = data?.data?.list || []
        for (const item of list) {
          const name = String(item.file_name || "")
          const rel = prefix ? `${prefix}/${name}` : name
          const isDir = item?.dir === true || item?.file_type === 1 || item?.file_type === "1"
          if (isDir) {
            this.dirIds.set(joinRel(this.remoteDir, rel), String(item.fid))
            await walk(String(item.fid), rel)
          } else {
            out.push({
              path: rel,
              dir: false,
              size: Number(item.size) || 0,
              mtime: Date.parse(String(item.updated_at || item.created_at || "")) || 0,
              id: String(item.fid),
            })
          }
        }
        if (list.length < 200) break
        page++
      }
    }
    await walk(startFid, baseRel)
    return out
  }

  async upload(localPath: string, relPath: string, mtimeMs: number): Promise<RemoteEntry> {
    const rel = joinRel(relPath)
    const parentFid = await this.ensurePath(dirName(rel))
    const name = baseName(rel)
    const buf = fs.readFileSync(localPath)

    // 同名覆盖：先删旧的（夸克同名会生成副本）
    let page = 1
    for (let i = 0; i < 20; i++) {
      const data = await this.api(
        `file/sort?pdir_fid=${encodeURIComponent(parentFid)}&_page=${page}&_size=200&_fetch_total=1`,
        null,
        "GET",
      )
      const list = data?.data?.list || []
      for (const item of list) {
        const isDir = item?.dir === true || item?.file_type === 1 || item?.file_type === "1"
        if (!isDir && String(item.file_name) === name) {
          await this.remove({ path: rel, dir: false, size: 0, mtime: 0, id: String(item.fid) })
        }
      }
      if (list.length < 200) break
      page++
    }

    const pre = await this.api("file/upload/pre", {
      pdir_fid: parentFid,
      file_name: name,
      size: buf.length,
      dir_path: "",
      dir_init_lock: false,
      parallel_upload: false,
    })
    const task = pre?.data || {}
    const taskId = String(task.task_id || "")
    const objKey = String(task.obj_key || "")
    const bucket = String(task.bucket || "ul-zb")
    const uploadId = String(task.upload_id || "")
    const authInfo = String(task.auth_info || "")
    if (!taskId || !objKey) throw new Error("夸克没有返回上传任务")

    await this.api("file/update/hash", { task_id: taskId, md5: md5(buf), sha1: sha1(buf) })

    const uploadUrl = `https://${bucket}.pds.quark.cn/${objKey}?partNumber=1&uploadId=${encodeURIComponent(uploadId)}`
    const upRes = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        authorization: authInfo,
        "content-type": "application/octet-stream",
        "x-oss-user-agent": "aliyun-sdk-js/1.0.0",
      },
      body: new Uint8Array(buf),
    })
    if (!upRes.ok) throw new Error(`上传到夸克失败：${upRes.status}`)

    const finish = await this.api("file/upload/finish", { task_id: taskId, obj_key: objKey })
    const fid = String(finish?.data?.fid || "")
    return { path: rel, dir: false, size: buf.length, mtime: mtimeMs, id: fid }
  }

  async download(entry: RemoteEntry, localPath: string): Promise<void> {
    const data = await this.api("file/download", { fids: [entry.id] })
    const url = String(data?.data?.[0]?.download_url || "")
    if (!url) throw new Error("夸克没有返回下载地址")
    const res = await fetch(url, { headers: { cookie: String(this.creds.cookie || "") } })
    if (!res.ok) throw new Error(`从夸克下载失败：${res.status}`)
    fs.mkdirSync(path.dirname(localPath), { recursive: true })
    fs.writeFileSync(localPath, Buffer.from(await res.arrayBuffer()))
  }

  async remove(entry: RemoteEntry): Promise<void> {
    await this.api("file/delete", { action_type: 2, filelist: [entry.id], exclude_fids: [] })
  }
}
