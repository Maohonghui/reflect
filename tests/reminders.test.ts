import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReminderScheduler, type ReminderSchedulerDeps } from '@main/modules/reminders'
import type { DesktopPrefs, ReminderEvent } from '@shared/types'

type Prefs = Pick<DesktopPrefs, 'reminderEnabled' | 'reminderTime' | 'soundEnabled'>

function localTime(day: number, hour: number, minute: number, second = 0): number {
  return new Date(2026, 11, day, hour, minute, second, 0).getTime()
}

describe('ReminderScheduler', () => {
  let scheduler: ReminderScheduler | null = null

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    scheduler?.stop()
    scheduler = null
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function createHarness(options: { nowMs?: number; prefs?: Prefs; lastDate?: string } = {}) {
    const state = {
      nowMs: options.nowMs ?? localTime(21, 22, 59),
      prefs: options.prefs ?? ({ reminderEnabled: true, reminderTime: '23:00', soundEnabled: true } as Prefs),
      last: options.lastDate as string | undefined,
      fired: [] as ReminderEvent[],
      writes: 0
    }
    const deps: ReminderSchedulerDeps = {
      now: () => state.nowMs,
      getPrefs: () => ({ ...state.prefs }),
      getLastTriggeredDate: () => state.last,
      setLastTriggeredDate: (dateKey) => {
        state.writes += 1
        state.last = dateKey
      },
      onFire: (event) => {
        state.fired.push(event)
      }
    }
    scheduler = new ReminderScheduler(deps)
    return { state, deps, scheduler }
  }

  it('fires once at or after the configured local time, then waits for the next day', () => {
    const { state, scheduler } = createHarness()
    scheduler.tick()
    expect(state.fired).toEqual([])
    expect(state.last).toBeUndefined()
    expect(state.writes).toBe(0)

    state.nowMs = localTime(21, 22, 59, 59)
    scheduler.tick()
    expect(state.fired).toHaveLength(0)

    state.nowMs = localTime(21, 23, 0)
    scheduler.tick()
    expect(state.fired).toEqual([
      { kind: 'daily', scheduledTime: '23:00', firedAt: state.nowMs, soundEnabled: true }
    ])
    expect(state.last).toBe('2026-12-21')
    expect(state.writes).toBe(1)

    // Same day: no duplicate even many ticks later.
    state.nowMs = localTime(21, 23, 59)
    scheduler.tick()
    scheduler.tick()
    expect(state.fired).toHaveLength(1)
    expect(state.writes).toBe(1)

    // Next day before the due time: still nothing.
    state.nowMs = localTime(22, 22, 59, 59)
    scheduler.tick()
    expect(state.fired).toHaveLength(1)

    // Next day after the due time, with updated preferences: fires once with new settings.
    state.prefs = { reminderEnabled: true, reminderTime: '22:30', soundEnabled: false }
    state.nowMs = localTime(22, 22, 30)
    scheduler.tick()
    expect(state.fired).toHaveLength(2)
    expect(state.fired[1]).toEqual({
      kind: 'daily',
      scheduledTime: '22:30',
      firedAt: state.nowMs,
      soundEnabled: false
    })
    expect(state.last).toBe('2026-12-22')
    scheduler.tick()
    expect(state.fired).toHaveLength(2)
  })

  it('fires immediately when the app opens after the scheduled time and the day has not fired yet', () => {
    const { state, scheduler } = createHarness({ nowMs: localTime(21, 23, 45), lastDate: '2026-12-20' })
    scheduler.tick()
    expect(state.fired).toHaveLength(1)
    expect(state.last).toBe('2026-12-21')
  })

  it('does nothing while reminders are disabled', () => {
    const { state, scheduler } = createHarness({
      nowMs: localTime(21, 23, 30),
      prefs: { reminderEnabled: false, reminderTime: '23:00', soundEnabled: true }
    })
    scheduler.tick()
    expect(state.fired).toEqual([])
    expect(state.last).toBeUndefined()
    expect(state.writes).toBe(0)
  })

  it('ignores invalid times and failed preference reads without marking the day as fired', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const invalid = createHarness({
      nowMs: localTime(21, 23, 30),
      prefs: { reminderEnabled: true, reminderTime: '25:99', soundEnabled: true }
    })
    invalid.scheduler.tick()
    expect(invalid.state.fired).toEqual([])
    expect(invalid.state.last).toBeUndefined()
    expect(errorSpy).toHaveBeenCalled()
    invalid.scheduler.stop()

    const state = { nowMs: localTime(21, 23, 30), fired: 0 }
    scheduler = new ReminderScheduler({
      now: () => state.nowMs,
      getPrefs: () => {
        throw new Error('store unavailable')
      },
      getLastTriggeredDate: () => undefined,
      setLastTriggeredDate: () => {},
      onFire: () => {
        state.fired += 1
      }
    })
    expect(() => scheduler!.tick()).not.toThrow()
    expect(state.fired).toBe(0)
    expect(errorSpy).toHaveBeenCalledTimes(2)
  })

  it('marks the day before delivery so a failing onFire handler cannot cause a retry loop', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const state = {
      nowMs: localTime(21, 23, 10),
      last: undefined as string | undefined,
      attempts: 0
    }
    scheduler = new ReminderScheduler({
      now: () => state.nowMs,
      getPrefs: () => ({ reminderEnabled: true, reminderTime: '23:00', soundEnabled: true }),
      getLastTriggeredDate: () => state.last,
      setLastTriggeredDate: (dateKey) => {
        state.last = dateKey
      },
      onFire: () => {
        state.attempts += 1
        throw new Error('window creation failed')
      }
    })
    expect(() => scheduler!.tick()).not.toThrow()
    expect(state.attempts).toBe(1)
    expect(state.last).toBe('2026-12-21')
    scheduler.tick()
    expect(state.attempts).toBe(1)
    expect(errorSpy).toHaveBeenCalledWith('[reflect] reminder delivery failed:', expect.any(Error))
  })

  it('polls on start and stops cleanly', () => {
    const { state, scheduler } = createHarness({ nowMs: localTime(21, 23, 5) })
    scheduler.start()
    expect(state.fired).toHaveLength(1)
    vi.advanceTimersByTime(20_000)
    expect(state.fired).toHaveLength(1)
    scheduler.stop()
    // Even if the stored day is cleared, no interval remains after stop.
    state.last = undefined
    vi.advanceTimersByTime(30_000)
    expect(state.fired).toHaveLength(1)
  })

  it('schedules a one-off snooze that fires after the requested delay', () => {
    const { state, scheduler } = createHarness({ nowMs: localTime(21, 23, 5), lastDate: '2026-12-21' })
    expect(scheduler.snooze()).toBe(true)
    vi.advanceTimersByTime(9 * 60_000 + 59_000)
    expect(state.fired).toEqual([])
    state.nowMs = localTime(21, 23, 15)
    vi.advanceTimersByTime(1000)
    expect(state.fired).toEqual([
      { kind: 'snooze', scheduledTime: '23:00', firedAt: state.nowMs, soundEnabled: true }
    ])
    vi.advanceTimersByTime(30 * 60_000)
    expect(state.fired).toHaveLength(1)
  })

  it('supports custom snooze minutes and replaces a pending snooze when called again', () => {
    const { state, scheduler } = createHarness({ lastDate: '2026-12-21' })
    expect(scheduler.snooze(5)).toBe(true)
    vi.advanceTimersByTime(3 * 60_000)
    expect(scheduler.snooze(5)).toBe(true)
    vi.advanceTimersByTime(4 * 60_000)
    expect(state.fired).toHaveLength(0)
    vi.advanceTimersByTime(60_000)
    expect(state.fired).toHaveLength(1)
    expect(state.fired[0]!.kind).toBe('snooze')
  })

  it('cancels snoozes, refuses them when disabled and suppresses them if reminders get disabled', () => {
    const { state, scheduler } = createHarness({ lastDate: '2026-12-21' })
    expect(scheduler.snooze(3)).toBe(true)
    scheduler.cancelSnooze()
    vi.advanceTimersByTime(10 * 60_000)
    expect(state.fired).toHaveLength(0)

    scheduler.snooze(3)
    state.prefs = { reminderEnabled: false, reminderTime: '23:00', soundEnabled: true }
    expect(scheduler.snooze(3)).toBe(false)
    vi.advanceTimersByTime(10 * 60_000)
    expect(state.fired).toHaveLength(0)
    expect(state.writes).toBe(0)

    state.prefs = { reminderEnabled: true, reminderTime: '23:00', soundEnabled: true }
    expect(scheduler.snooze(2)).toBe(true)
    state.prefs = { reminderEnabled: false, reminderTime: '23:00', soundEnabled: true }
    vi.advanceTimersByTime(5 * 60_000)
    expect(state.fired).toHaveLength(0)

    // stop() also cancels a pending snooze.
    state.prefs = { reminderEnabled: true, reminderTime: '23:00', soundEnabled: true }
    expect(scheduler.snooze(2)).toBe(true)
    scheduler.stop()
    vi.advanceTimersByTime(5 * 60_000)
    expect(state.fired).toHaveLength(0)
  })

  it('checks that snooze is still enabled when the timer fires', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 21, 23, 10, 0))
    const fired: ReminderEvent[] = []
    scheduler = new ReminderScheduler({
      now: () => Date.now(),
      getPrefs: () => ({ reminderEnabled: true, reminderTime: '23:00', soundEnabled: false }),
      getLastTriggeredDate: () => '2026-12-21',
      setLastTriggeredDate: () => {},
      onFire: (event) => fired.push(event)
    })
    expect(scheduler.snooze(1)).toBe(true)
    vi.advanceTimersByTime(60_000)
    expect(fired).toHaveLength(1)
    expect(fired[0]).toMatchObject({ kind: 'snooze', firedAt: new Date(2026, 11, 21, 23, 11, 0).getTime(), soundEnabled: false })
  })
})
