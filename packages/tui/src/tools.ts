// 元 Tool System - Pi Interface + Jenny Dynamic Creation
import * as fs from "fs"
import * as path from "path"
import { execSync } from "child_process"

// Tool Result
export interface ToolResult {
  content: string
  error?: boolean
  details?: any
}

// Tool Definition (Pi-style)
export interface Tool {
  name: string
  description: string
  parameters: {
    type: "object"
    properties: Record<string, {
      type: string
      description?: string
      enum?: string[]
    }>
    required?: string[]
  }
  execute: (args: Record<string, any>) => Promise<ToolResult>
}

// Tool Manager
export class ToolManager {
  private tools: Map<string, Tool> = new Map()
  private dynamicToolsPath: string

  constructor(dynamicToolsPath: string = "./dynamic-tools") {
    this.dynamicToolsPath = dynamicToolsPath
    this.ensureDynamicToolsPath()
    this.registerBuiltinTools()
  }

  private ensureDynamicToolsPath(): void {
    try {
      if (!fs.existsSync(this.dynamicToolsPath)) {
        fs.mkdirSync(this.dynamicToolsPath, { recursive: true })
      }
    } catch (error) {
      console.error("Failed to create dynamic tools path:", error)
    }
  }

  // Register a tool
  registerTool(tool: Tool): void {
    this.tools.set(tool.name, tool)
  }

  // Unregister a tool
  unregisterTool(name: string): boolean {
    return this.tools.delete(name)
  }

  // Get a tool
  getTool(name: string): Tool | undefined {
    return this.tools.get(name)
  }

  // List all tools
  listTools(): Tool[] {
    return Array.from(this.tools.values())
  }

  // Execute a tool
  async executeTool(name: string, args: Record<string, any>): Promise<ToolResult> {
    const tool = this.tools.get(name)
    if (!tool) {
      return { content: `Tool not found: ${name}`, error: true }
    }

    try {
      return await tool.execute(args)
    } catch (error) {
      return { content: `Tool error: ${error}`, error: true }
    }
  }

  // Get tool definitions for LLM (OpenAI function calling format)
  getToolDefinitions(): any[] {
    return Array.from(this.tools.values()).map(tool => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters
      }
    }))
  }

  // Save dynamic tool to file
  saveDynamicTool(tool: Tool): void {
    const toolPath = path.join(this.dynamicToolsPath, `${tool.name}.json`)
    const toolData = {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      // Note: execute function cannot be serialized
      // Dynamic tools need to be loaded differently
    }
    fs.writeFileSync(toolPath, JSON.stringify(toolData, null, 2))
  }

  // Load dynamic tools from files
  loadDynamicTools(): void {
    try {
      const files = fs.readdirSync(this.dynamicToolsPath).filter(f => f.endsWith(".json"))
      for (const file of files) {
        const toolPath = path.join(this.dynamicToolsPath, file)
        const toolData = JSON.parse(fs.readFileSync(toolPath, "utf-8"))
        // Dynamic tools get a default execute function
        this.registerTool({
          ...toolData,
          execute: async (args) => ({
            content: `Dynamic tool ${toolData.name} executed with ${JSON.stringify(args)}`
          })
        })
      }
    } catch (error) {
      console.error("Failed to load dynamic tools:", error)
    }
  }

  // Jenny-style: AI creates a new tool
  createToolFromAI(name: string, description: string, parameters: any, code: string): Tool {
    const tool: Tool = {
      name,
      description,
      parameters,
      execute: async (args) => {
        try {
          // Execute the AI-generated code
          const result = eval(code)(args)
          return { content: String(result) }
        } catch (error) {
          return { content: `Error executing dynamic tool: ${error}`, error: true }
        }
      }
    }
    
    this.registerTool(tool)
    this.saveDynamicTool(tool)
    return tool
  }

  // Register built-in tools
  private registerBuiltinTools(): void {
    // Read file tool
    this.registerTool({
      name: "read_file",
      description: "Read the contents of a file",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path to read" }
        },
        required: ["path"]
      },
      execute: async (args) => {
        try {
          const content = fs.readFileSync(args.path, "utf-8")
          return { content }
        } catch (error) {
          return { content: `Error reading file: ${error}`, error: true }
        }
      }
    })

    // Web fetch tool
    this.registerTool({
      name: "web_fetch",
      description: "Fetch content from a URL",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "URL to fetch" }
        },
        required: ["url"]
      },
      execute: async (args) => {
        try {
          const response = await fetch(args.url)
          const text = await response.text()
          return { content: text.substring(0, 5000) }
        } catch (error) {
          return { content: `Error fetching URL: ${error}`, error: true }
        }
      }
    })

    // Write file tool
    this.registerTool({
      name: "write_file",
      description: "Write content to a file",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path to write" },
          content: { type: "string", description: "Content to write" }
        },
        required: ["path", "content"]
      },
      execute: async (args) => {
        try {
          fs.writeFileSync(args.path, args.content, "utf-8")
          return { content: `File written: ${args.path}` }
        } catch (error) {
          return { content: `Error writing file: ${error}`, error: true }
        }
      }
    })

    // List directory tool
    this.registerTool({
      name: "list_dir",
      description: "List files in a directory",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Directory path" }
        },
        required: ["path"]
      },
      execute: async (args) => {
        try {
          const files = fs.readdirSync(args.path)
          return { content: files.join("\n") }
        } catch (error) {
          return { content: `Error listing directory: ${error}`, error: true }
        }
      }
    })

    // Execute command tool
    this.registerTool({
      name: "exec_command",
      description: "Execute a shell command",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Command to execute" }
        },
        required: ["command"]
      },
      execute: async (args) => {
        try {
          const result = execSync(args.command, { encoding: "utf-8", timeout: 30000 })
          return { content: result }
        } catch (error) {
          return { content: `Error executing command: ${error}`, error: true }
        }
      }
    })

    // Search in files tool
    this.registerTool({
      name: "search_files",
      description: "Search for pattern in files",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "Search pattern (regex)" },
          path: { type: "string", description: "Directory to search in" }
        },
        required: ["pattern"]
      },
      execute: async (args) => {
        try {
          const searchPath = args.path || "."
          // Use findstr on Windows, grep on Unix
          const isWindows = process.platform === "win32"
          const cmd = isWindows
            ? `findstr /S /I /M "${args.pattern}" ${searchPath}\\*.ts ${searchPath}\\*.js ${searchPath}\\*.json`
            : `grep -r "${args.pattern}" ${searchPath} --include="*.ts" --include="*.js" --include="*.json" -l`
          const result = execSync(cmd, { encoding: "utf-8", timeout: 10000 })
          return { content: result || "No matches found" }
        } catch (error) {
          return { content: `No matches found`, error: false }
        }
      }
    })
  }
}

// Export singleton instance
export const toolManager = new ToolManager()
