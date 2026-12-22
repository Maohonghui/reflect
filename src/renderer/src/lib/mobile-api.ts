import { Capacitor } from '@capacitor/core'
import { z } from 'zod'
import { buildAnalytics } from '@shared/analytics'
import type { ReflectApi } from '@shared/api'
import {
  addCommitmentProgressInputSchema,
  aiReportContentSchema,
  createHabitInputSchema,
  createCategoryInputSchema,
  createCommitmentInputSchema,
  createEntryInputSchema,
  createIdeaInputSchema,
  generateReportInputSchema,
  listConversationsInputSchema,
  listCommitmentsInputSchema,
  listIdeasInputSchema,
  rangeQuerySchema,
  renameConversationInputSchema,
  saveAiSettingsInputSchema,
  sendChatInputSchema,
  toggleHabitCheckinInputSchema,
  updateCategoryInputSchema,
  updateCommitmentInputSchema,
  updateEntryInputSchema,
  updateHabitInputSchema,
  updateIdeaInputSchema,
  updatePrefsInputSchema
} from '@shared/contracts'
import {
  buildInsightChatTurns,
  generateLocalChatReply,
  LOCAL_CHAT_MODEL,
  titleFromMessage
} from '@shared/ai-chat'
import {
  clearMobileAiKey,
  getMobileAiSettings,
  MobileAiError,
  mobileDeepSeekChat,
  mobileDeepSeekReport,
  saveMobileAiSettings,
  testMobileAiConnection
} from './mobile-ai'
import { missingCommitmentFields } from '@shared/commitments'
import {
  HORIZON_SEEDS,
  LIMITS,
  LOCAL_REPORT_MODEL,
  PRESET_CATEGORIES,
  REMINDER_DEFAULTS
} from '@shared/constants'
import { eachDateKey, localRangeToMs, todayKeyInTimezone } from '@shared/date'
import { checkinId, isCheckinWindow } from '@shared/habits'
import { generateLocalReportContent } from '@shared/local-report'
import { buildSnapshot } from '@shared/snapshot'
import {
  countPayload,
  mergePayloads,
  normalizePayload,
  parseSyncPayloadText,
  SYNC_FILE_NAME,
  SYNC_FORMAT,
  SYNC_VERSION
} from '@shared/sync'
import type {
  AiChatMessage,
  AiChatReply,
  AiConversation,
  AiConversationDetail,
  AiConversationSummary,
  AiReport,
  AiReportSummary,
  AnalyticsSummary,
  AppErrorPayload,
  Category,
  Commitment,
  CommitmentProgress,
  CommitmentProgressResult,
  DesktopPrefs,
  EntryListDay,
  EntryListResult,
  ErrorCode,
  Habit,
  HabitCheckin,
  HabitCheckinResult,
  Horizon,
  Idea,
  MergeStats,
  PeriodQuery,
  Result,
  StoredTimeEntry,
  SyncPayload,
  SyncResult,
  SyncStatus,
  SyncTombstone,
  TimeEntryView
} from '@shared/types'

/**
 * Standalone mobile adapter: the Capacitor WebView has no Electron preload, so
 * this module implements the same ReflectApi surface on top of localStorage
 * and plain JSON files. It is deliberately unencrypted; API keys are never
 * stored or exported here.
 */

interface MobileDb {
  version: 3
  categories: Category[]
  entries: StoredTimeEntry[]
  commitments: Commitment[]
  commitmentProgress: CommitmentProgress[]
  reports: AiReport[]
  habits: Habit[]
  habitCheckins: HabitCheckin[]
  ideas: Idea[]
  conversations: AiConversation[]
  messages: AiChatMessage[]
  tombstones: SyncTombstone[]
  prefs: DesktopPrefs
  lastSyncAt: number | null
  lastResult: SyncResult | null
}

const STORAGE_KEY = 'reflect.mobile.db.v1'
const END_TOLERANCE_MS = 60_000
let cachedDb: MobileDb | null = null
// Captured once at module load, before main.tsx installs the mobile adapter.
// Checking window.reflect later would misclassify mobile after bootstrap,
// because the adapter itself lives on window.reflect.
const HAS_ELECTRON_BRIDGE =
  typeof window !== 'undefined' && 'reflect' in window && Boolean(window.reflect)

class MobileError extends Error {
  readonly code: ErrorCode
  readonly details?: unknown

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message)
    this.name = 'MobileError'
    this.code = code
    this.details = details
  }
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function ok<T>(data: T): Result<T> {
  return { ok: true, data }
}

function fail(error: AppErrorPayload): Result<never> {
  return { ok: false, error }
}

function toFailure(error: unknown): Result<never> {
  if (error instanceof MobileError) {
    return fail({
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {})
    })
  }
  if (error instanceof MobileAiError) {
    return fail({
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {})
    })
  }
  if (error instanceof z.ZodError) {
    const issue = error.issues[0]
    const message = issue?.message ? issue.message : '输入内容不符合要求。'
    return fail({ code: 'VALIDATION', message })
  }
  return fail({
    code: 'INTERNAL',
    message: error instanceof Error && error.message ? error.message : '手机端处理失败，请稍后再试。'
  })
}

async function wrap<T>(task: () => T | Promise<T>): Promise<Result<T>> {
  try {
    return ok(await task())
  } catch (error) {
    return toFailure(error)
  }
}

function parseWith<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new MobileError('VALIDATION', issue?.message ?? '输入内容不符合要求。', issue?.path)
  }
  return parsed.data
}

function currentTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'
  } catch {
    return 'Asia/Shanghai'
  }
}

function horizons(): Horizon[] {
  return HORIZON_SEEDS.map((seed) => ({
    key: seed.key,
    name: seed.name,
    zhName: seed.zhName,
    description: seed.description,
    placeholder: seed.placeholder,
    color: seed.color,
    sortOrder: seed.sortOrder
  }))
}

function defaultPrefs(): DesktopPrefs {
  return {
    autoLaunch: false,
    loginItemEnabled: false,
    reminderEnabled: false,
    reminderTime: REMINDER_DEFAULTS.time,
    soundEnabled: false
  }
}

function freshCategories(nowMs = Date.now()): Category[] {
  return PRESET_CATEGORIES.map((preset, index) => ({
    id: preset.id,
    name: preset.name,
    color: preset.color,
    isPreset: true,
    sortOrder: index + 1,
    archivedAt: null,
    createdAt: 0,
    updatedAt: 0
  }))
}

function freshDb(): MobileDb {
  return {
    version: 3,
    categories: freshCategories(),
    entries: [],
    commitments: [],
    commitmentProgress: [],
    reports: [],
    habits: [],
    habitCheckins: [],
    ideas: [],
    conversations: [],
    messages: [],
    tombstones: [],
    prefs: defaultPrefs(),
    lastSyncAt: null,
    lastResult: null
  }
}

function ensurePresets(db: MobileDb): void {
  for (const [index, preset] of PRESET_CATEGORIES.entries()) {
    if (!db.categories.some((category) => category.id === preset.id)) {
      db.categories.push({
        id: preset.id,
        name: preset.name,
        color: preset.color,
        isPreset: true,
        sortOrder: index + 1,
        archivedAt: null,
        createdAt: 0,
        updatedAt: 0
      })
    }
  }
}

function storageAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function loadDb(): MobileDb {
  if (cachedDb) return cachedDb
  if (!storageAvailable()) {
    cachedDb = freshDb()
    return cachedDb
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Omit<MobileDb, 'version'>> & { version?: number }
      if (
        parsed &&
        (parsed.version === 1 || parsed.version === 2 || parsed.version === 3) &&
        Array.isArray(parsed.categories) &&
        Array.isArray(parsed.entries) &&
        Array.isArray(parsed.commitments) &&
        Array.isArray(parsed.reports) &&
        Array.isArray(parsed.tombstones)
      ) {
        const db: MobileDb = {
          version: 3,
          categories: parsed.categories,
          entries: parsed.entries,
          commitments: parsed.commitments.map((item) => ({
            ...item,
            estimatedMinutes: item.estimatedMinutes ?? null,
            waitReason: item.waitReason ?? null,
            importance: item.importance ?? null,
            currentStage: item.currentStage ?? null,
            stageUpdatedAt: item.stageUpdatedAt ?? null
          })),
          commitmentProgress: Array.isArray(parsed.commitmentProgress) ? parsed.commitmentProgress : [],
          reports: parsed.reports,
          habits: Array.isArray(parsed.habits) ? parsed.habits : [],
          habitCheckins: Array.isArray(parsed.habitCheckins) ? parsed.habitCheckins : [],
          ideas: Array.isArray(parsed.ideas) ? parsed.ideas : [],
          conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
          messages: Array.isArray(parsed.messages) ? parsed.messages : [],
          tombstones: parsed.tombstones,
          prefs: { ...defaultPrefs(), ...(parsed.prefs ?? {}) },
          lastSyncAt: typeof parsed.lastSyncAt === 'number' ? parsed.lastSyncAt : null,
          lastResult: parsed.lastResult ?? null
        }
        ensurePresets(db)
        cachedDb = db
        return db
      }
    }
  } catch (error) {
    console.warn('[reflect-mobile] 本地数据无法读取，已使用新的本地账本。', error)
  }
  cachedDb = freshDb()
  persist(cachedDb)
  return cachedDb
}

function persist(db: MobileDb): void {
  cachedDb = db
  if (!storageAvailable()) return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
  } catch (error) {
    throw new MobileError(
      'INTERNAL',
      '手机本机存储写入失败（可能是存储空间不足）。请先导出备份，再清理空间后重试。',
      error instanceof Error ? error.message : undefined
    )
  }
}

function addTombstone(db: MobileDb, entity: SyncTombstone['entity'], id: string, at: number): void {
  const existing = db.tombstones.find((item) => item.entity === entity && item.id === id)
  if (existing) {
    existing.deletedAt = Math.max(existing.deletedAt, at)
  } else {
    db.tombstones.push({ entity, id, deletedAt: at })
  }
}

// ── Categories ───────────────────────────────────────────────────────────────

function listCategories(db: MobileDb): Category[] {
  return [...db.categories].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt)
}

function findCategory(db: MobileDb, id: string): Category {
  const category = db.categories.find((item) => item.id === id)
  if (!category) throw new MobileError('NOT_FOUND', '这个词条不存在或已被删除。')
  return category
}

function assertCategoryNameAvailable(db: MobileDb, name: string, exceptId?: string): void {
  const normalized = name.toLocaleLowerCase()
  const duplicate = db.categories.some(
    (item) => item.id !== exceptId && item.name.toLocaleLowerCase() === normalized
  )
  if (duplicate) {
    throw new MobileError('VALIDATION', `已经存在名为「${name}」的词条了。`, { field: 'name' })
  }
}

function createCategory(input: unknown): Category {
  const db = loadDb()
  const parsed = parseWith(createCategoryInputSchema, input)
  const name = parsed.name.trim()
  assertCategoryNameAvailable(db, name)
  const nowMs = Date.now()
  const maxOrder = db.categories.reduce((max, item) => Math.max(max, item.sortOrder), 0)
  const category: Category = {
    id: makeId(),
    name,
    color: parsed.color,
    isPreset: false,
    sortOrder: maxOrder + 1,
    archivedAt: null,
    createdAt: nowMs,
    updatedAt: nowMs
  }
  db.categories.push(category)
  persist(db)
  return category
}

function updateCategory(id: string, input: unknown): Category {
  const db = loadDb()
  const parsed = parseWith(updateCategoryInputSchema, input)
  const existing = findCategory(db, id)
  if (parsed.name !== undefined) {
    const name = parsed.name.trim()
    if (name !== existing.name) assertCategoryNameAvailable(db, name, id)
    existing.name = name
  }
  if (parsed.color !== undefined) existing.color = parsed.color
  if (parsed.archived !== undefined) {
    if (parsed.archived) {
      if (existing.isPreset) {
        throw new MobileError('PRESET_IMMUTABLE', '预设词条不能停用，只能修改名称和颜色。')
      }
      if (existing.archivedAt === null) existing.archivedAt = Date.now()
    } else {
      existing.archivedAt = null
    }
  }
  existing.updatedAt = Date.now()
  persist(db)
  return existing
}

function removeCategory(id: string): { outcome: 'deleted' | 'archived'; category: Category | null } {
  const db = loadDb()
  const existing = findCategory(db, id)
  if (existing.isPreset) {
    throw new MobileError('PRESET_IMMUTABLE', '预设词条不能删除，只能修改名称和颜色。')
  }
  const used = db.entries.some((entry) => entry.categoryId === id)
  if (used) {
    if (existing.archivedAt === null) {
      existing.archivedAt = Date.now()
      existing.updatedAt = Date.now()
    }
    persist(db)
    return { outcome: 'archived', category: existing }
  }
  db.categories = db.categories.filter((item) => item.id !== id)
  addTombstone(db, 'category', id, Date.now())
  persist(db)
  return { outcome: 'deleted', category: null }
}

// ── Entries & analytics ──────────────────────────────────────────────────────

function mapEntryView(db: MobileDb, entry: StoredTimeEntry): TimeEntryView {
  const category = db.categories.find((item) => item.id === entry.categoryId)
  if (!category) throw new MobileError('NOT_FOUND', '所选词条不存在或已被删除。')
  return {
    id: entry.id,
    categoryId: entry.categoryId,
    categoryName: category.name,
    categoryColor: category.color,
    categoryArchived: category.archivedAt !== null,
    startAt: entry.startAt,
    endAt: entry.endAt,
    note: entry.note,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt
  }
}

function listEntries(query: unknown): EntryListResult {
  const db = loadDb()
  const parsed = parseWith(rangeQuerySchema, query) as PeriodQuery
  const timezone = currentTimezone()
  const { startAt, endExclusiveAt } = localRangeToMs(parsed.startDate, parsed.endDate, timezone)
  const nowMs = Date.now()
  const raw = db.entries
    .filter((entry) => entry.endAt > startAt && entry.startAt < endExclusiveAt)
    .sort((a, b) => a.startAt - b.startAt || a.endAt - b.endAt)
  const entries = raw.map((entry) => mapEntryView(db, entry))
  const days: EntryListDay[] = eachDateKey(parsed.startDate, parsed.endDate).map((date) => {
    const bounds = localRangeToMs(date, date, timezone)
    return {
      date,
      startAt: bounds.startAt,
      endAt: bounds.endExclusiveAt,
      totalMs: bounds.endExclusiveAt - bounds.startAt
    }
  })
  const recordedMs = entries.reduce((sum, entry) => {
    const start = Math.max(entry.startAt, startAt)
    const end = Math.min(entry.endAt, endExclusiveAt, nowMs)
    return sum + Math.max(0, end - start)
  }, 0)
  const effectiveEnd = Math.max(startAt, Math.min(endExclusiveAt, nowMs))
  return {
    range: parsed,
    rangeStartAt: startAt,
    rangeEndExclusiveAt: endExclusiveAt,
    effectiveEndAt: effectiveEnd,
    elapsedMs: effectiveEnd - startAt,
    recordedMs,
    unrecordedMs: Math.max(0, effectiveEnd - startAt - recordedMs),
    entries,
    days
  }
}

function analyticsSummary(query: unknown): AnalyticsSummary {
  const db = loadDb()
  const parsed = parseWith(rangeQuerySchema, query) as PeriodQuery
  const timezone = currentTimezone()
  const range = localRangeToMs(parsed.startDate, parsed.endDate, timezone)
  const rows = db.entries
    .filter((entry) => entry.endAt > range.startAt && entry.startAt < range.endExclusiveAt)
    .flatMap((entry) => {
      const category = db.categories.find((item) => item.id === entry.categoryId)
      if (!category) return []
      return [
        {
          id: entry.id,
          categoryId: entry.categoryId,
          categoryName: category.name,
          categoryColor: category.color,
          categoryArchived: category.archivedAt !== null,
          startAt: entry.startAt,
          endAt: entry.endAt
        }
      ]
    })
  return buildAnalytics({
    startDate: parsed.startDate,
    endDate: parsed.endDate,
    timezone,
    nowMs: Date.now(),
    entries: rows
  })
}

function validateWindow(
  db: MobileDb,
  params: { startAt: number; endAt: number; note: string | null; ignoreId?: string }
): string | null {
  const nowMs = Date.now()
  const { startAt, endAt, ignoreId } = params
  const trimmed = params.note !== null ? params.note.trim() : null
  const note = trimmed !== null && trimmed.length > 0 ? trimmed : null
  if (!Number.isFinite(startAt) || !Number.isFinite(endAt)) {
    throw new MobileError('VALIDATION', '开始和结束时间必须是有效的时间。')
  }
  if (endAt <= startAt) {
    throw new MobileError('VALIDATION', '结束时间必须晚于开始时间。', { field: 'endAt' })
  }
  if (endAt - startAt > LIMITS.entryMaxMs) {
    throw new MobileError('VALIDATION', '单条时间记录不能超过 24 小时，跨多天的活动请分开记录。', {
      field: 'endAt'
    })
  }
  if (endAt > nowMs + END_TOLERANCE_MS) {
    throw new MobileError('VALIDATION', '结束时间不能晚于当前时间。', { field: 'endAt' })
  }
  if (note !== null && note.length > LIMITS.entryNote) {
    throw new MobileError('VALIDATION', `备注最多 ${LIMITS.entryNote} 个字。`, { field: 'note' })
  }
  const conflicts = db.entries
    .filter((entry) => entry.startAt < endAt && entry.endAt > startAt && entry.id !== ignoreId)
    .sort((a, b) => a.startAt - b.startAt)
    .slice(0, 10)
  if (conflicts.length > 0) {
    throw new MobileError('OVERLAP', '这段时间与已有记录重叠，请先调整时间或修改原记录。', {
      conflicts: conflicts.map((entry) => ({
        id: entry.id,
        startAt: entry.startAt,
        endAt: entry.endAt,
        categoryName: db.categories.find((item) => item.id === entry.categoryId)?.name ?? '未命名'
      }))
    })
  }
  return note
}

function createEntry(input: unknown): TimeEntryView {
  const db = loadDb()
  const parsed = parseWith(createEntryInputSchema, input)
  const category = findCategory(db, parsed.categoryId)
  if (category.archivedAt !== null) {
    throw new MobileError('VALIDATION', '这个词条已停用，不能用于新的时间记录。', { field: 'categoryId' })
  }
  const note = validateWindow(db, {
    startAt: parsed.startAt,
    endAt: parsed.endAt,
    note: parsed.note ?? null
  })
  const nowMs = Date.now()
  const entry: StoredTimeEntry = {
    id: makeId(),
    categoryId: parsed.categoryId,
    startAt: parsed.startAt,
    endAt: parsed.endAt,
    note,
    createdAt: nowMs,
    updatedAt: nowMs
  }
  db.entries.push(entry)
  persist(db)
  return mapEntryView(db, entry)
}

function updateEntry(id: string, input: unknown): TimeEntryView {
  const db = loadDb()
  const parsed = parseWith(updateEntryInputSchema, input)
  const existing = db.entries.find((entry) => entry.id === id)
  if (!existing) throw new MobileError('NOT_FOUND', '这条时间记录不存在或已被删除。')
  const categoryId = parsed.categoryId ?? existing.categoryId
  if (parsed.categoryId !== undefined && parsed.categoryId !== existing.categoryId) {
    const category = findCategory(db, categoryId)
    if (category.archivedAt !== null) {
      throw new MobileError('VALIDATION', '这个词条已停用，不能用于新的时间记录。', { field: 'categoryId' })
    }
  }
  const note = validateWindow(db, {
    startAt: parsed.startAt ?? existing.startAt,
    endAt: parsed.endAt ?? existing.endAt,
    note: parsed.note !== undefined ? parsed.note : existing.note,
    ignoreId: id
  })
  existing.categoryId = categoryId
  existing.startAt = parsed.startAt ?? existing.startAt
  existing.endAt = parsed.endAt ?? existing.endAt
  existing.note = note
  existing.updatedAt = Date.now()
  persist(db)
  return mapEntryView(db, existing)
}

function removeEntry(id: string): { id: string } {
  const db = loadDb()
  if (!db.entries.some((entry) => entry.id === id)) {
    throw new MobileError('NOT_FOUND', '这条时间记录不存在或已被删除。')
  }
  db.entries = db.entries.filter((entry) => entry.id !== id)
  addTombstone(db, 'entry', id, Date.now())
  persist(db)
  return { id }
}

// ── Commitments (Todo / Task / Insight) ─────────────────────────────────────

function normalizeDetails(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed
}

function sortedCommitments(items: Commitment[]): Commitment[] {
  const active = items
    .filter((item) => !item.done)
    .sort((a, b) => {
      if (a.targetDate && b.targetDate) {
        if (a.targetDate !== b.targetDate) return a.targetDate < b.targetDate ? -1 : 1
      } else if (a.targetDate) {
        return -1
      } else if (b.targetDate) {
        return 1
      }
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
      return b.createdAt - a.createdAt
    })
  const done = items
    .filter((item) => item.done)
    .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
  return [...active, ...done]
}

function listCommitments(horizonKey: string): Commitment[] {
  const db = loadDb()
  parseWith(listCommitmentsInputSchema, { horizonKey })
  if (!horizons().some((horizon) => horizon.key === horizonKey)) {
    throw new MobileError('NOT_FOUND', '这个任务系统不存在。')
  }
  return sortedCommitments(db.commitments.filter((item) => item.horizonKey === horizonKey))
}

function createCommitment(input: unknown): Commitment {
  const db = loadDb()
  const parsed = parseWith(createCommitmentInputSchema, input)
  if (!horizons().some((horizon) => horizon.key === parsed.horizonKey)) {
    throw new MobileError('NOT_FOUND', '这个任务系统不存在。')
  }
  const nowMs = Date.now()
  const maxOrder = db.commitments.reduce((max, item) => Math.max(max, item.sortOrder), 0)
  const isInsight = parsed.horizonKey === 'insight'
  const waitReason = !isInsight && parsed.waitReason ? parsed.waitReason.trim() : null
  const commitment: Commitment = {
    id: makeId(),
    horizonKey: parsed.horizonKey,
    title: parsed.title.trim(),
    details: normalizeDetails(parsed.details),
    targetDate: parsed.targetDate ?? null,
    estimatedMinutes: isInsight ? null : (parsed.estimatedMinutes ?? null),
    waitReason: waitReason && waitReason.length > 0 ? waitReason : null,
    importance: parsed.horizonKey === 'task' ? (parsed.importance ?? null) : null,
    currentStage: null,
    stageUpdatedAt: null,
    done: false,
    completedAt: null,
    sortOrder: maxOrder + 1,
    createdAt: nowMs,
    updatedAt: nowMs
  }
  const missing = missingCommitmentFields(commitment)
  if (missing.length > 0) {
    throw new MobileError('VALIDATION', `还需要填写：${missing.join('、')}。`)
  }
  db.commitments.push(commitment)
  persist(db)
  return commitment
}

function listCommitmentProgress(id: string): CommitmentProgress[] {
  const db = loadDb()
  if (!db.commitments.some((item) => item.id === id)) {
    throw new MobileError('NOT_FOUND', '这条任务不存在或已被删除。')
  }
  return db.commitmentProgress
    .filter((item) => item.commitmentId === id)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

function addCommitmentProgress(id: string, input: unknown): CommitmentProgressResult {
  const db = loadDb()
  const parsed = parseWith(addCommitmentProgressInputSchema, input)
  const existing = db.commitments.find((item) => item.id === id)
  if (!existing) throw new MobileError('NOT_FOUND', '这条任务不存在或已被删除。')
  const nowMs = Math.max(Date.now(), existing.updatedAt + 1)
  const progress: CommitmentProgress = {
    id: makeId(),
    commitmentId: id,
    text: parsed.text,
    createdAt: nowMs
  }
  existing.currentStage = parsed.text
  existing.stageUpdatedAt = nowMs
  existing.updatedAt = nowMs
  db.commitmentProgress.push(progress)
  persist(db)
  return { commitment: existing, progress }
}

function updateCommitment(id: string, input: unknown): Commitment {
  const db = loadDb()
  const parsed = parseWith(updateCommitmentInputSchema, input)
  const existing = db.commitments.find((item) => item.id === id)
  if (!existing) throw new MobileError('NOT_FOUND', '这条任务不存在或已被删除。')
  const nowMs = Date.now()
  const touchesFields =
    parsed.title !== undefined ||
    parsed.details !== undefined ||
    parsed.estimatedMinutes !== undefined ||
    parsed.waitReason !== undefined ||
    parsed.importance !== undefined ||
    (parsed.targetDate !== undefined && existing.horizonKey !== 'insight')
  const waitReason =
    parsed.waitReason !== undefined ? (parsed.waitReason ? parsed.waitReason.trim() : null) : existing.waitReason
  const candidate: Commitment = {
    ...existing,
    title: parsed.title !== undefined ? parsed.title.trim() : existing.title,
    details: parsed.details !== undefined ? normalizeDetails(parsed.details) : existing.details,
    targetDate: parsed.targetDate !== undefined ? parsed.targetDate : existing.targetDate,
    estimatedMinutes:
      parsed.estimatedMinutes !== undefined
        ? existing.horizonKey === 'insight'
          ? null
          : parsed.estimatedMinutes
        : existing.estimatedMinutes,
    waitReason:
      existing.horizonKey === 'insight' || !waitReason || waitReason.length === 0 ? null : waitReason,
    importance:
      parsed.importance !== undefined
        ? existing.horizonKey === 'task'
          ? parsed.importance
          : null
        : existing.importance
  }
  if (touchesFields && !parsed.done) {
    const missing = missingCommitmentFields(candidate)
    if (missing.length > 0) {
      throw new MobileError('VALIDATION', `还需要填写：${missing.join('、')}。`)
    }
  }
  if (parsed.done !== undefined) {
    if (parsed.done) {
      candidate.done = true
      candidate.completedAt = candidate.completedAt ?? nowMs
    } else {
      candidate.done = false
      candidate.completedAt = null
    }
  }
  candidate.updatedAt = nowMs
  Object.assign(existing, candidate)
  persist(db)
  return existing
}

function removeCommitment(id: string): { id: string } {
  const db = loadDb()
  if (!db.commitments.some((item) => item.id === id)) {
    throw new MobileError('NOT_FOUND', '这条任务不存在或已被删除。')
  }
  db.commitments = db.commitments.filter((item) => item.id !== id)
  db.commitmentProgress = db.commitmentProgress.filter((item) => item.commitmentId !== id)
  addTombstone(db, 'commitment', id, Date.now())
  persist(db)
  return { id }
}

// ── Habits ───────────────────────────────────────────────────────────────────

function sortedHabits(items: Habit[]): Habit[] {
  return [...items].sort((a, b) => {
    if ((a.archivedAt === null) !== (b.archivedAt === null)) return a.archivedAt === null ? -1 : 1
    return a.createdAt - b.createdAt || a.name.localeCompare(b.name, 'zh-Hans-CN')
  })
}

function findHabit(db: MobileDb, id: string): Habit {
  const habit = db.habits.find((item) => item.id === id)
  if (!habit) throw new MobileError('NOT_FOUND', '这个习惯不存在或已被删除。')
  return habit
}

function assertHabitNameAvailable(db: MobileDb, name: string, exceptId?: string): void {
  const normalized = name.trim().toLocaleLowerCase()
  if (db.habits.some((item) => item.id !== exceptId && item.name.trim().toLocaleLowerCase() === normalized)) {
    throw new MobileError('VALIDATION', `已经存在名为「${name.trim()}」的习惯了。`, { field: 'name' })
  }
}

function createHabit(input: unknown): Habit {
  const db = loadDb()
  const parsed = parseWith(createHabitInputSchema, input)
  const name = parsed.name.trim()
  assertHabitNameAvailable(db, name)
  const nowMs = Date.now()
  const habit: Habit = {
    id: makeId(),
    name,
    color: parsed.color,
    icon: parsed.icon,
    weekdays: parsed.weekdays,
    archivedAt: null,
    createdAt: nowMs,
    updatedAt: nowMs
  }
  db.habits.push(habit)
  persist(db)
  return habit
}

function updateHabit(id: string, input: unknown): Habit {
  const db = loadDb()
  const parsed = parseWith(updateHabitInputSchema, input)
  const existing = findHabit(db, id)
  if (parsed.name !== undefined) {
    const name = parsed.name.trim()
    if (name !== existing.name) assertHabitNameAvailable(db, name, id)
    existing.name = name
  }
  if (parsed.color !== undefined) existing.color = parsed.color
  if (parsed.icon !== undefined) existing.icon = parsed.icon
  if (parsed.weekdays !== undefined) existing.weekdays = parsed.weekdays
  if (parsed.archived !== undefined) {
    if (parsed.archived) existing.archivedAt = existing.archivedAt ?? Date.now()
    else existing.archivedAt = null
  }
  existing.updatedAt = Date.now()
  persist(db)
  return existing
}

function removeHabit(id: string): { id: string } {
  const db = loadDb()
  findHabit(db, id)
  const nowMs = Date.now()
  const checkins = db.habitCheckins.filter((item) => item.habitId === id)
  for (const item of checkins) addTombstone(db, 'habitCheckin', item.id, nowMs)
  db.habitCheckins = db.habitCheckins.filter((item) => item.habitId !== id)
  db.habits = db.habits.filter((item) => item.id !== id)
  addTombstone(db, 'habit', id, nowMs)
  persist(db)
  return { id }
}

function toggleHabitCheckin(habitId: string, dateKey: string): HabitCheckinResult {
  const db = loadDb()
  const parsed = parseWith(toggleHabitCheckinInputSchema, { habitId, date: dateKey })
  const habit = findHabit(db, parsed.habitId)
  if (habit.archivedAt !== null) {
    throw new MobileError('VALIDATION', '这个习惯已归档，恢复后才能打卡。')
  }
  const todayKey = todayKeyInTimezone(Date.now(), currentTimezone())
  if (!isCheckinWindow(parsed.date, todayKey)) {
    throw new MobileError('VALIDATION', '只能补记最近 7 天内的习惯，不能记录未来或更早的日期。')
  }
  const id = checkinId(parsed.habitId, parsed.date)
  const existing = db.habitCheckins.find((item) => item.id === id)
  if (existing) {
    db.habitCheckins = db.habitCheckins.filter((item) => item.id !== id)
    addTombstone(db, 'habitCheckin', id, Date.now())
    persist(db)
    return { habitId: parsed.habitId, dateKey: parsed.date, checked: false, checkin: null }
  }
  const tombstone = db.tombstones.find((item) => item.entity === 'habitCheckin' && item.id === id)
  const createdAt = Math.max(Date.now(), (tombstone?.deletedAt ?? 0) + 1)
  const checkin: HabitCheckin = { id, habitId: parsed.habitId, dateKey: parsed.date, createdAt }
  db.habitCheckins.push(checkin)
  persist(db)
  return { habitId: parsed.habitId, dateKey: parsed.date, checked: true, checkin }
}

// ── Box (ideas) ──────────────────────────────────────────────────────────────

function findIdea(db: MobileDb, id: string): Idea {
  const idea = db.ideas.find((item) => item.id === id)
  if (!idea) throw new MobileError('NOT_FOUND', '这条想法不存在或已被删除。')
  return idea
}

function listIdeas(db: MobileDb, input: unknown): Idea[] {
  const parsed = parseWith(listIdeasInputSchema, input ?? {}) as {
    includeArchived?: boolean
    query?: string
    tag?: string
  }
  const query = parsed.query?.trim().toLocaleLowerCase() ?? ''
  const tag = parsed.tag?.trim().toLocaleLowerCase() ?? ''
  return db.ideas
    .filter((item) => parsed.includeArchived || item.archivedAt === null)
    .filter((item) => {
      if (tag && !item.tags.some((value) => value.toLocaleLowerCase() === tag)) return false
      if (!query) return true
      return (
        item.content.toLocaleLowerCase().includes(query) ||
        item.tags.some((value) => value.toLocaleLowerCase().includes(query))
      )
    })
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      return b.updatedAt - a.updatedAt || b.createdAt - a.createdAt
    })
}

function createIdea(input: unknown): Idea {
  const db = loadDb()
  const parsed = parseWith(createIdeaInputSchema, input)
  const nowMs = Date.now()
  const idea: Idea = {
    id: makeId(),
    content: parsed.content.trim(),
    tags: parsed.tags,
    pinned: false,
    archivedAt: null,
    createdAt: nowMs,
    updatedAt: nowMs
  }
  db.ideas.push(idea)
  persist(db)
  return idea
}

function updateIdea(id: string, input: unknown): Idea {
  const db = loadDb()
  const parsed = parseWith(updateIdeaInputSchema, input)
  const existing = findIdea(db, id)
  const nowMs = Date.now()
  if (parsed.content !== undefined) existing.content = parsed.content.trim()
  if (parsed.tags !== undefined) existing.tags = parsed.tags
  if (parsed.pinned !== undefined) existing.pinned = parsed.pinned
  if (parsed.archived !== undefined) {
    if (parsed.archived) existing.archivedAt = existing.archivedAt ?? nowMs
    else existing.archivedAt = null
  }
  existing.updatedAt = nowMs
  persist(db)
  return existing
}

function removeIdea(id: string): { id: string } {
  const db = loadDb()
  findIdea(db, id)
  const nowMs = Date.now()
  db.ideas = db.ideas.filter((item) => item.id !== id)
  addTombstone(db, 'idea', id, nowMs)
  persist(db)
  return { id }
}

// ── Insight chat: direct DeepSeek when configured, else offline local rules ──

function validateContextInsights(db: MobileDb, ids: string[]): string[] {
  const unique = [...new Set(ids)]
  const available = new Set(db.commitments.filter((item) => item.horizonKey === 'insight').map((item) => item.id))
  for (const id of unique) {
    if (!available.has(id)) throw new MobileError('NOT_FOUND', '引用的 Insight 不存在或已被删除，请重新选择。')
  }
  return unique
}

async function runMobileChat(input: unknown, onDelta: (delta: string) => void): Promise<AiChatReply> {
  const db = loadDb()
  const parsed = parseWith(sendChatInputSchema, input)
  const nowMs = Date.now()
  let conversation: AiConversation
  let history: AiChatMessage[]
  let prompt = parsed.content

  if (parsed.conversationId) {
    const found = db.conversations.find((item) => item.id === parsed.conversationId)
    if (!found) throw new MobileError('NOT_FOUND', '这条对话不存在或已被删除。')
    conversation = found
    history = db.messages
      .filter((item) => item.conversationId === conversation.id)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    if (parsed.regenerate === true) {
      while (history.length > 0 && history[history.length - 1]?.role === 'assistant') {
        const removed = history.pop()!
        db.messages = db.messages.filter((item) => item.id !== removed.id)
        addTombstone(db, 'message', removed.id, nowMs)
      }
      const last = history[history.length - 1]
      if (!last || last.role !== 'user') {
        throw new MobileError('VALIDATION', '没有找到可以重新生成的问题。')
      }
      if (last.content.trim() !== parsed.content.trim()) {
        throw new MobileError('VALIDATION', '要重新生成的内容与最后一条提问不一致。')
      }
      prompt = last.content
    } else {
      const userMessage: AiChatMessage = {
        id: makeId(),
        conversationId: conversation.id,
        role: 'user',
        content: parsed.content,
        model: null,
        createdAt: nowMs,
        updatedAt: nowMs
      }
      db.messages.push(userMessage)
      history = [...history, userMessage]
    }
  } else {
    if (parsed.regenerate === true) throw new MobileError('VALIDATION', '新对话不能直接重新生成。')
    const contextIds = validateContextInsights(db, parsed.contextInsightIds ?? [])
    conversation = {
      id: makeId(),
      title: titleFromMessage(parsed.content),
      contextInsightIds: contextIds,
      model: LOCAL_CHAT_MODEL,
      createdAt: nowMs,
      updatedAt: nowMs
    }
    db.conversations.push(conversation)
    const userMessage: AiChatMessage = {
      id: makeId(),
      conversationId: conversation.id,
      role: 'user',
      content: parsed.content,
      model: null,
      createdAt: nowMs,
      updatedAt: nowMs
    }
    db.messages.push(userMessage)
    history = [userMessage]
  }

  const contextIds =
    parsed.contextInsightIds !== undefined
      ? validateContextInsights(db, parsed.contextInsightIds)
      : conversation.contextInsightIds
  const insightPool = db.commitments.filter((item) => item.horizonKey === 'insight')
  const insights = contextIds
    .map((id) => insightPool.find((item) => item.id === id))
    .filter((item): item is Commitment => Boolean(item))
  const historyForModel = history.map((item) => ({ role: item.role, content: item.content }))
  const aiSettings = await getMobileAiSettings()
  let replyText: string
  let replyModel: string
  if (aiSettings.configured) {
    try {
      const result = await mobileDeepSeekChat(buildInsightChatTurns(historyForModel, insights))
      replyText = result.content
      replyModel = result.model
    } catch (error) {
      // Keep the already-recorded user message / regeneration state consistent
      // even when the network request fails.
      persist(db)
      throw error
    }
  } else {
    replyText = generateLocalChatReply({
      content: prompt,
      insights,
      history: historyForModel.slice(0, -1)
    })
    replyModel = LOCAL_CHAT_MODEL
  }
  const replyAt = Math.max(Date.now(), nowMs + 1)
  const assistant: AiChatMessage = {
    id: makeId(),
    conversationId: conversation.id,
    role: 'assistant',
    content: replyText,
    model: replyModel,
    createdAt: replyAt,
    updatedAt: replyAt
  }
  db.messages.push(assistant)
  conversation.contextInsightIds = contextIds
  conversation.model = replyModel
  conversation.updatedAt = replyAt
  persist(db)
  onDelta(replyText)
  return { conversationId: conversation.id, stopped: false }
}

function listConversations(db: MobileDb, limit = 50): AiConversationSummary[] {
  const safeLimit = Math.max(1, Math.min(100, limit))
  return [...db.conversations]
    .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
    .slice(0, safeLimit)
    .map((conversation) => {
      const messages = db.messages
        .filter((item) => item.conversationId === conversation.id)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      const clean = (messages[messages.length - 1]?.content ?? '').replace(/\s+/g, ' ').trim()
      return {
        ...conversation,
        preview: clean.length > 72 ? `${clean.slice(0, 72)}…` : clean,
        messageCount: messages.length
      }
    })
}

function getConversation(db: MobileDb, id: string): AiConversationDetail {
  const conversation = db.conversations.find((item) => item.id === id)
  if (!conversation) throw new MobileError('NOT_FOUND', '这条对话不存在或已被删除。')
  const messages = db.messages
    .filter((item) => item.conversationId === id)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  return { conversation, messages }
}

function renameConversation(input: unknown): AiConversation {
  const db = loadDb()
  const parsed = parseWith(renameConversationInputSchema, input)
  const conversation = db.conversations.find((item) => item.id === parsed.id)
  if (!conversation) throw new MobileError('NOT_FOUND', '这条对话不存在或已被删除。')
  conversation.title = parsed.title
  conversation.updatedAt = Date.now()
  persist(db)
  return conversation
}

function removeConversation(id: string): { id: string; deletedMessageIds: string[] } {
  const db = loadDb()
  if (!db.conversations.some((item) => item.id === id)) {
    throw new MobileError('NOT_FOUND', '这条对话不存在或已被删除。')
  }
  const nowMs = Date.now()
  const deletedMessageIds = db.messages.filter((item) => item.conversationId === id).map((item) => item.id)
  for (const messageId of deletedMessageIds) addTombstone(db, 'message', messageId, nowMs)
  db.messages = db.messages.filter((item) => item.conversationId !== id)
  db.conversations = db.conversations.filter((item) => item.id !== id)
  addTombstone(db, 'conversation', id, nowMs)
  persist(db)
  return { id, deletedMessageIds }
}

function removeMessage(id: string): { id: string; deletedIds: string[] } {
  const db = loadDb()
  const row = db.messages.find((item) => item.id === id)
  if (!row) throw new MobileError('NOT_FOUND', '这条消息不存在或已被删除。')
  const ids = [row.id]
  if (row.role === 'user') {
    const sorted = db.messages
      .filter((item) => item.conversationId === row.conversationId)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    const index = sorted.findIndex((item) => item.id === row.id)
    const next = sorted.slice(index + 1).find((item) => item.role === 'assistant')
    if (next) ids.push(next.id)
  }
  const nowMs = Date.now()
  for (const messageId of ids) addTombstone(db, 'message', messageId, nowMs)
  db.messages = db.messages.filter((item) => !ids.includes(item.id))
  const conversation = db.conversations.find((item) => item.id === row.conversationId)
  if (conversation) conversation.updatedAt = nowMs
  persist(db)
  return { id, deletedIds: ids }
}

// ── Reflection reports: local rules or direct DeepSeek ───────────────────────

function generateLocalReport(input: unknown): AiReport {
  const db = loadDb()
  const parsed = parseWith(generateReportInputSchema, input) as {
    startDate: string
    endDate: string
    includeCommitments: boolean
  }
  const analytics = analyticsSummary({ startDate: parsed.startDate, endDate: parsed.endDate })
  if (analytics.recordedMs <= 0 || analytics.byCategory.length === 0) {
    throw new MobileError('NO_DATA', '这个时间段还没有已记录的时间，先去记一笔，再回来生成复盘吧。')
  }
  const includeCommitments = parsed.includeCommitments === true
  const horizonList = includeCommitments ? horizons() : []
  const commitmentsByHorizon: Record<string, Commitment[]> = {}
  for (const horizon of horizonList) {
    commitmentsByHorizon[horizon.key] = listCommitments(horizon.key)
  }
  const nowMs = Date.now()
  const snapshot = buildSnapshot({
    analytics,
    nowMs,
    timezone: currentTimezone(),
    includeCommitments,
    horizons: horizonList,
    commitmentsByHorizon
  })
  const content = aiReportContentSchema.parse(generateLocalReportContent(snapshot))
  const report: AiReport = {
    id: makeId(),
    startDate: parsed.startDate,
    endDate: parsed.endDate,
    model: LOCAL_REPORT_MODEL,
    includeCommitments,
    content,
    snapshot,
    createdAt: nowMs
  }
  db.reports.push(report)
  persist(db)
  return report
}

async function generateDeepSeekReport(input: unknown): Promise<AiReport> {
  const db = loadDb()
  const parsed = parseWith(generateReportInputSchema, input) as {
    startDate: string
    endDate: string
    includeCommitments: boolean
  }
  const analytics = analyticsSummary({ startDate: parsed.startDate, endDate: parsed.endDate })
  if (analytics.recordedMs <= 0 || analytics.byCategory.length === 0) {
    throw new MobileError('NO_DATA', '这个时间段还没有已记录的时间，先去记一笔，再回来生成复盘吧。')
  }
  const includeCommitments = parsed.includeCommitments === true
  const horizonList = includeCommitments ? horizons() : []
  const commitmentsByHorizon: Record<string, Commitment[]> = {}
  for (const horizon of horizonList) {
    commitmentsByHorizon[horizon.key] = listCommitments(horizon.key)
  }
  const nowMs = Date.now()
  const snapshot = buildSnapshot({
    analytics,
    nowMs,
    timezone: currentTimezone(),
    includeCommitments,
    horizons: horizonList,
    commitmentsByHorizon
  })
  const generated = await mobileDeepSeekReport(snapshot)
  const report: AiReport = {
    id: makeId(),
    startDate: parsed.startDate,
    endDate: parsed.endDate,
    model: generated.model,
    includeCommitments,
    content: generated.content,
    snapshot,
    createdAt: nowMs
  }
  db.reports.push(report)
  persist(db)
  return report
}

function summaryOfReport(report: AiReport): AiReportSummary {
  return {
    id: report.id,
    startDate: report.startDate,
    endDate: report.endDate,
    model: report.model,
    includeCommitments: report.includeCommitments,
    summary: report.content.summary,
    coverage: report.snapshot.coverage,
    recordedHours: report.snapshot.recordedHours,
    elapsedHours: report.snapshot.elapsedHours,
    createdAt: report.createdAt
  }
}

function listReports(db: MobileDb, limit = 30): AiReportSummary[] {
  return [...db.reports]
    .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
    .slice(0, Math.max(1, Math.min(100, limit)))
    .map(summaryOfReport)
}

function getReport(id: string): AiReport {
  const db = loadDb()
  const report = db.reports.find((item) => item.id === id)
  if (!report) throw new MobileError('NOT_FOUND', '这份复盘报告不存在或已被删除。')
  return report
}

function removeReport(id: string): { id: string } {
  const db = loadDb()
  if (!db.reports.some((item) => item.id === id)) {
    throw new MobileError('NOT_FOUND', '这份复盘报告不存在或已被删除。')
  }
  db.reports = db.reports.filter((item) => item.id !== id)
  addTombstone(db, 'report', id, Date.now())
  persist(db)
  return { id }
}

// ── Plaintext file sync ──────────────────────────────────────────────────────

function localPayload(db: MobileDb): SyncPayload {
  return normalizePayload({
    format: SYNC_FORMAT,
    version: SYNC_VERSION,
    exportedAt: Date.now(),
    categories: db.categories,
    entries: db.entries,
    commitments: db.commitments,
    commitmentProgress: db.commitmentProgress,
    reports: db.reports,
    habits: db.habits,
    habitCheckins: db.habitCheckins,
    ideas: db.ideas,
    conversations: db.conversations,
    messages: db.messages,
    tombstones: db.tombstones
  })
}

function syncStatus(db: MobileDb): SyncStatus {
  return {
    available: false,
    folderPath: null,
    folderLabel: Capacitor.getPlatform() === 'android' ? '手机文件' : '浏览器文件',
    fileName: SYNC_FILE_NAME,
    lastSyncAt: db.lastSyncAt,
    lastResult: db.lastResult,
    exists: true
  }
}

function isShareCancel(error: unknown): boolean {
  return /cancel/i.test(error instanceof Error ? error.message : String(error))
}

async function exportPlaintext(): Promise<{ fileName: string; counts: MergeStats['counts'] }> {
  const db = loadDb()
  const payload = localPayload(db)
  const text = JSON.stringify(payload, null, 2)
  const fileName = SYNC_FILE_NAME
  if (Capacitor.isNativePlatform()) {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
    const { Share } = await import('@capacitor/share')
    const written = await Filesystem.writeFile({
      path: fileName,
      data: text,
      directory: Directory.Cache,
      encoding: Encoding.UTF8
    })
    const uri =
      written.uri ||
      (
        await Filesystem.getUri({
          path: fileName,
          directory: Directory.Cache
        })
      ).uri
    try {
      await Share.share({
        title: 'Reflect 明文同步文件',
        dialogTitle: '保存或发送到网盘',
        files: [uri]
      })
    } catch (error) {
      if (isShareCancel(error)) return { fileName, counts: countPayload(payload) }
      throw error
    }
  } else {
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1500)
  }
  const at = Date.now()
  db.lastSyncAt = at
  db.lastResult = {
    at,
    direction: 'pushed',
    stats: {
      added: 0,
      updated: 0,
      deleted: 0,
      changed: true,
      counts: countPayload(payload)
    }
  }
  persist(db)
  return { fileName, counts: countPayload(payload) }
}

function pickTextFile(): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    // Android document providers often report .json downloads as
    // application/octet-stream, so the native picker accepts any file and
    // lets parseSyncPayloadText validate the content.
    input.accept = Capacitor.isNativePlatform() ? '*/*' : '.json,application/json,text/plain'
    input.style.display = 'none'
    document.body.appendChild(input)
    const cleanup = (): void => {
      input.remove()
    }
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (!file) {
        cleanup()
        resolve(null)
        return
      }
      file
        .text()
        .then((text) => {
          cleanup()
          resolve({ name: file.name, text })
        })
        .catch((error: unknown) => {
          cleanup()
          reject(error)
        })
    })
    input.addEventListener('cancel', () => {
      cleanup()
      resolve(null)
    })
    input.click()
  })
}

async function importPlaintext(): Promise<{ fileName: string; stats: MergeStats } | null> {
  const picked = await pickTextFile()
  if (!picked) return null
  if (picked.text.length > 30 * 1024 * 1024) {
    throw new MobileError('VALIDATION', '同步文件超过 30MB，无法导入。')
  }
  let remote: SyncPayload
  try {
    remote = parseSyncPayloadText(picked.text)
  } catch (error) {
    throw new MobileError('VALIDATION', error instanceof Error ? error.message : '同步文件无法读取。')
  }
  const db = loadDb()
  const local = localPayload(db)
  const { payload, stats } = mergePayloads(local, remote)
  db.categories = payload.categories
  db.entries = payload.entries
  db.commitments = payload.commitments
  db.commitmentProgress = payload.commitmentProgress
  db.reports = payload.reports
  db.habits = payload.habits
  db.habitCheckins = payload.habitCheckins
  db.ideas = payload.ideas
  db.conversations = payload.conversations
  db.messages = payload.messages
  db.tombstones = payload.tombstones
  const at = Date.now()
  db.lastSyncAt = at
  db.lastResult = { at, direction: 'pulled', stats }
  persist(db)
  return { fileName: picked.name, stats }
}

// ── Public adapter ───────────────────────────────────────────────────────────

export function isMobileRuntime(): boolean {
  // Desktop-shell UI checks can opt into desktop-only affordances in a plain
  // browser (used by the window-less shortcut regression preview). Native
  // Capacitor and normal mobile previews never set this flag.
  if (
    typeof window !== 'undefined' &&
    (window as unknown as { __REFLECT_E2E_DESKTOP__?: boolean }).__REFLECT_E2E_DESKTOP__ === true
  ) {
    return false
  }
  return !HAS_ELECTRON_BRIDGE
}

export function createMobileReflectApi(): ReflectApi {
  return {
    app: {
      info: () =>
        Promise.resolve(
          ok({
            version: '1.2.0',
            isPackaged: Capacitor.isNativePlatform(),
            platform: Capacitor.getPlatform()
          })
        ),
      rendererReady: () => Promise.resolve(ok(true)),
      onReminder: () => () => undefined
    },
    categories: {
      list: () => wrap(() => listCategories(loadDb())),
      create: (input) => wrap(() => createCategory(input)),
      update: (id, input) => wrap(() => updateCategory(id, input)),
      remove: (id) => wrap(() => removeCategory(id))
    },
    entries: {
      list: (query) => wrap(() => listEntries(query)),
      create: (input) => wrap(() => createEntry(input)),
      update: (id, input) => wrap(() => updateEntry(id, input)),
      remove: (id) => wrap(() => removeEntry(id))
    },
    analytics: {
      summary: (query) => wrap(() => analyticsSummary(query))
    },
    horizons: {
      list: () => Promise.resolve(ok(horizons()))
    },
    commitments: {
      list: (horizonKey) => wrap(() => listCommitments(horizonKey)),
      create: (input) => wrap(() => createCommitment(input)),
      update: (id, input) => wrap(() => updateCommitment(id, input)),
      remove: (id) => wrap(() => removeCommitment(id)),
      listProgress: (id) => wrap(() => listCommitmentProgress(id)),
      addProgress: (id, input) => wrap(() => addCommitmentProgress(id, input))
    },
    habits: {
      list: () => wrap(() => sortedHabits(loadDb().habits)),
      create: (input) => wrap(() => createHabit(input)),
      update: (id, input) => wrap(() => updateHabit(id, input)),
      remove: (id) => wrap(() => removeHabit(id)),
      listCheckins: () => wrap(() => [...loadDb().habitCheckins]),
      toggleCheckin: (input) => {
        const parsed = parseWith(toggleHabitCheckinInputSchema, input)
        return wrap(() => toggleHabitCheckin(parsed.habitId, parsed.date))
      }
    },
    ideas: {
      list: (input) => wrap(() => listIdeas(loadDb(), input ?? {})),
      create: (input) => wrap(() => createIdea(input)),
      update: (id, input) => wrap(() => updateIdea(id, input)),
      remove: (id) => wrap(() => removeIdea(id))
    },
    ai: {
      getSettings: () => wrap(() => getMobileAiSettings()),
      saveSettings: (input) =>
        wrap(() => saveMobileAiSettings(parseWith(saveAiSettingsInputSchema, input))),
      clearKey: () => wrap(() => clearMobileAiKey()),
      testConnection: () => wrap(() => testMobileAiConnection()),
      generateReport: (input) => wrap(() => generateDeepSeekReport(input)),
      generateLocalReport: (input) => wrap(() => generateLocalReport(input)),
      removeReport: (id) => wrap(() => removeReport(id)),
      listReports: (limit) => wrap(() => listReports(loadDb(), limit)),
      getReport: (id) => wrap(() => getReport(id)),
      chat: (input, onDelta) => wrap(() => runMobileChat(input, onDelta)),
      cancelChat: () => Promise.resolve(ok({ cancelled: false })),
      listConversations: (limit) => {
        const parsed = parseWith(listConversationsInputSchema, limit === undefined ? {} : { limit })
        return wrap(() => listConversations(loadDb(), parsed.limit ?? 50))
      },
      getConversation: (id) => wrap(() => getConversation(loadDb(), id)),
      renameConversation: (input) => wrap(() => renameConversation(input)),
      removeConversation: (id) => wrap(() => removeConversation(id)),
      removeMessage: (id) => wrap(() => removeMessage(id))
    },
    sync: {
      getStatus: () => wrap(() => syncStatus(loadDb())),
      chooseFolder: () =>
        Promise.resolve(
          fail({
            code: 'VALIDATION',
            message: '手机端没有可选的同步文件夹，请使用「导出明文文件 / 导入明文文件」。'
          })
        ),
      setFolder: () =>
        Promise.resolve(
          fail({
            code: 'VALIDATION',
            message: '手机端没有可选的同步文件夹，请使用「导出明文文件 / 导入明文文件」。'
          })
        ),
      clearFolder: () => wrap(() => syncStatus(loadDb())),
      openFolder: () =>
        Promise.resolve(
          fail({
            code: 'VALIDATION',
            message: '手机端请使用「导出明文文件 / 导入明文文件」访问同步文件。'
          })
        ),
      now: () =>
        Promise.resolve(
          fail({
            code: 'VALIDATION',
            message: '手机端没有后台同步文件夹，请使用「导出明文文件 / 导入明文文件」。'
          })
        ),
      exportFile: () => wrap(async () => exportPlaintext()),
      importFile: () => wrap(async () => importPlaintext())
    },
    prefs: {
      get: () => wrap(() => loadDb().prefs),
      update: (input) =>
        wrap(() => {
          const parsed = parseWith(updatePrefsInputSchema, input)
          const db = loadDb()
          if (parsed.autoLaunch !== undefined) {
            db.prefs.autoLaunch = parsed.autoLaunch
            db.prefs.loginItemEnabled = parsed.autoLaunch
          }
          if (parsed.reminderEnabled !== undefined) db.prefs.reminderEnabled = parsed.reminderEnabled
          if (parsed.reminderTime !== undefined) db.prefs.reminderTime = parsed.reminderTime
          if (parsed.soundEnabled !== undefined) db.prefs.soundEnabled = parsed.soundEnabled
          persist(db)
          return db.prefs
        }),
      snooze: () => Promise.resolve(ok({ scheduled: false }))
    }
  }
}
