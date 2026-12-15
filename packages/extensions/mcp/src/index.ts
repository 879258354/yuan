// 元 MCP Implementation - JSON-RPC Communication
import { EventEmitter } from "events"
import { spawn, ChildProcess } from "child_process"
import * as fs from "fs"
import * as path from "path"

// JSON-RPC Request
export interface JSONRPCRequest {
  jsonrpc: "2.0"
  id: number | string
  method: string
  params?: any
}

// JSON-RPC Response
export interface JSONRPCResponse {
  jsonrpc: "2.0"
  id: number | string
  result?: any
  error?: {
    code: number
    message: string
    data?: any
  }
}

// MCP Server Config
export interface MCPServerConfig {
  name: string
  command: string
  args?: string[]
  env?: Record<string, string>
  enabled?: boolean
}

// 连接状态
export type MCPStatus = "connected" | "disconnected" | "connecting" | "error"

// 服务器 + 运行时状态（列表展示用）
export interface MCPServerInfo extends MCPServerConfig {
  enabled: boolean
  status: MCPStatus
  error?: string
  tools: number
}

// MCP Tool
export interface MCPTool {
  name: string
  description: string
  inputSchema: any
}

// MCP Connection
export class MCPConnection extends EventEmitter {
  private process: ChildProcess | null = null
  private requestId = 0
  private pendingRequests: Map<number | string, {
    resolve: (value: any) => void
    reject: (reason: any) => void
  }> = new Map()
  private tools: MCPTool[] = []
  private connected = false
  private buffer = ""

  constructor(private config: MCPServerConfig) {
    super()
  }

  getConfig(): MCPServerConfig {
    return this.config
  }

  // Connect to MCP server
  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        this.process = spawn(this.config.command, this.config.args || [], {
          env: { ...process.env, ...this.config.env },
          stdio: ["pipe", "pipe", "pipe"],
          shell: process.platform === "win32",
        })

        this.process.stdout?.on("data", (data) => {
          this.handleMessage(data.toString())
        })

        this.process.stderr?.on("data", (data) => {
          console.error(`[MCP] ${this.config.name}:`, data.toString())
        })

        this.process.on("close", (code) => {
          this.connected = false
          for (const [, pending] of this.pendingRequests) pending.reject(new Error(`MCP process exited (code ${code})`))
          this.pendingRequests.clear()
          this.emit("disconnect", code)
        })

        this.process.on("error", (error) => {
          this.emit("error", error)
          reject(error)
        })

        // Initialize connection
        this.initialize().then(() => {
          this.connected = true
          resolve()
        }).catch(reject)
      } catch (error) {
        reject(error)
      }
    })
  }

  // Disconnect from server
  disconnect(): void {
    if (this.process) {
      this.process.kill()
      this.process = null
    }
    this.connected = false
  }

  // Send JSON-RPC request
  private async sendRequest(method: string, params?: any): Promise<any> {
    const id = ++this.requestId
    const request: JSONRPCRequest = {
      jsonrpc: "2.0",
      id,
      method,
      params,
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id)
          reject(new Error(`MCP request timeout: ${method}`))
        }
      }, 20000)
      this.pendingRequests.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v) },
        reject: (e) => { clearTimeout(timer); reject(e) },
      })
      try {
        this.process?.stdin?.write(JSON.stringify(request) + "\n")
      } catch (e) {
        clearTimeout(timer)
        this.pendingRequests.delete(id)
        reject(e)
      }
    })
  }

  // Handle incoming message
  private handleMessage(data: string): void {
    this.buffer += data
    const parts = this.buffer.split("\n")
    this.buffer = parts.pop() || ""   // 最后一段可能是半截，留到下次
    const lines = parts.map(l => l.trim()).filter(Boolean)
    
    for (const line of lines) {
      try {
        const message = JSON.parse(line)
        
        if (message.id !== undefined && this.pendingRequests.has(message.id)) {
          const pending = this.pendingRequests.get(message.id)!
          this.pendingRequests.delete(message.id)
          
          if (message.error) {
            pending.reject(message.error)
          } else {
            pending.resolve(message.result)
          }
        } else if (message.method) {
          // Handle notification
          this.emit("notification", message)
        }
      } catch (e) {
        console.error("[MCP] Failed to parse message:", e)
      }
    }
  }

  // Initialize MCP connection
  private async initialize(): Promise<void> {
    const result = await this.sendRequest("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {
        tools: {},
      },
      clientInfo: {
        name: "yuan",
        version: "0.1.0",
      },
    })

    // Send initialized notification
    this.process?.stdin?.write(JSON.stringify({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }) + "\n")

    // List tools
    await this.listTools()
    
    return result
  }

  // List available tools
  async listTools(): Promise<MCPTool[]> {
    const result = await this.sendRequest("tools/list")
    this.tools = result?.tools || []
    return this.tools
  }

  // Call a tool
  async callTool(name: string, args: any): Promise<any> {
    return await this.sendRequest("tools/call", {
      name,
      arguments: args,
    })
  }

  // Check if connected
  isConnected(): boolean {
    return this.connected
  }

  // Get tools
  getTools(): MCPTool[] {
    return this.tools
  }
}

// MCP Manager
export class MCPManager extends EventEmitter {
  private connections: Map<string, MCPConnection> = new Map()
  private configs: Map<string, MCPServerConfig> = new Map()
  private statuses: Map<string, { status: MCPStatus; error?: string }> = new Map()
  private configPath = ""

  // 指定持久化文件并加载；启动时自动连接已启用的服务器
  configure(configPath: string): void {
    this.configPath = configPath
    this.loadConfig()
    for (const c of this.configs.values()) {
      if (c.enabled !== false) this.connect(c.name).catch(() => {})
    }
  }

  private loadConfig(): void {
    try {
      if (!this.configPath || !fs.existsSync(this.configPath)) return
      const j = JSON.parse(fs.readFileSync(this.configPath, "utf-8"))
      const arr = Array.isArray(j) ? j : (j.servers || [])
      for (const s of arr) {
        if (s && typeof s.name === "string" && typeof s.command === "string") {
          this.configs.set(s.name, {
            name: s.name,
            command: s.command,
            args: Array.isArray(s.args) ? s.args : [],
            env: s.env && typeof s.env === "object" ? s.env : undefined,
            enabled: s.enabled !== false,
          })
        }
      }
    } catch (e) {
      console.error("[MCP] load config failed:", e)
    }
  }

  private saveConfig(): void {
    try {
      if (!this.configPath) return
      fs.mkdirSync(path.dirname(this.configPath), { recursive: true })
      fs.writeFileSync(this.configPath, JSON.stringify({ servers: Array.from(this.configs.values()) }, null, 2), "utf-8")
    } catch (e) {
      console.error("[MCP] save config failed:", e)
    }
  }

  private setStatus(name: string, status: MCPStatus, error?: string): void {
    this.statuses.set(name, { status, error })
    this.emit("status", name, status, error)
  }

  getStatus(name: string): { status: MCPStatus; error?: string } {
    return this.statuses.get(name) || { status: "disconnected" }
  }

  // 新增或覆盖服务器：落盘并按需连接
  async addServer(config: MCPServerConfig): Promise<MCPServerConfig> {
    this.disconnect(config.name)
    const clean: MCPServerConfig = {
      name: config.name,
      command: config.command,
      args: config.args || [],
      env: config.env,
      enabled: config.enabled !== false,
    }
    this.configs.set(clean.name, clean)
    this.saveConfig()
    if (clean.enabled) {
      try { await this.connect(clean.name) } catch {}
    } else {
      this.setStatus(clean.name, "disconnected")
    }
    return clean
  }

  // 更新服务器
  async updateServer(name: string, patch: Partial<MCPServerConfig>): Promise<MCPServerConfig | null> {
    const cur = this.configs.get(name)
    if (!cur) return null
    this.disconnect(name)
    const next: MCPServerConfig = { ...cur, ...patch, name }
    this.configs.set(name, next)
    this.saveConfig()
    if (next.enabled !== false) {
      try { await this.connect(name) } catch {}
    } else {
      this.setStatus(name, "disconnected")
    }
    return next
  }

  // 删除服务器
  removeServer(name: string): boolean {
    this.disconnect(name)
    const ok = this.configs.delete(name)
    this.statuses.delete(name)
    this.saveConfig()
    return ok
  }

  // Connect to server
  async connect(name: string): Promise<void> {
    const cfg = this.configs.get(name)
    if (!cfg) throw new Error(`Server not found: ${name}`)
    this.disconnect(name)
    this.setStatus(name, "connecting")
    const connection = new MCPConnection(cfg)
    this.connections.set(name, connection)
    connection.on("notification", (notification) => this.emit("notification", name, notification))
    connection.on("disconnect", () => {
      if (this.connections.get(name) === connection) {
        this.connections.delete(name)
        if (this.getStatus(name).status === "connected") this.setStatus(name, "disconnected")
      }
    })
    try {
      await connection.connect()
      this.setStatus(name, "connected")
    } catch (e: any) {
      this.connections.delete(name)
      this.setStatus(name, "error", e?.message || String(e))
      throw e
    }
  }

  // Disconnect from server
  disconnect(name: string): void {
    const connection = this.connections.get(name)
    if (connection) {
      connection.removeAllListeners("disconnect")
      connection.disconnect()
      this.connections.delete(name)
    }
    if (this.configs.has(name) && this.getStatus(name).status !== "disconnected") {
      this.setStatus(name, "disconnected")
    }
  }

  // Disconnect all
  disconnectAll(): void {
    for (const name of Array.from(this.connections.keys())) this.disconnect(name)
  }

  // Get connection
  getConnection(name: string): MCPConnection | undefined {
    return this.connections.get(name)
  }

  getServer(name: string): MCPServerConfig | undefined {
    return this.configs.get(name)
  }

  // 某服务器当前可用的工具
  listServerTools(name: string): MCPTool[] {
    const c = this.connections.get(name)
    return c && c.isConnected() ? c.getTools() : []
  }

  // List all servers（含运行时状态）
  listServers(): MCPServerInfo[] {
    return Array.from(this.configs.values()).map(c => {
      const st = this.statuses.get(c.name)
      const conn = this.connections.get(c.name)
      return {
        ...c,
        enabled: c.enabled !== false,
        status: st?.status || "disconnected",
        error: st?.error,
        tools: conn && conn.isConnected() ? conn.getTools().length : 0,
      }
    })
  }

  // Get all tools from all connected servers
  getAllTools(): Array<MCPTool & { server: string }> {
    const tools: Array<MCPTool & { server: string }> = []
    
    for (const [name, connection] of this.connections) {
      if (connection.isConnected()) {
        for (const tool of connection.getTools()) {
          tools.push({ ...tool, server: name })
        }
      }
    }
    
    return tools
  }

  // Call tool on any server
  async callTool(server: string, tool: string, args: any): Promise<any> {
    const connection = this.connections.get(server)
    if (!connection) {
      throw new Error(`Server not found: ${server}`)
    }
    return await connection.callTool(tool, args)
  }
}

// Export singleton instance
export const mcpManager = new MCPManager()

export default MCPManager
