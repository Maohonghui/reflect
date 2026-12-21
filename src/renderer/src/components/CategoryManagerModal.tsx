import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { CATEGORY_PALETTE, LIMITS } from '@shared/constants'
import type { Category } from '@shared/types'
import { getErrorMessage, unwrap } from '../lib/api'
import { ConfirmDialog } from './ConfirmDialog'
import { Modal } from './Modal'
import { useToast } from './Toast'

interface ColorSwatchesProps {
  selected: string
  onChange: (color: string) => void
  label: string
  disabled?: boolean
}

function ColorSwatches({ selected, onChange, label, disabled = false }: ColorSwatchesProps): React.JSX.Element {
  const palette: readonly string[] = CATEGORY_PALETTE
  const colors = palette.includes(selected) ? palette : [...palette, selected]
  return (
    <div className="color-swatches" role="group" aria-label={label}>
      {colors.map((color) => {
        const active = color.toLowerCase() === selected.toLowerCase()
        return (
          <button
            key={color}
            type="button"
            className={`color-swatch ${active ? 'is-selected' : ''}`}
            style={{ background: color }}
            aria-label={`选择颜色 ${color}`}
            aria-pressed={active}
            title={color}
            onClick={() => onChange(color)}
            disabled={disabled}
          >
            {active ? <Check size={13} strokeWidth={3} aria-hidden="true" /> : null}
          </button>
        )
      })}
    </div>
  )
}

interface CategoryManagerModalProps {
  categories: Category[]
  onClose: () => void
}

export function CategoryManagerModal({ categories, onClose }: CategoryManagerModalProps): React.JSX.Element {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState<string>(CATEGORY_PALETTE[5] ?? '#B36A8E')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editColor, setEditColor] = useState<string>(CATEGORY_PALETTE[0] ?? '#6C7BD9')
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  const [mutatingId, setMutatingId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null)
  const [deleting, setDeleting] = useState(false)

  const activeCategories = categories
    .filter((category) => category.archivedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder)
  const archivedCategories = categories
    .filter((category) => category.archivedAt !== null)
    .sort((a, b) => a.sortOrder - b.sortOrder)

  const refreshAfterChange = async (): Promise<void> => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['categories'] }),
      queryClient.invalidateQueries({ queryKey: ['entries'] }),
      queryClient.invalidateQueries({ queryKey: ['analytics'] })
    ])
  }

  const handleCreate = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (creating) return
    setCreateError(null)
    const name = newName.trim()
    if (!name) {
      setCreateError('先给词条起个名字吧。')
      return
    }
    if (name.length > LIMITS.categoryName) {
      setCreateError(`词条名称最多 ${LIMITS.categoryName} 个字。`)
      return
    }
    setCreating(true)
    try {
      const created = await unwrap(window.reflect.categories.create({ name, color: newColor }))
      await refreshAfterChange()
      setNewName('')
      const palette: readonly string[] = CATEGORY_PALETTE
      const currentIndex = palette.indexOf(newColor)
      const nextColor = palette[(currentIndex + 1 + palette.length) % palette.length]
      if (nextColor) setNewColor(nextColor)
      toast(`已添加词条「${created.name}」。`)
    } catch (error) {
      setCreateError(getErrorMessage(error))
    } finally {
      setCreating(false)
    }
  }

  const startEdit = (category: Category): void => {
    setEditingId(category.id)
    setEditName(category.name)
    setEditColor(category.color)
    setEditError(null)
  }

  const handleSaveEdit = async (event: FormEvent<HTMLFormElement>, category: Category): Promise<void> => {
    event.preventDefault()
    if (savingEdit) return
    setEditError(null)
    const name = editName.trim()
    if (!name) {
      setEditError('词条名称不能为空。')
      return
    }
    if (name.length > LIMITS.categoryName) {
      setEditError(`词条名称最多 ${LIMITS.categoryName} 个字。`)
      return
    }
    setSavingEdit(true)
    try {
      await unwrap(window.reflect.categories.update(category.id, { name, color: editColor }))
      await refreshAfterChange()
      setEditingId(null)
      toast(`词条「${name}」已更新。`)
    } catch (error) {
      setEditError(getErrorMessage(error))
    } finally {
      setSavingEdit(false)
    }
  }

  const handleRestore = async (category: Category): Promise<void> => {
    if (mutatingId) return
    setMutatingId(category.id)
    try {
      await unwrap(window.reflect.categories.update(category.id, { archived: false }))
      await refreshAfterChange()
      toast(`已恢复词条「${category.name}」。`)
    } catch (error) {
      toast(getErrorMessage(error), 'error')
    } finally {
      setMutatingId(null)
    }
  }

  const handleDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      const result = await unwrap(window.reflect.categories.remove(deleteTarget.id))
      const name = deleteTarget.name
      await refreshAfterChange()
      setDeleteTarget(null)
      if (editingId === deleteTarget.id) setEditingId(null)
      toast(
        result.outcome === 'archived'
          ? `「${name}」已有历史记录，已停用并保留历史。`
          : `已删除词条「${name}」。`,
        result.outcome === 'archived' ? 'info' : 'success'
      )
    } catch (error) {
      toast(getErrorMessage(error), 'error')
    } finally {
      setDeleting(false)
    }
  }

  const renderCategory = (category: Category): React.JSX.Element => {
    const isArchived = category.archivedAt !== null
    const isEditing = editingId === category.id
    if (isEditing) {
      return (
        <li key={category.id} className="cat-item cat-item-editing">
          <form className="cat-edit-form" onSubmit={(event) => void handleSaveEdit(event, category)} noValidate>
            <div className="cat-edit-top">
              <input
                className="input input-sm"
                aria-label={`编辑词条名称「${category.name}」`}
                value={editName}
                maxLength={LIMITS.categoryName}
                onChange={(event) => setEditName(event.target.value)}
                disabled={savingEdit}
                data-autofocus=""
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>
                {savingEdit ? '保存中…' : '保存'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setEditingId(null)
                  setEditError(null)
                }}
                disabled={savingEdit}
              >
                取消
              </button>
            </div>
            <ColorSwatches
              selected={editColor}
              onChange={setEditColor}
              label={`词条「${category.name}」的颜色`}
              disabled={savingEdit}
            />
            {editError ? (
              <p className="field-error" role="alert">
                {editError}
              </p>
            ) : null}
          </form>
        </li>
      )
    }

    return (
      <li key={category.id} className={`cat-item ${isArchived ? 'is-archived' : ''}`}>
        <div className="cat-row">
          <span className="cat-swatch" style={{ background: category.color }} aria-hidden="true" />
          <span className="cat-name">{category.name}</span>
          <div className="cat-badges">
            {category.isPreset ? <span className="mini-badge">预设</span> : null}
            {isArchived ? <span className="mini-badge">已停用</span> : null}
          </div>
          <div className="cat-actions">
            <button
              type="button"
              className="icon-btn icon-btn-sm"
              aria-label={`编辑词条「${category.name}」`}
              title="编辑名称和颜色"
              onClick={() => startEdit(category)}
              disabled={mutatingId !== null || savingEdit}
            >
              <Pencil size={15} aria-hidden="true" />
            </button>
            {isArchived ? (
              <button
                type="button"
                className="btn btn-soft btn-xs"
                onClick={() => void handleRestore(category)}
                disabled={mutatingId !== null}
              >
                <RotateCcw size={13} aria-hidden="true" />
                {mutatingId === category.id ? '恢复中…' : '恢复'}
              </button>
            ) : !category.isPreset ? (
              <button
                type="button"
                className="icon-btn icon-btn-sm icon-btn-danger"
                aria-label={`删除词条「${category.name}」`}
                title="删除 / 停用"
                onClick={() => setDeleteTarget(category)}
                disabled={mutatingId !== null}
              >
                <Trash2 size={15} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      </li>
    )
  }

  return (
    <>
      <Modal
        title="管理时间词条"
        eyebrow="你的时间，由你来命名"
        subtitle="预设词条可以改名字、换颜色；自定义词条可以随时添加或删除，用过的时间记录会一直保留。"
        size="lg"
        onClose={onClose}
        footer={
          <button type="button" className="btn btn-primary" onClick={onClose}>
            完成
          </button>
        }
      >
        <div className="cat-manager">
          <section aria-labelledby="cat-active-heading">
            <h3 id="cat-active-heading" className="section-mini-title">
              正在使用的词条
            </h3>
            <ul className="cat-list">{activeCategories.map(renderCategory)}</ul>
          </section>

          {archivedCategories.length > 0 ? (
            <section aria-labelledby="cat-archived-heading">
              <h3 id="cat-archived-heading" className="section-mini-title section-mini-title-muted">
                已停用的词条
                <span>历史记录和图表会继续保留</span>
              </h3>
              <ul className="cat-list">{archivedCategories.map(renderCategory)}</ul>
            </section>
          ) : null}

          <section className="cat-create" aria-labelledby="cat-create-heading">
            <h3 id="cat-create-heading" className="section-mini-title">
              添加一个自定义词条
            </h3>
            <form className="cat-create-form" onSubmit={(event) => void handleCreate(event)} noValidate>
              <div className="cat-create-top">
                <span className="new-color-preview" style={{ background: newColor }} aria-hidden="true" />
                <input
                  className="input"
                  aria-label="新词条名称"
                  placeholder="比如：阅读、冥想、做饭、陪家人…"
                  value={newName}
                  maxLength={LIMITS.categoryName}
                  onChange={(event) => setNewName(event.target.value)}
                  disabled={creating}
                />
                <button type="submit" className="btn btn-primary" disabled={creating || !newName.trim()}>
                  <Plus size={16} aria-hidden="true" />
                  {creating ? '添加中…' : '添加词条'}
                </button>
              </div>
              <div className="cat-create-color">
                <span className="field-hint">选一个代表它的颜色</span>
                <ColorSwatches
                  selected={newColor}
                  onChange={setNewColor}
                  label="新词条颜色"
                  disabled={creating}
                />
              </div>
              {createError ? (
                <p className="field-error" role="alert">
                  {createError}
                </p>
              ) : null}
            </form>
          </section>
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={deleteTarget ? `删除词条「${deleteTarget.name}」？` : '删除词条？'}
        description={
          deleteTarget
            ? `「${deleteTarget.name}」将不再出现在新的时间记录里。如果它已经记录过时间，词条会被停用而不是彻底删除，历史记录、饼图和复盘都不会丢失。`
            : ''
        }
        confirmLabel="确认删除"
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null)
        }}
      />
    </>
  )
}
