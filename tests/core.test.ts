import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { localRangeToMs } from '@shared/date'
import { AppError, toErrorPayload } from '@main/errors'
import { openDatabase, runMigrations, type Migration } from '@main/db/connection'
import { migrations } from '@main/db/migrations'
import { AnalyticsService } from '@main/modules/analytics'
import { CategoryService } from '@main/modules/categories'
import { CommitmentService } from '@main/modules/commitments'
import { EntryService } from '@main/modules/entries'
import { PreferencesService } from '@main/modules/preferences'
import { SettingsStore } from '@main/modules/settings-store'
import { dateKeySchema, rangeQuerySchema } from '@shared/contracts'

const TZ = 'Asia/Shanghai'
const HOUR = 3_600_000

function at(date: string, hour: number, minute = 0): number {
  return localRangeToMs(date, date, TZ).startAt + hour * HOUR + minute * 60_000
}

function expectAppError(fn: () => unknown, code: string, messagePart?: string): AppError {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    const appError = error as AppError
    expect(appError.code).toBe(code)
    if (messagePart) expect(appError.message).toContain(messagePart)
    return appError
  }
  throw new Error('Expected function to throw an AppError')
}

let db: DatabaseSync
let nowMs: number

beforeEach(() => {
  db = openDatabase(':memory:')
  nowMs = at('2026-12-23', 15)
})

afterEach(() => {
  if (db) db.close()
})

describe('database migrations', () => {
  it('creates the schema and seeds exactly five categories and three horizons', () => {
    const categories = db.prepare('SELECT id, name, is_preset FROM categories ORDER BY sort_order').all() as Array<{
      id: string
      name: string
      is_preset: number
    }>
    expect(categories.map((row) => row.name)).toEqual(['睡觉', '工作', '打游戏', '弹吉他', '健身'])
    expect(categories.every((row) => row.is_preset === 1)).toBe(true)
    const horizons = db.prepare('SELECT key, name, zh_name FROM horizons ORDER BY sort_order').all() as Array<{
      key: string
      name: string
      zh_name: string
    }>
    expect(horizons).toEqual([
      { key: 'todo', name: 'Todo', zh_name: '短期任务' },
      { key: 'task', name: 'Task', zh_name: '中期任务' },
      { key: 'insight', name: 'Insight', zh_name: '长期方向' }
    ])
    const versions = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>
    expect(versions).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }])
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
    const progressColumns = db.prepare('PRAGMA table_info(commitment_progress)').all() as Array<{ name: string }>
    expect(progressColumns.map((column) => column.name)).toEqual([
      'id',
      'commitment_id',
      'text',
      'created_at'
    ])
  })

  it('enforces schema-level constraints', () => {
    const now = nowMs
    expect(() =>
      db
        .prepare('INSERT INTO time_entries (id, category_id, start_at, end_at, note, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?)')
        .run('bad', 'preset-work', 100, 100, now, now)
    ).toThrow()
    expect(() =>
      db
        .prepare('INSERT INTO time_entries (id, category_id, start_at, end_at, note, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?)')
        .run('bad-fk', 'missing-category', 100, 200, now, now)
    ).toThrow()
  })

  it('applies new migrations once on reopen and rolls back a failing migration', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reflect-db-'))
    const path = join(dir, 'reflect.sqlite')
    try {
      const first = openDatabase(path, () => nowMs)
      first.close()
      const second = openDatabase(path, () => nowMs)
      expect((second.prepare('SELECT COUNT(*) AS count FROM categories').get() as { count: number }).count).toBe(5)
      second.close()

      let tick = 0
      const bad: Migration = {
        version: 5,
        name: 'failing-migration',
        up(handle) {
          handle.prepare('INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)').run('partial', 'yes', nowMs)
          throw new Error('boom')
        }
      }
      expect(() => openDatabase(path, () => 1000 + tick++, [...migrations, bad])).toThrow('boom')
      const check = new DatabaseSync(path)
      expect(check.prepare('SELECT version FROM schema_migrations ORDER BY version').all()).toEqual([
        { version: 1 },
        { version: 2 },
        { version: 3 },
        { version: 4 }
      ])
      expect(check.prepare('SELECT value FROM app_settings WHERE key = ?').get('partial')).toBeUndefined()
      check.close()

      const good: Migration = {
        version: 5,
        name: 'add-second-table',
        up(handle) {
          handle.exec('CREATE TABLE custom_note (id TEXT PRIMARY KEY)')
        }
      }
      const migrated = openDatabase(path, () => 1234, [...migrations, good])
      migrated.close()
      const verified = openDatabase(path, () => 9999, migrations)
      expect(verified.prepare('SELECT version, name FROM schema_migrations ORDER BY version').all()).toEqual([
        { version: 1, name: 'initial-schema-and-seeds' },
        { version: 2, name: 'sync-tombstones' },
        { version: 3, name: 'planning-chat-habits-box' },
        { version: 4, name: 'commitment-progress' },
        { version: 5, name: 'add-second-table' }
      ])
      expect(verified.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'custom_note'").get()).toEqual({
        name: 'custom_note'
      })
      verified.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('exposes schema registry metadata', () => {
    expect(migrations.map((migration) => migration.version)).toEqual([1, 2, 3, 4])
  })
})

describe('CategoryService', () => {
  let service: CategoryService
  beforeEach(() => {
    nowMs = at('2026-12-23', 15)
    service = new CategoryService(db, () => nowMs)
  })

  it('creates custom categories with trimmed names and unique case-insensitive names', () => {
    const reading = service.create({ name: '  阅读  ', color: '#B36A8E' })
    expect(reading).toMatchObject({ name: '阅读', color: '#B36A8E', isPreset: false, archivedAt: null })
    expect(service.list()).toHaveLength(6)
    expect(service.list().at(-1)?.id).toBe(reading.id)
    expectAppError(() => service.create({ name: '阅读', color: '#000000' }), 'VALIDATION', '已经存在名为「阅读」的词条了')
    const english = service.create({ name: 'Reading', color: '#000000' })
    expectAppError(() => service.create({ name: 'reading', color: '#111111' }), 'VALIDATION')
    expectAppError(() => service.create({ name: '睡觉', color: '#111111' }), 'VALIDATION')
    expect(service.get(english.id).name).toBe('Reading')
  })

  it('lets presets be renamed and recolored but never archived or removed', () => {
    nowMs += 500
    const updated = service.update('preset-work', { name: '深度工作', color: '#112233' })
    expect(updated).toMatchObject({ name: '深度工作', color: '#112233', isPreset: true, archivedAt: null })
    expect(updated.updatedAt).toBe(nowMs)
    expect(service.list().find((item) => item.id === 'preset-work')?.name).toBe('深度工作')
    expectAppError(() => service.update('preset-work', { archived: true }), 'PRESET_IMMUTABLE')
    expectAppError(() => service.remove('preset-work'), 'PRESET_IMMUTABLE')
    expect(service.list().find((item) => item.id === 'preset-work')?.archivedAt).toBeNull()
  })

  it('enforces unique names on rename while allowing a no-op rename', () => {
    const a = service.create({ name: '阅读', color: '#111111' })
    const b = service.create({ name: '冥想', color: '#222222' })
    expectAppError(() => service.update(b.id, { name: '阅读' }), 'VALIDATION', '已经存在名为「阅读」的词条了')
    expect(service.update(a.id, { name: '阅读', color: '#333333' }).color).toBe('#333333')
    expect(service.update(b.id, { name: ' 正念 ' }).name).toBe('正念')
    // Presets can be renamed but cannot collide with another category's name.
    expectAppError(() => service.update('preset-work', { name: '正念' }), 'VALIDATION')
  })

  it('deletes unused custom categories and archives ones with history', () => {
    const unused = service.create({ name: '临时', color: '#111111' })
    expect(service.remove(unused.id)).toEqual({ outcome: 'deleted', category: null })
    expect(() => service.get(unused.id)).toThrow(AppError)

    const reading = service.create({ name: '阅读', color: '#111111' })
    const entries = new EntryService(db, TZ, () => nowMs)
    entries.create({ categoryId: reading.id, startAt: at('2026-12-23', 9), endAt: at('2026-12-23', 10) })
    const archived = service.remove(reading.id)
    expect(archived.outcome).toBe('archived')
    expect(archived.category?.archivedAt).toBe(nowMs)
    const again = service.remove(reading.id)
    expect(again.outcome).toBe('archived')
    expect(again.category).not.toBeNull()
    expect(service.list().some((item) => item.id === reading.id)).toBe(true)

    nowMs += 1000
    const restored = service.update(reading.id, { archived: false })
    expect(restored.archivedAt).toBeNull()
    expect(restored.updatedAt).toBe(nowMs)
    // Removing it again archives it again because history still exists.
    expect(service.remove(reading.id).outcome).toBe('archived')
  })

  it('reports NOT_FOUND for unknown categories', () => {
    expectAppError(() => service.get('missing'), 'NOT_FOUND')
    expectAppError(() => service.update('missing', { name: 'x' }), 'NOT_FOUND')
    expectAppError(() => service.remove('missing'), 'NOT_FOUND')
  })
})

describe('EntryService time accounting', () => {
  let service: EntryService
  const work = 'preset-work'
  const sleep = 'preset-sleep'
  const guitar = 'preset-guitar'

  beforeEach(() => {
    nowMs = at('2026-12-23', 15)
    service = new EntryService(db, TZ, () => nowMs)
  })

  it('creates, reads, updates and deletes an entry', () => {
    const created = service.create({
      categoryId: work,
      startAt: at('2026-12-21', 9),
      endAt: at('2026-12-21', 11),
      note: '专注写作'
    })
    expect(created).toMatchObject({
      categoryId: work,
      categoryName: '工作',
      startAt: at('2026-12-21', 9),
      endAt: at('2026-12-21', 11),
      note: '专注写作',
      categoryArchived: false
    })
    expect(created.createdAt).toBe(nowMs)
    nowMs += 5000
    const updated = service.update(created.id, { categoryId: guitar, endAt: at('2026-12-21', 11, 30), note: '  改弹吉他  ' })
    expect(updated).toMatchObject({
      id: created.id,
      categoryId: guitar,
      categoryName: '弹吉他',
      endAt: at('2026-12-21', 11, 30),
      note: '改弹吉他',
      createdAt: created.createdAt,
      updatedAt: nowMs
    })
    expect(service.get(created.id)).toEqual(updated)
    expect(service.remove(created.id)).toEqual({ id: created.id })
    expectAppError(() => service.get(created.id), 'NOT_FOUND', '这条时间记录不存在')
    expectAppError(() => service.update(created.id, { note: 'x' }), 'NOT_FOUND')
    expectAppError(() => service.remove(created.id), 'NOT_FOUND')
  })

  it('defaults an omitted note to null and clears it with an explicit null', () => {
    const first = service.create({ categoryId: work, startAt: at('2026-12-23', 9), endAt: at('2026-12-23', 10) })
    expect(first.note).toBeNull()
    const noted = service.create({ categoryId: work, startAt: at('2026-12-23', 10), endAt: at('2026-12-23', 11), note: 'abc' })
    expect(service.update(noted.id, { note: null }).note).toBeNull()
    const second = service.create({ categoryId: work, startAt: at('2026-12-23', 11), endAt: at('2026-12-23', 12), note: 'keep' })
    // Omitting note leaves it untouched.
    expect(service.update(second.id, { endAt: at('2026-12-23', 12, 30) }).note).toBe('keep')
  })

  it('validates windows, duration limit, note length and future tolerance', () => {
    expectAppError(() => service.create({ categoryId: work, startAt: 10, endAt: 10 }), 'VALIDATION', '结束时间必须晚于开始时间')
    expectAppError(() => service.create({ categoryId: work, startAt: 20, endAt: 10 }), 'VALIDATION')
    expectAppError(() => service.create({ categoryId: work, startAt: Number.NaN, endAt: 10 }), 'VALIDATION')
    expectAppError(() => service.create({ categoryId: work, startAt: 0, endAt: Number.POSITIVE_INFINITY }), 'VALIDATION')
    // Exactly 24h is allowed.
    const fullDay = service.create({ categoryId: work, startAt: at('2026-12-22', 8), endAt: at('2026-12-23', 8) })
    expect(fullDay.endAt - fullDay.startAt).toBe(24 * HOUR)
    expectAppError(
      () => service.create({ categoryId: work, startAt: at('2026-12-22', 8), endAt: at('2026-12-23', 8) + 1, note: 'x' }),
      'VALIDATION',
      '单条时间记录不能超过 24 小时'
    )
    // Note: the 24h+1ms record overlaps the 24h record, but the duration check runs first.
    const longNote = '字'.repeat(300)
    const accepted = service.create({ categoryId: work, startAt: nowMs - 2 * HOUR, endAt: nowMs, note: longNote })
    expect(accepted.note).toHaveLength(300)
    expectAppError(
      () => service.create({ categoryId: work, startAt: nowMs - 2 * HOUR, endAt: nowMs, note: '字'.repeat(301) }),
      'VALIDATION',
      '备注最多 300 个字'
    )
    service.remove(accepted.id)
    // The 60-second tolerance for clock/UI rounding.
    const nearFuture = service.create({ categoryId: work, startAt: nowMs - 1000, endAt: nowMs + 60_000 })
    expect(nearFuture.endAt).toBe(nowMs + 60_000)
    expectAppError(
      () => service.create({ categoryId: work, startAt: nowMs - 1000, endAt: nowMs + 60_001 }),
      'VALIDATION',
      '结束时间不能晚于当前时间'
    )
  })

  it('rejects unknown and archived categories for new entries', () => {
    expectAppError(() => service.create({ categoryId: 'nope', startAt: at('2026-12-23', 9), endAt: at('2026-12-23', 10) }), 'NOT_FOUND', '所选词条不存在')
    const categories = new CategoryService(db, () => nowMs)
    const reading = categories.create({ name: '阅读', color: '#333333' })
    const existing = service.create({ categoryId: reading.id, startAt: at('2026-12-23', 9), endAt: at('2026-12-23', 10) })
    categories.remove(reading.id)
    expect(service.get(existing.id).categoryArchived).toBe(true)
    expect(service.get(existing.id).categoryName).toBe('阅读')
    expectAppError(
      () => service.create({ categoryId: reading.id, startAt: at('2026-12-23', 10), endAt: at('2026-12-23', 11) }),
      'VALIDATION',
      '这个词条已停用'
    )
    // Editing an existing record (including its time window) keeps working while it
    // stays on the same archived category; only switching *to* an archived category is rejected.
    const moved = service.update(existing.id, { categoryId: reading.id, startAt: at('2026-12-23', 10), endAt: at('2026-12-23', 11) })
    expect(moved).toMatchObject({ categoryId: reading.id, startAt: at('2026-12-23', 10), endAt: at('2026-12-23', 11) })
    expect(service.update(existing.id, { note: '整理' }).note).toBe('整理')
    expect(service.update(existing.id, { categoryId: reading.id }).categoryId).toBe(reading.id)
    // Switching from an archived category back to an active one is allowed.
    expect(service.update(existing.id, { categoryId: 'preset-gaming' }).categoryId).toBe('preset-gaming')
    // Moving an entry from an active category onto an archived one is still rejected.
    const active = service.create({ categoryId: work, startAt: at('2026-12-23', 12), endAt: at('2026-12-23', 13) })
    expectAppError(() => service.update(active.id, { categoryId: reading.id }), 'VALIDATION', '这个词条已停用')
    expectAppError(() => service.update(active.id, { categoryId: 'missing' }), 'NOT_FOUND')
  })

  it('rejects overlapping entries with conflict details but allows adjacent windows', () => {
    const first = service.create({ categoryId: work, startAt: at('2026-12-23', 9), endAt: at('2026-12-23', 11) })
    const overlap = expectAppError(
      () => service.create({ categoryId: sleep, startAt: at('2026-12-23', 10), endAt: at('2026-12-23', 12) }),
      'OVERLAP'
    )
    expect(overlap.message).toContain('重叠')
    expect(overlap.details).toBeDefined()
    expect(overlap.details).toMatchObject({
      conflicts: [{ id: first.id, startAt: at('2026-12-23', 9), endAt: at('2026-12-23', 11), categoryName: '工作' }]
    })
    // Adjacent on both sides is fine.
    const before = service.create({ categoryId: sleep, startAt: at('2026-12-23', 8), endAt: at('2026-12-23', 9) })
    const after = service.create({ categoryId: guitar, startAt: at('2026-12-23', 11), endAt: at('2026-12-23', 12) })
    expect([before.endAt, after.startAt]).toEqual([first.startAt, first.endAt])
    // Contained window is rejected.
    expectAppError(() => service.create({ categoryId: sleep, startAt: at('2026-12-23', 9, 30), endAt: at('2026-12-23', 9, 45) }), 'OVERLAP')
    // Updating an entry to touch itself is not a conflict.
    expect(service.update(first.id, { endAt: at('2026-12-23', 11, 0) }).endAt).toBe(at('2026-12-23', 11))
    // Shrinking/extending into a neighbour is rejected.
    expectAppError(() => service.update(first.id, { endAt: at('2026-12-23', 12, 30) }), 'OVERLAP')
    expectAppError(() => service.update(first.id, { startAt: at('2026-12-23', 7) }), 'OVERLAP')
    // Moving a different entry so that it touches but does not overlap is fine.
    expect(service.update(after.id, { startAt: at('2026-12-23', 11), endAt: at('2026-12-23', 13) }).endAt).toBe(at('2026-12-23', 13))
    // Delete the blocker; now the earlier rejected update succeeds.
    service.remove(after.id)
    expect(service.update(first.id, { endAt: at('2026-12-23', 12, 30) }).endAt).toBe(at('2026-12-23', 12, 30))
  })

  it('lists entries intersecting the range and clips recorded time at range edges and at now', () => {
    const beforeRange = service.create({ categoryId: sleep, startAt: at('2026-12-20', 23), endAt: at('2026-12-21', 1) })
    const inside = service.create({ categoryId: work, startAt: at('2026-12-21', 9), endAt: at('2026-12-21', 11) })
    const crossing = service.create({ categoryId: guitar, startAt: at('2026-12-23', 14), endAt: at('2026-12-23', 15) })
    // Ending exactly at now + 60s is accepted, but analytics must not count future time.
    const nearFuture = service.create({ categoryId: 'preset-fitness', startAt: at('2026-12-23', 15), endAt: at('2026-12-23', 15, 1) })
    const beforeWeek = service.create({ categoryId: work, startAt: at('2026-12-14', 1), endAt: at('2026-12-14', 2) })

    const listed = service.listByRange({ startDate: '2026-12-21', endDate: '2026-12-27', timezone: TZ })
    expect(listed.entries.map((entry) => entry.id)).toEqual([beforeRange.id, inside.id, crossing.id, nearFuture.id])
    expect(listed.entries.find((entry) => entry.id === beforeRange.id)).toMatchObject({
      startAt: beforeRange.startAt,
      endAt: beforeRange.endAt
    })
    expect(listed.entries.some((entry) => entry.id === beforeWeek.id)).toBe(false)
    expect(listed.recordedMs).toBe(4 * HOUR) // 1h clipped beforeRange + 2h inside + 1h crossing + 0h nearFuture
    expect(listed.elapsedMs).toBe(63 * HOUR)
    expect(listed.unrecordedMs).toBe(59 * HOUR)
    expect(listed.effectiveEndAt).toBe(nowMs)
    expect(listed.rangeStartAt).toBe(at('2026-12-21', 0))
    expect(listed.rangeEndExclusiveAt).toBe(at('2026-12-28', 0))
    expect(listed.days).toHaveLength(7)
    expect(listed.days[0]).toMatchObject({ date: '2026-12-21', totalMs: 24 * HOUR, startAt: at('2026-12-21', 0) })

    // A single past day ignores inclusive future tolerance and only counts elapsed time before now.
    const todayOnly = service.listByRange({ startDate: '2026-12-23', endDate: '2026-12-23', timezone: TZ })
    expect(todayOnly.recordedMs).toBe(HOUR)
    expect(todayOnly.elapsedMs).toBe(15 * HOUR)

    const analytics = new AnalyticsService(db, TZ, () => nowMs).summary({ startDate: '2026-12-21', endDate: '2026-12-27' })
    expect(analytics.recordedMs).toBe(listed.recordedMs)
    expect(analytics.unrecordedMs).toBe(listed.unrecordedMs)
    expect(analytics.byCategory.map((slice) => [slice.categoryName, slice.ms / HOUR])).toEqual([
      ['工作', 2],
      ['弹吉他', 1],
      ['睡觉', 1]
    ])
  })

  it('handles a range entirely in the future and a single past day', () => {
    const empty = service.listByRange({ startDate: '2026-12-28', endDate: '2027-01-03', timezone: TZ })
    expect(empty.entries).toEqual([])
    expect(empty.recordedMs).toBe(0)
    expect(empty.elapsedMs).toBe(0)
    expect(empty.unrecordedMs).toBe(0)
    expect(empty.effectiveEndAt).toBe(empty.rangeStartAt)
    nowMs = at('2027-01-05', 10)
    const past = service.listByRange({ startDate: '2026-12-21', endDate: '2026-12-27', timezone: TZ })
    expect(past.elapsedMs).toBe(168 * HOUR)
    expect(past.unrecordedMs).toBe(168 * HOUR)
  })

  it('accepts only validated range shapes at the contract boundary', () => {
    expect(rangeQuerySchema.safeParse({ startDate: '2026-12-21', endDate: '2026-12-27' }).success).toBe(true)
    expect(rangeQuerySchema.safeParse({ startDate: '2026-12-27', endDate: '2026-12-21' }).success).toBe(false)
    expect(rangeQuerySchema.safeParse({ startDate: '2026-12-21' }).success).toBe(false)
    // Unknown keys are stripped by the object schema, never passed through to IPC handlers.
    expect(rangeQuerySchema.parse({ startDate: '2026-12-21', endDate: '2026-12-27', timezone: 'UTC' })).toEqual({
      startDate: '2026-12-21',
      endDate: '2026-12-27'
    })
    expect(dateKeySchema.safeParse('2026-02-29').success).toBe(false)
    expect(dateKeySchema.safeParse('2024-02-29').success).toBe(true)
    expect(rangeQuerySchema.safeParse({ startDate: '2025-01-01', endDate: '2026-12-31' }).success).toBe(true)
    expect(rangeQuerySchema.safeParse({ startDate: '2015-01-01', endDate: '2026-12-31' }).success).toBe(false)
    expect(rangeQuerySchema.safeParse({ startDate: '2026-01-01', endDate: '2026-12-31' }).success).toBe(true)
    expect(rangeQuerySchema.safeParse({ startDate: '2025-12-31', endDate: '2026-12-31' }).success).toBe(true)
    // Exactly 3660 days is allowed; one more day is rejected.
    expect(rangeQuerySchema.safeParse({ startDate: '2016-01-01', endDate: '2026-01-07' }).success).toBe(true)
    expect(rangeQuerySchema.safeParse({ startDate: '2016-01-01', endDate: '2026-01-08' }).success).toBe(false)
  })
})

describe('CommitmentService', () => {
  let service: CommitmentService
  beforeEach(() => {
    nowMs = 1_000
    service = new CommitmentService(db, () => nowMs)
  })

  it('exposes the three seeded horizons', () => {
    expect(service.listHorizons().map((horizon) => horizon.key)).toEqual(['todo', 'task', 'insight'])
    expect(service.listHorizons()[0]).toMatchObject({ name: 'Todo', zhName: '短期任务', color: '#C96F4A' })
    expectAppError(() => service.list('missing'), 'NOT_FOUND', '这个任务系统不存在')
    expectAppError(() => service.create({ horizonKey: 'missing', title: 'x' }), 'NOT_FOUND')
  })

  it('creates commitments independently per horizon and trims titles', () => {
    nowMs = 1000
    const todo = service.create({
      horizonKey: 'todo',
      title: '  整理房间  ',
      details: '  先收书桌  ',
      targetDate: '2026-12-24',
      estimatedMinutes: 30,
      waitReason: '  房间清爽，心也会静下来  '
    })
    nowMs = 2000
    const task = service.create({
      horizonKey: 'task',
      title: '完成项目',
      details: null,
      targetDate: '2026-12-26',
      estimatedMinutes: 120,
      waitReason: '这是本月最重要的交付',
      importance: 9
    })
    nowMs = 3000
    const insight = service.create({
      horizonKey: 'insight',
      title: '早睡',
      estimatedMinutes: 60,
      waitReason: '长期方向不应保存 Todo/Task 字段',
      importance: 10
    })
    expect(todo).toMatchObject({
      horizonKey: 'todo',
      title: '整理房间',
      details: '先收书桌',
      targetDate: '2026-12-24',
      estimatedMinutes: 30,
      waitReason: '房间清爽，心也会静下来',
      importance: null,
      done: false,
      completedAt: null,
      createdAt: 1000,
      updatedAt: 1000
    })
    expect(task).toMatchObject({
      details: null,
      targetDate: '2026-12-26',
      estimatedMinutes: 120,
      waitReason: '这是本月最重要的交付',
      importance: 9,
      done: false,
      completedAt: null
    })
    expect(insight).toMatchObject({
      horizonKey: 'insight',
      details: null,
      targetDate: null,
      estimatedMinutes: null,
      waitReason: null,
      importance: null
    })
    expect(service.list('todo').map((item) => item.id)).toEqual([todo.id])
    expect(service.list('task').map((item) => item.id)).toEqual([task.id])
    expect(service.list('insight').map((item) => item.id)).toEqual([insight.id])
    expect(service.listHorizons()).toHaveLength(3)
  })

  it('orders active items by target date then creation order and done items by completion time', () => {
    const plan = { estimatedMinutes: 10, waitReason: '先验证排序逻辑' }
    const a = service.create({ horizonKey: 'todo', title: 'A 无日期 1', ...plan }) // sort 1
    const b = service.create({ horizonKey: 'todo', title: 'B 无日期 2', ...plan }) // sort 2
    const c = service.create({ horizonKey: 'todo', title: 'C 日期较晚', targetDate: '2027-01-10', ...plan })
    const d = service.create({ horizonKey: 'todo', title: 'D 日期较早 1', targetDate: '2027-01-05', ...plan })
    const e = service.create({ horizonKey: 'todo', title: 'E 日期较早 2', targetDate: '2027-01-05', ...plan })
    expect(service.list('todo').map((item) => item.title)).toEqual([
      'D 日期较早 1',
      'E 日期较早 2',
      'C 日期较晚',
      'A 无日期 1',
      'B 无日期 2'
    ])
    // Completing moves items to the bottom, newest completion first.
    nowMs = 5_000
    service.update(b.id, { done: true })
    nowMs = 6_000
    service.update(d.id, { done: true })
    nowMs = 7_000
    expect(service.list('todo').map((item) => item.title)).toEqual([
      'E 日期较早 2',
      'C 日期较晚',
      'A 无日期 1',
      'D 日期较早 1',
      'B 无日期 2'
    ])
    expect(service.list('todo').filter((item) => item.done).map((item) => item.completedAt)).toEqual([6_000, 5_000])
  })

  it('toggles done idempotently and clears completedAt when reopened', () => {
    const item = service.create({
      horizonKey: 'task',
      title: '学习 TypeScript',
      details: '每天 30 分钟',
      targetDate: '2026-12-26',
      estimatedMinutes: 60,
      waitReason: '把类型系统学好，减少低级错误',
      importance: 8
    })
    nowMs = 2000
    const completed = service.update(item.id, { done: true })
    expect(completed.done).toBe(true)
    expect(completed.completedAt).toBe(2000)
    expect(completed.updatedAt).toBe(2000)
    // Completing again keeps the original completion timestamp.
    nowMs = 3000
    const again = service.update(item.id, { done: true, title: '学习 TypeScript 进阶' })
    expect(again.completedAt).toBe(2000)
    expect(again.updatedAt).toBe(3000)
    expect(again.title).toBe('学习 TypeScript 进阶')
    // Reopening clears completion time.
    nowMs = 4000
    const reopened = service.update(item.id, { done: false })
    expect(reopened.done).toBe(false)
    expect(reopened.completedAt).toBeNull()
    // Completing again records the new time.
    nowMs = 5000
    expect(service.update(item.id, { done: true }).completedAt).toBe(5000)
  })

  it('preserves omitted fields and clears nullable ones explicitly', () => {
    const item = service.create({ horizonKey: 'insight', title: '减少屏幕时间', details: '睡前一小时不看手机', targetDate: '2027-03-01' })
    nowMs = 2000
    const clearedDetails = service.update(item.id, { details: null })
    expect(clearedDetails.details).toBeNull()
    expect(clearedDetails.title).toBe('减少屏幕时间')
    expect(clearedDetails.targetDate).toBe('2027-03-01')
    const clearedDate = service.update(item.id, { targetDate: null })
    expect(clearedDate.targetDate).toBeNull()
    expect(clearedDate.details).toBeNull()
    const renamed = service.update(item.id, { title: '  睡前不刷手机  ' })
    expect(renamed.title).toBe('睡前不刷手机')
    expect(renamed.targetDate).toBeNull()
    const restored = service.update(item.id, { details: '新的说明', targetDate: '2027-04-01' })
    expect(restored).toMatchObject({ details: '新的说明', targetDate: '2027-04-01' })
  })

  it('deletes commitments and reports missing ids', () => {
    const item = service.create({
      horizonKey: 'todo',
      title: '待删除',
      estimatedMinutes: 5,
      waitReason: '测试删除与墓碑'
    })
    expect(service.remove(item.id)).toEqual({ id: item.id })
    expectAppError(() => service.get(item.id), 'NOT_FOUND', '这条任务不存在或已被删除')
    expectAppError(() => service.update(item.id, { done: true }), 'NOT_FOUND')
    expectAppError(() => service.remove(item.id), 'NOT_FOUND')
  })

  it('records progress notes per commitment and exposes the latest stage', () => {
    nowMs = 10_000
    const item = service.create({
      horizonKey: 'task',
      title: '提交年度报告',
      estimatedMinutes: 180,
      targetDate: '2026-12-26',
      waitReason: '本周必须交付',
      importance: 9
    })
    expect(item.currentStage).toBeNull()
    expect(item.stageUpdatedAt).toBeNull()
    expect(service.listProgress(item.id)).toEqual([])

    nowMs = 12_000
    const first = service.addProgress(item.id, { text: '  初稿完成  ' })
    expect(first.progress).toMatchObject({
      commitmentId: item.id,
      text: '初稿完成',
      createdAt: 12_000
    })
    expect(first.commitment.currentStage).toBe('初稿完成')
    expect(first.commitment.stageUpdatedAt).toBe(12_000)
    expect(first.commitment.updatedAt).toBe(12_000)
    expect(first.commitment.done).toBe(false)

    // Even if the wall clock steps backwards, the next note stays strictly newer.
    nowMs = 11_000
    const second = service.addProgress(item.id, { text: '已提交，等待审批回复' })
    expect(second.progress.createdAt).toBe(12_001)
    expect(second.commitment.currentStage).toBe('已提交，等待审批回复')
    expect(second.commitment.stageUpdatedAt).toBe(12_001)
    expect(second.commitment.updatedAt).toBe(12_001)
    expect(service.listProgress(item.id).map((entry) => entry.text)).toEqual([
      '初稿完成',
      '已提交，等待审批回复'
    ])

    // Toggling done and editing other fields must not erase the saved progress.
    nowMs = 13_000
    const completed = service.update(item.id, { done: true })
    expect(completed.currentStage).toBe('已提交，等待审批回复')
    expect(completed.stageUpdatedAt).toBe(12_001)
    expect(service.addProgress(item.id, { text: '已获批准' }).commitment.currentStage).toBe('已获批准')
  })

  it('validates progress notes and removes them together with the commitment', () => {
    nowMs = 20_000
    const item = service.create({ horizonKey: 'todo', title: '给编辑回信', estimatedMinutes: 10, waitReason: '很快能完成' })
    expect(() => service.addProgress(item.id, { text: '   ' })).toThrow()
    expect(() => service.addProgress(item.id, { text: 'x'.repeat(161) })).toThrow()
    expectAppError(() => service.addProgress('missing', { text: '已开始' }), 'NOT_FOUND')
    expectAppError(() => service.listProgress('missing'), 'NOT_FOUND')
    service.addProgress(item.id, { text: '已回复第一段修改意见' })
    expect(service.remove(item.id)).toEqual({ id: item.id })
    expect(db.prepare('SELECT COUNT(*) AS count FROM commitment_progress').get()).toEqual({ count: 0 })
    const tombstone = db.prepare("SELECT * FROM sync_tombstones WHERE entity = 'commitment' AND id = ?").get(item.id)
    expect(tombstone).toMatchObject({ entity: 'commitment', id: item.id })
  })
})

describe('PreferencesService and SettingsStore', () => {
  let store: SettingsStore
  beforeEach(() => {
    nowMs = 500
    store = new SettingsStore(db, () => nowMs)
  })

  function fakeAutoLaunch(initial = false) {
    const state = {
      enabled: initial,
      failNext: false,
      calls: [] as boolean[],
      isEnabled() {
        return state.enabled
      },
      setEnabled(value: boolean) {
        state.calls.push(value)
        if (state.failNext) {
          state.failNext = false
          throw new Error('os failure')
        }
        state.enabled = value
      }
    }
    return state
  }

  it('supports get/has/set/delete and boolean fallbacks', () => {
    expect(store.get('missing')).toBeUndefined()
    expect(store.has('missing')).toBe(false)
    expect(store.getBoolean('missing', true)).toBe(true)
    store.set('flag', 'true')
    expect(store.has('flag')).toBe(true)
    expect(store.getBoolean('flag', false)).toBe(true)
    store.set('flag', 'false')
    expect(store.getBoolean('flag', true)).toBe(false)
    store.set('flag', 'garbage')
    expect(store.getBoolean('flag', true)).toBe(true)
    expect(store.getBoolean('flag', false)).toBe(false)
    nowMs = 900
    store.set('flag', 'true')
    expect(nowMs).toBe(900)
    store.delete('flag')
    expect(store.get('flag')).toBeUndefined()
  })

  it('returns defaults without touching the OS in development', () => {
    const auto = fakeAutoLaunch(false)
    const prefs = new PreferencesService(store, auto, false)
    prefs.initializeAutoLaunch()
    expect(auto.calls).toEqual([])
    expect(prefs.get()).toEqual({
      autoLaunch: false,
      loginItemEnabled: false,
      reminderEnabled: true,
      reminderTime: '23:00',
      soundEnabled: true
    })
  })

  it('persists updates and reflects the OS login-item state', () => {
    const auto = fakeAutoLaunch(false)
    store.set('prefs.autoLaunch', 'false')
    const prefs = new PreferencesService(store, auto, false)
    const updated = prefs.update({ autoLaunch: true, reminderEnabled: false, reminderTime: '22:30', soundEnabled: false })
    expect(auto.calls).toEqual([true])
    expect(updated).toEqual({
      autoLaunch: true,
      loginItemEnabled: true,
      reminderEnabled: false,
      reminderTime: '22:30',
      soundEnabled: false
    })
    // Stored values survive a new service instance.
    expect(new PreferencesService(store, auto, false).get()).toEqual(updated)
    // User disabled it again.
    expect(prefs.update({ autoLaunch: false }).autoLaunch).toBe(false)
    expect(auto.enabled).toBe(false)
  })

  it('does not write the stored preference when the OS call fails', () => {
    const auto = fakeAutoLaunch(false)
    store.set('prefs.autoLaunch', 'false')
    const prefs = new PreferencesService(store, auto, false)
    auto.failNext = true
    expect(() => prefs.update({ autoLaunch: true, reminderTime: '21:00' })).toThrow('os failure')
    expect(store.get('prefs.autoLaunch')).toBe('false')
    expect(store.get('prefs.reminderTime')).toBeUndefined()
    expect(prefs.get().autoLaunch).toBe(false)
  })

  it('enables auto launch once on first packaged run and tolerates errors', () => {
    const auto = fakeAutoLaunch(false)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const prefs = new PreferencesService(store, auto, true)
    expect(prefs.get()).toMatchObject({ autoLaunch: true, loginItemEnabled: false })
    prefs.initializeAutoLaunch()
    expect(auto.calls).toEqual([true])
    expect(store.get('prefs.autoLaunch')).toBe('true')
    prefs.initializeAutoLaunch()
    expect(auto.calls).toEqual([true])

    const auto2 = fakeAutoLaunch(false)
    auto2.failNext = true
    const prefs2 = new PreferencesService(store, auto2, true)
    store.delete('prefs.autoLaunch')
    auto2.calls.length = 0
    prefs2.initializeAutoLaunch()
    expect(auto2.calls).toEqual([true])
    expect(store.has('prefs.autoLaunch')).toBe(false)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('handles an OS adapter that throws on read', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = {
      isEnabled() {
        throw new Error('no registry')
      },
      setEnabled() {}
    }
    const prefs = new PreferencesService(store, broken, false)
    expect(prefs.get()).toMatchObject({ autoLaunch: false, loginItemEnabled: false })
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})

describe('error payloads', () => {
  it('serializes AppError details only when present', () => {
    expect(toErrorPayload(new AppError('OVERLAP', '冲突', { conflicts: [] }))).toEqual({
      code: 'OVERLAP',
      message: '冲突',
      details: { conflicts: [] }
    })
    expect(toErrorPayload(new AppError('NOT_FOUND', '没有'))).toEqual({ code: 'NOT_FOUND', message: '没有' })
  })

  it('turns unexpected errors into a generic INTERNAL payload', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(toErrorPayload(new Error('secret database detail'))).toEqual({
      code: 'INTERNAL',
      message: '发生了意外错误，请稍后再试。'
    })
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})
