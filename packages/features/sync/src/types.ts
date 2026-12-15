// 元的网盘同步 —— 公共类型

export type SyncProviderId = "aliyun" | "quark" | "baidu"

/** 云端一个文件/目录（路径相对同步根，统一用 / 分隔，不带首尾斜杠） */
export interface RemoteEntry {
  path: string
  dir: boolean
  size: number
  /** 毫秒时间戳；网盘没给就填 0 */
  mtime: number
  /** 网盘内部 id（file_id / fid / fs_id） */
  id: string
}

export interface ConnectResult {
  account?: string
  detail?: string
}

/**
 * 网盘驱动：只做「按相对路径」的原子操作，
 * 同步算法（谁新谁旧、冲突、删除传播）由 engine 统一处理，三家网盘行为一致。
 */
export interface CloudDriver {
  readonly id: SyncProviderId
  readonly label: string
  /** 校验凭据；失败直接 throw，message 给用户看 */
  connect(): Promise<ConnectResult>
  /** 保证目录存在（相对同步根） */
  ensureDir(relPath: string): Promise<void>
  /** 列出目录下的直接子项；path 相对同步根 */
  list(relDir: string): Promise<RemoteEntry[]>
  /** 上传（覆盖同名文件） */
  upload(localPath: string, relPath: string, mtimeMs: number): Promise<RemoteEntry>
  download(entry: RemoteEntry, localPath: string): Promise<void>
  remove(entry: RemoteEntry): Promise<void>
}

export interface SyncConfig {
  enabled: boolean
  provider: SyncProviderId
  /** 云端同步目录，默认 /元同步 */
  remoteDir: string
  /** 同步哪些本地目录（相对数据根），默认 ["knowledge"] */
  scopes: string[]
  /** 云端轮询间隔（秒） */
  intervalSec: number
  /** 监听本地文件变化，改了笔记几秒内就推上去 */
  watch: boolean
  /** 删除是否双向传播（true 时手机删了，电脑也没） */
  propagateDeletes: boolean
  /** 每个网盘一份凭据，key 是 provider */
  credentials: Partial<Record<SyncProviderId, Record<string, string>>>
  /** 本机备份目录；空 = <数据目录>/backups */
  backupDir?: string
}

export interface StoredFile {
  size: number
  hash: string
  mtime: number
  remoteId?: string
  remoteSize?: number
  remoteMtime?: number
}

export interface SyncState {
  version: 1
  files: Record<string, StoredFile>
  /** 已删文件墓碑（路径 → 删除时间），防止刚删就被云端旧文件拉回来 */
  tombstones: Record<string, number>
  lastSyncAt?: number
}

export interface SyncRunRecord {
  at: number
  reason: string
  ok: boolean
  uploaded: number
  downloaded: number
  removed: number
  conflicts: number
  skipped: number
  ms: number
  error?: string
}

export interface SyncProgress {
  phase: "idle" | "scanning" | "comparing" | "uploading" | "downloading" | "removing" | "done" | "error"
  current?: string
  done: number
  total: number
  startedAt: number
}

export interface SyncStatus {
  config: SyncConfig
  running: boolean
  progress: SyncProgress
  lastRun?: SyncRunRecord
  lastSyncAt?: number
  files: number
  tombstones: number
  /** 手机访问地址（服务端填） */
  lan?: string[]
  /** 各网盘驱动可读性 */
  providerLabel: string
}
