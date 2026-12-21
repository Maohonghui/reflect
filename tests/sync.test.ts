import { describe, expect, it } from 'vitest'
import {
  SYNC_FORMAT,
  SYNC_VERSION,
  countPayload,
  mergePayloads,
  parseSyncPayloadText,
  payloadsEqual
} from '@shared/sync'
import { PRESET_CATEGORIES } from '@shared/constants'
import type {
  Category,
  Commitment,
  StoredTimeEntry,
  SyncPayload,
  SyncTombstone
} from '@shared/types'

function category(id: string, overrides: Partial<Category> = {}): Category {
  return {
    id,
    name: '阅读',
    color: '#3B82A0',
    isPreset: false,
    sortOrder: 10,
    archivedAt: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

function entry(id: string, overrides: Partial<StoredTimeEntry> = {}): StoredTimeEntry {
  return {
    id,
    categoryId: 'preset-work',
    startAt: 1_000_000,
    endAt: 1_600_000,
    note: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

function commitment(id: string, overrides: Partial<Commitment> = {}): Commitment {
  return {
    id,
    horizonKey: 'todo',
    title: '整理本周记录',
    details: null,
    targetDate: null,
    done: false,
    completedAt: null,
    sortOrder: 0,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

function payload(overrides: Partial<SyncPayload> = {}): SyncPayload {
  const presets: Category[] = PRESET_CATEGORIES.map((item, index) => ({
    id: item.id,
    name: item.name,
    color: item.color,
    isPreset: true,
    sortOrder: index + 1,
    archivedAt: null,
    createdAt: 0,
    updatedAt: 0
  }))
  return {
    format: SYNC_FORMAT,
    version: SYNC_VERSION,
    exportedAt: 5000,
    categories: [...presets, category('reading')],
    entries: [entry('e1')],
    commitments: [commitment('c1')],
    reports: [],
    tombstones: [],
    ...overrides
  }
}

describe('plaintext sync payload validation', () => {
  it('parses a valid export and normalizes ordering', () => {
    const parsed = parseSyncPayloadText(JSON.stringify(payload()))
    expect(countPayload(parsed)).toEqual({
      categories: 6,
      entries: 1,
      commitments: 1,
      reports: 0,
      tombstones: 0
    })
  })

  it('rejects malformed JSON, wrong format and dangling categories', () => {
    expect(() => parseSyncPayloadText('')).toThrow('同步文件是空的')
    expect(() => parseSyncPayloadText('{oops')).toThrow('不是有效的 JSON')
    expect(() => parseSyncPayloadText(JSON.stringify({ ...payload(), format: 'other' }))).toThrow(
      '同步文件格式不正确'
    )
    expect(() =>
      parseSyncPayloadText(JSON.stringify(payload({ entries: [entry('e1', { categoryId: 'missing' })] })))
    ).toThrow('词条不存在')
    expect(() =>
      parseSyncPayloadText(
        JSON.stringify(payload({ entries: [entry('e1', { startAt: 2000, endAt: 1000 })] }))
      )
    ).toThrow('结束时间必须晚于开始时间')
  })
})

describe('snapshot merge', () => {
  it('keeps the newer version and unions disjoint records', () => {
    const local = payload({ entries: [entry('e1', { note: '旧内容', updatedAt: 2000 })] })
    const remote = payload({
      entries: [
        entry('e1', { note: '新内容', updatedAt: 3000 }),
        entry('e2', { startAt: 2_000_000, endAt: 2_600_000 })
      ]
    })
    const result = mergePayloads(local, remote)
    expect(result.payload.entries.map((item) => item.id).sort()).toEqual(['e1', 'e2'])
    expect(result.payload.entries.find((item) => item.id === 'e1')?.note).toBe('新内容')
    expect(result.stats.added).toBe(1)
    expect(result.stats.updated).toBe(1)
    expect(result.stats.changed).toBe(true)
  })

  it('lets tombstones win over older or same-millisecond edits, but not newer ones', () => {
    const tombstone: SyncTombstone = { entity: 'entry', id: 'e1', deletedAt: 2000 }
    const deleted = mergePayloads(
      payload({ entries: [entry('e1', { updatedAt: 2000 })] }),
      payload({ entries: [], tombstones: [tombstone] })
    )
    expect(deleted.payload.entries).toHaveLength(0)
    expect(deleted.stats.deleted).toBe(1)
    expect(deleted.payload.tombstones).toEqual([tombstone])

    const revived = mergePayloads(
      payload({ entries: [entry('e1', { updatedAt: 3000 })] }),
      payload({ entries: [], tombstones: [tombstone] })
    )
    expect(revived.payload.entries).toHaveLength(1)
  })

  it('never deletes preset categories and restores missing presets', () => {
    const malformed = payload({
      categories: [],
      entries: [],
      tombstones: [{ entity: 'category', id: 'preset-work', deletedAt: 9999 }]
    })
    // Parsing rejects dangling entries, so remove the entry for this fixture.
    const clean = { ...malformed, entries: [] }
    const result = mergePayloads(payload({ entries: [] }), clean)
    expect(result.payload.categories.map((item) => item.id)).toContain('preset-work')
    expect(result.payload.tombstones).toHaveLength(1)
  })

  it('is deterministic, converges after one exchange and detects no-op merges', () => {
    const remote = payload({
      commitments: [commitment('c1', { done: true, completedAt: 4000, updatedAt: 4000 })],
      entries: [entry('e1'), entry('e2', { updatedAt: 5000 })]
    })
    const first = mergePayloads(payload(), remote)
    const again = mergePayloads(first.payload, remote)
    expect(again.stats.changed).toBe(false)
    expect(payloadsEqual(first.payload, again.payload)).toBe(true)
    expect(payloadsEqual(first.payload, mergePayloads(remote, payload()).payload)).toBe(true)
  })
})
