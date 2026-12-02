import { loadConfig } from '../config.js';
import { createDb } from './index.js';
import { runMigrations } from './migrate.js';

const config = loadConfig();
const connection = createDb(config.DATABASE_PATH);

try {
  runMigrations(connection.db);
  console.log(`Migration tamamlandı: ${config.DATABASE_PATH}`);
} finally {
  connection.close();
}
