import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bot,
  CalendarClock,
  Check,
  ChevronRight,
  Compass,
  Copy,
  History,
  Lightbulb,
  ListTodo,
  Loader2,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCcw,
  RotateCcw,
  Send,
  Settings2,
  Square,
  Trash2,
  TriangleAlert,
  User,
  X
} from 'lucide-react'
import { LIMITS } from '@shared/constants'
import type {
  AiChatMessage,
  AiChatReply,
  AiConversation,
  AiConversationDetail,
  AiConversationSummary,
  Commitment
} from '@shared/types'
import { ConfirmDialog } from './ConfirmDialog'
import { CommitmentDraftModal, type DraftHorizon } from './CommitmentDraftModal'
import { MarkdownLite } from './MarkdownLite'
import { useToast } from './Toast'
import { getErrorMessage, unwrap } from '../lib/api'
import { formatDateTime } from '../lib/format'

const SUGGESTIONS = [
  '我最近有点迷茫，怎样找到真正重要的方向？',
  '我想把一个长期目标落到这周的下一步。',
  '我同时在几件事之间纠结，怎么取舍？',
  '我总是想得多做得少，可以从哪里开始？'
]

function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `chat-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function localModelLabel(model: string | null | undefined): boolean {
  return !model || model === '本地规则' || model === '本地规则助手'
}

function suggestionTitle(text: string): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s>#*\-+\d.、)）]+/, '').replace(/[*_`~]/g, '').trim())
    .find(Boolean)
  return (firstLine ?? '来自复盘的一条建议').slice(0, LIMITS.commitmentTitle)
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.top = '-1000px'
    area.setAttribute('readonly', '')
    document.body.appendChild(area)
    area.select()
    let ok = false
    try { ok = document.execCommand('copy') } catch { ok = false }
    document.body.removeChild(area)
    return ok
  }
}

interface InsightChatProps {
  configured: boolean
  isMobile: boolean
  onConfigure: () => void
}

type DeleteTarget =
  | { kind: 'conversation'; id: string; title: string }
  | { kind: 'message'; id: string; title: string }

export function InsightChat({ configured, isMobile, onConfigure }: InsightChatProps): React.JSX.Element {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [activeId, setActiveId] = useState<string | null>(null)
  const [detail, setDetail] = useState<AiConversationDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [input, setInput] = useState('')
  const [selectedContext, setSelectedContext] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [streamingText, setStreamingText] = useState('')
  const [pendingUser, setPendingUser] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [renameId, setRenameId] = useState<string | null>(null)
  const [renameTitle, setRenameTitle] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  const [draftTarget, setDraftTarget] = useState<{ horizon: DraftHorizon; title: string; details: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const requestIdRef = useRef<string | null>(null)
  const messageEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const conversationsQuery = useQuery({
    queryKey: ['ai', 'conversations'],
    queryFn: async () => unwrap(window.reflect.ai.listConversations()),
    staleTime: 0
  })
  const insightsQuery = useQuery({
    queryKey: ['commitments', 'insight'],
    queryFn: async () => unwrap(window.reflect.commitments.list('insight')),
    staleTime: 0
  })
  const conversations = useMemo(() => conversationsQuery.data ?? [], [conversationsQuery.data])
  const insights = useMemo(() => insightsQuery.data ?? [], [insightsQuery.data])
  const messages = detail?.messages ?? []
  const lastAssistantId = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const item = messages[index]
      if (item?.role === 'assistant') return item.id
    }
    return null
  }, [messages])

  const refreshConversations = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['ai', 'conversations'] })
  }

  const scrollToEnd = (): void => {
    window.setTimeout(() => messageEndRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 30)
  }

  useEffect(() => {
    if (busy) scrollToEnd()
  }, [busy, streamingText])

  const loadDetail = async (id: string, quiet = false): Promise<AiConversationDetail | null> => {
    if (!quiet) setLoadingDetail(true)
    try {
      const fetched = unwrap(await window.reflect.ai.getConversation(id))
      return fetched
    } catch (cause) {
      if (!quiet) toast(getErrorMessage(cause), 'error')
      return null
    } finally {
      if (!quiet) setLoadingDetail(false)
    }
  }

  const openConversation = async (id: string): Promise<void> => {
    if (busy || loadingDetail) return
    setError(null)
    setPendingUser(null)
    setStreamingText('')
    setActiveId(id)
    const fetched = await loadDetail(id)
    if (fetched) {
      setDetail(fetched)
      setSelectedContext(fetched.conversation.contextInsightIds.slice(0, LIMITS.chatContextInsights))
    } else {
      setDetail(null)
    }
  }

  const startNewChat = (): void => {
    if (busy) return
    setActiveId(null)
    setDetail(null)
    setSelectedContext([])
    setPendingUser(null)
    setStreamingText('')
    setError(null)
    setInput('')
    window.setTimeout(() => inputRef.current?.focus(), 30)
  }

  const toggleContext = (id: string): void => {
    if (busy) return
    setSelectedContext((current) => {
      const valid = current.filter((value) => insights.some((item) => item.id === value))
      if (valid.includes(id)) return valid.filter((value) => value !== id)
      if (valid.length >= LIMITS.chatContextInsights) {
        toast(`一次最多引用 ${LIMITS.chatContextInsights} 条 Insight。`, 'info')
        return valid
      }
      return [...valid, id]
    })
  }

  const usableContext = useMemo(
    () => selectedContext.filter((id) => insights.some((item) => item.id === id)),
    [selectedContext, insights]
  )

  const handleSend = async (regenerate = false): Promise<void> => {
    if (busy) return
    const lastUser = [...messages].reverse().find((item) => item.role === 'user')
    const content = regenerate ? (lastUser?.content ?? '') : input.trim()
    if (!content) return
    if (!regenerate && content.length > LIMITS.chatMessage) {
      setError(`单条消息最多 ${LIMITS.chatMessage} 个字。`)
      return
    }
    if (regenerate && !detail) return
    const requestId = newRequestId()
    requestIdRef.current = requestId
    setBusy(true)
    setStopping(false)
    setError(null)
    setStreamingText('')
    setPendingUser(regenerate ? null : content)
    if (!regenerate) setInput('')
    scrollToEnd()
    try {
      const result = await unwrap<AiChatReply>(
        await window.reflect.ai.chat(
          {
            requestId,
            conversationId: activeId,
            content,
            contextInsightIds: usableContext,
            regenerate
          },
          (delta) => setStreamingText((current) => current + delta)
        )
      )
      const fetched = await loadDetail(result.conversationId, true)
      if (fetched) {
        setDetail(fetched)
        setActiveId(fetched.conversation.id)
        setSelectedContext(fetched.conversation.contextInsightIds.slice(0, LIMITS.chatContextInsights))
      }
      await refreshConversations()
      if (result.stopped) {
        toast('已停止生成，已经写下的部分保留在对话里。', 'info')
      } else {
        toast(configured ? 'DeepSeek 回复完成。' : '本地规则助手回复完成。')
      }
    } catch (cause) {
      setError(getErrorMessage(cause))
      if (!regenerate) setInput(content)
      if (activeId) {
        const fetched = await loadDetail(activeId, true)
        if (fetched) setDetail(fetched)
      }
      await refreshConversations()
    } finally {
      requestIdRef.current = null
      setBusy(false)
      setStopping(false)
      setPendingUser(null)
      setStreamingText('')
      window.setTimeout(() => inputRef.current?.focus(), 30)
    }
  }

  const handleStop = async (): Promise<void> => {
    const requestId = requestIdRef.current
    if (!requestId || stopping) return
    setStopping(true)
    try {
      await window.reflect.ai.cancelChat(requestId)
    } catch (cause) {
      setError(getErrorMessage(cause))
      setStopping(false)
    }
  }

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey) {
      const native = event.nativeEvent as unknown as { isComposing?: boolean; keyCode?: number }
      if (native.isComposing || native.keyCode === 229) return
      event.preventDefault()
      if (!busy) void handleSend(false)
    }
  }

  const startRename = (conversation: AiConversationSummary): void => {
    setRenameId(conversation.id)
    setRenameTitle(conversation.title)
  }

  const submitRename = async (event: FormEvent<HTMLFormElement>, id: string): Promise<void> => {
    event.preventDefault()
    const trimmed = renameTitle.trim()
    if (!trimmed) {
      toast('对话标题不能为空。', 'error')
      return
    }
    try {
      const renamed = await unwrap<AiConversation>(await window.reflect.ai.renameConversation({ id, title: trimmed }))
      setRenameId(null)
      await refreshConversations()
      if (activeId === id) setDetail((current) => (current ? { ...current, conversation: renamed } : current))
      toast('对话已重命名。')
    } catch (cause) {
      toast(getErrorMessage(cause), 'error')
    }
  }

  const handleDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      if (deleteTarget.kind === 'conversation') {
        await unwrap(window.reflect.ai.removeConversation(deleteTarget.id))
        if (activeId === deleteTarget.id) startNewChat()
      } else {
        await unwrap(window.reflect.ai.removeMessage(deleteTarget.id))
        if (activeId) {
          const fetched = await loadDetail(activeId, true)
          if (fetched) setDetail(fetched)
        }
      }
      await refreshConversations()
      setDeleteTarget(null)
      toast(deleteTarget.kind === 'conversation' ? '对话已删除。' : '消息已删除。')
    } catch (cause) {
      toast(getErrorMessage(cause), 'error')
    } finally {
      setDeleting(false)
    }
  }

  const copyMessage = async (message: AiChatMessage): Promise<void> => {
    const ok = await copyText(message.content)
    toast(ok ? '已复制这条回复。' : '复制失败，可以手动选中文字复制。', ok ? 'success' : 'error')
  }

  const selectedInsights = insights.filter((item) => usableContext.includes(item.id))
  const availableInsights = insights.filter((item) => !item.done || usableContext.includes(item.id))

  const openDraftFromMessage = (message: AiChatMessage, horizon: DraftHorizon): void => {
    if (busy || message.role !== 'assistant') return
    setDraftTarget({
      horizon,
      title: suggestionTitle(message.content),
      details: message.content.slice(0, LIMITS.commitmentDetails)
    })
  }

  const renderMessage = (message: AiChatMessage, isLastAssistant: boolean): React.JSX.Element => {
    const isUser = message.role === 'user'
    const localReply = localModelLabel(message.model)
    const assistantName = localReply ? '本地规则助手' : isMobile ? 'DeepSeek 助手' : 'Insight 助手'
    return (
      <article key={message.id} className={`chat-message ${isUser ? 'is-user' : 'is-assistant'}`} data-message-id={message.id}>
        <div className="chat-avatar" aria-hidden="true">{isUser ? <User size={17} /> : <Bot size={17} />}</div>
        <div className="chat-message-body">
          <div className="chat-message-meta">
            <strong>{isUser ? '我' : assistantName}</strong>
            <span>
              {isUser
                ? formatDateTime(message.createdAt)
                : `${localReply ? '本地规则 · 离线' : message.model ?? 'DeepSeek'} · ${formatDateTime(message.createdAt)}`}
            </span>
          </div>
          <div className="chat-bubble">
            {isUser ? <p className="chat-user-text">{message.content}</p> : <MarkdownLite text={message.content} />}
          </div>
          <div className="chat-message-actions">
            {!isUser ? (
              <>
                <button type="button" className="chat-mini-btn" onClick={() => void copyMessage(message)}><Copy size={13} aria-hidden="true" />复制</button>
                {isLastAssistant && !busy ? (
                  <button type="button" className="chat-mini-btn" onClick={() => void handleSend(true)}><RefreshCcw size={13} aria-hidden="true" />重新生成</button>
                ) : null}
                {!busy ? (
                  <>
                    <button type="button" className="chat-mini-btn chat-mini-convert" onClick={() => openDraftFromMessage(message, 'insight')}><Compass size={13} aria-hidden="true" />存为 Insight</button>
                    <button type="button" className="chat-mini-btn chat-mini-convert" onClick={() => openDraftFromMessage(message, 'todo')}><ListTodo size={13} aria-hidden="true" />转成 Todo</button>
                    <button type="button" className="chat-mini-btn chat-mini-convert" onClick={() => openDraftFromMessage(message, 'task')}><CalendarClock size={13} aria-hidden="true" />转成 Task</button>
                  </>
                ) : null}
              </>
            ) : (
              <button type="button" className="chat-mini-btn" disabled={busy} onClick={() => { setInput(message.content); inputRef.current?.focus() }}><RotateCcw size={13} aria-hidden="true" />填回输入框</button>
            )}
            <button type="button" className="chat-mini-btn chat-mini-danger" disabled={busy} onClick={() => setDeleteTarget({ kind: 'message', id: message.id, title: isUser ? '这条提问' : '这条回复' })}><Trash2 size={13} aria-hidden="true" />删除</button>
          </div>
        </div>
      </article>
    )
  }

  return (
    <div className="ai-chat-layout">
      <aside className="panel ai-chat-history" aria-labelledby="chat-history-title">
        <div className="ai-chat-history-head">
          <div>
            <span className="eyebrow">对话记录</span>
            <h2 id="chat-history-title" className="aside-title">和 Insight 聊聊</h2>
          </div>
          <History size={18} aria-hidden="true" />
        </div>
        <button type="button" className="btn btn-primary ai-chat-new" onClick={startNewChat} disabled={busy}><Plus size={16} aria-hidden="true" />新对话</button>
        {conversationsQuery.isLoading ? (
          <div aria-busy="true"><div className="skeleton skeleton-line" /><div className="skeleton skeleton-line" /></div>
        ) : conversations.length === 0 ? (
          <p className="ai-chat-history-empty">还没有对话。带着一个真实的问题开始就好。</p>
        ) : (
          <ul className="ai-chat-conv-list">
            {conversations.map((conversation) => (
              <li key={conversation.id} className={`ai-chat-conv ${conversation.id === activeId ? 'is-active' : ''}`}>
                {renameId === conversation.id ? (
                  <form className="ai-chat-rename-form" onSubmit={(event) => void submitRename(event, conversation.id)}>
                    <input className="input" value={renameTitle} maxLength={LIMITS.conversationTitle} onChange={(event) => setRenameTitle(event.target.value)} aria-label="对话标题" autoFocus />
                    <button type="submit" className="icon-btn icon-btn-sm" aria-label="保存标题"><Check size={14} aria-hidden="true" /></button>
                    <button type="button" className="icon-btn icon-btn-sm" aria-label="取消重命名" onClick={() => setRenameId(null)}><X size={14} aria-hidden="true" /></button>
                  </form>
                ) : (
                  <>
                    <button type="button" className="ai-chat-conv-open" onClick={() => void openConversation(conversation.id)} disabled={busy || loadingDetail}>
                      <span className="ai-chat-conv-title">{conversation.title}</span>
                      <span className="ai-chat-conv-preview">{conversation.preview || '还没有消息'}</span>
                      <span className="ai-chat-conv-meta">{conversation.messageCount} 条消息 · {formatDateTime(conversation.updatedAt)}</span>
                    </button>
                    <div className="ai-chat-conv-actions">
                      <button type="button" className="icon-btn icon-btn-sm" aria-label={`重命名对话「${conversation.title}」`} title="重命名" onClick={() => startRename(conversation)} disabled={busy}><Pencil size={13} aria-hidden="true" /></button>
                      <button type="button" className="icon-btn icon-btn-sm icon-btn-danger" aria-label={`删除对话「${conversation.title}」`} title="删除对话" onClick={() => setDeleteTarget({ kind: 'conversation', id: conversation.id, title: conversation.title })} disabled={busy}><Trash2 size={13} aria-hidden="true" /></button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </aside>

      <section className="panel ai-chat-panel" aria-label="Insight 对话">
        <div className="ai-chat-topbar">
          <div>
            <span className="eyebrow">{activeId ? '正在继续一段对话' : '开始一段新对话'}</span>
            <h2 className="panel-title">{detail?.conversation.title ?? '带着问题来，慢慢聊'}</h2>
          </div>
          <span className={`ai-chat-engine-badge ${configured ? 'is-deepseek' : 'is-local'}`}>
            {configured
              ? (isMobile
                  ? <><Bot size={14} aria-hidden="true" />DeepSeek 直接连接 · 整段回复</>
                  : <><Bot size={14} aria-hidden="true" />DeepSeek 深入对话 · 流式回复</>)
              : <><Bot size={14} aria-hidden="true" />本地规则助手 · 离线</>}
          </span>
        </div>

        <div className="chat-context-bar">
          <div className="chat-context-head">
            <span><Compass size={15} aria-hidden="true" />带上长期方向（可选，最多 {LIMITS.chatContextInsights} 条）</span>
            {usableContext.length > 0 ? <button type="button" className="chat-mini-btn" onClick={() => setSelectedContext([])} disabled={busy}>清空引用</button> : null}
          </div>
          {insightsQuery.isLoading ? (
            <span className="chat-context-hint">正在读取 Insight…</span>
          ) : availableInsights.length === 0 ? (
            <span className="chat-context-hint">还没有待跟进的 Insight。你可以直接聊，也可以先去 Insight 写下一条长期方向。</span>
          ) : (
            <div className="chat-context-chips" role="group" aria-label="选择要引用的 Insight">
              {availableInsights.map((item: Commitment) => {
                const selected = usableContext.includes(item.id)
                return (
                  <button key={item.id} type="button" className={`chat-context-chip ${selected ? 'is-selected' : ''}`} aria-pressed={selected} onClick={() => toggleContext(item.id)} disabled={busy}>
                    {selected ? <Check size={13} aria-hidden="true" /> : <Lightbulb size={13} aria-hidden="true" />}
                    <span>{item.title}</span>
                  </button>
                )
              })}
            </div>
          )}
          {selectedInsights.length > 0 ? (
            <p className="chat-context-note">
              {configured ? '会随消息一起发送给 DeepSeek：' : '会带入本次本地推理：'}
              {selectedInsights.map((item) => `「${item.title}」`).join('、')} 的标题与补充说明。其余 Insight、时间记录和私密备注不会使用。
            </p>
          ) : (
            <p className="chat-context-note">
              {configured
                ? '未引用 Insight 时，只发送你在下面输入的问题和当前对话的上下文。'
                : '未引用 Insight 时，只使用你在下面输入的问题和当前对话上下文，全程不联网。'}
            </p>
          )}
        </div>

        <div className="chat-messages" aria-live="polite">
          {loadingDetail ? (
            <div className="chat-loading" aria-busy="true"><Loader2 size={20} className="spin" aria-hidden="true" /><span>正在打开这段对话…</span></div>
          ) : messages.length === 0 && !busy ? (
            <div className="chat-welcome">
              <span className="chat-welcome-icon" aria-hidden="true"><MessageCircle size={26} strokeWidth={1.7} /></span>
              <h3>不用急着找到答案</h3>
              <p>
                {configured
                  ? (isMobile
                      ? '已通过手机直接连接 DeepSeek。可以聊聊最近的困惑、想推进的长期目标，或让你犹豫不决的选择。回复会整段返回，保存后可以继续追问。'
                      : '可以聊聊最近的困惑、一个想推进的长期目标，或者让你犹豫不决的选择。助手会认真听，再给你一个可执行的视角。')
                  : '当前由本地规则助手离线陪你梳理：看清问题、拆出下一步、找到可以马上尝试的小行动。配置 DeepSeek 后会自动切换为更自然的深入对话。'}
              </p>
              <div className="chat-suggestions">
                {SUGGESTIONS.map((suggestion) => (
                  <button key={suggestion} type="button" className="chat-suggestion" onClick={() => { setInput(suggestion); inputRef.current?.focus() }}>
                    <span>{suggestion}</span><ChevronRight size={14} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {messages.map((message) => renderMessage(message, message.id === lastAssistantId))}
              {pendingUser !== null ? (
                <article className="chat-message is-user chat-pending">
                  <div className="chat-avatar" aria-hidden="true"><User size={17} /></div>
                  <div className="chat-message-body">
                    <div className="chat-message-meta"><strong>我</strong><span>刚刚</span></div>
                    <div className="chat-bubble"><p className="chat-user-text">{pendingUser}</p></div>
                  </div>
                </article>
              ) : null}
              {busy ? (
                <article className="chat-message is-assistant chat-streaming">
                  <div className="chat-avatar" aria-hidden="true"><Bot size={17} /></div>
                  <div className="chat-message-body">
                    <div className="chat-message-meta">
                      <strong>{configured ? (isMobile ? 'DeepSeek 助手' : 'Insight 助手') : '本地规则助手'}</strong>
                      <span>
                        {stopping
                          ? '正在停止…'
                          : streamingText
                            ? '正在回复…'
                            : configured && isMobile
                              ? '正在等待 DeepSeek 整段回复…'
                              : '正在思考…'}
                      </span>
                    </div>
                    <div className="chat-bubble">
                      {streamingText ? <MarkdownLite text={streamingText} /> : <div className="chat-thinking"><span /><span /><span /></div>}
                    </div>
                  </div>
                </article>
              ) : null}
            </>
          )}
          <div ref={messageEndRef} />
        </div>

        {error ? (
          <div className="chat-error" role="alert"><TriangleAlert size={15} aria-hidden="true" /><span>{error}</span><button type="button" className="icon-btn icon-btn-sm" aria-label="关闭错误提示" onClick={() => setError(null)}><X size={14} aria-hidden="true" /></button></div>
        ) : null}

        {!configured ? (
          <div className="chat-config-callout">
            <span><Settings2 size={16} aria-hidden="true" />现在由本地规则助手离线回复。配置你自己的 DeepSeek API Key 后会自动切换为 DeepSeek，也可以继续离线聊。</span>
            <button type="button" className="btn btn-soft btn-sm" onClick={onConfigure}>配置 DeepSeek</button>
          </div>
        ) : null}

        <div className="chat-composer">
          <label className="sr-only" htmlFor="chat-input">输入你的问题或想法</label>
          <textarea
            id="chat-input"
            ref={inputRef}
            className="textarea chat-composer-input"
            rows={3}
            value={input}
            maxLength={LIMITS.chatMessage}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder={busy ? '正在回复中…' : '说说你正在想的事。Enter 发送，Shift + Enter 换行。'}
            disabled={busy}
          />
          <div className="chat-composer-foot">
            <span className="chat-composer-hint">
              {input.length}/{LIMITS.chatMessage} · {usableContext.length > 0 ? `已引用 ${usableContext.length} 条 Insight` : '未引用 Insight'}
              {configured ? (isMobile ? ' · 仅在你点击发送时联网' : ' · 仅在你点击发送时联网') : ' · 本地规则，不联网'}
            </span>
            {busy ? (
              isMobile ? (
                <span className="chat-native-wait" role="status"><Loader2 size={15} className="spin" aria-hidden="true" />正在回复…</span>
              ) : (
                <button type="button" className="btn btn-soft chat-send-button is-stopping" onClick={() => void handleStop()} disabled={stopping}>{stopping ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Square size={15} fill="currentColor" aria-hidden="true" />}{stopping ? '正在停止…' : '停止生成'}</button>
              )
            ) : (
              <button type="button" className="btn btn-primary chat-send-button" onClick={() => void handleSend(false)} disabled={!input.trim()}><Send size={16} aria-hidden="true" />发送</button>
            )}
          </div>
        </div>
        <p className="chat-disclaimer">
          {configured
            ? 'AI 的回复可能有误，也可能无法理解全部处境。重要决定请交给你自己的判断；它不构成医疗、心理或法律建议。'
            : '回复由本地规则生成，不联网、不调用 DeepSeek，仅供自助梳理参考，不构成医疗、心理或法律建议。'}
        </p>
      </section>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={deleteTarget?.kind === 'conversation' ? '删除这段对话？' : '删除这条消息？'}
        description={deleteTarget?.kind === 'conversation' ? `将删除「${deleteTarget.title}」及其中全部消息，删除后无法恢复。` : '删除后无法恢复；如果删除的是你的提问，紧跟其后的一条助手回复也会被删除。'}
        confirmLabel="确认删除"
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => { if (!deleting) setDeleteTarget(null) }}
      />
      <CommitmentDraftModal
        open={draftTarget !== null}
        initialHorizon={draftTarget?.horizon ?? 'insight'}
        initialTitle={draftTarget?.title ?? ''}
        initialDetails={draftTarget?.details ?? ''}
        originLabel="来自 Insight 对话的复盘建议"
        onClose={() => setDraftTarget(null)}
        onCreated={() => setDraftTarget(null)}
      />
    </div>
  )
}
