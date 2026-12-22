import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { aiReportContentSchema } from '@shared/contracts'
import {
  SYNC_FILE_NAME,
  SYNC_FORMAT,
  SYNC_VERSION,
  countPayload,
  mergePayloads,
  normalizePayload,
  parseSyncPayloadText,
  payloadsEqual
} from '@shared/sync'
import type {
  AiReport,
  Category,
  Commitment,
  CommitmentProgress,
  ExportResult,
  ImportResult,
  MergeStats,
  StoredTimeEntry,
  SyncDirection,
  SyncPayload,
  SyncResult,
  SyncStatus,
  SyncTombstone
} from '@shared/types'
import { AppError } from '../../errors'
import { mapCategoryRow, type CategoryRow } from '../categories'
import type { SettingsStore } from '../settings-store'

const KEY_FOLDER = 'sync.folderPath'
const KEY_LAST_SYNC = 'sync.lastSyncAt'
const KEY_LAST_RESULT = 'sync.lastResult'

interface RawEntryRow {
  id: string
  category_id: string
  start_at: number
  end_at: number
  note: string | null
  created_at: number
  updated_at: number
}

interface RawCommitmentRow {
  id: string
  horizon_key: string
  title: string
  details: string | null
  target_date: string | null
  estimated_minutes: number | null
  wait_reason: string | null
  importance: number | null
  current_stage: string | null
  stage_updated_at: number | null
  done: number
  completed_at: number | null
  sort_order: number
  created_at: number
  updated_at: number
}

interface RawReportRow {
  id: string
  start_date: string
  end_date: string
  model: string
  include_commitments: number
  snapshot_json: string
  content_json: string
  created_at: number
}

interface RawTombstoneRow {
  entity: SyncTombstone['entity']
  id: string
  deleted_at: number
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Plaintext file-folder sync. The user explicitly asked for a human-readable
 * JSON file that can travel through a cloud drive with no encryption layer, so
 * this service neither encrypts the payload nor stores credentials/preferences.
 */
export class SyncService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly store: SettingsStore,
    private readonly now: () => number = Date.now
  ) {}

  getStatus(): SyncStatus {
    const folderPath = this.store.get(KEY_FOLDER) || null
    let lastResult: SyncResult | null = null
    const rawLastResult = this.store.get(KEY_LAST_RESULT)
    if (rawLastResult) {
      try {
        const parsed = JSON.parse(rawLastResult) as SyncResult
        if (parsed && typeof parsed.at === 'number' && typeof parsed.direction === 'string') {
          lastResult = parsed
        }
      } catch {
        lastResult = null
      }
    }
    const rawLastSync = this.store.get(KEY_LAST_SYNC)
    const lastSyncAt = rawLastSync && Number.isFinite(Number(rawLastSync)) ? Number(rawLastSync) : null
    return {
      available: true,
      folderPath,
      folderLabel: folderPath ? basename(folderPath) || folderPath : null,
      fileName: SYNC_FILE_NAME,
      lastSyncAt,
      lastResult,
      exists: folderPath ? existsSync(join(folderPath, SYNC_FILE_NAME)) : false
    }
  }

  setFolder(folderPath: string): SyncStatus {
    const input = typeof folderPath === 'string' ? folderPath.trim() : ''
    if (!input) throw new AppError('VALIDATION', '请选择一个同步文件夹。')
    const resolved = resolve(input)
    try {
      if (existsSync(resolved)) {
        if (!statSync(resolved).isDirectory()) {
          throw new Error('目标不是文件夹')
        }
      } else {
        mkdirSync(resolved, { recursive: true })
      }
    } catch (error) {
      throw new AppError('VALIDATION', `无法使用这个同步文件夹：${errorMessage(error)}`)
    }
    const previous = this.store.get(KEY_FOLDER)
    this.store.set(KEY_FOLDER, resolved)
    if (previous !== resolved) {
      this.store.delete(KEY_LAST_SYNC)
      this.store.delete(KEY_LAST_RESULT)
    }
    return this.getStatus()
  }

  clearFolder(): SyncStatus {
    this.store.delete(KEY_FOLDER)
    this.store.delete(KEY_LAST_SYNC)
    this.store.delete(KEY_LAST_RESULT)
    return this.getStatus()
  }

  /** Create (if necessary) and return the configured sync folder for "open folder". */
  ensureFolder(): string {
    const folderPath = this.store.get(KEY_FOLDER)
    if (!folderPath) throw new AppError('VALIDATION', '还没有设置同步文件夹。')
    try {
      mkdirSync(folderPath, { recursive: true })
    } catch (error) {
      throw new AppError('VALIDATION', `无法打开同步文件夹：${errorMessage(error)}`)
    }
    return folderPath
  }

  /** Build a complete snapshot of user data; never includes settings or secrets. */
  buildPayload(exportedAt: number = this.now()): SyncPayload {
    const categories = (
      this.db.prepare('SELECT * FROM categories').all() as unknown as CategoryRow[]
    ).map(mapCategoryRow)
    const entries: StoredTimeEntry[] = (
      this.db.prepare('SELECT * FROM time_entries').all() as unknown as RawEntryRow[]
    ).map((row) => ({
      id: row.id,
      categoryId: row.category_id,
      startAt: row.start_at,
      endAt: row.end_at,
      note: row.note,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }))
    const commitments: Commitment[] = (
      this.db.prepare('SELECT * FROM commitments').all() as unknown as RawCommitmentRow[]
    ).map((row) => ({
      id: row.id,
      horizonKey: row.horizon_key as Commitment['horizonKey'],
      title: row.title,
      details: row.details,
      targetDate: row.target_date,
      estimatedMinutes: row.estimated_minutes ?? null,
      waitReason: row.wait_reason ?? null,
      importance: row.importance ?? null,
      currentStage: row.current_stage ?? null,
      stageUpdatedAt: row.stage_updated_at ?? null,
      done: row.done === 1,
      completedAt: row.completed_at,
      sortOrder: row.sort_order,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }))
    const commitmentProgress: CommitmentProgress[] = (
      this.db
        .prepare('SELECT * FROM commitment_progress ORDER BY created_at ASC, id ASC')
        .all() as unknown as Array<{
        id: string
        commitment_id: string
        text: string
        created_at: number
      }>
    ).map((row) => ({
      id: row.id,
      commitmentId: row.commitment_id,
      text: row.text,
      createdAt: row.created_at
    }))
    const reports: AiReport[] = []
    const reportRows = this.db
      .prepare('SELECT * FROM ai_reports ORDER BY created_at ASC, id ASC')
      .all() as unknown as RawReportRow[]
    for (const row of reportRows) {
      try {
        const content = aiReportContentSchema.parse(JSON.parse(row.content_json))
        const snapshot = JSON.parse(row.snapshot_json) as AiReport['snapshot']
        reports.push({
          id: row.id,
          startDate: row.start_date,
          endDate: row.end_date,
          model: row.model,
          includeCommitments: row.include_commitments === 1,
          content,
          snapshot,
          createdAt: row.created_at
        })
      } catch (error) {
        console.error('[reflect] skipped unreadable AI report during export:', row.id, error)
      }
    }
    const tombstones: SyncTombstone[] = (
      this.db.prepare('SELECT * FROM sync_tombstones').all() as unknown as RawTombstoneRow[]
    ).map((row) => ({ entity: row.entity, id: row.id, deletedAt: row.deleted_at }))
    const habits = (
      this.db.prepare('SELECT * FROM habits ORDER BY created_at ASC, id ASC').all() as unknown as Array<{
        id: string; name: string; color: string; icon: string; weekdays_json: string
        archived_at: number | null; created_at: number; updated_at: number
      }>
    ).map((row) => ({
      id: row.id, name: row.name, color: row.color, icon: row.icon,
      weekdays: JSON.parse(row.weekdays_json) as number[],
      archivedAt: row.archived_at, createdAt: row.created_at, updatedAt: row.updated_at
    }))
    const habitCheckins = (
      this.db.prepare('SELECT * FROM habit_checkins ORDER BY date_key ASC, id ASC').all() as unknown as Array<{
        id: string; habit_id: string; date_key: string; created_at: number
      }>
    ).map((row) => ({ id: row.id, habitId: row.habit_id, dateKey: row.date_key, createdAt: row.created_at }))
    const ideas = (
      this.db.prepare('SELECT * FROM ideas ORDER BY created_at ASC, id ASC').all() as unknown as Array<{
        id: string; content: string; tags_json: string; pinned: number; archived_at: number | null
        created_at: number; updated_at: number
      }>
    ).map((row) => ({
      id: row.id, content: row.content, tags: JSON.parse(row.tags_json) as string[],
      pinned: row.pinned === 1, archivedAt: row.archived_at, createdAt: row.created_at, updatedAt: row.updated_at
    }))
    const conversations = (
      this.db.prepare('SELECT * FROM ai_conversations ORDER BY created_at ASC, id ASC').all() as unknown as Array<{
        id: string; title: string; context_insight_ids_json: string; model: string | null
        created_at: number; updated_at: number
      }>
    ).map((row) => ({
      id: row.id, title: row.title, contextInsightIds: JSON.parse(row.context_insight_ids_json) as string[],
      model: row.model, createdAt: row.created_at, updatedAt: row.updated_at
    }))
    const messages = (
      this.db.prepare('SELECT * FROM ai_chat_messages ORDER BY created_at ASC, id ASC').all() as unknown as Array<{
        id: string; conversation_id: string; role: 'user' | 'assistant'; content: string
        model: string | null; created_at: number; updated_at: number
      }>
    ).map((row) => ({
      id: row.id, conversationId: row.conversation_id, role: row.role, content: row.content,
      model: row.model, createdAt: row.created_at, updatedAt: row.updated_at
    }))
    return normalizePayload({
      format: SYNC_FORMAT,
      version: SYNC_VERSION,
      exportedAt,
      categories,
      entries,
      commitments,
      commitmentProgress,
      reports,
      habits,
      habitCheckins,
      ideas,
      conversations,
      messages,
      tombstones
    })
  }

  /** Replace local user-data tables with a merged snapshot in one transaction. */
  applyPayload(input: SyncPayload): void {
    const payload = normalizePayload(input)
    this.db.exec('BEGIN IMMEDIATE;')
    try {
      this.db.exec(`
        DELETE FROM ai_chat_messages;
        DELETE FROM ai_conversations;
        DELETE FROM habit_checkins;
        DELETE FROM habits;
        DELETE FROM ideas;
        DELETE FROM time_entries;
        DELETE FROM commitment_progress;
        DELETE FROM commitments;
        DELETE FROM ai_reports;
        DELETE FROM categories WHERE is_preset = 0;
      `)
      const upsertCategory = this.db.prepare(
        `INSERT INTO categories
           (id, name, color, is_preset, sort_order, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           color = excluded.color,
           sort_order = excluded.sort_order,
           archived_at = excluded.archived_at,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at`
      )
      for (const category of payload.categories) {
        upsertCategory.run(
          category.id,
          category.name,
          category.color,
          category.isPreset ? 1 : 0,
          category.sortOrder,
          category.archivedAt,
          category.createdAt,
          category.updatedAt
        )
      }
      const upsertCommitment = this.db.prepare(
        `INSERT INTO commitments
           (id, horizon_key, title, details, target_date, estimated_minutes, wait_reason, importance,
            current_stage, stage_updated_at, done, completed_at, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           horizon_key = excluded.horizon_key,
           title = excluded.title,
           details = excluded.details,
           target_date = excluded.target_date,
           estimated_minutes = excluded.estimated_minutes,
           wait_reason = excluded.wait_reason,
           importance = excluded.importance,
           current_stage = excluded.current_stage,
           stage_updated_at = excluded.stage_updated_at,
           done = excluded.done,
           completed_at = excluded.completed_at,
           sort_order = excluded.sort_order,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at`
      )
      for (const item of payload.commitments) {
        upsertCommitment.run(
          item.id,
          item.horizonKey,
          item.title,
          item.details,
          item.targetDate,
          item.estimatedMinutes,
          item.waitReason,
          item.importance,
          item.currentStage ?? null,
          item.stageUpdatedAt ?? null,
          item.done ? 1 : 0,
          item.completedAt,
          item.sortOrder,
          item.createdAt,
          item.updatedAt
        )
      }
      const commitmentIds = new Set(payload.commitments.map((item) => item.id))
      const insertProgress = this.db.prepare(
        `INSERT INTO commitment_progress (id, commitment_id, text, created_at)
         VALUES (?, ?, ?, ?)`
      )
      for (const progress of payload.commitmentProgress ?? []) {
        if (!commitmentIds.has(progress.commitmentId)) continue
        insertProgress.run(progress.id, progress.commitmentId, progress.text, progress.createdAt)
      }
      const upsertReport = this.db.prepare(
        `INSERT INTO ai_reports
           (id, start_date, end_date, model, include_commitments, snapshot_json, content_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           start_date = excluded.start_date,
           end_date = excluded.end_date,
           model = excluded.model,
           include_commitments = excluded.include_commitments,
           snapshot_json = excluded.snapshot_json,
           content_json = excluded.content_json,
           created_at = excluded.created_at`
      )
      for (const report of payload.reports) {
        upsertReport.run(
          report.id,
          report.startDate,
          report.endDate,
          report.model,
          report.includeCommitments ? 1 : 0,
          JSON.stringify(report.snapshot),
          JSON.stringify(report.content),
          report.createdAt
        )
      }
      const insertEntry = this.db.prepare(
        `INSERT INTO time_entries
           (id, category_id, start_at, end_at, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      for (const entry of payload.entries) {
        insertEntry.run(
          entry.id,
          entry.categoryId,
          entry.startAt,
          entry.endAt,
          entry.note,
          entry.createdAt,
          entry.updatedAt
        )
      }
      const insertHabit = this.db.prepare(
        `INSERT INTO habits (id, name, color, icon, weekdays_json, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const habit of payload.habits) {
        insertHabit.run(
          habit.id, habit.name, habit.color, habit.icon, JSON.stringify(habit.weekdays),
          habit.archivedAt, habit.createdAt, habit.updatedAt
        )
      }
      const insertCheckin = this.db.prepare(
        `INSERT INTO habit_checkins (id, habit_id, date_key, created_at) VALUES (?, ?, ?, ?)`
      )
      for (const checkin of payload.habitCheckins) {
        if (!payload.habits.some((habit) => habit.id === checkin.habitId)) continue
        insertCheckin.run(checkin.id, checkin.habitId, checkin.dateKey, checkin.createdAt)
      }
      const insertIdea = this.db.prepare(
        `INSERT INTO ideas (id, content, tags_json, pinned, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      for (const idea of payload.ideas) {
        insertIdea.run(
          idea.id, idea.content, JSON.stringify(idea.tags), idea.pinned ? 1 : 0,
          idea.archivedAt, idea.createdAt, idea.updatedAt
        )
      }
      const insertConversation = this.db.prepare(
        `INSERT INTO ai_conversations (id, title, context_insight_ids_json, model, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      for (const conversation of payload.conversations) {
        insertConversation.run(
          conversation.id, conversation.title, JSON.stringify(conversation.contextInsightIds),
          conversation.model, conversation.createdAt, conversation.updatedAt
        )
      }
      const insertMessage = this.db.prepare(
        `INSERT INTO ai_chat_messages (id, conversation_id, role, content, model, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      for (const message of payload.messages) {
        if (!payload.conversations.some((item) => item.id === message.conversationId)) continue
        insertMessage.run(
          message.id, message.conversationId, message.role, message.content,
          message.model, message.createdAt, message.updatedAt
        )
      }
      const upsertTombstone = this.db.prepare(
        `INSERT INTO sync_tombstones (entity, id, deleted_at)
         VALUES (?, ?, ?)
         ON CONFLICT(entity, id) DO UPDATE SET deleted_at = MAX(deleted_at, excluded.deleted_at)`
      )
      for (const tombstone of payload.tombstones) {
        upsertTombstone.run(tombstone.entity, tombstone.id, tombstone.deletedAt)
      }
      this.db.exec('COMMIT;')
    } catch (error) {
      this.db.exec('ROLLBACK;')
      throw error
    }
  }

  private readRemoteFile(path: string): SyncPayload {
    try {
      return parseSyncPayloadText(readFileSync(path, 'utf8'))
    } catch (error) {
      throw new AppError('VALIDATION', errorMessage(error))
    }
  }

  private writeJsonFile(path: string, payload: SyncPayload): void {
    const text = `${JSON.stringify(normalizePayload(payload), null, 2)}\n`
    mkdirSync(dirname(path), { recursive: true })
    const tempPath = join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`)
    try {
      writeFileSync(tempPath, text, 'utf8')
      renameSync(tempPath, path)
    } catch (error) {
      try {
        rmSync(tempPath, { force: true })
      } catch {
        // best-effort cleanup only
      }
      throw new AppError('VALIDATION', `无法写入同步文件：${errorMessage(error)}`)
    }
  }

  private finish(nowMs: number, direction: SyncDirection, stats: MergeStats): SyncResult {
    const result: SyncResult = { at: nowMs, direction, stats }
    this.store.set(KEY_LAST_SYNC, String(nowMs))
    this.store.set(KEY_LAST_RESULT, JSON.stringify(result))
    return result
  }

  /** Merge local data with the file in the configured folder and persist both sides. */
  syncNow(): SyncResult {
    const folderPath = this.store.get(KEY_FOLDER)
    if (!folderPath) throw new AppError('VALIDATION', '还没有设置同步文件夹。')
    try {
      mkdirSync(folderPath, { recursive: true })
    } catch (error) {
      throw new AppError('VALIDATION', `无法访问同步文件夹：${errorMessage(error)}`)
    }
    const targetPath = join(folderPath, SYNC_FILE_NAME)
    const nowMs = this.now()
    const local = this.buildPayload(nowMs)

    if (!existsSync(targetPath)) {
      this.writeJsonFile(targetPath, local)
      return this.finish(nowMs, 'pushed', {
        added: 0,
        updated: 0,
        deleted: 0,
        changed: true,
        counts: countPayload(local)
      })
    }

    const remote = this.readRemoteFile(targetPath)
    const { payload: merged, stats } = mergePayloads(local, remote)
    const changedLocal = !payloadsEqual(local, merged)
    const changedRemote = !payloadsEqual(remote, merged)
    const direction: SyncDirection =
      changedLocal && changedRemote
        ? 'merged'
        : changedLocal
          ? 'pulled'
          : changedRemote
            ? 'pushed'
            : 'unchanged'
    if (changedLocal) this.applyPayload(merged)
    if (changedRemote) this.writeJsonFile(targetPath, { ...merged, exportedAt: nowMs })
    return this.finish(nowMs, direction, { ...stats, changed: changedLocal || changedRemote })
  }

  /** Save a portable plaintext copy to any chosen path. */
  exportToFile(destinationPath: string): ExportResult {
    const input = typeof destinationPath === 'string' ? destinationPath.trim() : ''
    if (!input) throw new AppError('VALIDATION', '请选择要导出的位置。')
    const resolved = resolve(input.endsWith('.json') ? input : `${input}.json`)
    const nowMs = this.now()
    const payload = this.buildPayload(nowMs)
    this.writeJsonFile(resolved, payload)
    return { fileName: basename(resolved), path: resolved, counts: countPayload(payload) }
  }

  /** Merge a portable file into local data and remember the result. */
  importFromFile(sourcePath: string): ImportResult {
    const input = typeof sourcePath === 'string' ? sourcePath.trim() : ''
    if (!input) throw new AppError('VALIDATION', '请选择要导入的同步文件。')
    const resolved = resolve(input)
    if (!existsSync(resolved)) throw new AppError('VALIDATION', '找不到这个同步文件。')
    const remote = this.readRemoteFile(resolved)
    const nowMs = this.now()
    const local = this.buildPayload(nowMs)
    const { payload: merged, stats } = mergePayloads(local, remote)
    const changedLocal = !payloadsEqual(local, merged)
    if (changedLocal) this.applyPayload(merged)
    this.store.set(KEY_LAST_RESULT, JSON.stringify({ at: nowMs, direction: 'merged', stats }))
    return { fileName: basename(resolved), stats }
  }
}
