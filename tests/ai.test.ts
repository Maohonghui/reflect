import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { DEEPSEEK_DEFAULTS } from '@shared/constants'
import { localRangeToMs } from '@shared/date'
import { AppError } from '@main/errors'
import { openDatabase } from '@main/db/connection'
import { AnalyticsService, buildAnalytics } from '@main/modules/analytics'
import { CommitmentService } from '@main/modules/commitments'
import { EntryService } from '@main/modules/entries'
import { SettingsStore } from '@main/modules/settings-store'
import type { SecretStore } from '@main/security/secret-store'
import { AiService, parseReportContent, stripCodeFence, type AiEnvironment } from '@main/modules/ai/ai-service'
import {
  DeepSeekClient,
  type ChatRequest,
  type ChatResponse,
  type LlmProvider
} from '@main/modules/ai/deepseek'
import { buildRepairMessages, buildReportMessages, buildSnapshot } from '@main/modules/ai/prompt'
import type { AiReportContent } from '@shared/types'

const TZ = 'Asia/Shanghai'
const HOUR = 3_600_000

function at(date: string, hour: number, minute = 0): number {
  return localRangeToMs(date, date, TZ).startAt + hour * HOUR + minute * 60_000
}

const REPORT: AiReportContent = {
  summary: '本周已记录 4 小时，主要集中在工作。未记录时间较多，先把它看作尚未命名的留白。',
  observations: [
    { title: '工作占据已记录时间', detail: '已记录的 4 小时里有 3 小时给了工作，节奏比较集中。', evidence: '工作 3 小时，占已记录时间 75%。' },
    { title: '记录仍有不少留白', detail: '本周覆盖率较低，暂时不适合下更多结论。', evidence: '覆盖率 6.3%，未记录 59 小时。' }
  ],
  suggestions: [
    { title: '先补记一段睡眠', action: '明天起床后花一分钟，补上昨晚的睡眠时段。', reason: '睡眠目前没有记录，补上后饼图会更完整。' },
    { title: '给工作设一个收尾', action: '工作结束时记一笔，并写下一个明天的小目标。', reason: '工作已是最清晰的记录块，适合从这里建立节奏。' },
    { title: '保留一段无屏幕时间', action: '今晚挑半小时放下手机，之后按实际情况记录。', reason: '未记录不等于休息，先观察再决定。' }
  ],
  reflectionQuestion: '如果这周只能多记录一件事，你最想先看清哪一段时间？'
}

function makeSecret(options: { available?: boolean; failDecrypt?: boolean } = {}): SecretStore {
  const available = options.available ?? true
  const failDecrypt = options.failDecrypt ?? false
  return {
    isAvailable: () => available,
    encryptString: (plain) => `enc::${Buffer.from(plain, 'utf8').toString('base64')}`,
    decryptString: (payload) => {
      if (failDecrypt) throw new Error('decrypt failed')
      if (!payload.startsWith('enc::')) throw new Error('bad payload')
      return Buffer.from(payload.slice(5), 'base64').toString('utf8')
    }
  }
}

type QueuedResponse = string | Error | ((request: ChatRequest) => ChatResponse)

function makeProvider(queue: QueuedResponse[] = [], models: string[] = ['deepseek-chat', 'deepseek-reasoner']) {
  const chatRequests: ChatRequest[] = []
  const listModelsRequests: Array<{ apiKey: string; baseUrl: string; timeoutMs: number }> = []
  const provider: LlmProvider = {
    async chat(request) {
      chatRequests.push(request)
      const next = queue.shift()
      if (next === undefined) throw new Error('No queued provider response')
      if (next instanceof Error) throw next
      if (typeof next === 'function') return next(request)
      return { content: next, model: 'deepseek-chat' }
    },
    async listModels(request) {
      listModelsRequests.push(request)
      return models
    }
  }
  return { provider, chatRequests, listModelsRequests }
}

let db: DatabaseSync
let store: SettingsStore
let nowMs: number
let analytics: AnalyticsService
let commitments: CommitmentService
let entries: EntryService

beforeEach(() => {
  db = openDatabase(':memory:')
  nowMs = at('2026-12-23', 15)
  store = new SettingsStore(db, () => nowMs)
  analytics = new AnalyticsService(db, TZ, () => nowMs)
  commitments = new CommitmentService(db, () => nowMs)
  entries = new EntryService(db, TZ, () => nowMs)
  entries.create({ categoryId: 'preset-work', startAt: at('2026-12-21', 9), endAt: at('2026-12-21', 12), note: '非常私密的备注内容' })
  entries.create({ categoryId: 'preset-gaming', startAt: at('2026-12-21', 12), endAt: at('2026-12-21', 13), note: '另一条备注' })
})

afterEach(() => {
  if (db) db.close()
})

function createService(
  provider: LlmProvider,
  options: { secret?: SecretStore; env?: AiEnvironment } = {}
): AiService {
  return new AiService(
    db,
    store,
    options.secret ?? makeSecret(),
    provider,
    analytics,
    commitments,
    options.env ?? {},
    () => nowMs,
    TZ
  )
}

function expectCode(fn: () => unknown, code: string): AppError {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    expect((error as AppError).code).toBe(code)
    return error as AppError
  }
  throw new Error('Expected an AppError')
}

async function expectCodeAsync(promise: Promise<unknown>, code: string): Promise<AppError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    expect((error as AppError).code).toBe(code)
    return error as AppError
  }
  throw new Error('Expected an AppError')
}

describe('parseReportContent', () => {
  it('accepts plain JSON, pure fenced JSON and JSON wrapped in prose', () => {
    const plain = parseReportContent(JSON.stringify(REPORT))
    expect(plain.ok).toBe(true)
    expect(stripCodeFence(`\`\`\`json\n${JSON.stringify(REPORT)}\n\`\`\``)).toBe(JSON.stringify(REPORT))
    expect(parseReportContent(`\`\`\`json\n${JSON.stringify(REPORT)}\n\`\`\``).ok).toBe(true)
    expect(parseReportContent(`这是我的复盘：\n\`\`\`json\n${JSON.stringify(REPORT)}\n\`\`\`\n希望有帮助`).ok).toBe(true)
    expect(stripCodeFence('  { "a": 1 }  ')).toBe('{ "a": 1 }')
    expect(stripCodeFence('prefix { "a": 1 } suffix')).toBe('{ "a": 1 }')
  })

  it('reports invalid JSON and schema violations with paths', () => {
    expect(parseReportContent('not json')).toEqual({ ok: false, problems: ['输出不是合法的 JSON'] })
    const bad = parseReportContent(JSON.stringify({ ...REPORT, summary: '', observations: [] }))
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.problems.some((problem) => problem.startsWith('summary:'))).toBe(true)
      expect(bad.problems.some((problem) => problem.startsWith('observations:'))).toBe(true)
    }
    const missing = parseReportContent(JSON.stringify({ summary: '只有摘要' }))
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.problems.length).toBeGreaterThan(2)
    // Unknown extra fields are stripped by the schema and do not fail validation.
    const extra = parseReportContent(JSON.stringify({ ...REPORT, unexpected: 'ignored' }))
    expect(extra.ok).toBe(true)
  })

  it('truncates long previous outputs in repair messages', () => {
    const snapshot = buildSnapshot({
      analytics: analytics.summary({ startDate: '2026-12-21', endDate: '2026-12-27' }),
      nowMs,
      timezone: TZ,
      includeCommitments: false,
      horizons: [],
      commitmentsByHorizon: {}
    })
    const original = buildReportMessages(snapshot)
    expect(original[0]!.role).toBe('system')
    expect(original[1]!.content).toContain('<data>')
    expect(original[1]!.content).toContain('2026-12-21')
    const repaired = buildRepairMessages(snapshot, 'x'.repeat(6000), ['summary: 太短'])
    expect(repaired).toHaveLength(4)
    expect(repaired[2]!.role).toBe('assistant')
    expect(repaired[2]!.content.endsWith('…（已截断）')).toBe(true)
    expect(repaired[2]!.content.length).toBe(5000 + '…（已截断）'.length)
    expect(repaired[3]!.content).toContain('summary: 太短')
    expect(buildRepairMessages(snapshot, '', ['x'])[2]!.content).toBe('（空输出）')
  })
})

describe('buildSnapshot privacy and truncation', () => {
  it('summarizes time categories and days without notes', () => {
    commitments.create({
      horizonKey: 'todo',
      title: '整理书桌',
      details: '秘密详情不要上传',
      targetDate: '2026-12-24',
      estimatedMinutes: 30,
      waitReason: '清晰的书桌能让我更快进入状态'
    })
    const completed = commitments.create({
      horizonKey: 'todo',
      title: '买咖啡豆',
      details: null,
      targetDate: null,
      estimatedMinutes: 15,
      waitReason: '周末想自己冲一杯咖啡'
    })
    nowMs += 1000
    commitments.update(completed.id, { done: true })

    const summary = analytics.summary({ startDate: '2026-12-21', endDate: '2026-12-27' })
    const snapshot = buildSnapshot({
      analytics: summary,
      nowMs,
      timezone: TZ,
      includeCommitments: true,
      horizons: commitments.listHorizons(),
      commitmentsByHorizon: {
        todo: commitments.list('todo'),
        task: commitments.list('task'),
        insight: commitments.list('insight')
      }
    })
    expect(snapshot).toMatchObject({
      timezone: TZ,
      range: { startDate: '2026-12-21', endDate: '2026-12-27' },
      elapsedHours: 63,
      recordedHours: 4,
      unrecordedHours: 59,
      coverage: 0.0635,
      entryCount: 2,
      dailyTruncated: false
    })
    expect(snapshot.byCategory).toEqual([
      { categoryId: 'preset-work', categoryName: '工作', durationHours: 3, shareOfRecorded: 0.75, shareOfElapsed: 0.0476, archived: false },
      { categoryId: 'preset-gaming', categoryName: '打游戏', durationHours: 1, shareOfRecorded: 0.25, shareOfElapsed: 0.0159, archived: false }
    ])
    expect(snapshot.days).toHaveLength(7)
    expect(snapshot.days[0]).toMatchObject({ date: '2026-12-21', weekday: '周一', elapsedHours: 24, recordedHours: 4, unrecordedHours: 20 })
    expect(snapshot.days[2]).toMatchObject({ date: '2026-12-23', weekday: '周三', elapsedHours: 15, recordedHours: 0, unrecordedHours: 15 })
    expect(snapshot.days[3]).toMatchObject({ elapsedHours: 0, recordedHours: 0, unrecordedHours: 0 })
    expect(snapshot.commitments.included).toBe(true)
    expect(snapshot.commitments.goals.map((goal) => goal.horizonName)).toEqual([
      'Todo｜短期任务',
      'Task｜中期任务',
      'Insight｜长期方向'
    ])
    expect(snapshot.commitments.goals[0]).toMatchObject({ activeCount: 1, doneCount: 1, truncated: false })
    expect(snapshot.commitments.goals[0]!.items).toEqual([
      { title: '整理书桌', targetDate: '2026-12-24', done: false },
      { title: '买咖啡豆', targetDate: null, done: true }
    ])
    expect(snapshot.dataNotes.some((note) => note.includes('覆盖率低于 80%'))).toBe(true)
    expect(snapshot.dataNotes.some((note) => note.includes('不含详细备注'))).toBe(true)
    expect(JSON.stringify(snapshot)).not.toContain('非常私密的备注内容')
    expect(JSON.stringify(snapshot)).not.toContain('另一条备注')
    expect(JSON.stringify(snapshot)).not.toContain('秘密详情不要上传')
  })

  it('omits commitments when not consented and truncates long ranges and long lists', () => {
    const startDate = '2026-11-01'
    const endDate = '2026-12-10'
    const rangeStart = localRangeToMs(startDate, endDate, TZ).startAt
    const synthetic = buildAnalytics({
      startDate,
      endDate,
      timezone: TZ,
      nowMs: localRangeToMs('2026-12-11', '2026-12-11', TZ).startAt,
      entries: Array.from({ length: 35 }, (_, index) => ({
        id: `e${index}`,
        categoryId: 'preset-work',
        categoryName: '工作',
        categoryColor: '#2F8F9D',
        categoryArchived: false,
        startAt: rangeStart + index * 24 * HOUR + 9 * HOUR,
        endAt: rangeStart + index * 24 * HOUR + 10 * HOUR
      }))
    })
    const many = Array.from({ length: 32 }, (_, index) => ({
      id: `c${index}`,
      horizonKey: 'todo',
      title: `任务 ${index}`,
      details: '秘密详情',
      targetDate: null,
      done: index === 31,
      completedAt: index === 31 ? nowMs : null,
      sortOrder: index + 1,
      createdAt: nowMs,
      updatedAt: nowMs
    }))
    const horizons = commitments.listHorizons()
    const snapshot = buildSnapshot({
      analytics: synthetic,
      nowMs,
      timezone: TZ,
      includeCommitments: true,
      horizons,
      commitmentsByHorizon: { todo: many, task: [], insight: [] }
    })
    expect(snapshot.days).toHaveLength(31)
    expect(snapshot.dailyTruncated).toBe(true)
    expect(snapshot.days[0]!.date).toBe('2026-11-10')
    expect(snapshot.days.at(-1)!.date).toBe('2026-12-10')
    expect(snapshot.recordedHours).toBe(35)
    // Only the most recent 31 days are sent; the first 9 recorded days are outside that window.
    expect(snapshot.days.reduce((sum, day) => sum + day.recordedHours, 0)).toBe(26)
    expect(snapshot.commitments.goals[0]).toMatchObject({ activeCount: 31, doneCount: 1, truncated: true })
    expect(snapshot.commitments.goals[0]!.items).toHaveLength(30)
    expect(snapshot.commitments.goals[0]!.items.every((item) => !('details' in item))).toBe(true)
    expect(JSON.stringify(snapshot)).not.toContain('秘密详情')
    expect(snapshot.dataNotes.some((note) => note.includes('最近 31 天'))).toBe(true)

    const privateSnapshot = buildSnapshot({
      analytics: synthetic,
      nowMs,
      timezone: TZ,
      includeCommitments: false,
      horizons,
      commitmentsByHorizon: { todo: many }
    })
    expect(privateSnapshot.commitments).toEqual({ included: false, goals: [] })
    expect(JSON.stringify(privateSnapshot)).not.toContain('任务 0')
    expect(privateSnapshot.dataNotes.some((note) => note.includes('本次没有提供用户的任务与目标'))).toBe(true)
  })
})

describe('AiService settings and key handling', () => {
  it('reports defaults and environment overrides', () => {
    const { provider } = makeProvider()
    const bare = createService(provider)
    expect(bare.getSettings()).toEqual({
      configured: false,
      source: null,
      keyHint: null,
      baseUrl: DEEPSEEK_DEFAULTS.baseUrl,
      model: DEEPSEEK_DEFAULTS.model,
      encryptionAvailable: true,
      persisted: false,
      warning: null
    })

    const fromEnv = createService(provider, { env: { apiKey: '  sk-env-1234  ', baseUrl: 'https://env.example/v1', model: 'env-model' } })
    expect(fromEnv.getSettings()).toMatchObject({
      configured: true,
      source: 'env',
      keyHint: '••••1234',
      baseUrl: 'https://env.example/v1',
      model: 'env-model',
      persisted: true
    })
    expect(createService(provider, { env: { apiKey: 'abc' } }).getSettings().keyHint).toBe('••••')
  })

  it('encrypts keys at rest, prefers env keys, and survives service restarts', async () => {
    const first = createService(makeProvider().provider)
    const saved = first.saveSettings({ apiKey: '  sk-local-abcd  ', baseUrl: 'https://example.test', model: '  deepseek-reasoner  ' })
    expect(saved).toMatchObject({
      configured: true,
      source: 'local',
      keyHint: '••••abcd',
      baseUrl: 'https://example.test',
      model: 'deepseek-reasoner',
      persisted: true,
      warning: null
    })
    const encrypted = store.get('ai.apiKeyEnc')!
    expect(encrypted).toBeDefined()
    expect(encrypted).not.toContain('sk-local-abcd')
    expect(store.get('ai.apiKeyEnc')).not.toContain('local')

    const queued = makeProvider([JSON.stringify(REPORT)])
    const restarted = createService(queued.provider)
    expect(restarted.getSettings()).toMatchObject({ configured: true, source: 'local', keyHint: '••••abcd', persisted: true })
    await restarted.generateReport({ startDate: '2026-12-21', endDate: '2026-12-27' })
    expect(queued.chatRequests[0]!.apiKey).toBe('sk-local-abcd')
    expect(queued.chatRequests[0]!.baseUrl).toBe('https://example.test')
    expect(queued.chatRequests[0]!.model).toBe('deepseek-reasoner')

    // Environment variables win over locally saved values, and clearing local data does not remove the env key.
    const envOver = createService(makeProvider().provider, { env: { apiKey: 'sk-env-9999', model: 'env-model' } })
    // A locally saved model stays in charge even after the env key takes precedence.
    expect(envOver.getSettings()).toMatchObject({ configured: true, source: 'env', keyHint: '••••9999', model: 'deepseek-reasoner', persisted: true })
    const cleared = envOver.clearLocalKey()
    expect(cleared).toMatchObject({ configured: true, source: 'env', keyHint: '••••9999' })
    expect(store.get('ai.apiKeyEnc')).toBeUndefined()
    // Stored model remains and overrides env model after clearing key.
    expect(cleared.model).toBe('deepseek-reasoner')

    const localOnly = createService(makeProvider().provider)
    expect(localOnly.clearLocalKey()).toMatchObject({ configured: false, source: null, keyHint: null, persisted: false })
  })

  it('keeps the key in memory only when OS encryption is unavailable', () => {
    const unavailable = makeSecret({ available: false })
    const service = createService(makeProvider().provider, { secret: unavailable })
    const saved = service.saveSettings({ apiKey: 'sk-session-7788' })
    expect(saved).toMatchObject({ configured: true, source: 'local', keyHint: '••••7788', encryptionAvailable: false, persisted: false })
    expect(saved.warning).toContain('只保留到本次退出')
    expect(store.get('ai.apiKeyEnc')).toBeUndefined()

    const restarted = createService(makeProvider().provider, { secret: unavailable })
    expect(restarted.getSettings()).toMatchObject({ configured: false, encryptionAvailable: false, warning: null })
    expect(store.get('ai.apiKeyEnc')).toBeUndefined()
  })

  it('warns about undecryptable or unreadable stored ciphertext', () => {
    const broken = createService(makeProvider().provider, { secret: makeSecret({ failDecrypt: true }) })
    broken.saveSettings({ apiKey: 'sk-initial' }) // fails? save only encrypts, does not decrypt
    // Re-set a ciphertext that cannot be decrypted.
    store.set('ai.apiKeyEnc', 'enc::!!!not-base64!!!')
    const settings = broken.getSettings()
    expect(settings).toMatchObject({ configured: false, source: null, keyHint: null, persisted: false })
    expect(settings.warning).toContain('无法解密')

    const unavailable = makeSecret({ available: false })
    store.set('ai.apiKeyEnc', 'enc::c2stb2xk')
    const fromUnavailable = createService(makeProvider().provider, { secret: unavailable })
    expect(fromUnavailable.getSettings()).toMatchObject({ configured: false, warning: '系统安全存储暂不可用，无法读取之前保存的 API Key，请重新填写。' })
    const savedSession = fromUnavailable.saveSettings({ apiKey: 'sk-new-session' })
    expect(savedSession.warning).toContain('只保留到本次退出')
    expect(store.get('ai.apiKeyEnc')).toBeUndefined()
  })

  it('tests the connection through the provider with resolved credentials', async () => {
    const queued = makeProvider([], ['deepseek-chat', 'deepseek-reasoner'])
    const service = createService(queued.provider, { env: { apiKey: 'sk-env-test' } })
    service.saveSettings({ baseUrl: 'https://custom.test/v1' })
    const result = await service.testConnection()
    expect(result.models).toEqual(['deepseek-chat', 'deepseek-reasoner'])
    expect(result.latencyMs).toBeGreaterThanOrEqual(0)
    expect(queued.listModelsRequests).toEqual([
      { apiKey: 'sk-env-test', baseUrl: 'https://custom.test/v1', timeoutMs: 15_000 }
    ])

    const missing = createService(makeProvider().provider)
    await expectCodeAsync(missing.testConnection(), 'AI_NOT_CONFIGURED')
  })
})

describe('AiService.generateReport', () => {
  const query = { startDate: '2026-12-21', endDate: '2026-12-27' }

  it('requires recorded data before calling the model', async () => {
    const queued = makeProvider([])
    const service = createService(queued.provider)
    const error = await expectCodeAsync(service.generateReport({ startDate: '2026-12-28', endDate: '2027-01-03' }), 'NO_DATA')
    expect(error.message).toContain('还没有已记录的时间')
    expect(queued.chatRequests).toHaveLength(0)
  })

  it('requires an API key when there is data to analyze', async () => {
    const queued = makeProvider([])
    const service = createService(queued.provider)
    await expectCodeAsync(service.generateReport(query), 'AI_NOT_CONFIGURED')
    expect(queued.chatRequests).toHaveLength(0)
  })

  it('sends a private snapshot, validates the response and persists the report', async () => {
    commitments.create({
      horizonKey: 'task',
      title: '发布 Reflect 第一版',
      details: '不想被上传的细节',
      targetDate: '2026-12-26',
      estimatedMinutes: 180,
      waitReason: '把成果交到使用者手里，才能得到真实反馈',
      importance: 9
    })
    const queued = makeProvider([
      `这是复盘：\n\`\`\`json\n${JSON.stringify(REPORT)}\n\`\`\``
    ])
    const service = createService(queued.provider, { env: { apiKey: 'sk-env-report' } })
    const report = await service.generateReport({ ...query, includeCommitments: true })
    expect(report).toMatchObject({
      startDate: '2026-12-21',
      endDate: '2026-12-27',
      model: DEEPSEEK_DEFAULTS.model,
      includeCommitments: true,
      content: REPORT,
      createdAt: nowMs
    })
    expect(report.id).toEqual(expect.any(String))
    expect(queued.chatRequests).toHaveLength(1)
    const request = queued.chatRequests[0]!
    expect(request).toMatchObject({
      apiKey: 'sk-env-report',
      baseUrl: DEEPSEEK_DEFAULTS.baseUrl,
      model: DEEPSEEK_DEFAULTS.model,
      maxTokens: 1800,
      timeoutMs: 45_000,
      jsonMode: true
    })
    expect(request.messages).toHaveLength(2)
    const promptText = JSON.stringify(request.messages)
    expect(promptText).toContain('发布 Reflect 第一版')
    expect(promptText).toContain('2026-12-26')
    expect(promptText).not.toContain('不想被上传的细节')
    expect(promptText).not.toContain('非常私密的备注内容')
    expect(promptText).not.toContain('另一条备注')
    expect(report.snapshot.commitments.goals[1]).toMatchObject({ horizonKey: 'task', activeCount: 1, doneCount: 0 })
    expect(report.snapshot.byCategory.map((slice) => [slice.categoryName, slice.durationHours])).toEqual([
      ['工作', 3],
      ['打游戏', 1]
    ])

    const summaries = service.listReports()
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toMatchObject({
      id: report.id,
      summary: REPORT.summary,
      coverage: report.snapshot.coverage,
      recordedHours: 4,
      elapsedHours: 63,
      includeCommitments: true,
      model: DEEPSEEK_DEFAULTS.model,
      createdAt: nowMs
    })
    expect(service.getReport(report.id)).toEqual(report)
  })

  it('does not upload tasks unless explicitly requested', async () => {
    commitments.create({
      horizonKey: 'todo',
      title: '仅本地可见的任务',
      estimatedMinutes: 20,
      waitReason: '只用于验证隐私边界'
    })
    const queued = makeProvider([JSON.stringify(REPORT)])
    const service = createService(queued.provider, { env: { apiKey: 'sk-env-report' } })
    const report = await service.generateReport(query)
    expect(report.includeCommitments).toBe(false)
    expect(report.snapshot.commitments).toEqual({ included: false, goals: [] })
    expect(JSON.stringify(queued.chatRequests[0]!.messages)).not.toContain('仅本地可见的任务')
  })

  it('repairs an invalid first response once and succeeds when the second is valid', async () => {
    const queued = makeProvider(['not json at all', '```json\n' + JSON.stringify(REPORT) + '\n```'])
    const service = createService(queued.provider, { env: { apiKey: 'sk-env-report' } })
    const report = await service.generateReport(query)
    expect(report.content).toEqual(REPORT)
    expect(queued.chatRequests).toHaveLength(2)
    const second = queued.chatRequests[1]!
    expect(second.messages).toHaveLength(4)
    expect(second.messages[2]).toEqual({ role: 'assistant', content: 'not json at all' })
    expect(second.messages[3]!.content).toContain('输出不是合法的 JSON')
    expect(second.jsonMode).toBe(true)
    expect(service.listReports()).toHaveLength(1)
  })

  it('fails cleanly when the repaired response is still invalid and saves nothing', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const queued = makeProvider([
      JSON.stringify({ ...REPORT, summary: '' }),
      JSON.stringify({ summary: 'still incomplete' })
    ])
    const service = createService(queued.provider, { env: { apiKey: 'sk-env-report' } })
    const error = await expectCodeAsync(service.generateReport(query), 'AI_INVALID_RESPONSE')
    expect(error.message).toContain('没有通过格式校验')
    expect(Array.isArray((error.details as { problems: string[] }).problems)).toBe(true)
    expect((error.details as { problems: string[] }).problems.length).toBeGreaterThan(0)
    expect(queued.chatRequests).toHaveLength(2)
    expect(queued.chatRequests[1]!.messages[3]!.content).toContain('summary:')
    expect(service.listReports()).toEqual([])
    expect((db.prepare('SELECT COUNT(*) AS count FROM ai_reports').get() as { count: number }).count).toBe(0)
    errorSpy.mockRestore()
  })

  it('propagates provider errors without storing a report', async () => {
    const failure = new AppError('AI_RATE_LIMIT', '请求过于频繁或额度受限，请稍等片刻再试。')
    const queued = makeProvider([failure])
    const service = createService(queued.provider, { env: { apiKey: 'sk-env-report' } })
    const error = await expectCodeAsync(service.generateReport(query), 'AI_RATE_LIMIT')
    expect(error.message).toContain('请求过于频繁')
    expect(service.listReports()).toEqual([])
  })

  it('lists newest reports first, skips corrupted rows and refuses to open them', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const queued = makeProvider([JSON.stringify(REPORT), JSON.stringify({ ...REPORT, summary: '第二次复盘' })])
    const service = createService(queued.provider, { env: { apiKey: 'sk-env-report' } })
    const first = await service.generateReport(query)
    nowMs += 10_000
    const second = await service.generateReport(query)
    expect(service.listReports().map((item) => item.id)).toEqual([second.id, first.id])
    expect(service.listReports(1).map((item) => item.id)).toEqual([second.id])

    db.prepare('UPDATE ai_reports SET content_json = ? WHERE id = ?').run('{broken', first.id)
    expect(service.listReports().map((item) => item.id)).toEqual([second.id])
    expect(errorSpy).toHaveBeenCalled()
    expectCode(() => service.getReport(first.id), 'INTERNAL')
    expectCode(() => service.getReport('missing-report'), 'NOT_FOUND')
    errorSpy.mockRestore()
  })

  it('rejects generating a report with an undecryptable stored key', async () => {
    store.set('ai.apiKeyEnc', 'enc::not-valid')
    const service = createService(makeProvider([]).provider, { secret: makeSecret({ failDecrypt: true }) })
    const error = await expectCodeAsync(service.generateReport(query), 'AI_NOT_CONFIGURED')
    expect(error.message).toContain('无法解密')
  })
})

describe('DeepSeekClient', () => {
  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  }

  const chatRequest: ChatRequest = {
    apiKey: 'sk-test-secret',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    messages: [{ role: 'user', content: 'hi' }],
    maxTokens: 1800,
    timeoutMs: 1000,
    jsonMode: true
  }

  it('posts a non-streaming JSON-mode chat request and parses content', async () => {
    const calls: Array<{ input: string; init?: RequestInit }> = []
    const client = new DeepSeekClient(async (input, init) => {
      calls.push({ input, init })
      return jsonResponse({ model: 'deepseek-chat', choices: [{ message: { content: '{"ok":true}' } }] })
    })
    const response = await client.chat(chatRequest)
    expect(response).toEqual({ content: '{"ok":true}', model: 'deepseek-chat' })
    expect(calls[0]!.input).toBe('https://api.deepseek.com/chat/completions')
    expect(calls[0]!.init?.method).toBe('POST')
    expect(calls[0]!.init?.headers).toMatchObject({
      Authorization: 'Bearer sk-test-secret',
      'Content-Type': 'application/json',
      Accept: 'application/json'
    })
    const body = JSON.parse(String(calls[0]!.init?.body))
    expect(body).toEqual({
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: 'hi' }],
      max_tokens: 1800,
      temperature: 0.6,
      stream: false,
      response_format: { type: 'json_object' }
    })
  })

  it('omits response_format when jsonMode is off and falls back to a null model', async () => {
    let sentBody: Record<string, unknown> = {}
    const client = new DeepSeekClient(async (_input, init) => {
      sentBody = JSON.parse(String(init?.body))
      return jsonResponse({ choices: [{ message: { content: 'plain answer' } }] })
    })
    expect(await client.chat({ ...chatRequest, jsonMode: false })).toEqual({ content: 'plain answer', model: null })
    expect('response_format' in sentBody).toBe(false)
  })

  it('lists models and filters entries without a string id', async () => {
    let seenUrl = ''
    let seenInit: RequestInit | undefined
    const client = new DeepSeekClient(async (input, init) => {
      seenUrl = input
      seenInit = init
      return jsonResponse({ data: [{ id: 'deepseek-chat' }, { id: '' }, { id: 7 }, null, { id: 'deepseek-reasoner' }] })
    })
    const models = await client.listModels({ apiKey: 'sk-test-secret', baseUrl: 'https://api.deepseek.com', timeoutMs: 1000 })
    expect(models).toEqual(['deepseek-chat', 'deepseek-reasoner'])
    expect(seenUrl).toBe('https://api.deepseek.com/models')
    expect(seenInit?.method).toBe('GET')
    expect(seenInit?.headers).toMatchObject({ Authorization: 'Bearer sk-test-secret', Accept: 'application/json' })
  })

  it('treats malformed model lists and unreadable success bodies as upstream errors', async () => {
    await expectCodeAsync(
      new DeepSeekClient(async () => jsonResponse({ nope: true })).listModels({ apiKey: 'k', baseUrl: 'https://x', timeoutMs: 100 }),
      'AI_UPSTREAM'
    )
    await expectCodeAsync(
      new DeepSeekClient(async () => new Response('<html>oops</html>', { status: 200 })).chat(chatRequest),
      'AI_UPSTREAM'
    )
  })

  it('rejects empty or missing chat content', async () => {
    await expectCodeAsync(
      new DeepSeekClient(async () => jsonResponse({ choices: [{ message: { content: '   ' } }] })).chat(chatRequest),
      'AI_INVALID_RESPONSE'
    )
    await expectCodeAsync(
      new DeepSeekClient(async () => jsonResponse({ choices: [] })).chat(chatRequest),
      'AI_INVALID_RESPONSE'
    )
  })

  it('maps network errors and timeouts', async () => {
    await expectCodeAsync(
      new DeepSeekClient(async () => {
        throw new TypeError('fetch failed')
      }).chat(chatRequest),
      'AI_NETWORK'
    )
    await expectCodeAsync(
      new DeepSeekClient(async () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        throw error
      }).chat(chatRequest),
      'AI_TIMEOUT'
    )
    const hanging = new DeepSeekClient(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('aborted')
            error.name = 'AbortError'
            reject(error)
          })
        })
    )
    await expectCodeAsync(hanging.chat({ ...chatRequest, timeoutMs: 5 }), 'AI_TIMEOUT')
  })

  it('maps HTTP status codes to actionable error codes', async () => {
    const cases: Array<[number, string, string]> = [
      [401, 'AI_AUTH', 'API Key 无效'],
      [403, 'AI_AUTH', '没有权限'],
      [402, 'AI_BALANCE', '余额不足'],
      [429, 'AI_RATE_LIMIT', '请求过于频繁'],
      [404, 'AI_UPSTREAM', 'Base URL'],
      [500, 'AI_UPSTREAM', 'HTTP 500'],
      [503, 'AI_UPSTREAM', 'HTTP 503']
    ]
    for (const [status, code, fragment] of cases) {
      const client = new DeepSeekClient(async () => jsonResponse({ error: { message: 'provider detail' } }, status))
      const error = await expectCodeAsync(client.chat(chatRequest), code)
      expect(error.message).toContain(fragment)
    }
  })

  it('sanitizes and truncates provider error details', async () => {
    const client = new DeepSeekClient(async () =>
      jsonResponse({ error: { message: 'bad key sk-supersecret123   and\nmore text ' + 'x'.repeat(400) } }, 400)
    )
    const error = await expectCodeAsync(client.chat(chatRequest), 'AI_UPSTREAM')
    expect(error.message).toContain('HTTP 400')
    expect(error.message).toContain('sk-***')
    expect(error.message).not.toContain('sk-supersecret123')
    expect(error.message).not.toMatch(/\s{2,}/)
    // 240-char cap on the provider detail plus the fixed prefix.
    expect(error.message.length).toBeLessThan(300)
    const textClient = new DeepSeekClient(async () => new Response('   ', { status: 418 }))
    const textError = await expectCodeAsync(textClient.chat(chatRequest), 'AI_UPSTREAM')
    expect(textError.message).toContain('HTTP 418')
    const fallbackClient = new DeepSeekClient(async () => jsonResponse({ message: 'flat error' }, 422))
    expect((await expectCodeAsync(fallbackClient.chat(chatRequest), 'AI_UPSTREAM')).message).toContain('flat error')
  })

  it('supports model listing errors with the same mapping', async () => {
    const client = new DeepSeekClient(async () => jsonResponse({ error: { message: 'nope' } }, 401))
    await expectCodeAsync(client.listModels({ apiKey: 'k', baseUrl: 'https://x', timeoutMs: 100 }), 'AI_AUTH')
  })
})
