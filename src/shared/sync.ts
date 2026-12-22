import { z } from 'zod'
import { aiReportContentSchema, colorSchema, dateKeySchema, horizonKeySchema } from './contracts'
import { PRESET_CATEGORIES } from './constants'
import type {
  AiReport,
  AiSnapshot,
  Category,
  Commitment,
  CommitmentProgress,
  MergeStats,
  StoredTimeEntry,
  SyncEntity,
  SyncPayload,
  SyncTombstone
} from './types'

export const SYNC_FORMAT = 'shijian-sync' as const
export const SYNC_VERSION = 3 as const
export const SYNC_FILE_NAME = 'shijian-sync.json'
export const SYNC_TOMBSTONE_TABLE = 'sync_tombstones'

const nonNegativeInt = z.number().int().nonnegative()
const nullableTimestamp = nonNegativeInt.nullable()
const noteSchema = z.string().max(300).nullable()
const detailsSchema = z.string().max(1000).nullable()

const categorySchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().trim().min(1).max(20),
  color: colorSchema,
  isPreset: z.boolean(),
  sortOrder: z.number().int(),
  archivedAt: nullableTimestamp,
  createdAt: nonNegativeInt,
  updatedAt: nonNegativeInt
})

const entrySchema = z.object({
  id: z.string().min(1).max(120),
  categoryId: z.string().min(1).max(120),
  startAt: nonNegativeInt,
  endAt: nonNegativeInt,
  note: noteSchema,
  createdAt: nonNegativeInt,
  updatedAt: nonNegativeInt
})

const commitmentSchema = z.object({
  id: z.string().min(1).max(120),
  horizonKey: horizonKeySchema,
  title: z.string().trim().min(1).max(100),
  details: detailsSchema,
  targetDate: dateKeySchema.nullable(),
  estimatedMinutes: z.number().int().min(1).max(10080).nullable().optional().default(null),
  waitReason: z.string().max(500).nullable().optional().default(null),
  importance: z.number().int().min(1).max(10).nullable().optional().default(null),
  currentStage: z.string().trim().max(160).nullable().optional().default(null),
  stageUpdatedAt: nullableTimestamp.optional().default(null),
  done: z.boolean(),
  completedAt: nullableTimestamp,
  sortOrder: z.number().int(),
  createdAt: nonNegativeInt,
  updatedAt: nonNegativeInt
})

const commitmentProgressSchema = z.object({
  id: z.string().min(1).max(120),
  commitmentId: z.string().min(1).max(120),
  text: z.string().trim().min(1).max(160),
  createdAt: nonNegativeInt
})

const habitSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().trim().min(1).max(40),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  icon: z.string().trim().min(1).max(30).optional().default('sparkles'),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1),
  archivedAt: nullableTimestamp,
  createdAt: nonNegativeInt,
  updatedAt: nonNegativeInt
})

const habitCheckinSchema = z.object({
  id: z.string().min(1).max(200),
  habitId: z.string().min(1).max(120),
  dateKey: dateKeySchema,
  createdAt: nonNegativeInt
})

const ideaSchema = z.object({
  id: z.string().min(1).max(120),
  content: z.string().trim().min(1).max(2000),
  tags: z.array(z.string().min(1).max(20)).max(8).optional().default([]),
  pinned: z.boolean(),
  archivedAt: nullableTimestamp,
  createdAt: nonNegativeInt,
  updatedAt: nonNegativeInt
})

const conversationSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().trim().min(1).max(60),
  contextInsightIds: z.array(z.string().min(1).max(120)).max(5).optional().default([]),
  model: z.string().max(100).nullable().optional().default(null),
  createdAt: nonNegativeInt,
  updatedAt: nonNegativeInt
})

const chatMessageSchema = z.object({
  id: z.string().min(1).max(120),
  conversationId: z.string().min(1).max(120),
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(12000),
  model: z.string().max(100).nullable().optional().default(null),
  createdAt: nonNegativeInt,
  updatedAt: nonNegativeInt
})

const snapshotSchema = z.custom<AiSnapshot>((value) => {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<AiSnapshot>
  return (
    typeof candidate.generatedAt === 'string' &&
    typeof candidate.coverage === 'number' &&
    typeof candidate.recordedHours === 'number' &&
    typeof candidate.range === 'object' &&
    candidate.range !== null &&
    Array.isArray(candidate.byCategory) &&
    Array.isArray(candidate.days)
  )
})

const reportSchema = z.object({
  id: z.string().min(1).max(120),
  startDate: dateKeySchema,
  endDate: dateKeySchema,
  model: z.string().trim().min(1).max(100),
  includeCommitments: z.boolean(),
  content: aiReportContentSchema,
  snapshot: snapshotSchema,
  createdAt: nonNegativeInt
})

const entitySchema = z.enum([
  'category',
  'entry',
  'commitment',
  'report',
  'habit',
  'habitCheckin',
  'idea',
  'conversation',
  'message'
])

const tombstoneSchema = z.object({
  entity: entitySchema,
  id: z.string().min(1).max(120),
  deletedAt: nonNegativeInt
})

export const syncPayloadSchema = z
  .object({
    format: z.literal(SYNC_FORMAT),
    version: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    exportedAt: nonNegativeInt,
    categories: z.array(categorySchema).max(1000),
    entries: z.array(entrySchema).max(100_000),
    commitments: z.array(commitmentSchema).max(10_000),
    commitmentProgress: z.array(commitmentProgressSchema).max(100_000).optional().default([]),
    reports: z.array(reportSchema).max(10_000),
    habits: z.array(habitSchema).max(1000).optional().default([]),
    habitCheckins: z.array(habitCheckinSchema).max(100_000).optional().default([]),
    ideas: z.array(ideaSchema).max(10_000).optional().default([]),
    conversations: z.array(conversationSchema).max(5000).optional().default([]),
    messages: z.array(chatMessageSchema).max(100_000).optional().default([]),
    tombstones: z.array(tombstoneSchema).max(200_000)
  })
  .superRefine((payload, ctx) => {
    const categoryIds = new Set(payload.categories.map((item) => item.id))
    for (const [index, entry] of payload.entries.entries()) {
      if (entry.endAt <= entry.startAt) {
        ctx.addIssue({
          code: 'custom',
          message: `entries.${index}: 结束时间必须晚于开始时间`,
          path: ['entries', index, 'endAt']
        })
      }
      if (!categoryIds.has(entry.categoryId)) {
        ctx.addIssue({
          code: 'custom',
          message: `entries.${index}: 词条不存在（${entry.categoryId}）`,
          path: ['entries', index, 'categoryId']
        })
      }
    }
  })

export function parseSyncPayloadText(text: string): SyncPayload {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new Error('同步文件是空的。')
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('这不是有效的 JSON 同步文件，请确认选择了「时笺」导出的 shijian-sync.json。')
  }
  const result = syncPayloadSchema.safeParse(json)
  if (!result.success) {
    const first = result.error.issues[0]
    const where = first?.path.join('.') || '文件'
    throw new Error(`同步文件格式不正确（${where}：${first?.message ?? '未知错误'}）。`)
  }
  return normalizePayload(result.data)
}

function sortTombstones(tombstones: SyncTombstone[]): SyncTombstone[] {
  return [...tombstones].sort(
    (a, b) => a.entity.localeCompare(b.entity) || a.id.localeCompare(b.id) || a.deletedAt - b.deletedAt
  )
}

export function normalizePayload(payload: SyncPayload): SyncPayload {
  // v1.1 exports did not contain habits/ideas/chat fields. Treat them as empty
  // collections when normalizing so older plaintext sync files remain readable.
  const habits = payload.habits ?? []
  const habitCheckins = payload.habitCheckins ?? []
  const ideas = payload.ideas ?? []
  const conversations = payload.conversations ?? []
  const messages = payload.messages ?? []
  const commitmentProgress = payload.commitmentProgress ?? []
  return {
    format: SYNC_FORMAT,
    version: SYNC_VERSION,
    exportedAt: payload.exportedAt,
    categories: [...payload.categories].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id)
    ),
    entries: [...payload.entries].sort(
      (a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id)
    ),
    commitments: [...payload.commitments].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
    ),
    commitmentProgress: [...commitmentProgress].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
    ),
    reports: [...payload.reports].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
    ),
    habits: [...habits].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
    ),
    habitCheckins: [...habitCheckins].sort(
      (a, b) => a.dateKey.localeCompare(b.dateKey) || a.id.localeCompare(b.id)
    ),
    ideas: [...ideas].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
    ),
    conversations: [...conversations].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
    ),
    messages: [...messages].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
    ),
    tombstones: sortTombstones(payload.tombstones)
  }
}

export function countPayload(payload: SyncPayload): MergeStats['counts'] {
  return {
    categories: payload.categories.length,
    entries: payload.entries.length,
    commitments: payload.commitments.length,
    commitmentProgress: payload.commitmentProgress?.length ?? 0,
    reports: payload.reports.length,
    habits: payload.habits?.length ?? 0,
    habitCheckins: payload.habitCheckins?.length ?? 0,
    ideas: payload.ideas?.length ?? 0,
    conversations: payload.conversations?.length ?? 0,
    messages: payload.messages?.length ?? 0,
    tombstones: payload.tombstones.length
  }
}

/** Stable representation used to answer "did anything except exportedAt change?". */
export function canonicalPayload(payload: SyncPayload): string {
  const normalized = normalizePayload(payload)
  return JSON.stringify({ ...normalized, exportedAt: 0 })
}

export function payloadsEqual(a: SyncPayload, b: SyncPayload): boolean {
  return canonicalPayload(a) === canonicalPayload(b)
}

function presetId(id: string): boolean {
  return PRESET_CATEGORIES.some((category) => category.id === id)
}

function defaultPresetCategory(id: string, order: number): Category {
  const preset = PRESET_CATEGORIES.find((category) => category.id === id)
  if (!preset) throw new Error(`Unknown preset category: ${id}`)
  return {
    id: preset.id,
    name: preset.name,
    color: preset.color,
    isPreset: true,
    sortOrder: order,
    archivedAt: null,
    createdAt: 0,
    updatedAt: 0
  }
}

function pickNewer<T>(local: T | undefined, remote: T | undefined, version: (item: T) => number): T | undefined {
  if (local === undefined) return remote
  if (remote === undefined) return local
  const localVersion = version(local)
  const remoteVersion = version(remote)
  if (localVersion !== remoteVersion) return localVersion > remoteVersion ? local : remote
  // Same-millisecond concurrent edits: pick a deterministic winner so every
  // device converges on the same bytes even when clocks collide.
  return JSON.stringify(local) >= JSON.stringify(remote) ? local : remote
}

/**
 * Three-way-friendly, commutative merge of two full snapshots.
 *
 * - Records are last-write-wins on updatedAt (reports use createdAt).
 * - Deletions are max-merged tombstones and win ties against same-ms edits.
 * - Preset categories can never be deleted.
 * - Result is normalized and independent of argument order (except tie
 *   preference when both sides have byte-identical version stamps, which is
 *   itself resolved deterministically).
 */
export function mergePayloads(
  localInput: SyncPayload,
  remoteInput: SyncPayload
): { payload: SyncPayload; stats: MergeStats } {
  const local = normalizePayload(localInput)
  const remote = normalizePayload(remoteInput)

  const tombstoneMap = new Map<string, SyncTombstone>()
  for (const tombstone of [...local.tombstones, ...remote.tombstones]) {
    const key = `${tombstone.entity}:${tombstone.id}`
    const existing = tombstoneMap.get(key)
    if (!existing || tombstone.deletedAt > existing.deletedAt) {
      tombstoneMap.set(key, tombstone)
    }
  }

  let added = 0
  let updated = 0
  let deleted = 0

  const mergeCollection = <T extends { id: string }>(
    entity: SyncEntity | null,
    localItems: T[],
    remoteItems: T[],
    version: (item: T) => number,
    protect?: (id: string) => boolean
  ): T[] => {
    const localById = new Map(localItems.map((item) => [item.id, item]))
    const remoteById = new Map(remoteItems.map((item) => [item.id, item]))
    const ids = new Set([...localById.keys(), ...remoteById.keys()])
    const result: T[] = []
    for (const id of ids) {
      const localItem = localById.get(id)
      const remoteItem = remoteById.get(id)
      const winner = pickNewer(localItem, remoteItem, version)
      if (winner === undefined) continue
      const tombstone = entity ? tombstoneMap.get(`${entity}:${id}`) : undefined
      const isProtected = protect?.(id) === true
      if (!isProtected && tombstone && tombstone.deletedAt >= version(winner)) {
        if (localItem !== undefined) deleted += 1
        continue
      }
      result.push(winner)
      if (localItem === undefined) {
        added += 1
      } else if (JSON.stringify(localItem) !== JSON.stringify(winner)) {
        updated += 1
      }
    }
    return result
  }

  const categories = mergeCollection(
    'category',
    local.categories,
    remote.categories,
    (item) => item.updatedAt,
    presetId
  )
  // A valid workspace always has the five built-in vocabulary entries.
  for (const [index, preset] of PRESET_CATEGORIES.entries()) {
    if (!categories.some((category) => category.id === preset.id)) {
      categories.push(defaultPresetCategory(preset.id, index + 1))
      added += 1
    }
  }

  const entries = mergeCollection(
    'entry',
    local.entries,
    remote.entries,
    (item) => item.updatedAt
  )
  const commitments = mergeCollection(
    'commitment',
    local.commitments,
    remote.commitments,
    (item) => item.updatedAt
  )
  // Progress entries are append-only children of commitments. They have no
  // tombstones of their own; removing a commitment (or its tombstone winning)
  // simply drops its orphaned history from the merged snapshot.
  const commitmentIds = new Set(commitments.map((item) => item.id))
  const commitmentProgress = mergeCollection(
    null,
    (local.commitmentProgress ?? []).filter((item) => commitmentIds.has(item.commitmentId)),
    (remote.commitmentProgress ?? []).filter((item) => commitmentIds.has(item.commitmentId)),
    (item) => item.createdAt
  )
  const reports = mergeCollection('report', local.reports, remote.reports, (item) => item.createdAt)
  const habits = mergeCollection('habit', local.habits, remote.habits, (item) => item.updatedAt)
  const habitCheckins = mergeCollection(
    'habitCheckin',
    local.habitCheckins,
    remote.habitCheckins,
    (item) => item.createdAt
  )
  const ideas = mergeCollection('idea', local.ideas, remote.ideas, (item) => item.updatedAt)
  const conversations = mergeCollection(
    'conversation',
    local.conversations,
    remote.conversations,
    (item) => item.updatedAt
  )
  const messages = mergeCollection('message', local.messages, remote.messages, (item) => item.updatedAt)
  const tombstones = sortTombstones([...tombstoneMap.values()])

  const payload = normalizePayload({
    format: SYNC_FORMAT,
    version: SYNC_VERSION,
    exportedAt: Math.max(local.exportedAt, remote.exportedAt),
    categories,
    entries,
    commitments,
    commitmentProgress,
    reports,
    habits,
    habitCheckins,
    ideas,
    conversations,
    messages,
    tombstones
  })
  const unchanged = payloadsEqual(local, payload)
  return {
    payload,
    stats: {
      added,
      updated,
      deleted,
      changed: !unchanged,
      counts: countPayload(payload)
    }
  }
}

/** Highest tombstone timestamp per entity:id, used by storage adapters. */
export function tombstoneIndex(tombstones: SyncTombstone[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const tombstone of tombstones) {
    const key = `${tombstone.entity}:${tombstone.id}`
    map.set(key, Math.max(map.get(key) ?? 0, tombstone.deletedAt))
  }
  return map
}

/** Type helpers for storage adapters building snapshots from rows. */
export type SyncStoredEntry = StoredTimeEntry
export type SyncStoredReport = AiReport
