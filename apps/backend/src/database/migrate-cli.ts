import { openDatabase } from './database.js';

const db = await openDatabase(process.env['DATABASE_PATH'] ?? './data/liveplay.sqlite');
db.close();
process.stdout.write('Database migrations applied successfully.\n');
