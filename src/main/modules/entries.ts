import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { CreateEntryInput, UpdateEntryInput } from '@shared/contracts'
import { LIMITS } from '@shared/constants'
import { eachDateKey, localRangeToMs } from '@shared/date'
import type { EntryListResult, TimeEntryView } from '@shared/types'
import { AppError } from '../errors'
import { recordTombstone } from './sync/tombstones'

interface EntryRow {
  id: string
  category_id: string
  start_at: number
  end_at: number
  note: string | null
  created_at: number
  updated_at: number
}

interface EntryViewRow extends EntryRow {
  category_name: string
  category_color: string
  category_archived_at: number | null
}

interface ConflictRow {
  id: string
  start_at: number
  end_at: number
  category_name: string
}

export interface EntryRangeQuery {
  startDate: string
  endDate: string
  timezone: string
}

const END_TOLERANCE_MS = 60_000

export class EntryService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly timezone: string,
    private readonly now: () => number = Date.now
  ) {}

  listByRange(query: EntryRangeQuery): EntryListResult {
    const { startAt, endExclusiveAt } = localRangeToMs(
      query.startDate,
      query.endDate,
      query.timezone
    )
    const rows = this.db
      .prepare(
        `SELECT e.*, c.name AS category_name, c.color AS category_color,
                c.archived_at AS category_archived_at
         FROM time_entries e
         JOIN categories c ON c.id = e.category_id
         WHERE e.end_at > ? AND e.start_at < ?
         ORDER BY e.start_at ASC, e.end_at ASC`
      )
      .all(startAt, endExclusiveAt) as unknown as EntryViewRow[]

    const nowMs = this.now()
    const days = eachDateKey(query.startDate, query.endDate).map((date) => {
      const bounds = localRangeToMs(date, date, query.timezone)
      return {
        date,
        startAt: bounds.startAt,
        endAt: bounds.endExclusiveAt,
        totalMs: bounds.endExclusiveAt - bounds.startAt
      }
    })
    const entries = rows.map(mapEntryView)
    const recordedMs = entries.reduce((sum, entry) => {
      const start = Math.max(entry.startAt, startAt)
      const end = Math.min(entry.endAt, endExclusiveAt, nowMs)
      return sum + Math.max(0, end - start)
    }, 0)
    const unrecordedMs = Math.max(
      0,
      Math.min(endExclusiveAt, nowMs) - startAt - recordedMs
    )
    const effectiveEnd = Math.max(startAt, Math.min(endExclusiveAt, nowMs))
    return {
      range: { startDate: query.startDate, endDate: query.endDate },
      rangeStartAt: startAt,
      rangeEndExclusiveAt: endExclusiveAt,
      effectiveEndAt: effectiveEnd,
      elapsedMs: effectiveEnd - startAt,
      recordedMs,
      unrecordedMs,
      entries,
      days
    }
  }

  get(id: string): TimeEntryView {
    const row = this.db
      .prepare(
        `SELECT e.*, c.name AS category_name, c.color AS category_color,
                c.archived_at AS category_archived_at
         FROM time_entries e JOIN categories c ON c.id = e.category_id
         WHERE e.id = ?`
      )
      .get(id) as EntryViewRow | undefined
    if (!row) throw new AppError('NOT_FOUND', '这条时间记录不存在或已被删除。')
    return mapEntryView(row)
  }

  create(input: CreateEntryInput): TimeEntryView {
    const id = randomUUID()
    const nowMs = this.now()
    this.assertCategoryUsable(input.categoryId)
    const { startAt, endAt, note } = this.validateWindow({
      startAt: input.startAt,
      endAt: input.endAt,
      note: input.note ?? null,
      nowMs,
      ignoreId: undefined
    })
    this.db
      .prepare(
        `INSERT INTO time_entries
           (id, category_id, start_at, end_at, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.categoryId, startAt, endAt, note, nowMs, nowMs)
    return this.get(id)
  }

  update(id: string, input: UpdateEntryInput): TimeEntryView {
    const existing = this.requireRow(id)
    const nowMs = this.now()
    const categoryId = input.categoryId ?? existing.category_id
    if (input.categoryId !== undefined && input.categoryId !== existing.category_id) {
      this.assertCategoryUsable(categoryId)
    }
    const note =
      input.note !== undefined ? input.note : existing.note
    const { startAt, endAt, note: normalizedNote } = this.validateWindow({
      startAt: input.startAt ?? existing.start_at,
      endAt: input.endAt ?? existing.end_at,
      note,
      nowMs,
      ignoreId: id
    })
    this.db
      .prepare(
        `UPDATE time_entries
         SET category_id = ?, start_at = ?, end_at = ?, note = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(categoryId, startAt, endAt, normalizedNote, nowMs, id)
    return this.get(id)
  }

  remove(id: string): { id: string } {
    this.requireRow(id)
    this.db.prepare('DELETE FROM time_entries WHERE id = ?').run(id)
    recordTombstone(this.db, 'entry', id, this.now())
    return { id }
  }

  private requireRow(id: string): EntryRow {
    const row = this.db.prepare('SELECT * FROM time_entries WHERE id = ?').get(id) as
      | EntryRow
      | undefined
    if (!row) throw new AppError('NOT_FOUND', '这条时间记录不存在或已被删除。')
    return row
  }

  private assertCategoryUsable(categoryId: string): void {
    const row = this.db
      .prepare('SELECT id, archived_at FROM categories WHERE id = ?')
      .get(categoryId) as { id: string; archived_at: number | null } | undefined
    if (!row) throw new AppError('NOT_FOUND', '所选词条不存在或已被删除。')
    if (row.archived_at !== null) {
      throw new AppError('VALIDATION', '这个词条已停用，不能用于新的时间记录。', {
        field: 'categoryId'
      })
    }
  }

  private validateWindow(params: {
    startAt: number
    endAt: number
    note: string | null
    nowMs: number
    ignoreId: string | undefined
  }): { startAt: number; endAt: number; note: string | null } {
    const { startAt, endAt, note, nowMs, ignoreId } = params
    const trimmedNote = note !== null ? note.trim() : null
    const normalizedNote = trimmedNote !== null && trimmedNote.length > 0 ? trimmedNote : null
    if (!Number.isFinite(startAt) || !Number.isFinite(endAt)) {
      throw new AppError('VALIDATION', '开始和结束时间必须是有效的时间。')
    }
    if (endAt <= startAt) {
      throw new AppError('VALIDATION', '结束时间必须晚于开始时间。', { field: 'endAt' })
    }
    if (endAt - startAt > LIMITS.entryMaxMs) {
      throw new AppError('VALIDATION', '单条时间记录不能超过 24 小时，跨多天的活动请分开记录。', {
        field: 'endAt'
      })
    }
    if (endAt > nowMs + END_TOLERANCE_MS) {
      throw new AppError('VALIDATION', '结束时间不能晚于当前时间。', { field: 'endAt' })
    }
    if (normalizedNote !== null && normalizedNote.length > LIMITS.entryNote) {
      throw new AppError('VALIDATION', `备注最多 ${LIMITS.entryNote} 个字。`, {
        field: 'note'
      })
    }

    const conflicts = this.db
      .prepare(
        `SELECT e.id, e.start_at, e.end_at, c.name AS category_name
         FROM time_entries e JOIN categories c ON c.id = e.category_id
         WHERE e.start_at < ? AND e.end_at > ? AND e.id <> ?
         ORDER BY e.start_at ASC
         LIMIT 10`
      )
      .all(endAt, startAt, ignoreId ?? '') as unknown as ConflictRow[]
    if (conflicts.length > 0) {
      throw new AppError(
        'OVERLAP',
        '这段时间与已有记录重叠，请先调整时间或修改原记录。',
        {
          conflicts: conflicts.map((row) => ({
            id: row.id,
            startAt: row.start_at,
            endAt: row.end_at,
            categoryName: row.category_name
          }))
        }
      )
    }
    return { startAt, endAt, note: normalizedNote }
  }
}

export function mapEntryView(row: EntryViewRow): TimeEntryView {
  return {
    id: row.id,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categoryColor: row.category_color,
    categoryArchived: row.category_archived_at !== null,
    startAt: row.start_at,
    endAt: row.end_at,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}
