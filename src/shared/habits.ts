import { addDays } from './date'
import type { Habit, HabitCheckin } from './types'

export interface HabitHeatCell {
  dateKey: string
  scheduled: boolean
  checked: boolean
}

export interface HabitStats {
  currentStreak: number
  bestStreak: number
  weekDone: number
  weekScheduled: number
  weekRate: number
  last28: HabitHeatCell[]
  last7: string[]
  doneToday: boolean
  scheduledToday: boolean
}

/** ISO weekday for a date key: Monday = 1 … Sunday = 7. */
export function isoWeekday(dateKey: string): number {
  const day = new Date(`${dateKey}T00:00:00Z`).getUTCDay()
  return day === 0 ? 7 : day
}

export function isScheduledOn(habit: Pick<Habit, 'weekdays'>, dateKey: string): boolean {
  return habit.weekdays.includes(isoWeekday(dateKey))
}

/** Monday of the week containing `dateKey`. */
export function weekStartKey(dateKey: string): string {
  return addDays(dateKey, -(isoWeekday(dateKey) - 1))
}

export function isCheckinWindow(dateKey: string, todayKey: string): boolean {
  return dateKey <= todayKey && dateKey >= addDays(todayKey, -7)
}

export function checkinId(habitId: string, dateKey: string): string {
  return `${habitId}:${dateKey}`
}

/**
 * Pure stats used by both the desktop and mobile UIs. Streaks count scheduled
 * days only; an unchecked "today" does not break a streak until the day ends.
 */
export function computeHabitStats(
  habit: Pick<Habit, 'id' | 'weekdays' | 'createdAt'>,
  checkins: Pick<HabitCheckin, 'habitId' | 'dateKey'>[],
  todayKey: string
): HabitStats {
  const checkedDates = new Set(checkins.filter((item) => item.habitId === habit.id).map((item) => item.dateKey))
  const isScheduled = (dateKey: string): boolean => isScheduledOn(habit, dateKey)

  // Current streak: skip today while it is still open and unchecked.
  let cursor = todayKey
  if (isScheduled(todayKey) && !checkedDates.has(todayKey)) cursor = addDays(todayKey, -1)
  let currentStreak = 0
  for (let index = 0; index < 3660; index += 1) {
    if (isScheduled(cursor)) {
      if (!checkedDates.has(cursor)) break
      currentStreak += 1
    }
    cursor = addDays(cursor, -1)
  }

  // Best streak across history: walk scheduled days between the earliest
  // check-in and today, resetting on every missed scheduled day.
  const sortedDates = [...checkedDates].sort()
  let bestStreak = 0
  if (sortedDates.length > 0) {
    const first = sortedDates[0]
    let running = 0
    let scan = first
    for (let index = 0; index < 3660 && scan && scan <= todayKey; index += 1) {
      if (isScheduled(scan)) {
        if (checkedDates.has(scan)) {
          running += 1
          if (running > bestStreak) bestStreak = running
        } else {
          running = 0
        }
      }
      scan = addDays(scan, 1)
    }
  }

  // This week's completion rate counts scheduled days up to and including today.
  const monday = weekStartKey(todayKey)
  let weekDone = 0
  let weekScheduled = 0
  for (let offset = 0; offset < 7; offset += 1) {
    const dateKey = addDays(monday, offset)
    if (dateKey > todayKey) break
    if (!isScheduled(dateKey)) continue
    weekScheduled += 1
    if (checkedDates.has(dateKey)) weekDone += 1
  }
  const weekRate = weekScheduled === 0 ? 0 : Math.round((weekDone / weekScheduled) * 100)

  const last28: HabitHeatCell[] = []
  for (let offset = 27; offset >= 0; offset -= 1) {
    const dateKey = addDays(todayKey, -offset)
    last28.push({ dateKey, scheduled: isScheduled(dateKey), checked: checkedDates.has(dateKey) })
  }
  const last7: string[] = []
  for (let offset = 6; offset >= 0; offset -= 1) last7.push(addDays(todayKey, -offset))

  return {
    currentStreak,
    bestStreak,
    weekDone,
    weekScheduled,
    weekRate,
    last28,
    last7,
    doneToday: checkedDates.has(todayKey),
    scheduledToday: isScheduled(todayKey)
  }
}
