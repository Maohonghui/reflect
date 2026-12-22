import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Hourglass, Play, Plus, Square, X } from 'lucide-react'
import type { Category, EntryConflict } from '@shared/types'
import { getErrorMessage, isApiError, unwrap } from '../lib/api'
import { formatClock, formatDuration, formatEntryTimeRange } from '../lib/format'
import { useToast } from './Toast'

const TIMER_STORAGE_KEY = 'reflect.desktop.quickTimer.v1'
const CATEGORY_STORAGE_KEY = 'reflect.desktop.quickCategory.v1'
const QUICK_MINUTES = [15, 30, 60, 90, 120] as const

interface RunningTimer {
  categoryId: string
  startAt: number
}

function readStoredTimer(): RunningTimer | null {
  try {
    const raw = window.localStorage.getItem(TIMER_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<RunningTimer>
    if (
      typeof parsed.categoryId === 'string' &&
      typeof parsed.startAt === 'number' &&
      Number.isFinite(parsed.startAt) &&
      parsed.startAt > 0
    ) {
      return { categoryId: parsed.categoryId, startAt: parsed.startAt }
    }
  } catch {
    // Corrupt or unavailable storage simply means no running timer.
  }
  return null
}

function readStoredCategory(): string {
  try {
    return window.localStorage.getItem(CATEGORY_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

function quickDurationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} 分钟`
  if (minutes % 60 === 0) return `${minutes / 60} 小时`
  return `${Math.floor(minutes / 60)}.${Math.round(((minutes % 60) / 60) * 10)} 小时`
}

function formatStopwatch(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, '0')).join(':')
}

function describeSaveError(caught: unknown): string {
  if (isApiError(caught, 'OVERLAP')) {
    const details = caught.details as { conflicts?: EntryConflict[] } | undefined
    const conflicts = Array.isArray(details?.conflicts) ? details.conflicts : []
    const detailText = conflicts
      .map((conflict) => `${conflict.categoryName} ${formatEntryTimeRange(conflict.startAt, conflict.endAt)}`)
      .join('；')
    return detailText ? `${caught.message} 冲突记录：${detailText}` : caught.message
  }
  return getErrorMessage(caught)
}

export interface QuickRecordPanelProps {
  categories: Category[]
  onManual: () => void
}

/**
 * Desktop-first recording controls:
 *  - one click on a duration logs the last 15 / 30 / 60 / 90 / 120 minutes;
 *  - or start a stopwatch now, keep working (even across pages or an app
 *    restart), then stop once to save the real elapsed interval.
 * Kept desktop-only because the phone already uses the compact modal flow.
 */
export function QuickRecordPanel({ categories, onManual }: QuickRecordPanelProps): React.JSX.Element | null {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const activeCategories = useMemo(
    () => categories.filter((category) => category.archivedAt === null),
    [categories]
  )
  const [categoryId, setCategoryId] = useState<string>(() => readStoredCategory())
  const [minutes, setMinutes] = useState<number>(60)
  const [timer, setTimer] = useState<RunningTimer | null>(() => readStoredTimer())
  const [nowMs, setNowMs] = useState<number>(() => Date.now())
  const [busy, setBusy] = useState<'log' | 'stop' | null>(null)

  useEffect(() => {
    if (categories.length === 0) return
    if (activeCategories.length === 0) {
      setCategoryId('')
      setTimer((current) => (current ? null : current))
      return
    }
    if (!activeCategories.some((category) => category.id === categoryId)) {
      const fallback = activeCategories[0]
      if (fallback) setCategoryId(fallback.id)
    }
    setTimer((current) =>
      current && !activeCategories.some((category) => category.id === current.categoryId) ? null : current
    )
  }, [categories.length, activeCategories, categoryId])

  useEffect(() => {
    try {
      if (categoryId) window.localStorage.setItem(CATEGORY_STORAGE_KEY, categoryId)
    } catch {
      // Preference persistence is best-effort only.
    }
  }, [categoryId])

  useEffect(() => {
    try {
      if (timer) window.localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(timer))
      else window.localStorage.removeItem(TIMER_STORAGE_KEY)
    } catch {
      // A running timer still works in memory when storage is unavailable.
    }
  }, [timer])

  useEffect(() => {
    if (!timer) return
    setNowMs(Date.now())
    const handle = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(handle)
  }, [timer])

  const activeCategory = activeCategories.find((category) => category.id === categoryId)
  const timerCategory = timer ? categories.find((category) => category.id === timer.categoryId) : undefined

  const refreshTimeData = async (): Promise<void> => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['entries'] }),
      queryClient.invalidateQueries({ queryKey: ['analytics'] })
    ])
  }

  const logRecent = async (): Promise<void> => {
    if (busy || timer || !activeCategory) return
    setBusy('log')
    try {
      const endAt = Math.floor(Date.now() / 60_000) * 60_000
      const startAt = endAt - minutes * 60_000
      await unwrap(
        window.reflect.entries.create({
          categoryId: activeCategory.id,
          startAt,
          endAt,
          note: null
        })
      )
      await refreshTimeData()
      toast(`已补记「${activeCategory.name}」${quickDurationLabel(minutes)}，结束于 ${formatClock(endAt)}。`)
    } catch (caught) {
      toast(describeSaveError(caught), 'error')
    } finally {
      setBusy(null)
    }
  }

  const startTimer = (): void => {
    if (busy || timer || !activeCategory) return
    const startAt = Date.now()
    setNowMs(startAt)
    setTimer({ categoryId: activeCategory.id, startAt })
  }

  const stopTimer = async (): Promise<void> => {
    if (busy || !timer || !timerCategory) return
    setBusy('stop')
    try {
      // The backend accepts an end within 60 seconds of "now". A minimum
      // one-minute span keeps an accidental instant stop from becoming a
      // zero-length entry while still preserving the real stop moment.
      const endAt = Math.max(Date.now(), timer.startAt + 60_000)
      await unwrap(
        window.reflect.entries.create({
          categoryId: timer.categoryId,
          startAt: timer.startAt,
          endAt,
          note: null
        })
      )
      await refreshTimeData()
      setTimer(null)
      toast(`计时结束，已记下「${timerCategory.name}」${formatDuration(endAt - timer.startAt)}。`)
    } catch (caught) {
      toast(`这次计时还不能保存：${describeSaveError(caught)}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const discardTimer = (): void => {
    if (busy || !timer) return
    setTimer(null)
    toast('已放弃这次计时，没有写入时间记录。')
  }

  if (categories.length === 0) return null

  return (
    <section className="panel quick-record" aria-label="桌面快速记录">
      <div className="quick-record-intro">
        <span className="eyebrow">桌面快速记录</span>
        <h2>少点几步，把时间记下来。</h2>
        <p>选好词条，直接补记最近一段时间；或者现在开始计时，结束时再按一下保存。</p>
      </div>

      <div className="quick-record-controls">
        <div className="quick-record-row">
          <span className="quick-record-label">做什么</span>
          <div className="quick-category-list" role="group" aria-label="快速记录词条">
            {activeCategories.map((category) => {
              const selected = category.id === categoryId
              return (
                <button
                  key={category.id}
                  type="button"
                  className={`quick-category ${selected ? 'is-selected' : ''}`}
                  aria-pressed={selected}
                  disabled={timer !== null || busy !== null}
                  onClick={() => setCategoryId(category.id)}
                >
                  <span
                    className="quick-category-dot"
                    style={{ backgroundColor: category.color }}
                    aria-hidden="true"
                  />
                  {category.name}
                </button>
              )
            })}
          </div>
        </div>

        {timer && timerCategory ? (
          <div className="quick-record-row quick-timer-row" aria-label={`正在计时：${timerCategory.name}`}>
            <div className="quick-timer-readout">
              <span
                className="quick-timer-dot"
                style={{ backgroundColor: timerCategory.color }}
                aria-hidden="true"
              />
              <div>
                <span className="quick-record-label">正在计时 · {timerCategory.name}</span>
                <strong className="quick-stopwatch">{formatStopwatch(nowMs - timer.startAt)}</strong>
                <span className="quick-timer-start">从 {formatClock(timer.startAt)} 开始</span>
              </div>
            </div>
            <div className="quick-record-buttons">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void stopTimer()}
                disabled={busy !== null}
              >
                <Square size={13} fill="currentColor" aria-hidden="true" />
                {busy === 'stop' ? '保存中…' : '结束并记下'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={discardTimer}
                disabled={busy !== null}
              >
                <X size={14} aria-hidden="true" />
                放弃
              </button>
            </div>
          </div>
        ) : (
          <div className="quick-record-row quick-record-actions">
            <div className="quick-duration-group" role="group" aria-label="补记时长">
              <span className="quick-record-label">最近</span>
              <div className="quick-duration-list">
                {QUICK_MINUTES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`quick-duration ${minutes === value ? 'is-selected' : ''}`}
                    aria-pressed={minutes === value}
                    disabled={busy !== null || timer !== null}
                    onClick={() => setMinutes(value)}
                  >
                    {quickDurationLabel(value)}
                  </button>
                ))}
              </div>
            </div>
            <div className="quick-record-buttons">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void logRecent()}
                disabled={!activeCategory || busy !== null || timer !== null}
              >
                <Plus size={15} aria-hidden="true" />
                {busy === 'log' ? '记录中…' : `补记最近 ${quickDurationLabel(minutes)}`}
              </button>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={startTimer}
                disabled={!activeCategory || busy !== null || timer !== null}
              >
                <Play size={14} aria-hidden="true" />
                开始计时
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onManual}
                disabled={!activeCategory || busy !== null || timer !== null}
              >
                <Hourglass size={14} aria-hidden="true" />
                手动填写…
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
