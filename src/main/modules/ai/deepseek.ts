import { AppError } from '../../errors'
import type { ChatMessage } from './prompt'

export interface ChatRequest {
  apiKey: string
  baseUrl: string
  model: string
  messages: ChatMessage[]
  maxTokens: number
  timeoutMs: number
  jsonMode: boolean
}

export interface ChatResponse {
  content: string
  model: string | null
}

export interface LlmProvider {
  chat(request: ChatRequest): Promise<ChatResponse>
  stream?(request: ChatRequest, onDelta: (delta: string) => void, signal?: AbortSignal): Promise<ChatResponse>
  listModels(request: {
    apiKey: string
    baseUrl: string
    timeoutMs: number
  }): Promise<string[]>
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

function sanitize(message: string): string {
  return message
    .replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240)
}

export class DeepSeekClient implements LlmProvider {
  constructor(private readonly fetchImpl: FetchLike = globalThis.fetch.bind(globalThis)) {}

  async listModels(request: {
    apiKey: string
    baseUrl: string
    timeoutMs: number
  }): Promise<string[]> {
    const response = await this.request(
      `${request.baseUrl}/models`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${request.apiKey}`,
          Accept: 'application/json'
        }
      },
      request.timeoutMs
    )
    const payload = (await this.safeJson(response)) as {
      data?: Array<{ id?: unknown }>
    } | null
    if (!payload || !Array.isArray(payload.data)) {
      throw new AppError('AI_UPSTREAM', '模型列表的返回格式无法识别，请确认 Base URL 指向 DeepSeek 兼容接口。')
    }
    return payload.data
      .map((entry) => (typeof entry?.id === 'string' ? entry.id : ''))
      .filter((id) => id.length > 0)
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const body: Record<string, unknown> = {
      model: request.model,
      messages: request.messages,
      max_tokens: request.maxTokens,
      temperature: 0.6,
      stream: false
    }
    if (request.jsonMode) body.response_format = { type: 'json_object' }

    const response = await this.request(
      `${request.baseUrl}/chat/completions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${request.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(body)
      },
      request.timeoutMs
    )
    const payload = (await this.safeJson(response)) as {
      model?: unknown
      choices?: Array<{ message?: { content?: unknown } }>
    } | null
    const content = payload?.choices?.[0]?.message?.content
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new AppError('AI_INVALID_RESPONSE', '模型没有返回可用的内容，请重试一次。')
    }
    return {
      content,
      model: typeof payload?.model === 'string' ? payload.model : null
    }
  }

  /**
   * OpenAI-compatible SSE streaming. Resolves with the accumulated text and
   * reports AI_ABORTED when the caller cancels (so partial output can be kept).
   */
  async stream(
    request: ChatRequest,
    onDelta: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<ChatResponse> {
    if (signal?.aborted) throw new AppError('AI_ABORTED', '已停止生成。')
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, request.timeoutMs)
    const onAbort = (): void => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    let response: Response
    try {
      response = await this.fetchImpl(`${request.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${request.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream'
        },
        body: JSON.stringify({
          model: request.model,
          messages: request.messages,
          max_tokens: request.maxTokens,
          temperature: 0.6,
          stream: true
        }),
        signal: controller.signal
      })
    } catch (error) {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) throw new AppError('AI_ABORTED', '已停止生成。')
      if (timedOut || (error as { name?: string } | null)?.name === 'AbortError') {
        throw new AppError('AI_TIMEOUT', '请求 DeepSeek 超时了，请检查网络后重试。')
      }
      throw new AppError('AI_NETWORK', '无法连接到 DeepSeek，请检查网络连接或 Base URL。')
    }
    if (!response.ok) {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      throw await this.mapHttpError(response)
    }
    if (!response.body) {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      throw new AppError('AI_UPSTREAM', 'DeepSeek 没有返回流式响应，请重试一次。')
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let content = ''
    let model: string | null = null
    let done = false
    try {
      while (!done) {
        const chunk = await reader.read()
        if (chunk.done) break
        buffer += decoder.decode(chunk.value, { stream: true })
        const lines = buffer.split(/\r?\n/)
        buffer = lines.pop() ?? ''
        for (const rawLine of lines) {
          const line = rawLine.trim()
          if (!line.startsWith('data:')) continue
          const data = line.slice(5).trim()
          if (data === '[DONE]') {
            done = true
            break
          }
          try {
            const payload = JSON.parse(data) as {
              model?: unknown
              choices?: Array<{ delta?: { content?: unknown } }>
            }
            if (typeof payload.model === 'string') model = payload.model
            const delta = payload.choices?.[0]?.delta?.content
            if (typeof delta === 'string' && delta.length > 0) {
              content += delta
              onDelta(delta)
            }
          } catch {
            // Ignore keep-alive or malformed SSE frames; a fully empty stream is reported below.
          }
        }
      }
    } catch (error) {
      if (signal?.aborted) throw new AppError('AI_ABORTED', '已停止生成。')
      if (timedOut) throw new AppError('AI_TIMEOUT', '请求 DeepSeek 超时了，请检查网络后重试。')
      throw new AppError('AI_UPSTREAM', 'DeepSeek 的流式响应中断了，请重试一次。')
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      try {
        await reader.cancel()
      } catch {
        // stream already closed
      }
    }
    if (content.trim().length === 0) {
      throw new AppError('AI_INVALID_RESPONSE', '模型没有返回可用的内容，请重试一次。')
    }
    return { content, model }
  }

  private async request(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let response: Response
    try {
      response = await this.fetchImpl(url, { ...init, signal: controller.signal })
    } catch (error) {
      const name = (error as { name?: string } | null)?.name
      if (name === 'AbortError' || controller.signal.aborted) {
        throw new AppError('AI_TIMEOUT', '请求 DeepSeek 超时了，请检查网络后重试。')
      }
      throw new AppError('AI_NETWORK', '无法连接到 DeepSeek，请检查网络连接或 Base URL。')
    } finally {
      clearTimeout(timer)
    }

    if (!response.ok) {
      throw await this.mapHttpError(response)
    }
    return response
  }

  private async safeJson(response: Response): Promise<unknown> {
    try {
      return await response.json()
    } catch {
      throw new AppError('AI_UPSTREAM', 'DeepSeek 返回了无法解析的响应，请稍后重试。')
    }
  }

  private async mapHttpError(response: Response): Promise<AppError> {
    let detail = ''
    try {
      const text = await response.text()
      if (text) {
        try {
          const parsed = JSON.parse(text) as { error?: { message?: unknown }; message?: unknown }
          const raw = parsed.error?.message ?? parsed.message
          if (typeof raw === 'string') detail = sanitize(raw)
        } catch {
          detail = sanitize(text)
        }
      }
    } catch {
      // ignore unreadable error bodies
    }

    const status = response.status
    if (status === 401 || status === 403) {
      return new AppError('AI_AUTH', 'API Key 无效、已失效或没有权限，请到设置里检查密钥。')
    }
    if (status === 402) {
      return new AppError('AI_BALANCE', 'DeepSeek 账户余额不足，请充值或更换 API Key。')
    }
    if (status === 429) {
      return new AppError('AI_RATE_LIMIT', '请求过于频繁或额度受限，请稍等片刻再试。')
    }
    if (status === 404) {
      return new AppError('AI_UPSTREAM', '接口地址不存在（404），请检查设置里的 Base URL。')
    }
    if (status >= 500) {
      return new AppError('AI_UPSTREAM', `DeepSeek 服务暂时不可用（HTTP ${status}），请稍后重试。`)
    }
    return new AppError(
      'AI_UPSTREAM',
      `DeepSeek 拒绝了这次请求（HTTP ${status}）${detail ? `：${detail}` : '。请检查模型名称与设置。'}`
    )
  }
}
