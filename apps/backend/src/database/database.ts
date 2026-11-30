import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { drizzle as proxyDrizzle } from 'drizzle-orm/sqlite-proxy';
import * as schema from './schema.js';

export type DatabaseHandle = ReturnType<typeof proxyDrizzle<typeof schema>>;
const migrations = [
  {
    version: '0001_foundation',
    sql: 'CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL);\nCREATE TABLE IF NOT EXISTS server_metadata (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL);',
  },
];

export async function openDatabase(
  path: string,
  logger?: { info: (obj: object, msg: string) => void },
): Promise<{ client: DatabaseSync; db: DatabaseHandle; close: () => void }> {
  const resolved = path === ':memory:' ? path : resolve(path);
  if (resolved !== ':memory:') await mkdir(dirname(resolved), { recursive: true });
  const client = new DatabaseSync(resolved);
  client.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (resolved !== ':memory:') client.exec('PRAGMA journal_mode = WAL;');
  const db = proxyDrizzle(
    async (sql, params, method) => {
      const statement = client.prepare(sql);
      if (method === 'run') {
        statement.run(...(params as (string | number | bigint | Uint8Array | null)[]));
        return { rows: [] };
      }
      if (method === 'get') {
        const row = statement.get(...(params as (string | number | bigint | Uint8Array | null)[]));
        return { rows: row ? [Object.values(row)] : [] };
      }
      const rows = statement
        .all(...(params as (string | number | bigint | Uint8Array | null)[]))
        .map((row) => Object.values(row));
      return { rows };
    },
    { schema },
  );
  runMigrations(client);
  logger?.info(
    { database: resolved === ':memory:' ? ':memory:' : '[configured path]' },
    'Database ready',
  );
  return { client, db, close: () => client.close() };
}

export function runMigrations(client: DatabaseSync): void {
  client.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)',
  );
  for (const migration of migrations) {
    const alreadyApplied = client
      .prepare('SELECT version FROM schema_migrations WHERE version = ?')
      .get(migration.version);
    if (alreadyApplied) continue;
    client.exec('BEGIN IMMEDIATE');
    try {
      client.exec(migration.sql);
      client
        .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(migration.version, new Date().toISOString());
      client.exec('COMMIT');
    } catch (error) {
      client.exec('ROLLBACK');
      throw error;
    }
  }
}

export function isDatabaseReady(client: DatabaseSync): boolean {
  try {
    return client.prepare('SELECT 1 AS ready').get() !== undefined;
  } catch {
    return false;
  }
}
