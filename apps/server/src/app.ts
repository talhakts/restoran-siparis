import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import type Database from 'better-sqlite3';
import Fastify, { type FastifyInstance } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import type { AppDatabase } from './db/index.js';
import { printJobs } from './db/schema.js';
import { registerErrorHandler } from './lib/errors.js';
import { TableLockManager } from './lib/table-locks.js';
import { WsHub } from './lib/ws-hub.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerCatalogRoutes } from './routes/catalog.js';
import { registerOrderRoutes } from './routes/orders.js';
import { registerPrinterRoutes } from './routes/printers.js';
import { registerReportRoutes } from './routes/reports.js';
import { registerWsRoutes } from './routes/ws.js';
import { listDatabaseBackups } from './services/backup-service.js';

const DEFAULT_WEB_DIST_DIR = fileURLToPath(
  new URL('../../web/dist', import.meta.url),
);

export interface BuildAppOptions {
  db: AppDatabase;
  sqlite: Database.Database;
  appSecret: string;
  wsHub?: WsHub;
  tableLocks?: TableLockManager;
  backupDir?: string;
  webDistDir?: string | null;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const {
    db,
    sqlite,
    appSecret,
    wsHub = new WsHub(),
    tableLocks = new TableLockManager(),
    backupDir = path.resolve('./data/backups'),
    webDistDir = DEFAULT_WEB_DIST_DIR,
    logger = false,
  } = options;

  const app = Fastify({ logger });
  registerErrorHandler(app);

  await app.register(cors, {
    origin: true,
  });

  await app.register(websocket);

  app.get('/api/health', async (_request, reply) => {
    try {
      sqlite.prepare('SELECT 1 as ok').get();
      const journalMode = sqlite.pragma('journal_mode', { simple: true });
      const foreignKeys = sqlite.pragma('foreign_keys', { simple: true });

      const pendingRow = db
        .select({ count: sql<number>`count(*)` })
        .from(printJobs)
        .where(eq(printJobs.status, 'pending'))
        .get();
      const failedRow = db
        .select({ count: sql<number>`count(*)` })
        .from(printJobs)
        .where(eq(printJobs.status, 'failed'))
        .get();

      const backups = listDatabaseBackups(backupDir);

      return reply.status(200).send({
        status: 'ok',
        db: 'ok',
        journalMode,
        foreignKeys: Number(foreignKeys) === 1,
        pendingPrintJobs: pendingRow?.count ?? 0,
        failedPrintJobs: failedRow?.count ?? 0,
        lastBackupAtMs: backups[0]?.createdAtMs ?? null,
      });
    } catch (error) {
      app.log.error(error, 'Sağlık kontrolü sırasında veritabanı hatası');
      return reply.status(503).send({
        status: 'error',
        db: 'error',
      });
    }
  });

  registerAuthRoutes(app, db, appSecret, wsHub, tableLocks);
  registerCatalogRoutes(app, db, appSecret, wsHub, tableLocks);
  registerOrderRoutes(app, db, appSecret, wsHub, tableLocks);
  registerPrinterRoutes(app, db, appSecret);
  registerReportRoutes(app, db, appSecret);
  registerAdminRoutes(app, db, sqlite, appSecret, backupDir);
  registerWsRoutes(app, db, appSecret, wsHub, tableLocks);

  // Single-process production SPA serving when built web assets exist
  if (webDistDir && fs.existsSync(path.join(webDistDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: path.resolve(webDistDir),
      prefix: '/',
      wildcard: false,
    });

    app.setNotFoundHandler((request, reply) => {
      if (
        request.method === 'GET' &&
        !request.url.startsWith('/api/') &&
        !request.url.startsWith('/ws')
      ) {
        return reply.sendFile('index.html');
      }

      return reply.status(404).send({
        error: {
          code: 'NOT_FOUND',
          message: 'İstenen kaynak bulunamadı.',
        },
      });
    });
  }

  return app;
}
