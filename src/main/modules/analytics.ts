import type { DatabaseSync } from 'node:sqlite'
import { eachDateKey, localRangeToMs } from '@shared/date'
import type {
  AnalyticsSummary,
  CategorySlice,
  DailyActivity,
  PeriodQuery
} from '@shared/types'

export interface AnalyticsEntry {
  id: string
  categoryId: string
  categoryName: string
  categoryColor: string
  categoryArchived: boolean
  startAt: number
  endAt: number
}

export interface BuildAnalyticsParams {
  startDate: string
  endDate: string
  timezone: string
  nowMs: number
  entries: AnalyticsEntry[]
}

interface CategoryAccumulator {
  categoryId: string
  categoryName: string
  categoryColor: string
  categoryArchived: boolean
  ms: number
}

/**
 * Pure analytics computation. Every duration is clipped to
 * [rangeStart, min(rangeEndExclusive, now)) so future time is never counted.
 */
export function buildAnalytics(params: BuildAnalyticsParams): AnalyticsSummary {
  const { startDate, endDate, timezone, nowMs, entries } = params
  const bounds = localRangeToMs(startDate, endDate, timezone)
  const startAt = bounds.startAt
  const endExclusiveAt = bounds.endExclusiveAt
  const effectiveEndAt = Math.max(startAt, Math.min(endExclusiveAt, nowMs))
  const elapsedMs = effectiveEndAt - startAt

  const dayKeys = eachDateKey(startDate, endDate)
  const days: DailyActivity[] = dayKeys.map((date) => {
    const dayBounds = localRangeToMs(date, date, timezone)
    const totalMs = dayBounds.endExclusiveAt - dayBounds.startAt
    const dayEnd = Math.min(dayBounds.endExclusiveAt, effectiveEndAt)
    const dayElapsed = Math.max(0, dayEnd - dayBounds.startAt)
    return {
      date,
      startAt: dayBounds.startAt,
      endAt: dayBounds.endExclusiveAt,
      totalMs,
      elapsedMs: dayElapsed,
      recordedMs: 0,
      unrecordedMs: dayElapsed,
      byCategory: []
    }
  })

  const totals = new Map<string, CategoryAccumulator>()
  const perDay = days.map(() => new Map<string, CategoryAccumulator>())
  let recordedMs = 0
  let entryCount = 0

  for (const entry of entries) {
    const clippedStart = Math.max(entry.startAt, startAt)
    const clippedEnd = Math.min(entry.endAt, effectiveEndAt)
    if (clippedEnd <= clippedStart) continue
    entryCount += 1

    let total = totals.get(entry.categoryId)
    if (!total) {
      total = {
        categoryId: entry.categoryId,
        categoryName: entry.categoryName,
        categoryColor: entry.categoryColor,
        categoryArchived: entry.categoryArchived,
        ms: 0
      }
      totals.set(entry.categoryId, total)
    }

    for (let index = 0; index < days.length; index += 1) {
      const day = days[index]!
      const segmentStart = Math.max(clippedStart, day.startAt)
      const segmentEnd = Math.min(clippedEnd, day.endAt)
      if (segmentEnd <= segmentStart) continue
      const segmentMs = segmentEnd - segmentStart
      total.ms += segmentMs
      recordedMs += segmentMs
      day.recordedMs += segmentMs

      const dayMap = perDay[index]!
      let dayTotal = dayMap.get(entry.categoryId)
      if (!dayTotal) {
        dayTotal = { ...total, ms: 0 }
        dayMap.set(entry.categoryId, dayTotal)
      }
      dayTotal.ms += segmentMs
    }
  }

  for (let index = 0; index < days.length; index += 1) {
    const day = days[index]!
    day.unrecordedMs = Math.max(0, day.elapsedMs - day.recordedMs)
    day.byCategory = [...perDay[index]!.values()]
      .filter((item) => item.ms > 0)
      .sort(compareSlices)
      .map((item) => toSlice(item, recordedMs, elapsedMs))
  }

  const byCategory: CategorySlice[] = [...totals.values()]
    .filter((item) => item.ms > 0)
    .sort(compareSlices)
    .map((item) => toSlice(item, recordedMs, elapsedMs))

  return {
    range: { startDate, endDate },
    rangeStartAt: startAt,
    rangeEndExclusiveAt: endExclusiveAt,
    effectiveEndAt,
    elapsedMs,
    recordedMs,
    unrecordedMs: Math.max(0, elapsedMs - recordedMs),
    entryCount,
    byCategory,
    days
  }
}

function compareSlices(a: CategoryAccumulator, b: CategoryAccumulator): number {
  if (b.ms !== a.ms) return b.ms - a.ms
  return a.categoryName.localeCompare(b.categoryName, 'zh-CN')
}

function toSlice(
  item: CategoryAccumulator,
  recordedMs: number,
  elapsedMs: number
): CategorySlice {
  return {
    categoryId: item.categoryId,
    categoryName: item.categoryName,
    categoryColor: item.categoryColor,
    categoryArchived: item.categoryArchived,
    ms: item.ms,
    shareOfRecorded: recordedMs > 0 ? item.ms / recordedMs : 0,
    shareOfElapsed: elapsedMs > 0 ? item.ms / elapsedMs : 0
  }
}

export class AnalyticsService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly timezone: string,
    private readonly now: () => number = Date.now
  ) {}

  summary(query: PeriodQuery): AnalyticsSummary {
    const range = localRangeToMs(query.startDate, query.endDate, this.timezone)
    const rows = this.db
      .prepare(
        `SELECT e.id, e.category_id, e.start_at, e.end_at,
                c.name AS category_name, c.color AS category_color,
                c.archived_at AS category_archived_at
         FROM time_entries e JOIN categories c ON c.id = e.category_id
         WHERE e.end_at > ? AND e.start_at < ?
         ORDER BY e.start_at ASC`
      )
      .all(range.startAt, range.endExclusiveAt) as Array<{
      id: string
      category_id: string
      start_at: number
      end_at: number
      category_name: string
      category_color: string
      category_archived_at: number | null
    }>
    return buildAnalytics({
      startDate: query.startDate,
      endDate: query.endDate,
      timezone: this.timezone,
      nowMs: this.now(),
      entries: rows.map((row) => ({
        id: row.id,
        categoryId: row.category_id,
        categoryName: row.category_name,
        categoryColor: row.category_color,
        categoryArchived: row.category_archived_at !== null,
        startAt: row.start_at,
        endAt: row.end_at
      }))
    })
  }
}
