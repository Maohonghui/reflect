import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Category } from '@shared/types'
import type { CreateCategoryInput, UpdateCategoryInput } from '@shared/contracts'
import { AppError } from '../errors'
import { recordTombstone } from './sync/tombstones'

export interface CategoryRow {
  id: string
  name: string
  color: string
  is_preset: number
  sort_order: number
  archived_at: number | null
  created_at: number
  updated_at: number
}

export function mapCategoryRow(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    isPreset: row.is_preset === 1,
    sortOrder: row.sort_order,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export class CategoryService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now
  ) {}

  list(): Category[] {
    const rows = this.db
      .prepare('SELECT * FROM categories ORDER BY sort_order ASC, created_at ASC')
      .all() as unknown as CategoryRow[]
    return rows.map(mapCategoryRow)
  }

  get(id: string): Category {
    return mapCategoryRow(this.requireRow(id))
  }

  create(input: CreateCategoryInput): Category {
    const name = input.name.trim()
    this.assertNameAvailable(name)
    const nowMs = this.now()
    const maxRow = this.db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM categories')
      .get() as { max_order: number }
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO categories
           (id, name, color, is_preset, sort_order, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, 0, ?, NULL, ?, ?)`
      )
      .run(id, name, input.color, maxRow.max_order + 1, nowMs, nowMs)
    return this.get(id)
  }

  update(id: string, input: UpdateCategoryInput): Category {
    const existing = this.requireRow(id)
    const nowMs = this.now()
    let name = existing.name
    let color = existing.color
    let archivedAt = existing.archived_at

    if (input.name !== undefined) {
      name = input.name.trim()
      if (name !== existing.name) this.assertNameAvailable(name, id)
    }
    if (input.color !== undefined) color = input.color
    if (input.archived !== undefined) {
      if (input.archived) {
        if (existing.is_preset === 1) {
          throw new AppError('PRESET_IMMUTABLE', '预设词条不能停用，只能修改名称和颜色。')
        }
        if (archivedAt === null) archivedAt = nowMs
      } else {
        archivedAt = null
      }
    }
    this.db
      .prepare(
        `UPDATE categories
         SET name = ?, color = ?, archived_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(name, color, archivedAt, nowMs, id)
    return this.get(id)
  }

  /**
   * Custom categories without history are deleted outright. Categories that
   * already have entries are archived so historical charts keep their names.
   */
  remove(id: string): { outcome: 'deleted' | 'archived'; category: Category | null } {
    const existing = this.requireRow(id)
    if (existing.is_preset === 1) {
      throw new AppError('PRESET_IMMUTABLE', '预设词条不能删除，只能修改名称和颜色。')
    }
    const usage = this.db
      .prepare('SELECT COUNT(*) AS count FROM time_entries WHERE category_id = ?')
      .get(id) as { count: number }
    if (usage.count > 0) {
      if (existing.archived_at === null) {
        this.db
          .prepare('UPDATE categories SET archived_at = ?, updated_at = ? WHERE id = ?')
          .run(this.now(), this.now(), id)
      }
      return { outcome: 'archived', category: this.get(id) }
    }
    this.db.prepare('DELETE FROM categories WHERE id = ?').run(id)
    recordTombstone(this.db, 'category', id, this.now())
    return { outcome: 'deleted', category: null }
  }

  private requireRow(id: string): CategoryRow {
    const row = this.db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as
      | CategoryRow
      | undefined
    if (!row) throw new AppError('NOT_FOUND', '这个词条不存在或已被删除。')
    return row
  }

  private assertNameAvailable(name: string, exceptId?: string): void {
    const rows = this.db.prepare('SELECT id, name FROM categories').all() as Array<{
      id: string
      name: string
    }>
    const normalized = name.toLocaleLowerCase()
    const duplicate = rows.some(
      (row) => row.id !== exceptId && row.name.toLocaleLowerCase() === normalized
    )
    if (duplicate) {
      throw new AppError('VALIDATION', `已经存在名为「${name}」的词条了。`, {
        field: 'name'
      })
    }
  }
}
