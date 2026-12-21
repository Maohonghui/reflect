import type { z } from 'zod'
import type { PeriodPresetId } from './date'
import type { aiReportContentSchema } from './contracts'

export type ErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'OVERLAP'
  | 'PRESET_IMMUTABLE'
  | 'AI_NOT_CONFIGURED'
  | 'AI_AUTH'
  | 'AI_BALANCE'
  | 'AI_RATE_LIMIT'
  | 'AI_NETWORK'
  | 'AI_TIMEOUT'
  | 'AI_INVALID_RESPONSE'
  | 'AI_UPSTREAM'
  | 'NO_DATA'
  | 'INTERNAL'

export interface AppErrorPayload {
  code: ErrorCode
  message: string
  details?: unknown
}

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: AppErrorPayload }

export interface PeriodQuery {
  startDate: string
  endDate: string
}

export type PeriodPreset = PeriodPresetId

// ── Categories & time entries ────────────────────────────────────────────────

export interface Category {
  id: string
  name: string
  color: string
  isPreset: boolean
  sortOrder: number
  archivedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface CategoryRemoveResult {
  outcome: 'deleted' | 'archived'
  category: Category | null
}

export interface TimeEntryView {
  id: string
  categoryId: string
  categoryName: string
  categoryColor: string
  categoryArchived: boolean
  startAt: number
  endAt: number
  note: string | null
  createdAt: number
  updatedAt: number
}

export interface EntryConflict {
  id: string
  startAt: number
  endAt: number
  categoryName: string
}

export interface EntryListDay {
  date: string
  startAt: number
  endAt: number
  totalMs: number
}

export interface EntryListResult {
  range: PeriodQuery
  rangeStartAt: number
  rangeEndExclusiveAt: number
  effectiveEndAt: number
  elapsedMs: number
  recordedMs: number
  unrecordedMs: number
  entries: TimeEntryView[]
  days: EntryListDay[]
}

// ── Analytics ────────────────────────────────────────────────────────────────

export interface CategorySlice {
  categoryId: string
  categoryName: string
  categoryColor: string
  categoryArchived: boolean
  ms: number
  shareOfRecorded: number
  shareOfElapsed: number
}

export interface DailyActivity {
  date: string
  startAt: number
  endAt: number
  totalMs: number
  elapsedMs: number
  recordedMs: number
  unrecordedMs: number
  byCategory: CategorySlice[]
}

export interface AnalyticsSummary {
  range: PeriodQuery
  rangeStartAt: number
  rangeEndExclusiveAt: number
  effectiveEndAt: number
  elapsedMs: number
  recordedMs: number
  unrecordedMs: number
  entryCount: number
  byCategory: CategorySlice[]
  days: DailyActivity[]
}

// ── Commitments (Todo / Task / Insight) ──────────────────────────────────────

export interface Horizon {
  key: string
  name: string
  zhName: string
  description: string
  placeholder: string
  color: string
  sortOrder: number
}

export interface Commitment {
  id: string
  horizonKey: string
  title: string
  details: string | null
  targetDate: string | null
  done: boolean
  completedAt: number | null
  sortOrder: number
  createdAt: number
  updatedAt: number
}

// ── AI reflection ────────────────────────────────────────────────────────────

export type AiKeySource = 'env' | 'local' | null

export interface AiSettingsPublic {
  configured: boolean
  source: AiKeySource
  keyHint: string | null
  baseUrl: string
  model: string
  encryptionAvailable: boolean
  /** True when the effective key survives an app restart (env or encrypted). */
  persisted: boolean
  warning: string | null
}

export interface AiTestResult {
  latencyMs: number
  models: string[]
}

export type AiReportContent = z.infer<typeof aiReportContentSchema>

export interface AiSnapshotSlice {
  categoryId: string
  categoryName: string
  durationHours: number
  shareOfRecorded: number
  shareOfElapsed: number
  archived: boolean
}

export interface AiSnapshotDay {
  date: string
  weekday: string
  elapsedHours: number
  recordedHours: number
  unrecordedHours: number
  categories: Array<{ name: string; hours: number }>
}

export interface AiSnapshotCommitments {
  included: boolean
  goals: Array<{
    horizonKey: string
    horizonName: string
    activeCount: number
    doneCount: number
    items: Array<{
      title: string
      targetDate: string | null
      done: boolean
    }>
    truncated: boolean
  }>
}

export interface AiSnapshot {
  generatedAt: string
  timezone: string
  range: PeriodQuery
  rangeNote: string
  elapsedHours: number
  recordedHours: number
  unrecordedHours: number
  coverage: number
  entryCount: number
  byCategory: AiSnapshotSlice[]
  /** At most the most recent 31 days, even when the range is longer. */
  days: AiSnapshotDay[]
  dailyTruncated: boolean
  commitments: AiSnapshotCommitments
  dataNotes: string[]
}

export interface AiReport {
  id: string
  startDate: string
  endDate: string
  model: string
  includeCommitments: boolean
  content: AiReportContent
  snapshot: AiSnapshot
  createdAt: number
}

export interface AiReportSummary {
  id: string
  startDate: string
  endDate: string
  model: string
  includeCommitments: boolean
  summary: string
  coverage: number
  recordedHours: number
  elapsedHours: number
  createdAt: number
}

// ── Desktop preferences & reminders ──────────────────────────────────────────

export interface DesktopPrefs {
  autoLaunch: boolean
  loginItemEnabled: boolean
  reminderEnabled: boolean
  reminderTime: string
  soundEnabled: boolean
}

export type ReminderKind = 'daily' | 'snooze'

export interface ReminderEvent {
  kind: ReminderKind
  scheduledTime: string
  firedAt: number
  soundEnabled: boolean
}

export interface AppInfo {
  version: string
  isPackaged: boolean
  platform: string
}

export interface ReminderSettingsInput {
  reminderEnabled: boolean
  reminderTime: string
  soundEnabled: boolean
}

// ── Plaintext backup & cloud-folder sync ─────────────────────────────────────

/** Stored (not joined) shape of a time entry. This is what sync files carry. */
export interface StoredTimeEntry {
  id: string
  categoryId: string
  startAt: number
  endAt: number
  note: string | null
  createdAt: number
  updatedAt: number
}

export type SyncEntity = 'category' | 'entry' | 'commitment' | 'report'

export interface SyncTombstone {
  entity: SyncEntity
  id: string
  deletedAt: number
}

/**
 * Human-readable, deliberately UNENCRYPTED sync/backup document.
 * API keys, AI settings and app preferences are never part of this payload.
 */
export interface SyncPayload {
  format: 'shijian-sync'
  version: 1
  exportedAt: number
  categories: Category[]
  entries: StoredTimeEntry[]
  commitments: Commitment[]
  reports: AiReport[]
  tombstones: SyncTombstone[]
}

export interface SyncCounts {
  categories: number
  entries: number
  commitments: number
  reports: number
  tombstones: number
}

export interface MergeStats {
  added: number
  updated: number
  deleted: number
  changed: boolean
  counts: SyncCounts
}

export type SyncDirection = 'pushed' | 'pulled' | 'merged' | 'unchanged'

export interface SyncStatus {
  available: boolean
  folderPath: string | null
  folderLabel: string | null
  fileName: string
  lastSyncAt: number | null
  lastResult: { at: number; direction: SyncDirection; stats: MergeStats } | null
  exists: boolean
}

export interface SyncResult {
  at: number
  direction: SyncDirection
  stats: MergeStats
}

export interface ExportResult {
  fileName: string
  path?: string | null
  counts: SyncCounts
}

export interface ImportResult {
  fileName: string
  stats: MergeStats
}
