import { dateKeyToDate } from './date'
import type {
  AiSnapshot,
  AiSnapshotCommitments,
  AiSnapshotDay,
  AiSnapshotSlice,
  AnalyticsSummary,
  Commitment,
  Horizon
} from './types'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const MAX_PROMPT_DAYS = 31
const MAX_GOAL_ITEMS_PER_HORIZON = 30

function round(value: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function msToHours(ms: number): number {
  return round(ms / 3_600_000, 2)
}

export interface BuildSnapshotParams {
  analytics: AnalyticsSummary
  nowMs: number
  timezone: string
  includeCommitments: boolean
  horizons: Horizon[]
  commitmentsByHorizon: Record<string, Commitment[]>
}

export function buildSnapshot(params: BuildSnapshotParams): AiSnapshot {
  return buildSnapshotAt(params, params.nowMs)
}

/** Build a snapshot whose generatedAt can differ from the stats cutoff. */
export function buildSnapshotAt(params: BuildSnapshotParams, generatedAtMs: number): AiSnapshot {
  const { analytics, nowMs, timezone, includeCommitments } = params
  const elapsedMs = analytics.elapsedMs
  const coverage = elapsedMs > 0 ? analytics.recordedMs / elapsedMs : 0

  const byCategory: AiSnapshotSlice[] = analytics.byCategory.map((slice) => ({
    categoryId: slice.categoryId,
    categoryName: slice.categoryName,
    durationHours: msToHours(slice.ms),
    shareOfRecorded: round(slice.shareOfRecorded, 4),
    shareOfElapsed: round(slice.shareOfElapsed, 4),
    archived: slice.categoryArchived
  }))

  const recentDays = analytics.days.slice(-MAX_PROMPT_DAYS)
  const dailyTruncated = analytics.days.length > MAX_PROMPT_DAYS
  const days: AiSnapshotDay[] = recentDays.map((day) => ({
    date: day.date,
    weekday: WEEKDAYS[dateKeyToDate(day.date).getDay()] ?? '',
    elapsedHours: msToHours(day.elapsedMs),
    recordedHours: msToHours(day.recordedMs),
    unrecordedHours: msToHours(day.unrecordedMs),
    categories: day.byCategory.map((slice) => ({
      name: slice.categoryName,
      hours: msToHours(slice.ms)
    }))
  }))

  const commitments = buildCommitments(params)
  const dataNotes: string[] = [
    `时间为 ${timezone} 时区的本地时间；范围是 ${analytics.range.startDate} 至 ${analytics.range.endDate}（含首尾）。`,
    `统计截止到当前时刻，未来日期不计入；已流逝 ${msToHours(elapsedMs)} 小时，其中已记录 ${msToHours(analytics.recordedMs)} 小时，未记录 ${msToHours(analytics.unrecordedMs)} 小时，覆盖率 ${round(coverage * 100, 1)}%。`,
    '未记录只表示没有记录，可能对应任何活动，绝不能当成休息、浪费或空白时间去推断。',
    'durationHours 为小时数（四舍五入到两位小数），shareOfRecorded 表示占已记录时间的比例（0–1），shareOfElapsed 表示占已流逝时间的比例（0–1）。',
    'byCategory 只列出范围内有时长的活动；每天 categories 里没有出现的词条当天时长为 0。'
  ]
  if (coverage < 0.8) {
    dataNotes.push(
      '本次记录覆盖率低于 80%，数据不足，结论要保守；请先指出数据的局限，再把建议定位为可尝试的小实验。'
    )
  }
  if (dailyTruncated) {
    dataNotes.push(
      `报告范围较长，days 只包含最近 ${MAX_PROMPT_DAYS} 天的逐日明细；汇总、占比和时长覆盖整个范围。`
    )
  }
  if (includeCommitments) {
    dataNotes.push(
      '用户同意在本次分析中提供任务与目标的标题、目标日期和完成状态（不含详细备注）。未提供的内容不要猜测。'
    )
  } else {
    dataNotes.push('本次没有提供用户的任务与目标，不要假设或编造其存在。')
  }

  return {
    generatedAt: new Date(generatedAtMs).toISOString(),
    timezone,
    range: analytics.range,
    rangeNote: `${analytics.range.startDate} 至 ${analytics.range.endDate}，含首尾`,
    elapsedHours: msToHours(elapsedMs),
    recordedHours: msToHours(analytics.recordedMs),
    unrecordedHours: msToHours(analytics.unrecordedMs),
    coverage: round(coverage, 4),
    entryCount: analytics.entryCount,
    byCategory,
    days,
    dailyTruncated,
    commitments,
    dataNotes
  }
}

function buildCommitments(params: BuildSnapshotParams): AiSnapshotCommitments {
  if (!params.includeCommitments) return { included: false, goals: [] }
  const goals = params.horizons.map((horizon) => {
    const all = params.commitmentsByHorizon[horizon.key] ?? []
    const items = all.slice(0, MAX_GOAL_ITEMS_PER_HORIZON).map((item) => ({
      title: item.title,
      targetDate: item.targetDate,
      done: item.done
    }))
    return {
      horizonKey: horizon.key,
      horizonName: `${horizon.name}｜${horizon.zhName}`,
      activeCount: all.filter((item) => !item.done).length,
      doneCount: all.filter((item) => item.done).length,
      items,
      truncated: all.length > MAX_GOAL_ITEMS_PER_HORIZON
    }
  })
  return { included: true, goals }
}
