// 元 Session Manager - Persist chat history

import * as fs from "fs"
import * as path from "path"

// Session Interface
export interface Session {
  id: string
  createdAt: Date
  updatedAt: Date
  messages: Message[]
}

// Message Interface
export interface Message {
  role: "system" | "user" | "assistant"
  content: string
  timestamp: Date
}

// Session Manager
export class SessionManager {
  private storagePath: string
  private currentSession: Session | null = null

  constructor(storagePath: string = "./sessions") {
    this.storagePath = storagePath
    this.ensureStoragePath()
  }

  private ensureStoragePath(): void {
    try {
      if (!fs.existsSync(this.storagePath)) {
        fs.mkdirSync(this.storagePath, { recursive: true })
      }
    } catch (error) {
      console.error("Failed to create session storage path:", error)
    }
  }

  // Create new session
  createSession(): Session {
    const id = `session-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    this.currentSession = {
      id,
      createdAt: new Date(),
      updatedAt: new Date(),
      messages: [],
    }
    this.saveSession()
    return this.currentSession
  }

  // Load existing session or create new
  loadOrCreate(): Session {
    const sessions = this.listSessions()
    if (sessions.length > 0) {
      // Load most recent session
      const latest = sessions[sessions.length - 1]
      this.currentSession = this.loadSession(latest)
      return this.currentSession
    }
    return this.createSession()
  }

  // Get current session
  getCurrentSession(): Session {
    if (!this.currentSession) {
      return this.createSession()
    }
    return this.currentSession
  }

  // Add message to current session
  addMessage(role: "system" | "user" | "assistant", content: string): void {
    const session = this.getCurrentSession()
    session.messages.push({
      role,
      content,
      timestamp: new Date(),
    })
    session.updatedAt = new Date()
    this.saveSession()
  }

  // Get messages for LLM
  getMessagesForLLM(): { role: string; content: string }[] {
    const session = this.getCurrentSession()
    return session.messages.map(m => ({
      role: m.role,
      content: m.content,
    }))
  }

  // Save session to file
  private saveSession(): void {
    if (!this.currentSession) return

    try {
      const filePath = path.join(this.storagePath, `${this.currentSession.id}.json`)
      const data = JSON.stringify(this.currentSession, null, 2)
      fs.writeFileSync(filePath, data, "utf-8")
    } catch (error) {
      console.error("Failed to save session:", error)
    }
  }

  // Load session from file
  private loadSession(id: string): Session {
    try {
      const filePath = path.join(this.storagePath, `${id}.json`)
      const data = fs.readFileSync(filePath, "utf-8")
      const session = JSON.parse(data)
      // Convert date strings back to Date objects
      session.createdAt = new Date(session.createdAt)
      session.updatedAt = new Date(session.updatedAt)
      session.messages.forEach((m: Message) => {
        m.timestamp = new Date(m.timestamp)
      })
      return session
    } catch (error) {
      console.error("Failed to load session:", error)
      return this.createSession()
    }
  }

  // List all sessions
  listSessions(): string[] {
    try {
      const files = fs.readdirSync(this.storagePath).filter(f => f.endsWith(".json"))
      return files.map(f => f.replace(".json", "")).sort()
    } catch (error) {
      return []
    }
  }

  // Export session to markdown
  exportToMarkdown(sessionId?: string): string {
    const session = sessionId ? this.loadSession(sessionId) : this.getCurrentSession()
    if (!session) return ""

    let md = `# Session: ${session.id}\n\n`
    md += `**Created**: ${session.createdAt.toLocaleString()}\n`
    md += `**Updated**: ${session.updatedAt.toLocaleString()}\n`
    md += `**Messages**: ${session.messages.length}\n\n`
    md += `---\n\n`

    for (const msg of session.messages) {
      if (msg.role === "system") continue
      
      const role = msg.role === "user" ? "## User" : "## Assistant"
      md += `${role}\n\n${msg.content}\n\n`
    }

    return md
  }

  // Export session to file
  exportToFile(sessionId?: string, outputPath?: string): boolean {
    try {
      const session = sessionId ? this.loadSession(sessionId) : this.getCurrentSession()
      if (!session) return false

      const md = this.exportToMarkdown(sessionId)
      const filePath = outputPath || path.join(this.storagePath, `${session.id}.md`)
      fs.writeFileSync(filePath, md, "utf-8")
      return true
    } catch (error) {
      console.error("Failed to export session:", error)
      return false
    }
  }

  // Clear current session
  clearSession(): void {
    this.currentSession = null
  }

  // Delete session
  deleteSession(id: string): boolean {
    try {
      const filePath = path.join(this.storagePath, `${id}.json`)
      fs.unlinkSync(filePath)
      return true
    } catch (error) {
      return false
    }
  }
}

// Export singleton instance
export const sessionManager = new SessionManager()
