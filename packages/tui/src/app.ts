// 元 TUI - with LLM API + SubAgent + Wiki + Issues
import * as readline from "readline"
import dotenv from "dotenv"
import { fileURLToPath } from "url"
import { dirname, join } from "path"
import OpenAI from "openai"

// Import features
import { subAgentManager } from "../../../packages/features/subagent/src"
import { KnowledgeManager } from "../../../packages/features/wiki/src"
import { issueManager } from "../../../packages/features/issues/src"
import { reviewManager } from "../../../packages/features/review/src/review"
import { inboxManager } from "../../../packages/features/inbox/src/inbox"
import { skillManager } from "../../../packages/features/skills/src/skill"
import { sessionManager } from "./session"
import { subagentResultsStore } from "./subagent-results"
import { getTheme, getColors, setTheme, getThemeNames } from "./theme"
import { pluginManager } from "./plugin"
import { mcpClient } from "./mcp"
import { toolManager } from "./tools"

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

dotenv.config({ path: join(__dirname, "..", "..", "..", ".env") })

const FONT = {
  W: ["██    ██", "██    ██", "██    ██", "██ ██ ██", "██ ██ ██", "██ ██ ██", " ██████ "],
  K: ["██   ██", "██  ██ ", "██ ██  ", "████   ", "██ ██  ", "██  ██ ", "██   ██"],
  Y: ["██   ██", "██   ██", " ██ ██ ", "  ███  ", "   █   ", "   █   ", "   █   "],
  E: ["███████", "██     ", "██     ", "█████  ", "██     ", "██     ", "███████"],
}

function renderLogo(text: string): string {
  const lines: string[] = Array(7).fill("")
  for (const ch of text.toUpperCase()) {
    const glyph = FONT[ch as keyof typeof FONT]
    if (!glyph) continue
    for (let i = 0; i < 7; i++) {
      lines[i] += glyph[i] + "  "
    }
  }
  return lines.join("\n")
}

const LOGO = renderLogo("YUAN")

// Theme-aware color shortcuts
const c = {
  r: "\x1b[0m",
  b: "\x1b[1m",
  d: "\x1b[2m",
  g: getColors().success,
  y: getColors().warning,
  bl: "\x1b[34m",
  m: getColors().primary,
  w: "\x1b[37m",
  gr: getColors().muted,
  red: getColors().error,
  cyan: getColors().secondary,
  bg: "\x1b[44m",
  bgg: "\x1b[42m",
}

function printLogo() {
  console.log()
  console.log(`${c.g}${LOGO}${c.r}`)
  console.log(`  ${c.d}AI Agent Assistant${c.r}`)
  console.log()
  console.log(`  ${c.gr}${"─".repeat(50)}${c.r}`)
  console.log()
}

function printBox(title: string, content: string) {
  const lines = content.split("\n")
  const maxLen = Math.max(title.length, ...lines.map(l => l.length))
  const width = Math.min(maxLen + 4, 60)
  
  console.log(`  ${c.cyan}┌${"─".repeat(width)}┐${c.r}`)
  console.log(`  ${c.cyan}│${c.r} ${c.b}${title}${c.r}${" ".repeat(width - title.length - 1)}${c.cyan}│${c.r}`)
  console.log(`  ${c.cyan}├${"─".repeat(width)}┤${c.r}`)
  
  for (const line of lines) {
    const padded = line + " ".repeat(Math.max(0, width - line.length - 1))
    console.log(`  ${c.cyan}│${c.r} ${padded}${c.cyan}│${c.r}`)
  }
  
  console.log(`  ${c.cyan}└${"─".repeat(width)}┘${c.r}`)
}

function printSuccess(msg: string) {
  console.log(`  ${c.g}✓ ${msg}${c.r}`)
}

function printError(msg: string) {
  console.log(`  ${c.red}✗ ${msg}${c.r}`)
}

function printInfo(msg: string) {
  console.log(`  ${c.cyan}ℹ ${msg}${c.r}`)
}

function printWarning(msg: string) {
  console.log(`  ${c.y}⚠ ${msg}${c.r}`)
}

function printHelp() {
  console.log(`
  ${c.cyan}Commands:${c.r}
    ${c.g}/help${c.r}       - Show this help
    ${c.g}/clear${c.r}      - Clear chat history
    ${c.g}/theme${c.r}      - Change theme
    ${c.g}/session${c.r}    - Manage sessions
    ${c.g}/subagent${c.r}   - Manage subagents
    ${c.g}/wiki${c.r}       - Manage wiki pages
    ${c.g}/issue${c.r}      - Manage issues
    ${c.g}/review${c.r}     - Manage reviews
    ${c.g}/inbox${c.r}      - Manage notifications
    ${c.g}/skill${c.r}      - Manage skills
    ${c.g}/plugin${c.r}     - Manage plugins
    ${c.g}/mcp${c.r}        - Manage MCP servers
    ${c.g}/tool${c.r}       - Manage tools
    ${c.g}/exit${c.r}       - Exit 元
  `)
}

// Wiki instance
const wiki = new KnowledgeManager(join(__dirname, "..", "..", "..", "wiki"))

function printThemeHelp() {
  const themes = getThemeNames()
  const current = getTheme().name
  console.log(`
  ${c.cyan}Theme Commands:${c.r}
    ${c.g}/theme list${c.r}        - List all themes
    ${c.g}/theme set <name>${c.r}   - Set theme
    ${c.g}/theme current${c.r}      - Show current theme
    
  ${c.d}Available themes: ${themes.join(", ")}${c.r}
  ${c.d}Current theme: ${current}${c.r}
  `)
}

function printSessionHelp() {
  console.log(`
  ${c.cyan}Session Commands:${c.r}
    ${c.g}/session list${c.r}    - List all sessions
    ${c.g}/session new${c.r}      - Create new session
    ${c.g}/session clear${c.r}    - Clear current session
    ${c.g}/session delete <id>${c.r} - Delete session
    ${c.g}/session export${c.r}   - Export current session to markdown
  `)
}

function printPluginHelp() {
  console.log(`
  ${c.cyan}Plugin Commands:${c.r}
    ${c.g}/plugin list${c.r}        - List all plugins
    ${c.g}/plugin enable <name>${c.r}  - Enable plugin
    ${c.g}/plugin disable <name>${c.r} - Disable plugin
    ${c.g}/plugin commands${c.r}     - List all plugin commands
  `)
}

function printMCPHelp() {
  console.log(`
  ${c.cyan}MCP Commands:${c.r}
    ${c.g}/mcp list${c.r}            - List all MCP servers
    ${c.g}/mcp add <name> <command>${c.r} - Add MCP server
    ${c.g}/mcp remove <name>${c.r}   - Remove MCP server
    ${c.g}/mcp connect <name>${c.r}  - Connect to server
    ${c.g}/mcp tools${c.r}           - List all tools
    ${c.g}/mcp call <tool> <args>${c.r} - Call a tool
  `)
}

function printToolHelp() {
  console.log(`
  ${c.cyan}Tool Commands:${c.r}
    ${c.g}/tool list${c.r}           - List all tools
    ${c.g}/tool call <name> <args>${c.r} - Call a tool
    ${c.g}/tool create${c.r}         - Create dynamic tool
  `)
}

function printReviewHelp() {
  console.log(`
  ${c.cyan}Review Commands:${c.r}
    ${c.g}/review request <issueId>${c.r} - Request review for issue
    ${c.g}/review approve <reviewId>${c.r} - Approve review
    ${c.g}/review reject <reviewId> <reason>${c.r} - Reject review
    ${c.g}/review list${c.r}          - List pending reviews
  `)
}

function printInboxHelp() {
  console.log(`
  ${c.cyan}Inbox Commands:${c.r}
    ${c.g}/inbox list${c.r}           - List all notifications
    ${c.g}/inbox unread${c.r}         - List unread notifications
    ${c.g}/inbox read <id>${c.r}      - Mark as read
    ${c.g}/inbox readall${c.r}        - Mark all as read
    ${c.g}/inbox count${c.r}          - Get unread count
  `)
}

function printSkillHelp() {
  console.log(`
  ${c.cyan}Skill Commands:${c.r}
    ${c.g}/skill list${c.r}           - List all skills
    ${c.g}/skill get <name>${c.r}     - Get skill content
    ${c.g}/skill load${c.r}           - Reload skills
  `)
}

function printWikiHelp() {
  console.log(`
  ${c.cyan}Wiki Commands:${c.r}
    ${c.g}/wiki list${c.r}           - List all pages
    ${c.g}/wiki create <title>${c.r}  - Create new page (with content from stdin)
    ${c.g}/wiki get <title>${c.r}     - Get page content
    ${c.g}/wiki search <query>${c.r}  - Search pages
    ${c.g}/wiki graph${c.r}          - Show page links
    ${c.g}/wiki history <title>${c.r} - Show version history
    ${c.g}/wiki restore <title> <version>${c.r} - Restore to version
  `)
}

function printIssueHelp() {
  console.log(`
  ${c.cyan}Issue Commands:${c.r}
    ${c.g}/issue list${c.r}              - List all issues
    ${c.g}/issue create <title>${c.r}     - Create new issue
    ${c.g}/issue status <id> <status>${c.r} - Change issue status
    ${c.g}/issue comment <id> <msg>${c.r}  - Add comment
  `)
}

function printSubAgentHelp() {
  console.log(`
  ${c.cyan}SubAgent Commands:${c.r}
    ${c.g}/subagent list${c.r}           - List all subagents
    ${c.g}/subagent spawn <task>${c.r}    - Spawn new subagent (AI executes task)
    ${c.g}/subagent status <id>${c.r}     - Check subagent status and result
    ${c.g}/subagent cancel <id>${c.r}     - Cancel subagent
    ${c.g}/subagent results${c.r}        - List all saved results
    ${c.g}/subagent search <query>${c.r}  - Search saved results
  `)
}

function createLLM() {
  const apiKey = process.env.OPENAI_API_KEY
  const baseURL = process.env.OPENAI_BASE_URL
  const model = process.env.DEFAULT_MODEL || "gpt-4o"

  if (!apiKey) {
    printError("OPENAI_API_KEY not found in .env")
    process.exit(1)
  }

  const openai = new OpenAI({ apiKey, baseURL })
  return { openai, model, apiKey, baseURL }
}

async function chat(
  openai: OpenAI,
  model: string,
  messages: { role: string; content: string }[],
): Promise<string> {
  const stream = await openai.chat.completions.create({
    model,
    messages: messages.map((m) => ({ role: m.role as any, content: m.content })),
    stream: true,
  })

  let response = ""
  for await (const chunk of stream) {
    const content = chunk.choices[0]?.delta?.content
    if (content) {
      response += content
      process.stdout.write(`${c.g}${content}${c.r}`)
    }
  }
  return response
}

// Analyze if task needs sub-agent
async function analyzeTask(openai: OpenAI, model: string, task: string): Promise<{
  needSubAgent: boolean
  subTasks?: string[]
}> {
  try {
    const response = await openai.chat.completions.create({
      model,
      messages: [
        {
          role: "system",
          content: `You are a task analyzer. Determine if the user's task requires multiple sub-agents.
          
Return JSON with this format:
- If task is simple and can be done directly: {"needSubAgent": false}
- If task needs multiple parts done by sub-agents: {"needSubAgent": true, "subTasks": ["task1", "task2", ...]}

Break down complex tasks into 2-4 independent sub-tasks. Examples:
- "写一首诗和一篇散文" -> {"needSubAgent": true, "subTasks": ["写一首诗", "写一篇散文"]}
- "翻译这段话并总结" -> {"needSubAgent": true, "subTasks": ["翻译这段话", "总结内容"]}
- "你好" -> {"needSubAgent": false}

Only return JSON, no other text.`
        },
        { role: "user", content: task }
      ],
      temperature: 0.3,
      max_tokens: 500,
    })

    const content = response.choices[0]?.message?.content || ""
    const jsonMatch = content.match(/\{[\s\S]*\}/)
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0])
    }
  } catch (e) {
    // If analysis fails, just handle directly
  }
  return { needSubAgent: false }
}

// Save sub-agent result to Wiki
function saveToWiki(title: string, task: string, result: string) {
  const timestamp = new Date().toISOString().slice(0, 10)
  const content = `# ${title}

**任务**: ${task}
**时间**: ${timestamp}

---

${result}
`
  // Sanitize filename for Windows (remove colons and other invalid chars)
  const sanitizedTitle = title.replace(/[<>:"/\\|?*]/g, "-").slice(0, 50)
  wiki.createPage(`SubAgent: ${sanitizedTitle}`, content)
  printInfo(`Saved to Wiki: SubAgent: ${sanitizedTitle}`)
}

// Configure subagent manager
function configureSubAgent(apiKey: string, baseURL?: string, model?: string) {
  subAgentManager.configure({ apiKey, baseURL, model })

  // Real-time progress events
  subAgentManager.on("status-changed", (agent, oldStatus) => {
    const icon = agent.status === "completed" ? "✓" : 
                 agent.status === "running" ? "●" : 
                 agent.status === "stalled" ? "⚠" : "○"
    const color = agent.status === "completed" ? c.g : 
                  agent.status === "running" ? c.y : 
                  agent.status === "stalled" ? c.red : c.d
    
    if (oldStatus === "pending" && agent.status === "running") {
      console.log(`\n  ${color}${icon} [${agent.id}] Started: ${agent.task.slice(0, 40)}...${c.r}`)
    } else if (agent.status === "stalled") {
      console.log(`\n  ${color}${icon} [${agent.id}] Stalled - no progress for 5 minutes${c.r}`)
    } else if (agent.status === "completed") {
      console.log(`\n  ${color}${icon} [${agent.id}] Completed${c.r}`)
      // Save result to store
      subagentResultsStore.save({
        id: agent.id,
        lineageId: agent.lineageId,
        attempt: agent.attempt,
        name: agent.name,
        task: agent.task,
        result: agent.result,
        resultSummary: agent.resultSummary,
        status: "completed",
        startedAt: agent.createdAt,
        completedAt: agent.completedAt || new Date(),
        durationMs: (agent.completedAt?.getTime() || Date.now()) - agent.createdAt.getTime(),
      })
    } else if (agent.status === "failed") {
      console.log(`\n  ${color}${icon} [${agent.id}] Failed${c.r}`)
      // Save error to store
      subagentResultsStore.save({
        id: agent.id,
        lineageId: agent.lineageId,
        attempt: agent.attempt,
        name: agent.name,
        task: agent.task,
        error: agent.error?.message,
        status: "failed",
        startedAt: agent.createdAt,
        completedAt: agent.completedAt || new Date(),
        durationMs: (agent.completedAt?.getTime() || Date.now()) - agent.createdAt.getTime(),
      })
    } else if (agent.status === "cancelled") {
      console.log(`\n  ${color}${icon} [${agent.id}] Cancelled${c.r}`)
      // Save cancellation to store
      subagentResultsStore.save({
        id: agent.id,
        lineageId: agent.lineageId,
        attempt: agent.attempt,
        name: agent.name,
        task: agent.task,
        status: "cancelled",
        startedAt: agent.createdAt,
        completedAt: agent.completedAt || new Date(),
        durationMs: (agent.completedAt?.getTime() || Date.now()) - agent.createdAt.getTime(),
      })
    }
  })

  // Real-time output streaming
subAgentManager.on("output", (_agent, chunk) => {
      process.stdout.write(`${c.gr}${chunk}${c.r}`)
    })

subAgentManager.on("failed", (_agent, error) => {
      printError(`[${_agent.id}] ${error.message}`)
    })

    subAgentManager.on("cancelled", () => {
      // Already handled in status-changed
    })
}

async function handleCommand(input: string, lastAssistantContent?: string): Promise<boolean> {
  const cmd = input.trim().toLowerCase()

  // Help
  if (cmd === "/help") {
    printHelp()
    return true
  }

  // Clear
  if (cmd === "/clear") {
    console.clear()
    printLogo()
    return true
  }

  // Theme commands
  if (cmd.startsWith("/theme")) {
    const args = cmd.split(" ").slice(1)

    if (args[0] === "list") {
      const themes = getThemeNames()
      const current = getTheme().name
      console.log(`\n  ${c.b}${c.cyan}Themes${c.r}`)
      console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
      themes.forEach((t) => {
        const marker = t === current ? " ${c.g}(current)${c.r}" : ""
        console.log(`    ${c.g}•${c.r} ${t}${marker}`)
      })
      console.log()
      return true
    }

    if (args[0] === "set" && args[1]) {
      const success = setTheme(args[1])
      if (success) {
        printSuccess(`Theme set to: ${args[1]}`)
        printInfo("Restart to apply changes")
      } else {
        printError(`Theme not found: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "current") {
      const current = getTheme()
      console.log(`\n  ${c.b}${c.cyan}Current Theme${c.r}`)
      console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
      console.log(`    Name: ${current.name}`)
      console.log()
      return true
    }

    printThemeHelp()
    return true
  }

  // Session commands
  if (cmd.startsWith("/session")) {
    const args = cmd.split(" ").slice(1)

    if (args[0] === "list") {
      const sessions = sessionManager.listSessions()
      if (sessions.length === 0) {
        printInfo("No sessions yet.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}Sessions${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        sessions.forEach((s) => {
          const current = sessionManager.getCurrentSession()
          const marker = s === current.id ? " ${c.g}(current)${c.r}" : ""
          console.log(`    ${c.g}•${c.r} ${s}${marker}`)
        })
        console.log()
      }
      return true
    }

    if (args[0] === "new") {
      sessionManager.clearSession()
      const newSession = sessionManager.createSession()
      printSuccess(`Created new session: ${newSession.id}`)
      return true
    }

    if (args[0] === "clear") {
      sessionManager.clearSession()
      printSuccess("Session cleared")
      return true
    }

    if (args[0] === "delete" && args[1]) {
      const success = sessionManager.deleteSession(args[1])
      if (success) {
        printSuccess(`Deleted session: ${args[1]}`)
      } else {
        printError(`Session not found: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "export") {
      const session = sessionManager.getCurrentSession()
      const success = sessionManager.exportToFile()
      if (success) {
        printSuccess(`Exported session to: sessions/${session.id}.md`)
      } else {
        printError("Failed to export session")
      }
      return true
    }

    printSessionHelp()
    return true
  }

  // Wiki commands
  if (cmd.startsWith("/wiki")) {
    const args = cmd.split(" ").slice(1)

    if (args[0] === "list") {
      const pages = wiki.getAll()
      if (pages.length === 0) {
        printInfo("No wiki pages yet.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}Wiki Pages${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        pages.forEach((p) => console.log(`    ${c.g}•${c.r} ${p.title}`))
        console.log()
      }
      return true
    }

    if (args[0] === "create" && args[1]) {
      const title = args.slice(1).join(" ")
      // Use provided content or default
      const content = lastAssistantContent || `# ${title}\n\n`
      wiki.createPage(title, content)
      printSuccess(`Created page: ${title}`)
      return true
    }

    if (args[0] === "get" && args[1]) {
      const title = args.slice(1).join(" ")
      const page = wiki.getPageByTitle(title)
      if (page) {
        printBox(page.title, page.content)
      } else {
        printError(`Page not found: ${title}`)
      }
      return true
    }

    if (args[0] === "search" && args[1]) {
      const query = args.slice(1).join(" ")
      const results = wiki.search(query)
      if (results.length === 0) {
        printInfo("No results found.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}Search Results: ${query}${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        results.forEach((p) => console.log(`    ${c.g}•${c.r} ${p.title}`))
        console.log()
      }
      return true
    }

    if (args[0] === "graph") {
      const graph = wiki.getGraph()
      console.log(`\n  ${c.b}${c.cyan}Wiki Graph${c.r}`)
      console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
      console.log(`    Nodes: ${c.g}${graph.nodes.length}${c.r}`)
      console.log(`    Links: ${c.g}${graph.edges.length}${c.r}`)
      if (graph.edges.length > 0) {
        console.log()
        graph.edges.forEach((e) => console.log(`    ${c.cyan}${e.from}${c.r} → ${c.cyan}${e.to}${c.r}`))
      }
      console.log()
      return true
    }

    if (args[0] === "history" && args[1]) {
      const title = args.slice(1).join(" ")
      const page = wiki.getPageByTitle(title)
      if (page) {
        const versions = wiki.getVersionHistory(page.id)
        console.log(`\n  ${c.b}${c.cyan}Version History: ${page.title}${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        versions.forEach((v) => {
          const date = v.timestamp.toLocaleString()
          const msg = v.message ? ` - ${v.message}` : ""
          console.log(`    ${c.g}v${v.version}${c.r} ${c.d}${date}${c.r}${msg}`)
        })
        console.log()
      } else {
        printError(`Page not found: ${title}`)
      }
      return true
    }

    if (args[0] === "restore" && args[1] && args[2]) {
      const title = args.slice(1, -1).join(" ")
      const version = parseInt(args[args.length - 1])
      if (isNaN(version)) {
        printError("Invalid version number")
        return true
      }
      const page = wiki.getPageByTitle(title)
      if (page) {
        const restored = wiki.restoreVersion(page.id, version)
        if (restored) {
          printSuccess(`Restored ${title} to version ${version}`)
        } else {
          printError(`Version ${version} not found`)
        }
      } else {
        printError(`Page not found: ${title}`)
      }
      return true
    }

    printWikiHelp()
    return true
  }

  // Issue commands
  if (cmd.startsWith("/issue")) {
    const args = cmd.split(" ").slice(1)

    if (args[0] === "list") {
      const issues = issueManager.getAll()
      if (issues.length === 0) {
        printInfo("No issues yet.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}Issues${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        issues.forEach((i) => {
          const statusColor = i.status === "done" ? c.g : i.status === "in_progress" ? c.y : c.d
          const icon = i.status === "done" ? "✓" : i.status === "in_progress" ? "●" : "○"
          console.log(`    ${statusColor}${icon}${c.r} ${i.title} ${c.d}(${i.id})${c.r}`)
        })
        console.log()
      }
      return true
    }

    if (args[0] === "create" && args[1]) {
      const title = args.slice(1).join(" ")
      const issue = issueManager.create({ title, description: "" })
      printSuccess(`Created issue: ${issue.id}`)
      return true
    }

    if (args[0] === "status" && args[1] && args[2]) {
      const issue = issueManager.transition(args[1], args[2] as any)
      if (issue) {
        printSuccess(`Updated ${issue.id} to ${issue.status}`)
      } else {
        printError(`Issue not found: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "comment" && args[1] && args[2]) {
      const id = args[1]
      const content = args.slice(2).join(" ")
      const comment = issueManager.addComment(id, "user", content)
      if (comment) {
        printSuccess(`Comment added to ${id}`)
      } else {
        printError(`Issue not found: ${id}`)
      }
      return true
    }

    printIssueHelp()
    return true
  }

  // Review commands
  if (cmd.startsWith("/review")) {
    const args = cmd.split(" ").slice(1)

    if (args[0] === "list") {
      const reviews = reviewManager.getPendingReviews()
      if (reviews.length === 0) {
        printInfo("No pending reviews.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}Pending Reviews${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        reviews.forEach((r) => {
          const issue = issueManager.get(r.issueId)
          console.log(`    ${c.g}•${c.r} ${r.id} ${c.d}(${r.issueId})${c.r}`)
          console.log(`      Issue: ${issue?.title || "Unknown"}`)
        })
        console.log()
      }
      return true
    }

    if (args[0] === "request" && args[1]) {
      const review = reviewManager.requestReview(args[1])
      if (review) {
        printSuccess(`Review requested: ${review.id}`)
      } else {
        printError(`Issue not found: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "approve" && args[1]) {
      const review = reviewManager.approve(args[1], "user", args.slice(2).join(" "))
      if (review) {
        printSuccess(`Review approved: ${review.id}`)
      } else {
        printError(`Review not found or not pending: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "reject" && args[1] && args[2]) {
      const review = reviewManager.reject(args[1], "user", args.slice(2).join(" "))
      if (review) {
        printSuccess(`Review rejected: ${review.id}`)
      } else {
        printError(`Review not found or not pending: ${args[1]}`)
      }
      return true
    }

    printReviewHelp()
    return true
  }

  // Inbox commands
  if (cmd.startsWith("/inbox")) {
    const args = cmd.split(" ").slice(1)

    if (args[0] === "list") {
      const items = inboxManager.getItems()
      if (items.length === 0) {
        printInfo("Inbox is empty.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}Inbox${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        items.slice(0, 10).forEach((i) => {
          const readIcon = i.read ? " " : "●"
          const severityColor = i.severity === "action_required" ? c.r : 
                               i.severity === "attention" ? c.y : c.d
          console.log(`    ${severityColor}${readIcon}${c.r} ${i.title} ${c.d}(${i.id})${c.r}`)
          console.log(`      ${c.d}${i.message.substring(0, 50)}${c.r}`)
        })
        console.log()
      }
      return true
    }

    if (args[0] === "unread") {
      const items = inboxManager.getUnreadItems()
      if (items.length === 0) {
        printInfo("No unread notifications.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}Unread Notifications${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        items.forEach((i) => {
          console.log(`    ${c.g}●${c.r} ${i.title} ${c.d}(${i.id})${c.r}`)
        })
        console.log()
      }
      return true
    }

    if (args[0] === "read" && args[1]) {
      const success = inboxManager.markRead(args[1])
      if (success) {
        printSuccess(`Marked as read: ${args[1]}`)
      } else {
        printError(`Notification not found: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "readall") {
      inboxManager.markAllRead()
      printSuccess("All notifications marked as read")
      return true
    }

    if (args[0] === "count") {
      const count = inboxManager.getUnreadCount()
      printInfo(`Unread notifications: ${count}`)
      return true
    }

    printInboxHelp()
    return true
  }

  // Skill commands
  if (cmd.startsWith("/skill")) {
    const args = cmd.split(" ").slice(1)

    if (args[0] === "list") {
      const skills = skillManager.listSkills()
      if (skills.length === 0) {
        printInfo("No skills loaded.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}Skills${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        skills.forEach((s) => {
          console.log(`    ${c.g}•${c.r} ${s.name}`)
          console.log(`      ${c.d}${s.description}${c.r}`)
        })
        console.log()
      }
      return true
    }

    if (args[0] === "get" && args[1]) {
      const content = skillManager.getSkillContent(args[1])
      if (content) {
        console.log(`\n  ${c.b}${c.cyan}Skill: ${args[1]}${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        console.log(content)
        console.log()
      } else {
        printError(`Skill not found: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "load") {
      const skills = skillManager.loadSkills()
      printSuccess(`Loaded ${skills.length} skills`)
      return true
    }

    printSkillHelp()
    return true
  }

  // Plugin commands
  if (cmd.startsWith("/plugin")) {
    const args = cmd.split(" ").slice(1)

    if (args[0] === "list") {
      const plugins = pluginManager.listPlugins()
      if (plugins.length === 0) {
        printInfo("No plugins installed.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}Plugins${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        plugins.forEach((p) => {
          const status = p.enabled ? `${c.g}enabled${c.r}` : `${c.d}disabled${c.r}`
          console.log(`    ${c.g}•${c.r} ${p.name} v${p.version} [${status}]`)
          console.log(`      ${c.d}${p.description}${c.r}`)
        })
        console.log()
      }
      return true
    }

    if (args[0] === "enable" && args[1]) {
      const success = pluginManager.togglePlugin(args[1], true)
      if (success) {
        printSuccess(`Enabled plugin: ${args[1]}`)
      } else {
        printError(`Plugin not found: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "disable" && args[1]) {
      const success = pluginManager.togglePlugin(args[1], false)
      if (success) {
        printSuccess(`Disabled plugin: ${args[1]}`)
      } else {
        printError(`Plugin not found: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "commands") {
      const commands = pluginManager.getAvailableCommands()
      if (commands.length === 0) {
        printInfo("No plugin commands available.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}Plugin Commands${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        commands.forEach(({ plugin, command }) => {
          console.log(`    ${c.g}/${command.name}${c.r} ${c.d}(${plugin})${c.r}`)
          console.log(`      ${c.d}${command.description}${c.r}`)
        })
        console.log()
      }
      return true
    }

    printPluginHelp()
    return true
  }

  // MCP commands
  if (cmd.startsWith("/mcp")) {
    const args = cmd.split(" ").slice(1)

    if (args[0] === "list") {
      const servers = mcpClient.listServers()
      if (servers.length === 0) {
        printInfo("No MCP servers configured.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}MCP Servers${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        servers.forEach((s) => {
          const status = s.enabled ? `${c.g}enabled${c.r}` : `${c.d}disabled${c.r}`
          console.log(`    ${c.g}•${c.r} ${s.name} [${status}]`)
          console.log(`      ${c.d}${s.command} ${s.args.join(" ")}${c.r}`)
        })
        console.log()
      }
      return true
    }

    if (args[0] === "add" && args[1] && args[2]) {
      const name = args[1]
      const command = args[2]
      const serverArgs = args.slice(3)
      mcpClient.addServer({
        name,
        command,
        args: serverArgs,
        enabled: true
      })
      printSuccess(`Added MCP server: ${name}`)
      return true
    }

    if (args[0] === "remove" && args[1]) {
      const success = mcpClient.removeServer(args[1])
      if (success) {
        printSuccess(`Removed MCP server: ${args[1]}`)
      } else {
        printError(`MCP server not found: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "connect" && args[1]) {
      const success = await mcpClient.connect(args[1])
      if (success) {
        printSuccess(`Connected to MCP server: ${args[1]}`)
      } else {
        printError(`Failed to connect to: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "tools") {
      const tools = mcpClient.listTools()
      if (tools.length === 0) {
        printInfo("No tools available. Connect to an MCP server first.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}MCP Tools${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        tools.forEach((t) => {
          console.log(`    ${c.g}•${c.r} ${t.name}`)
          console.log(`      ${c.d}${t.description}${c.r}`)
        })
        console.log()
      }
      return true
    }

    if (args[0] === "call" && args[1]) {
      const toolName = args[1]
      const toolArgs = args.slice(2).join(" ")
      const result = await mcpClient.callTool(toolName, { input: toolArgs })
      if (result) {
        console.log(`\n  ${c.g}Tool Result:${c.r}`)
        console.log(`    ${JSON.stringify(result, null, 2)}`)
        console.log()
      } else {
        printError(`Tool not found: ${toolName}`)
      }
      return true
    }

    printMCPHelp()
    return true
  }

  // Tool commands
  if (cmd.startsWith("/tool")) {
    const args = cmd.split(" ").slice(1)

    if (args[0] === "list") {
      const tools = toolManager.listTools()
      if (tools.length === 0) {
        printInfo("No tools available.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}Tools${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        tools.forEach((t) => {
          console.log(`    ${c.g}•${c.r} ${t.name}`)
          console.log(`      ${c.d}${t.description}${c.r}`)
        })
        console.log()
      }
      return true
    }

    if (args[0] === "call" && args[1]) {
      const toolName = args[1]
      let toolArgs = {}
      try {
        toolArgs = JSON.parse(args.slice(2).join(" ") || "{}")
      } catch (e) {
        printError("Invalid JSON arguments")
        return true
      }
      const result = await toolManager.executeTool(toolName, toolArgs)
      if (result.error) {
        printError(result.content)
      } else {
        console.log(`\n  ${c.g}Tool Result:${c.r}`)
        console.log(`    ${result.content}`)
        console.log()
      }
      return true
    }

    printToolHelp()
    return true
  }

  // SubAgent commands
  if (cmd.startsWith("/subagent")) {
    const args = cmd.split(" ").slice(1)

    if (args[0] === "list") {
      const agents = subAgentManager.getAll()
      if (agents.length === 0) {
        printInfo("No subagents yet.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}SubAgents${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        agents.forEach((a) => {
          const statusColor = a.status === "completed" ? c.g : a.status === "running" ? c.y : c.d
          const icon = a.status === "completed" ? "✓" : a.status === "running" ? "●" : "○"
          console.log(`    ${statusColor}${icon}${c.r} ${a.name} ${c.d}(${a.id})${c.r}`)
          console.log(`      ${c.d}${a.task.slice(0, 50)}${a.task.length > 50 ? "..." : ""}${c.r}`)
        })
        console.log()
      }
      return true
    }

    if (args[0] === "spawn" && args[1]) {
      const task = args.slice(1).join(" ")
      printWarning(`Spawning subagent: ${task}`)
      const agent = subAgentManager.spawn({ name: `agent-${Date.now()}`, task })
      printInfo(`SubAgent ${agent.id} started working...`)
      return true
    }

    if (args[0] === "status" && args[1]) {
      const agent = subAgentManager.getStatus(args[1])
      if (agent) {
        const statusColor = agent.status === "completed" ? c.g : agent.status === "running" ? c.y : c.d
        console.log(`\n  ${c.b}${c.cyan}SubAgent: ${agent.id}${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        console.log(`    Name:   ${agent.name}`)
        console.log(`    Status: ${statusColor}${agent.status}${c.r}`)
        console.log(`    Task:   ${agent.task}`)
        if (agent.result) {
          console.log(`\n    ${c.b}${c.g}Result:${c.r}`)
          printBox("Output", agent.result)
        }
        if (agent.error) {
          console.log(`\n    ${c.b}${c.red}Error:${c.r}`)
          printBox("Error", agent.error.message)
        }
        console.log()
      } else {
        printError(`SubAgent not found: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "cancel" && args[1]) {
      const success = subAgentManager.cancel(args[1])
      if (success) {
        printSuccess(`Cancelled subagent: ${args[1]}`)
      } else {
        printError(`Cannot cancel: ${args[1]}`)
      }
      return true
    }

    if (args[0] === "results") {
      const results = subagentResultsStore.list()
      if (results.length === 0) {
        printInfo("No saved results yet.")
      } else {
        console.log(`\n  ${c.b}${c.cyan}Saved Results${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        results.slice(0, 10).forEach((r) => {
          const statusColor = r.status === "completed" ? c.g : 
                              r.status === "failed" ? c.red : c.d
          const icon = r.status === "completed" ? "✓" : 
                       r.status === "failed" ? "✗" : "○"
          console.log(`    ${statusColor}${icon}${c.r} ${r.name} ${c.d}(${r.id})${c.r}`)
          console.log(`      Task: ${r.task.slice(0, 50)}...`)
          console.log(`      Duration: ${Math.round(r.durationMs / 1000)}s`)
        })
        console.log()
      }
      return true
    }

    if (args[0] === "search" && args[1]) {
      const query = args.slice(1).join(" ")
      const results = subagentResultsStore.search(query)
      if (results.length === 0) {
        printInfo(`No results found for: ${query}`)
      } else {
        console.log(`\n  ${c.b}${c.cyan}Search Results: ${query}${c.r}`)
        console.log(`  ${c.gr}${"─".repeat(30)}${c.r}`)
        results.slice(0, 10).forEach((r) => {
          const statusColor = r.status === "completed" ? c.g : 
                              r.status === "failed" ? c.red : c.d
          const icon = r.status === "completed" ? "✓" : 
                       r.status === "failed" ? "✗" : "○"
          console.log(`    ${statusColor}${icon}${c.r} ${r.name} ${c.d}(${r.id})${c.r}`)
          console.log(`      Task: ${r.task.slice(0, 50)}...`)
          console.log(`      Duration: ${Math.round(r.durationMs / 1000)}s`)
        })
        console.log()
      }
      return true
    }

    printSubAgentHelp()
    return true
  }

  return false
}

export async function run() {
  console.clear()
  printLogo()

  const { openai, model, apiKey, baseURL } = createLLM()
  
  // Configure subagent manager
  configureSubAgent(apiKey, baseURL, model)

  // Load or create session
  const session = sessionManager.loadOrCreate()
  const msgs = sessionManager.getMessagesForLLM()

  // Add system prompt if first message
  if (msgs.length === 0) {
    msgs.push({
      role: "system",
      content: `You are 元, a helpful AI assistant with many capabilities.

## Core Abilities
You can chat naturally and help with any task.

## Sub-Agent System
When you receive a task with multiple independent parts, delegate to sub-agents.
Examples:
- "写一首诗和一篇散文" → split into 2 tasks
- "帮我做A和B" → split into tasks
The system will automatically analyze and run sub-agents in parallel.

## Wiki System
You can manage wiki pages. When user asks to save/create/view wiki pages:
- "保存这首诗到wiki" → respond: /wiki create <title>
- "列出所有wiki页面" → respond: /wiki list
- "查看wiki页面XXX" → respond: /wiki get <title>
- "搜索wiki中的XXX" → respond: /wiki search <query>

## Sub-Agent Results
You can search and view sub-agent results:
- "搜索关于诗的结果" → respond: /subagent search 诗
- "列出所有结果" → respond: /subagent results

## Session Management
You can manage chat sessions:
- "创建新会话" → respond: /session new
- "导出会话" → respond: /session export

## Theme
You can change the theme:
- "切换到彩色主题" → respond: /theme set colorful
- "列出所有主题" → respond: /theme list

## Issue System
You can manage issues:
- "创建一个issue" → respond: /issue create <title>
- "请求审核issue XXX" → respond: /review request <issueId>

## Review System
You can manage reviews:
- "审核issue XXX" → respond: /review request <issueId>
- "批准审核XXX" → respond: /review approve <reviewId>
- "拒绝审核XXX原因YYY" → respond: /review reject <reviewId> <reason>
- "列出待审核" → respond: /review list

## Inbox System
You can manage notifications:
- "查看通知" → respond: /inbox list
- "查看未读" → respond: /inbox unread
- "标记已读XXX" → respond: /inbox read <id>
- "全部已读" → respond: /inbox readall
- "未读数量" → respond: /inbox count

## Skill System
You can manage skills:
- "列出所有技能" → respond: /skill list
- "查看技能XXX" → respond: /skill get <name>
- "加载技能" → respond: /skill load

## Plugin System
You can manage plugins:
- "列出所有插件" → respond: /plugin list
- "启用插件XXX" → respond: /plugin enable <name>
- "禁用插件XXX" → respond: /plugin disable <name>
- "列出所有插件命令" → respond: /plugin commands

## MCP System
You can manage MCP servers and tools:
- "列出所有MCP服务器" → respond: /mcp list
- "添加MCP服务器" → respond: /mcp add <name> <command>
- "连接MCP服务器" → respond: /mcp connect <name>
- "列出所有工具" → respond: /mcp tools
- "调用工具XXX" → respond: /mcp call <tool> <args>

## Tool System
You have access to tools. When user asks to do something that requires tools:
- "读取文件XXX" → respond: /tool call read_file {"path":"XXX"}
- "写入文件XXX内容YYY" → respond: /tool call write_file {"path":"XXX","content":"YYY"}
- "列出目录XXX" → respond: /tool call list_dir {"path":"XXX"}
- "执行命令XXX" → respond: /tool call exec_command {"command":"XXX"}
- "搜索XXX" → respond: /tool call search_files {"pattern":"XXX"}
- "读取网页XXX" → respond: /tool call web_fetch {"url":"XXX"}
- "抓取网页XXX" → respond: /tool call web_fetch {"url":"XXX"}
- "列出所有工具" → respond: /tool list

## Rules
1. When user asks to do something that matches a command, respond with the command
2. For natural language requests, execute the appropriate command
3. Always confirm what you're doing
4. Be helpful and efficient
5. When using tools, format the JSON arguments correctly`,
    })
    sessionManager.addMessage("system", msgs[0].content)
  }

  printInfo(`Connected to: ${model}`)
  printInfo(`Session: ${session.id} (${session.messages.length} messages)`)
  printInfo("Type a message or /help for commands. Ctrl+C to exit.")
  console.log()

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  const ask = () => {
    rl.question(`${c.m}${c.b}> ${c.r}`, async (answer) => {
      if (!answer.trim()) {
        ask()
        return
      }

      // Handle commands
      if (answer.startsWith("/")) {
        const lastAssistant = msgs.filter(m => m.role === "assistant").pop()
        await handleCommand(answer, lastAssistant?.content)
        ask()
        return
      }

      // Exit
      if (answer.toLowerCase() === "exit" || answer.toLowerCase() === "quit") {
        console.log(`\n${c.d}Goodbye!${c.r}`)
        rl.close()
        process.exit(0)
      }

      // Analyze if task needs sub-agents
      printInfo("Analyzing task...")
      const analysis = await analyzeTask(openai, model, answer)
      
      if (analysis.needSubAgent && analysis.subTasks && analysis.subTasks.length > 0) {
        console.log()
        printWarning(`Task split into ${analysis.subTasks.length} sub-tasks. Running in parallel...`)
        console.log()
        
        // Run sub-agents in parallel
        const promises = analysis.subTasks.map((task, i) => {
          console.log(`    ${c.cyan}[${i+1}]${c.r} ${c.y}●${c.r} ${task}`)
          return subAgentManager.spawnAndWait({
            name: `auto-${Date.now()}-${i}`,
            task,
            systemPrompt: "You are a helpful assistant. Complete the task concisely and beautifully in Chinese."
          })
        })
        
        const results = await Promise.all(promises)
        
        console.log()
        printSuccess(`All ${analysis.subTasks.length} sub-agents completed!`)
        console.log()
        
        // Combine results and save to wiki
        const combinedResult = results.map((r, i) => {
          const taskName = analysis.subTasks![i]
          const result = r.result || r.error?.message || "No result"
          
          // Save each result to wiki
          saveToWiki(`${taskName} (${new Date().toLocaleTimeString()})`, taskName, result)
          
          return `${c.cyan}[${taskName}]${c.r}\n${result}`
        }).join("\n\n")
        
        console.log(combinedResult)
        console.log()
        
        sessionManager.addMessage("user", answer)
        sessionManager.addMessage("assistant", combinedResult)
        msgs.push({ role: "user", content: answer })
        msgs.push({ role: "assistant", content: combinedResult })
      } else {
        // Handle directly
        sessionManager.addMessage("user", answer)
        msgs.push({ role: "user", content: answer })

        try {
          const response = await chat(openai, model, msgs)
          sessionManager.addMessage("assistant", response)
          msgs.push({ role: "assistant", content: response })
          console.log()
          console.log()
        } catch (err: any) {
          console.log()
          printError(`Error: ${err.message}`)
          console.log()
        }
      }

      ask()
    })
  }

  ask()
}

run()
