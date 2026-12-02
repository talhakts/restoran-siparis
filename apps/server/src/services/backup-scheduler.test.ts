import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDb, type DbConnection } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { BackupScheduler } from './backup-scheduler.js';
import { listDatabaseBackups } from './backup-service.js';

describe('BackupScheduler', () => {
  let connection: DbConnection | undefined;
  let backupDir: string | undefined;

  afterEach(() => {
    connection?.close();
    if (backupDir) {
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
    connection = undefined;
    backupDir = undefined;
  });

  it('creates an online backup via runOnce and starts/stops cleanly', async () => {
    connection = createDb(':memory:');
    runMigrations(connection.db);
    backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restoran-sched-'));

    const scheduler = new BackupScheduler({
      sqlite: connection.sqlite,
      backupDir,
      intervalMs: 60_000,
    });

    const entry = await scheduler.runOnce();
    expect(entry).not.toBeNull();
    expect(entry!.sizeBytes).toBeGreaterThan(0);

    const backups = listDatabaseBackups(backupDir);
    expect(backups).toHaveLength(1);

    scheduler.start();
    scheduler.stop();
  });
});
