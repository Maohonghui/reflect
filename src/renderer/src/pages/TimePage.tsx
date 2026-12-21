import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Clock3, Pencil, Plus, RefreshCcw, Trash2 } from 'lucide-react'
import type { Category, TimeEntryView } from '@shared/types'
import { CategoryManagerModal } from '../components/CategoryManagerModal'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { DonutChart } from '../components/DonutChart'
import { EmptyState } from '../components/EmptyState'
import { EntryFormModal } from '../components/EntryFormModal'
import { PeriodPicker, usePeriodSelection } from '../components/PeriodPicker'
import { useToast } from '../components/Toast'
import { useTodayKey } from '../hooks/useTodayKey'
import { getErrorMessage, unwrap } from '../lib/api'
import {
  formatClock,
  formatDateInput,
  formatDateShort,
  formatDuration,
  formatEntryTimeRange,
  formatHours,
  formatPercent,
  weekdayLabel
} from '../lib/format'

type EntryFormState =
  | { mode: 'create'; dateKey: string; focusNote: boolean }
  | { mode: 'edit'; entry: TimeEntryView }

interface DayGroup {
  dateKey: string
  entries: TimeEntryView[]
  totalMs: number
}

export function TimePage(): React.JSX.Element {
  const todayKey = useTodayKey()
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const selection = usePeriodSelection(todayKey)
  const activeQuery = selection.query
  const periodQuery = activeQuery ?? { startDate: todayKey, endDate: todayKey }

  const [searchParams, setSearchParams] = useSearchParams()
  const [formState, setFormState] = useState<EntryFormState | null>(null)
  const [categoryManagerOpen, setCategoryManagerOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<TimeEntryView | null>(null)
  const [deleting, setDeleting] = useState(false)

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: async () => unwrap(window.reflect.categories.list())
  })
  const categories: Category[] = categoriesQuery.data ?? []

  const entriesQuery = useQuery({
    queryKey: ['entries', periodQuery.startDate, periodQuery.endDate],
    queryFn: async () => unwrap(window.reflect.entries.list(periodQuery)),
    enabled: activeQuery !== null
  })
  const list = activeQuery ? entriesQuery.data : undefined

  const analyticsQuery = useQuery({
    queryKey: ['analytics', periodQuery.startDate, periodQuery.endDate],
    queryFn: async () => unwrap(window.reflect.analytics.summary(periodQuery)),
    enabled: activeQuery !== null && list !== undefined
  })
  const analytics = activeQuery ? analyticsQuery.data : undefined

  const wantsNewEntry = searchParams.get('new') === '1'
  const wantsReflection = searchParams.get('reflect') === '1'
  useEffect(() => {
    if (!wantsNewEntry || categories.length === 0) return
    setFormState({ mode: 'create', dateKey: todayKey, focusNote: wantsReflection })
    const next = new URLSearchParams(searchParams)
    next.delete('new')
    next.delete('reflect')
    setSearchParams(next, { replace: true })
  }, [wantsNewEntry, wantsReflection, categories.length, todayKey, searchParams, setSearchParams])

  const groupedDays = useMemo<DayGroup[]>(() => {
    const groups = new Map<string, DayGroup>()
    for (const entry of list?.entries ?? []) {
      const dateKey = formatDateInput(entry.startAt)
      const existing = groups.get(dateKey)
      if (existing) {
        existing.entries.push(entry)
        existing.totalMs += entry.endAt - entry.startAt
      } else {
        groups.set(dateKey, {
          dateKey,
          entries: [entry],
          totalMs: entry.endAt - entry.startAt
        })
      }
    }
    for (const group of groups.values()) {
      group.entries.sort((a, b) => a.startAt - b.startAt || a.createdAt - b.createdAt)
    }
    return [...groups.values()].sort((a, b) => b.dateKey.localeCompare(a.dateKey))
  }, [list])

  const openCreate = (dateKey: string = todayKey, focusNote = false): void => {
    if (categories.length === 0) {
      toast('时间词条还没准备好，请稍后再试。', 'error')
      return
    }
    setFormState({ mode: 'create', dateKey, focusNote })
  }

  const handleDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await unwrap(window.reflect.entries.remove(deleteTarget.id))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['entries'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics'] })
      ])
      setDeleteTarget(null)
      toast('这条时间记录已删除。')
    } catch (error) {
      toast(getErrorMessage(error), 'error')
    } finally {
      setDeleting(false)
    }
  }

  const elapsedMs = list?.elapsedMs ?? 0
  const recordedMs = list?.recordedMs ?? 0
  const coverage = elapsedMs > 0 ? Math.min(1, recordedMs / elapsedMs) : 0

  let body: React.JSX.Element
  if (activeQuery === null) {
    body = (
      <div className="panel empty-panel">
        <EmptyState
          icon={CalendarDays}
          title="先选一个有效的时间范围"
          description="调整上面的开始和结束日期，时间记录和饼图就会出现在这里。"
          compact
        />
      </div>
    )
  } else if (entriesQuery.isLoading) {
    body = (
      <div className="time-layout" aria-busy="true" aria-label="正在加载时间记录">
        <div className="day-list">
          <div className="skeleton skeleton-block" />
          <div className="skeleton skeleton-block skeleton-block-short" />
        </div>
        <aside className="time-aside">
          <div className="panel skeleton skeleton-panel" />
        </aside>
      </div>
    )
  } else if (entriesQuery.isError) {
    body = (
      <div className="panel empty-panel">
        <EmptyState
          icon={RefreshCcw}
          title="时间记录暂时没加载出来"
          description={getErrorMessage(entriesQuery.error)}
          action={
            <button type="button" className="btn btn-soft" onClick={() => void entriesQuery.refetch()}>
              <RefreshCcw size={15} aria-hidden="true" />
              重新加载
            </button>
          }
        />
      </div>
    )
  } else if (!list || list.entries.length === 0) {
    body = (
      <div className="panel empty-panel time-empty">
        <EmptyState
          icon={Clock3}
          title={elapsedMs <= 0 ? '这段时间还没有开始' : '这段时间还没有留下记录'}
          description={
            elapsedMs <= 0
              ? '未来的时间还是一张白纸，可以先记下计划，也可以换一个已经过去的日期回看。'
              : '不用一次把整天都填满。先记下刚刚做的一件事，剩下的慢慢来。'
          }
          action={
            <button type="button" className="btn btn-primary" onClick={() => openCreate()}>
              <Plus size={16} aria-hidden="true" />
              记下第一笔
            </button>
          }
        />
      </div>
    )
  } else {
    body = (
      <div className="time-layout">
        <div className="day-list">
          <div className="day-list-head">
            <h2 className="section-title">每日时间线</h2>
            <span className="section-caption">按开始日期归组 · 从近到远</span>
          </div>
          {groupedDays.map((group) => {
            const isToday = group.dateKey === todayKey
            return (
              <section
                key={group.dateKey}
                className="day-card"
                aria-labelledby={`day-heading-${group.dateKey}`}
              >
                <header className="day-card-head">
                  <div className="day-date">
                    <span className="day-date-num" aria-hidden="true">
                      {Number(group.dateKey.slice(8, 10))}
                    </span>
                    <div>
                      <h3 id={`day-heading-${group.dateKey}`} className="day-date-title">
                        {formatDateShort(group.dateKey)}
                        <span className="day-weekday">{weekdayLabel(group.dateKey)}</span>
                        {isToday ? <span className="today-badge">今天</span> : null}
                      </h3>
                      <p className="day-date-sub">
                        共 {formatDuration(group.totalMs)} · {group.entries.length} 条记录
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => openCreate(group.dateKey)}
                    aria-label={`为 ${formatDateShort(group.dateKey)} 添加时间记录`}
                  >
                    <Plus size={15} aria-hidden="true" />
                    添加
                  </button>
                </header>
                <ol className="timeline">
                  {group.entries.map((entry) => {
                    const endDateKey = formatDateInput(entry.endAt)
                    const crossesDay = endDateKey !== formatDateInput(entry.startAt)
                    return (
                      <li key={entry.id} className="timeline-item">
                        <div className="timeline-time" aria-hidden="true">
                          <span className="time-start">{formatClock(entry.startAt)}</span>
                          <span className="time-end">{formatClock(entry.endAt)}</span>
                          {crossesDay ? (
                            <span className="time-cross">{formatDateShort(endDateKey)}</span>
                          ) : null}
                        </div>
                        <div className="timeline-rail" aria-hidden="true">
                          <span
                            className="timeline-dot"
                            style={{ backgroundColor: entry.categoryColor }}
                          />
                          <span className="timeline-line" />
                        </div>
                        <div className="timeline-content">
                          <div className="entry-main">
                            <div className="entry-top">
                              <span className="entry-category">
                                <span
                                  className="entry-color"
                                  style={{ backgroundColor: entry.categoryColor }}
                                  aria-hidden="true"
                                />
                                {entry.categoryName}
                              </span>
                              {entry.categoryArchived ? (
                                <span className="mini-badge">已停用</span>
                              ) : null}
                              <span className="entry-duration">
                                {formatDuration(entry.endAt - entry.startAt)}
                              </span>
                            </div>
                            <p className="entry-range">
                              {formatEntryTimeRange(entry.startAt, entry.endAt)}
                            </p>
                            {entry.note ? <p className="entry-note">{entry.note}</p> : null}
                          </div>
                          <div className="entry-actions">
                            <button
                              type="button"
                              className="icon-btn icon-btn-sm"
                              aria-label={`编辑「${entry.categoryName}」时间记录`}
                              title="编辑"
                              onClick={() => setFormState({ mode: 'edit', entry })}
                            >
                              <Pencil size={15} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="icon-btn icon-btn-sm icon-btn-danger"
                              aria-label={`删除「${entry.categoryName}」时间记录`}
                              title="删除"
                              onClick={() => setDeleteTarget(entry)}
                            >
                              <Trash2 size={15} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ol>
              </section>
            )
          })}
        </div>

        <aside className="time-aside" aria-label="本周期时间分布">
          <div className="panel aside-panel">
            <div className="aside-panel-head">
              <div>
                <span className="eyebrow">本周期构成</span>
                <h2 className="aside-title">{selection.label}</h2>
              </div>
              <span className="aside-coverage">{formatPercent(coverage)} 已记录</span>
            </div>
            {analytics ? (
              <DonutChart analytics={analytics} />
            ) : (
              <div className="donut-loading" aria-busy="true">
                <div className="skeleton skeleton-donut" />
                <div className="skeleton-lines">
                  <div className="skeleton skeleton-line" />
                  <div className="skeleton skeleton-line" />
                  <div className="skeleton skeleton-line skeleton-line-short" />
                </div>
              </div>
            )}
            <p className="aside-footnote">
              留白的时间也如实呈现。它只是还没被命名，不代表被浪费。
            </p>
          </div>
        </aside>
      </div>
    )
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">回看 · Time Log</span>
          <h1 className="page-title">时间记录</h1>
          <p className="page-subtitle">
            给每一段时间一个名字，看看日子究竟流向了哪里。
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-lg"
          onClick={() => openCreate()}
          disabled={categories.length === 0}
        >
          <Plus size={18} aria-hidden="true" />
          记下这段时间
        </button>
      </header>

      <PeriodPicker selection={selection} />

      {activeQuery !== null && list !== undefined && !entriesQuery.isLoading ? (
        <section className="stat-row time-stats" aria-label="周期时间概览">
          <div className="stat-card">
            <span className="stat-label">已记录</span>
            <div className="stat-value">
              {formatHours(list.recordedMs)}
              <span className="stat-unit">小时</span>
            </div>
            <span className="stat-sub">{formatDuration(list.recordedMs)} 被认真命名</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">已流逝</span>
            <div className="stat-value">
              {formatHours(list.elapsedMs)}
              <span className="stat-unit">小时</span>
            </div>
            <span className="stat-sub">
              {list.elapsedMs <= 0 ? '这个区间还没有开始' : '周期内截至此刻的时间'}
            </span>
          </div>
          <div className="stat-card">
            <span className="stat-label">记录覆盖率</span>
            <div className="stat-value">
              {formatPercent(coverage)}
              <span className="stat-unit">· {list.entries.length} 条记录</span>
            </div>
            <div
              className="coverage-bar"
              role="progressbar"
              aria-label="时间记录覆盖率"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(coverage * 100)}
            >
              <span style={{ width: `${Math.round(coverage * 100)}%` }} />
            </div>
          </div>
        </section>
      ) : null}

      {body}

      {formState?.mode === 'create' ? (
        <EntryFormModal
          mode="create"
          dateKey={formState.dateKey}
          categories={categories}
          focusNote={formState.focusNote}
          onClose={() => setFormState(null)}
          onManageCategories={() => setCategoryManagerOpen(true)}
        />
      ) : null}
      {formState?.mode === 'edit' ? (
        <EntryFormModal
          mode="edit"
          dateKey={formatDateInput(formState.entry.startAt)}
          initialEntry={formState.entry}
          categories={categories}
          onClose={() => setFormState(null)}
          onManageCategories={() => setCategoryManagerOpen(true)}
        />
      ) : null}
      {categoryManagerOpen ? (
        <CategoryManagerModal
          categories={categories}
          onClose={() => setCategoryManagerOpen(false)}
        />
      ) : null}
      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除这条时间记录？"
        description={
          deleteTarget
            ? `将删除 ${formatDateShort(formatDateInput(deleteTarget.startAt))} ${formatEntryTimeRange(deleteTarget.startAt, deleteTarget.endAt)} 的「${deleteTarget.categoryName}」记录。删除后无法恢复，这段时间会回到未记录状态。`
            : ''
        }
        confirmLabel="确认删除"
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null)
        }}
      />
    </div>
  )
}
