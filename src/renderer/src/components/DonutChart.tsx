import { useMemo } from 'react'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { UNRECORDED_COLOR } from '@shared/constants'
import type { AnalyticsSummary } from '@shared/types'
import { formatDuration, formatHours, formatPercent } from '../lib/format'

interface PieDatum {
  key: string
  name: string
  value: number
  ms: number
  color: string
  share: number
  archived: boolean
  unrecorded: boolean
}

interface ChartTooltipProps {
  active?: boolean
  payload?: ReadonlyArray<{ payload?: PieDatum }>
}

function ChartTooltip({ active, payload }: ChartTooltipProps): React.JSX.Element | null {
  const datum = payload?.[0]?.payload
  if (!active || !datum) return null
  return (
    <div className="chart-tooltip">
      <span className="chart-tooltip-dot" style={{ background: datum.color }} />
      <div>
        <strong>{datum.name}</strong>
        <span>
          {datum.unrecorded ? formatDuration(datum.ms) : `${formatDuration(datum.ms)} · ${formatPercent(datum.share)}`}
        </span>
      </div>
    </div>
  )
}

export function DonutChart({ analytics }: { analytics: AnalyticsSummary }): React.JSX.Element {
  const data = useMemo<PieDatum[]>(() => {
    const categories: PieDatum[] = analytics.byCategory.map((slice) => ({
      key: `category:${slice.categoryId}`,
      name: slice.categoryName,
      value: slice.ms,
      ms: slice.ms,
      color: slice.categoryColor,
      share: slice.shareOfElapsed,
      archived: slice.categoryArchived,
      unrecorded: false
    }))
    if (analytics.unrecordedMs > 0) {
      categories.push({
        key: 'unrecorded',
        name: '未记录',
        value: analytics.unrecordedMs,
        ms: analytics.unrecordedMs,
        color: UNRECORDED_COLOR,
        share: analytics.elapsedMs > 0 ? analytics.unrecordedMs / analytics.elapsedMs : 0,
        archived: false,
        unrecorded: true
      })
    }
    return categories.filter((item) => item.value > 0)
  }, [analytics])

  const coverage = analytics.elapsedMs > 0 ? analytics.recordedMs / analytics.elapsedMs : 0
  const description =
    analytics.recordedMs > 0
      ? `时间饼图：${analytics.byCategory
          .map((slice) => `${slice.categoryName} ${formatDuration(slice.ms)}`)
          .join('，')}；未记录 ${formatDuration(analytics.unrecordedMs)}`
      : '时间饼图：当前时间段暂无已记录的时间'

  if (analytics.elapsedMs <= 0 || data.length === 0) {
    return (
      <div className="donut-empty">
        <div className="donut-empty-ring" aria-hidden="true" />
        <p>这段时间还没有开始，暂时没有可以绘制的时间。</p>
      </div>
    )
  }

  return (
    <div className="donut-layout">
      <div className="donut-chart" role="img" aria-label={description}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius="66%"
              outerRadius="92%"
              paddingAngle={data.length > 1 ? 1.6 : 0}
              startAngle={90}
              endAngle={-270}
              stroke="#FFFDF8"
              strokeWidth={2}
              isAnimationActive={false}
            >
              {data.map((datum) => (
                <Cell key={datum.key} fill={datum.color} />
              ))}
            </Pie>
            <Tooltip content={<ChartTooltip />} wrapperStyle={{ outline: 'none', zIndex: 5 }} />
          </PieChart>
        </ResponsiveContainer>
        <div className="donut-center" aria-hidden="true">
          <span className="donut-center-value">{formatHours(analytics.recordedMs)}</span>
          <span className="donut-center-unit">小时已记录</span>
          <span className="donut-center-coverage">覆盖率 {formatPercent(coverage)}</span>
        </div>
      </div>

      <ul className="donut-legend" aria-label="时间占比明细">
        {data.map((datum) => (
          <li key={datum.key} className={datum.unrecorded ? 'is-unrecorded' : ''}>
            <span className="legend-swatch" style={{ background: datum.color }} aria-hidden="true" />
            <div className="legend-main">
              <div className="legend-name-row">
                <span className="legend-name">{datum.name}</span>
                {datum.archived ? <span className="mini-badge">已停用</span> : null}
                {datum.unrecorded ? <span className="mini-badge">空白</span> : null}
              </div>
              <span className="legend-duration">{formatDuration(datum.ms, { approximate: true })}</span>
            </div>
            <span className="legend-share" title="占已流逝时间的比例">
              {formatPercent(datum.share)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
