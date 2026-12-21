import { describe, expect, it } from 'vitest'
import { rangeQuerySchema } from '@shared/contracts'
import {
  addDays,
  addMonths,
  clampEffectiveEnd,
  countDays,
  eachDateKey,
  endOfMonthKey,
  endOfQuarterKey,
  isValidDateKey,
  isValidReminderTime,
  localRangeToMs,
  nextReminderAt,
  parseDateKey,
  resolveBuiltinPeriod,
  shiftPeriodAnchor,
  startOfMonthKey,
  startOfQuarterKey,
  startOfWeekKey,
  todayKeyInTimezone,
  zonedStartOfDayMs
} from '@shared/date'

describe('date keys', () => {
  it('parses valid calendar dates strictly', () => {
    expect(parseDateKey('2026-12-21')).toEqual({ year: 2026, month: 12, day: 21 })
    expect(parseDateKey('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 })
    expect(isValidDateKey('2026-02-29')).toBe(false)
    expect(isValidDateKey('2026-13-01')).toBe(false)
    expect(isValidDateKey('2026-1-1')).toBe(false)
    expect(isValidDateKey('not-a-date')).toBe(false)
    expect(() => parseDateKey('2026-04-31')).toThrow()
  })

  it('adds days and months across boundaries with end-of-month clamping', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29')
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29')
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28')
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15')
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15')
    expect(addMonths('2026-05-31', 13)).toBe('2027-06-30')
    expect(startOfWeekKey('2026-12-21')).toBe('2026-12-21')
    expect(startOfWeekKey('2026-12-27')).toBe('2026-12-21')
    expect(startOfWeekKey('2027-01-01')).toBe('2026-12-28')
    expect(startOfMonthKey('2026-12-21')).toBe('2026-12-01')
    expect(endOfMonthKey('2028-02-10')).toBe('2028-02-29')
  })

  it('enumerates inclusive ranges and enforces the report limit', () => {
    expect(eachDateKey('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02'
    ])
    expect(countDays('2026-01-01', '2026-12-31')).toBe(365)
    expect(eachDateKey('2026-12-21', '2026-12-20')).toEqual([])
    expect(() => eachDateKey('2000-01-01', '2026-01-01')).toThrow('Date range is too large')
  })
})

describe('zoned time helpers', () => {
  it('converts local midnights in Asia/Shanghai to UTC instants', () => {
    expect(zonedStartOfDayMs('2026-12-21', 'Asia/Shanghai')).toBe(Date.parse('2026-12-20T16:00:00.000Z'))
    const bounds = localRangeToMs('2026-12-21', '2026-12-27', 'Asia/Shanghai')
    expect(bounds.endExclusiveAt - bounds.startAt).toBe(7 * 86_400_000)
    expect(todayKeyInTimezone(Date.parse('2026-12-21T15:59:59Z'), 'Asia/Shanghai')).toBe('2026-12-21')
    expect(todayKeyInTimezone(Date.parse('2026-12-21T16:00:00Z'), 'Asia/Shanghai')).toBe('2026-12-22')
  })

  it('handles 23-hour and 25-hour DST days in America/New_York', () => {
    const spring = localRangeToMs('2026-03-08', '2026-03-08', 'America/New_York')
    expect(spring.endExclusiveAt - spring.startAt).toBe(23 * 3_600_000)
    expect(spring.startAt).toBe(Date.parse('2026-03-08T05:00:00Z'))
    const fall = localRangeToMs('2026-11-01', '2026-11-01', 'America/New_York')
    expect(fall.endExclusiveAt - fall.startAt).toBe(25 * 3_600_000)
    // Sat 00:00 EST through Tue 00:00 EDT: 24h + 23h + 24h.
    const spanning = localRangeToMs('2026-03-07', '2026-03-09', 'America/New_York')
    expect(spanning.endExclusiveAt - spanning.startAt).toBe(71 * 3_600_000)
    expect(() => localRangeToMs('2026-12-22', '2026-12-21', 'Asia/Shanghai')).toThrow()
  })

  it('clamps the effective end for past, current and future ranges', () => {
    expect(clampEffectiveEnd(100, 500, 50)).toBe(100)
    expect(clampEffectiveEnd(100, 500, 300)).toBe(300)
    expect(clampEffectiveEnd(100, 500, 800)).toBe(500)
  })
})

describe('period presets', () => {
  const today = '2026-12-23' // Wednesday

  it('offers exactly four presets: week, month, quarter and custom', () => {
    expect(resolveBuiltinPeriod('week', today, today)).toEqual({
      preset: 'week',
      startDate: '2026-12-23',
      endDate: '2026-12-29',
      label: '本周'
    })
    expect(resolveBuiltinPeriod('week', '2026-12-16', today)).toMatchObject({
      startDate: '2026-12-16',
      endDate: '2026-12-22',
      label: '上周'
    })
    expect(resolveBuiltinPeriod('week', '2026-12-09', today)).toMatchObject({
      startDate: '2026-12-09',
      endDate: '2026-12-15',
      label: '12月9日 – 12月15日'
    })
    expect(resolveBuiltinPeriod('week', '2025-12-31', today)).toMatchObject({
      startDate: '2025-12-31',
      endDate: '2026-01-06',
      label: '2025年12月31日 – 2026年1月6日'
    })
  })

  it('resolves quarters by calendar boundaries', () => {
    expect(startOfQuarterKey('2026-12-23')).toBe('2026-10-01')
    expect(endOfQuarterKey('2026-12-23')).toBe('2026-12-31')
    expect(startOfQuarterKey('2026-02-14')).toBe('2026-01-01')
    expect(endOfQuarterKey('2026-05-01')).toBe('2026-06-30')
    expect(startOfQuarterKey('2024-08-09')).toBe('2024-07-01')
    expect(endOfQuarterKey('2024-08-09')).toBe('2024-09-30')
    expect(resolveBuiltinPeriod('quarter', today, today)).toEqual({
      preset: 'quarter',
      startDate: '2026-10-01',
      endDate: '2026-12-31',
      label: '本季'
    })
    expect(resolveBuiltinPeriod('quarter', '2026-08-15', today)).toMatchObject({
      startDate: '2026-07-01',
      endDate: '2026-09-30',
      label: '上季'
    })
    expect(resolveBuiltinPeriod('quarter', '2026-02-15', today)).toMatchObject({
      startDate: '2026-01-01',
      endDate: '2026-03-31',
      label: '2026年第1季度'
    })
  })

  it('resolves months and labels historical anchors by year and month', () => {
    expect(resolveBuiltinPeriod('month', today, today)).toMatchObject({
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      label: '本月'
    })
    expect(resolveBuiltinPeriod('month', '2026-11-10', today)).toMatchObject({
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      label: '上月'
    })
    expect(resolveBuiltinPeriod('month', '2026-10-10', today)).toMatchObject({
      startDate: '2026-10-01',
      endDate: '2026-10-31',
      label: '2026年10月'
    })
    expect(resolveBuiltinPeriod('month', '2025-12-10', today)).toMatchObject({
      startDate: '2025-12-01',
      endDate: '2025-12-31',
      label: '2025年12月'
    })
    // Anchoring on the 31st must not overflow a shorter month.
    expect(resolveBuiltinPeriod('month', '2026-03-31', '2026-04-15')).toMatchObject({
      startDate: '2026-03-01',
      endDate: '2026-03-31'
    })
  })

  it('shifts anchors by weeks, calendar months or quarters', () => {
    expect(shiftPeriodAnchor('week', '2026-12-23', -1)).toBe('2026-12-16')
    expect(shiftPeriodAnchor('week', '2026-12-23', 1)).toBe('2026-12-30')
    expect(shiftPeriodAnchor('month', '2026-01-31', 1)).toBe('2026-02-01')
    expect(shiftPeriodAnchor('month', '2026-01-31', -1)).toBe('2025-12-01')
    expect(shiftPeriodAnchor('quarter', '2026-10-01', -1)).toBe('2026-07-01')
    expect(shiftPeriodAnchor('quarter', '2026-10-01', 1)).toBe('2027-01-01')
    expect(shiftPeriodAnchor('quarter', '2026-02-23', 0)).toBe('2026-01-01')
  })
})


describe('reminder time helpers', () => {
  it('validates HH:mm values', () => {
    expect(isValidReminderTime('23:00')).toBe(true)
    expect(isValidReminderTime('00:00')).toBe(true)
    expect(isValidReminderTime('24:00')).toBe(false)
    expect(isValidReminderTime('9:00')).toBe(false)
    expect(isValidReminderTime('12:60')).toBe(false)
    expect(() => nextReminderAt(0, '25:00')).toThrow()
  })

  it('returns today when the time is still ahead, otherwise tomorrow', () => {
    const now = new Date(2026, 11, 21, 22, 59, 30).getTime()
    expect(nextReminderAt(now, '23:00')).toBe(new Date(2026, 11, 21, 23, 0, 0, 0).getTime())
    expect(nextReminderAt(now, '22:59')).toBe(new Date(2026, 11, 22, 22, 59, 0, 0).getTime())
    expect(nextReminderAt(now, '22:59')).toBeGreaterThan(now)
  })
})

describe('range query contract', () => {
  it('accepts valid ranges and rejects malformed or reversed ones', () => {
    expect(rangeQuerySchema.safeParse({ startDate: '2026-12-21', endDate: '2026-12-27' }).success).toBe(true)
    expect(rangeQuerySchema.safeParse({ startDate: '2026-12-27', endDate: '2026-12-21' }).success).toBe(false)
    expect(rangeQuerySchema.safeParse({ startDate: '2026-02-30', endDate: '2026-03-01' }).success).toBe(false)
    expect(rangeQuerySchema.safeParse({ startDate: '2026-01-01', endDate: '2026-12-31' }).success).toBe(true)
    expect(rangeQuerySchema.safeParse({ startDate: '2015-01-01', endDate: '2026-12-31' }).success).toBe(false)
  })
})
