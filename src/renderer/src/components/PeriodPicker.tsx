import { useMemo, useState } from 'react'
import { ArrowRight, CalendarDays, TriangleAlert } from 'lucide-react'
import { LIMITS } from '@shared/constants'
import {
  PERIOD_PRESETS,
  addDays,
  eachDateKey,
  isValidDateKey,
  resolveBuiltinPeriod,
  startOfWeekKey
} from '@shared/date'
import type { BuiltinPeriodPresetId, PeriodPresetId } from '@shared/date'
import type { PeriodQuery } from '@shared/types'
import { formatDateRangeCompact } from '../lib/format'

export interface PeriodSelection {
  preset: PeriodPresetId
  startDate: string
  endDate: string
  label: string
  rangeLabel: string
  dayCount: number
  error: string | null
  query: PeriodQuery | null
  choosePreset: (preset: PeriodPresetId) => void
  setCustomStart: (value: string) => void
  setCustomEnd: (value: string) => void
}

export interface PeriodSelectionInit {
  preset?: PeriodPresetId
  startDate?: string
  endDate?: string
}

function validateCustomRange(startDate: string, endDate: string): { error: string | null; dayCount: number } {
  if (!startDate || !endDate) return { error: '请选择开始和结束日期。', dayCount: 0 }
  if (!isValidDateKey(startDate) || !isValidDateKey(endDate)) {
    return { error: '请选择有效的开始和结束日期。', dayCount: 0 }
  }
  if (startDate > endDate) return { error: '开始日期不能晚于结束日期。', dayCount: 0 }
  let dayCount = 0
  try {
    dayCount = eachDateKey(startDate, endDate).length
  } catch {
    return { error: `一次最多查看 ${LIMITS.reportDays} 天（约 10 年）。`, dayCount: 0 }
  }
  return { error: null, dayCount }
}

export function usePeriodSelection(todayKey: string, initial?: PeriodSelectionInit): PeriodSelection {
  const weekStart = startOfWeekKey(todayKey)
  const weekEnd = addDays(weekStart, 6)
  const initialIsCustom =
    (initial?.preset === 'custom' ||
      (initial?.preset === undefined && initial?.startDate !== undefined && initial?.endDate !== undefined)) &&
    initial?.startDate !== undefined &&
    initial?.endDate !== undefined &&
    validateCustomRange(initial.startDate, initial.endDate).error === null

  const [preset, setPreset] = useState<PeriodPresetId>(
    initialIsCustom ? 'custom' : initial?.preset && initial.preset !== 'custom' ? initial.preset : 'week'
  )
  const [customStart, setCustomStart] = useState(
    initialIsCustom && initial?.startDate ? initial.startDate : weekStart
  )
  const [customEnd, setCustomEnd] = useState(
    initialIsCustom && initial?.endDate ? initial.endDate : weekEnd
  )

  return useMemo<PeriodSelection>(() => {
    const builtin =
      preset === 'custom'
        ? null
        : resolveBuiltinPeriod(preset as BuiltinPeriodPresetId, todayKey, todayKey)
    const startDate = builtin ? builtin.startDate : customStart
    const endDate = builtin ? builtin.endDate : customEnd
    const validation = builtin
      ? { error: null as string | null, dayCount: eachDateKey(startDate, endDate).length }
      : validateCustomRange(customStart, customEnd)

    const validDates = validation.error === null && isValidDateKey(startDate) && isValidDateKey(endDate)

    return {
      preset,
      startDate,
      endDate,
      label: builtin ? builtin.label : '自定义区间',
      rangeLabel: validDates ? formatDateRangeCompact(startDate, endDate) : '请选择有效日期',
      dayCount: validation.dayCount,
      error: validation.error,
      query: validDates ? { startDate, endDate } : null,
      choosePreset: (next) => {
        if (next === 'custom' && preset !== 'custom') {
          if (validDates) {
            setCustomStart(startDate)
            setCustomEnd(endDate)
          }
        }
        setPreset(next)
      },
      setCustomStart,
      setCustomEnd
    }
  }, [preset, customStart, customEnd, todayKey])
}

export function PeriodPicker({ selection }: { selection: PeriodSelection }): React.JSX.Element {
  const { preset, query, rangeLabel, dayCount, error } = selection
  return (
    <div className="period-picker">
      <div className="preset-row" role="group" aria-label="选择时间范围">
        {PERIOD_PRESETS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`preset-btn ${preset === item.id ? 'is-active' : ''}`}
            aria-pressed={preset === item.id}
            title={item.hint}
            onClick={() => selection.choosePreset(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {preset === 'custom' ? (
        <div className="custom-range">
          <label className="date-field">
            <span>开始日期</span>
            <input
              type="date"
              aria-label="自定义开始日期"
              value={selection.startDate}
              onChange={(event) => selection.setCustomStart(event.target.value)}
            />
          </label>
          <ArrowRight size={17} className="custom-range-arrow" aria-hidden="true" />
          <label className="date-field">
            <span>结束日期</span>
            <input
              type="date"
              aria-label="自定义结束日期"
              value={selection.endDate}
              onChange={(event) => selection.setCustomEnd(event.target.value)}
            />
          </label>
        </div>
      ) : null}

      <div className="period-meta">
        <span className="period-range">
          <CalendarDays size={15} aria-hidden="true" />
          统计区间：{query ? rangeLabel : '—'}
        </span>
        {dayCount > 0 ? <span className="day-count">{dayCount} 天</span> : null}
      </div>
      {error ? (
        <p className="field-error" role="alert">
          <TriangleAlert size={14} aria-hidden="true" />
          {error}
        </p>
      ) : null}
    </div>
  )
}
