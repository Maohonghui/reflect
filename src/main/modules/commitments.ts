import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  AddCommitmentProgressInput,
  CreateCommitmentInput,
  UpdateCommitmentInput
} from '@shared/contracts'
import type { Commitment, CommitmentProgress, CommitmentProgressResult, Horizon } from '@shared/types'
import { LIMITS } from '@shared/constants'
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

interface CommitmentProgressRow {
  id: string
  commitment_id: string
  text: string
  created_at: number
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
    const estimatedMinutes = input.horizonKey === 'insight' ? null : (input.estimatedMinutes ?? null)
    const waitReason = input.horizonKey === 'insight' ? null : normalizeDetails(input.waitReason)
    const importance = input.horizonKey === 'task' ? (input.importance ?? null) : null
    assertPlanningFields(input.horizonKey, {
      targetDate: input.targetDate ?? null,
      estimatedMinutes,
      waitReason,
      importance
    })
    const nowMs = this.now()
    const id = randomUUID()
    const maxRow = this.db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM commitments')
      .get() as { max_order: number }
    this.db
      .prepare(
        `INSERT INTO commitments
           (id, horizon_key, title, details, target_date, estimated_minutes, wait_reason, importance,
            done, completed_at, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)`
      )
      .run(
        id,
        input.horizonKey,
        input.title.trim(),
        normalizeDetails(input.details),
        input.targetDate ?? null,
        estimatedMinutes,
        waitReason,
        importance,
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
    const estimatedMinutes =
      input.estimatedMinutes !== undefined ? input.estimatedMinutes : existing.estimated_minutes
    const waitReason =
      input.waitReason !== undefined ? normalizeDetails(input.waitReason) : existing.wait_reason
    const importance = input.importance !== undefined ? input.importance : existing.importance
    const touchesPlanningFields =
      input.title !== undefined ||
      input.details !== undefined ||
      input.targetDate !== undefined ||
      input.estimatedMinutes !== undefined ||
      input.waitReason !== undefined ||
      input.importance !== undefined
    if (touchesPlanningFields && existing.horizon_key !== 'insight') {
      assertPlanningFields(existing.horizon_key, {
        targetDate,
        estimatedMinutes,
        waitReason,
        importance: existing.horizon_key === 'task' ? importance : null
      })
    }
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
         SET title = ?, details = ?, target_date = ?, estimated_minutes = ?, wait_reason = ?,
             importance = ?, done = ?, completed_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(title, details, targetDate, estimatedMinutes, waitReason, importance, done, completedAt, nowMs, id)
    return this.get(id)
  }

  remove(id: string): { id: string } {
    this.requireRow(id)
    this.db.prepare('DELETE FROM commitment_progress WHERE commitment_id = ?').run(id)
    this.db.prepare('DELETE FROM commitments WHERE id = ?').run(id)
    recordTombstone(this.db, 'commitment', id, this.now())
    return { id }
  }

  listProgress(id: string): CommitmentProgress[] {
    this.requireRow(id)
    const rows = this.db
      .prepare(
        'SELECT * FROM commitment_progress WHERE commitment_id = ? ORDER BY created_at ASC, id ASC'
      )
      .all(id) as unknown as CommitmentProgressRow[]
    return rows.map(mapProgressRow)
  }

  addProgress(id: string, input: AddCommitmentProgressInput): CommitmentProgressResult {
    const existing = this.requireRow(id)
    const text = input.text.trim()
    if (text.length === 0) throw new AppError('VALIDATION', '请写下推进到了哪一步。')
    if (text.length > LIMITS.progressText) {
      throw new AppError('VALIDATION', `一步最多写 ${LIMITS.progressText} 个字，简短具体就好。`)
    }
    // Keep monotonic timestamps so a progress update always wins over the older
    // snapshot of the same commitment during file sync (even within one ms).
    const nowMs = Math.max(this.now(), existing.updated_at + 1)
    const progress: CommitmentProgress = {
      id: randomUUID(),
      commitmentId: id,
      text,
      createdAt: nowMs
    }
    this.db.exec('BEGIN IMMEDIATE;')
    try {
      this.db
        .prepare(
          `UPDATE commitments
           SET current_stage = ?, stage_updated_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(text, nowMs, nowMs, id)
      this.db
        .prepare('INSERT INTO commitment_progress (id, commitment_id, text, created_at) VALUES (?, ?, ?, ?)')
        .run(progress.id, progress.commitmentId, progress.text, progress.createdAt)
      this.db.exec('COMMIT;')
    } catch (error) {
      this.db.exec('ROLLBACK;')
      throw error
    }
    return { commitment: this.get(id), progress }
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
  }
}

function mapProgressRow(row: CommitmentProgressRow): CommitmentProgress {
  return {
    id: row.id,
    commitmentId: row.commitment_id,
    text: row.text,
    createdAt: row.created_at
  }
}

function assertPlanningFields(
  horizonKey: string,
  fields: {
    targetDate: string | null
    estimatedMinutes: number | null
    waitReason: string | null
    importance: number | null
  }
): void {
  if (horizonKey === 'insight') return
  if (fields.estimatedMinutes === null) throw new AppError('VALIDATION', '请填写预计耗时。')
  if (!fields.waitReason) throw new AppError('VALIDATION', '请写下为什么值得投入这段时间。')
  if (horizonKey === 'task') {
    if (!fields.targetDate) throw new AppError('VALIDATION', '请为 Task 选择 DDL（截止日期）。')
    if (fields.importance === null) throw new AppError('VALIDATION', '请为 Task 选择重要性（1–10）。')
  }
}
