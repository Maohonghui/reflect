import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { CreateCommitmentInput, UpdateCommitmentInput } from '@shared/contracts'
import type { Commitment, Horizon } from '@shared/types'
import { AppError } from '../errors'
import { recordTombstone } from './sync/tombstones'

interface HorizonRow {
  key: string
  name: string
  zh_name: string
  description: string
  placeholder: string
  color: string
  sort_order: number
}

interface CommitmentRow {
  id: string
  horizon_key: string
  title: string
  details: string | null
  target_date: string | null
  done: number
  completed_at: number | null
  sort_order: number
  created_at: number
  updated_at: number
}

export class CommitmentService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now
  ) {}

  listHorizons(): Horizon[] {
    const rows = this.db
      .prepare('SELECT * FROM horizons ORDER BY sort_order ASC, key ASC')
      .all() as unknown as HorizonRow[]
    return rows.map((row) => ({
      key: row.key,
      name: row.name,
      zhName: row.zh_name,
      description: row.description,
      placeholder: row.placeholder,
      color: row.color,
      sortOrder: row.sort_order
    }))
  }

  list(horizonKey: string): Commitment[] {
    this.requireHorizon(horizonKey)
    const rows = this.db
      .prepare('SELECT * FROM commitments WHERE horizon_key = ?')
      .all(horizonKey) as unknown as CommitmentRow[]
    const items = rows.map(mapCommitmentRow)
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

  get(id: string): Commitment {
    return mapCommitmentRow(this.requireRow(id))
  }

  create(input: CreateCommitmentInput): Commitment {
    this.requireHorizon(input.horizonKey)
    const nowMs = this.now()
    const id = randomUUID()
    const maxRow = this.db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM commitments')
      .get() as { max_order: number }
    this.db
      .prepare(
        `INSERT INTO commitments
           (id, horizon_key, title, details, target_date, done, completed_at, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)`
      )
      .run(
        id,
        input.horizonKey,
        input.title.trim(),
        normalizeDetails(input.details),
        input.targetDate ?? null,
        maxRow.max_order + 1,
        nowMs,
        nowMs
      )
    return this.get(id)
  }

  update(id: string, input: UpdateCommitmentInput): Commitment {
    const existing = this.requireRow(id)
    const nowMs = this.now()
    const title = input.title !== undefined ? input.title.trim() : existing.title
    const details = input.details !== undefined ? normalizeDetails(input.details) : existing.details
    const targetDate =
      input.targetDate !== undefined ? input.targetDate : existing.target_date
    let done = existing.done
    let completedAt = existing.completed_at
    if (input.done !== undefined) {
      if (input.done) {
        done = 1
        if (completedAt === null) completedAt = nowMs
      } else {
        done = 0
        completedAt = null
      }
    }
    this.db
      .prepare(
        `UPDATE commitments
         SET title = ?, details = ?, target_date = ?, done = ?, completed_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(title, details, targetDate, done, completedAt, nowMs, id)
    return this.get(id)
  }

  remove(id: string): { id: string } {
    this.requireRow(id)
    this.db.prepare('DELETE FROM commitments WHERE id = ?').run(id)
    recordTombstone(this.db, 'commitment', id, this.now())
    return { id }
  }

  private requireHorizon(key: string): void {
    const row = this.db.prepare('SELECT key FROM horizons WHERE key = ?').get(key)
    if (!row) throw new AppError('NOT_FOUND', '这个任务系统不存在。')
  }

  private requireRow(id: string): CommitmentRow {
    const row = this.db.prepare('SELECT * FROM commitments WHERE id = ?').get(id) as
      | CommitmentRow
      | undefined
    if (!row) throw new AppError('NOT_FOUND', '这条任务不存在或已被删除。')
    return row
  }
}

function normalizeDetails(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed
}

function mapCommitmentRow(row: CommitmentRow): Commitment {
  return {
    id: row.id,
    horizonKey: row.horizon_key,
    title: row.title,
    details: row.details,
    targetDate: row.target_date,
    done: row.done === 1,
    completedAt: row.completed_at,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}
