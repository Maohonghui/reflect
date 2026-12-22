import { useMemo, useState, type CSSProperties, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Archive,
  BookOpen,
  Check,
  Dumbbell,
  Flame,
  Heart,
  Music,
  Pencil,
  Plus,
  RefreshCcw,
  RotateCcw,
  Sparkles,
  Sun,
  Trash2,
  TriangleAlert,
  X,
  type LucideIcon
} from 'lucide-react'
import { HABIT_COLORS, HABIT_ICONS, LIMITS } from '@shared/constants'
import { formatDateShort, formatPercent } from '../lib/format'
import { computeHabitStats, isCheckinWindow, isScheduledOn } from '@shared/habits'
import type { Habit, HabitCheckin } from '@shared/types'
import { ActionSystemTabs } from '../components/ActionSystemTabs'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'
import { useTodayKey } from '../hooks/useTodayKey'
import { getErrorMessage, unwrap } from '../lib/api'

type HabitGlyph = (typeof HABIT_ICONS)[number]

const ICONS: Record<HabitGlyph, LucideIcon> = {
  sparkles: Sparkles,
  book: BookOpen,
  dumbbell: Dumbbell,
  music: Music,
  heart: Heart,
  sun: Sun
}
const ICON_LABELS: Record<HabitGlyph, string> = {
  sparkles: '微光',
  book: '阅读',
  dumbbell: '运动',
  music: '音乐',
  heart: '心意',
  sun: '晨间'
}
const WEEKDAYS = [
  { value: 1, label: '一' },
  { value: 2, label: '二' },
  { value: 3, label: '三' },
  { value: 4, label: '四' },
  { value: 5, label: '五' },
  { value: 6, label: '六' },
  { value: 7, label: '日' }
]
const WEEKDAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

function scheduleLabel(weekdays: number[]): string {
  const sorted = [...weekdays].sort((a, b) => a - b)
  if (sorted.length === 7) return '每天'
  if (sorted.join(',') === '1,2,3,4,5') return '工作日'
  if (sorted.join(',') === '6,7') return '周末'
  return sorted.map((day) => WEEKDAY_NAMES[day]).join('、')
}

function isoDay(dateKey: string): number {
  const day = new Date(`${dateKey}T00:00:00Z`).getUTCDay()
  return day === 0 ? 7 : day
}

interface HabitFieldsProps {
  idPrefix: string
  name: string
  color: string
  icon: HabitGlyph
  weekdays: number[]
  disabled: boolean
  onName: (value: string) => void
  onColor: (value: string) => void
  onIcon: (value: HabitGlyph) => void
  onWeekdays: (value: number[]) => void
}

function HabitFields(props: HabitFieldsProps): React.JSX.Element {
  const toggleDay = (day: number): void => {
    props.onWeekdays(
      props.weekdays.includes(day) ? props.weekdays.filter((value) => value !== day) : [...props.weekdays, day]
    )
  }
  return (
    <>
      <div className="field">
        <label className="field-label" htmlFor={`${props.idPrefix}-habit-name`}>
          习惯名称
        </label>
        <input
          id={`${props.idPrefix}-habit-name`}
          className="input"
          value={props.name}
          onChange={(event) => props.onName(event.target.value)}
          placeholder="例如：每天读书 20 分钟"
          maxLength={LIMITS.habitName}
          disabled={props.disabled}
          autoComplete="off"
        />
      </div>
      <div className="habit-field-row">
        <div className="field">
          <span className="field-label">颜色</span>
          <div className="habit-color-row" role="group" aria-label="习惯颜色">
            {HABIT_COLORS.map((value) => (
              <button
                key={value}
                type="button"
                className={`habit-color-dot ${props.color === value ? 'is-selected' : ''}`}
                style={{ '--dot-color': value } as CSSProperties}
                aria-label={`选择颜色 ${value}`}
                aria-pressed={props.color === value}
                onClick={() => props.onColor(value)}
                disabled={props.disabled}
              >
                {props.color === value ? <Check size={13} strokeWidth={3} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field-label">图标</span>
          <div className="habit-icon-row" role="group" aria-label="习惯图标">
            {HABIT_ICONS.map((value) => {
              const Icon = ICONS[value]
              return (
                <button
                  key={value}
                  type="button"
                  className={`habit-icon-choice ${props.icon === value ? 'is-selected' : ''}`}
                  aria-label={`选择图标：${ICON_LABELS[value]}`}
                  aria-pressed={props.icon === value}
                  onClick={() => props.onIcon(value)}
                  disabled={props.disabled}
                >
                  <Icon size={16} aria-hidden="true" />
                </button>
              )
            })}
          </div>
        </div>
      </div>
      <div className="field">
        <span className="field-label">重复日期（至少选一天）</span>
        <div className="habit-weekday-row" role="group" aria-label="习惯重复日期">
          {WEEKDAYS.map((day) => (
            <button
              key={day.value}
              type="button"
              className={`habit-weekday ${props.weekdays.includes(day.value) ? 'is-selected' : ''}`}
              aria-pressed={props.weekdays.includes(day.value)}
              aria-label={`周${day.label}`}
              onClick={() => toggleDay(day.value)}
              disabled={props.disabled}
            >
              {day.label}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}

export function HabitsPage(): React.JSX.Element {
  const todayKey = useTodayKey()
  const { toast } = useToast()
  const queryClient = useQueryClient()

  const habitsQuery = useQuery({
    queryKey: ['habits'],
    queryFn: async () => unwrap(window.reflect.habits.list())
  })
  const checkinsQuery = useQuery({
    queryKey: ['habitCheckins'],
    queryFn: async () => unwrap(window.reflect.habits.listCheckins())
  })
  const habits = useMemo(() => habitsQuery.data ?? [], [habitsQuery.data])
  const checkins = useMemo(() => checkinsQuery.data ?? [], [checkinsQuery.data])
  const active = useMemo(() => habits.filter((item) => item.archivedAt === null), [habits])
  const archived = useMemo(() => habits.filter((item) => item.archivedAt !== null), [habits])
  const statsById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeHabitStats>>()
    active.forEach((habit) => map.set(habit.id, computeHabitStats(habit, checkins, todayKey)))
    return map
  }, [active, checkins, todayKey])
  const dueToday = active.filter((habit) => statsById.get(habit.id)?.scheduledToday)
  const doneToday = dueToday.filter((habit) => statsById.get(habit.id)?.doneToday)
  const bestCurrent = active.reduce((max, habit) => Math.max(max, statsById.get(habit.id)?.currentStreak ?? 0), 0)

  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(HABIT_COLORS[0])
  const [icon, setIcon] = useState<HabitGlyph>('sparkles')
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5, 6, 7])
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editColor, setEditColor] = useState<string>(HABIT_COLORS[0])
  const [editIcon, setEditIcon] = useState<HabitGlyph>('sparkles')
  const [editWeekdays, setEditWeekdays] = useState<number[]>([1, 2, 3, 4, 5, 6, 7])
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Habit | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [showArchived, setShowArchived] = useState(false)

  const refresh = (): Promise<void> =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['habits'] }),
      queryClient.invalidateQueries({ queryKey: ['habitCheckins'] })
    ]).then(() => undefined)

  const toggleMutation = useMutation({
    mutationFn: (variables: { habitId: string; date: string }) =>
      unwrap(window.reflect.habits.toggleCheckin(variables)),
    onSuccess: async (result) => {
      await refresh()
      toast(result.checked ? '打过卡了，今天又向前一步。' : '已取消这次打卡。', result.checked ? 'success' : 'info')
    },
    onError: (error) => toast(getErrorMessage(error), 'error')
  })

  const handleCreate = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (creating) return
    setCreateError(null)
    const trimmed = name.trim()
    if (!trimmed) {
      setCreateError('先给这个习惯起个名字。')
      return
    }
    if (weekdays.length === 0) {
      setCreateError('至少选择一天重复日期。')
      return
    }
    setCreating(true)
    try {
      await unwrap(
        window.reflect.habits.create({
          name: trimmed,
          color,
          icon,
          weekdays: [...weekdays].sort((a, b) => a - b)
        })
      )
      await refresh()
      setName('')
      setWeekdays([1, 2, 3, 4, 5, 6, 7])
      toast('习惯已创建，从今天开始慢慢来。')
    } catch (error) {
      setCreateError(getErrorMessage(error))
    } finally {
      setCreating(false)
    }
  }

  const startEdit = (habit: Habit): void => {
    setEditingId(habit.id)
    setEditName(habit.name)
    setEditColor(habit.color)
    setEditIcon((HABIT_ICONS as readonly string[]).includes(habit.icon) ? (habit.icon as HabitGlyph) : 'sparkles')
    setEditWeekdays([...habit.weekdays])
    setEditError(null)
  }

  const handleSaveEdit = async (event: FormEvent<HTMLFormElement>, habit: Habit): Promise<void> => {
    event.preventDefault()
    if (savingEdit) return
    setEditError(null)
    const trimmed = editName.trim()
    if (!trimmed) {
      setEditError('习惯名称不能为空。')
      return
    }
    if (editWeekdays.length === 0) {
      setEditError('至少选择一天重复日期。')
      return
    }
    setSavingEdit(true)
    try {
      await unwrap(
        window.reflect.habits.update(habit.id, {
          name: trimmed,
          color: editColor,
          icon: editIcon,
          weekdays: [...editWeekdays].sort((a, b) => a - b)
        })
      )
      await refresh()
      setEditingId(null)
      toast('习惯已更新。')
    } catch (error) {
      setEditError(getErrorMessage(error))
    } finally {
      setSavingEdit(false)
    }
  }

  const setArchived = async (habit: Habit, archived: boolean): Promise<void> => {
    try {
      await unwrap(window.reflect.habits.update(habit.id, { archived }))
      await refresh()
      toast(archived ? '已归档这个习惯，过去的打卡还留着。' : '习惯已恢复。')
    } catch (error) {
      toast(getErrorMessage(error), 'error')
    }
  }

  const handleDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await unwrap(window.reflect.habits.remove(deleteTarget.id))
      await refresh()
      if (editingId === deleteTarget.id) setEditingId(null)
      setDeleteTarget(null)
      toast('习惯已删除。')
    } catch (error) {
      toast(getErrorMessage(error), 'error')
    } finally {
      setDeleting(false)
    }
  }

  const renderHabit = (habit: Habit, isArchived: boolean): React.JSX.Element => {
    const stats = computeHabitStats(habit, checkins, todayKey)
    const Icon = ICONS[habit.icon as HabitGlyph] ?? Sparkles
    const style = { '--habit-color': habit.color, '--habit-soft': `${habit.color}1C` } as CSSProperties
    if (editingId === habit.id) {
      return (
        <li key={habit.id} className="habit-card habit-card-editing">
          <form className="habit-edit-form" onSubmit={(event) => void handleSaveEdit(event, habit)} noValidate>
            <div className="habit-card-head">
              <span className="habit-card-icon" style={style}>
                <Pencil size={18} aria-hidden="true" />
              </span>
              <div>
                <span className="eyebrow">编辑习惯</span>
                <h3>{habit.name}</h3>
              </div>
            </div>
            <HabitFields
              idPrefix="habit-edit"
              name={editName}
              color={editColor}
              icon={editIcon}
              weekdays={editWeekdays}
              disabled={savingEdit}
              onName={setEditName}
              onColor={setEditColor}
              onIcon={setEditIcon}
              onWeekdays={setEditWeekdays}
            />
            {editError ? (
              <p className="field-error" role="alert">
                <TriangleAlert size={14} aria-hidden="true" />
                {editError}
              </p>
            ) : null}
            <div className="habit-card-actions">
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>
                {savingEdit ? '保存中…' : '保存修改'}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingId(null)} disabled={savingEdit}>
                <X size={14} aria-hidden="true" />
                取消
              </button>
            </div>
          </form>
        </li>
      )
    }
    const checkinSet = new Set<string>(checkins.filter((item: HabitCheckin) => item.habitId === habit.id).map((item) => item.dateKey))
    return (
      <li key={habit.id} className={`habit-card ${isArchived ? 'is-archived' : ''}`} style={style} data-habit-id={habit.id}>
        <div className="habit-card-head">
          <span className="habit-card-icon" style={style}>
            <Icon size={19} aria-hidden="true" />
          </span>
          <div className="habit-card-title">
            <h3>{habit.name}</h3>
            <p>{scheduleLabel(habit.weekdays)}</p>
          </div>
          <div className="habit-card-actions">
            {!isArchived ? (
              <button type="button" className="icon-btn icon-btn-sm" aria-label={`编辑习惯「${habit.name}」`} title="编辑" onClick={() => startEdit(habit)}>
                <Pencil size={15} aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              className="icon-btn icon-btn-sm"
              aria-label={isArchived ? `恢复习惯「${habit.name}」` : `归档习惯「${habit.name}」`}
              title={isArchived ? '恢复' : '归档'}
              onClick={() => void setArchived(habit, !isArchived)}
            >
              {isArchived ? <RotateCcw size={15} aria-hidden="true" /> : <Archive size={15} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-sm icon-btn-danger"
              aria-label={`删除习惯「${habit.name}」`}
              title="删除"
              onClick={() => setDeleteTarget(habit)}
            >
              <Trash2 size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
        {!isArchived ? (
          <>
            <div className="habit-stats">
              <div>
                <span><Flame size={13} aria-hidden="true" /> 连续</span>
                <strong>{stats.currentStreak} 天</strong>
              </div>
              <div>
                <span>最佳</span>
                <strong>{stats.bestStreak} 天</strong>
              </div>
              <div>
                <span>本周</span>
                <strong>{stats.weekDone}/{stats.weekScheduled} · {formatPercent(stats.weekRate / 100)}</strong>
              </div>
            </div>
            <div className="habit-week-strip" aria-label="近七天打卡">
              {stats.last7.map((dateKey) => {
                const checked = checkinSet.has(dateKey) || (statsById.get(habit.id)?.doneToday === true && dateKey === todayKey)
                const scheduled = isScheduledOn(habit, dateKey)
                const allowed = isCheckinWindow(dateKey, todayKey)
                const weekday = WEEKDAY_NAMES[isoDay(dateKey)] ?? ''
                return (
                  <button
                    key={dateKey}
                    type="button"
                    className={`habit-day ${checked ? 'is-checked' : ''} ${scheduled ? 'is-scheduled' : ''} ${dateKey === todayKey ? 'is-today' : ''}`}
                    aria-label={`${dateKey} ${weekday}${checked ? '，已打卡' : '，未打卡'}`}
                    aria-pressed={checked}
                    disabled={!allowed || toggleMutation.isPending}
                    onClick={() => toggleMutation.mutate({ habitId: habit.id, date: dateKey })}
                  >
                    <span>{weekday.replace('周', '')}</span>
                    <strong>{Number(dateKey.slice(-2))}</strong>
                    <i aria-hidden="true">{checked ? <Check size={12} strokeWidth={3} /> : null}</i>
                  </button>
                )
              })}
            </div>
            <div className="habit-heat" aria-label="近 28 天打卡热力">
              {stats.last28.map((cell) => (
                <span
                  key={cell.dateKey}
                  className={`habit-heat-cell ${cell.checked ? 'is-checked' : ''} ${cell.scheduled ? 'is-scheduled' : ''}`}
                  title={`${formatDateShort(cell.dateKey)} · ${cell.checked ? '已打卡' : cell.scheduled ? '排期中，未打卡' : '休息日'}`}
                />
              ))}
            </div>
            <p className="habit-foot">
              {stats.scheduledToday
                ? stats.doneToday
                  ? '今天已经打过卡，做得不错。'
                  : '今天排到这个习惯，点一下「今天」就可以打卡。'
                : '今天不在重复日期里，想记录也可以直接点选。'}
            </p>
          </>
        ) : (
          <p className="habit-foot">归档于 {formatDateShort(habit.archivedAt ? new Date(habit.archivedAt).toISOString().slice(0, 10) : todayKey)}，打卡记录仍保留。</p>
        )}
      </li>
    )
  }

  const loading = habitsQuery.isLoading || checkinsQuery.isLoading
  const error = habitsQuery.isError || checkinsQuery.isError ? getErrorMessage(habitsQuery.error ?? checkinsQuery.error) : null

  return (
    <div className="page habit-page">
      <ActionSystemTabs active="/habits" />
      <header className="goal-head habit-head">
        <div className="goal-head-icon habit-head-icon" aria-hidden="true">
          <Sparkles size={28} strokeWidth={1.7} />
        </div>
        <div>
          <span className="eyebrow">行动系统 · Habits · 日常</span>
          <h1 className="page-title">习惯系统<span className="goal-title-en">Habits</span></h1>
          <p className="page-subtitle">把想长期坚持的小事排进一周，每天来打一个勾，让连续性被看见。</p>
        </div>
      </header>

      <section className="goal-overview habit-overview" aria-label="今日习惯概览">
        <div className="goal-overview-copy">
          <span className="eyebrow">今天的节奏</span>
          <p className="goal-overview-headline">
            {active.length === 0
              ? '先创建一个想坚持的小习惯。'
              : dueToday.length === 0
                ? '今天没有排期的习惯，按自己的节奏来。'
                : doneToday.length === dueToday.length
                  ? '今天排到的习惯都打卡了，辛苦了。'
                  : <>今天排到 <strong>{dueToday.length}</strong> 个习惯，已经完成 <strong>{doneToday.length}</strong> 个。</>}
          </p>
          <div className="goal-progress" role="progressbar" aria-label="今日习惯完成进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={dueToday.length === 0 ? 0 : Math.round((doneToday.length / dueToday.length) * 100)}>
            <span style={{ width: `${dueToday.length === 0 ? 0 : Math.round((doneToday.length / dueToday.length) * 100)}%` }} />
          </div>
        </div>
        <div className="goal-overview-stats">
          <div className="goal-mini-stat"><span>进行中</span><strong>{active.length}</strong></div>
          <div className="goal-mini-stat"><span>今日完成</span><strong>{doneToday.length}/{dueToday.length}</strong></div>
          <div className="goal-mini-stat"><span>最长连续</span><strong>{bestCurrent} 天</strong></div>
        </div>
      </section>

      <section className="panel habit-add-panel" aria-labelledby="habit-add-title">
        <div className="panel-head">
          <div>
            <span className="eyebrow">新建习惯</span>
            <h2 id="habit-add-title" className="panel-title">想坚持的一件小事</h2>
          </div>
          <Plus size={19} className="panel-head-icon" aria-hidden="true" />
        </div>
        <form className="habit-add-form" onSubmit={(event) => void handleCreate(event)} noValidate>
          <HabitFields
            idPrefix="habit-new"
            name={name}
            color={color}
            icon={icon}
            weekdays={weekdays}
            disabled={creating}
            onName={setName}
            onColor={setColor}
            onIcon={setIcon}
            onWeekdays={setWeekdays}
          />
          {createError ? (
            <p className="field-error" role="alert"><TriangleAlert size={14} aria-hidden="true" />{createError}</p>
          ) : null}
          <div className="habit-add-actions">
            <button type="submit" className="btn btn-primary" disabled={creating}>
              <Plus size={16} aria-hidden="true" />{creating ? '创建中…' : '创建习惯'}
            </button>
            <span className="habit-add-hint">打卡窗口：今天与过去 7 天，不能给未来提前打卡。</span>
          </div>
        </form>
      </section>

      {loading ? (
        <div className="habit-grid" aria-busy="true">
          <div className="skeleton skeleton-goal" />
          <div className="skeleton skeleton-goal" />
        </div>
      ) : error ? (
        <div className="panel empty-panel">
          <EmptyState icon={RefreshCcw} title="习惯列表暂时没加载出来" description={error} action={<button type="button" className="btn btn-soft" onClick={() => { void habitsQuery.refetch(); void checkinsQuery.refetch() }}><RefreshCcw size={15} aria-hidden="true" />重新加载</button>} />
        </div>
      ) : active.length === 0 ? (
        <div className="panel empty-panel">
          <EmptyState icon={Sparkles} title="还没有习惯" description="在上面的表单里写下一件想坚持的小事，选好重复的日子，就可以开始了。" compact />
        </div>
      ) : (
        <ul className="habit-grid">{active.map((habit) => renderHabit(habit, false))}</ul>
      )}

      {archived.length > 0 ? (
        <section className="habit-archived-section" aria-labelledby="habit-archived-title">
          <div className="goal-section-head">
            <h2 id="habit-archived-title" className="section-title">已归档<span className="count-badge">{archived.length}</span></h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowArchived((value) => !value)} aria-expanded={showArchived}>
              {showArchived ? '收起' : '展开'}
            </button>
          </div>
          {showArchived ? <ul className="habit-grid">{archived.map((habit) => renderHabit(habit, true))}</ul> : null}
        </section>
      ) : null}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除这个习惯？"
        description={deleteTarget ? `将删除「${deleteTarget.name}」以及它的全部打卡记录。删除后无法恢复，确定不再保留它了吗？` : ''}
        confirmLabel="确认删除"
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => { if (!deleting) setDeleteTarget(null) }}
      />
    </div>
  )
}
