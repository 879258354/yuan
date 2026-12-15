// 元 Plugin System - Basic plugin architecture

import * as fs from "fs"
import * as path from "path"

// Plugin Interface
export interface Plugin {
  name: string
  version: string
  description: string
  author?: string
  enabled: boolean
  commands: PluginCommand[]
  hooks: PluginHook[]
}

// Plugin Command
export interface PluginCommand {
  name: string
  description: string
  execute: (args: string[]) => Promise<string>
}

// Plugin Hook
export interface PluginHook {
  event: string
  handler: (data: any) => Promise<void>
}

// Plugin Manager
export class PluginManager {
  private plugins: Map<string, Plugin> = new Map()
  private pluginsPath: string
  private hooks: Map<string, ((data: any) => Promise<void>)[]> = new Map()

  constructor(pluginsPath: string = "./plugins") {
    this.pluginsPath = pluginsPath
    this.ensurePluginsPath()
  }

  private ensurePluginsPath(): void {
    try {
      if (!fs.existsSync(this.pluginsPath)) {
        fs.mkdirSync(this.pluginsPath, { recursive: true })
      }
    } catch (error) {
      console.error("Failed to create plugins path:", error)
    }
  }

  // Load all plugins
  loadPlugins(): void {
    try {
      const files = fs.readdirSync(this.pluginsPath).filter(f => f.endsWith(".json"))
      for (const file of files) {
        const pluginPath = path.join(this.pluginsPath, file)
        const pluginData = JSON.parse(fs.readFileSync(pluginPath, "utf-8"))
        this.registerPlugin(pluginData)
      }
    } catch (error) {
      console.error("Failed to load plugins:", error)
    }
  }

  // Register a plugin
  registerPlugin(plugin: Plugin): void {
    this.plugins.set(plugin.name, plugin)
    
    // Register hooks
    for (const hook of plugin.hooks) {
      if (!this.hooks.has(hook.event)) {
        this.hooks.set(hook.event, [])
      }
      this.hooks.get(hook.event)!.push(hook.handler)
    }
  }

  // Unregister a plugin
  unregisterPlugin(name: string): boolean {
    const plugin = this.plugins.get(name)
    if (!plugin) return false

    // Remove hooks
    for (const hook of plugin.hooks) {
      const handlers = this.hooks.get(hook.event)
      if (handlers) {
        const index = handlers.indexOf(hook.handler)
        if (index > -1) {
          handlers.splice(index, 1)
        }
      }
    }

    this.plugins.delete(name)
    return true
  }

  // Get plugin
  getPlugin(name: string): Plugin | undefined {
    return this.plugins.get(name)
  }

  // List all plugins
  listPlugins(): Plugin[] {
    return Array.from(this.plugins.values())
  }

  // Enable/disable plugin
  togglePlugin(name: string, enabled: boolean): boolean {
    const plugin = this.plugins.get(name)
    if (!plugin) return false
    plugin.enabled = enabled
    return true
  }

  // Execute plugin command
  async executeCommand(commandName: string, args: string[]): Promise<string | null> {
    for (const plugin of this.plugins.values()) {
      if (!plugin.enabled) continue
      
      const command = plugin.commands.find(c => c.name === commandName)
      if (command) {
        return await command.execute(args)
      }
    }
    return null
  }

  // Execute all hooks for an event
  async executeHooks(event: string, data: any): Promise<void> {
    const handlers = this.hooks.get(event)
    if (!handlers) return

    for (const handler of handlers) {
      try {
        await handler(data)
      } catch (error) {
        console.error(`Hook error for event ${event}:`, error)
      }
    }
  }

  // Get all available commands
  getAvailableCommands(): { plugin: string; command: PluginCommand }[] {
    const commands: { plugin: string; command: PluginCommand }[] = []
    
    for (const plugin of this.plugins.values()) {
      if (!plugin.enabled) continue
      
      for (const command of plugin.commands) {
        commands.push({ plugin: plugin.name, command })
      }
    }
    
    return commands
  }
}

// Export singleton instance
export const pluginManager = new PluginManager()
