import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { BellRing, Feather, PenLine, Timer } from 'lucide-react'
import type { ReminderEvent } from '@shared/types'
import { getErrorMessage, unwrap } from '../lib/api'
import { playChime } from '../lib/sound'
import { Modal } from './Modal'
import { useToast } from './Toast'

/**
 * Listens for reminder events from the main process and presents Reflect's
 * gentle end-of-day check-in. Mounted inside the router so actions can navigate.
 */
export function ReminderProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const navigate = useNavigate()
  const { toast } = useToast()
  const [reminder, setReminder] = useState<ReminderEvent | null>(null)
  const [snoozing, setSnoozing] = useState(false)
  const [snoozeError, setSnoozeError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const unsubscribe = window.reflect.app.onReminder((event) => {
      if (!active) return
      setReminder(event)
      setSnoozeError(null)
      if (event.soundEnabled) void playChime()
    })

    // Give the first paint a beat to settle, then tell main we can receive
    // any reminder that fired while the window was hidden or not yet ready.
    const readyTimer = window.setTimeout(() => {
      void window.reflect.app.rendererReady().catch(() => undefined)
    }, 250)

    return () => {
      active = false
      window.clearTimeout(readyTimer)
      unsubscribe()
    }
  }, [])

  const openRecord = (reflect: boolean): void => {
    setReminder(null)
    navigate(reflect ? '/time?new=1&reflect=1' : '/time?new=1')
  }

  const handleSnooze = async (): Promise<void> => {
    setSnoozing(true)
    setSnoozeError(null)
    try {
      const result = await unwrap(window.reflect.prefs.snooze(10))
      setReminder(null)
      if (result.scheduled) {
        toast('好的，10 分钟后再提醒你。', 'info')
      } else {
        toast('每日提醒已在设置中关闭，这次就不打扰了。', 'info')
      }
    } catch (error) {
      setSnoozeError(getErrorMessage(error))
    } finally {
      setSnoozing(false)
    }
  }

  const isSnooze = reminder?.kind === 'snooze'

  return (
    <>
      {children}
      {reminder ? (
        <Modal
          title={isSnooze ? '再轻轻问一次：今天过得怎么样？' : '今天过得怎么样？'}
          eyebrow={isSnooze ? '稍后提醒' : `每日回望 · ${reminder.scheduledTime}`}
          onClose={() => setReminder(null)}
          size="md"
          busy={snoozing}
          icon={<BellRing size={24} aria-hidden="true" />}
          footer={
            <>
              <button
                type="button"
                className="btn btn-ghost reminder-snooze"
                onClick={() => void handleSnooze()}
                disabled={snoozing}
              >
                <Timer size={16} aria-hidden="true" />
                {snoozing ? '稍后提醒设置中…' : '稍后 10 分钟'}
              </button>
              <div className="reminder-foot-right">
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={() => openRecord(true)}
                  disabled={snoozing}
                >
                  <Feather size={16} aria-hidden="true" />
                  写一句反思
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => openRecord(false)}
                  disabled={snoozing}
                  data-autofocus=""
                >
                  <PenLine size={16} aria-hidden="true" />
                  开始记录
                </button>
              </div>
            </>
          }
        >
          <div className="reminder-body">
            <p className="reminder-lead">
              {isSnooze
                ? '十分钟过去了。花一分钟，把今天的时间记下来，也和自己说句话。'
                : '一天快结束了。花一分钟，把今天的时间记下来，也和自己说句话。'}
            </p>
            <blockquote className="reminder-quote">
              “日子不是用来被填满的，而是用来被看见的。”
            </blockquote>
            {snoozeError ? (
              <p className="field-error" role="alert">
                {snoozeError}
              </p>
            ) : null}
            <button
              type="button"
              className="text-btn reminder-skip"
              onClick={() => setReminder(null)}
              disabled={snoozing}
            >
              今天先跳过，关闭
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  )
}
