import { useId, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertCircle, Clock, Feather, Save } from 'lucide-react'
import { LIMITS } from '@shared/constants'
import type { EntryConflict, Category, TimeEntryView } from '@shared/types'
import { getErrorMessage, isApiError, unwrap } from '../lib/api'
import {
  currentTodayKey,
  formatClock,
  formatDateFull,
  formatDateInput,
  formatDuration,
  formatEntryTimeRange,
  parseLocalDateTime,
  weekdayLabel
} from '../lib/format'
import { Modal } from './Modal'
import { useToast } from './Toast'

interface EntryFormModalProps {
  mode: 'create' | 'edit'
  dateKey: string
  initialEntry?: TimeEntryView | null
  categories: Category[]
  focusNote?: boolean
  onClose: () => void
  onManageCategories: () => void
}

interface FormState {
  categoryId: string
  startDate: string
  startTime: string
  endDate: string
  endTime: string
  note: string
}

const QUICK_DURATION_MINUTES = [15, 30, 60, 90, 120] as const

function buildInitialState(
  mode: 'create' | 'edit',
  dateKey: string,
  editing: TimeEntryView | null | undefined,
  categories: Category[]
): FormState {
  if (mode === 'edit' && editing) {
    return {
      categoryId: editing.categoryId,
      startDate: formatDateInput(editing.startAt),
      startTime: formatClock(editing.startAt),
      endDate: formatDateInput(editing.endAt),
      endTime: formatClock(editing.endAt),
      note: editing.note ?? ''
    }
  }

  const activeCategories = categories.filter((category) => category.archivedAt === null)
  let startAt: number
  let endAt: number
  if (dateKey === currentTodayKey()) {
    endAt = Math.floor(Date.now() / 60_000) * 60_000
    const dayStart = parseLocalDateTime(dateKey, '00:00') ?? endAt - 3_600_000
    startAt = Math.max(endAt - 3_600_000, dayStart)
    if (startAt >= endAt) startAt = endAt - 60_000
  } else {
    startAt = parseLocalDateTime(dateKey, '09:00') ?? Date.now() - 3_600_000
    endAt = parseLocalDateTime(dateKey, '10:00') ?? Date.now()
  }
  return {
    categoryId: activeCategories[0]?.id ?? '',
    startDate: formatDateInput(startAt),
    startTime: formatClock(startAt),
    endDate: formatDateInput(endAt),
    endTime: formatClock(endAt),
    note: ''
  }
}

export function EntryFormModal({
  mode,
  dateKey,
  initialEntry,
  categories,
  focusNote = false,
  onClose,
  onManageCategories
}: EntryFormModalProps): React.JSX.Element {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const formId = `entry-form-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const noteId = `entry-note-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const editing = mode === 'edit' ? initialEntry ?? null : null
  const [initial] = useState<FormState>(() => buildInitialState(mode, dateKey, editing, categories))
  const [categoryId, setCategoryId] = useState(initial.categoryId)
  const [startDate, setStartDate] = useState(initial.startDate)
  const [startTime, setStartTime] = useState(initial.startTime)
  const [endDate, setEndDate] = useState(initial.endDate)
  const [endTime, setEndTime] = useState(initial.endTime)
  const [note, setNote] = useState(initial.note)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const editingCategory = editing ? categories.find((category) => category.id === editing.categoryId) : undefined
  const activeCategories = categories.filter((category) => category.archivedAt === null)
  const options =
    editingCategory && editingCategory.archivedAt !== null && !activeCategories.some((c) => c.id === editingCategory.id)
      ? [...activeCategories, editingCategory]
      : activeCategories

  const startAt = parseLocalDateTime(startDate, startTime)
  const endAt = parseLocalDateTime(endDate, endTime)
  const previewDuration =
    startAt !== null && endAt !== null && endAt > startAt
      ? formatDuration(endAt - startAt, { approximate: true })
      : null
  const modalDate = editing ? formatDateInput(editing.startAt) : dateKey

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (saving) return
    setError(null)

    if (!categoryId) {
      setError('请先选择一个时间词条；如果还没有合适的，可以点「管理词条」添加一个。')
      return
    }
    if (startAt === null || endAt === null) {
      setError('请填写完整的开始日期、开始时间、结束日期和结束时间。')
      return
    }
    if (endAt <= startAt) {
      setError('结束时间需要晚于开始时间。如果跨过了午夜，请把结束日期调到第二天。')
      return
    }
    if (endAt - startAt > LIMITS.entryMaxMs) {
      setError('单条时间记录不能超过 24 小时，跨多天的活动请分开记录。')
      return
    }
    const trimmedNote = note.trim()
    if (trimmedNote.length > LIMITS.entryNote) {
      setError(`备注最多 ${LIMITS.entryNote} 个字，请精简一下。`)
      return
    }

    setSaving(true)
    try {
      const payload = {
        categoryId,
        startAt,
        endAt,
        note: trimmedNote.length > 0 ? trimmedNote : null
      }
      if (mode === 'edit' && editing) {
        await unwrap(window.reflect.entries.update(editing.id, payload))
      } else {
        await unwrap(window.reflect.entries.create(payload))
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['entries'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics'] })
      ])
      toast(mode === 'edit' ? '记录已更新。' : '记下了，这段时间有了名字。')
      onClose()
    } catch (caught) {
      if (isApiError(caught, 'OVERLAP')) {
        const details = caught.details as { conflicts?: EntryConflict[] } | undefined
        const conflicts = Array.isArray(details?.conflicts) ? details.conflicts : []
        const detailText = conflicts
          .map((conflict) => `${conflict.categoryName} ${formatEntryTimeRange(conflict.startAt, conflict.endAt)}`)
          .join('；')
        setError(detailText ? `${caught.message} 冲突记录：${detailText}` : caught.message)
      } else {
        setError(getErrorMessage(caught))
      }
    } finally {
      setSaving(false)
    }
  }

  const isTodayCreate = mode === 'create' && dateKey === currentTodayKey()
  const applyQuickDuration = (durationMinutes: number): void => {
    const end = Math.floor(Date.now() / 60_000) * 60_000
    const start = end - durationMinutes * 60_000
    setStartDate(formatDateInput(start))
    setStartTime(formatClock(start))
    setEndDate(formatDateInput(end))
    setEndTime(formatClock(end))
    setError(null)
  }

  return (
    <Modal
      title={mode === 'edit' ? '修改这条时间记录' : '记下这段时间'}
      eyebrow={mode === 'edit' ? '编辑记录' : '新增记录'}
      subtitle={`${formatDateFull(modalDate)} · ${weekdayLabel(modalDate, true)}`}
      size="md"
      onClose={onClose}
      busy={saving}
      icon={mode === 'edit' ? <Feather size={22} aria-hidden="true" /> : <Clock size={22} aria-hidden="true" />}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button type="submit" form={formId} className="btn btn-primary" disabled={saving}>
            <Save size={16} aria-hidden="true" />
            {saving ? '保存中…' : mode === 'edit' ? '保存修改' : '保存这段记录'}
          </button>
        </>
      }
    >
      <form id={formId} className="form-stack" onSubmit={(event) => void handleSubmit(event)} noValidate>
        <div className="field">
          <div className="field-label-row">
            <span className="field-label">这段时间给了什么？</span>
            <button type="button" className="text-btn" onClick={onManageCategories} disabled={saving}>
              管理词条
            </button>
          </div>
          {options.length > 0 ? (
            <div className="category-picker" role="group" aria-label="选择时间词条">
              {options.map((category, index) => {
                const archived = category.archivedAt !== null
                const selected = categoryId === category.id
                return (
                  <button
                    key={category.id}
                    type="button"
                    className={`category-option ${selected ? 'is-selected' : ''}`}
                    aria-pressed={selected}
                    onClick={() => setCategoryId(category.id)}
                    disabled={saving}
                    data-autofocus={!focusNote && index === 0 ? '' : undefined}
                    title={archived ? '这个词条已停用，保留原词条可正常保存历史记录' : category.name}
                  >
                    <span className="category-swatch" style={{ background: category.color }} aria-hidden="true" />
                    <span>{category.name}</span>
                    {archived ? <span className="mini-badge">已停用</span> : null}
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="field-hint">目前没有可用的词条，请先点「管理词条」添加一个。</p>
          )}
          {editingCategory?.archivedAt !== null && editingCategory?.archivedAt !== undefined ? (
            <p className="field-hint">这条记录用的词条已停用；保留原词条即可正常保存，也可以改选其他词条。</p>
          ) : null}
        </div>

        <div className="field">
          <span className="field-label">从什么时候，到什么时候？</span>
          <div className="datetime-row">
            <label className="dt-label" htmlFor={`${formId}-start-date`}>
              开始
            </label>
            <input
              id={`${formId}-start-date`}
              type="date"
              className="input"
              aria-label="开始日期"
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
              disabled={saving}
              required
            />
            <input
              type="time"
              className="input"
              aria-label="开始时间"
              step={60}
              value={startTime}
              onChange={(event) => setStartTime(event.target.value)}
              disabled={saving}
              required
            />
          </div>
          <div className="datetime-row">
            <label className="dt-label" htmlFor={`${formId}-end-date`}>
              结束
            </label>
            <input
              id={`${formId}-end-date`}
              type="date"
              className="input"
              aria-label="结束日期"
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
              disabled={saving}
              required
            />
            <input
              type="time"
              className="input"
              aria-label="结束时间"
              step={60}
              value={endTime}
              onChange={(event) => setEndTime(event.target.value)}
              disabled={saving}
              required
            />
          </div>
          {isTodayCreate ? (
            <div className="entry-quick-durations">
              <span className="quick-inline-label">快捷时长 · 结束设为现在</span>
              <div className="quick-duration-list" role="group" aria-label="快捷时长">
                {QUICK_DURATION_MINUTES.map((durationMinutes) => (
                  <button
                    key={durationMinutes}
                    type="button"
                    className="quick-duration"
                    disabled={saving}
                    onClick={() => applyQuickDuration(durationMinutes)}
                  >
                    {durationMinutes < 60
                      ? `${durationMinutes} 分钟`
                      : durationMinutes % 60 === 0
                        ? `${durationMinutes / 60} 小时`
                        : `${Math.floor(durationMinutes / 60)}.${Math.round(((durationMinutes % 60) / 60) * 10)} 小时`}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <p className="field-hint field-hint-inline">
            <Clock size={14} aria-hidden="true" />
            {previewDuration ? `这段时长：${previewDuration}。` : '请填写有效的起止时间。'}
            跨过午夜时，请把结束日期调到第二天。
          </p>
        </div>

        <div className="field">
          <label className="field-label" htmlFor={noteId}>
            随手记一句 <span className="optional-tag">选填</span>
          </label>
          <textarea
            id={noteId}
            className="textarea"
            rows={3}
            maxLength={LIMITS.entryNote}
            placeholder="这一段时间做了什么？状态怎么样？"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            disabled={saving}
            data-autofocus={focusNote ? '' : undefined}
          />
          <div className="field-counter">
            <span>{focusNote ? '写给自己的话，不用很长，真实就好。' : '只给自己看，留在本机。'}</span>
            <span>
              {note.length}/{LIMITS.entryNote}
            </span>
          </div>
        </div>

        {error ? (
          <div className="form-error" role="alert">
            <AlertCircle size={17} aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}
      </form>
    </Modal>
  )
}
