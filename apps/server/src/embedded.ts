import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from './app.js';
import { createDb } from './db/index.js';
import { runMigrations } from './db/migrate.js';
import { businesses } from './db/schema.js';
import { seedDatabase } from './db/seed.js';
import { WsHub } from './lib/ws-hub.js';
import { PrintWorker } from './printing/worker.js';
import { BackupScheduler } from './services/backup-scheduler.js';

export interface StartPosServerOptions {
  host?: string;
  port?: number;
  databasePath: string;
  appSecret: string;
  backupDir?: string;
  backupIntervalHours?: number;
  webDistDir?: string | null;
  migrationsFolder?: string;
  autoSeedIfEmpty?: boolean;
  logger?: boolean;
}

export interface RunningPosServer {
  port: number;
  host: string;
  localIp: string;
  localUrl: string;
  lanUrl: string;
  close: () => Promise<void>;
}

/**
 * Returns the first non-internal IPv4 address (preferring typical LAN ranges).
 */
export function detectLanIpv4(): string {
  const nets = os.networkInterfaces();
  const candidates: string[] = [];

  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    const lower = name.toLowerCase();
    // Skip virtual WSL / Hyper-V / Docker adapters when possible
    if (lower.includes('wsl') || lower.includes('vethernet') || lower.includes('docker')) {
      continue;
    }
    for (const iface of list) {
      if (iface.family === 'IPv4' && !iface.internal) {
        candidates.push(iface.address);
      }
    }
  }

  return candidates[0] ?? '127.0.0.1';
}

/**
 * Loads or generates a persistent random APP_SECRET inside the data directory
 * so desktop installations work out of the box without manual .env setup.
 */
export function loadOrCreateSecret(dataDir: string): string {
  fs.mkdirSync(dataDir, { recursive: true });
  const secretPath = path.join(dataDir, '.app-secret');
  if (fs.existsSync(secretPath)) {
    const existing = fs.readFileSync(secretPath, 'utf8').trim();
    if (existing.length >= 32) {
      return existing;
    }
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretPath, generated, { mode: 0o600 });
  return generated;
}

/**
 * Starts the complete POS server (SQLite WAL + migrations + optional seed +
 * Fastify API/WS/SPA + PrintWorker + BackupScheduler) in-process.
 */
export async function startPosServer(
  options: StartPosServerOptions,
): Promise<RunningPosServer> {
  const host = options.host ?? '0.0.0.0';
  const port = options.port ?? 3001;
  const backupIntervalHours = options.backupIntervalHours ?? 6;
  const backupDir =
    options.backupDir ??
    path.join(path.dirname(path.resolve(options.databasePath)), 'backups');

  const connection = createDb(options.databasePath);
  runMigrations(connection.db, options.migrationsFolder);

  if (options.autoSeedIfEmpty) {
    const existingBiz = connection.db
      .select({ id: businesses.id })
      .from(businesses)
      .limit(1)
      .get();
    if (!existingBiz) {
      seedDatabase(connection.db, options.appSecret);
    }
  }

  const wsHub = new WsHub();
  const app = await buildApp({
    db: connection.db,
    sqlite: connection.sqlite,
    appSecret: options.appSecret,
    wsHub,
    backupDir,
    webDistDir: options.webDistDir,
    logger: options.logger ?? true,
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
    intervalMs: Math.round(backupIntervalHours * 60 * 60 * 1000),
    logger: app.log,
  });
  backupScheduler.start();

  await app.listen({ host, port });

  const localIp = detectLanIpv4();

  return {
    port,
    host,
    localIp,
    localUrl: `http://127.0.0.1:${port}`,
    lanUrl: `http://${localIp}:${port}`,
    close: async () => {
      backupScheduler.stop();
      printWorker.stop();
      await app.close();
      connection.close();
    },
  };
}
