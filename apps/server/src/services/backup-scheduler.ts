import type Database from 'better-sqlite3';
import { createDatabaseBackup, type BackupEntry } from './backup-service.js';

export interface BackupSchedulerOptions {
  sqlite: Database.Database;
  backupDir: string;
  intervalMs: number;
  maxRetained?: number;
  logger?: {
    info: (obj: unknown, msg?: string) => void;
    error: (obj: unknown, msg?: string) => void;
  };
}

/**
 * Periodically creates online SQLite backups without stopping the POS server.
 */
export class BackupScheduler {
  private readonly sqlite: Database.Database;
  private readonly backupDir: string;
  private readonly intervalMs: number;
  private readonly maxRetained: number;
  private readonly logger?: BackupSchedulerOptions['logger'];

  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(options: BackupSchedulerOptions) {
    this.sqlite = options.sqlite;
    this.backupDir = options.backupDir;
    this.intervalMs = options.intervalMs;
    this.maxRetained = options.maxRetained ?? 30;
    this.logger = options.logger;
  }

  async runOnce(): Promise<BackupEntry | null> {
    if (this.isRunning) {
      return null;
    }
    this.isRunning = true;
    try {
      const entry = await createDatabaseBackup(
        this.sqlite,
        this.backupDir,
        this.maxRetained,
      );
      this.logger?.info(
        { fileName: entry.fileName, sizeBytes: entry.sizeBytes },
        'Otomatik veritabanı yedeği alındı',
      );
      return entry;
    } catch (error) {
      this.logger?.error(error, 'Otomatik veritabanı yedeği alınamadı');
      return null;
    } finally {
      this.isRunning = false;
    }
  }

  start(): void {
    if (this.timer || this.intervalMs <= 0) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runOnce();
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
