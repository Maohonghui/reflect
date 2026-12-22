import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookOpen,
  CalendarClock,
  Check,
  Copy,
  Eye,
  FileText,
  History,
  Lightbulb,
  Loader2,
  MessageCircle,
  Quote,
  RefreshCcw,
  Settings2,
  Sparkles,
  Target,
  Trash2,
  TriangleAlert
} from 'lucide-react'
import { LOCAL_REPORT_MODEL } from '@shared/constants'
import { isValidDateKey } from '@shared/date'
import type { AiReport, AiReportSummary } from '@shared/types'
import { AiSettingsForm } from '../components/AiSettingsForm'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { EmptyState } from '../components/EmptyState'
import { InsightChat } from '../components/InsightChat'
import { PeriodPicker, usePeriodSelection } from '../components/PeriodPicker'
import { useToast } from '../components/Toast'
import { useTodayKey } from '../hooks/useTodayKey'
import { getErrorMessage, isApiError, unwrap } from '../lib/api'
import { isMobileRuntime } from '../lib/mobile-api'
import {
  formatDateInput,
  formatDateRange,
  formatDateRangeCompact,
  formatDateShort,
  formatDateTime,
  formatHours,
  formatPercent
} from '../lib/format'

function formatReportText(report: AiReport): string {
  const lines: string[] = [
    `Reflect · AI 复盘`,
    `${formatDateRange(report.startDate, report.endDate)}`,
    `模型：${report.model} · 生成于 ${formatDateTime(report.createdAt)}`,
    '',
    report.content.summary,
    '',
    '【观察】'
  ]
  report.content.observations.forEach((item, index) => {
    lines.push(`${index + 1}. ${item.title}`, item.detail, `数据依据：${item.evidence}`, '')
  })
  lines.push('【可以试试的小建议】')
  report.content.suggestions.forEach((item, index) => {
    lines.push(`${index + 1}. ${item.title}`, `行动：${item.action}`, `为什么：${item.reason}`, '')
  })
  lines.push('【留给自己的问题】', report.content.reflectionQuestion)
  return lines.join('\n')
}

function fallbackCopy(text: string): boolean {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '-1000px'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.focus()
  textarea.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(textarea)
  return ok
}

export function AiPage(): React.JSX.Element {
  const isMobile = isMobileRuntime()
  const todayKey = useTodayKey()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  const rawStart = searchParams.get('startDate')
  const rawEnd = searchParams.get('endDate')
  const urlRange =
    rawStart && rawEnd && isValidDateKey(rawStart) && isValidDateKey(rawEnd) && rawStart <= rawEnd
      ? { startDate: rawStart, endDate: rawEnd }
      : null
  const initialSelection = useMemo(
    () => (urlRange ? { preset: 'custom' as const, ...urlRange } : undefined),
    // The URL range only seeds the first render; period changes are owned by the hook afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const selection = usePeriodSelection(todayKey, initialSelection)
  const activeQuery = selection.query

  const [showSettings, setShowSettings] = useState(false)
  const [view, setView] = useState<'report' | 'chat'>('report')
  const [includeCommitments, setIncludeCommitments] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [generatingLocal, setGeneratingLocal] = useState(false)
  const busy = generating || generatingLocal
  const [generateError, setGenerateError] = useState<string | null>(null)
  const [activeReport, setActiveReport] = useState<AiReport | null>(null)
  const [loadingReportId, setLoadingReportId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string
    startDate: string
    endDate: string
  } | null>(null)
  const [deleting, setDeleting] = useState(false)

  const interactedRef = useRef(false)
  const autoSelectedRef = useRef(false)

  const settingsQuery = useQuery({
    queryKey: ['ai', 'settings'],
    queryFn: async () => unwrap(window.reflect.ai.getSettings())
  })
  const settings = settingsQuery.data
  const configured = settings?.configured === true

  const reportsQuery = useQuery({
    queryKey: ['ai', 'reports'],
    queryFn: async () => unwrap(window.reflect.ai.listReports(30))
  })

  const syncSelectionToRange = (startDate: string, endDate: string): void => {
    if (selection.preset !== 'custom') selection.choosePreset('custom')
    selection.setCustomStart(startDate)
    selection.setCustomEnd(endDate)
  }

  const openReport = async (id: string, syncRange = true): Promise<void> => {
    if (loadingReportId) return
    setLoadingReportId(id)
    setGenerateError(null)
    try {
      const report = await unwrap(window.reflect.ai.getReport(id))
      setActiveReport(report)
      setCopied(false)
      if (syncRange) syncSelectionToRange(report.startDate, report.endDate)
    } catch (error) {
      toast(getErrorMessage(error), 'error')
    } finally {
      setLoadingReportId(null)
    }
  }

  useEffect(() => {
    if (autoSelectedRef.current || reportsQuery.data === undefined) return
    autoSelectedRef.current = true
    if (urlRange || interactedRef.current || generating) return
    const latest = reportsQuery.data[0]
    if (latest) void openReport(latest.id)
    // Only react to the first history load; user actions and URL-provided ranges win.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportsQuery.data])

  // The picker uses a wrapped selection so any range change counts as an explicit user action.
  const pickerSelection = useMemo(
    () => ({
      ...selection,
      choosePreset: (preset: typeof selection.preset) => {
        interactedRef.current = true
        setGenerateError(null)
        selection.choosePreset(preset)
      },
      setCustomStart: (value: string) => {
        interactedRef.current = true
        selection.setCustomStart(value)
      },
      setCustomEnd: (value: string) => {
        interactedRef.current = true
        selection.setCustomEnd(value)
      }
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selection.preset, selection.startDate, selection.endDate, selection.query, selection.label]
  )

  const handleGenerate = async (): Promise<void> => {
    if (!activeQuery || busy || !configured) return
    interactedRef.current = true
    setGenerating(true)
    setGenerateError(null)
    try {
      const report = await unwrap(
        window.reflect.ai.generateReport({
          startDate: activeQuery.startDate,
          endDate: activeQuery.endDate,
          includeCommitments
        })
      )
      setActiveReport(report)
      setCopied(false)
      await queryClient.invalidateQueries({ queryKey: ['ai', 'reports'] })
      toast('AI 复盘已生成。')
    } catch (error) {
      setGenerateError(getErrorMessage(error))
      if (isApiError(error, 'AI_NOT_CONFIGURED') || isApiError(error, 'AI_AUTH')) {
        setShowSettings(true)
      }
    } finally {
      setGenerating(false)
    }
  }

  const handleGenerateLocal = async (): Promise<void> => {
    if (!activeQuery || busy) return
    interactedRef.current = true
    setGeneratingLocal(true)
    setGenerateError(null)
    try {
      const report = await unwrap(
        window.reflect.ai.generateLocalReport({
          startDate: activeQuery.startDate,
          endDate: activeQuery.endDate,
          includeCommitments
        })
      )
      setActiveReport(report)
      setCopied(false)
      await queryClient.invalidateQueries({ queryKey: ['ai', 'reports'] })
      toast('本地周报已生成，没有联网。')
    } catch (error) {
      setGenerateError(getErrorMessage(error))
    } finally {
      setGeneratingLocal(false)
    }
  }

  const handleDeleteReport = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await unwrap(window.reflect.ai.removeReport(deleteTarget.id))
      if (activeReport?.id === deleteTarget.id) setActiveReport(null)
      await queryClient.invalidateQueries({ queryKey: ['ai', 'reports'] })
      setDeleteTarget(null)
      toast('这份复盘已删除。')
    } catch (error) {
      toast(getErrorMessage(error), 'error')
    } finally {
      setDeleting(false)
    }
  }

  const handleCopy = async (): Promise<void> => {
    if (!activeReport) return
    const text = formatReportText(activeReport)
    let ok = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
        ok = true
      }
    } catch {
      ok = false
    }
    if (!ok) ok = fallbackCopy(text)
    if (ok) {
      setCopied(true)
      toast('复盘文字已复制到剪贴板。')
      window.setTimeout(() => setCopied(false), 2400)
    } else {
      toast('没有复制成功，请手动选择文字复制。', 'error')
    }
  }

  const reportIsStale =
    activeReport !== null &&
    activeQuery !== null &&
    (activeReport.startDate !== activeQuery.startDate || activeReport.endDate !== activeQuery.endDate)

  let reportArea: React.JSX.Element
  if (generating) {
    reportArea = (
      <div className="panel ai-generating" role="status" aria-live="polite">
        <div className="ai-generating-orbit" aria-hidden="true">
          <span className="orbit-ring orbit-ring-one" />
          <span className="orbit-ring orbit-ring-two" />
          <span className="orbit-core">
            <Sparkles size={24} />
          </span>
        </div>
        <h2>DeepSeek 正在认真读你的时间…</h2>
        <p>正在整理时间占比、日常节奏，再想想有哪些小而具体的建议可以试试。</p>
        <div className="ai-generating-steps" aria-hidden="true">
          <span>汇总时间</span>
          <i />
          <span>寻找线索</span>
          <i />
          <span>写下建议</span>
        </div>
      </div>
    )
  } else if (loadingReportId && !activeReport) {
    reportArea = (
      <div className="panel report-loading" aria-busy="true" aria-label="正在读取复盘">
        <div className="skeleton skeleton-line skeleton-line-short" />
        <div className="skeleton skeleton-line skeleton-line-wide" />
        <div className="skeleton skeleton-line" />
        <div className="skeleton skeleton-line skeleton-line-wide" />
        <div className="skeleton skeleton-block" />
      </div>
    )
  } else if (activeReport) {
    const content = activeReport.content
    const isLocal = activeReport.model === LOCAL_REPORT_MODEL
    reportArea = (
      <article className="report-card" aria-labelledby="report-range-title">
        <header className="report-head">
          <div>
            <span className="eyebrow">
              {isLocal ? '本地周报 · 离线生成于' : 'AI 复盘 · 生成于'} {formatDateTime(activeReport.createdAt)}
            </span>
            <h2 id="report-range-title" className="report-range">
              {formatDateRange(activeReport.startDate, activeReport.endDate)}
            </h2>
          </div>
          <div className="report-meta-chips">
            <span className={`meta-chip ${isLocal ? 'meta-chip-local' : ''}`}>
              {isLocal ? (
                <BookOpen size={13} aria-hidden="true" />
              ) : (
                <Sparkles size={13} aria-hidden="true" />
              )}
              {isLocal ? '本地规则 · 未联网' : activeReport.model}
            </span>
            {activeReport.includeCommitments ? (
              <span className="meta-chip">
                <Target size={13} aria-hidden="true" />
                已参考任务
              </span>
            ) : null}
          </div>
        </header>

        <div className="report-snapshot-strip">
          <div>
            <span>已记录</span>
            <strong>{formatHours(activeReport.snapshot.recordedHours * 3_600_000)} 小时</strong>
          </div>
          <div>
            <span>已流逝</span>
            <strong>{formatHours(activeReport.snapshot.elapsedHours * 3_600_000)} 小时</strong>
          </div>
          <div>
            <span>覆盖率</span>
            <strong>{formatPercent(activeReport.snapshot.coverage)}</strong>
          </div>
          <div>
            <span>时间记录</span>
            <strong>{activeReport.snapshot.entryCount} 条</strong>
          </div>
        </div>

        <div className="report-summary">
          <span className="report-quote-mark" aria-hidden="true">
            “
          </span>
          <p>{content.summary}</p>
        </div>

        <section className="report-section" aria-labelledby="report-observations-title">
          <header className="report-section-head">
            <span className="report-section-index">01</span>
            <div>
              <span className="eyebrow">观察</span>
              <h3 id="report-observations-title">时间告诉了我们什么</h3>
            </div>
            <Eye size={19} className="report-section-icon" aria-hidden="true" />
          </header>
          <div className="observation-list">
            {content.observations.map((item, index) => (
              <article key={`${index}-${item.title}`} className="observation-card">
                <div className="observation-title-row">
                  <span className="observation-number">{String(index + 1).padStart(2, '0')}</span>
                  <h4>{item.title}</h4>
                </div>
                <p>{item.detail}</p>
                <div className="obs-evidence">
                  <Quote size={14} aria-hidden="true" />
                  <span>数据依据：{item.evidence}</span>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="report-section" aria-labelledby="report-suggestions-title">
          <header className="report-section-head">
            <span className="report-section-index">02</span>
            <div>
              <span className="eyebrow">建议</span>
              <h3 id="report-suggestions-title">接下来，可以试试</h3>
            </div>
            <Lightbulb size={19} className="report-section-icon" aria-hidden="true" />
          </header>
          <div className="suggestion-list">
            {content.suggestions.map((item, index) => (
              <article key={`${index}-${item.title}`} className="suggestion-card">
                <div className="suggestion-title-row">
                  <span className="suggestion-number">{index + 1}</span>
                  <h4>{item.title}</h4>
                </div>
                <p className="suggestion-action">{item.action}</p>
                <p className="suggestion-reason">
                  <span>为什么</span>
                  {item.reason}
                </p>
              </article>
            ))}
          </div>
        </section>

        <section className="reflection-question" aria-labelledby="report-question-title">
          <span className="reflection-icon" aria-hidden="true">
            <MessageCircle size={21} />
          </span>
          <div>
            <span id="report-question-title" className="eyebrow">
              留给自己的问题
            </span>
            <p>{content.reflectionQuestion}</p>
          </div>
        </section>

        <footer className="report-foot">
          <p>
            {isLocal
              ? '这份周报由本地规则根据时间统计离线生成，没有联网，也没有调用 DeepSeek，仅供参考。你的感受和判断，永远比数字更重要。'
              : '复盘由 AI 根据时间占比生成，仅供参考。你的感受和判断，永远比数字更重要。'}
          </p>
          <div className="report-foot-actions">
            <button type="button" className="btn btn-soft btn-sm" onClick={() => void handleCopy()}>
              {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              {copied ? '已复制' : '复制文字'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-danger-text"
              onClick={() =>
                setDeleteTarget({
                  id: activeReport.id,
                  startDate: activeReport.startDate,
                  endDate: activeReport.endDate
                })
              }
            >
              <Trash2 size={15} aria-hidden="true" />
              删除
            </button>
          </div>
        </footer>
      </article>
    )
  } else {
    reportArea = (
      <div className="panel empty-panel ai-empty-report">
        <EmptyState
          icon={BookOpen}
          title="写一份不用联网的周报"
          description={
            isMobile
              ? '选好时间范围，用「本地规则」生成一份离线周报：看时间占比、找节奏，再带走一两条可以马上开始的小建议。你也可以在手机设置里填入自己的 DeepSeek API Key，直接生成深入复盘；Key 由 Android 安全存储加密保存。'
              : '选好时间范围，先用「本地规则」生成一份离线周报：看时间占比、找节奏，再带走一两条可以马上开始的小建议。也可以展开 DeepSeek 设置，让 AI 换一个视角。'
          }
        />
      </div>
    )
  }

  let historyArea: React.JSX.Element
  if (reportsQuery.isLoading) {
    historyArea = (
      <div className="history-skeletons" aria-busy="true">
        <div className="skeleton skeleton-history" />
        <div className="skeleton skeleton-history" />
        <div className="skeleton skeleton-history" />
      </div>
    )
  } else if (reportsQuery.isError) {
    historyArea = (
      <div className="history-error">
        <p>{getErrorMessage(reportsQuery.error)}</p>
        <button type="button" className="btn btn-soft btn-sm" onClick={() => void reportsQuery.refetch()}>
          <RefreshCcw size={14} aria-hidden="true" />
          重试
        </button>
      </div>
    )
  } else {
    const reports: AiReportSummary[] = reportsQuery.data ?? []
    historyArea =
      reports.length === 0 ? (
        <div className="history-empty">
          <History size={22} aria-hidden="true" />
          <p>还没有历史复盘。</p>
          <span>生成过的复盘会保存在这里，随时可以回来重读。</span>
        </div>
      ) : (
        <ul className="history-list">
          {reports.map((item) => {
            const active = activeReport?.id === item.id
            return (
              <li key={item.id} className={`history-row ${active ? 'is-active' : ''}`}>
                <button
                  type="button"
                  className={`history-item ${active ? 'is-active' : ''}`}
                  onClick={() => void openReport(item.id)}
                  disabled={loadingReportId !== null || busy}
                  aria-current={active ? 'true' : undefined}
                >
                  <div className="history-item-top">
                    <strong>{formatDateRangeCompact(item.startDate, item.endDate)}</strong>
                    <span>
                      {loadingReportId === item.id ? (
                        '读取中…'
                      ) : (
                        formatDateShort(formatDateInput(item.createdAt))
                      )}
                    </span>
                  </div>
                  <p>{item.summary}</p>
                  <div className="history-item-meta">
                    <span>已记录 {formatHours(item.recordedHours * 3_600_000)} h</span>
                    <span>覆盖率 {formatPercent(item.coverage)}</span>
                    {item.includeCommitments ? <span>含任务</span> : null}
                    {item.model === LOCAL_REPORT_MODEL ? <span>本地 · 离线</span> : null}
                  </div>
                </button>
                <button
                  type="button"
                  className="history-delete"
                  aria-label={`删除 ${formatDateRangeCompact(item.startDate, item.endDate)} 的复盘`}
                  title="删除这份复盘"
                  onClick={() =>
                    setDeleteTarget({
                      id: item.id,
                      startDate: item.startDate,
                      endDate: item.endDate
                    })
                  }
                  disabled={deleting || busy}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </li>
            )
          })}
        </ul>
      )
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">复盘 · Reflection</span>
          <h1 className="page-title">AI 复盘</h1>
          <p className="page-subtitle">
            {view === 'chat'
              ? isMobile
                ? '带着真实的问题来，可以引用你的 Insight。还没配置 Key 时，本地规则助手会离线陪你梳理；配置 DeepSeek 后，手机会直接连接模型。'
                : '带着真实的问题来，可以引用你的 Insight。还没配置 Key 时由本地规则助手离线回复；配置 DeepSeek 后会自动切换为更自然的深入对话。'
              : isMobile
                ? '默认用本地规则离线生成周报；配置自己的 DeepSeek API Key 后，也可以直接在手机上做深入复盘。'
                : '默认用本地规则离线生成周报；想换一个更深入的视角时，再让 DeepSeek 读一读你的时间账本。'}
          </p>
        </div>
        {view === 'report' ? (
          <button
            type="button"
            className={`btn ${showSettings ? 'btn-primary' : 'btn-soft'}`}
            onClick={() => setShowSettings((value) => !value)}
            aria-expanded={showSettings}
          >
            <Settings2 size={16} aria-hidden="true" />
            {showSettings ? '收起 DeepSeek 设置' : configured ? 'DeepSeek 已连接 · 设置' : '配置 DeepSeek（可选）'}
          </button>
        ) : (
          <button type="button" className="btn btn-soft" onClick={() => setView('report')}>
            <FileText size={16} aria-hidden="true" />
            返回复盘报告
          </button>
        )}
      </header>

      <div className="ai-section-tabs" role="tablist" aria-label="AI 功能">
        <button type="button" role="tab" aria-selected={view === 'report'} className={`ai-section-tab ${view === 'report' ? 'is-active' : ''}`} onClick={() => setView('report')}>
          <FileText size={16} aria-hidden="true" />
          <span><strong>复盘报告</strong><small>看数据 · 本地周报 / DeepSeek 深度复盘</small></span>
        </button>
        <button type="button" role="tab" aria-selected={view === 'chat'} className={`ai-section-tab ${view === 'chat' ? 'is-active' : ''}`} onClick={() => setView('chat')}>
          <MessageCircle size={16} aria-hidden="true" />
          <span><strong>Insight 对话</strong><small>聊困惑 · 可引用长期方向 · 支持追问与重新生成</small></span>
        </button>
      </div>

      {view === 'chat' ? (
        <InsightChat
          configured={configured}
          isMobile={isMobile}
          onConfigure={() => {
            setShowSettings(true)
            setView('report')
          }}
        />
      ) : (
        <>
      {showSettings ? (
        <section className="panel ai-setup-panel" aria-labelledby="ai-setup-title">
          <div className="panel-head">
            <div>
              <span className="eyebrow">可选的联网能力</span>
              <h2 id="ai-setup-title" className="panel-title">
                DeepSeek 连接设置
              </h2>
            </div>
            <Sparkles size={19} className="panel-head-icon" aria-hidden="true" />
          </div>
          {settingsQuery.isLoading ? (
            <div aria-busy="true">
              <div className="skeleton skeleton-line skeleton-line-short" />
              <div className="skeleton skeleton-input" />
            </div>
          ) : (
            <AiSettingsForm />
          )}
        </section>
      ) : null}

      <PeriodPicker selection={pickerSelection} />

      <section className="panel ai-generate-panel" aria-labelledby="ai-generate-title">
        <div className="ai-generate-copy">
          <span className="eyebrow">生成复盘</span>
          <h2 id="ai-generate-title" className="panel-title">
            {selection.label} · {selection.rangeLabel}
          </h2>
          <p>
            两种方式都只读取汇总占比、每天各类活动的时长和记录覆盖率，不会读取单条备注原文。本地规则全程不联网。
          </p>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={includeCommitments}
              onChange={(event) => setIncludeCommitments(event.target.checked)}
              disabled={busy}
            />
            <span>同时参考我的 Todo / Task / Insight 任务标题、目标日期和完成状态（不含详细说明）</span>
          </label>
        </div>
        <div className="ai-mode-grid">
          <article className="ai-option-card ai-option-local">
            <div className="ai-option-head">
              <span className="ai-option-icon" aria-hidden="true">
                <BookOpen size={19} />
              </span>
              <div>
                <h3>本地规则周报</h3>
                <span className="ai-option-tag">离线 · 无需 API Key · 数据不出本机</span>
              </div>
            </div>
            <p>按时间占比、覆盖率和未完成目标，生成观察、可执行的小建议与一个自问。立即完成，结果保存在本机。</p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleGenerateLocal()}
              disabled={!activeQuery || busy}
            >
              {generatingLocal ? (
                <Loader2 size={17} className="spin" aria-hidden="true" />
              ) : (
                <FileText size={17} aria-hidden="true" />
              )}
              {generatingLocal ? '正在生成…' : activeReport?.model === LOCAL_REPORT_MODEL ? '重新生成本地周报' : '生成本地周报'}
            </button>
          </article>
          <article className="ai-option-card">
            <div className="ai-option-head">
              <span className="ai-option-icon" aria-hidden="true">
                <Sparkles size={19} />
              </span>
              <div>
                <h3>DeepSeek 深入复盘</h3>
                <span className="ai-option-tag">
                  {configured ? `已连接 · ${settings?.model ?? 'deepseek-chat'}` : '需要自己的 API Key · 仅发送统计快照'}
                </span>
              </div>
            </div>
            <p>把同一份统计快照交给 DeepSeek，让模型用更自然、更个性化的语言写观察与建议，通常需要十几秒。</p>
            {configured ? (
              <button
                type="button"
                className="btn btn-soft"
                onClick={() => void handleGenerate()}
                disabled={!activeQuery || busy}
              >
                {generating ? (
                  <Loader2 size={17} className="spin" aria-hidden="true" />
                ) : (
                  <Sparkles size={17} aria-hidden="true" />
                )}
                {generating ? '正在复盘…' : '用 DeepSeek 复盘'}
              </button>
            ) : (
              <button type="button" className="btn btn-soft" onClick={() => setShowSettings(true)}>
                <Settings2 size={17} aria-hidden="true" />
                配置 DeepSeek
              </button>
            )}
          </article>
        </div>
      </section>

      {generateError ? (
        <div className="form-error ai-generate-error" role="alert">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>{generateError}</span>
        </div>
      ) : null}

      {reportIsStale && activeReport ? (
        <div className="stale-notice" role="status">
          <CalendarClock size={16} aria-hidden="true" />
          <span>
            下面展示的是 {formatDateRangeCompact(activeReport.startDate, activeReport.endDate)} 的复盘；上方已切换为{' '}
            {selection.rangeLabel}。点击「重新生成复盘」即可分析新的时间段。
          </span>
        </div>
      ) : null}

      <div className="ai-workspace">
        <div className="ai-main">{reportArea}</div>
        <aside className="ai-history" aria-labelledby="ai-history-title">
          <div className="ai-history-head">
            <div>
              <span className="eyebrow">回看</span>
              <h2 id="ai-history-title" className="aside-title">
                历史复盘
              </h2>
            </div>
            <History size={18} aria-hidden="true" />
          </div>
          {historyArea}
        </aside>
      </div>
      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除这份复盘？"
        description={
          deleteTarget
            ? `将删除 ${formatDateRange(deleteTarget.startDate, deleteTarget.endDate)} 的复盘报告。只删除这一份报告，不会影响时间记录和目标任务；删除后无法恢复。`
            : ''
        }
        confirmLabel="确认删除"
        loading={deleting}
        onConfirm={() => void handleDeleteReport()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null)
        }}
      />
        </>
      )}
    </div>
  )
}
