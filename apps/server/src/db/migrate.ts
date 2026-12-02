import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { AppDatabase } from './index.js';

const DEFAULT_MIGRATIONS_FOLDER = fileURLToPath(
  new URL('../../drizzle', import.meta.url),
);

export function runMigrations(
  db: AppDatabase,
  migrationsFolder = DEFAULT_MIGRATIONS_FOLDER,
): void {
  migrate(db, { migrationsFolder: path.resolve(migrationsFolder) });
}
