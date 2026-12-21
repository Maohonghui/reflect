import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BellRing,
  Clock3,
  Database,
  Info,
  RefreshCcw,
  Rocket,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  Volume2
} from 'lucide-react'
import type { UpdatePrefsInput } from '@shared/contracts'
import type { DesktopPrefs } from '@shared/types'
import { AiSettingsForm } from '../components/AiSettingsForm'
import { useToast } from '../components/Toast'
import { getErrorMessage, unwrap } from '../lib/api'

const REMINDER_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

function isValidReminderTime(value: string): boolean {
  return REMINDER_TIME_PATTERN.test(value)
}

interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
  busy?: boolean
}

function Switch({ checked, onChange, label, disabled = false, busy = false }: SwitchProps): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy || undefined}
      className={`switch ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
      disabled={disabled || busy}
    >
      <span className="switch-thumb" aria-hidden="true" />
    </button>
  )
}

interface SettingRowProps {
  icon?: ReactNode
  title: string
  description: ReactNode
  control: ReactNode
  dimmed?: boolean
}

function SettingRow({ icon, title, description, control, dimmed = false }: SettingRowProps): React.JSX.Element {
  return (
    <div className={`setting-row ${dimmed ? 'is-dimmed' : ''}`}>
      {icon ? (
        <span className="setting-row-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <div className="setting-row-copy">
        <span className="setting-row-title">{title}</span>
        <span className="setting-row-desc">{description}</span>
      </div>
      <div className="setting-row-control">{control}</div>
    </div>
  )
}

function platformLabel(platform: string): string {
  if (platform === 'win32') return 'Windows'
  if (platform === 'darwin') return 'macOS'
  if (platform === 'linux') return 'Linux'
  return platform
}

export function SettingsPage(): React.JSX.Element {
  const queryClient = useQueryClient()
  const { toast } = useToast()

  const prefsQuery = useQuery({
    queryKey: ['prefs'],
    queryFn: async () => unwrap(window.reflect.prefs.get())
  })
  const infoQuery = useQuery({
    queryKey: ['app', 'info'],
    queryFn: async () => unwrap(window.reflect.app.info()),
    staleTime: Infinity
  })
  const prefs = prefsQuery.data

  const [timeDraft, setTimeDraft] = useState('')
  const [timeError, setTimeError] = useState<string | null>(null)
  const [savingTime, setSavingTime] = useState(false)

  useEffect(() => {
    if (prefs) setTimeDraft(prefs.reminderTime)
  }, [prefs?.reminderTime])

  const updatePrefs = useMutation({
    mutationFn: (input: UpdatePrefsInput) => unwrap(window.reflect.prefs.update(input)),
    onSuccess: (updated) => {
      queryClient.setQueryData<DesktopPrefs>(['prefs'], updated)
      toast('设置已保存。')
    },
    onError: (error) => {
      toast(getErrorMessage(error), 'error')
    }
  })

  const applyPrefs = (input: UpdatePrefsInput): void => {
    if (updatePrefs.isPending) return
    updatePrefs.mutate(input)
  }

  const handleSaveTime = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (savingTime || !prefs) return
    setTimeError(null)
    const value = timeDraft.trim()
    if (!isValidReminderTime(value)) {
      setTimeError('请使用 24 小时制填写，例如 21:30。')
      return
    }
    if (value === prefs.reminderTime) {
      toast('提醒时间没有变化。', 'info')
      return
    }
    setSavingTime(true)
    try {
      const updated = await unwrap(window.reflect.prefs.update({ reminderTime: value }))
      queryClient.setQueryData<DesktopPrefs>(['prefs'], updated)
      toast(`每日提醒时间已改为 ${updated.reminderTime}。`)
    } catch (error) {
      setTimeError(getErrorMessage(error))
    } finally {
      setSavingTime(false)
    }
  }

  const busy = updatePrefs.isPending
  const timeChanged = prefs ? timeDraft.trim() !== prefs.reminderTime : false

  let prefsPanel: React.JSX.Element
  if (prefsQuery.isLoading) {
    prefsPanel = (
      <section className="panel settings-panel" aria-busy="true" aria-label="正在加载桌面偏好">
        <div className="skeleton skeleton-line skeleton-line-short" />
        <div className="skeleton skeleton-input" />
        <div className="skeleton skeleton-input" />
      </section>
    )
  } else if (prefsQuery.isError || !prefs) {
    prefsPanel = (
      <section className="panel settings-panel">
        <div className="form-error" role="alert">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>{getErrorMessage(prefsQuery.error ?? new Error('没有读取到桌面设置。'))}</span>
          <button type="button" className="btn btn-soft btn-xs" onClick={() => void prefsQuery.refetch()}>
            <RefreshCcw size={13} aria-hidden="true" />
            重试
          </button>
        </div>
      </section>
    )
  } else {
    prefsPanel = (
      <>
        <section className="panel settings-panel" aria-labelledby="settings-reminder-title">
          <div className="panel-head">
            <div>
              <span className="eyebrow">每日回望</span>
              <h2 id="settings-reminder-title" className="panel-title">
                在一天快结束时，轻轻问一句
              </h2>
            </div>
            <BellRing size={19} className="panel-head-icon" aria-hidden="true" />
          </div>
          <div className="settings-rows">
            <SettingRow
              icon={<BellRing size={18} />}
              title="每日提醒"
              description="到设定时间后弹出回望提醒，可以随手记下一段时间，也可以稍后 10 分钟再提醒。应用运行时生效。"
              control={
                <Switch
                  checked={prefs.reminderEnabled}
                  onChange={(checked) => applyPrefs({ reminderEnabled: checked })}
                  label="每日提醒"
                  busy={busy}
                />
              }
            />
            <div className={`setting-subrow ${prefs.reminderEnabled ? '' : 'is-dimmed'}`}>
              <div className="setting-subrow-copy">
                <span className="setting-row-icon setting-row-icon-soft" aria-hidden="true">
                  <Clock3 size={18} />
                </span>
                <div className="setting-row-copy">
                  <span className="setting-row-title">提醒时间</span>
                  <span className="setting-row-desc">24 小时制，选一个你通常能停下来几分钟的时刻。</span>
                </div>
              </div>
              <form className="reminder-time-form" onSubmit={(event) => void handleSaveTime(event)} noValidate>
                <label className="sr-only" htmlFor="settings-reminder-time">
                  每日提醒时间
                </label>
                <input
                  id="settings-reminder-time"
                  className="input reminder-time-input"
                  type="time"
                  value={timeDraft}
                  onChange={(event) => {
                    setTimeDraft(event.target.value)
                    setTimeError(null)
                  }}
                  disabled={!prefs.reminderEnabled || busy || savingTime}
                  aria-invalid={timeError !== null}
                  aria-describedby={timeError ? 'settings-reminder-time-error' : undefined}
                />
                <button
                  type="submit"
                  className="btn btn-soft btn-sm"
                  disabled={!prefs.reminderEnabled || busy || savingTime || !timeChanged}
                >
                  {savingTime ? '保存中…' : '保存时间'}
                </button>
              </form>
              {timeError ? (
                <p id="settings-reminder-time-error" className="field-error settings-time-error" role="alert">
                  <TriangleAlert size={14} aria-hidden="true" />
                  {timeError}
                </p>
              ) : null}
            </div>
            <SettingRow
              icon={<Volume2 size={18} />}
              title="提醒提示音"
              description="提醒弹出时播放一声轻柔的提示音。"
              dimmed={!prefs.reminderEnabled}
              control={
                <Switch
                  checked={prefs.soundEnabled}
                  onChange={(checked) => applyPrefs({ soundEnabled: checked })}
                  label="提醒提示音"
                  disabled={!prefs.reminderEnabled}
                  busy={busy}
                />
              }
            />
          </div>
        </section>

        <section className="panel settings-panel" aria-labelledby="settings-startup-title">
          <div className="panel-head">
            <div>
              <span className="eyebrow">桌面偏好</span>
              <h2 id="settings-startup-title" className="panel-title">
                启动与常驻
              </h2>
            </div>
            <Rocket size={19} className="panel-head-icon" aria-hidden="true" />
          </div>
          <div className="settings-rows">
            <SettingRow
              icon={<Rocket size={18} />}
              title="开机自动启动 Reflect"
              description="登录电脑后自动在后台打开 Reflect，到点就不会错过每日回望。"
              control={
                <Switch
                  checked={prefs.autoLaunch}
                  onChange={(checked) => applyPrefs({ autoLaunch: checked })}
                  label="开机自动启动 Reflect"
                  busy={busy}
                />
              }
            />
          </div>
          {prefs.autoLaunch && !prefs.loginItemEnabled ? (
            <div className="ai-warning settings-note" role="status">
              <Info size={15} aria-hidden="true" />
              <span>
                已保存开机启动偏好，但系统还没有登记这项启动项。可能需要在系统的「启动应用」设置中允许 Reflect，或稍后再试着切换一次。
              </span>
            </div>
          ) : null}
          <p className="settings-footnote">
            点击窗口右上角的关闭按钮时，Reflect 会留在系统托盘继续提醒；需要彻底退出时，请右键点击托盘图标选择「退出 Reflect」。
          </p>
        </section>
      </>
    )
  }

  return (
    <div className="page settings-page">
      <header className="page-head">
        <div>
          <span className="eyebrow">偏好 · Settings</span>
          <h1 className="page-title">设置</h1>
          <p className="page-subtitle">把 Reflect 调整成适合你的节奏。所有偏好都会自动保存在本机。</p>
        </div>
      </header>

      <div className="settings-layout">
        <div className="settings-main">{prefsPanel}</div>
        <aside className="settings-aside">
          <section className="panel settings-ai-panel" aria-labelledby="settings-ai-title">
            <div className="panel-head">
              <div>
                <span className="eyebrow">AI 复盘</span>
                <h2 id="settings-ai-title" className="panel-title">
                  DeepSeek 连接
                </h2>
              </div>
              <Sparkles size={19} className="panel-head-icon" aria-hidden="true" />
            </div>
            <AiSettingsForm />
          </section>

          <section className="panel settings-about" aria-labelledby="settings-about-title">
            <div className="panel-head">
              <div>
                <span className="eyebrow">关于</span>
                <h2 id="settings-about-title" className="panel-title">
                  Reflect
                </h2>
              </div>
              <ShieldCheck size={19} className="panel-head-icon" aria-hidden="true" />
            </div>
            <ul className="about-list">
              <li>
                <span className="about-icon" aria-hidden="true">
                  <Database size={16} />
                </span>
                <div>
                  <strong>数据留在本机</strong>
                  <p>时间记录、词条和 Todo / Task / Insight 任务保存在这台电脑上。</p>
                </div>
              </li>
              <li>
                <span className="about-icon" aria-hidden="true">
                  <Sparkles size={16} />
                </span>
                <div>
                  <strong>只在你主动复盘时联网</strong>
                  <p>
                    生成 AI 复盘时，仅将所选区间的统计快照发送给你配置的 DeepSeek
                    接口。单条备注不会上传；任务仅在勾选后以标题、目标日期和完成状态参与分析。
                  </p>
                </div>
              </li>
            </ul>
            <div className="about-version">
              <span>Reflect {infoQuery.data ? `v${infoQuery.data.version}` : ''}</span>
              {infoQuery.data ? <span>{platformLabel(infoQuery.data.platform)} 桌面版</span> : null}
            </div>
          </section>
        </aside>
      </div>
    </div>
  )
}
