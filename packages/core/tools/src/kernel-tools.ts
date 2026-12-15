import { promises as fs } from "fs"
import * as path from "path"
import { PermissionManager } from "../../permission/src"
import { SnapshotStore } from "../../snapshot/src"
import { runShell, spawnBackground, type ShellResult } from "./shell"

export interface KernelToolContext {
  projectRoot: string
  sessionID?: string
  permission?: PermissionManager
  snapshots?: SnapshotStore
  askUser?: (question: string, options?: string[]) => Promise<string>
  spawnAgent?: (input: { name?: string; task: string }) => Promise<string>
  fetch?: typeof fetch
  signal?: AbortSignal
  /** 往当前这条消息的聊天流里推事件（如外部 AI 的实时进度） */
  onEvent?: (event: any) => void
}

export interface KernelTool {
  name: string
  description: string
  parameters: {
    type: "object"
    properties: Record<string, any>
    required?: string[]
  }
  permissionPattern?: (args: Record<string, any>) => string | undefined
  execute: (args: Record<string, any>, ctx: KernelToolContext) => Promise<string> | string
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", ".yuan", "coverage", ".next"])
const MAX_RESULTS = 500
// read 分页常量（仿 opencode）：一次最多 2000 行 / 50KB，超出切页并给 offset 续读。
const MAX_READ_LINES = 2000
const MAX_READ_BYTES = 50 * 1024
const MAX_LINE_LENGTH = 2000

// 单个工具结果回灌上限（字符）。默认 0 = 不截断；可用 YUAN_MAX_TOOL_OUTPUT_CHARS 设上限。
// 以前 read 固定 8000 字符（头 5000 + 尾 3000）、grep 固定 12000：
// 模型读大文件只看到头尾两段，中间被吞掉，容易照着残缺内容改错或停在半路。
const TOOL_OUTPUT_LIMIT = Math.max(0, Number(process.env.YUAN_MAX_TOOL_OUTPUT_CHARS || 0) || 0)

function cutMiddle(text: string, note: string): string {
  if (TOOL_OUTPUT_LIMIT <= 0 || text.length <= TOOL_OUTPUT_LIMIT) return text
  const head = Math.floor(TOOL_OUTPUT_LIMIT * 0.6)
  const tail = TOOL_OUTPUT_LIMIT - head
  return `${text.slice(0, head)}\n…（${note}）…\n${text.slice(-tail)}`
}

function resolveInside(root: string, file: string): string {
  const resolved = path.resolve(root, file)
  const rel = path.relative(path.resolve(root), resolved)
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`path outside project: ${file}`)
  }
  return resolved
}

function isOutside(root: string, target: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(target))
  return rel.startsWith("..") || path.isAbsolute(rel)
}

/**
 * 只读类工具访问项目外路径：不硬拒，先向用户申请一次授权。
 * 规则里明确 deny 的仍然直接拒；同一会话内同一目录授权一次即可
 * （授权过的目录下的子路径、同目录的其它文件都不再反复弹框）。
 */
const outsideReadGrants = new Map<string, Set<string>>()

function outsideGrantKey(ctx: KernelToolContext): string {
  return ctx.sessionID || "default"
}

function isWithin(dir: string, target: string): boolean {
  const rel = path.relative(path.resolve(dir), path.resolve(target))
  return !rel.startsWith("..") && !path.isAbsolute(rel)
}

/** 这组目标是否已被本会话授权过 */
function alreadyGranted(ctx: KernelToolContext, targets: string[]): boolean {
  const granted = outsideReadGrants.get(outsideGrantKey(ctx))
  if (!granted || !targets.length) return false
  const dirs = Array.from(granted)
  return targets.every((target) => dirs.some((dir) => isWithin(dir, target)))
}

async function authorizeOutsideRead(
  ctx: KernelToolContext,
  tool: string,
  targets: string[],
  scopeDir: string,
): Promise<{ allowed: boolean; reason: string }> {
  if (alreadyGranted(ctx, targets)) return { allowed: true, reason: "" }

  const manager = ctx.permission || new PermissionManager({ defaultEffect: "allow" })
  const first = targets[0] || ""
  const result = await manager.authorizeAsk({
    tool,
    pattern: targets.length > 1 ? `${first} 等 ${targets.length} 个` : first,
    input: { path: first, paths: targets, outside: true, scope: scopeDir },
    sessionID: ctx.sessionID,
  })
  if (!result.allowed) return { allowed: false, reason: result.effect === "deny" ? "denied by rule" : "not authorized" }

  let set = outsideReadGrants.get(outsideGrantKey(ctx))
  if (!set) {
    set = new Set()
    outsideReadGrants.set(outsideGrantKey(ctx), set)
  }
  set.add(path.resolve(scopeDir).toLowerCase())
  return { allowed: true, reason: "" }
}

async function walk(dir: string, visit: (file: string) => Promise<boolean>): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await walk(full, visit)
    } else if (entry.isFile()) {
      if (!(await visit(full))) return
    }
  }
}

function globToRegExp(pattern: string): RegExp {
  let out = "^"
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === "*" && pattern[i + 1] === "*") {
      out += ".*"
      i++
    } else if (ch === "*") out += "[^/]*"
    else if (ch === "?") out += "."
    else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&")
  }
  return new RegExp(`${out}$`)
}

const tools: KernelTool[] = [
  {
    name: "read",
    description:
      "读文件。文本返回带行号的内容；图片（png/jpg/jpeg/webp/gif/bmp）会直接作为图片附上，看得见。" +
      "可传 paths 一次读多个。项目内直接读；项目外会先请求授权。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Single file path" },
        paths: { type: "array", items: { type: "string" }, description: "Multiple file paths to read in one call (batch)" },
        offset: { type: "number", description: "1-based first line" },
        limit: { type: "number", description: "Max lines" },
      },
    },
    permissionPattern: (args) => String(args.path || args.paths || ""),
    async execute(args, ctx) {
      const offsets = Math.max(1, Number(args.offset) || 1)
      const limit = Math.min(Math.max(1, Number(args.limit) || 2000), 5000)
      const paths = Array.isArray(args.paths) && args.paths.length
        ? args.paths.map(String)
        : [String(args.path || "")]
      const IMG_MIME: Record<string, string> = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".bmp": "image/bmp",
      }
      const parts: string[] = []
      // 项目外只读：先申请一次授权，整次调用共用这一个结果
      const outsideTargets = paths
        .map((p) => path.resolve(ctx.projectRoot, p))
        .filter((p) => isOutside(ctx.projectRoot, p))
      let outsideAllowed = false
      let outsideReason = ""
      if (outsideTargets.length) {
        const scope = path.dirname(outsideTargets[0])
        const auth = await authorizeOutsideRead(ctx, "read", outsideTargets, scope)
        outsideAllowed = auth.allowed
        outsideReason = auth.reason
      }
      for (const rawPath of paths) {
        const target = path.resolve(ctx.projectRoot, rawPath)
        if (isOutside(ctx.projectRoot, target) && !outsideAllowed) {
          parts.push(`## ${rawPath}\nread failed: path outside project (${outsideReason}): ${rawPath}`)
          continue
        }
        // 图片直接作为附件回传：模型能看见，不需要打开看图程序再截图
        const ext = path.extname(target).toLowerCase()
        const mime = IMG_MIME[ext]
        if (mime) {
          try {
            const st = await fs.stat(target)
            if (st.size > 24 * 1024 * 1024) {
              parts.push(`## ${rawPath}\nread failed: image too large (${Math.round(st.size / 1024 / 1024)}MB > 24MB)`)
              continue
            }
            parts.push(`## ${rawPath}\n@@IMG@@${JSON.stringify({ images: [{ mime, path: target, title: path.basename(target) }] })}`)
          } catch (error) {
            parts.push(`## ${rawPath}\nread failed: ${error}`)
          }
          continue
        }
        let content: string
        try {
          content = await fs.readFile(target, "utf8")
        } catch (error) {
          parts.push(`## ${rawPath}\nread failed: ${error}`)
          continue
        }
        if (content.includes("\u0000")) {
          parts.push(`## ${rawPath}\nread failed: binary file`)
          continue
        }
        const lines = content.split(/\r?\n/)
        // 分页：仿 opencode——一次最多 2000 行 / 50KB；超出时保留下一行行号，末尾加明确续读提示。
        // 绝不拦腰砍成半截：超长就切页，给 offset 让模型继续读，而不是静默丢掉中间。
        const startLine = offsets
        const limitLines = Math.min(limit, MAX_READ_LINES)
        const bodyLines: string[] = []
        let bytes = 0
        let next: number | undefined
        for (let i = startLine - 1; i < lines.length; i++) {
          let line = lines[i] ?? ""
          if (line.length > MAX_LINE_LENGTH) line = line.slice(0, MAX_LINE_LENGTH) + `… (line truncated to ${MAX_LINE_LENGTH} chars)`
          const cost = Buffer.byteLength(line) + 1
          if (bodyLines.length >= limitLines || bytes + cost > MAX_READ_BYTES) { next = i + 1; break }
          bodyLines.push(`${i + 1}: ${line}`)
          bytes += cost
        }
        let body = bodyLines.join("\n")
        if (next !== undefined) body += `\n[Output truncated. Continue reading with offset: ${next}]`
        parts.push(paths.length > 1 ? `## ${rawPath}\n${body}` : body)
      }
      return parts.join("\n\n")
    },
  },
  {
    name: "write",
    description: "写文件（覆盖），自动建目录。仅限项目目录内。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" },
      },
      required: ["path", "content"],
    },
    permissionPattern: (args) => String(args.path || ""),
    async execute(args, ctx) {
      const file = String(args.path || "").trim()
      if (!file) return "write failed: path is required"
      let target: string
      try {
        target = resolveInside(ctx.projectRoot, file)
      } catch (error: any) {
        return `write failed: ${String(error?.message || error)}`
      }
      const existing = await fs.stat(target).catch(() => null)
      if (existing?.isDirectory()) return `write failed: ${file} is a directory`
      if (ctx.snapshots) {
        await ctx.snapshots.create([file], "write").catch(() => undefined)
      }
      await fs.mkdir(path.dirname(target), { recursive: true })
      const content = String(args.content ?? "")
      await fs.writeFile(target, content, "utf8")
      // 落盘后回读验证：只信返回的字节数可能踩坑（Windows 下 writeFile 偶发报告成功却未真正持久化）。
      // 重要写入要确认内容真的写进去了，并把真实落盘位置回报给模型。
      const verify = await fs.readFile(target, "utf8").catch(() => null)
      if (verify !== content) {
        return `write error: reported success but readback mismatch (wrote ${Buffer.byteLength(content)} bytes to ${file}; target=${target}; readback ${verify === null ? "failed" : Buffer.byteLength(verify) + " bytes"})`
      }
      return `wrote ${Buffer.byteLength(content)} bytes to ${file} (verified: ${target})`
    },
  },
  {
    name: "list",
    description: "列出目录内容。项目外目录需授权。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
      },
    },
    permissionPattern: (args) => String(args.path || "."),
    async execute(args, ctx) {
      const raw = String(args.path || ".")
      const target = path.resolve(ctx.projectRoot, raw)
      if (isOutside(ctx.projectRoot, target)) {
        const auth = await authorizeOutsideRead(ctx, "list", [target], target)
        if (!auth.allowed) return `list failed: path outside project (${auth.reason}): ${raw}`
      }
      const entries = await fs.readdir(target, { withFileTypes: true })
      const lines: string[] = []
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.isDirectory()) {
          lines.push(`${entry.name}/`)
        } else {
          let size = 0
          try {
            size = (await fs.stat(path.join(target, entry.name))).size
          } catch {}
          lines.push(`${entry.name} (${size} bytes)`)
        }
      }
      return lines.length ? lines.join("\n") : "(empty)"
    },
  },
  {
    name: "bash",
    description: "在项目目录执行 shell 命令。长驻命令（dev server / watch）自动转后台并立即返回；timeout 小于 1000 按秒算。",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
        cwd: { type: "string" },
        timeout: { type: "number", description: "Timeout in milliseconds (e.g. 600000 = 10 minutes). Values below 1000 are read as seconds. Default 120000." },
        background: { type: "boolean", description: "Force starting in background (dev servers, watchers)" },
      },
      required: ["command"],
    },
    permissionPattern: (args) => String(args.command || ""),
    async execute(args, ctx) {
      const command = String(args.command || "")
      if (!command.trim()) return "bash failed: command is required"
      let cwd: string
      try {
        cwd = resolveInside(ctx.projectRoot, String(args.cwd || "."))
      } catch (error: any) {
        return `bash failed: ${String(error?.message || error)}`
      }
      if (!(await fs.stat(cwd).catch(() => null))) return `bash failed: 工作目录不存在（项目可能已被删除或移动）: ${cwd}`
      // 模型常把「秒」当毫秒填（600 本意是 600 秒），小于 1000 的值按秒解释，
      // 否则长下载/长构建会被 1 秒掐死（实测过一次 95MB 下载被 600ms 掐断）。
      const asked = Number(args.timeout)
      const askedMs = Number.isFinite(asked) && asked > 0 ? (asked < 1000 ? asked * 1000 : asked) : 120000
      const timeout = Math.min(Math.max(5000, askedMs), 600000)

      // 长驻命令（dev/studio/watch）不能阻塞本轮：后台启动后立即返回
      const LONG_RUNNING = /(remotion\s+studio|npm\s+run\s+(dev|start|serve)|pnpm\s+(dev|start)|yarn\s+(dev|start)|vite(\s|$)|next\s+dev|nuxt\s+dev|webpack.*--watch|nodemon|--watch\b)/i
      if (args.background === true || LONG_RUNNING.test(command)) {
        await spawnBackground(command, cwd)
        return `已在后台启动（不等待输出，本轮不阻塞）：${command}\n如需查看效果，打开对应端口；如需停止，结束该端口的进程即可。`
      }

      // 真实工作量：复制/归档类命令尝试从参数里取源文件大小当总量（有总量就能算百分比+剩余）；
      // 其余命令（tsc/npm build/git…）总量未知，只上报真实输出字节与速率，前端按活动状态显示。
      let workTotal = 0
      try {
        const dm = command.match(/\b(?:cp|copy|robocopy|mv|move|tar|unzip|7z|xz)\s+(?:-[^\s]+\s+)*["']?([^\s"']+)/i)
        if (dm) {
          const st = await fs.stat(path.resolve(cwd, dm[1]))
          if (st.isFile() && st.size > 1024 * 1024) workTotal = st.size
        }
      } catch {}
      let result: ShellResult
      try {
        result = await runShell(command, {
          cwd,
          timeoutMs: timeout,
          signal: ctx.signal,
          onProgress: (info) => {
            if (!ctx.onEvent) return
            const rate = info.elapsedMs > 0 ? info.bytes / (info.elapsedMs / 1000) : 0
            ctx.onEvent({
              type: "tool_work",
              name: "bash",
              done: info.bytes,
              total: workTotal,
              rate,
              unit: "B",
            })
          },
        })
      } catch (error) {
        return `bash failed: ${String((error as any)?.message || error)}`
      }

      let out = [
        `exit: ${result.code}${result.timedOut ? " (timeout)" : ""}`,
        result.stdout.trim() ? `stdout:\n${result.stdout}` : "",
        result.stderr.trim() ? `stderr:\n${result.stderr}` : "",
      ].filter(Boolean).join("\n")
      // 长输出：默认完整回灌；设了 YUAN_MAX_TOOL_OUTPUT_CHARS 时保留头尾。
      out = cutMiddle(out, "输出过长已截断")
      return out
    },
  },
  {
    name: "grep",
    description: "按正则搜索文件内容。项目外目录需授权。",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Regular expression" },
        path: { type: "string", description: "Directory to search" },
        include: { type: "string", description: "File glob, e.g. *.ts" },
        ignoreCase: { type: "boolean" },
        maxResults: { type: "number" },
      },
      required: ["pattern"],
    },
    permissionPattern: (args) => String(args.path || "."),
    async execute(args, ctx) {
      const limit = Math.min(Number(args.maxResults) || 200, MAX_RESULTS)
      const include = typeof args.include === "string" ? globToRegExp(args.include) : undefined
      const rawPath = String(args.path || ".")
      const base = path.resolve(ctx.projectRoot, rawPath)
      if (isOutside(ctx.projectRoot, base)) {
        const auth = await authorizeOutsideRead(ctx, "grep", [base], base)
        if (!auth.allowed) return `grep failed: path outside project (${auth.reason}): ${rawPath}`
      }
      let regex: RegExp
      try {
        regex = new RegExp(String(args.pattern), args.ignoreCase ? "i" : "")
      } catch (error) {
        return `invalid regex: ${error}`
      }

      const hits: string[] = []
      await walk(base, async (file) => {
        if (include && !include.test(path.basename(file))) return true
        let content: string
        try {
          content = await fs.readFile(file, "utf8")
        } catch {
          return true
        }
        if (content.includes("\u0000")) return true
        const lines = content.split(/\r?\n/)
        for (let i = 0; i < lines.length; i++) {
          if (!regex.test(lines[i])) continue
          hits.push(`${path.relative(ctx.projectRoot, file).replace(/\\/g, "/")}:${i + 1}: ${lines[i].trim()}`)
          if (hits.length >= limit) return false
        }
        return true
      })

      return hits.length ? hits.join("\n") : "no matches"
    },
  },
  {
    name: "glob",
    description: "按 glob 找文件。项目外目录需授权。",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob, e.g. **/*.ts" },
        path: { type: "string", description: "Directory to search" },
      },
      required: ["pattern"],
    },
    permissionPattern: (args) => String(args.path || "."),
    async execute(args, ctx) {
      const rawPath = String(args.path || ".")
      const base = path.resolve(ctx.projectRoot, rawPath)
      if (isOutside(ctx.projectRoot, base)) {
        const auth = await authorizeOutsideRead(ctx, "glob", [base], base)
        if (!auth.allowed) return `glob failed: path outside project (${auth.reason}): ${rawPath}`
      }
      const glob = new Bun.Glob(String(args.pattern))
      const files: string[] = []
      for await (const file of glob.scan({ cwd: base, onlyFiles: true, dot: false })) {
        // 项目内用相对路径，项目外保留绝对路径（相对路径会变成一串 ../）
        const abs = path.join(base, file)
        files.push((isOutside(ctx.projectRoot, abs) ? abs : path.relative(ctx.projectRoot, abs)).replace(/\\/g, "/"))
        if (files.length >= MAX_RESULTS) break
      }
      files.sort()
      return files.length ? files.join("\n") : "no files"
    },
  },
  {
    name: "patch",
    description: "按精确字符串替换来改文件（会先存快照）。比整文件重写省 token。",
    parameters: {
      type: "object",
      properties: {
        file: { type: "string" },
        oldString: { type: "string" },
        newString: { type: "string" },
        edits: {
          type: "array",
          description: "Multiple { file, oldString, newString } edits",
          items: { type: "object" },
        },
      },
    },
    permissionPattern: (args) => {
      if (Array.isArray(args.edits) && args.edits.length) return String(args.edits[0].file || "")
      return String(args.file || "")
    },
    async execute(args, ctx) {
      const edits = Array.isArray(args.edits) && args.edits.length
        ? args.edits
        : [{ file: args.file, oldString: args.oldString, newString: args.newString }]

      const files = edits.map((e: any) => String(e.file || "")).filter(Boolean)
      if (!files.length) return "patch failed: file is required"

      const snapshot = ctx.snapshots
        ? await ctx.snapshots.create(files, "patch").catch(() => undefined)
        : undefined

      const results: string[] = []
      for (const edit of edits) {
        const file = String(edit.file || "")
        let target: string
        try {
          target = resolveInside(ctx.projectRoot, file)
        } catch {
          results.push(`${file}: path outside project`)
          continue
        }
        const oldString = String(edit.oldString ?? "")
        const newString = String(edit.newString ?? "")

        let content: string
        try {
          content = await fs.readFile(target, "utf8")
        } catch {
          if (oldString !== "") {
            results.push(`${file}: not found`)
            continue
          }
          await fs.mkdir(path.dirname(target), { recursive: true })
          await fs.writeFile(target, newString, "utf8")
          results.push(`${file}: created`)
          continue
        }

        if (oldString === content && newString === "") {
          await fs.rm(target, { force: true })
          results.push(`${file}: deleted`)
          continue
        }

        const index = content.indexOf(oldString)
        if (oldString === "" || index === -1) {
          results.push(`${file}: oldString not found`)
          continue
        }
        const updated = content.slice(0, index) + newString + content.slice(index + oldString.length)
        await fs.writeFile(target, updated, "utf8")
        const count = content.split(oldString).length - 1
        results.push(`${file}: patched${count > 1 ? ` (first of ${count} matches)` : ""}`)
      }

      if (snapshot) results.push(`snapshot: ${snapshot.id}`)
      return results.join("\n")
    },
  },
  {
    name: "delete",
    description: "删除文件或目录，仅限项目目录内。删前必须先向用户确认。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File or directory path, relative to project root" },
      },
      required: ["path"],
    },
    permissionPattern: (args) => String(args.path || ""),
    async execute(args, ctx) {
      const raw = String(args.path || "").trim()
      if (!raw) return "delete failed: path is required"
      let target: string
      try {
        target = resolveInside(ctx.projectRoot, raw)
      } catch (error: any) {
        return `delete failed: ${String(error?.message || error)}`
      }
      const stat = await fs.stat(target).catch(() => null)
      if (!stat) return `delete failed: not found: ${raw}`
      if (ctx.snapshots) await ctx.snapshots.create([raw], "delete").catch(() => undefined)
      await fs.rm(target, { recursive: true, force: true })
      return `deleted: ${raw}`
    },
  },
  {
    name: "todo",
    description: "读取或替换本轮待办清单。",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "write", "clear"] },
        todos: { type: "array", items: { type: "object" } },
      },
    },
    async execute(args, ctx) {
      const dir = path.join(ctx.projectRoot, ".yuan", "todos")
      const file = path.join(dir, `${ctx.sessionID || "default"}.json`)
      if (args.action === "clear") {
        await fs.rm(file, { force: true })
        return "todo list cleared"
      }
      if (args.action === "write") {
        if (!Array.isArray(args.todos)) return "todos must be an array"
        const todos = args.todos.map((t: any, i: number) => ({
          content: String(t.content || ""),
          status: ["pending", "in_progress", "completed", "cancelled"].includes(t.status)
            ? t.status
            : "pending",
          priority: ["high", "medium", "low"].includes(t.priority) ? t.priority : "medium",
          index: i,
        }))
        await fs.mkdir(dir, { recursive: true })
        await fs.writeFile(file, JSON.stringify(todos, null, 2), "utf8")
        return JSON.stringify(todos)
      }
      try {
        return await fs.readFile(file, "utf8")
      } catch {
        return "[]"
      }
    },
  },
  {
    name: "task",
    description: "派子代理独立完成任务。",
    parameters: {
      type: "object",
      properties: {
        description: { type: "string" },
        prompt: { type: "string" },
        agent: { type: "string" },
      },
      required: ["prompt"],
    },
    permissionPattern: (args) => String(args.description || args.agent || ""),
    async execute(args, ctx) {
      if (!ctx.spawnAgent) return "subagents are not configured"
      return ctx.spawnAgent({
        name: args.agent ? String(args.agent) : undefined,
        task: String(args.prompt),
      })
    },
  },
  {
    name: "webfetch",
    description: "抓取网页并返回可读文本。",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string" },
        format: { type: "string", enum: ["text", "markdown"] },
      },
      required: ["url"],
    },
    permissionPattern: (args) => String(args.url || ""),
    async execute(args, ctx) {
      const url = String(args.url || "")
      if (!/^https?:\/\//i.test(url)) return "url must start with http:// or https://"
      const doFetch = ctx.fetch || fetch
      try {
        const response = await doFetch(url, { signal: AbortSignal.timeout(30000) })
        if (!response.ok) return `HTTP ${response.status}`
        const type = response.headers.get("content-type") || ""
        const raw = await response.text()
        const text = type.includes("html")
          ? raw
              .replace(/<script[\s\S]*?<\/script>/gi, "")
              .replace(/<style[\s\S]*?<\/style>/gi, "")
              .replace(/<[^>]+>/g, " ")
              .replace(/&nbsp;/g, " ")
              .replace(/&amp;/g, "&")
              .replace(/&lt;/g, "<")
              .replace(/&gt;/g, ">")
              .replace(/[ \t]+/g, " ")
              .replace(/\n{3,}/g, "\n\n")
          : raw
        // 默认完整回灌；设了 YUAN_MAX_TOOL_OUTPUT_CHARS 时保留头尾。
        return cutMiddle(text, "网页过长已截断，可换更具体的页面")
      } catch (error) {
        return `fetch failed: ${error}`
      }
    },
  },
  {
    name: "question",
    description: "向用户提问并等回答。仅在缺关键信息、有多个合理选项或操作不可逆时用；一次只问一个，别同时动手。",
    parameters: {
      type: "object",
      properties: {
        question: { type: "string" },
        options: { type: "array", items: { type: "string" } },
      },
      required: ["question"],
    },
    async execute(args, ctx) {
      const question = String(args.question || "")
      if (!question) return "question is required"
      if (!ctx.askUser) return `question for user: ${question}`
      const options = Array.isArray(args.options) ? args.options.map(String) : undefined
      return ctx.askUser(question, options)
    },
  },
]

const registry = new Map(tools.map((tool) => [tool.name, tool]))

export function listKernelTools(): KernelTool[] {
  return [...tools]
}

export function getKernelTool(name: string): KernelTool | undefined {
  return registry.get(name)
}

export async function executeKernelTool(
  name: string,
  args: Record<string, any>,
  ctx: KernelToolContext,
  extraTools?: KernelTool[],
): Promise<string> {
  const tool = extraTools?.find((item) => item.name === name) || registry.get(name)
  if (!tool) return `unknown tool: ${name}`
  if (ctx.signal?.aborted) return "aborted"

  const pattern = tool.permissionPattern?.(args)
  const manager = ctx.permission || new PermissionManager({ defaultEffect: "allow" })
  const result = await manager.authorize({ tool: name, pattern, input: args, sessionID: ctx.sessionID })
  if (!result.allowed) {
    return `permission denied (${result.effect}): ${name}${pattern ? ` ${pattern}` : ""}`
  }

  // 瞬时失败重试：只对 bash/webfetch 这类可能因进程竞争或网络抖动的工具，
  // 且失败原因属于瞬时类（超时/断连/进程未就绪）时才带短退避重试一次。写类不重试，避免半写。
  const RETRYABLE = new Set(["bash", "webfetch"])
  const RETRY_RE = /tool failed:|fetch failed:|ENOENT|ECONNRESET|ETIMEDOUT|timeout|timed out|spawn|not ready|temporarily/i
  const executeOnce = async (): Promise<string> => {
    try {
      return await tool.execute(args, ctx)
    } catch (error) {
      return `tool failed: ${error}`
    }
  }
  let output = await executeOnce()
  if (RETRYABLE.has(name) && RETRY_RE.test(output)) {
    await new Promise((resolve) => setTimeout(resolve, 800))
    output = await executeOnce()
  }
  return output
}
