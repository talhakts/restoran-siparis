import crypto from 'node:crypto';
import type { AuditAction } from '@restoran/shared';
import type { DbExecutor } from '../db/index.js';
import { auditLogs } from '../db/schema.js';

export interface RecordAuditLogParams {
  businessId: string;
  userId: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  createdAt?: number;
}

export function recordAuditLog(tx: DbExecutor, params: RecordAuditLogParams): void {
  tx.insert(auditLogs)
    .values({
      id: crypto.randomUUID(),
      businessId: params.businessId,
      userId: params.userId,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      detailsJson: JSON.stringify(params.details),
      createdAt: params.createdAt ?? Date.now(),
    })
    .run();
}
