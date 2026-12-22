import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { CreateIdeaInput, ListIdeasInput, UpdateIdeaInput } from '@shared/contracts'
import type { Idea } from '@shared/types'
import { AppError } from '../errors'
import { recordTombstone } from './sync/tombstones'

interface IdeaRow {
  id: string
  content: string
  tags_json: string
  pinned: number
  archived_at: number | null
  created_at: number
  updated_at: number
}

export class IdeasService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now
  ) {}

  list(input: Partial<ListIdeasInput> = {}): Idea[] {
    const includeArchived = input.includeArchived ?? false
    const query = input.query?.toLocaleLowerCase() ?? ''
    const tag = input.tag?.replace(/^#/, '').toLocaleLowerCase() ?? ''
    const rows = this.db.prepare('SELECT * FROM ideas').all() as unknown as IdeaRow[]
    return rows
      .map(mapIdea)
      .filter((idea) => includeArchived || idea.archivedAt === null)
      .filter((idea) => !query || idea.content.toLocaleLowerCase().includes(query) || idea.tags.some((t) => t.toLocaleLowerCase().includes(query)))
      .filter((idea) => !tag || idea.tags.some((t) => t.toLocaleLowerCase() === tag))
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        return b.updatedAt - a.updatedAt
      })
  }

  get(id: string): Idea {
    return mapIdea(this.requireRow(id))
  }

  create(input: CreateIdeaInput): Idea {
    const nowMs = this.now()
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO ideas (id, content, tags_json, pinned, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, 0, NULL, ?, ?)`
      )
      .run(id, input.content, JSON.stringify(input.tags ?? []), nowMs, nowMs)
    return this.get(id)
  }

  update(id: string, input: UpdateIdeaInput): Idea {
    const existing = this.requireRow(id)
    const nowMs = this.now()
    this.db
      .prepare(
        `UPDATE ideas SET content = ?, tags_json = ?, pinned = ?, archived_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.content ?? existing.content,
        input.tags !== undefined ? JSON.stringify(input.tags) : existing.tags_json,
        input.pinned === undefined ? existing.pinned : input.pinned ? 1 : 0,
        input.archived === undefined ? existing.archived_at : input.archived ? (existing.archived_at ?? nowMs) : null,
        nowMs,
        id
      )
    return this.get(id)
  }

  remove(id: string): { id: string } {
    this.requireRow(id)
    this.db.prepare('DELETE FROM ideas WHERE id = ?').run(id)
    recordTombstone(this.db, 'idea', id, this.now())
    return { id }
  }

  private requireRow(id: string): IdeaRow {
    const row = this.db.prepare('SELECT * FROM ideas WHERE id = ?').get(id) as IdeaRow | undefined
    if (!row) throw new AppError('NOT_FOUND', '这条点子不存在或已被删除。')
    return row
  }
}

function parseTags(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function mapIdea(row: IdeaRow): Idea {
  return {
    id: row.id,
    content: row.content,
    tags: parseTags(row.tags_json),
    pinned: row.pinned === 1,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}
