import { REMINDER_DEFAULTS } from '@shared/constants'
import { getTodayKey, parseReminderTime } from '@shared/date'
import type { DesktopPrefs, ReminderEvent } from '@shared/types'

export interface ReminderSchedulerDeps {
  now: () => number
  getPrefs: () => Pick<DesktopPrefs, 'reminderEnabled' | 'reminderTime' | 'soundEnabled'>
  getLastTriggeredDate: () => string | undefined
  setLastTriggeredDate: (dateKey: string) => void
  onFire: (event: ReminderEvent) => void
  intervalMs?: number
}

const DEFAULT_INTERVAL_MS = 5000

/**
 * Daily reminder scheduler. It polls gently (default every 5 s) instead of
 * relying on one long timer, so a sleep/resume cycle self-corrects and a
 * reminder missed before midnight still fires when the app reopens that day.
 */
export class ReminderScheduler {
  private intervalId: ReturnType<typeof setInterval> | null = null
  private snoozeId: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly deps: ReminderSchedulerDeps) {}

  start(): void {
    this.stopInterval()
    this.tick()
    this.intervalId = setInterval(() => this.tick(), this.deps.intervalMs ?? DEFAULT_INTERVAL_MS)
  }

  stop(): void {
    this.stopInterval()
    this.cancelSnooze()
  }

  tick(): void {
    let prefs: Pick<DesktopPrefs, 'reminderEnabled' | 'reminderTime' | 'soundEnabled'>
    try {
      prefs = this.deps.getPrefs()
    } catch (error) {
      console.error('[reflect] reminder scheduler could not read preferences:', error)
      return
    }
    if (!prefs.reminderEnabled) return

    const nowMs = this.deps.now()
    const today = getTodayKey(nowMs)
    if (this.deps.getLastTriggeredDate() === today) return

    let hours: number
    let minutes: number
    try {
      ;({ hours, minutes } = parseReminderTime(prefs.reminderTime))
    } catch {
      console.error('[reflect] invalid reminder time in preferences:', prefs.reminderTime)
      return
    }
    const date = new Date(nowMs)
    const dueAt = new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
      hours,
      minutes,
      0,
      0
    ).getTime()
    if (nowMs < dueAt) return

    // Mark before firing so a slow window creation or a re-entrant tick can
    // never deliver the same day's reminder twice.
    this.deps.setLastTriggeredDate(today)
    this.emit('daily', prefs)
  }

  /** Schedules a one-off nudge. Returns false when reminders are disabled. */
  snooze(minutes: number = REMINDER_DEFAULTS.snoozeMinutes): boolean {
    if (!this.deps.getPrefs().reminderEnabled) return false
    this.cancelSnooze()
    this.snoozeId = setTimeout(() => {
      this.snoozeId = null
      let prefs: Pick<DesktopPrefs, 'reminderEnabled' | 'reminderTime' | 'soundEnabled'>
      try {
        prefs = this.deps.getPrefs()
      } catch {
        return
      }
      if (!prefs.reminderEnabled) return
      this.emit('snooze', prefs)
    }, minutes * 60_000)
    return true
  }

  cancelSnooze(): void {
    if (this.snoozeId !== null) {
      clearTimeout(this.snoozeId)
      this.snoozeId = null
    }
  }

  private emit(
    kind: ReminderEvent['kind'],
    prefs: Pick<DesktopPrefs, 'reminderTime' | 'soundEnabled'>
  ): void {
    const event: ReminderEvent = {
      kind,
      scheduledTime: prefs.reminderTime,
      firedAt: this.deps.now(),
      soundEnabled: prefs.soundEnabled
    }
    try {
      this.deps.onFire(event)
    } catch (error) {
      console.error('[reflect] reminder delivery failed:', error)
    }
  }

  private stopInterval(): void {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId)
      this.intervalId = null
    }
  }
}
