import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, BarChart3, CalendarClock, PieChart as PieChartIcon, RefreshCcw, Sparkles } from 'lucide-react'
import { UNRECORDED_COLOR } from '@shared/constants'
import { startOfWeekKey } from '@shared/date'
import type { AnalyticsSummary, DailyActivity } from '@shared/types'
import { DonutChart } from '../components/DonutChart'
import { EmptyState } from '../components/EmptyState'
import { PeriodPicker, usePeriodSelection } from '../components/PeriodPicker'
import { useTodayKey } from '../hooks/useTodayKey'
import { getErrorMessage, unwrap } from '../lib/api'
import {
  formatDateInput,
  formatDateShort,
  formatDuration,
  formatHours,
  formatPercent,
  weekdayLabel
} from '../lib/format'

interface RhythmSegment {
  categoryId: string
  name: string
  color: string
  ms: number
}

interface RhythmRow {
  key: string
  label: string
  sublabel: string
  elapsedMs: number
  recordedMs: number
  segments: RhythmSegment[]
}

function buildRhythmRows(analytics: AnalyticsSummary, todayKey: string): { rows: RhythmRow[]; bucketLabel: string } {
  const days = analytics.days
  const bucketByDay = days.length <= 35
  const bucketByWeek = !bucketByDay && days.length <= 210
  const bucketLabel = bucketByDay ? '按天' : bucketByWeek ? '按周汇总' : '按月汇总'
  const rowMap = new Map<string, RhythmRow>()
  const segmentMaps = new Map<string, Map<string, RhythmSegment>>()

  const addDay = (day: DailyActivity, key: string, label: string, sublabel: string): void => {
    let row = rowMap.get(key)
    let segments = segmentMaps.get(key)
    if (!row || !segments) {
      row = { key, label, sublabel, elapsedMs: 0, recordedMs: 0, segments: [] }
      segments = new Map()
      rowMap.set(key, row)
      segmentMaps.set(key, segments)
    }
    row.elapsedMs += day.elapsedMs
    row.recordedMs += day.recordedMs
    for (const slice of day.byCategory) {
      const existing = segments.get(slice.categoryId)
      if (existing) {
        existing.ms += slice.ms
      } else {
        segments.set(slice.categoryId, {
          categoryId: slice.categoryId,
          name: slice.categoryName,
          color: slice.categoryColor,
          ms: slice.ms
        })
      }
    }
  }

  for (const day of days) {
    if (bucketByDay) {
      const label = `${formatDateShort(day.date)} ${weekdayLabel(day.date)}`
      const sublabel = day.date === todayKey ? '今天' : day.date
      addDay(day, day.date, label, sublabel)
    } else if (bucketByWeek) {
      const weekKey = startOfWeekKey(day.date)
      const label = `${formatDateShort(weekKey)} 起`
      addDay(day, weekKey, label, '周汇总')
    } else {
      const monthKey = day.date.slice(0, 7)
      const [year, month] = monthKey.split('-')
      addDay(day, monthKey, `${year}年${Number(month)}月`, '月汇总')
    }
  }

  for (const [key, row] of rowMap) {
    const segments = segmentMaps.get(key)
    row.segments = segments ? [...segments.values()].sort((a, b) => b.ms - a.ms) : []
  }

  // Weekly buckets that contain only future days are still shown as "future"
  // when every day in them has zero elapsed time; otherwise rows read top-down.
  const rows = [...rowMap.values()].sort((a, b) => a.key.localeCompare(b.key))
  return { rows, bucketLabel }
}

export function AnalyticsPage(): React.JSX.Element {
  const todayKey = useTodayKey()
  const navigate = useNavigate()
  const selection = usePeriodSelection(todayKey)
  const activeQuery = selection.query
  const periodQuery = activeQuery ?? { startDate: todayKey, endDate: todayKey }

  const analyticsQuery = useQuery({
    queryKey: ['analytics', periodQuery.startDate, periodQuery.endDate],
    queryFn: async () => unwrap(window.reflect.analytics.summary(periodQuery)),
    enabled: activeQuery !== null
  })
  const analytics = activeQuery ? analyticsQuery.data : undefined

  const rhythm = useMemo(
    () => (analytics ? buildRhythmRows(analytics, todayKey) : null),
    [analytics, todayKey]
  )

  const elapsedMs = analytics?.elapsedMs ?? 0
  const recordedMs = analytics?.recordedMs ?? 0
  const coverage = elapsedMs > 0 ? Math.min(1, recordedMs / elapsedMs) : 0
  const elapsedDays = analytics?.days.filter((day) => day.elapsedMs > 0).length ?? 0
  const recordedDays = analytics?.days.filter((day) => day.recordedMs > 0).length ?? 0
  const dailyAverageMs = elapsedDays > 0 ? recordedMs / elapsedDays : 0
  const topCategory = analytics?.byCategory[0]
  const unrecordedShare = elapsedMs > 0 ? (analytics?.unrecordedMs ?? 0) / elapsedMs : 0
  const aiLink = activeQuery
    ? `/ai?startDate=${activeQuery.startDate}&endDate=${activeQuery.endDate}`
    : '/ai'

  let body: React.JSX.Element
  if (activeQuery === null) {
    body = (
      <div className="panel empty-panel">
        <EmptyState
          icon={CalendarClock}
          title="先选一个有效的时间范围"
          description="调整上面的开始和结束日期，我们就能一起看看这段时间的时间花在了哪里。"
          compact
        />
      </div>
    )
  } else if (analyticsQuery.isLoading) {
    body = (
      <div className="analytics-loading" aria-busy="true" aria-label="正在分析时间数据">
        <div className="stat-row">
          <div className="skeleton skeleton-stat" />
          <div className="skeleton skeleton-stat" />
          <div className="skeleton skeleton-stat" />
          <div className="skeleton skeleton-stat" />
        </div>
        <div className="panel skeleton skeleton-chart" />
      </div>
    )
  } else if (analyticsQuery.isError) {
    body = (
      <div className="panel empty-panel">
        <EmptyState
          icon={RefreshCcw}
          title="时间分析暂时没加载出来"
          description={getErrorMessage(analyticsQuery.error)}
          action={
            <button type="button" className="btn btn-soft" onClick={() => void analyticsQuery.refetch()}>
              <RefreshCcw size={15} aria-hidden="true" />
              重新加载
            </button>
          }
        />
      </div>
    )
  } else if (!analytics || analytics.recordedMs === 0 || analytics.elapsedMs <= 0) {
    body = (
      <div className="panel empty-panel">
        <EmptyState
          icon={PieChartIcon}
          title={elapsedMs <= 0 ? '这段时间还没有开始' : '这段时间还是一张白纸'}
          description={
            elapsedMs <= 0
              ? '未来的时间还没有发生，暂时画不出饼图。换一个已经开始的周期看看吧。'
              : '还没有可以分析的时间记录。先记下一两件事，这里就会长出你的时间饼图和建议。'
          }
          action={
            <button type="button" className="btn btn-primary" onClick={() => navigate('/time?new=1')}>
              <Sparkles size={16} aria-hidden="true" />
              去记一笔时间
            </button>
          }
        />
      </div>
    )
  } else {
    const compositionRows: Array<{ key: string; name: string; color: string; ms: number; share: number; archived: boolean; unrecorded: boolean }> = [
      ...analytics.byCategory.map((slice) => ({
        key: `category:${slice.categoryId}`,
        name: slice.categoryName,
        color: slice.categoryColor,
        ms: slice.ms,
        share: slice.shareOfElapsed,
        archived: slice.categoryArchived,
        unrecorded: false
      })),
      ...(analytics.unrecordedMs > 0
        ? [
            {
              key: 'unrecorded',
              name: '未记录 · 留白',
              color: UNRECORDED_COLOR,
              ms: analytics.unrecordedMs,
              share: unrecordedShare,
              archived: false,
              unrecorded: true
            }
          ]
        : [])
    ]

    body = (
      <>
        <section className="stat-row analytics-stats" aria-label="时间分析概览">
          <div className="stat-card">
            <span className="stat-label">已记录时间</span>
            <div className="stat-value">
              {formatHours(analytics.recordedMs)}
              <span className="stat-unit">小时</span>
            </div>
            <span className="stat-sub">{formatDuration(analytics.recordedMs)} 被认真命名</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">时间覆盖率</span>
            <div className="stat-value">{formatPercent(coverage)}</div>
            <span className="stat-sub">
              已流逝 {formatDuration(analytics.elapsedMs, { approximate: true })}
            </span>
          </div>
          <div className="stat-card">
            <span className="stat-label">有记录的天数</span>
            <div className="stat-value">
              {recordedDays}
              <span className="stat-unit">/ {elapsedDays} 天</span>
            </div>
            <span className="stat-sub">日均已记录 {formatHours(dailyAverageMs)} 小时</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">最投入的词条</span>
            <div className="stat-value stat-value-text">{topCategory ? topCategory.categoryName : '—'}</div>
            <span className="stat-sub">
              {topCategory
                ? `${formatHours(topCategory.ms)} 小时 · 占已记录 ${formatPercent(topCategory.shareOfRecorded)}`
                : '还没有足够的记录'}
            </span>
          </div>
        </section>

        <div className="analytics-main-grid">
          <section className="panel analytics-pie-panel" aria-labelledby="analytics-pie-title">
            <div className="panel-head">
              <div>
                <span className="eyebrow">时间饼图</span>
                <h2 id="analytics-pie-title" className="panel-title">
                  {selection.label}，你的时间去了哪里
                </h2>
              </div>
              <span className="panel-note">{selection.rangeLabel}</span>
            </div>
            <DonutChart analytics={analytics} />
            <p className="pie-caption">
              饼图按已流逝时间切分，灰米色代表还没有被记录的留白。比例越高，说明这段时间里它占的分量越大。
            </p>
          </section>

          <section className="panel analytics-composition-panel" aria-labelledby="analytics-composition-title">
            <div className="panel-head">
              <div>
                <span className="eyebrow">占比一览</span>
                <h2 id="analytics-composition-title" className="panel-title">
                  时间花在哪儿
                </h2>
              </div>
              <BarChart3 size={19} className="panel-head-icon" aria-hidden="true" />
            </div>
            <ul className="composition-list">
              {compositionRows.map((row) => (
                <li key={row.key} className={row.unrecorded ? 'is-unrecorded' : ''}>
                  <div className="composition-top">
                    <span className="composition-name">
                      <span
                        className="legend-swatch"
                        style={{ background: row.color }}
                        aria-hidden="true"
                      />
                      <span>{row.name}</span>
                      {row.archived ? <span className="mini-badge">已停用</span> : null}
                      {row.unrecorded ? <span className="mini-badge">空白</span> : null}
                    </span>
                    <span className="composition-figures">
                      <strong>{formatPercent(row.share)}</strong>
                      <span>{formatDuration(row.ms, { approximate: true })}</span>
                    </span>
                  </div>
                  <div className="composition-bar" aria-hidden="true">
                    <span
                      style={{
                        width: `${Math.max(row.share * 100, row.ms > 0 ? 1.2 : 0)}%`,
                        background: row.color
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
            <div className="composition-foot">
              <div className="coverage-summary">
                <div className="coverage-summary-top">
                  <span>整体覆盖率</span>
                  <strong>{formatPercent(coverage)}</strong>
                </div>
                <div className="coverage-bar coverage-bar-thin">
                  <span style={{ width: `${Math.round(coverage * 100)}%` }} />
                </div>
                <span className="coverage-summary-note">
                  还有 {formatDuration(analytics.unrecordedMs, { approximate: true })} 留白，随时可以补上。
                </span>
              </div>
            </div>
          </section>
        </div>

        {rhythm && rhythm.rows.length > 0 ? (
          <section className="panel analytics-rhythm-panel" aria-labelledby="analytics-rhythm-title">
            <div className="panel-head">
              <div>
                <span className="eyebrow">节奏变化</span>
                <h2 id="analytics-rhythm-title" className="panel-title">
                  每天的时间构成
                </h2>
              </div>
              <span className="panel-note">{rhythm.bucketLabel} · 每条按已流逝时间绘制</span>
            </div>
            <ul className="rhythm-list">
              {rhythm.rows.map((row) => (
                <li key={row.key} className={`rhythm-row ${row.elapsedMs <= 0 ? 'is-future' : ''}`}>
                  <div className="rhythm-label">
                    <strong>{row.label}</strong>
                    <span>{row.sublabel}</span>
                  </div>
                  <div
                    className="rhythm-track"
                    role="img"
                    aria-label={`${row.label}：已记录 ${formatDuration(row.recordedMs)}，已流逝 ${formatDuration(row.elapsedMs)}`}
                  >
                    {row.elapsedMs > 0 ? (
                      row.segments.map((segment) => (
                        <span
                          key={`${row.key}:${segment.categoryId}`}
                          className="rhythm-segment"
                          style={{
                            width: `${(segment.ms / row.elapsedMs) * 100}%`,
                            background: segment.color
                          }}
                          title={`${segment.name} · ${formatDuration(segment.ms)}`}
                        />
                      ))
                    ) : null}
                  </div>
                  <div className="rhythm-figures">
                    {row.elapsedMs > 0 ? (
                      <>
                        <strong>{formatHours(row.recordedMs)} h</strong>
                        <span>{formatPercent(row.recordedMs / row.elapsedMs)} 已记录</span>
                      </>
                    ) : (
                      <>
                        <strong>—</strong>
                        <span>尚未到来</span>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="ai-banner" aria-labelledby="analytics-ai-title">
          <div className="ai-banner-icon" aria-hidden="true">
            <Sparkles size={22} />
          </div>
          <div className="ai-banner-copy">
            <span className="eyebrow">下一步 · AI 复盘</span>
            <h2 id="analytics-ai-title">数字看完了，想听听另一种视角吗？</h2>
            <p>
              用本地规则周报或 DeepSeek 读一读 {selection.rangeLabel} 的时间占比，给出具体、温和、可以马上开始的生活建议。
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={() => navigate(aiLink)}
          >
            带着这段时间去复盘
            <ArrowRight size={17} aria-hidden="true" />
          </button>
        </section>
      </>
    )
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">看懂 · Analytics</span>
          <h1 className="page-title">时间分析</h1>
          <p className="page-subtitle">
            数字不是评判，而是一面镜子：看清时间去了哪里，才知道下一步想往哪里走。
          </p>
        </div>
      </header>

      <PeriodPicker selection={selection} />
      {body}
    </div>
  )
}
