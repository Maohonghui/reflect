import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { DEEPSEEK_DEFAULTS, LOCAL_REPORT_MODEL } from '@shared/constants'
import {
  aiReportContentSchema,
  type GenerateReportInput,
  type SaveAiSettingsInput
} from '@shared/contracts'
import type {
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
}
