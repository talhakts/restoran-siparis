import path from 'node:path';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db/index.js';
import { runMigrations } from './db/migrate.js';
import { WsHub } from './lib/ws-hub.js';
import { PrintWorker } from './printing/worker.js';
import { BackupScheduler } from './services/backup-scheduler.js';

const config = loadConfig();
const connection = createDb(config.DATABASE_PATH);

runMigrations(connection.db);

const wsHub = new WsHub();
const backupDir = path.join(
  path.dirname(path.resolve(config.DATABASE_PATH)),
  'backups',
);
const app = await buildApp({
  db: connection.db,
  sqlite: connection.sqlite,
  appSecret: config.APP_SECRET,
  wsHub,
  backupDir,
  logger: true,
});

const printWorker = new PrintWorker({
  db: connection.db,
  wsHub,
  logger: app.log,
});
printWorker.start();

const backupScheduler = new BackupScheduler({
  sqlite: connection.sqlite,
  backupDir,
  intervalMs: Math.round(config.BACKUP_INTERVAL_HOURS * 60 * 60 * 1000),
  logger: app.log,
});
backupScheduler.start();

const shutdown = async (signal: string) => {
  app.log.info(`Kapatma sinyali alındı: ${signal}`);
  backupScheduler.stop();
  printWorker.stop();
  await app.close();
  connection.close();
  process.exit(0);
};

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

try {
  await app.listen({
    host: config.HOST,
    port: config.PORT,
  });
} catch (err) {
  app.log.error(err);
  backupScheduler.stop();
  printWorker.stop();
  connection.close();
  process.exit(1);
}
