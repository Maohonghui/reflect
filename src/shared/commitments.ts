import type { Commitment, TaskQuadrant } from './types'

export type UrgencyLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10

/** Whole calendar days from today to the due date (negative = overdue). */
export function daysUntilDue(dueDate: string, todayKey: string): number {
  const due = Date.parse(`${dueDate}T00:00:00Z`)
  const today = Date.parse(`${todayKey}T00:00:00Z`)
  return Math.round((due - today) / 86_400_000)
}

/** DDL-derived urgency on a 1–10 scale. Overdue and due-today both sit at 10. */
export function urgencyFromDueDate(dueDate: string | null, todayKey: string): UrgencyLevel {
  if (!dueDate) return 1
  const days = daysUntilDue(dueDate, todayKey)
  if (days <= 0) return 10
  if (days === 1) return 9
  if (days <= 3) return 8
  if (days <= 5) return 7
  if (days <= 7) return 6
  if (days <= 10) return 5
  if (days <= 14) return 4
  if (days <= 20) return 3
  if (days <= 30) return 2
  return 1
}

export function quadrantOf(importance: number, urgency: number): TaskQuadrant {
  const important = importance >= 6
  const urgent = urgency >= 6
  if (important && urgent) return 'q1'
  if (important) return 'q2'
  if (urgent) return 'q3'
  return 'q4'
}

export const QUADRANT_META: Record<
  TaskQuadrant,
  { title: string; short: string; hint: string; color: string }
> = {
  q1: { title: '重要且紧急', short: '马上做', hint: '有明确期限，也值得投入。先排出第一步。', color: '#C45B45' },
  q2: { title: '重要不紧急', short: '计划做', hint: '长期最有价值的事，给它留出固定时间。', color: '#3F7F78' },
  q3: { title: '紧急不重要', short: '快速处理', hint: '能委托、缩短或批量处理，就别让它占满整天。', color: '#C9963D' },
  q4: { title: '不重要不紧急', short: '少做或删去', hint: '问问自己：现在真的需要它吗？', color: '#7D8790' }
}

/** Human-readable minutes: 45 分钟 / 1.5 小时 / 2 小时. */
export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '未填写'
  if (minutes < 60) return `${minutes} 分钟`
  const hours = minutes / 60
  const rounded = Math.round(hours * 10) / 10
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} 小时`
}

/** Returns the fields that still need to be filled for Todo/Task. Insight has no extra fields. */
export function missingCommitmentFields(item: Commitment): string[] {
  if (item.horizonKey === 'insight') return []
  const missing: string[] = []
  if (item.estimatedMinutes === null) missing.push('预计耗时')
  if (!item.waitReason || item.waitReason.trim().length === 0) missing.push('投入理由')
  if (item.horizonKey === 'task') {
    if (item.importance === null) missing.push('重要性（1–10）')
    if (!item.targetDate) missing.push('DDL（目标日期）')
  }
  return missing
}

export function isTaskReady(item: Commitment): boolean {
  if (item.horizonKey !== 'task') return false
  return missingCommitmentFields(item).length === 0
}

export function todayKeyForDate(nowMs: number): string {
  const date = new Date(nowMs)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}
