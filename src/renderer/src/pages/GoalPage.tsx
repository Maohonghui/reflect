import { useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { NavLink, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Compass,
  ListTodo,
  Pencil,
  Plus,
  RefreshCcw,
  Target,
  Trash2,
  TriangleAlert,
  X,
  type LucideIcon
} from 'lucide-react'
import { HORIZON_SEEDS, LIMITS } from '@shared/constants'
import type { Commitment, Horizon } from '@shared/types'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'
import { useTodayKey } from '../hooks/useTodayKey'
import { getErrorMessage, unwrap } from '../lib/api'
import { formatDateInput, formatDateShort, formatPercent } from '../lib/format'

const HORIZON_ICONS: Record<string, LucideIcon> = {
  todo: ListTodo,
  task: Target,
  insight: Compass
}

const FALLBACK_HORIZONS: Horizon[] = HORIZON_SEEDS.map((seed, index) => ({
  key: seed.key,
  name: seed.name,
  zhName: seed.zhName,
  description: seed.description,
  placeholder: seed.placeholder,
  color: seed.color,
  sortOrder: seed.sortOrder ?? index
}))

function targetBadgeClass(item: Commitment, todayKey: string): string {
  if (!item.targetDate) return ''
  if (item.targetDate < todayKey) return 'is-overdue'
  if (item.targetDate === todayKey) return 'is-today'
  return ''
}

function targetBadgeText(item: Commitment, todayKey: string): string {
  if (!item.targetDate) return ''
  if (item.targetDate < todayKey) return `目标日已过 · ${formatDateShort(item.targetDate)}`
  if (item.targetDate === todayKey) return '今天到期'
  return `${formatDateShort(item.targetDate)} 前完成`
}

export function GoalPage(): React.JSX.Element {
  const { horizonKey = '' } = useParams<{ horizonKey: string }>()
  const todayKey = useTodayKey()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { toast } = useToast()

  const horizonsQuery = useQuery({
    queryKey: ['horizons'],
    queryFn: async () => unwrap(window.reflect.horizons.list()),
    staleTime: 60_000
  })
  const horizons = horizonsQuery.data && horizonsQuery.data.length > 0 ? horizonsQuery.data : FALLBACK_HORIZONS
  const horizon = horizons.find((item) => item.key === horizonKey) ?? null
  const Icon = HORIZON_ICONS[horizonKey] ?? Target

  const listQuery = useQuery({
    queryKey: ['commitments', horizonKey],
    queryFn: async () => unwrap(window.reflect.commitments.list(horizonKey)),
    enabled: horizon !== null
  })
  const items = listQuery.data ?? []

  const activeItems = useMemo(() => items.filter((item) => !item.done), [items])
  const doneItems = useMemo(
    () => items.filter((item) => item.done).sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)),
    [items]
  )
  const total = items.length
  const doneCount = doneItems.length
  const completionRatio = total > 0 ? doneCount / total : 0

  // Quick-add state
  const titleInputRef = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [targetDate, setTargetDate] = useState('')
  const [showDetails, setShowDetails] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editDetails, setEditDetails] = useState('')
  const [editTargetDate, setEditTargetDate] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  // Delete state
  const [deleteTarget, setDeleteTarget] = useState<Commitment | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [showDone, setShowDone] = useState(true)

  const toggleMutation = useMutation({
    mutationFn: (variables: { id: string; done: boolean }) =>
      unwrap(window.reflect.commitments.update(variables.id, { done: variables.done })),
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: ['commitments', horizonKey] })
      const previous = queryClient.getQueryData<Commitment[]>(['commitments', horizonKey])
      queryClient.setQueryData<Commitment[]>(['commitments', horizonKey], (old) =>
        old?.map((item) =>
          item.id === variables.id
            ? {
                ...item,
                done: variables.done,
                completedAt: variables.done ? (item.completedAt ?? Date.now()) : null,
                updatedAt: Date.now()
              }
            : item
        )
      )
      return { previous }
    },
    onError: (error, _variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(['commitments', horizonKey], context.previous)
      }
      toast(getErrorMessage(error), 'error')
    },
    onSuccess: (_data, variables) => {
      if (variables.done) {
        toast('完成了一件事，真不错。')
      } else {
        toast('已恢复为待完成。', 'info')
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['commitments', horizonKey] })
    }
  })

  const handleCreate = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (creating || !horizon) return
    setCreateError(null)
    const trimmedTitle = title.trim()
    const trimmedDetails = details.trim()
    if (!trimmedTitle) {
      setCreateError('先写下一件想完成的事，一句话就可以。')
      titleInputRef.current?.focus()
      return
    }
    if (trimmedTitle.length > LIMITS.commitmentTitle) {
      setCreateError(`标题最多 ${LIMITS.commitmentTitle} 个字，试着把它写得更短一点。`)
      return
    }
    if (trimmedDetails.length > LIMITS.commitmentDetails) {
      setCreateError(`补充说明最多 ${LIMITS.commitmentDetails} 个字。`)
      return
    }
    setCreating(true)
    try {
      await unwrap(
        window.reflect.commitments.create({
          horizonKey: horizon.key,
          title: trimmedTitle,
          details: trimmedDetails.length > 0 ? trimmedDetails : null,
          targetDate: targetDate || null
        })
      )
      await queryClient.invalidateQueries({ queryKey: ['commitments', horizonKey] })
      setTitle('')
      setDetails('')
      setTargetDate('')
      setShowDetails(false)
      setCreateError(null)
      toast('已经写下来了，一步一步来。')
      titleInputRef.current?.focus()
    } catch (error) {
      setCreateError(getErrorMessage(error))
    } finally {
      setCreating(false)
    }
  }

  const startEdit = (item: Commitment): void => {
    setEditingId(item.id)
    setEditTitle(item.title)
    setEditDetails(item.details ?? '')
    setEditTargetDate(item.targetDate ?? '')
    setEditError(null)
  }

  const cancelEdit = (): void => {
    if (savingEdit) return
    setEditingId(null)
    setEditError(null)
  }

  const handleSaveEdit = async (event: FormEvent<HTMLFormElement>, item: Commitment): Promise<void> => {
    event.preventDefault()
    if (savingEdit) return
    setEditError(null)
    const trimmedTitle = editTitle.trim()
    const trimmedDetails = editDetails.trim()
    if (!trimmedTitle) {
      setEditError('标题不能为空。')
      return
    }
    if (trimmedTitle.length > LIMITS.commitmentTitle) {
      setEditError(`标题最多 ${LIMITS.commitmentTitle} 个字。`)
      return
    }
    if (trimmedDetails.length > LIMITS.commitmentDetails) {
      setEditError(`补充说明最多 ${LIMITS.commitmentDetails} 个字。`)
      return
    }
    setSavingEdit(true)
    try {
      await unwrap(
        window.reflect.commitments.update(item.id, {
          title: trimmedTitle,
          details: trimmedDetails.length > 0 ? trimmedDetails : null,
          targetDate: editTargetDate || null
        })
      )
      await queryClient.invalidateQueries({ queryKey: ['commitments', horizonKey] })
      setEditingId(null)
      toast('任务已更新。')
    } catch (error) {
      setEditError(getErrorMessage(error))
    } finally {
      setSavingEdit(false)
    }
  }

  const handleDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await unwrap(window.reflect.commitments.remove(deleteTarget.id))
      await queryClient.invalidateQueries({ queryKey: ['commitments', horizonKey] })
      if (editingId === deleteTarget.id) setEditingId(null)
      setDeleteTarget(null)
      toast('任务已删除。')
    } catch (error) {
      toast(getErrorMessage(error), 'error')
    } finally {
      setDeleting(false)
    }
  }

  const renderItem = (item: Commitment): React.JSX.Element => {
    if (editingId === item.id) {
      return (
        <li key={item.id} className="goal-item goal-item-editing">
          <form className="goal-edit-form" onSubmit={(event) => void handleSaveEdit(event, item)} noValidate>
            <div className="goal-edit-head">
              <Pencil size={15} aria-hidden="true" />
              <span>编辑这件事</span>
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`edit-title-${item.id}`}>
                标题
              </label>
              <input
                id={`edit-title-${item.id}`}
                className="input"
                value={editTitle}
                maxLength={LIMITS.commitmentTitle}
                onChange={(event) => setEditTitle(event.target.value)}
                disabled={savingEdit}
                data-autofocus=""
              />
            </div>
            <div className="goal-edit-grid">
              <div className="field">
                <label className="field-label" htmlFor={`edit-date-${item.id}`}>
                  目标日期（可选）
                </label>
                <input
                  id={`edit-date-${item.id}`}
                  className="input"
                  type="date"
                  value={editTargetDate}
                  onChange={(event) => setEditTargetDate(event.target.value)}
                  disabled={savingEdit}
                />
              </div>
              <div className="field goal-edit-details">
                <label className="field-label" htmlFor={`edit-details-${item.id}`}>
                  补充说明（可选）
                </label>
                <textarea
                  id={`edit-details-${item.id}`}
                  className="textarea"
                  rows={2}
                  value={editDetails}
                  maxLength={LIMITS.commitmentDetails}
                  onChange={(event) => setEditDetails(event.target.value)}
                  disabled={savingEdit}
                />
              </div>
            </div>
            {editError ? (
              <p className="field-error" role="alert">
                <TriangleAlert size={14} aria-hidden="true" />
                {editError}
              </p>
            ) : null}
            <div className="goal-edit-actions">
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>
                {savingEdit ? '保存中…' : '保存修改'}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={cancelEdit} disabled={savingEdit}>
                <X size={14} aria-hidden="true" />
                取消
              </button>
            </div>
          </form>
        </li>
      )
    }

    return (
      <li key={item.id} className={`goal-item ${item.done ? 'is-done' : ''}`}>
        <label className="goal-check-wrap">
          <input
            type="checkbox"
            className="goal-check-input"
            checked={item.done}
            onChange={(event) =>
              toggleMutation.mutate({ id: item.id, done: event.target.checked })
            }
            aria-label={item.done ? `将「${item.title}」恢复为待完成` : `完成「${item.title}」`}
          />
          <span className="goal-check" aria-hidden="true">
            <Check size={15} strokeWidth={3} />
          </span>
        </label>
        <div className="goal-body">
          <p className="goal-title">{item.title}</p>
          {item.details ? <p className="goal-details">{item.details}</p> : null}
          <div className="goal-meta">
            {item.done ? (
              <span className="goal-done-tag">
                <CheckCircle2 size={13} aria-hidden="true" />
                {item.completedAt
                  ? `${formatDateShort(formatDateInput(item.completedAt))} 完成`
                  : '已完成'}
              </span>
            ) : item.targetDate ? (
              <span className={`goal-target ${targetBadgeClass(item, todayKey)}`}>
                <CalendarDays size={13} aria-hidden="true" />
                {targetBadgeText(item, todayKey)}
              </span>
            ) : (
              <span className="goal-no-date">没有截止日期，按自己的节奏来</span>
            )}
          </div>
        </div>
        <div className="goal-actions">
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            aria-label={`编辑任务「${item.title}」`}
            title="编辑"
            onClick={() => startEdit(item)}
            disabled={savingEdit}
          >
            <Pencil size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-sm icon-btn-danger"
            aria-label={`删除任务「${item.title}」`}
            title="删除"
            onClick={() => setDeleteTarget(item)}
            disabled={savingEdit}
          >
            <Trash2 size={15} aria-hidden="true" />
          </button>
        </div>
      </li>
    )
  }

  if (!horizon) {
    if (horizonsQuery.isLoading) {
      return (
        <div className="goal-page">
          <div className="skeleton skeleton-line skeleton-line-short" />
          <div className="skeleton skeleton-title" />
          <div className="skeleton skeleton-block" />
        </div>
      )
    }
    return (
      <div className="goal-page">
        <div className="panel empty-panel">
          <EmptyState
            icon={Compass}
            title="没有找到这个行动系统"
            description="Reflect 目前有 Todo（短期）、Task（中期）和 Insight（长期）三个行动系统。去其中一个看看吧。"
            action={
              <button type="button" className="btn btn-primary" onClick={() => navigate('/goals/todo')}>
                前往 Todo
              </button>
            }
          />
        </div>
      </div>
    )
  }

  const horizonStyle = {
    '--horizon-color': horizon.color,
    '--horizon-soft': `${horizon.color}1C`,
    '--horizon-softer': `${horizon.color}0F`
  } as CSSProperties

  let listArea: React.JSX.Element
  if (listQuery.isLoading) {
    listArea = (
      <div className="goal-list-skeleton" aria-busy="true" aria-label="正在加载任务">
        <div className="skeleton skeleton-goal" />
        <div className="skeleton skeleton-goal" />
        <div className="skeleton skeleton-goal skeleton-goal-short" />
      </div>
    )
  } else if (listQuery.isError) {
    listArea = (
      <div className="panel empty-panel">
        <EmptyState
          icon={RefreshCcw}
          title="任务列表暂时没加载出来"
          description={getErrorMessage(listQuery.error)}
          action={
            <button type="button" className="btn btn-soft" onClick={() => void listQuery.refetch()}>
              <RefreshCcw size={15} aria-hidden="true" />
              重新加载
            </button>
          }
        />
      </div>
    )
  } else if (items.length === 0) {
    listArea = (
      <div className="panel empty-panel goal-empty">
        <EmptyState
          icon={Icon}
          title="这里还空着"
          description="在上面写下一件想完成的事吧。不用很大，也不用很完美，写下来就算开始了。"
          compact
        />
      </div>
    )
  } else {
    listArea = (
      <div className="goal-sections">
        <section aria-labelledby="goal-active-heading">
          <div className="goal-section-head">
            <h2 id="goal-active-heading" className="section-title">
              待完成
              <span className="count-badge">{activeItems.length}</span>
            </h2>
            <span className="section-caption">按目标日期与创建顺序排列</span>
          </div>
          {activeItems.length > 0 ? (
            <ul className="goal-list">{activeItems.map(renderItem)}</ul>
          ) : (
            <div className="goal-all-done">
              <CheckCircle2 size={19} aria-hidden="true" />
              <span>目前没有待完成的事项。已完成 {doneCount} 件，给自己一点肯定。</span>
            </div>
          )}
        </section>

        {doneItems.length > 0 ? (
          <section className="goal-done-section" aria-labelledby="goal-done-heading">
            <div className="goal-section-head">
              <h2 id="goal-done-heading" className="section-title">
                已完成
                <span className="count-badge">{doneItems.length}</span>
              </h2>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowDone((value) => !value)}
                aria-expanded={showDone}
                aria-controls="goal-done-list"
              >
                {showDone ? '收起' : '展开'}
                <ChevronDown
                  size={15}
                  className={showDone ? 'chevron-up' : ''}
                  aria-hidden="true"
                />
              </button>
            </div>
            {showDone ? <ul id="goal-done-list" className="goal-list goal-list-done">{doneItems.map(renderItem)}</ul> : null}
          </section>
        ) : null}
      </div>
    )
  }

  return (
    <div className="page goal-page" style={horizonStyle}>
      <nav className="goal-horizon-tabs" aria-label="切换行动系统">
        {horizons.map((item) => (
          <NavLink
            key={item.key}
            to={`/goals/${item.key}`}
            className={`goal-horizon-tab ${item.key === horizonKey ? 'is-active' : ''}`}
            style={{ '--tab-color': item.color } as CSSProperties}
          >
            <span className="goal-horizon-dot" aria-hidden="true" />
            <strong>{item.name}</strong>
            <small>{item.zhName}</small>
          </NavLink>
        ))}
      </nav>
      <header className="goal-head">
        <div className="goal-head-icon" aria-hidden="true">
          <Icon size={28} strokeWidth={1.7} />
        </div>
        <div>
          <span className="eyebrow">
            行动系统 · {horizon.name} · {horizon.key === 'todo' ? '短期' : horizon.key === 'task' ? '中期' : '长期'}
          </span>
          <h1 className="page-title">
            {horizon.zhName}
            <span className="goal-title-en">{horizon.name}</span>
          </h1>
          <p className="page-subtitle">{horizon.description}</p>
        </div>
      </header>

      <section className="goal-overview" aria-label="任务完成情况">
        <div className="goal-overview-copy">
          <span className="eyebrow">一眼看见进度</span>
          {total === 0 ? (
            <p className="goal-overview-headline">从第一件想做的事开始。</p>
          ) : doneCount === total ? (
            <p className="goal-overview-headline">这一栏全部完成了，辛苦了。</p>
          ) : (
            <p className="goal-overview-headline">
              完成了 <strong>{doneCount}</strong> 件，还有 <strong>{activeItems.length}</strong> 件在路上。
            </p>
          )}
          <div
            className="goal-progress"
            role="progressbar"
            aria-label={`${horizon.zhName}完成进度`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(completionRatio * 100)}
          >
            <span style={{ width: `${Math.round(completionRatio * 100)}%` }} />
          </div>
        </div>
        <div className="goal-overview-stats">
          <div className="goal-mini-stat">
            <span>全部</span>
            <strong>{total}</strong>
          </div>
          <div className="goal-mini-stat">
            <span>待完成</span>
            <strong>{activeItems.length}</strong>
          </div>
          <div className="goal-mini-stat">
            <span>完成率</span>
            <strong>{formatPercent(completionRatio)}</strong>
          </div>
        </div>
      </section>

      <section className="panel goal-add-panel" aria-labelledby="goal-add-title">
        <form className="goal-add-form" onSubmit={(event) => void handleCreate(event)} noValidate>
          <label id="goal-add-title" className="field-label goal-add-label" htmlFor="goal-new-title">
            写下一件想完成的事
          </label>
          <div className="goal-add-main">
            <span className="goal-add-plus" aria-hidden="true">
              <Plus size={18} />
            </span>
            <input
              id="goal-new-title"
              ref={titleInputRef}
              className="goal-add-input"
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={horizon.placeholder}
              maxLength={LIMITS.commitmentTitle}
              disabled={creating}
              autoComplete="off"
            />
            <button type="submit" className="btn btn-primary goal-add-submit" disabled={creating}>
              <Plus size={16} aria-hidden="true" />
              {creating ? '添加中…' : '添加'}
            </button>
          </div>
          <div className="goal-add-options">
            <label className="date-field goal-add-date">
              <span>
                <CalendarDays size={14} aria-hidden="true" />
                目标日期（可选）
              </span>
              <input
                type="date"
                aria-label="新任务目标日期"
                value={targetDate}
                onChange={(event) => setTargetDate(event.target.value)}
                disabled={creating}
              />
            </label>
            <button
              type="button"
              className="goal-detail-toggle"
              onClick={() => setShowDetails((value) => !value)}
              aria-expanded={showDetails}
              aria-controls="goal-new-details-field"
            >
              {showDetails ? '收起补充说明' : '添加补充说明（可选）'}
              <ChevronDown size={14} className={showDetails ? 'chevron-up' : ''} aria-hidden="true" />
            </button>
          </div>
          {showDetails ? (
            <div id="goal-new-details-field" className="field goal-add-details">
              <label className="sr-only" htmlFor="goal-new-details">
                补充说明
              </label>
              <textarea
                id="goal-new-details"
                className="textarea"
                rows={3}
                value={details}
                onChange={(event) => setDetails(event.target.value)}
                placeholder="补充一些背景、完成标准，或者最小的第一步…"
                maxLength={LIMITS.commitmentDetails}
                disabled={creating}
              />
            </div>
          ) : null}
          {createError ? (
            <p className="field-error" role="alert">
              <TriangleAlert size={14} aria-hidden="true" />
              {createError}
            </p>
          ) : null}
        </form>
      </section>

      {listArea}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除这项任务？"
        description={
          deleteTarget
            ? `将删除「${deleteTarget.title}」。删除后无法恢复，确定不再保留它了吗？`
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
