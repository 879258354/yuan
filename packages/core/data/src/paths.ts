// 元 · 统一数据路径
// 所有用户数据（知识库 / 书架 / 记忆 / 会话 / 图谱 / 任务 / 子代理）都放在同一个本地数据目录。
//
// 目录优先级：
//   1. 环境变量 YUAN_DATA_DIR
//   2. .yuan-config.json 的 dataDir 字段
//   3. <项目根>/data
//
// 任何模块都不要自己拼路径，统一从 getDataPaths() 取，避免数据散落各处。
import * as fs from "fs"
import * as path from "path"

const PROJECT_ROOT = path.resolve(import.meta.dir, "../../../..")
const CONFIG_FILE = path.join(PROJECT_ROOT, ".yuan-config.json")

export interface KnowledgePaths {
  root: string
  pages: string
  books: string
  memory: string
  learningLog: string
  assets: string
  audit: string
}

export interface SessionPaths {
  root: string
  kernel: string
  snapshots: string
  legacyChats: string
  legacySessions: string
  memoryCursors: string
}

export interface YuanPaths {
  root: string
  state: string
  graph: string
  thinkingLog: string
  rules: string
  days: string
  daysDir: string
}

export interface DataPaths {
  root: string
  knowledge: KnowledgePaths
  sessions: SessionPaths
  yuan: YuanPaths
  projects: string
  issues: { root: string; file: string }
  subagents: { root: string; records: string; results: string }
  tasks: string
  schedules: {
    root: string
    jobs: string
    ssh: string
    runs: string
    scripts: string
  }
  acp: { root: string; sessions: string; configs: string; secrets: string }
  sync: { root: string; config: string; state: string; runs: string; conflicts: string }
}

export function projectRoot(): string {
  return PROJECT_ROOT
}

/** 解析数据目录：环境变量 > 配置文件 > 默认 <项目根>/data */
export function resolveDataDir(): string {
  const env = String(process.env.YUAN_DATA_DIR || "").trim()
  if (env) return path.resolve(env)
  try {
    const raw = fs.readFileSync(CONFIG_FILE, "utf-8").replace(/^\uFEFF/, "")
    const cfg = JSON.parse(raw)
    const dir = String(cfg?.dataDir || "").trim()
    if (dir) return path.resolve(dir)
  } catch {}
  return path.join(PROJECT_ROOT, "data")
}

export function buildDataPaths(root: string): DataPaths {
  const knowledgeRoot = path.join(root, "knowledge")
  const sessionsRoot = path.join(root, "sessions")
  const yuanRoot = path.join(root, "yuan")
  const subagentsRoot = path.join(root, "subagents")
  const issuesRoot = path.join(root, "issues")
  return {
    root,
    knowledge: {
      root: knowledgeRoot,
      pages: path.join(knowledgeRoot, "pages"),
      books: path.join(knowledgeRoot, "books"),
      memory: path.join(knowledgeRoot, "memory"),
      learningLog: path.join(knowledgeRoot, "learning-log.jsonl"),
      assets: path.join(knowledgeRoot, "assets"),
      audit: path.join(knowledgeRoot, "audit"),
    },
    sessions: {
      root: sessionsRoot,
      kernel: path.join(sessionsRoot, "kernel"),
      snapshots: path.join(sessionsRoot, "snapshots"),
      legacyChats: path.join(sessionsRoot, "legacy", "chats"),
      legacySessions: path.join(sessionsRoot, "legacy", "sessions"),
      memoryCursors: path.join(sessionsRoot, "memory-cursors.json"),
    },
    yuan: {
      root: yuanRoot,
      state: path.join(yuanRoot, "state.json"),
      graph: path.join(yuanRoot, "graph.json"),
      thinkingLog: path.join(yuanRoot, "thinking.log"),
      rules: path.join(yuanRoot, "rules"),
      days: path.join(yuanRoot, "days.jsonl"),
      daysDir: path.join(yuanRoot, "days"),
    },
    projects: path.join(root, "projects"),
    issues: { root: issuesRoot, file: path.join(issuesRoot, "issues.json") },
    subagents: {
      root: subagentsRoot,
      records: path.join(subagentsRoot, "records.json"),
      results: path.join(subagentsRoot, "results"),
    },
    tasks: path.join(root, "tasks"),
    schedules: {
      root: path.join(root, "schedules"),
      jobs: path.join(root, "schedules", "jobs.json"),
      ssh: path.join(root, "schedules", "ssh.json"),
      runs: path.join(root, "schedules", "runs.jsonl"),
      scripts: path.join(root, "schedules", "scripts"),
    },
    acp: {
      root: path.join(root, "acp"),
      sessions: path.join(root, "acp", "sessions"),
      // 每个外部 AI 一份独立配置（元生成，用 XDG_CONFIG_HOME 指过去，不碰主人自己的配置）
      configs: path.join(root, "acp", "configs"),
      secrets: path.join(root, "acp", "secrets.json"),
    },
    sync: {
      root: path.join(root, "sync"),
      config: path.join(root, "sync", "config.json"),
      state: path.join(root, "sync", "state.json"),
      runs: path.join(root, "sync", "runs.jsonl"),
      conflicts: path.join(root, "sync", "conflicts"),
    },
  }
}

let cached: DataPaths | null = null

/** 获取统一数据路径（首次调用时按配置解析并缓存） */
export function getDataPaths(): DataPaths {
  if (!cached) cached = buildDataPaths(resolveDataDir())
  return cached
}

/** 显式设置数据根目录（配置变更后调用；否则重启后生效） */
export function setDataRoot(root: string): DataPaths {
  cached = buildDataPaths(root)
  return cached
}

/** 确保所有数据子目录存在 */
export function ensureDataDirs(d: DataPaths): void {
  const dirs = [
    d.knowledge.pages,
    d.knowledge.books,
    d.knowledge.memory,
    d.knowledge.assets,
    d.knowledge.audit,
    d.sessions.kernel,
    d.sessions.snapshots,
    d.sessions.legacyChats,
    d.sessions.legacySessions,
    d.yuan.root,
    d.yuan.rules,
    d.yuan.daysDir,
    d.projects,
    d.issues.root,
    d.subagents.root,
    d.subagents.results,
    d.tasks,
    d.acp.root,
    d.acp.sessions,
    d.acp.configs,
    d.sync.root,
    d.sync.conflicts,
  ]
  for (const dir of dirs) {
    try { fs.mkdirSync(dir, { recursive: true }) } catch {}
  }
}

/**
 * 递归合并目录：只复制目标缺失的文件，已存在的一律不覆盖。
 * 这样既能补全「复制到一半」的目录，又不会用旧数据盖掉新数据。
 * 返回新复制的文件数。
 */
function copyDir(src: string, dest: string): number {
  if (!fs.existsSync(src)) return 0
  try {
    if (!fs.statSync(src).isDirectory()) return 0
  } catch { return 0 }
  let copied = 0
  const walk = (s: string, t: string) => {
    try { fs.mkdirSync(t, { recursive: true }) } catch {}
    let entries: fs.Dirent[] = []
    try { entries = fs.readdirSync(s, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const sp = path.join(s, entry.name)
      const tp = path.join(t, entry.name)
      if (entry.isDirectory()) walk(sp, tp)
      else if (entry.isFile() && !fs.existsSync(tp)) {
        try { fs.copyFileSync(sp, tp); copied++ } catch {}
      }
    }
  }
  walk(src, dest)
  return copied
}

/** 复制单个文件（目标已存在则跳过） */
function copyFile(src: string, dest: string): number {
  if (!fs.existsSync(src)) return 0
  if (fs.existsSync(dest)) return 0
  try {
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(src, dest)
    return 1
  } catch {
    return 0
  }
}

/**
 * 把散落在项目根的旧数据迁移到统一目录。
 * 幂等：只补缺失文件，绝不覆盖已有文件；可重复启动。
 * 返回迁移记录，供启动日志展示。
 */
export function migrateLegacyData(d: DataPaths): string[] {
  const migrated: string[] = []
  const dir = (src: string, dest: string, label: string) => {
    const n = copyDir(src, dest)
    if (n > 0) migrated.push(`${label} → ${dest}（补 ${n} 个文件）`)
  }
  const file = (src: string, dest: string, label: string) => {
    if (copyFile(src, dest) > 0) migrated.push(`${label} → ${dest}`)
  }

  // knowledge/ 整目录通用迁移：pages/books/memory/assets/audit 以及任何空间目录
  // （如 yuan-memory）都会跟着走，避免漏掉新增空间。
  const legacyKnowledge = path.join(PROJECT_ROOT, "knowledge")
  try {
    for (const entry of fs.readdirSync(legacyKnowledge, { withFileTypes: true })) {
      const s = path.join(legacyKnowledge, entry.name)
      const dest = path.join(d.knowledge.root, entry.name)
      if (entry.isDirectory()) dir(s, dest, `knowledge/${entry.name}`)
      else if (entry.isFile()) file(s, dest, `knowledge/${entry.name}`)
    }
  } catch {}

  dir(path.join(PROJECT_ROOT, ".yuan", "kernel", "sessions"), d.sessions.kernel, ".yuan/kernel/sessions")
  dir(path.join(PROJECT_ROOT, ".yuan", "kernel", "snapshots"), d.sessions.snapshots, ".yuan/kernel/snapshots")
  file(path.join(PROJECT_ROOT, ".yuan", "kernel", "memory-cursors.json"), d.sessions.memoryCursors, ".yuan/kernel/memory-cursors.json")
  dir(path.join(PROJECT_ROOT, ".yuan", "yuan"), d.yuan.root, ".yuan/yuan")

  dir(path.join(PROJECT_ROOT, "chats"), d.sessions.legacyChats, "chats")
  dir(path.join(PROJECT_ROOT, "sessions"), d.sessions.legacySessions, "sessions")
  dir(path.join(PROJECT_ROOT, "projects"), d.projects, "projects")
  dir(path.join(PROJECT_ROOT, "subagent-results"), d.subagents.results, "subagent-results")
  dir(path.join(PROJECT_ROOT, "tasks"), d.tasks, "tasks")

  return migrated
}
