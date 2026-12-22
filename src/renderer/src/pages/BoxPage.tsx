import { useMemo, useState, type CSSProperties, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Dices,
  Lightbulb,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCcw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  TriangleAlert,
  X
} from 'lucide-react'
import { LIMITS } from '@shared/constants'
import type { Idea } from '@shared/types'
import { ActionSystemTabs } from '../components/ActionSystemTabs'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { CommitmentDraftModal } from '../components/CommitmentDraftModal'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'
import { formatDateTime } from '../lib/format'
import { getErrorMessage, unwrap } from '../lib/api'

export function parseIdeaTags(raw: string): string[] {
  const seen = new Set<string>()
  const tags: string[] = []
  for (const part of raw.split(/[,，、\s]+/)) {
    const tag = part.trim().replace(/^#/, '').toLocaleLowerCase()
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    tags.push(tag)
  }
  return tags
}

function validateIdea(content: string, tags: string[]): string | null {
  if (!content.trim()) return '先把这个念头写下来，一句话也可以。'
  if (content.trim().length > LIMITS.ideaContent) return `想法最多 ${LIMITS.ideaContent} 个字。`
  if (tags.length > LIMITS.ideaTags) return `标签最多 ${LIMITS.ideaTags} 个。`
  if (tags.some((tag) => tag.length > LIMITS.ideaTag)) return `单个标签最多 ${LIMITS.ideaTag} 个字。`
  return null
}

function tagColor(tag: string): string {
  const palette = ['#3F7F78', '#C96F4A', '#6C7BD9', '#B36A8E', '#5E9B6F', '#B7791F']
  let hash = 0
  for (const char of tag) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return palette[hash % palette.length] ?? '#3F7F78'
}

export function BoxPage(): React.JSX.Element {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const ideasQuery = useQuery({
    queryKey: ['ideas'],
    queryFn: async () => unwrap(window.reflect.ideas.list({ includeArchived: true }))
  })
  const ideas = useMemo(() => ideasQuery.data ?? [], [ideasQuery.data])

  const [content, setContent] = useState('')
  const [tagsInput, setTagsInput] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [query, setQuery] = useState('')
  const [activeTag, setActiveTag] = useState<string | null>(null)
  const [showArchived, setShowArchived] = useState(false)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editContent, setEditContent] = useState('')
  const [editTags, setEditTags] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Idea | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [drawnIdeaId, setDrawnIdeaId] = useState<string | null>(null)
  const [draftIdea, setDraftIdea] = useState<Idea | null>(null)

  const activeIdeas = useMemo(() => ideas.filter((idea) => idea.archivedAt === null), [ideas])
  const archivedIdeas = useMemo(() => ideas.filter((idea) => idea.archivedAt !== null), [ideas])
  const pinnedCount = activeIdeas.filter((idea) => idea.pinned).length
  const drawnIdea = useMemo(
    () => (drawnIdeaId ? activeIdeas.find((idea) => idea.id === drawnIdeaId) ?? null : null),
    [activeIdeas, drawnIdeaId]
  )
  const allTags = useMemo(() => {
    const counts = new Map<string, number>()
    activeIdeas.forEach((idea) => idea.tags.forEach((tag) => counts.set(tag, (counts.get(tag) ?? 0) + 1)))
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [activeIdeas])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLocaleLowerCase()
    return activeIdeas
      .filter((idea) => (activeTag ? idea.tags.includes(activeTag) : true))
      .filter((idea) => (keyword ? idea.content.toLocaleLowerCase().includes(keyword) || idea.tags.some((tag) => tag.includes(keyword)) : true))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
  }, [activeIdeas, activeTag, query])

  const refresh = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['ideas'] })
  }

  const drawRandomIdea = (): void => {
    if (activeIdeas.length === 0) {
      toast('灵感箱还空着，先放进一两个念头再抽。', 'info')
      return
    }
    const pool = activeIdeas.length > 1
      ? activeIdeas.filter((idea) => idea.id !== drawnIdeaId)
      : activeIdeas
    const picked = pool[Math.floor(Math.random() * pool.length)] ?? pool[0]
    if (picked) setDrawnIdeaId(picked.id)
  }

  const handleCreate = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (creating) return
    setCreateError(null)
    const trimmed = content.trim()
    const tags = parseIdeaTags(tagsInput)
    const invalid = validateIdea(trimmed, tags)
    if (invalid) {
      setCreateError(invalid)
      return
    }
    setCreating(true)
    try {
      await unwrap(window.reflect.ideas.create({ content: trimmed, tags }))
      await refresh()
      setContent('')
      setTagsInput('')
      toast('想法已经收进灵感箱。')
    } catch (error) {
      setCreateError(getErrorMessage(error))
    } finally {
      setCreating(false)
    }
  }

  const startEdit = (idea: Idea): void => {
    setEditingId(idea.id)
    setEditContent(idea.content)
    setEditTags(idea.tags.join(' '))
    setEditError(null)
  }

  const handleSaveEdit = async (event: FormEvent<HTMLFormElement>, idea: Idea): Promise<void> => {
    event.preventDefault()
    if (savingEdit) return
    setEditError(null)
    const trimmed = editContent.trim()
    const tags = parseIdeaTags(editTags)
    const invalid = validateIdea(trimmed, tags)
    if (invalid) {
      setEditError(invalid)
      return
    }
    setSavingEdit(true)
    try {
      await unwrap(window.reflect.ideas.update(idea.id, { content: trimmed, tags }))
      await refresh()
      setEditingId(null)
      toast('想法已更新。')
    } catch (error) {
      setEditError(getErrorMessage(error))
    } finally {
      setSavingEdit(false)
    }
  }

  const patchIdea = async (idea: Idea, input: { pinned?: boolean; archived?: boolean }): Promise<void> => {
    try {
      await unwrap(window.reflect.ideas.update(idea.id, input))
      await refresh()
      if (input.pinned !== undefined) toast(input.pinned ? '已置顶。' : '已取消置顶。', 'info')
      if (input.archived !== undefined) toast(input.archived ? '已归档，随时可以回来。' : '想法已恢复。')
    } catch (error) {
      toast(getErrorMessage(error), 'error')
    }
  }

  const handleDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await unwrap(window.reflect.ideas.remove(deleteTarget.id))
      await refresh()
      if (editingId === deleteTarget.id) setEditingId(null)
      setDeleteTarget(null)
      toast('想法已删除。')
    } catch (error) {
      toast(getErrorMessage(error), 'error')
    } finally {
      setDeleting(false)
    }
  }

  const renderIdea = (idea: Idea, isArchived: boolean): React.JSX.Element => (
    <li key={idea.id} className={`idea-card ${idea.pinned && !isArchived ? 'is-pinned' : ''} ${isArchived ? 'is-archived' : ''}`}>
      {editingId === idea.id ? (
        <form className="idea-edit-form" onSubmit={(event) => void handleSaveEdit(event, idea)} noValidate>
          <div className="idea-edit-head"><Pencil size={15} aria-hidden="true" /><span>编辑这个想法</span></div>
          <label className="sr-only" htmlFor={`idea-edit-content-${idea.id}`}>想法内容</label>
          <textarea
            id={`idea-edit-content-${idea.id}`}
            className="textarea"
            rows={4}
            value={editContent}
            maxLength={LIMITS.ideaContent}
            onChange={(event) => setEditContent(event.target.value)}
            disabled={savingEdit}
          />
          <label className="sr-only" htmlFor={`idea-edit-tags-${idea.id}`}>标签</label>
          <input
            id={`idea-edit-tags-${idea.id}`}
            className="input"
            value={editTags}
            placeholder="标签用空格或逗号分隔"
            onChange={(event) => setEditTags(event.target.value)}
            disabled={savingEdit}
          />
          {editError ? <p className="field-error" role="alert"><TriangleAlert size={14} aria-hidden="true" />{editError}</p> : null}
          <div className="idea-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>{savingEdit ? '保存中…' : '保存修改'}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingId(null)} disabled={savingEdit}><X size={14} aria-hidden="true" />取消</button>
          </div>
        </form>
      ) : (
        <>
          <div className="idea-card-top">
            {idea.pinned && !isArchived ? <span className="idea-pin-badge"><Pin size={12} aria-hidden="true" />置顶</span> : <span className="idea-type-mark"><Lightbulb size={13} aria-hidden="true" />想法</span>}
            <span className="idea-date">{formatDateTime(idea.updatedAt)}</span>
          </div>
          <p className="idea-content">{idea.content}</p>
          {idea.tags.length > 0 ? (
            <div className="idea-tags" aria-label="标签">
              {idea.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`idea-tag ${activeTag === tag ? 'is-active' : ''}`}
                  style={{ '--tag-color': tagColor(tag) } as CSSProperties}
                  onClick={() => { if (!isArchived) setActiveTag((value) => (value === tag ? null : tag)) }}
                >
                  <Tag size={11} aria-hidden="true" />{tag}
                </button>
              ))}
            </div>
          ) : null}
          <div className="idea-card-footer">
            {isArchived ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void patchIdea(idea, { archived: false })}>
                <ArchiveRestore size={14} aria-hidden="true" />恢复
              </button>
            ) : (
              <>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void patchIdea(idea, { pinned: !idea.pinned })} aria-label={idea.pinned ? `取消置顶「${idea.content.slice(0, 12)}」` : `置顶「${idea.content.slice(0, 12)}」`}>
                  {idea.pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />}{idea.pinned ? '取消置顶' : '置顶'}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void patchIdea(idea, { archived: true })}><Archive size={14} aria-hidden="true" />归档</button>
                <button type="button" className="btn btn-soft btn-sm idea-convert-btn" onClick={() => setDraftIdea(idea)}>
                  <Sparkles size={14} aria-hidden="true" />转成下一步
                </button>
              </>
            )}
            <span className="idea-footer-spacer" />
            {!isArchived ? <button type="button" className="icon-btn icon-btn-sm" title="编辑" aria-label={`编辑想法：${idea.content.slice(0, 12)}`} onClick={() => startEdit(idea)}><Pencil size={15} aria-hidden="true" /></button> : null}
            <button type="button" className="icon-btn icon-btn-sm icon-btn-danger" title="删除" aria-label={`删除想法：${idea.content.slice(0, 12)}`} onClick={() => setDeleteTarget(idea)}><Trash2 size={15} aria-hidden="true" /></button>
          </div>
        </>
      )}
    </li>
  )

  return (
    <div className="page box-page">
      <ActionSystemTabs active="/box" />
      <header className="goal-head box-head">
        <div className="goal-head-icon box-head-icon" aria-hidden="true"><Lightbulb size={28} strokeWidth={1.7} /></div>
        <div>
          <span className="eyebrow">行动系统 · Box · 灵感</span>
          <h1 className="page-title">灵感箱<span className="goal-title-en">Box</span></h1>
          <p className="page-subtitle">先收下来，不急着判断。随手记下的念头、句子和半成品，都可以在这里慢慢发酵。</p>
        </div>
      </header>

      <section className="goal-overview box-overview" aria-label="灵感箱概览">
        <div className="goal-overview-copy">
          <span className="eyebrow">保持好奇</span>
          <p className="goal-overview-headline">箱子里有 <strong>{activeIdeas.length}</strong> 个想法，其中 <strong>{pinnedCount}</strong> 个被置顶。</p>
          <p className="box-overview-note">灵感不是待办：不用全部实现，能被记住就已经有价值。</p>
        </div>
        <div className="goal-overview-stats">
          <div className="goal-mini-stat"><span>进行中</span><strong>{activeIdeas.length}</strong></div>
          <div className="goal-mini-stat"><span>置顶</span><strong>{pinnedCount}</strong></div>
          <div className="goal-mini-stat"><span>标签</span><strong>{allTags.length}</strong></div>
        </div>
      </section>

      <section className="panel idea-add-panel" aria-labelledby="idea-add-title">
        <div className="panel-head">
          <div><span className="eyebrow">收集灵感</span><h2 id="idea-add-title" className="panel-title">此刻想到了什么？</h2></div>
          <Lightbulb size={19} className="panel-head-icon" aria-hidden="true" />
        </div>
        <form className="idea-add-form" onSubmit={(event) => void handleCreate(event)} noValidate>
          <label className="sr-only" htmlFor="idea-new-content">想法内容</label>
          <textarea id="idea-new-content" className="textarea idea-add-content" rows={4} value={content} onChange={(event) => setContent(event.target.value)} placeholder="一个念头、一句想记住的话、一个还没成形的项目…" maxLength={LIMITS.ideaContent} disabled={creating} />
          <div className="idea-add-row">
            <label className="idea-add-tags">
              <span className="sr-only">标签</span>
              <Tag size={15} aria-hidden="true" />
              <input id="idea-new-tags" className="input" value={tagsInput} onChange={(event) => setTagsInput(event.target.value)} placeholder="标签（可选，空格或逗号分隔，如：写作 产品）" disabled={creating} autoComplete="off" />
            </label>
            <button type="submit" className="btn btn-primary" disabled={creating}><Plus size={16} aria-hidden="true" />{creating ? '收集中…' : '收进灵感箱'}</button>
          </div>
          <div className="idea-add-foot">
            <span>{content.length}/{LIMITS.ideaContent} 字 · 最多 {LIMITS.ideaTags} 个标签</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setContent(''); setCreateError(null) }} disabled={creating || !content}>清空</button>
          </div>
          {createError ? <p className="field-error" role="alert"><TriangleAlert size={14} aria-hidden="true" />{createError}</p> : null}
        </form>
      </section>

      <section className="panel idea-toolbar" aria-label="筛选灵感">
        <div className="idea-search">
          <Search size={16} aria-hidden="true" />
          <input className="input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索想法或标签…" aria-label="搜索想法或标签" />
          {query ? <button type="button" className="icon-btn icon-btn-sm" aria-label="清空搜索" onClick={() => setQuery('')}><X size={14} aria-hidden="true" /></button> : null}
        </div>
        <div className="idea-tag-filter" aria-label="按标签筛选">
          <button type="button" className={`idea-filter-chip ${activeTag === null ? 'is-active' : ''}`} onClick={() => setActiveTag(null)}>全部 <b>{activeIdeas.length}</b></button>
          {allTags.map(([tag, count]) => (
            <button key={tag} type="button" className={`idea-filter-chip ${activeTag === tag ? 'is-active' : ''}`} onClick={() => setActiveTag((value) => (value === tag ? null : tag))}>#{tag} <b>{count}</b></button>
          ))}
        </div>
        <button type="button" className="btn btn-soft btn-sm idea-random-trigger" onClick={drawRandomIdea} disabled={activeIdeas.length === 0}>
          <Dices size={15} aria-hidden="true" />随机抽一个
        </button>
      </section>

      {drawnIdea ? (
        <section className="panel idea-random-panel" aria-labelledby="idea-random-title" aria-live="polite">
          <div className="idea-random-head">
            <div>
              <span className="eyebrow">灵感抽签</span>
              <h2 id="idea-random-title" className="panel-title">这次抽到的是</h2>
            </div>
            <span className="idea-random-icon" aria-hidden="true"><Dices size={20} /></span>
          </div>
          <p className="idea-random-content">{drawnIdea.content}</p>
          {drawnIdea.tags.length > 0 ? (
            <div className="idea-tags" aria-label="抽中想法的标签">
              {drawnIdea.tags.map((tag) => <span key={tag} className="idea-tag is-static" style={{ '--tag-color': tagColor(tag) } as CSSProperties}><Tag size={11} aria-hidden="true" />{tag}</span>)}
            </div>
          ) : null}
          <div className="idea-random-actions">
            <button type="button" className="btn btn-soft btn-sm" onClick={drawRandomIdea} disabled={activeIdeas.length < 2}><RefreshCcw size={14} aria-hidden="true" />再抽一次</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setDraftIdea(drawnIdea)}><ArrowRight size={14} aria-hidden="true" />转成下一步</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDrawnIdeaId(null)}>放回去</button>
          </div>
        </section>
      ) : null}

      {ideasQuery.isLoading ? (
        <div className="idea-grid" aria-busy="true"><div className="skeleton skeleton-goal" /><div className="skeleton skeleton-goal" /></div>
      ) : ideasQuery.isError ? (
        <div className="panel empty-panel"><EmptyState icon={RefreshCcw} title="灵感箱暂时没打开" description={getErrorMessage(ideasQuery.error)} action={<button type="button" className="btn btn-soft" onClick={() => void ideasQuery.refetch()}><RefreshCcw size={15} aria-hidden="true" />重新加载</button>} /></div>
      ) : activeIdeas.length === 0 ? (
        <div className="panel empty-panel"><EmptyState icon={Lightbulb} title="灵感箱还空着" description="把此刻想到的第一句话放进来吧。不用完整，也不用有用，先记下来就好。" compact /></div>
      ) : filtered.length === 0 ? (
        <div className="panel empty-panel"><EmptyState icon={Search} title="没有找到相符的想法" description="换个关键词，或者清除标签筛选再看看。" action={<button type="button" className="btn btn-soft" onClick={() => { setQuery(''); setActiveTag(null) }}>清除筛选</button>} compact /></div>
      ) : (
        <ul className="idea-grid">{filtered.map((idea) => renderIdea(idea, false))}</ul>
      )}

      {archivedIdeas.length > 0 ? (
        <section className="idea-archived-section" aria-labelledby="idea-archived-title">
          <div className="goal-section-head">
            <h2 id="idea-archived-title" className="section-title">已归档<span className="count-badge">{archivedIdeas.length}</span></h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowArchived((value) => !value)} aria-expanded={showArchived}>{showArchived ? '收起' : '展开'}</button>
          </div>
          {showArchived ? <ul className="idea-grid">{archivedIdeas.map((idea) => renderIdea(idea, true))}</ul> : null}
        </section>
      ) : null}

      <ConfirmDialog open={deleteTarget !== null} title="删除这个想法？" description={deleteTarget ? '删除后无法恢复。确定不再保留这个想法了吗？' : ''} confirmLabel="确认删除" loading={deleting} onConfirm={() => void handleDelete()} onCancel={() => { if (!deleting) setDeleteTarget(null) }} />
      <CommitmentDraftModal
        open={draftIdea !== null}
        initialHorizon="todo"
        initialTitle={(draftIdea?.content ?? '').slice(0, LIMITS.commitmentTitle)}
        initialDetails={(draftIdea?.content ?? '').slice(0, LIMITS.commitmentDetails)}
        originLabel="来自灵感箱的一个念头"
        onClose={() => setDraftIdea(null)}
        onCreated={() => setDraftIdea(null)}
      />
    </div>
  )
}
