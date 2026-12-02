import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { createDb, type DbConnection } from './db/index.js';
import { runMigrations } from './db/migrate.js';

describe('Fastify app health endpoint and single-process SPA serving', () => {
  let connection: DbConnection | undefined;
  let app: FastifyInstance | undefined;
  let tempDir: string | undefined;

  afterEach(async () => {
    await app?.close();
    connection?.close();
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    app = undefined;
    connection = undefined;
    tempDir = undefined;
  });

  it('returns 200 and system health metrics on GET /api/health', async () => {
    connection = createDb(':memory:');
    runMigrations(connection.db);
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restoran-health-'));

    app = await buildApp({
      db: connection.db,
      sqlite: connection.sqlite,
      appSecret: 'test-secret-key-1234',
      backupDir: tempDir,
      webDistDir: null,
    });

    const response = await app.inject({
      method: 'GET',
      url: '/api/health',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ok',
      db: 'ok',
      journalMode: 'memory',
      foreignKeys: true,
      pendingPrintJobs: 0,
      failedPrintJobs: 0,
      lastBackupAtMs: null,
    });
  });

  it('serves built SPA index.html for client routes while returning 404 JSON for unknown /api routes', async () => {
    connection = createDb(':memory:');
    runMigrations(connection.db);
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restoran-spa-'));
    fs.writeFileSync(
      path.join(tempDir, 'index.html'),
      '<!doctype html><html><body><div id="root">POS</div></body></html>',
    );

    app = await buildApp({
      db: connection.db,
      sqlite: connection.sqlite,
      appSecret: 'test-secret-key-1234',
      backupDir: tempDir,
      webDistDir: tempDir,
    });

    const rootRes = await app.inject({ method: 'GET', url: '/' });
    expect(rootRes.statusCode).toBe(200);
    expect(rootRes.body).toContain('<div id="root">POS</div>');

    const spaRouteRes = await app.inject({ method: 'GET', url: '/orders/abc-123' });
    expect(spaRouteRes.statusCode).toBe(200);
    expect(spaRouteRes.body).toContain('<div id="root">POS</div>');

    const api404Res = await app.inject({ method: 'GET', url: '/api/does-not-exist' });
    expect(api404Res.statusCode).toBe(404);
    expect(api404Res.json().error.code).toBe('NOT_FOUND');
  });
});
