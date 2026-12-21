import { dateKeyToDate, formatDateKey, todayKeyInTimezone } from '@shared/date'

export const BROWSER_TIMEZONE =
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'

const WEEKDAYS_SHORT = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const WEEKDAYS_LONG = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

export function currentTodayKey(): string {
  return todayKeyInTimezone(Date.now(), BROWSER_TIMEZONE)
}

export function weekdayLabel(dateKey: string, long = false): string {
  const day = dateKeyToDate(dateKey).getDay()
  return (long ? WEEKDAYS_LONG : WEEKDAYS_SHORT)[day] ?? ''
}

export function formatDateShort(dateKey: string): string {
  const date = dateKeyToDate(dateKey)
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

export function formatDateFull(dateKey: string): string {
  const date = dateKeyToDate(dateKey)
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

export function formatDateRange(startDate: string, endDate: string): string {
  if (startDate === endDate) return formatDateFull(startDate)
  const start = dateKeyToDate(startDate)
  const end = dateKeyToDate(endDate)
  if (start.getFullYear() === end.getFullYear()) {
    return `${formatDateFull(startDate)} – ${end.getMonth() + 1}月${end.getDate()}日`
  }
  return `${formatDateFull(startDate)} – ${formatDateFull(endDate)}`
}

export function formatDateRangeCompact(startDate: string, endDate: string): string {
  if (startDate === endDate) return formatDateShort(startDate)
  return `${formatDateShort(startDate)} – ${formatDateShort(endDate)}`
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatClock(timestamp: number): string {
  const date = new Date(timestamp)
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function formatDateInput(timestamp: number): string {
  return formatDateKey(new Date(timestamp))
}

export function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function formatEntryTimeRange(startAt: number, endAt: number): string {
  const start = new Date(startAt)
  const end = new Date(endAt)
  const sameDay =
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    start.getDate() === end.getDate()
  if (sameDay) return `${formatClock(startAt)} – ${formatClock(endAt)}`
  return `${formatDateShort(formatDateInput(startAt))} ${formatClock(startAt)} – ${formatDateShort(formatDateInput(endAt))} ${formatClock(endAt)}`
}

/** Human duration, rounded to the nearest minute for display. */
export function formatDuration(ms: number, options: { approximate?: boolean } = {}): string {
  if (ms <= 0) return '0 分钟'
  const totalMinutes = Math.round(ms / 60_000)
  if (totalMinutes === 0) return '<1 分钟'
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  const prefix = options.approximate ? '约 ' : ''
  if (hours === 0) return `${prefix}${totalMinutes} 分钟`
  if (minutes === 0) return `${prefix}${hours} 小时`
  return `${prefix}${hours} 小时 ${minutes} 分钟`
}

export function formatHours(ms: number, digits = 1): string {
  const value = ms / 3_600_000
  if (value > 0 && value < 0.1) return '<0.1'
  return value.toFixed(digits).replace(/\.0+$/, '')
}

export function formatPercent(ratio: number, digits = 1): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '0%'
  if (ratio >= 1) return '100%'
  const value = (ratio * 100).toFixed(digits)
  return `${value.replace(/\.0+$/, '')}%`
}

/** Local-time Date -> epoch ms for date + time inputs. */
export function parseLocalDateTime(dateKey: string, time: string): number | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  const timeMatch = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(time)
  if (!dateMatch || !timeMatch) return null
  const year = Number(dateMatch[1])
  const month = Number(dateMatch[2])
  const day = Number(dateMatch[3])
  const hour = Number(timeMatch[1])
  const minute = Number(timeMatch[2])
  const second = Number(timeMatch[3] ?? 0)
  if (hour > 23 || minute > 59 || second > 59) return null
  const date = new Date(year, month - 1, day, hour, minute, second, 0)
  if (date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date.getTime()
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max).trimEnd()}…`
}
