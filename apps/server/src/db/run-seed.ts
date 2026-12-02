import { loadConfig } from '../config.js';
import { createDb } from './index.js';
import { runMigrations } from './migrate.js';
import { seedDatabase } from './seed.js';

const config = loadConfig();
const connection = createDb(config.DATABASE_PATH);

try {
  runMigrations(connection.db);
  const { businessId } = seedDatabase(connection.db, config.APP_SECRET);
  console.log(`Seed tamamlandı (businessId=${businessId}): ${config.DATABASE_PATH}`);
} finally {
  connection.close();
}
