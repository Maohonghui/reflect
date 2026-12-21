import type { DatabaseSync } from 'node:sqlite'
import { HORIZON_SEEDS, PRESET_CATEGORIES } from '@shared/constants'

export interface Migration {
  version: number
  name: string
  up: (db: DatabaseSync, nowMs: number) => void
}

export const migrations: Migration[] = [
  {
    version: 1,
    name: 'initial-schema-and-seeds',
    up(db, nowMs) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS categories (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL CHECK (length(trim(name)) > 0),
          color TEXT NOT NULL,
          is_preset INTEGER NOT NULL DEFAULT 0 CHECK (is_preset IN (0, 1)),
          sort_order INTEGER NOT NULL DEFAULT 0,
          archived_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS time_entries (
          id TEXT PRIMARY KEY,
          category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
          start_at INTEGER NOT NULL,
          end_at INTEGER NOT NULL,
          note TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          CHECK (end_at > start_at)
        );
        CREATE INDEX IF NOT EXISTS idx_entries_interval
          ON time_entries (start_at, end_at);
        CREATE INDEX IF NOT EXISTS idx_entries_category
          ON time_entries (category_id);

        CREATE TABLE IF NOT EXISTS horizons (
          key TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          zh_name TEXT NOT NULL,
          description TEXT NOT NULL,
          placeholder TEXT NOT NULL,
          color TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS commitments (
          id TEXT PRIMARY KEY,
          horizon_key TEXT NOT NULL REFERENCES horizons(key) ON DELETE RESTRICT,
          title TEXT NOT NULL CHECK (length(trim(title)) > 0),
          details TEXT,
          target_date TEXT,
          done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
          completed_at INTEGER,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_commitments_horizon
          ON commitments (horizon_key, done);

        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_reports (
          id TEXT PRIMARY KEY,
          start_date TEXT NOT NULL,
          end_date TEXT NOT NULL,
          model TEXT NOT NULL,
          include_commitments INTEGER NOT NULL DEFAULT 0 CHECK (include_commitments IN (0, 1)),
          snapshot_json TEXT NOT NULL,
          content_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_reports_created
          ON ai_reports (created_at DESC);
      `)

      const insertCategory = db.prepare(
        `INSERT INTO categories (id, name, color, is_preset, sort_order, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, 1, ?, NULL, ?, ?)`
      )
      PRESET_CATEGORIES.forEach((category, index) => {
        insertCategory.run(category.id, category.name, category.color, index + 1, nowMs, nowMs)
      })

      const insertHorizon = db.prepare(
        `INSERT INTO horizons (key, name, zh_name, description, placeholder, color, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      for (const horizon of HORIZON_SEEDS) {
        insertHorizon.run(
          horizon.key,
          horizon.name,
          horizon.zhName,
          horizon.description,
          horizon.placeholder,
          horizon.color,
          horizon.sortOrder
        )
      }
    }
  },
  {
    version: 2,
    name: 'sync-tombstones',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS sync_tombstones (
          entity TEXT NOT NULL CHECK (entity IN ('category', 'entry', 'commitment', 'report')),
          id TEXT NOT NULL,
          deleted_at INTEGER NOT NULL,
          PRIMARY KEY (entity, id)
        );
      `)
    }
  }
]
