// 阿里云盘（开放平台 API）
// 凭据：refreshToken + clientId + clientSecret（阿里云盘开放平台创建应用后获取）
// 官方限制：上传前要先建文件记录，PUT 到 upload_url，再 complete。
import * as fs from "fs"
import * as path from "path"
import type { CloudDriver, ConnectResult, RemoteEntry } from "../types"
import { fetchJson, joinRel, dirName, baseName } from "../utils"

const API = "https://openapi.alipan.com"

export class AliyunDriver implements CloudDriver {
  readonly id = "aliyun" as const
  readonly label = "阿里云盘"

  private accessToken = ""
  private refreshToken = ""
  private expiresAt = 0
  private driveId = ""
  private rootId = "root"
  private dirIds = new Map<string, string>()
  /** 子项 id 缓存，减少 list 请求 */
  private childCache = new Map<string, Map<string, { id: string; type: string; size: number; mtime: number }>>()

  constructor(
    private readonly creds: Record<string, string>,
    private readonly remoteDir: string,
  ) {}

  private get clientId(): string {
    return String(this.creds.clientId || "")
  }
  private get clientSecret(): string {
    return String(this.creds.clientSecret || "")
  }

  private async ensureToken(): Promise<void> {
    if (this.accessToken && Date.now() < this.expiresAt - 60_000) return
    this.refreshToken = String(this.creds.refreshToken || this.refreshToken || "")
    if (!this.refreshToken) throw new Error("缺少 refreshToken（点「扫码登录」）")
    // 有开发者应用凭据走开放平台 OAuth；没有就用网页版 token 接口（扫码登录拿到的就是这种）
    if (this.clientId && this.clientSecret) {
      const data = await fetchJson(`${API}/oauth/access_token`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_id: this.clientId,
          client_secret: this.clientSecret,
          grant_type: "refresh_token",
          refresh_token: this.refreshToken,
        }),
      })
      if (!data.access_token) throw new Error("阿里云盘没有返回 access_token（refreshToken 可能已失效）")
      this.accessToken = String(data.access_token)
      if (data.refresh_token) this.refreshToken = String(data.refresh_token)
      this.expiresAt = Date.now() + (Number(data.expires_in) || 7200) * 1000
      return
    }
    const data = await fetchJson("https://auth.aliyundrive.com/v2/account/token", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-canary": "client=web,app=adrive,version=v2.3.1",
      },
      body: JSON.stringify({ grant_type: "refresh_token", refresh_token: this.refreshToken }),
    })
    if (!data.access_token) throw new Error("阿里云盘登录已过期，请重新扫码")
    this.accessToken = String(data.access_token)
    if (data.refresh_token) this.refreshToken = String(data.refresh_token)
    this.expiresAt = Date.now() + (Number(data.expires_in) || 7200) * 1000
    if (!this.driveId) {
      const info = await fetchJson(`${API}/adrive/v1.0/user/getDriveInfo`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.accessToken}`,
          "content-type": "application/json",
          "x-canary": "client=web,app=adrive,version=v2.3.1",
        },
        body: "{}",
      }).catch(() => null)
      this.driveId = String(info?.resource_drive_id || info?.default_drive_id || this.creds.driveId || "")
    }
  }

  private async api<T = any>(apiPath: string, body: any, method = "POST"): Promise<T> {
    await this.ensureToken()
    return fetchJson(API + apiPath, {
      method,
      headers: {
        authorization: `Bearer ${this.accessToken}`,
        "content-type": "application/json",
        "x-canary": "client=web,app=adrive,version=v2.3.1",
      },
      body: method === "GET" ? undefined : JSON.stringify(body || {}),
    })
  }

  async connect(): Promise<ConnectResult> {
    await this.ensureToken()
    if (!this.driveId) {
      const info = await this.api("/adrive/v1.0/user/getDriveInfo", {})
      this.driveId = String(info.resource_drive_id || info.default_drive_id || this.creds.driveId || "")
    }
    if (!this.driveId) throw new Error("没有拿到阿里云盘 drive_id")
    return { account: String(this.creds.driveId || "已连接"), detail: `drive_id ${this.driveId}` }
  }

  private async ensureDrive(): Promise<string> {
    if (!this.driveId) await this.connect()
    return this.driveId
  }

  private async children(parentId: string): Promise<Map<string, { id: string; type: string; size: number; mtime: number }>> {
    const cached = this.childCache.get(parentId)
    if (cached) return cached
    const map = new Map<string, { id: string; type: string; size: number; mtime: number }>()
    let marker = ""
    for (let page = 0; page < 50; page++) {
      const data = await this.api("/adrive/v1.0/openFile/list", {
        drive_id: await this.ensureDrive(),
        parent_file_id: parentId,
        limit: 200,
        marker,
        order_by: "name",
        order_direction: "ASC",
      })
      for (const it of data.items || []) {
        map.set(String(it.name), {
          id: String(it.file_id),
          type: String(it.type),
          size: Number(it.size) || 0,
          mtime: Date.parse(String(it.updated_at || "")) || 0,
        })
      }
      marker = String(data.next_marker || "")
      if (!marker) break
    }
    this.childCache.set(parentId, map)
    return map
  }

  private async ensurePath(relDir: string): Promise<string> {
    const driveId = await this.ensureDrive()
    let acc = ""
    let parentId = this.rootId
    const full = joinRel(this.remoteDir, relDir)
    for (const seg of full.split("/").filter(Boolean)) {
      acc = acc ? `${acc}/${seg}` : seg
      const known = this.dirIds.get(acc)
      if (known) {
        parentId = known
        continue
      }
      const kids = await this.children(parentId)
      const found = kids.get(seg)
      if (found && found.type === "folder") {
        parentId = found.id
      } else {
        const created = await this.api("/adrive/v1.0/openFile/create", {
          drive_id: driveId,
          parent_file_id: parentId,
          name: seg,
          type: "folder",
          check_name_mode: "refuse",
        })
        parentId = String(created.file_id)
        this.childCache.delete(parentId)
      }
      this.dirIds.set(acc, parentId)
    }
    return parentId
  }

  async ensureDir(relPath: string): Promise<void> {
    await this.ensurePath(relPath)
  }

  async list(relDir: string): Promise<RemoteEntry[]> {
    const parentId = await this.ensurePath(relDir)
    const baseRel = joinRel(relDir)
    const out: RemoteEntry[] = []
    const walk = async (pid: string, prefix: string) => {
      const map = await this.children(pid)
      for (const [name, item] of map) {
        const rel = prefix ? `${prefix}/${name}` : name
        if (item.type === "folder") {
          // 目录名 → id 顺便缓存，后面上传找父目录不再请求
          this.dirIds.set(joinRel(this.remoteDir, rel), item.id)
          await walk(item.id, rel)
        } else {
          out.push({ path: rel, dir: false, size: item.size, mtime: item.mtime, id: item.id })
        }
      }
    }
    await walk(parentId, baseRel)
    return out
  }

  async upload(localPath: string, relPath: string, mtimeMs: number): Promise<RemoteEntry> {
    const driveId = await this.ensureDrive()
    const rel = joinRel(relPath)
    const parentId = await this.ensurePath(dirName(rel))
    const name = baseName(rel)
    const buf = fs.readFileSync(localPath)
    const kids = await this.children(parentId)
    const existing = kids.get(name)
    if (existing && existing.type !== "folder") {
      await this.api("/adrive/v1.0/openFile/delete", { drive_id: driveId, file_id: existing.id })
      this.childCache.delete(parentId)
    }
    const created = await this.api("/adrive/v1.0/openFile/create", {
      drive_id: driveId,
      parent_file_id: parentId,
      name,
      type: "file",
      size: buf.length,
      check_name_mode: "refuse",
    })
    const uploadUrl = String(created?.part_info_list?.[0]?.upload_url || created?.upload_url || "")
    if (!uploadUrl) throw new Error("阿里云盘没有返回上传地址")
    const res = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array(buf),
    })
    if (!res.ok) throw new Error(`上传到阿里云盘失败：${res.status}`)
    if (created.file_id) {
      await this.api("/adrive/v1.0/openFile/complete", {
        drive_id: driveId,
        file_id: created.file_id,
        upload_id: created.upload_id,
      }).catch(() => {})
    }
    this.childCache.delete(parentId)
    return { path: rel, dir: false, size: buf.length, mtime: mtimeMs, id: String(created.file_id || "") }
  }

  async download(entry: RemoteEntry, localPath: string): Promise<void> {
    const driveId = await this.ensureDrive()
    const data = await this.api("/adrive/v1.0/openFile/getDownloadUrl", {
      drive_id: driveId,
      file_id: entry.id,
      expire_sec: 900,
    })
    const url = String(data.url || "")
    if (!url) throw new Error("阿里云盘没有返回下载地址")
    const res = await fetch(url)
    if (!res.ok) throw new Error(`下载失败：${res.status}`)
    fs.mkdirSync(path.dirname(localPath), { recursive: true })
    fs.writeFileSync(localPath, Buffer.from(await res.arrayBuffer()))
  }

  async remove(entry: RemoteEntry): Promise<void> {
    const driveId = await this.ensureDrive()
    await this.api("/adrive/v1.0/openFile/delete", { drive_id: driveId, file_id: entry.id })
    this.childCache.clear()
  }
}
