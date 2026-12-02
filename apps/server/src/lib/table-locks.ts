import type { UserRole } from '@restoran/shared';
import { AppError } from './errors.js';

export interface TableLockInfo {
  businessId: string;
  tableId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  expiresAt: number;
}

export interface TableLockPublic {
  userId: string;
  userName: string;
}

/**
 * In-memory soft table lock manager with TTL expiration so two waiters cannot
 * simultaneously enter/edit the same table while preventing permanent deadlocks
 * if a waiter's phone disconnects.
 */
export class TableLockManager {
  private readonly locks = new Map<string, TableLockInfo>();
  private readonly ttlMs: number;

  constructor(ttlMs = 30_000) {
    this.ttlMs = ttlMs;
  }

  private key(businessId: string, tableId: string): string {
    return `${businessId}:${tableId}`;
  }

  private pruneExpired(now = Date.now()): void {
    for (const [k, info] of this.locks.entries()) {
      if (info.expiresAt <= now) {
        this.locks.delete(k);
      }
    }
  }

  getActiveLock(businessId: string, tableId: string): TableLockInfo | null {
    const now = Date.now();
    const k = this.key(businessId, tableId);
    const info = this.locks.get(k);
    if (!info) return null;
    if (info.expiresAt <= now) {
      this.locks.delete(k);
      return null;
    }
    return info;
  }

  getActiveLocksMap(businessId: string): Map<string, TableLockPublic> {
    this.pruneExpired();
    const map = new Map<string, TableLockPublic>();
    for (const info of this.locks.values()) {
      if (info.businessId === businessId) {
        map.set(info.tableId, {
          userId: info.userId,
          userName: info.userName,
        });
      }
    }
    return map;
  }

  acquire(
    businessId: string,
    tableId: string,
    user: { id: string; name: string; role: UserRole },
  ):
    | { acquired: true; lock: TableLockPublic }
    | { acquired: false; holder: TableLockPublic } {
    const existing = this.getActiveLock(businessId, tableId);
    if (existing && existing.userId !== user.id && user.role === 'waiter') {
      return {
        acquired: false,
        holder: {
          userId: existing.userId,
          userName: existing.userName,
        },
      };
    }

    const next: TableLockInfo = {
      businessId,
      tableId,
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      expiresAt: Date.now() + this.ttlMs,
    };
    this.locks.set(this.key(businessId, tableId), next);

    return {
      acquired: true,
      lock: {
        userId: next.userId,
        userName: next.userName,
      },
    };
  }

  release(businessId: string, tableId: string, userId: string): boolean {
    const existing = this.getActiveLock(businessId, tableId);
    if (!existing || existing.userId !== userId) {
      return false;
    }
    this.locks.delete(this.key(businessId, tableId));
    return true;
  }

  releaseAllForUser(businessId: string, userId: string): string[] {
    this.pruneExpired();
    const releasedTableIds: string[] = [];
    for (const [k, info] of this.locks.entries()) {
      if (info.businessId === businessId && info.userId === userId) {
        this.locks.delete(k);
        releasedTableIds.push(info.tableId);
      }
    }
    return releasedTableIds;
  }

  assertNotLockedByOtherWaiter(
    businessId: string,
    tableId: string | null | undefined,
    actor: { id: string; role: UserRole },
  ): void {
    if (!tableId || actor.role !== 'waiter') {
      return;
    }
    const existing = this.getActiveLock(businessId, tableId);
    if (existing && existing.userId !== actor.id) {
      throw new AppError(
        409,
        'TABLE_LOCKED',
        `Bu masada şu an ${existing.userName} işlem yapıyor.`,
      );
    }
  }
}
