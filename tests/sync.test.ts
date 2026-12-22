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
  CommitmentProgress,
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
    estimatedMinutes: null,
    waitReason: null,
    importance: null,
    currentStage: null,
    stageUpdatedAt: null,
    done: false,
    completedAt: null,
    sortOrder: 0,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

function progress(id: string, overrides: Partial<CommitmentProgress> = {}): CommitmentProgress {
  return {
    id,
    commitmentId: 'c1',
    text: '初稿完成',
    createdAt: 1000,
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
    commitmentProgress: [progress('p1')],
    reports: [],
    habits: [],
    habitCheckins: [],
    ideas: [],
    conversations: [],
    messages: [],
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
      commitmentProgress: 1,
      reports: 0,
      habits: 0,
      habitCheckins: 0,
      ideas: 0,
      conversations: 0,
      messages: 0,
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

  it('still accepts a legacy v1 file without the newer planning and progress fields', () => {
    const legacy = {
      ...payload(),
      version: 1,
      commitments: [
        {
          id: 'old-1',
          horizonKey: 'todo',
          title: '旧版本的任务',
          details: null,
          targetDate: null,
          done: false,
          completedAt: null,
          sortOrder: 0,
          createdAt: 1000,
          updatedAt: 1000
        }
      ]
    } as unknown as Record<string, unknown>
    delete legacy.commitmentProgress

    const parsed = parseSyncPayloadText(JSON.stringify(legacy))
    // Parsed payloads are upgraded to the current in-memory format.
    expect(parsed.version).toBe(SYNC_VERSION)
    expect(parsed.commitmentProgress).toEqual([])
    expect(parsed.commitments[0]).toMatchObject({
      id: 'old-1',
      details: null,
      estimatedMinutes: null,
      waitReason: null,
      importance: null,
      currentStage: null,
      stageUpdatedAt: null
    })
    const merged = mergePayloads(payload({ commitments: [], commitmentProgress: [] }), parsed)
    expect(merged.payload.commitments.map((item) => item.id)).toEqual(['old-1'])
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

  it('unions progress notes as an append-only log and drops orphans', () => {
    const local = payload({
      commitmentProgress: [
        progress('p1', { createdAt: 1000 }),
        progress('p2', { text: '已提交，等待审批回复', createdAt: 3000 })
      ]
    })
    const remote = payload({
      commitmentProgress: [
        progress('p1', { createdAt: 1000 }),
        progress('p2', { text: '已提交，等待审批回复', createdAt: 3000 }),
        // Same wording at the same millisecond is still a separate step with its own id.
        progress('p3', { text: '已提交，等待审批回复', createdAt: 3000 }),
        progress('p4', { text: '已获批准', createdAt: 4000 }),
        progress('p-orphan', { commitmentId: 'missing', createdAt: 5000 })
      ]
    })

    const result = mergePayloads(local, remote)
    expect(result.payload.commitmentProgress.map((item) => item.id)).toEqual(['p1', 'p2', 'p3', 'p4'])
    expect(result.stats.added).toBe(2)
    expect(result.stats.changed).toBe(true)

    // Deleting the commitment wins over both its older record and its progress notes.
    const deleted = mergePayloads(
      result.payload,
      payload({
        commitments: [],
        commitmentProgress: [],
        tombstones: [{ entity: 'commitment', id: 'c1', deletedAt: 9000 }]
      })
    )
    expect(deleted.payload.commitments).toEqual([])
    expect(deleted.payload.commitmentProgress).toEqual([])
    expect(deleted.stats.deleted).toBe(1)
  })
})
