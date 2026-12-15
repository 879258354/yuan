// Ollama Provider - Supports local Ollama models
import { LLMProvider, ChatMessage, StreamResponse, ModelInfo, ProviderName } from "../index"

export class OllamaProvider implements LLMProvider {
  name: ProviderName = "ollama"
  
  models: ModelInfo[] = [
    { id: "llama3.1", name: "Llama 3.1", provider: "ollama", supportsTools: true, supportsStreaming: true },
    { id: "llama3", name: "Llama 3", provider: "ollama", supportsTools: false, supportsStreaming: true },
    { id: "mistral", name: "Mistral", provider: "ollama", supportsTools: false, supportsStreaming: true },
    { id: "codellama", name: "CodeLlama", provider: "ollama", supportsTools: false, supportsStreaming: true },
    { id: "phi3", name: "Phi-3", provider: "ollama", supportsTools: false, supportsStreaming: true },
  ]
  
  private baseURL?: string
  
  constructor(baseURL?: string) {
    this.baseURL = baseURL || process.env.OLLAMA_BASE_URL || "http://localhost:11434"
  }
  
  isConfigured(): boolean {
    // Ollama is always considered configured if accessible
    return true
  }
  
  async *streamChat(
    model: string,
    messages: ChatMessage[],
    tools?: any[],
    temperature?: number
  ): AsyncGenerator<{ type: "text" | "tool_call"; data: any }> {
    const response = await fetch(`${this.baseURL}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: messages.map(m => ({
          role: m.role,
          content: m.content || "",
        })),
        tools: tools?.length ? tools : undefined,
        temperature: temperature,
        stream: true,
      }),
    })
    
    if (!response.ok) {
      throw new Error(`Ollama API error: ${response.statusText}`)
    }
    
    const reader = response.body?.getReader()
    if (!reader) throw new Error("No response body")
    
    const decoder = new TextDecoder()
    let buffer = ""
    
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() || ""
      
      for (const line of lines) {
        if (!line.trim()) continue
        
        try {
          const parsed = JSON.parse(line)
          
          if (parsed.message?.content) {
            yield { type: "text", data: parsed.message.content }
          }
          
          if (parsed.message?.tool_calls) {
            for (const tc of parsed.message.tool_calls) {
              yield { type: "tool_call", data: tc }
            }
          }
        } catch (e) {
          // Skip invalid JSON
        }
      }
    }
  }
  
  async chat(
    model: string,
    messages: ChatMessage[],
    tools?: any[],
    temperature?: number
  ): Promise<StreamResponse> {
    let content = ""
    
    for await (const event of this.streamChat(model, messages, tools, temperature)) {
      if (event.type === "text") {
        content += event.data
      }
    }
    
    return { content }
  }
}

export default OllamaProvider
