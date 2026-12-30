import { openLibraryDb } from './db.mjs';
import { openPostgresStore, postgresConfigured } from './pg.mjs';

export async function openStore(root) {
  if (postgresConfigured()) {
    const store = await openPostgresStore(root);
    console.log('База: PostgreSQL');
    return store;
  }
  const store = openLibraryDb(root);
  console.log('База: SQLite data/library.db');
  return store;
}
