import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { CreateHabitInput, UpdateHabitInput } from '@shared/contracts'
import { addDays, todayKeyInTimezone } from '@shared/date'
import { checkinId } from '@shared/habits'
import type { Habit, HabitCheckin, HabitCheckinResult } from '@shared/types'
import { AppError } from '../errors'
import { recordTombstone } from './sync/tombstones'

interface HabitRow {
  id: string
  name: string
  color: string
  icon: string
  weekdays_json: string
  archived_at: number | null
  created_at: number
  updated_at: number
}

interface CheckinRow {
  id: string
  habit_id: string
  date_key: string
  created_at: number
}

export class HabitsService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now,
    private readonly timezone = 'Asia/Shanghai'
  ) {}

  list(): Habit[] {
    const rows = this.db.prepare('SELECT * FROM habits').all() as unknown as HabitRow[]
    return rows
      .map(mapHabit)
      .sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null) || a.createdAt - b.createdAt)
  }

  get(id: string): Habit {
    return mapHabit(this.requireRow(id))
  }

  create(input: CreateHabitInput): Habit {
    this.assertNameAvailable(input.name)
    const nowMs = this.now()
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO habits (id, name, color, icon, weekdays_json, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`
      )
      .run(id, input.name, input.color, input.icon, JSON.stringify(input.weekdays), nowMs, nowMs)
    return this.get(id)
  }

  update(id: string, input: UpdateHabitInput): Habit {
    const existing = this.requireRow(id)
    if (input.name !== undefined) this.assertNameAvailable(input.name, id)
    const nowMs = this.now()
    this.db
      .prepare(
        `UPDATE habits SET name = ?, color = ?, icon = ?, weekdays_json = ?, archived_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.name ?? existing.name,
        input.color ?? existing.color,
        input.icon ?? existing.icon,
        input.weekdays !== undefined ? JSON.stringify(input.weekdays) : existing.weekdays_json,
        input.archived === undefined ? existing.archived_at : input.archived ? (existing.archived_at ?? nowMs) : null,
        nowMs,
        id
      )
    return this.get(id)
  }

  remove(id: string): { id: string } {
    this.requireRow(id)
    const nowMs = this.now()
    const checkinIds = this.db
      .prepare('SELECT id FROM habit_checkins WHERE habit_id = ?')
      .all(id) as unknown as Array<{ id: string }>
    this.db.prepare('DELETE FROM habits WHERE id = ?').run(id)
    for (const item of checkinIds) recordTombstone(this.db, 'habitCheckin', item.id, nowMs)
    recordTombstone(this.db, 'habit', id, nowMs)
    return { id }
  }

  listCheckins(): HabitCheckin[] {
    const rows = this.db
      .prepare('SELECT * FROM habit_checkins ORDER BY date_key ASC, habit_id ASC')
      .all() as unknown as CheckinRow[]
    return rows.map(mapCheckin)
  }

  toggleCheckin(habitId: string, dateKey: string): HabitCheckinResult {
    this.requireRow(habitId)
    const today = todayKeyInTimezone(this.now(), this.timezone)
    if (dateKey > today) throw new AppError('VALIDATION', '未来的日期还不能打卡。')
    if (dateKey < addDays(today, -7)) throw new AppError('VALIDATION', '只能补记最近 7 天内的习惯。')
    const id = checkinId(habitId, dateKey)
    const existing = this.db.prepare('SELECT * FROM habit_checkins WHERE id = ?').get(id) as
      | CheckinRow
      | undefined
    if (existing) {
      this.db.prepare('DELETE FROM habit_checkins WHERE id = ?').run(id)
      recordTombstone(this.db, 'habitCheckin', id, this.now())
      return { habitId, dateKey, checked: false, checkin: null }
    }
    const tombstone = this.db
      .prepare("SELECT deleted_at FROM sync_tombstones WHERE entity = 'habitCheckin' AND id = ?")
      .get(id) as { deleted_at: number } | undefined
    const nowMs = Math.max(this.now(), (tombstone?.deleted_at ?? 0) + 1)
    this.db
      .prepare('INSERT INTO habit_checkins (id, habit_id, date_key, created_at) VALUES (?, ?, ?, ?)')
      .run(id, habitId, dateKey, nowMs)
    const checkin = this.db.prepare('SELECT * FROM habit_checkins WHERE id = ?').get(id) as unknown as CheckinRow
    return { habitId, dateKey, checked: true, checkin: mapCheckin(checkin) }
  }

  private assertNameAvailable(name: string, exceptId?: string): void {
    const row = this.db
      .prepare('SELECT id FROM habits WHERE lower(name) = lower(?) AND id != ?')
      .get(name, exceptId ?? '') as { id: string } | undefined
    if (row) throw new AppError('VALIDATION', `已经有一个叫「${name}」的习惯了。`)
  }

  private requireRow(id: string): HabitRow {
    const row = this.db.prepare('SELECT * FROM habits WHERE id = ?').get(id) as HabitRow | undefined
    if (!row) throw new AppError('NOT_FOUND', '这个习惯不存在或已被删除。')
    return row
  }
}

function parseJsonArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function mapHabit(row: HabitRow): Habit {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    icon: row.icon,
    weekdays: parseJsonArray(row.weekdays_json)
      .map(Number)
      .filter((day) => Number.isInteger(day) && day >= 1 && day <= 7),
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function mapCheckin(row: CheckinRow): HabitCheckin {
  return { id: row.id, habitId: row.habit_id, dateKey: row.date_key, createdAt: row.created_at }
}
