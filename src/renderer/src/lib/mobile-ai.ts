import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core'
import type { ChatTurn } from '@shared/ai-chat'
import { extractChatContent, mapAiHttpError } from '@shared/ai-chat'
import { aiReportContentSchema, baseUrlSchema, saveAiSettingsInputSchema } from '@shared/contracts'
import type { SaveAiSettingsInput } from '@shared/contracts'
import { DEEPSEEK_DEFAULTS } from '@shared/constants'
import type { ReportChatMessage } from '@shared/report-prompt'
import { buildRepairMessages, buildReportMessages } from '@shared/report-prompt'
import type { AiReportContent, AiSettingsPublic, AiSnapshot, AiTestResult, ErrorCode } from '@shared/types'

/**
 * Mobile-only DeepSeek integration.
 *
 * The API key never enters MobileDb, localStorage or the plaintext sync file.
 * On Android it is encrypted with an AES-GCM key held by Android Keystore and
 * the ciphertext lives in the app's private SharedPreferences. If the secure
 * store is unavailable the key is kept only in memory for this session and the
 * settings warning explains that it will be forgotten on exit.
 */

interface SecureKeyPlugin {
  isAvailable(): Promise<{ available: boolean }>
  get(): Promise<{ value: string | null }>
  set(options: { value: string }): Promise<{ saved: boolean }>
  remove(): Promise<void>
}

const SecureKey = registerPlugin<SecureKeyPlugin>('SecureKey')
const CONFIG_KEY = 'reflect.mobile.ai.config.v1'
const CHAT_TIMEOUT_MS = 90_000
const REPORT_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = 15_000

interface MobileAiConfig {
  baseUrl: string
  model: string
}

export class MobileAiError extends Error {
  readonly code: ErrorCode
  readonly details?: unknown

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message)
    this.name = 'MobileAiError'
    this.code = code
    this.details = details
  }
}

let loaded = false
let loadPromise: Promise<void> | null = null
let currentKey: string | null = null
let persisted = false
let keystoreAvailable = false
let decryptFailed = false

function isNative(): boolean {
  return Capacitor.isNativePlatform()
}

function readConfig(): MobileAiConfig {
  const fallback: MobileAiConfig = { baseUrl: DEEPSEEK_DEFAULTS.baseUrl, model: DEEPSEEK_DEFAULTS.model }
  try {
    if (typeof localStorage === 'undefined') return fallback
    const raw = localStorage.getItem(CONFIG_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as { baseUrl?: unknown; model?: unknown }
    const baseUrlResult = typeof parsed.baseUrl === 'string' ? baseUrlSchema.safeParse(parsed.baseUrl) : null
    const baseUrl = baseUrlResult?.success ? baseUrlResult.data : fallback.baseUrl
    const model =
      typeof parsed.model === 'string' && parsed.model.trim().length > 0 && parsed.model.trim().length <= 100
        ? parsed.model.trim()
        : fallback.model
    return { baseUrl, model }
  } catch {
    return fallback
  }
}

function writeConfig(config: MobileAiConfig): void {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config))
  } catch {
    // Non-sensitive preferences only. A storage failure simply means defaults
    // or the previous config remain in use for the next launch.
  }
}

async function ensureLoaded(): Promise<void> {
  if (loaded) return
  if (!loadPromise) {
    loadPromise = (async () => {
      if (isNative()) {
        try {
          const availability = await SecureKey.isAvailable()
          keystoreAvailable = Boolean(availability?.available)
          if (keystoreAvailable) {
            try {
              const stored = await SecureKey.get()
              const value = typeof stored?.value === 'string' ? stored.value.trim() : ''
              currentKey = value || null
              persisted = Boolean(currentKey)
            } catch {
              decryptFailed = Boolean(currentKey) || false
              persisted = false
            }
          }
        } catch {
          keystoreAvailable = false
        }
      }
      loaded = true
    })()
  }
  await loadPromise
}

function buildSettings(): AiSettingsPublic {
  const config = readConfig()
  const native = isNative()
  const hasKey = Boolean(currentKey)
  let warning: string | null = null
  if (!hasKey) {
    if (native) {
      if (decryptFailed) {
        warning = '之前保存在安全存储中的 API Key 无法解密，请重新填写。'
      } else if (!keystoreAvailable) {
        warning = '当前设备无法使用 Android Keystore 安全保存 API Key；如果填写，它只保留在本次会话，退出应用后需要重新填写。'
      }
    } else {
      warning = '浏览器预览环境无法访问 Android Keystore，也不能发起原生 HTTP 请求；填写的 Key 只保留在本次会话，安装 APK 后才能直接调用 DeepSeek。'
    }
  } else if (!persisted) {
    warning = native
      ? 'API Key 未能写入 Android Keystore，只保留在本次会话；退出应用后需要重新填写。'
      : 'API Key 只保留在本次页面会话，不写入浏览器存储；安装 APK 后由 Android Keystore 安全保存。'
  }
  return {
    configured: hasKey,
    source: hasKey ? 'local' : null,
    keyHint: hasKey && currentKey ? `••••${currentKey.length > 4 ? currentKey.slice(-4) : ''}` : null,
    baseUrl: config.baseUrl,
    model: config.model,
    encryptionAvailable: native && keystoreAvailable,
    persisted: hasKey && persisted,
    warning
  }
}

export async function getMobileAiSettings(): Promise<AiSettingsPublic> {
  await ensureLoaded()
  return buildSettings()
}

export async function saveMobileAiSettings(input: SaveAiSettingsInput): Promise<AiSettingsPublic> {
  await ensureLoaded()
  const parsed = saveAiSettingsInputSchema.parse(input)
  const config = readConfig()
  if (parsed.baseUrl !== undefined) config.baseUrl = parsed.baseUrl
  if (parsed.model !== undefined) config.model = parsed.model
  writeConfig(config)
  if (parsed.apiKey !== undefined) {
    const key = parsed.apiKey.trim()
    currentKey = key
    decryptFailed = false
    persisted = false
    if (isNative()) {
      try {
        if (!keystoreAvailable) {
          const availability = await SecureKey.isAvailable()
          keystoreAvailable = Boolean(availability?.available)
        }
        if (!keystoreAvailable) throw new Error('安全存储不可用')
        await SecureKey.set({ value: key })
        persisted = true
      } catch {
        // Keep the key only for this session and let buildSettings() surface
        // the honest warning. Never fall back to localStorage.
        persisted = false
      }
    }
  }
  return buildSettings()
}

export async function clearMobileAiKey(): Promise<AiSettingsPublic> {
  await ensureLoaded()
  if (isNative() && keystoreAvailable) {
    try {
      await SecureKey.remove()
    } catch {
      throw new MobileAiError('INTERNAL', '清除安全存储中的 API Key 失败，请再试一次。')
    }
  }
  currentKey = null
  persisted = false
  decryptFailed = false
  return buildSettings()
}

async function resolveKey(): Promise<string> {
  await ensureLoaded()
  if (!currentKey) {
    throw new MobileAiError('AI_NOT_CONFIGURED', '还没有配置 DeepSeek API Key。请在「AI 复盘」页的连接设置中填写你的 Key。')
  }
  return currentKey
}

function errorDetail(data: unknown): string {
  if (typeof data === 'string') return data.replace(/\s+/g, ' ').trim().slice(0, 180)
  if (data && typeof data === 'object') {
    const record = data as { error?: { message?: unknown }; message?: unknown }
    if (typeof record.error?.message === 'string') return record.error.message.slice(0, 180)
    if (typeof record.message === 'string') return record.message.slice(0, 180)
  }
  return ''
}

interface DeepSeekResult {
  content: string
  model: string
}

async function nativeCompletion(
  messages: Array<ChatTurn | ReportChatMessage>,
  options: { maxTokens: number; timeoutMs: number; jsonMode?: boolean }
): Promise<DeepSeekResult> {
  const key = await resolveKey()
  if (!isNative()) {
    throw new MobileAiError(
      'AI_UPSTREAM',
      '浏览器预览环境不能直接请求 DeepSeek；请安装 APK 后使用，或改用本地规则。'
    )
  }
  const config = readConfig()
  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    max_tokens: options.maxTokens,
    temperature: 0.6,
    stream: false
  }
  if (options.jsonMode) body.response_format = { type: 'json_object' }
  let response: { status: number; data: unknown }
  try {
    response = await CapacitorHttp.request({
      url: `${config.baseUrl}/chat/completions`,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json'
      },
      data: body,
      connectTimeout: 15_000,
      readTimeout: options.timeoutMs,
      responseType: 'json'
    })
  } catch (error) {
    const reason = error instanceof Error && error.message ? error.message.slice(0, 120) : '网络请求失败'
    throw new MobileAiError('AI_UPSTREAM', `无法连接 DeepSeek：${reason}。请检查网络和 Base URL 后重试。`)
  }
  let data = response.data
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data) as unknown
    } catch {
      // Keep the raw string for error details.
    }
  }
  if (response.status < 200 || response.status >= 300) {
    const detail = errorDetail(data)
    const mapped = mapAiHttpError(response.status, detail)
    throw new MobileAiError(mapped.code, mapped.message)
  }
  const content = extractChatContent(data)
  if (!content) {
    throw new MobileAiError('AI_INVALID_RESPONSE', 'DeepSeek 没有返回可用的内容，请重试一次。')
  }
  const model =
    data && typeof data === 'object' && typeof (data as { model?: unknown }).model === 'string'
      ? String((data as { model: string }).model)
      : config.model
  return { content: content.trim(), model }
}

export async function testMobileAiConnection(): Promise<AiTestResult> {
  await resolveKey()
  const startedAt = Date.now()
  const result = await nativeCompletion(
    [
      { role: 'system', content: '你是连通性测试助手。' },
      { role: 'user', content: '请只回复 OK。' }
    ],
    { maxTokens: 8, timeoutMs: TEST_TIMEOUT_MS }
  )
  return { latencyMs: Date.now() - startedAt, models: [result.model] }
}

/**
 * Mobile replies are returned in full (CapacitorHttp does not expose a stable
 * streaming API). The caller emits one delta so desktop/mobile UI can share
 * the same rendering path.
 */
export async function mobileDeepSeekChat(turns: ChatTurn[]): Promise<DeepSeekResult> {
  return nativeCompletion(turns, { maxTokens: 1600, timeoutMs: CHAT_TIMEOUT_MS })
}

function parseReportContent(raw: string): { ok: true; content: AiReportContent } | { ok: false; problems: string[] } {
  let text = raw.trim()
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fence?.[1]) text = fence[1].trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, problems: ['输出不是合法的 JSON 对象'] }
  }
  const checked = aiReportContentSchema.safeParse(parsed)
  if (checked.success) return { ok: true, content: checked.data }
  return {
    ok: false,
    problems: checked.error.issues.slice(0, 6).map((issue) => `${issue.path.join('.') || 'root'}：${issue.message}`)
  }
}

export async function mobileDeepSeekReport(snapshot: AiSnapshot): Promise<{ content: AiReportContent; model: string }> {
  const first = await nativeCompletion(buildReportMessages(snapshot), {
    maxTokens: 1800,
    timeoutMs: REPORT_TIMEOUT_MS,
    jsonMode: true
  })
  const checked = parseReportContent(first.content)
  if (checked.ok) return { content: checked.content, model: first.model }
  const repaired = await nativeCompletion(buildRepairMessages(snapshot, first.content, checked.problems), {
    maxTokens: 1800,
    timeoutMs: REPORT_TIMEOUT_MS,
    jsonMode: true
  })
  const retried = parseReportContent(repaired.content)
  if (retried.ok) return { content: retried.content, model: repaired.model }
  throw new MobileAiError('AI_INVALID_RESPONSE', 'DeepSeek 返回的复盘格式不符合要求，请重试一次。')
}
