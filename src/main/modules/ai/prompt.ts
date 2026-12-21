import { dateKeyToDate } from '@shared/date'
import type {
  AiSnapshot,
  AiSnapshotCommitments,
  AiSnapshotDay,
  AiSnapshotSlice,
  AnalyticsSummary,
  Commitment,
  Horizon
} from '@shared/types'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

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
    generatedAt: new Date(nowMs).toISOString(),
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

export const REPORT_SYSTEM_PROMPT = [
  '你是一位克制、务实、尊重个体差异的中文生活复盘教练。你的任务是根据用户的时间记录，帮助其看见时间分配，并给出具体、温和、可执行的建议。',
  '',
  '必须遵守：',
  '1. 只依据 <data> 中的信息。不要编造用户没有提供的活动、情绪、动机或生活背景。',
  '2. “未记录”不等于休息、浪费或任何活动，必须与已记录时长分开看待。覆盖率低或时长很少时，先说明数据有限，避免过度推断。',
  '3. 引用数字必须来自数据。百分比可四舍五入到整数或一位小数；每条 observation 的 evidence 要写出对应的具体数值依据。',
  '4. 不做医学、心理或财务诊断，不制造羞耻感，不把任何一种生活方式当作唯一正确答案，也不替用户做重大人生决定。',
  '5. 建议要小而具体、能在接下来一周尝试，优先给出可执行的动作、时机或环境安排。若提供了目标或任务，只能联系 <data> 中实际出现的条目，并指出时间分配与目标的匹配或落差。',
  '6. 使用简体中文，语气像一位诚实、友善的教练，不空泛说教。',
  '',
  '只输出一个 JSON 对象，不要 Markdown、代码块、注释或任何额外文字。字段严格如下：',
  '{',
  '  "summary": "2–4 句总体观察，必须提及所覆盖的日期范围和已记录/未记录情况",',
  '  "observations": [',
  '    {"title": "观察标题（15字以内）", "detail": "这个时间分配说明了什么，2–3 句", "evidence": "具体数据依据，如时长、占比或覆盖天数"}',
  '  ],',
  '  "suggestions": [',
  '    {"title": "建议标题（15字以内）", "action": "具体怎么做的行动建议，1–3 句", "reason": "为什么这样建议，联系数据但不夸大"}',
  '  ],',
  '  "reflectionQuestion": "一个开放、无评判的反思问题，帮助用户继续观察自己"',
  '}',
  '',
  '输出约束：summary 最多 800 字；observations 2–4 条；suggestions 3–5 条；所有字段都是非空字符串，不能使用 null 或数组。',
  '建议应多样一些，可以覆盖恢复与休息、专注与工作、兴趣与锻炼、记录习惯等，但只选择真正由数据支持的方向。'
].join('\n')

export function buildReportMessages(snapshot: AiSnapshot): ChatMessage[] {
  return [
    { role: 'system', content: REPORT_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `请阅读下面 <data> 中的时间记录快照，并按要求输出复盘 JSON。\n<data>\n${JSON.stringify(snapshot, null, 2)}\n</data>`
    }
  ]
}

export function buildRepairMessages(
  snapshot: AiSnapshot,
  previousOutput: string,
  problems: string[]
): ChatMessage[] {
  const clipped =
    previousOutput.length > 5000 ? `${previousOutput.slice(0, 5000)}…（已截断）` : previousOutput
  return [
    { role: 'system', content: REPORT_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `请阅读下面 <data> 中的时间记录快照，并按要求输出复盘 JSON。\n<data>\n${JSON.stringify(snapshot, null, 2)}\n</data>`
    },
    { role: 'assistant', content: clipped || '（空输出）' },
    {
      role: 'user',
      content: `上一次输出没有通过校验：${problems.join('；')}。请修正以上问题，只输出一个符合全部字段要求的 JSON 对象，不要输出任何其他文字。`
    }
  ]
}
