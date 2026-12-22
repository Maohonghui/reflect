import { useEffect, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CalendarClock, CheckCircle2, Compass, ListTodo, Loader2, Save, Sparkles } from 'lucide-react'
import { LIMITS } from '@shared/constants'
import { Modal } from './Modal'
import { useToast } from './Toast'
import { getErrorMessage, unwrap } from '../lib/api'
import { currentTodayKey } from '../lib/format'

export type DraftHorizon = 'todo' | 'task' | 'insight'

interface CommitmentDraftModalProps {
  open: boolean
  initialHorizon: DraftHorizon
  initialTitle: string
  initialDetails: string
  originLabel: string
  onClose: () => void
  onCreated?: (horizon: DraftHorizon) => void
}

const HORIZON_OPTIONS: Array<{ id: DraftHorizon; label: string; hint: string; icon: typeof ListTodo }> = [
  { id: 'todo', label: 'Todo', hint: '短期任务', icon: ListTodo },
  { id: 'task', label: 'Task', hint: '中期任务', icon: CalendarClock },
  { id: 'insight', label: 'Insight', hint: '长期方向', icon: Compass }
]

const DONE_LABEL: Record<DraftHorizon, string> = {
  todo: 'Todo（短期任务）',
  task: 'Task（中期任务）',
  insight: 'Insight（长期方向）'
}

/**
 * Converts a reflection, idea or chat suggestion into one of the three action
 * horizons. Todo/Task keep the same accountability fields as the action page:
 * estimated minutes and why it is not being done right now; Task additionally
 * asks for a DDL and importance so it can enter the four-quadrant matrix.
 */
export function CommitmentDraftModal({
  open,
  initialHorizon,
  initialTitle,
  initialDetails,
  originLabel,
  onClose,
  onCreated
}: CommitmentDraftModalProps): React.JSX.Element | null {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [horizon, setHorizon] = useState<DraftHorizon>(initialHorizon)
  const [title, setTitle] = useState(initialTitle)
  const [details, setDetails] = useState(initialDetails)
  const [estimatedMinutes, setEstimatedMinutes] = useState('')
  const [waitReason, setWaitReason] = useState('')
  const [targetDate, setTargetDate] = useState('')
  const [importance, setImportance] = useState('5')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setHorizon(initialHorizon)
    setTitle(initialTitle.slice(0, LIMITS.commitmentTitle))
    setDetails(initialDetails.slice(0, LIMITS.commitmentDetails))
    setEstimatedMinutes('')
    setWaitReason('')
    setTargetDate('')
    setImportance('5')
    setSaving(false)
    setError(null)
  }, [open, initialHorizon, initialTitle, initialDetails])

  if (!open) return null

  const submit = async (): Promise<void> => {
    if (saving) return
    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setError('先写下标题，再存进行动系统。')
      return
    }
    if (trimmedTitle.length > LIMITS.commitmentTitle) {
      setError(`标题最多 ${LIMITS.commitmentTitle} 个字。`)
      return
    }
    if (details.trim().length > LIMITS.commitmentDetails) {
      setError(`补充说明最多 ${LIMITS.commitmentDetails} 个字。`)
      return
    }
    let minutes: number | null = null
    let reason: string | null = null
    let importanceValue: number | null = null
    if (horizon !== 'insight') {
      minutes = Number(estimatedMinutes)
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > LIMITS.estimatedMinutes) {
        setError(`请填写预计耗时：1 到 ${LIMITS.estimatedMinutes} 分钟之间的整数。`)
        return
      }
      reason = waitReason.trim()
      if (!reason) {
        setError(
          horizon === 'todo'
            ? '请写一句：既然预计只要这些时间，为什么现在不立刻做？'
            : '请写一句：为什么值得之后投入这些时间，而不是现在立刻做？'
        )
        return
      }
      if (reason.length > LIMITS.waitReason) {
        setError(`理由最多 ${LIMITS.waitReason} 个字。`)
        return
      }
      if (horizon === 'task') {
        if (!targetDate) {
          setError('Task 需要一个截止日期（DDL），才能放进四象限。')
          return
        }
        importanceValue = Number(importance)
        if (!Number.isInteger(importanceValue) || importanceValue < 1 || importanceValue > 10) {
          setError('重要度请填 1 到 10 之间的整数。')
          return
        }
      }
    }
    setSaving(true)
    setError(null)
    try {
      unwrap(
        await window.reflect.commitments.create({
          horizonKey: horizon,
          title: trimmedTitle,
          details: details.trim() || null,
          targetDate: horizon === 'insight' ? null : targetDate || null,
          estimatedMinutes: minutes,
          waitReason: reason,
          importance: importanceValue
        })
      )
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['commitments'] }),
        queryClient.invalidateQueries({ queryKey: ['goals'] })
      ])
      toast(`已存为 ${DONE_LABEL[horizon]}。`)
      onCreated?.(horizon)
      onClose()
    } catch (cause) {
      setError(getErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    void submit()
  }

  const Icon = horizon === 'todo' ? ListTodo : horizon === 'task' ? CalendarClock : Compass

  return (
    <Modal
      title="给这个想法一个去处"
      eyebrow="存进行动系统"
      subtitle={`${originLabel}。存下之后，它会出现在对应的 Todo / Task / Insight 里。`}
      icon={<Sparkles size={20} aria-hidden="true" />}
      onClose={onClose}
      busy={saving}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>先不存</button>
          <button type="submit" form="commitment-draft-form" className="btn btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
            {saving ? '正在保存…' : `存为 ${horizon === 'todo' ? 'Todo' : horizon === 'task' ? 'Task' : 'Insight'}`}
          </button>
        </>
      }
    >
      <form id="commitment-draft-form" className="commitment-draft-form" onSubmit={onSubmit}>
        <fieldset className="draft-horizon-picker">
          <legend>放进哪一栏？</legend>
          <div className="draft-horizon-options">
            {HORIZON_OPTIONS.map((option) => {
              const OptionIcon = option.icon
              const active = horizon === option.id
              return (
                <button
                  key={option.id}
                  type="button"
                  className={`draft-horizon-option ${active ? 'is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() => { setHorizon(option.id); setError(null) }}
                  disabled={saving}
                >
                  <OptionIcon size={17} aria-hidden="true" />
                  <span><strong>{option.label}</strong><small>{option.hint}</small></span>
                </button>
              )
            })}
          </div>
        </fieldset>

        <div className="form-field">
          <label htmlFor="draft-commitment-title">标题</label>
          <input
            id="draft-commitment-title"
            className="input"
            data-autofocus
            value={title}
            maxLength={LIMITS.commitmentTitle}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="用一句可以行动的话写下来"
            disabled={saving}
          />
          <span className="form-counter">{title.length}/{LIMITS.commitmentTitle}</span>
        </div>

        <div className="form-field">
          <label htmlFor="draft-commitment-details">补充说明 <span className="optional-tag">可选</span></label>
          <textarea
            id="draft-commitment-details"
            className="textarea"
            rows={3}
            value={details}
            maxLength={LIMITS.commitmentDetails}
            onChange={(event) => setDetails(event.target.value)}
            placeholder="背景、下一步或完成标准。"
            disabled={saving}
          />
        </div>

        {horizon !== 'insight' ? (
          <div className="draft-accountability-grid">
            <div className="form-field">
              <label htmlFor="draft-estimated-minutes">{horizon === 'todo' ? '预计要花多久（分钟）' : '预计耗时（分钟）'}</label>
              <input
                id="draft-estimated-minutes"
                className="input"
                type="number"
                inputMode="numeric"
                min={1}
                max={LIMITS.estimatedMinutes}
                step={1}
                value={estimatedMinutes}
                onChange={(event) => setEstimatedMinutes(event.target.value)}
                placeholder="例如 25"
                disabled={saving}
              />
            </div>
            {horizon === 'task' ? (
              <>
                <div className="form-field">
                  <label htmlFor="draft-target-date">截止日期（DDL）</label>
                  <input
                    id="draft-target-date"
                    className="input"
                    type="date"
                    value={targetDate}
                    onChange={(event) => setTargetDate(event.target.value)}
                    disabled={saving}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="draft-importance">重要度（1–10）</label>
                  <input
                    id="draft-importance"
                    className="input"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={10}
                    step={1}
                    value={importance}
                    onChange={(event) => setImportance(event.target.value)}
                    disabled={saving}
                  />
                </div>
              </>
            ) : null}
            <div className="form-field draft-reason-field">
              <label htmlFor="draft-wait-reason">为什么现在不立刻做？</label>
              <textarea
                id="draft-wait-reason"
                className="textarea"
                rows={2}
                value={waitReason}
                maxLength={LIMITS.waitReason}
                onChange={(event) => setWaitReason(event.target.value)}
                placeholder={
                  horizon === 'todo'
                    ? '例如：现在正在上班，午休 15 分钟就能做完。'
                    : '例如：需要等本周的时间记录齐了，周末复盘时再决定。'
                }
                disabled={saving}
              />
              <span className="form-counter">{waitReason.length}/{LIMITS.waitReason}</span>
            </div>
          </div>
        ) : (
          <div className="draft-insight-note">
            <Compass size={16} aria-hidden="true" />
            <p>Insight 是长期方向，不要求现在估算耗时或设截止日期。先记下它为什么对你重要，之后可以在 Insight 页面继续补充。</p>
          </div>
        )}

        <p className="draft-target-hint">
          <Icon size={15} aria-hidden="true" />
          将保存为：{DONE_LABEL[horizon]} · 默认不预设完成时间{horizon === 'task' && !targetDate ? '，切到 Task 后请补上 DDL' : ''}
          {horizon === 'insight' ? ` · 今天 ${currentTodayKey()}` : ''}
        </p>

        {error ? (
          <p className="form-error" role="alert"><CheckCircle2 size={15} aria-hidden="true" />{error}</p>
        ) : null}
      </form>
    </Modal>
  )
}
