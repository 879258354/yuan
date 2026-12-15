import dotenv from 'dotenv'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

// Load .env from project root
dotenv.config({ path: join(__dirname, '..', '..', '..', '.env') })

import OpenAI from 'openai'
import Anthropic from '@anthropic-ai/sdk'

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string | null
  tool_calls?: any[]
  tool_call_id?: string
}

export interface LLMOptions {
  provider?: 'openai' | 'anthropic';
  model?: string;
  baseURL?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface ToolCall {
  id: string
  name: string
  arguments: Record<string, any>
}

export class LLMProvider {
  private openai: OpenAI | null = null;
  private anthropic: Anthropic | null = null;
  private provider: 'openai' | 'anthropic';
  private model: string;

  constructor(options: LLMOptions = {}) {
    this.provider = options.provider || (process.env.DEFAULT_PROVIDER as 'openai' | 'anthropic') || 'openai';
    this.model = options.model || process.env.DEFAULT_MODEL || 'gpt-4o';

    const baseURL = options.baseURL || process.env.OPENAI_BASE_URL;

    if (this.provider === 'openai' && process.env.OPENAI_API_KEY) {
      this.openai = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY,
        baseURL: baseURL || undefined,
      });
    } else if (this.provider === 'anthropic' && process.env.ANTHROPIC_API_KEY) {
      this.anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    }
  }

  async streamChat(
    messages: ChatMessage[],
    onChunk: (chunk: string) => void,
    tools?: any[]
  ): Promise<{ content: string; toolCalls?: ToolCall[] }> {
    if (this.provider === 'anthropic' && this.anthropic) {
      return this.streamAnthropic(messages, onChunk, tools);
    }
    return this.streamOpenAI(messages, onChunk, tools);
  }

  private async streamOpenAI(
    messages: ChatMessage[],
    onChunk: (chunk: string) => void,
    tools?: any[]
  ): Promise<{ content: string; toolCalls?: ToolCall[] }> {
    if (!this.openai) {
      throw new Error('OpenAI API key not configured');
    }

    const messagesFormatted = messages.map((m) => ({
      role: m.role as 'user' | 'assistant' | 'system' | 'tool',
      content: m.content,
      ...(m.tool_calls && { tool_calls: m.tool_calls }),
      ...(m.tool_call_id && { tool_call_id: m.tool_call_id })
    }))

    const requestParams: any = {
      model: this.model,
      messages: messagesFormatted,
      stream: true,
    }

    if (tools && tools.length > 0) {
      requestParams.tools = tools
      requestParams.tool_choice = "auto"
    }

    const stream = await this.openai.chat.completions.create(requestParams) as any

    let response = '';
    const toolCalls: ToolCall[] = []
    const toolCallMap: Record<number, { id: string; name: string; arguments: string }> = {}

    for await (const chunk of stream) {
      const choice = chunk.choices[0]
      if (!choice) continue

      const delta = choice.delta

      // Handle text content
      if (delta.content) {
        response += delta.content;
        onChunk(delta.content);
      }

      // Handle tool calls
      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const index = tc.index || 0
          if (!toolCallMap[index]) {
            toolCallMap[index] = {
              id: tc.id || `call_${Date.now()}`,
              name: tc.function?.name || '',
              arguments: ''
            }
          }
          if (tc.id) toolCallMap[index].id = tc.id
          if (tc.function?.name) toolCallMap[index].name = tc.function.name
          if (tc.function?.arguments) toolCallMap[index].arguments += tc.function.arguments
        }
      }
    }

    // Convert tool calls
    for (const index of Object.keys(toolCallMap)) {
      const tc = toolCallMap[Number(index)]
      try {
        toolCalls.push({
          id: tc.id,
          name: tc.name,
          arguments: JSON.parse(tc.arguments || '{}')
        })
      } catch (e) {
        console.error('Failed to parse tool call arguments:', e)
      }
    }

    return {
      content: response,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined
    }
  }

  private async streamAnthropic(
    messages: ChatMessage[],
    onChunk: (chunk: string) => void,
    _tools?: any[] // 已知缺口：Anthropic 流式路径尚未接入 tools（streamOpenAI 已支持）
  ): Promise<{ content: string; toolCalls?: ToolCall[] }> {
    if (!this.anthropic) {
      throw new Error('Anthropic API key not configured');
    }

    const messagesFiltered = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content || ''
      }))

    const stream = this.anthropic.messages.stream({
      model: this.model || 'claude-sonnet-4-20250514',
      max_tokens: 4096,
      messages: messagesFiltered,
    });

    let response = '';
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && 'text' in event.delta) {
        response += event.delta.text;
        onChunk(event.delta.text);
      }
    }

    return { content: response }
  }
}
