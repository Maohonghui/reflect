import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { DEEPSEEK_DEFAULTS, LIMITS, LOCAL_REPORT_MODEL } from '@shared/constants'
import {
  buildInsightChatTurns,
  generateLocalChatReply,
  LOCAL_CHAT_MODEL,
  titleFromMessage
} from '@shared/ai-chat'
import {
  aiReportContentSchema,
  type GenerateReportInput,
  type RenameConversationInput,
  type SendChatInput,
  type SaveAiSettingsInput
} from '@shared/contracts'
import type {
  AiChatMessage,
  AiChatReply,
  AiConversation,
  AiConversationDetail,
  AiConversationSummary,
  AiReport,
  AiReportContent,
  AiReportSummary,
  AiSettingsPublic,
  AiSnapshot,
  AiTestResult
} from '@shared/types'
import { generateLocalReportContent } from '@shared/local-report'
import { AppError } from '../../errors'
import type { SecretStore } from '../../security/secret-store'
import { AnalyticsService } from '../analytics'
import { CommitmentService } from '../commitments'
import type { SettingsStore } from '../settings-store'
import { recordTombstone } from '../sync/tombstones'
import type { LlmProvider } from './deepseek'
import { buildRepairMessages, buildReportMessages, buildSnapshot } from './prompt'

const KEY_ENCRYPTED = 'ai.apiKeyEnc'
const KEY_BASE_URL = 'ai.baseUrl'
const KEY_MODEL = 'ai.model'
const CHAT_TIMEOUT_MS = 45_000
const TEST_TIMEOUT_MS = 15_000
const MAX_TOKENS = 1800
const CHAT_MAX_TOKENS = 1600
const CHAT_STREAM_TIMEOUT_MS = 90_000

export interface AiEnvironment {
  apiKey?: string
  baseUrl?: string
  model?: string
}

interface ReportRow {
  id: string
  start_date: string
  end_date: string
  model: string
  include_commitments: number
  snapshot_json: string
  content_json: string
  created_at: number
}

interface ConversationRow {
  id: string
  title: string
  context_insight_ids_json: string
  model: string | null
  created_at: number
  updated_at: number
}

interface ChatMessageRow {
  id: string
  conversation_id: string
  role: 'user' | 'assistant'
  content: string
  model: string | null
  created_at: number
  updated_at: number
}

export function stripCodeFence(raw: string): string {
  let text = raw.trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text)
  if (fenced) text = (fenced[1] ?? '').trim()
  if (!text.startsWith('{')) {
    const first = text.indexOf('{')
    const last = text.lastIndexOf('}')
    if (first >= 0 && last > first) text = text.slice(first, last + 1)
  }
  return text
}

export function parseReportContent(
  raw: string
): { ok: true; content: AiReportContent } | { ok: false; problems: string[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(stripCodeFence(raw))
  } catch {
    return { ok: false, problems: ['输出不是合法的 JSON'] }
  }
  const result = aiReportContentSchema.safeParse(parsed)
  if (!result.success) {
    return {
      ok: false,
      problems: result.error.issues.map((issue) => {
        const path = issue.path.join('.') || '输出'
        return `${path}: ${issue.message}`
      })
    }
  }
  return { ok: true, content: result.data }
}

export class AiService {
  private sessionKey: string | null = null
  private readonly activeStreams = new Map<string, AbortController>()

  constructor(
    private readonly db: DatabaseSync,
    private readonly store: SettingsStore,
    private readonly secretStore: SecretStore,
    private readonly provider: LlmProvider,
    private readonly analytics: AnalyticsService,
    private readonly commitments: CommitmentService,
    private readonly env: AiEnvironment = {},
    private readonly now: () => number = Date.now,
    private readonly timezone: string = Intl.DateTimeFormat().resolvedOptions().timeZone
  ) {}

  getSettings(): AiSettingsPublic {
    const encryptionAvailable = this.secretStore.isAvailable()
    const envKey = this.env.apiKey?.trim() || undefined
    const encrypted = this.store.get(KEY_ENCRYPTED)
    let encryptedKey: string | undefined
    let decryptFailed = false
    if (encrypted && encryptionAvailable) {
      try {
        encryptedKey = this.secretStore.decryptString(encrypted)
      } catch {
        decryptFailed = true
      }
    }
    const localKey = encryptedKey || this.sessionKey || undefined
    const effectiveKey = envKey || localKey
    const source = envKey ? 'env' : localKey ? 'local' : null
    const persisted = Boolean(envKey || (encryptedKey && !this.sessionKey))

    let warning: string | null = null
    if (!encryptionAvailable && this.sessionKey) {
      warning = '系统安全存储不可用，API Key 只保留到本次退出，重启后需要重新填写。'
    } else if (!encryptionAvailable && encrypted) {
      warning = '系统安全存储暂不可用，无法读取之前保存的 API Key，请重新填写。'
    } else if (decryptFailed) {
      warning = '本地保存的 API Key 无法解密，请重新填写。'
    }

    return {
      configured: Boolean(effectiveKey),
      source,
      keyHint: effectiveKey ? `••••${effectiveKey.length > 4 ? effectiveKey.slice(-4) : ''}` : null,
      baseUrl: this.store.get(KEY_BASE_URL) || this.env.baseUrl?.trim() || DEEPSEEK_DEFAULTS.baseUrl,
      model: this.store.get(KEY_MODEL) || this.env.model?.trim() || DEEPSEEK_DEFAULTS.model,
      encryptionAvailable,
      persisted,
      warning
    }
  }

  saveSettings(input: SaveAiSettingsInput): AiSettingsPublic {
    if (input.baseUrl !== undefined) this.store.set(KEY_BASE_URL, input.baseUrl)
    if (input.model !== undefined) this.store.set(KEY_MODEL, input.model.trim())
    if (input.apiKey !== undefined) {
      const apiKey = input.apiKey.trim()
      if (this.secretStore.isAvailable()) {
        this.store.set(KEY_ENCRYPTED, this.secretStore.encryptString(apiKey))
        this.sessionKey = null
      } else {
        this.sessionKey = apiKey
        this.store.delete(KEY_ENCRYPTED)
      }
    }
    return this.getSettings()
  }

  clearLocalKey(): AiSettingsPublic {
    this.store.delete(KEY_ENCRYPTED)
    this.sessionKey = null
    return this.getSettings()
  }

  async testConnection(): Promise<AiTestResult> {
    const key = this.resolveKey()
    const settings = this.getSettings()
    const startedAt = Date.now()
    const models = await this.provider.listModels({
      apiKey: key,
      baseUrl: settings.baseUrl,
      timeoutMs: TEST_TIMEOUT_MS
    })
    return { latencyMs: Math.max(0, Date.now() - startedAt), models }
  }

  async generateReport(input: GenerateReportInput): Promise<AiReport> {
    const { includeCommitments, snapshot } = this.prepareSnapshot(input)
    const apiKey = this.resolveKey()
    const settings = this.getSettings()

    const first = await this.provider.chat({
      apiKey,
      baseUrl: settings.baseUrl,
      model: settings.model,
      messages: buildReportMessages(snapshot),
      maxTokens: MAX_TOKENS,
      timeoutMs: CHAT_TIMEOUT_MS,
      jsonMode: true
    })
    let parsed = parseReportContent(first.content)
    if (!parsed.ok) {
      const second = await this.provider.chat({
        apiKey,
        baseUrl: settings.baseUrl,
        model: settings.model,
        messages: buildRepairMessages(snapshot, first.content, parsed.problems),
        maxTokens: MAX_TOKENS,
        timeoutMs: CHAT_TIMEOUT_MS,
        jsonMode: true
      })
      parsed = parseReportContent(second.content)
    }
    if (!parsed.ok) {
      throw new AppError(
        'AI_INVALID_RESPONSE',
        '模型返回的内容没有通过格式校验，请重试一次。',
        { problems: parsed.problems }
      )
    }

    return this.insertReport(input, settings.model, includeCommitments, parsed.content, snapshot)
  }

  /** Generate and persist an offline report from local rules only. */
  generateLocalReport(input: GenerateReportInput): AiReport {
    const { includeCommitments, snapshot } = this.prepareSnapshot(input)
    const content = aiReportContentSchema.parse(generateLocalReportContent(snapshot))
    return this.insertReport(input, LOCAL_REPORT_MODEL, includeCommitments, content, snapshot)
  }

  removeReport(id: string): { id: string } {
    const row = this.db.prepare('SELECT id FROM ai_reports WHERE id = ?').get(id)
    if (!row) throw new AppError('NOT_FOUND', '这份复盘报告不存在或已被删除。')
    this.db.prepare('DELETE FROM ai_reports WHERE id = ?').run(id)
    recordTombstone(this.db, 'report', id, this.now())
    return { id }
  }

  private prepareSnapshot(input: GenerateReportInput): {
    includeCommitments: boolean
    snapshot: AiSnapshot
  } {
    const analytics = this.analytics.summary(input)
    if (analytics.recordedMs <= 0 || analytics.byCategory.length === 0) {
      throw new AppError('NO_DATA', '这个时间段还没有已记录的时间，先去记一笔，再回来生成复盘吧。')
    }
    const includeCommitments = input.includeCommitments === true
    const horizons = includeCommitments ? this.commitments.listHorizons() : []
    const commitmentsByHorizon = Object.fromEntries(
      horizons.map((horizon) => [horizon.key, this.commitments.list(horizon.key)])
    )
    const snapshot = buildSnapshot({
      analytics,
      nowMs: this.now(),
      timezone: this.timezone,
      includeCommitments,
      horizons,
      commitmentsByHorizon
    })
    return { includeCommitments, snapshot }
  }

  private insertReport(
    input: GenerateReportInput,
    model: string,
    includeCommitments: boolean,
    content: AiReportContent,
    snapshot: AiSnapshot
  ): AiReport {
    const report: AiReport = {
      id: randomUUID(),
      startDate: input.startDate,
      endDate: input.endDate,
      model,
      includeCommitments,
      content,
      snapshot,
      createdAt: this.now()
    }
    this.db
      .prepare(
        `INSERT INTO ai_reports
           (id, start_date, end_date, model, include_commitments, snapshot_json, content_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        report.id,
        report.startDate,
        report.endDate,
        report.model,
        report.includeCommitments ? 1 : 0,
        JSON.stringify(snapshot),
        JSON.stringify(content),
        report.createdAt
      )
    return report
  }

  listReports(limit = 30): AiReportSummary[] {
    const rows = this.db
      .prepare('SELECT * FROM ai_reports ORDER BY created_at DESC, id ASC LIMIT ?')
      .all(limit) as unknown as ReportRow[]
    const summaries: AiReportSummary[] = []
    for (const row of rows) {
      try {
        const snapshot = JSON.parse(row.snapshot_json) as AiSnapshot
        const content = aiReportContentSchema.parse(JSON.parse(row.content_json))
        summaries.push({
          id: row.id,
          startDate: row.start_date,
          endDate: row.end_date,
          model: row.model,
          includeCommitments: row.include_commitments === 1,
          summary: content.summary,
          coverage: snapshot.coverage,
          recordedHours: snapshot.recordedHours,
          elapsedHours: snapshot.elapsedHours,
          createdAt: row.created_at
        })
      } catch (error) {
        console.error('[reflect] skipped unreadable AI report:', row.id, error)
      }
    }
    return summaries
  }

  getReport(id: string): AiReport {
    const row = this.db.prepare('SELECT * FROM ai_reports WHERE id = ?').get(id) as
      | ReportRow
      | undefined
    if (!row) throw new AppError('NOT_FOUND', '这份复盘报告不存在。')
    let content: AiReportContent
    let snapshot: AiSnapshot
    try {
      content = aiReportContentSchema.parse(JSON.parse(row.content_json))
      snapshot = JSON.parse(row.snapshot_json) as AiSnapshot
    } catch {
      throw new AppError('INTERNAL', '这份复盘报告的数据已损坏，无法读取。')
    }
    return {
      id: row.id,
      startDate: row.start_date,
      endDate: row.end_date,
      model: row.model,
      includeCommitments: row.include_commitments === 1,
      content,
      snapshot,
      createdAt: row.created_at
    }
  }

  private resolveKey(): string {
    const envKey = this.env.apiKey?.trim()
    if (envKey) return envKey
    const encrypted = this.store.get(KEY_ENCRYPTED)
    if (encrypted && this.secretStore.isAvailable()) {
      try {
        const decrypted = this.secretStore.decryptString(encrypted)
        if (decrypted) return decrypted
      } catch {
        if (this.sessionKey) return this.sessionKey
        throw new AppError('AI_NOT_CONFIGURED', '本地保存的 API Key 无法解密，请到设置里重新填写。')
      }
    }
    if (this.sessionKey) return this.sessionKey
    throw new AppError('AI_NOT_CONFIGURED', '还没有配置 DeepSeek API Key，请先到设置里填写。')
  }

  // ── Insight AI chat ────────────────────────────────────────────────────────

  async chat(input: SendChatInput, onDelta: (delta: string) => void): Promise<AiChatReply> {
    const settings = this.getSettings()
    const apiKey = settings.configured ? this.resolveKey() : null
    const engineModel = apiKey ? settings.model : LOCAL_CHAT_MODEL
    const nowMs = this.now()
    let conversation: AiConversation
    let history: AiChatMessage[]
    const regenerate = input.regenerate === true

    if (input.conversationId) {
      conversation = this.getConversation(input.conversationId).conversation
      history = this.getConversation(input.conversationId).messages
      if (regenerate) {
        const last = history[history.length - 1]
        if (!last) throw new AppError('VALIDATION', '这条对话还没有可以重新生成的问题。')
        if (last.role === 'assistant') {
          this.deleteMessageRows([last.id], nowMs)
          history = history.slice(0, -1)
        }
        const lastPrompt = history[history.length - 1]
        if (!lastPrompt || lastPrompt.role !== 'user') {
          throw new AppError('VALIDATION', '没有找到可以重新生成的问题。')
        }
        if (lastPrompt.content.trim() !== input.content.trim()) {
          throw new AppError('VALIDATION', '要重新生成的内容与最后一条提问不一致。')
        }
      } else {
        const userMessage = this.insertMessage(conversation.id, 'user', input.content, null, nowMs)
        history = [...history, userMessage]
      }
    } else {
      if (regenerate) throw new AppError('VALIDATION', '新对话不能直接重新生成。')
      const contextIds = this.validateContextIds(input.contextInsightIds ?? [])
      conversation = this.insertConversation(titleFromMessage(input.content), contextIds, engineModel, nowMs)
      history = [this.insertMessage(conversation.id, 'user', input.content, null, nowMs)]
    }

    const contextIds =
      input.contextInsightIds !== undefined
        ? this.validateContextIds(input.contextInsightIds)
        : conversation.contextInsightIds
    const insightPool = this.commitments.list('insight')
    const insights = contextIds
      .map((id) => insightPool.find((item) => item.id === id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
    const updatedConversation: AiConversation = {
      ...conversation,
      contextInsightIds: contextIds,
      model: engineModel,
      updatedAt: nowMs
    }
    this.db
      .prepare('UPDATE ai_conversations SET context_insight_ids_json = ?, model = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(contextIds), engineModel, nowMs, conversation.id)

    const controller = new AbortController()
    this.activeStreams.set(input.requestId, controller)
    let partial = ''
    let stopped = false
    let model = engineModel
    const handleDelta = (delta: string): void => {
      if (!delta) return
      partial += delta
      onDelta(delta)
    }
    try {
      if (apiKey) {
        const request = {
          apiKey,
          baseUrl: settings.baseUrl,
          model: settings.model,
          messages: buildInsightChatTurns(history, insights),
          maxTokens: CHAT_MAX_TOKENS,
          timeoutMs: CHAT_STREAM_TIMEOUT_MS,
          jsonMode: false
        }
        let result
        if (this.provider.stream) {
          result = await this.provider.stream(request, handleDelta, controller.signal)
        } else {
          result = await this.provider.chat(request)
          handleDelta(result.content)
        }
        model = result.model || settings.model
      } else {
        const reply = generateLocalChatReply({
          content: input.content,
          insights,
          history: history.slice(0, -1).map((item) => ({ role: item.role, content: item.content }))
        })
        handleDelta(reply)
        model = LOCAL_CHAT_MODEL
      }
      if (!partial.trim()) throw new AppError('AI_INVALID_RESPONSE', '模型没有返回可用的内容，请重试一次。')
    } catch (error) {
      if (error instanceof AppError && error.code === 'AI_ABORTED') {
        stopped = true
      } else {
        throw error
      }
    } finally {
      this.activeStreams.delete(input.requestId)
    }
    if (partial.trim().length > 0) {
      const savedAt = Math.max(this.now(), nowMs + 1)
      this.insertMessage(updatedConversation.id, 'assistant', partial.trim(), model, savedAt)
      this.db.prepare('UPDATE ai_conversations SET updated_at = ? WHERE id = ?').run(savedAt, updatedConversation.id)
    }
    return { conversationId: updatedConversation.id, stopped }
  }

  cancelChat(requestId: string): { cancelled: boolean } {
    const controller = this.activeStreams.get(requestId)
    if (!controller) return { cancelled: false }
    controller.abort()
    return { cancelled: true }
  }

  listConversations(limit = 50): AiConversationSummary[] {
    const rows = this.db
      .prepare('SELECT * FROM ai_conversations ORDER BY updated_at DESC, id ASC LIMIT ?')
      .all(limit) as unknown as ConversationRow[]
    return rows.map((row) => {
      const conversation = mapConversation(row)
      const count = this.db
        .prepare('SELECT COUNT(*) AS count FROM ai_chat_messages WHERE conversation_id = ?')
        .get(row.id) as { count: number }
      const latest = this.db
        .prepare('SELECT content FROM ai_chat_messages WHERE conversation_id = ? ORDER BY created_at DESC, id DESC LIMIT 1')
        .get(row.id) as { content: string } | undefined
      const preview = (latest?.content ?? '').replace(/\s+/g, ' ').trim()
      return {
        ...conversation,
        preview: preview.length > 72 ? `${preview.slice(0, 72)}…` : preview,
        messageCount: count.count
      }
    })
  }

  getConversation(id: string): AiConversationDetail {
    const conversation = mapConversation(this.requireConversationRow(id))
    const rows = this.db
      .prepare('SELECT * FROM ai_chat_messages WHERE conversation_id = ? ORDER BY created_at ASC, id ASC')
      .all(id) as unknown as ChatMessageRow[]
    return { conversation, messages: rows.map(mapMessage) }
  }

  renameConversation(input: RenameConversationInput): AiConversation {
    this.requireConversationRow(input.id)
    this.db
      .prepare('UPDATE ai_conversations SET title = ?, updated_at = ? WHERE id = ?')
      .run(input.title, this.now(), input.id)
    return mapConversation(this.requireConversationRow(input.id))
  }

  removeConversation(id: string): { id: string; deletedMessageIds: string[] } {
    this.requireConversationRow(id)
    const nowMs = this.now()
    const rows = this.db
      .prepare('SELECT id FROM ai_chat_messages WHERE conversation_id = ?')
      .all(id) as unknown as Array<{ id: string }>
    const deletedMessageIds = rows.map((row) => row.id)
    for (const messageId of deletedMessageIds) recordTombstone(this.db, 'message', messageId, nowMs)
    this.db.prepare('DELETE FROM ai_conversations WHERE id = ?').run(id)
    recordTombstone(this.db, 'conversation', id, nowMs)
    return { id, deletedMessageIds }
  }

  removeMessage(id: string): { id: string; deletedIds: string[] } {
    const row = this.db.prepare('SELECT * FROM ai_chat_messages WHERE id = ?').get(id) as ChatMessageRow | undefined
    if (!row) throw new AppError('NOT_FOUND', '这条消息不存在或已被删除。')
    const ids = [row.id]
    if (row.role === 'user') {
      const next = this.db
        .prepare(
          `SELECT id FROM ai_chat_messages
           WHERE conversation_id = ? AND role = 'assistant'
             AND (created_at > ? OR (created_at = ? AND id > ?))
           ORDER BY created_at ASC, id ASC LIMIT 1`
        )
        .get(row.conversation_id, row.created_at, row.created_at, row.id) as { id: string } | undefined
      if (next) ids.push(next.id)
    }
    const nowMs = this.now()
    this.deleteMessageRows(ids, nowMs)
    this.db.prepare('UPDATE ai_conversations SET updated_at = ? WHERE id = ?').run(nowMs, row.conversation_id)
    return { id, deletedIds: ids }
  }

  private validateContextIds(ids: string[]): string[] {
    const unique = [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))]
    if (unique.length > LIMITS.chatContextInsights) {
      throw new AppError('VALIDATION', `一次最多引用 ${LIMITS.chatContextInsights} 条 Insight。`)
    }
    if (unique.length === 0) return []
    const insightIds = new Set(this.commitments.list('insight').map((item) => item.id))
    for (const id of unique) {
      if (!insightIds.has(id)) throw new AppError('NOT_FOUND', '引用的 Insight 不存在或已被删除，请重新选择。')
    }
    return unique
  }

  private insertConversation(
    title: string,
    contextInsightIds: string[],
    model: string | null,
    nowMs: number
  ): AiConversation {
    const conversation: AiConversation = {
      id: randomUUID(),
      title,
      contextInsightIds,
      model,
      createdAt: nowMs,
      updatedAt: nowMs
    }
    this.db
      .prepare(
        `INSERT INTO ai_conversations (id, title, context_insight_ids_json, model, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(conversation.id, conversation.title, JSON.stringify(contextInsightIds), model, nowMs, nowMs)
    return conversation
  }

  private insertMessage(
    conversationId: string,
    role: 'user' | 'assistant',
    content: string,
    model: string | null,
    nowMs: number
  ): AiChatMessage {
    const message: AiChatMessage = {
      id: randomUUID(),
      conversationId,
      role,
      content,
      model,
      createdAt: nowMs,
      updatedAt: nowMs
    }
    this.db
      .prepare(
        `INSERT INTO ai_chat_messages (id, conversation_id, role, content, model, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(message.id, conversationId, role, content, model, nowMs, nowMs)
    return message
  }

  private deleteMessageRows(ids: string[], nowMs: number): void {
    for (const id of ids) {
      this.db.prepare('DELETE FROM ai_chat_messages WHERE id = ?').run(id)
      recordTombstone(this.db, 'message', id, nowMs)
    }
  }

  private requireConversationRow(id: string): ConversationRow {
    const row = this.db.prepare('SELECT * FROM ai_conversations WHERE id = ?').get(id) as
      | ConversationRow
      | undefined
    if (!row) throw new AppError('NOT_FOUND', '这条对话不存在或已被删除。')
    return row
  }
}

function parseStringArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function mapConversation(row: ConversationRow): AiConversation {
  return {
    id: row.id,
    title: row.title,
    contextInsightIds: parseStringArray(row.context_insight_ids_json),
    model: row.model,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function mapMessage(row: ChatMessageRow): AiChatMessage {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content,
    model: row.model,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}
