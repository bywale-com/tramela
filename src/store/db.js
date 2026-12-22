import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS_DIR = new URL('./migrations/', import.meta.url);

export function openDb(dataDir, { now = () => Date.now() } = {}) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'tramela.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
  migrate(db, now);
  return db;
}

function migrate(db, now) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  // Table rebuilds need foreign keys off (cannot be toggled inside a transaction); verified after.
  db.exec('PRAGMA foreign_keys = OFF');
  for (const file of files) {
    const version = Number(file.slice(0, 3));
    tx(db, () => {
      if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(version)) return;
      db.exec(readFileSync(new URL(file, MIGRATIONS_DIR), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(version, file, new Date(now()).toISOString());
      const broken = db.prepare('PRAGMA foreign_key_check').all();
      if (broken.length) throw new Error(`migration ${file} broke ${broken.length} foreign keys`);
    });
  }
  db.exec('PRAGMA foreign_keys = ON');
}

let depth = 0;
/** Runs fn inside BEGIN IMMEDIATE … COMMIT (write lock up front; safe across processes). */
export function tx(db, fn) {
  if (depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw err;
  } finally {
    depth--;
  }
}
