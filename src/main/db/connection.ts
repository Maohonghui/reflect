import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migrations, type Migration } from './migrations'

export function openDatabase(
  dbPath: string,
  now: () => number = Date.now,
  customMigrations: Migration[] = migrations
): DatabaseSync {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true })
  }
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 5000;')
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;')
  }
  try {
    runMigrations(db, now, customMigrations)
  } catch (error) {
    // A failed migration must not leak the SQLite handle: on Windows an open
    // handle keeps the database (and its WAL files) locked after startup fails.
    db.close()
    throw error
  }
  return db
}

export function runMigrations(
  db: DatabaseSync,
  now: () => number = Date.now,
  customMigrations: Migration[] = migrations
): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `)
  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{
    version: number
  }>
  const applied = new Set(appliedRows.map((row) => row.version))
  const sorted = [...customMigrations].sort((a, b) => a.version - b.version)
  for (const migration of sorted) {
    if (applied.has(migration.version)) continue
    db.exec('BEGIN IMMEDIATE;')
    try {
      migration.up(db, now())
      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(migration.version, migration.name, now())
      db.exec('COMMIT;')
    } catch (error) {
      db.exec('ROLLBACK;')
      throw error
    }
  }
}
