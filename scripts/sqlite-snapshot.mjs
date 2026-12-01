import { chmod, link, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

const [source, destination, ...extra] = process.argv.slice(2);
if (!source || !destination || extra.length || [source, destination].includes(':memory:')) {
  console.error('Usage: node scripts/sqlite-snapshot.mjs SOURCE.sqlite DESTINATION.sqlite');
  process.exitCode = 1;
} else {
  try {
    const sourcePath = resolve(source);
    const destinationPath = resolve(destination);
    if (sourcePath === destinationPath) throw new Error('Choose a new destination file');

    const directory = await mkdtemp(join(dirname(destinationPath), '.liveplay-snapshot-'));
    try {
      const stagingPath = join(directory, 'snapshot.sqlite');
      const database = new DatabaseSync(sourcePath, { readOnly: true });
      try {
        await backup(database, stagingPath);
      } finally {
        database.close();
      }

      const snapshot = new DatabaseSync(stagingPath);
      try {
        snapshot.exec('PRAGMA journal_mode = DELETE');
        const integrity = snapshot.prepare('PRAGMA integrity_check').all();
        if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok') {
          throw new Error('Snapshot failed SQLite integrity_check');
        }
      } finally {
        snapshot.close();
      }

      await chmod(stagingPath, 0o600);
      await link(stagingPath, destinationPath);
      console.log('Verified SQLite snapshot created');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'SQLite snapshot failed');
    process.exitCode = 1;
  }
}
