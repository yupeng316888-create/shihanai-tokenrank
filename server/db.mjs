import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

/** Convert node:sqlite values (which may be BigInt or number) safely to JS numbers/primitives. */
export function normalizeRow(row) {
  if (!row || typeof row !== 'object') return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = typeof v === 'bigint' ? Number(v) : v;
  }
  return out;
}

/**
 * Open and initialize the SQLite database in WAL mode with schema applied.
 * @param {string} dbPath
 */
export function openDatabase(dbPath) {
  const target = dbPath || path.resolve(__dirname, '../data/tokenrank.db');
  if (target !== ':memory:') {
    fs.mkdirSync(path.dirname(target), { recursive: true });
  }
  const raw = new DatabaseSync(target);
  raw.exec('PRAGMA journal_mode = WAL;');
  raw.exec('PRAGMA synchronous = NORMAL;');
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec('PRAGMA busy_timeout = 5000;');
  raw.exec(SCHEMA_SQL);

  // Idempotent migration: track whether a device has synced directly to this server
  const deviceCols = raw.prepare('PRAGMA table_info(collector_device)').all();
  if (!deviceCols.some((col) => col.name === 'synced_here')) {
    raw.exec('ALTER TABLE collector_device ADD COLUMN synced_here INTEGER NOT NULL DEFAULT 0;');
    // Devices seen after initial shihanai.com/tokenrank go-live (2026-12-02T02:14:00Z) are already synced here
    raw.exec(
      "UPDATE collector_device SET synced_here = 1 WHERE last_seen_at >= '2026-12-02T02:14:00.000Z';",
    );
  }

  return {
    raw,
    path: target,
    prepare(sql) {
      const stmt = raw.prepare(sql);
      return {
        get(...params) {
          return normalizeRow(stmt.get(...params));
        },
        all(...params) {
          return stmt.all(...params).map(normalizeRow);
        },
        run(...params) {
          const res = stmt.run(...params);
          return {
            changes: typeof res.changes === 'bigint' ? Number(res.changes) : Number(res.changes || 0),
            lastInsertRowid:
              typeof res.lastInsertRowid === 'bigint'
                ? Number(res.lastInsertRowid)
                : Number(res.lastInsertRowid || 0),
          };
        },
      };
    },
    transaction(fn) {
      raw.exec('BEGIN IMMEDIATE;');
      try {
        const result = fn();
        raw.exec('COMMIT;');
        return result;
      } catch (err) {
        try {
          raw.exec('ROLLBACK;');
        } catch {
          // ignore rollback failure
        }
        throw err;
      }
    },
    close() {
      raw.close();
    },
  };
}
