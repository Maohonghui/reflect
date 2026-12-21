import type { DatabaseSync } from 'node:sqlite'
import type { SyncEntity } from '@shared/types'

/** Record a deletion timestamp; the newest deletion always survives. */
export function recordTombstone(
  db: DatabaseSync,
  entity: SyncEntity,
  id: string,
  deletedAt: number
): void {
  db.prepare(
    `INSERT INTO sync_tombstones (entity, id, deleted_at)
     VALUES (?, ?, ?)
     ON CONFLICT(entity, id) DO UPDATE SET deleted_at = MAX(deleted_at, excluded.deleted_at)`
  ).run(entity, id, deletedAt)
}
