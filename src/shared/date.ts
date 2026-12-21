import { LIMITS } from './constants'

export const PERIOD_PRESET_IDS = [
  'week',
  'lastWeek',
  'month',
  'lastMonth',
  'weekend',
  'lastWeekend',
  'custom'
] as const

export type PeriodPresetId = (typeof PERIOD_PRESET_IDS)[number]
export type BuiltinPeriodPresetId = Exclude<PeriodPresetId, 'custom'>

export const PERIOD_PRESETS: Array<{
  id: PeriodPresetId
  label: string
  hint: string
}> = [
  { id: 'week', label: '本周', hint: '周一到周日' },
  { id: 'lastWeek', label: '上周', hint: '上一个完整周' },
  { id: 'month', label: '本月', hint: '当前自然月' },
  { id: 'lastMonth', label: '上月', hint: '上一个自然月' },
  { id: 'weekend', label: '本周末', hint: '本周六、周日' },
  { id: 'lastWeekend', label: '上周末', hint: '上周六、周日' },
  { id: 'custom', label: '自定义', hint: '任意起止日期' }
]

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export interface DateParts {
  year: number
  month: number
  day: number
}

export function parseDateKey(key: string): DateParts {
  const match = DATE_KEY_RE.exec(key)
  if (!match) {
    throw new Error(`Invalid date key: ${key}`)
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const check = new Date(year, month - 1, day)
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    throw new Error(`Invalid calendar date: ${key}`)
  }
  return { year, month, day }
}

export function isValidDateKey(key: string): boolean {
  try {
    parseDateKey(key)
    return true
  } catch {
    return false
  }
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function getTodayKey(now: Date | number = new Date()): string {
  return formatDateKey(new Date(now))
}

export function dateKeyToDate(key: string): Date {
  const { year, month, day } = parseDateKey(key)
  return new Date(year, month - 1, day)
}

/** Local-time bounds of a calendar day: [start, nextDayStart). */
export function dayBounds(key: string): { startAt: number; endAt: number } {
  const { year, month, day } = parseDateKey(key)
  return {
    startAt: new Date(year, month - 1, day).getTime(),
    endAt: new Date(year, month - 1, day + 1).getTime()
  }
}

export function rangeBounds(
  startDate: string,
  endDate: string
): { startAt: number; endExclusiveAt: number } {
  if (startDate > endDate) {
    throw new Error('startDate must not be after endDate')
  }
  return {
    startAt: dayBounds(startDate).startAt,
    endExclusiveAt: dayBounds(endDate).endAt
  }
}

const formatterCache = new Map<string, Intl.DateTimeFormat>()

function getZonedFormatter(timezone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timezone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
    formatterCache.set(timezone, formatter)
  }
  return formatter
}

function zonedParts(utcMs: number, timezone: string): {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
} {
  const parts = getZonedFormatter(timezone).formatToParts(new Date(utcMs))
  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const value = parts.find((part) => part.type === type)?.value ?? '0'
    return Number(value)
  }
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
    second: read('second')
  }
}

function timezoneOffsetMs(utcMs: number, timezone: string): number {
  const parts = zonedParts(utcMs, timezone)
  const asIfUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  )
  return asIfUtc - Math.floor(utcMs / 1000) * 1000
}

/** UTC timestamp of local midnight for a calendar date in an IANA timezone. */
export function zonedStartOfDayMs(dateKey: string, timezone: string): number {
  const { year, month, day } = parseDateKey(dateKey)
  const guess = Date.UTC(year, month - 1, day)
  let utc = guess - timezoneOffsetMs(guess, timezone)
  const refined = guess - timezoneOffsetMs(utc, timezone)
  if (refined !== utc) utc = refined
  return utc
}

/**
 * Local-time bounds for an inclusive date range in an IANA timezone:
 * [startAt, endExclusiveAt). Handles DST because each calendar day is
 * resolved to its own local midnight.
 */
export function localRangeToMs(
  startDate: string,
  endDate: string,
  timezone: string
): { startAt: number; endExclusiveAt: number } {
  if (startDate > endDate) {
    throw new Error('startDate must not be after endDate')
  }
  return {
    startAt: zonedStartOfDayMs(startDate, timezone),
    endExclusiveAt: zonedStartOfDayMs(addDays(endDate, 1), timezone)
  }
}

/** Current calendar date (YYYY-MM-DD) in an IANA timezone. */
export function todayKeyInTimezone(nowMs: number, timezone: string): string {
  const parts = zonedParts(nowMs, timezone)
  return `${String(parts.year).padStart(4, '0')}-${pad(parts.month)}-${pad(parts.day)}`
}

export function addDays(key: string, amount: number): string {
  const { year, month, day } = parseDateKey(key)
  return formatDateKey(new Date(year, month - 1, day + amount))
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

export function addMonths(key: string, amount: number): string {
  const { year, month, day } = parseDateKey(key)
  const targetIndex = year * 12 + (month - 1) + amount
  const targetYear = Math.floor(targetIndex / 12)
  const targetMonth = (targetIndex % 12) + 1
  const clampedDay = Math.min(day, daysInMonth(targetYear, targetMonth))
  return `${String(targetYear).padStart(4, '0')}-${pad(targetMonth)}-${pad(clampedDay)}`
}

/** Monday-based week start. */
export function startOfWeekKey(key: string): string {
  const date = dateKeyToDate(key)
  const offset = (date.getDay() + 6) % 7
  return addDays(key, -offset)
}

export function startOfMonthKey(key: string): string {
  const { year, month } = parseDateKey(key)
  return `${String(year).padStart(4, '0')}-${pad(month)}-01`
}

export function endOfMonthKey(key: string): string {
  const { year, month } = parseDateKey(key)
  return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(daysInMonth(year, month))}`
}

export function eachDateKey(startDate: string, endDate: string): string[] {
  const result: string[] = []
  let cursor = startDate
  let guard = 0
  while (cursor <= endDate) {
    result.push(cursor)
    if (result.length > LIMITS.reportDays) {
      throw new Error('Date range is too large')
    }
    cursor = addDays(cursor, 1)
    guard += 1
    if (guard > 100_000) {
      throw new Error('Date iteration limit exceeded')
    }
  }
  return result
}

export function countDays(startDate: string, endDate: string): number {
  return eachDateKey(startDate, endDate).length
}

export interface ResolvedPeriod {
  preset: BuiltinPeriodPresetId
  startDate: string
  endDate: string
  label: string
}

function shortRangeLabel(startDate: string, endDate: string, todayKey: string): string {
  const start = parseDateKey(startDate)
  const end = parseDateKey(endDate)
  const today = parseDateKey(todayKey)
  const left =
    start.year === today.year ? `${start.month}月${start.day}日` : `${start.year}年${start.month}月${start.day}日`
  const right =
    start.year === end.year ? `${end.month}月${end.day}日` : `${end.year}年${end.month}月${end.day}日`
  return `${left} – ${right}`
}

export function resolveBuiltinPeriod(
  preset: BuiltinPeriodPresetId,
  anchorDate: string,
  todayKey: string
): ResolvedPeriod {
  const thisWeekStart = startOfWeekKey(todayKey)
  const weekStart = startOfWeekKey(anchorDate)

  if (preset === 'week' || preset === 'lastWeek' || preset === 'weekend' || preset === 'lastWeekend') {
    const isWeekend = preset === 'weekend' || preset === 'lastWeekend'
    const shiftWeeks = preset === 'lastWeek' || preset === 'lastWeekend' ? -1 : 0
    const startDate = addDays(weekStart, shiftWeeks * 7 + (isWeekend ? 5 : 0))
    const endDate = addDays(startDate, isWeekend ? 1 : 6)
    // The relative label belongs to the *preset*, not to the date it happens to
    // resolve to. Once the user steps away from the current week we switch to
    // an explicit date range so "本周" can never sit above last week's numbers.
    const isCurrentAnchor = weekStart === thisWeekStart
    const relativeLabel = isWeekend
      ? shiftWeeks === 0
        ? '本周末'
        : '上周末'
      : shiftWeeks === 0
        ? '本周'
        : '上周'
    const label = isCurrentAnchor
      ? relativeLabel
      : shortRangeLabel(startDate, endDate, todayKey)
    return { preset, startDate, endDate, label }
  }

  const monthStart = startOfMonthKey(anchorDate)
  const shiftMonths = preset === 'lastMonth' ? -1 : 0
  const startDate = addMonths(monthStart, shiftMonths)
  const endDate = endOfMonthKey(startDate)
  const thisMonthStart = startOfMonthKey(todayKey)
  const { year, month } = parseDateKey(startDate)
  // "本月/上月" is only accurate while the preset still points at the month
  // next to today. A stale anchor (e.g. after navigating months) gets an
  // explicit year-month label; the report must never mislabel its own data.
  const label =
    monthStart === thisMonthStart
      ? preset === 'lastMonth'
        ? '上月'
        : '本月'
      : `${year}年${month}月`
  return { preset, startDate, endDate, label }
}

export function shiftPeriodAnchor(
  preset: BuiltinPeriodPresetId,
  anchorDate: string,
  delta: number
): string {
  if (preset === 'month' || preset === 'lastMonth') {
    return addMonths(startOfMonthKey(anchorDate), delta)
  }
  return addDays(anchorDate, delta * 7)
}

export function clampEffectiveEnd(
  rangeStartAt: number,
  rangeEndExclusiveAt: number,
  nowMs: number
): number {
  return Math.min(rangeEndExclusiveAt, Math.max(rangeStartAt, nowMs))
}

const HH_MM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isValidReminderTime(value: string): boolean {
  return HH_MM_RE.test(value)
}

export function parseReminderTime(value: string): { hours: number; minutes: number } {
  const match = HH_MM_RE.exec(value)
  if (!match) {
    throw new Error(`Invalid reminder time: ${value}`)
  }
  return { hours: Number(match[1]), minutes: Number(match[2]) }
}

/** Next local timestamp at which a daily reminder at HH:mm should fire. */
export function nextReminderAt(nowMs: number, time: string): number {
  const { hours, minutes } = parseReminderTime(time)
  const now = new Date(nowMs)
  const candidate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    hours,
    minutes,
    0,
    0
  )
  if (candidate.getTime() <= nowMs) {
    candidate.setDate(candidate.getDate() + 1)
  }
  return candidate.getTime()
}
