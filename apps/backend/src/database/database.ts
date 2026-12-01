import { existsSync, readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { drizzle as proxyDrizzle } from 'drizzle-orm/sqlite-proxy';
import * as schema from './schema.js';

export type DatabaseHandle = ReturnType<typeof proxyDrizzle<typeof schema>>;
const migrations = [
  '0001_foundation',
  '0002_events',
  '0003_triggers',
  '0004_game_management',
  '0005_command_bus',
  '0006_simulation_runs',
  '0007_tiktok_connections',
];
export async function openDatabase(
  path: string,
  logger?: { info: (obj: object, msg: string) => void },
): Promise<{ client: DatabaseSync; db: DatabaseHandle; close: () => void }> {
  let resolved = path === ':memory:' ? path : resolve(path);
  // Phase 1 npm workspace scripts resolved the documented default from apps/backend.
  if (path === './data/liveplay.sqlite' && !existsSync(resolved)) {
    const legacy = resolve('apps/backend/data/liveplay.sqlite');
    if (existsSync(legacy)) resolved = legacy;
  }
  if (resolved !== ':memory:') await mkdir(dirname(resolved), { recursive: true });
  const client = new DatabaseSync(resolved);
  try {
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
          const row = statement.get(
            ...(params as (string | number | bigint | Uint8Array | null)[]),
          );
          return { rows: row ? Object.values(row) : undefined! };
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
  } catch (error) {
    client.close();
    throw error;
  }
}

export function runMigrations(client: DatabaseSync): void {
  client.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)',
  );
  for (const migration of migrations) {
    client.exec('BEGIN IMMEDIATE');
    try {
      const alreadyApplied = client
        .prepare('SELECT version FROM schema_migrations WHERE version = ?')
        .get(migration);
      if (alreadyApplied) {
        client.exec('COMMIT');
        continue;
      }
      client.exec(
        readFileSync(new URL('./migrations/' + migration + '.sql', import.meta.url), 'utf8'),
      );
      client
        .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(migration, new Date().toISOString());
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
