import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';

export interface BackupEntry {
  fileName: string;
  filePath: string;
  sizeBytes: number;
  createdAtMs: number;
}

function formatBackupStamp(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const sec = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${yyyy}${mm}${dd}-${hh}${min}${sec}-${ms}`;
}

/**
 * Performs a safe online SQLite backup using better-sqlite3's native backup API
 * (works safely even while WAL writes are active).
 */
export async function createDatabaseBackup(
  sqlite: Database.Database,
  backupDir: string,
  maxRetained = 30,
): Promise<BackupEntry> {
  const resolvedDir = path.resolve(backupDir);
  fs.mkdirSync(resolvedDir, { recursive: true });

  const now = new Date();
  const fileName = `pos-backup-${formatBackupStamp(now)}.db`;
  const filePath = path.join(resolvedDir, fileName);

  await sqlite.backup(filePath);
  const stat = fs.statSync(filePath);

  if (maxRetained > 0) {
    const allBackups = listDatabaseBackups(resolvedDir);
    if (allBackups.length > maxRetained) {
      for (const old of allBackups.slice(maxRetained)) {
        try {
          fs.unlinkSync(old.filePath);
        } catch {
          // Best-effort retention cleanup
        }
      }
    }
  }

  return {
    fileName,
    filePath,
    sizeBytes: stat.size,
    createdAtMs: stat.mtimeMs,
  };
}

export function listDatabaseBackups(backupDir: string): BackupEntry[] {
  const resolvedDir = path.resolve(backupDir);
  if (!fs.existsSync(resolvedDir)) {
    return [];
  }

  return fs
    .readdirSync(resolvedDir)
    .filter((name) => name.endsWith('.db'))
    .map((fileName) => {
      const filePath = path.join(resolvedDir, fileName);
      const stat = fs.statSync(filePath);
      return {
        fileName,
        filePath,
        sizeBytes: stat.size,
        createdAtMs: stat.mtimeMs,
      };
    })
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
}
