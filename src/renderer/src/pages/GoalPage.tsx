import { useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Compass,
  History,
  ListTodo,
  Milestone,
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
import { addDays } from '@shared/date'
import type { Commitment, CommitmentProgress, Horizon, TaskQuadrant } from '@shared/types'
import { ActionSystemTabs } from '../components/ActionSystemTabs'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'
import { useTodayKey } from '../hooks/useTodayKey'
import { getErrorMessage, unwrap } from '../lib/api'
import { formatDateInput, formatDateShort, formatDateTime, formatPercent } from '../lib/format'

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

const QUADRANTS: Array<{ key: TaskQuadrant; label: string; hint: string }> = [
  { key: 'q1', label: '重要且紧急', hint: '优先处理，给它留出完整的时间块' },
  { key: 'q2', label: '重要不紧急', hint: '排进日程，别等它变成救火' },
  { key: 'q3', label: '紧急不重要', hint: '尽快处理，或看看能否简化、委派' },
  { key: 'q4', label: '不重要不紧急', hint: '考虑延后、删减，或干脆不做' }
]

const PROGRESS_SUGGESTIONS = [
  '已开始处理',
  '初稿完成',
  '已提交，等待回复',
  '等待审批',
  '等待反馈',
  '阶段性完成'
] as const

function taskQuadrant(item: Commitment, todayKey: string): TaskQuadrant | null {
  if (item.importance === null || item.importance === undefined || !item.targetDate) return null
  const important = item.importance >= 7
  const urgent = item.targetDate <= addDays(todayKey, 3)
  if (important && urgent) return 'q1'
  if (important && !urgent) return 'q2'
  if (!important && urgent) return 'q3'
  return 'q4'
}

function formatMinutes(minutes: number | null): string {
  if (minutes === null || minutes === undefined) return '未填写'
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分钟`
}

interface CommitmentDraft {
  title: string
  details: string
  targetDate: string
  estimatedMinutes: string
  waitReason: string
  importance: string
}

function validateDraft(horizonKey: string, draft: CommitmentDraft): string | null {
  if (!draft.title) return '标题不能为空。'
  if (draft.title.length > LIMITS.commitmentTitle) return `标题最多 ${LIMITS.commitmentTitle} 个字。`
  if (draft.details.length > LIMITS.commitmentDetails) return `补充说明最多 ${LIMITS.commitmentDetails} 个字。`
  if (horizonKey === 'insight') return null
  const minutes = Number(draft.estimatedMinutes)
  if (!draft.estimatedMinutes.trim() || !Number.isInteger(minutes) || minutes < 1 || minutes > LIMITS.estimatedMinutes) {
    return `请填写预计耗时：1 到 ${LIMITS.estimatedMinutes} 之间的整数分钟。`
  }
  if (!draft.waitReason) return '请写一句：为什么现在不立刻做，或为什么值得之后投入。'
  if (draft.waitReason.length > LIMITS.waitReason) return `「为什么现在不立刻做」最多 ${LIMITS.waitReason} 个字。`
  if (horizonKey === 'task') {
    if (!draft.targetDate) return 'Task 需要一个截止日期（DDL）。'
    const score = Number(draft.importance)
    if (!draft.importance.trim() || !Number.isInteger(score) || score < 1 || score > 10) return 'Task 的重要度请填写 1 到 10 之间的整数。'
  }
  return null
}

function draftToPayload(horizonKey: string, draft: CommitmentDraft): {
  title: string
  details: string | null
  targetDate: string | null
  estimatedMinutes: number | null
  waitReason: string | null
  importance: number | null
} {
  const isInsight = horizonKey === 'insight'
  return {
    title: draft.title,
    details: draft.details.length > 0 ? draft.details : null,
    targetDate: isInsight ? null : draft.targetDate || null,
    estimatedMinutes: isInsight ? null : Number(draft.estimatedMinutes),
    waitReason: isInsight ? null : draft.waitReason,
    importance: horizonKey === 'task' ? Number(draft.importance) : null
  }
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
  const taskQuadrants = useMemo(() => {
    const map: Record<TaskQuadrant, Commitment[]> = { q1: [], q2: [], q3: [], q4: [] }
    for (const item of activeItems) {
      const quadrant = taskQuadrant(item, todayKey)
      if (quadrant) map[quadrant].push(item)
    }
    const order: Record<TaskQuadrant, number> = { q1: 0, q2: 1, q3: 2, q4: 3 }
    for (const key of Object.keys(map) as TaskQuadrant[]) {
      map[key].sort((a, b) => order.q1 === order[key] ? (a.targetDate ?? '').localeCompare(b.targetDate ?? '') || (b.importance ?? 0) - (a.importance ?? 0) : (b.importance ?? 0) - (a.importance ?? 0))
    }
    return map
  }, [activeItems, todayKey])
  const legacyTaskCount = useMemo(
    () => (horizonKey === 'task' ? activeItems.filter((item) => taskQuadrant(item, todayKey) === null).length : 0),
    [activeItems, horizonKey, todayKey]
  )

  // Quick-add state
  const titleInputRef = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [targetDate, setTargetDate] = useState('')
  const [estimatedMinutes, setEstimatedMinutes] = useState('')
  const [waitReason, setWaitReason] = useState('')
  const [importance, setImportance] = useState('5')
  const [showDetails, setShowDetails] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editDetails, setEditDetails] = useState('')
  const [editTargetDate, setEditTargetDate] = useState('')
  const [editEstimatedMinutes, setEditEstimatedMinutes] = useState('')
  const [editWaitReason, setEditWaitReason] = useState('')
  const [editImportance, setEditImportance] = useState('5')
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  // Delete state
  const [deleteTarget, setDeleteTarget] = useState<Commitment | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [showDone, setShowDone] = useState(true)
  // "Advance to a step" progress notes
  const [progressTargetId, setProgressTargetId] = useState<string | null>(null)
  const [progressText, setProgressText] = useState('')
  const [progressError, setProgressError] = useState<string | null>(null)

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

  const progressQuery = useQuery({
    queryKey: ['commitment-progress', progressTargetId],
    queryFn: async () => unwrap(window.reflect.commitments.listProgress(progressTargetId ?? '')),
    enabled: progressTargetId !== null
  })

  const addProgressMutation = useMutation({
    mutationFn: (variables: { id: string; text: string }) =>
      unwrap(window.reflect.commitments.addProgress(variables.id, { text: variables.text })),
    onSuccess: (result, variables) => {
      queryClient.setQueryData<Commitment[]>(['commitments', horizonKey], (old) =>
        old?.map((item) => (item.id === result.commitment.id ? result.commitment : item))
      )
      queryClient.setQueryData<CommitmentProgress[]>(
        ['commitment-progress', variables.id],
        (old) => [...(old ?? []), result.progress]
      )
      setProgressText('')
      setProgressError(null)
      toast(`已记录这一步：${result.progress.text}`)
    },
    onError: (error) => {
      setProgressError(getErrorMessage(error))
    }
  })

  const toggleProgressPanel = (id: string): void => {
    setProgressTargetId((current) => (current === id ? null : id))
    setProgressText('')
    setProgressError(null)
  }

  const handleAddProgress = async (
    event: FormEvent,
    item: Commitment
  ): Promise<void> => {
    event.preventDefault()
    const text = progressText.trim()
    if (!text) {
      setProgressError('请先写下推进到了哪一步。')
      return
    }
    if (text.length > LIMITS.progressText) {
      setProgressError(`一步最多写 ${LIMITS.progressText} 个字，简短具体就好。`)
      return
    }
    setProgressError(null)
    try {
      await addProgressMutation.mutateAsync({ id: item.id, text })
    } catch {
      // onError already surfaces the message inline next to the input.
    }
  }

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
    const draft: CommitmentDraft = {
      title: trimmedTitle,
      details: trimmedDetails,
      targetDate,
      estimatedMinutes: estimatedMinutes.trim(),
      waitReason: waitReason.trim(),
      importance: importance.trim()
    }
    const invalid = validateDraft(horizon.key, draft)
    if (invalid) {
      setCreateError(invalid)
      return
    }
    setCreating(true)
    try {
      await unwrap(
        window.reflect.commitments.create({
          horizonKey: horizon.key,
          ...draftToPayload(horizon.key, draft)
        })
      )
      await queryClient.invalidateQueries({ queryKey: ['commitments', horizonKey] })
      setTitle('')
      setDetails('')
      setTargetDate('')
      setEstimatedMinutes('')
      setWaitReason('')
      setImportance('5')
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
    setEditEstimatedMinutes(item.estimatedMinutes !== null ? String(item.estimatedMinutes) : '')
    setEditWaitReason(item.waitReason ?? '')
    setEditImportance(item.importance !== null ? String(item.importance) : '5')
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
    const draft: CommitmentDraft = {
      title: trimmedTitle,
      details: trimmedDetails,
      targetDate: editTargetDate,
      estimatedMinutes: editEstimatedMinutes.trim(),
      waitReason: editWaitReason.trim(),
      importance: editImportance.trim()
    }
    const invalid = validateDraft(item.horizonKey, draft)
    if (invalid) {
      setEditError(invalid)
      return
    }
    setSavingEdit(true)
    try {
      await unwrap(
        window.reflect.commitments.update(item.id, {
          ...draftToPayload(item.horizonKey, draft)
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
      if (progressTargetId === deleteTarget.id) setProgressTargetId(null)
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
              {item.horizonKey !== 'insight' ? (
                <div className="field">
                  <label className="field-label" htmlFor={`edit-date-${item.id}`}>
                    {item.horizonKey === 'task' ? '截止日期 DDL（必填）' : '目标日期（可选）'}
                  </label>
                  <input
                    id={`edit-date-${item.id}`}
                    className="input"
                    type="date"
                    value={editTargetDate}
                    onChange={(event) => setEditTargetDate(event.target.value)}
                    disabled={savingEdit}
                    required={item.horizonKey === 'task'}
                  />
                </div>
              ) : null}
              {item.horizonKey !== 'insight' ? (
                <div className="field">
                  <label className="field-label" htmlFor={`edit-minutes-${item.id}`}>
                    预计耗时（分钟，必填）
                  </label>
                  <input
                    id={`edit-minutes-${item.id}`}
                    className="input"
                    type="number"
                    min={1}
                    max={LIMITS.estimatedMinutes}
                    step={1}
                    value={editEstimatedMinutes}
                    onChange={(event) => setEditEstimatedMinutes(event.target.value)}
                    disabled={savingEdit}
                    required
                  />
                </div>
              ) : null}
              {item.horizonKey === 'task' ? (
                <div className="field">
                  <label className="field-label" htmlFor={`edit-importance-${item.id}`}>
                    重要度（1–10，必填）
                  </label>
                  <input
                    id={`edit-importance-${item.id}`}
                    className="input"
                    type="number"
                    min={1}
                    max={10}
                    step={1}
                    value={editImportance}
                    onChange={(event) => setEditImportance(event.target.value)}
                    disabled={savingEdit}
                    required
                  />
                </div>
              ) : null}
              {item.horizonKey !== 'insight' ? (
                <div className="field goal-edit-reason">
                  <label className="field-label" htmlFor={`edit-reason-${item.id}`}>
                    为什么现在不立刻做 / 为什么值得之后投入（必填）
                  </label>
                  <input
                    id={`edit-reason-${item.id}`}
                    className="input"
                    type="text"
                    value={editWaitReason}
                    maxLength={LIMITS.waitReason}
                    onChange={(event) => setEditWaitReason(event.target.value)}
                    disabled={savingEdit}
                    required
                  />
                </div>
              ) : null}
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
          {item.waitReason ? <p className="goal-reason"><span>为什么现在不立刻做</span>{item.waitReason}</p> : null}
          <div className="goal-meta">
            {item.horizonKey !== 'insight' && item.estimatedMinutes !== null ? (
              <span className="goal-effort">预计耗时 {formatMinutes(item.estimatedMinutes)}</span>
            ) : null}
            {item.horizonKey === 'task' && item.importance !== null ? (
              <span className="goal-importance">重要度 {item.importance}/10</span>
            ) : null}
            {item.horizonKey === 'task' ? (
              (() => {
                const quadrant = taskQuadrant(item, todayKey)
                if (!quadrant) return <span className="goal-quadrant-tag">待补齐 DDL 与重要度</span>
                const meta = QUADRANTS.find((entry) => entry.key === quadrant)
                return <span className={`goal-quadrant-tag is-${quadrant}`}>{meta?.label}</span>
              })()
            ) : null}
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
            ) : item.horizonKey === 'task' ? null : item.horizonKey === 'todo' ? (
              <span className="goal-no-date">没有截止日期，按自己的节奏来</span>
            ) : null}
          </div>
          {item.currentStage ? (
            <div className="goal-stage" aria-label="当前进度">
              <div className="goal-stage-head">
                <span className="goal-stage-label">
                  <Milestone size={13} aria-hidden="true" />
                  当前进度
                </span>
                {item.stageUpdatedAt ? (
                  <time className="goal-stage-time" dateTime={new Date(item.stageUpdatedAt).toISOString()}>
                    {formatDateTime(item.stageUpdatedAt)} 更新
                  </time>
                ) : null}
              </div>
              <p className="goal-stage-text">{item.currentStage}</p>
            </div>
          ) : null}
          <div className="goal-progress-tools">
            <button
              type="button"
              className="btn btn-ghost btn-sm goal-progress-toggle"
              aria-expanded={progressTargetId === item.id}
              aria-controls={`goal-progress-${item.id}`}
              onClick={() => toggleProgressPanel(item.id)}
            >
              <Milestone size={14} aria-hidden="true" />
              推进到某一步
            </button>
            <span className="goal-progress-hint">
              {item.currentStage ? '每一步都算数，随时更新' : '还没记录进度，写下现在停在哪'}
            </span>
          </div>
          {progressTargetId === item.id ? (
            <div id={`goal-progress-${item.id}`} className="goal-progress-panel">
              <form
                className="goal-progress-form"
                onSubmit={(event) => void handleAddProgress(event, item)}
                noValidate
              >
                <label className="field-label" htmlFor={`goal-progress-input-${item.id}`}>
                  现在推进到了哪一步？
                </label>
                <div className="goal-progress-input-row">
                  <input
                    id={`goal-progress-input-${item.id}`}
                    className="input"
                    type="text"
                    value={progressText}
                    maxLength={LIMITS.progressText}
                    placeholder="例如：已提交报告，正在等待编辑回复"
                    onChange={(event) => {
                      setProgressText(event.target.value)
                      if (progressError) setProgressError(null)
                    }}
                    disabled={addProgressMutation.isPending}
                    autoComplete="off"
                    data-autofocus=""
                  />
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm goal-progress-submit"
                    disabled={addProgressMutation.isPending || progressText.trim().length === 0}
                  >
                    {addProgressMutation.isPending ? '记录中…' : '记录这一步'}
                  </button>
                </div>
                <div className="goal-progress-suggestions" aria-label="常用进度短语">
                  {PROGRESS_SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      className={`goal-progress-chip ${progressText === suggestion ? 'is-selected' : ''}`}
                      onClick={() => {
                        setProgressText(suggestion)
                        setProgressError(null)
                      }}
                      disabled={addProgressMutation.isPending}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
                {progressError ? (
                  <p className="field-error" role="alert">
                    <TriangleAlert size={14} aria-hidden="true" />
                    {progressError}
                  </p>
                ) : null}
                <p className="goal-progress-tip">
                  可以点上面的短语，也可以自己写具体在等谁、等什么。每次推进都会留下时间记录。
                </p>
              </form>
              <div className="goal-progress-history">
                <div className="goal-progress-history-head">
                  <History size={14} aria-hidden="true" />
                  <span>推进记录</span>
                  <span className="count-badge">{progressQuery.data?.length ?? '…'}</span>
                </div>
                {progressQuery.isLoading ? (
                  <p className="goal-progress-history-empty">正在读取记录…</p>
                ) : progressQuery.isError ? (
                  <p className="field-error" role="alert">{getErrorMessage(progressQuery.error)}</p>
                ) : (progressQuery.data ?? []).length === 0 ? (
                  <p className="goal-progress-history-empty">
                    还没有历史记录。写下第一条，让未来的自己知道这一步何时发生。
                  </p>
                ) : (
                  <ol className="goal-progress-history-list">
                    {[...(progressQuery.data ?? [])].reverse().map((progress) => (
                      <li key={progress.id}>
                        <span className="goal-progress-dot" aria-hidden="true" />
                        <div>
                          <p>{progress.text}</p>
                          <time dateTime={new Date(progress.createdAt).toISOString()}>
                            {formatDateTime(progress.createdAt)}
                          </time>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          ) : null}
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
      <ActionSystemTabs active={`/goals/${horizonKey}`} />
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

      {horizon.key === 'task' && activeItems.length > 0 ? (
        <section className="task-matrix-section" aria-label="Task 四象限矩阵">
          <div className="task-matrix-head">
            <div>
              <span className="eyebrow">轻重缓急 · Eisenhower Matrix</span>
              <h2>先看象限，再决定先做哪一件</h2>
              <p>重要度 7–10 视为重要；截止日期在 3 天内或已逾期视为紧急。下面的卡片随你的编辑实时归位。</p>
            </div>
            <span className="task-matrix-rule">重要 ≥ 7 分 · 紧急 ≤ 3 天</span>
          </div>
          <div className="task-matrix">
            {QUADRANTS.map((quadrant, index) => {
              const items = taskQuadrants[quadrant.key]
              return (
                <article key={quadrant.key} className={`task-quadrant is-${quadrant.key}`}>
                  <header>
                    <div>
                      <span className="task-quadrant-index">0{index + 1}</span>
                      <h3>{quadrant.label}</h3>
                    </div>
                    <span className="task-quadrant-count">{items.length}</span>
                  </header>
                  <p className="task-quadrant-hint">{quadrant.hint}</p>
                  {items.length > 0 ? (
                    <ul className="task-quadrant-list">
                      {items.map((item) => (
                        <li key={item.id}>
                          <strong>{item.title}</strong>
                          <span>
                            {item.targetDate ? formatDateShort(item.targetDate) : '未设 DDL'}
                            {item.importance !== null ? ` · 重要度 ${item.importance}` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="task-quadrant-empty">这一象限暂时空着。</p>
                  )}
                </article>
              )
            })}
          </div>
          {legacyTaskCount > 0 ? (
            <p className="task-matrix-legacy">
              还有 {legacyTaskCount} 项任务缺少 DDL 或重要度，点编辑补齐后会自动进入象限。
            </p>
          ) : null}
        </section>
      ) : null}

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
            {horizon.key !== 'insight' ? (
              <label className="date-field goal-add-date">
                <span>
                  <CalendarDays size={14} aria-hidden="true" />
                  {horizon.key === 'task' ? '截止日期 DDL（必填）' : '目标日期（可选）'}
                </span>
                <input
                  type="date"
                  aria-label={horizon.key === 'task' ? '新任务截止日期 DDL' : '新任务目标日期'}
                  value={targetDate}
                  onChange={(event) => setTargetDate(event.target.value)}
                  disabled={creating}
                />
              </label>
            ) : null}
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
          {horizon.key !== 'insight' ? (
            <div className="goal-priority-grid">
              <div className="field">
                <label className="field-label" htmlFor="goal-new-minutes">
                  预计耗时（分钟，必填）
                </label>
                <input
                  id="goal-new-minutes"
                  className="input"
                  type="number"
                  min={1}
                  max={LIMITS.estimatedMinutes}
                  step={1}
                  value={estimatedMinutes}
                  onChange={(event) => setEstimatedMinutes(event.target.value)}
                  placeholder="例如 45"
                  disabled={creating}
                />
                <span className="goal-field-hint">Todo 的预期完成时间按预计耗时记录；不要把它和 DDL 混在一起。</span>
              </div>
              {horizon.key === 'task' ? (
                <div className="field">
                  <label className="field-label" htmlFor="goal-new-importance">
                    重要度（1–10，必填）
                  </label>
                  <input
                    id="goal-new-importance"
                    className="input"
                    type="number"
                    min={1}
                    max={10}
                    step={1}
                    value={importance}
                    onChange={(event) => setImportance(event.target.value)}
                    disabled={creating}
                  />
                  <span className="goal-field-hint">7–10 视为重要；DDL 在 3 天内或已逾期视为紧急，两者决定四象限。</span>
                </div>
              ) : null}
              <div className="field goal-priority-reason">
                <label className="field-label" htmlFor="goal-new-reason">
                  为什么现在不立刻做 / 为什么值得之后投入（必填）
                </label>
                <input
                  id="goal-new-reason"
                  className="input"
                  type="text"
                  value={waitReason}
                  maxLength={LIMITS.waitReason}
                  onChange={(event) => setWaitReason(event.target.value)}
                  placeholder="例如：现在在上班，午休 15 分钟就能做完；或：值得周末留出整块时间投入"
                  disabled={creating}
                />
              </div>
            </div>
          ) : null}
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
