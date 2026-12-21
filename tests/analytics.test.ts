import { describe, expect, it } from 'vitest'
import { localRangeToMs, zonedStartOfDayMs } from '@shared/date'
import { buildAnalytics, type AnalyticsEntry } from '@main/modules/analytics'

const TZ = 'Asia/Shanghai'
const HOUR = 3_600_000

function at(date: string, hour: number, minute = 0): number {
  return localRangeToMs(date, date, TZ).startAt + hour * HOUR + minute * 60_000
}

function entry(
  id: string,
  categoryId: string,
  categoryName: string,
  startAt: number,
  endAt: number,
  extra: Partial<AnalyticsEntry> = {}
): AnalyticsEntry {
  return {
    id,
    categoryId,
    categoryName,
    categoryColor: '#123456',
    categoryArchived: false,
    startAt,
    endAt,
    ...extra
  }
}

describe('buildAnalytics', () => {
  const startDate = '2026-12-21'
  const endDate = '2026-12-27'
  const nowMs = at('2026-12-23', 15)
  const entries: AnalyticsEntry[] = [
    entry('sleep', 'sleep', '睡觉', at('2026-12-21', 0), at('2026-12-21', 8), { categoryColor: '#6366f1' }),
    entry('work', 'work', '工作', at('2026-12-21', 9), at('2026-12-21', 13), { categoryColor: '#0ea5e9' }),
    entry('read', 'reading', '阅读', at('2026-12-21', 13), at('2026-12-21', 14), { categoryArchived: true }),
    // Crosses midnight: 2h on Tuesday + 2h on Wednesday.
    entry('game', 'gaming', '打游戏', at('2026-12-22', 22), at('2026-12-23', 2)),
    // Ends in the future relative to now (15:00): only 1h has elapsed.
    entry('guitar', 'guitar', '弹吉他', at('2026-12-23', 14), at('2026-12-23', 16)),
    // Wholly in the future: must never be counted.
    entry('future', 'work', '工作', at('2026-12-24', 10), at('2026-12-24', 12))
  ]

  // Reuse a 3h work entry instead of the 4h one used in the fixture above.
  entries[1] = entry('work', 'work', '工作', at('2026-12-21', 9), at('2026-12-21', 12), { categoryColor: '#0ea5e9' })

  const result = buildAnalytics({ startDate, endDate, timezone: TZ, nowMs, entries })

  it('clips the period to elapsed time and never counts the future', () => {
    expect(result.rangeStartAt).toBe(at('2026-12-21', 0))
    expect(result.rangeEndExclusiveAt).toBe(at('2026-12-28', 0))
    expect(result.effectiveEndAt).toBe(nowMs)
    expect(result.elapsedMs).toBe(63 * HOUR)
    // sleep 8 + work 3 + reading 1 + gaming 4 + guitar 1
    expect(result.recordedMs).toBe(17 * HOUR)
    expect(result.unrecordedMs).toBe(46 * HOUR)
    expect(result.entryCount).toBe(5)
  })

  it('sorts by duration and computes shares against recorded and elapsed time', () => {
    expect(result.byCategory.map((slice) => slice.categoryName)).toEqual([
      '睡觉',
      '打游戏',
      '工作',
      '弹吉他',
      '阅读'
    ])
    expect(result.byCategory.map((slice) => slice.ms / HOUR)).toEqual([8, 4, 3, 1, 1])
    const sleep = result.byCategory[0]!
    expect(sleep.categoryColor).toBe('#6366f1')
    expect(sleep.shareOfRecorded).toBeCloseTo(8 / 17, 10)
    expect(sleep.shareOfElapsed).toBeCloseTo(8 / 63, 10)
    expect(result.byCategory.reduce((sum, slice) => sum + slice.shareOfRecorded, 0)).toBeCloseTo(1, 10)
    expect(result.byCategory.reduce((sum, slice) => sum + slice.shareOfElapsed, 0)).toBeCloseTo(17 / 63, 10)
    expect(result.byCategory.find((slice) => slice.categoryId === 'reading')?.categoryArchived).toBe(true)
  })

  it('splits entries that cross midnight across their calendar days', () => {
    const [monday, tuesday, wednesday, thursday, friday, saturday, sunday] = result.days
    expect(result.days).toHaveLength(7)
    expect(monday).toMatchObject({ date: '2026-12-21', elapsedMs: 24 * HOUR, recordedMs: 12 * HOUR, unrecordedMs: 12 * HOUR })
    expect(monday!.byCategory.map((slice) => [slice.categoryName, slice.ms / HOUR])).toEqual([
      ['睡觉', 8],
      ['工作', 3],
      ['阅读', 1]
    ])
    expect(tuesday).toMatchObject({ date: '2026-12-22', elapsedMs: 24 * HOUR, recordedMs: 2 * HOUR, unrecordedMs: 22 * HOUR })
    expect(tuesday!.byCategory.map((slice) => [slice.categoryName, slice.ms / HOUR])).toEqual([['打游戏', 2]])
    expect(wednesday).toMatchObject({ date: '2026-12-23', elapsedMs: 15 * HOUR, recordedMs: 3 * HOUR, unrecordedMs: 12 * HOUR })
    expect(wednesday!.byCategory.map((slice) => [slice.categoryName, slice.ms / HOUR])).toEqual([
      ['打游戏', 2],
      ['弹吉他', 1]
    ])
    // Day-level shares are shares of the whole period, matching the chart legend.
    expect(wednesday!.byCategory[0]!.shareOfElapsed).toBeCloseTo(2 / 63, 10)
    expect(wednesday!.byCategory[0]!.shareOfRecorded).toBeCloseTo(2 / 17, 10)
    for (const day of [thursday!, friday!, saturday!, sunday!]) {
      expect(day.elapsedMs).toBe(0)
      expect(day.recordedMs).toBe(0)
      expect(day.unrecordedMs).toBe(0)
      expect(day.byCategory).toEqual([])
      expect(day.totalMs).toBe(24 * HOUR)
    }
  })

  it('produces zeroed shares for a wholly future range', () => {
    const future = buildAnalytics({
      startDate: '2026-12-28',
      endDate: '2027-01-03',
      timezone: TZ,
      nowMs,
      entries: [entry('x', 'work', '工作', at('2026-12-29', 9), at('2026-12-29', 11))]
    })
    expect(future.elapsedMs).toBe(0)
    expect(future.recordedMs).toBe(0)
    expect(future.unrecordedMs).toBe(0)
    expect(future.entryCount).toBe(0)
    expect(future.effectiveEndAt).toBe(future.rangeStartAt)
    expect(future.byCategory).toEqual([])
    for (const day of future.days) {
      expect(day.elapsedMs).toBe(0)
      expect(day.recordedMs).toBe(0)
      expect(day.unrecordedMs).toBe(0)
      expect(day.byCategory).toEqual([])
    }
  })

  it('clips entries crossing the range boundaries on both sides', () => {
    const pastNow = at('2027-01-05', 12)
    const clipped = buildAnalytics({
      startDate,
      endDate,
      timezone: TZ,
      nowMs: pastNow,
      entries: [
        // 2h before the range + 1h inside Monday
        entry('before', 'work', '工作', at('2026-12-20', 22), at('2026-12-21', 1)),
        entry('sleep', 'sleep', '睡觉', at('2026-12-21', 1), at('2026-12-21', 2)),
        // 1h inside Sunday + 1h after the range
        entry('after', 'guitar', '弹吉他', at('2026-12-27', 23), at('2026-12-28', 1)),
        entry('outside', 'work', '工作', at('2026-12-20', 10), at('2026-12-20', 11))
      ]
    })
    expect(clipped.elapsedMs).toBe(168 * HOUR)
    expect(clipped.recordedMs).toBe(3 * HOUR)
    expect(clipped.unrecordedMs).toBe(165 * HOUR)
    expect(clipped.entryCount).toBe(3)
    expect(clipped.days[0]!.recordedMs).toBe(2 * HOUR)
    expect(clipped.days[0]!.byCategory.map((slice) => [slice.categoryName, slice.ms / HOUR])).toEqual([
      ['工作', 1],
      ['睡觉', 1]
    ])
    expect(clipped.days[6]!.recordedMs).toBe(1 * HOUR)
    expect(clipped.days[6]!.byCategory.map((slice) => [slice.categoryName, slice.ms / HOUR])).toEqual([['弹吉他', 1]])
    expect(clipped.byCategory.find((slice) => slice.categoryName === '打游戏')).toBeUndefined()
    // Equal durations tie-break deterministically by the zh-CN collation used in buildAnalytics.
    expect(clipped.byCategory.map((slice) => [slice.categoryName, slice.ms / HOUR])).toEqual([
      ['弹吉他', 1],
      ['工作', 1],
      ['睡觉', 1]
    ])
  })

  it('handles a 23-hour DST day in a non-UTC timezone without losing time', () => {
    const ny = 'America/New_York'
    const now = localRangeToMs('2026-03-10', '2026-03-10', ny).endExclusiveAt
    // 23:00 EST on Mar 7 -> 04:00 EDT on Mar 8 (clocks jump from 02:00 to 03:00).
    const entryStart = zonedStartOfDayMs('2026-03-07', ny) + 23 * HOUR
    const entryEnd = zonedStartOfDayMs('2026-03-08', ny) + 3 * HOUR
    const daylight = buildAnalytics({
      startDate: '2026-03-07',
      endDate: '2026-03-09',
      timezone: ny,
      nowMs: now,
      entries: [entry('night', 'sleep', '睡觉', entryStart, entryEnd)]
    })
    expect(daylight.elapsedMs).toBe((24 + 23 + 24) * HOUR)
    expect(daylight.days.map((day) => day.elapsedMs / HOUR)).toEqual([24, 23, 24])
    expect(daylight.days.map((day) => day.recordedMs / HOUR)).toEqual([1, 3, 0])
    expect(daylight.recordedMs).toBe(4 * HOUR)
    expect(daylight.unrecordedMs).toBe(67 * HOUR)
  })

  it('returns an empty but well-formed summary when there are no entries', () => {
    const empty = buildAnalytics({ startDate, endDate, timezone: TZ, nowMs, entries: [] })
    expect(empty.recordedMs).toBe(0)
    expect(empty.entryCount).toBe(0)
    expect(empty.byCategory).toEqual([])
    expect(empty.unrecordedMs).toBe(empty.elapsedMs)
    expect(empty.days.every((day) => day.recordedMs === 0 && day.unrecordedMs === day.elapsedMs)).toBe(true)
  })
})
