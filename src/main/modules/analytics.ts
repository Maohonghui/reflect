import type { DatabaseSync } from 'node:sqlite'
import { buildAnalytics, type AnalyticsEntry, type BuildAnalyticsParams } from '@shared/analytics'
import { localRangeToMs } from '@shared/date'
import type { AnalyticsSummary, PeriodQuery } from '@shared/types'

export { buildAnalytics }
export type { AnalyticsEntry, BuildAnalyticsParams }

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
