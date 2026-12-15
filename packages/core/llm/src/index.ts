// 元 LLM Core - Unified Multi-Provider LLM API
// Based on Pi's @earendil-works/pi-ai

// Provider Types
export type ProviderName = "openai" | "anthropic" | "google" | "deepseek" | "ollama" | string

// Model Info
export interface ModelInfo {
  id: string
  name: string
  provider: ProviderName
  maxTokens?: number
  supportsTools?: boolean
  supportsStreaming?: boolean
}

// Chat Message
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }

export interface ChatMessage {
  role: "user" | "assistant" | "system" | "tool"
  // 多模态：字符串，或 [{type:"text"},{type:"image_url"}] 这类内容块
  content: string | null | ContentPart[]
  toolCalls?: any[]
  toolCallId?: string
}

// Stream Response
export interface StreamResponse {
  content: string
  toolCalls?: any[]
}

// Provider Interface
export interface LLMProvider {
  name: ProviderName
  models: ModelInfo[]
  
  // Check if provider is configured
  isConfigured(): boolean
  
  // Stream chat completion
  streamChat(
    model: string,
    messages: ChatMessage[],
    tools?: any[],
    temperature?: number,
    signal?: AbortSignal
  ): AsyncGenerator<{ type: "text" | "tool_call" | "reasoning"; data: any }>
  
  // Simple chat (non-streaming)
  chat(
    model: string,
    messages: ChatMessage[],
    tools?: any[],
    temperature?: number
  ): Promise<StreamResponse>
}

// Provider Registry
export class ProviderRegistry {
  private providers: Map<ProviderName, LLMProvider> = new Map()
  
  // Register a provider
  register(provider: LLMProvider): void {
    this.providers.set(provider.name, provider)
  }
  
  // Get a provider
  getProvider(name: ProviderName): LLMProvider | undefined {
    return this.providers.get(name)
  }
  
  // List all providers
  listProviders(): LLMProvider[] {
    return Array.from(this.providers.values())
  }
  
  // List all configured providers
  listConfigured(): LLMProvider[] {
    return this.listProviders().filter(p => p.isConfigured())
  }
  
  // Get all models from all providers
  getAllModels(): ModelInfo[] {
    const models: ModelInfo[] = []
    for (const provider of this.providers.values()) {
      models.push(...provider.models)
    }
    return models
  }
  
  // Get model by provider and id
  getModel(provider: ProviderName, modelId: string): ModelInfo | undefined {
    const p = this.providers.get(provider)
    return p?.models.find(m => m.id === modelId)
  }
}

// Export singleton registry
export const registry = new ProviderRegistry()

// Re-export providers
export { OpenAIProvider } from "./providers/openai"
export { AnthropicProvider } from "./providers/anthropic"
export { OllamaProvider } from "./providers/ollama"

// Export provider interface for implementing custom providers
export type { LLMProvider as Provider }
