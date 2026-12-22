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
  },
  {
    version: 3,
    name: 'planning-chat-habits-box',
    up(db) {
      db.exec(`
        ALTER TABLE commitments ADD COLUMN estimated_minutes INTEGER;
        ALTER TABLE commitments ADD COLUMN wait_reason TEXT;
        ALTER TABLE commitments ADD COLUMN importance INTEGER;

        CREATE TABLE sync_tombstones_v3 (
          entity TEXT NOT NULL CHECK (entity IN (
            'category', 'entry', 'commitment', 'report',
            'habit', 'habitCheckin', 'idea', 'conversation', 'message'
          )),
          id TEXT NOT NULL,
          deleted_at INTEGER NOT NULL,
          PRIMARY KEY (entity, id)
        );
        INSERT INTO sync_tombstones_v3 (entity, id, deleted_at)
          SELECT entity, id, deleted_at FROM sync_tombstones;
        DROP TABLE sync_tombstones;
        ALTER TABLE sync_tombstones_v3 RENAME TO sync_tombstones;

        CREATE TABLE IF NOT EXISTS habits (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          color TEXT NOT NULL,
          icon TEXT NOT NULL DEFAULT 'sparkles',
          weekdays_json TEXT NOT NULL,
          archived_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS habit_checkins (
          id TEXT PRIMARY KEY,
          habit_id TEXT NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
          date_key TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          UNIQUE (habit_id, date_key)
        );
        CREATE INDEX IF NOT EXISTS idx_habit_checkins_date ON habit_checkins (date_key);

        CREATE TABLE IF NOT EXISTS ideas (
          id TEXT PRIMARY KEY,
          content TEXT NOT NULL,
          tags_json TEXT NOT NULL DEFAULT '[]',
          pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
          archived_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_conversations (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          context_insight_ids_json TEXT NOT NULL DEFAULT '[]',
          model TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS ai_chat_messages (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
          role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
          content TEXT NOT NULL,
          model TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_chat_messages_conversation
          ON ai_chat_messages (conversation_id, created_at);
      `)
    }
  },
  {
    version: 4,
    name: 'commitment-progress',
    up(db) {
      db.exec(`
        ALTER TABLE commitments ADD COLUMN current_stage TEXT;
        ALTER TABLE commitments ADD COLUMN stage_updated_at INTEGER;

        CREATE TABLE IF NOT EXISTS commitment_progress (
          id TEXT PRIMARY KEY,
          commitment_id TEXT NOT NULL REFERENCES commitments(id) ON DELETE CASCADE,
          text TEXT NOT NULL CHECK (length(trim(text)) > 0),
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_commitment_progress_commitment
          ON commitment_progress (commitment_id, created_at);
      `)
    }
  }
]
