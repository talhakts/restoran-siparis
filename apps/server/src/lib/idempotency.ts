import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { AppTransaction } from '../db/index.js';
import { idempotencyKeys } from '../db/schema.js';
import { AppError } from './errors.js';

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const prop = record[key];
      if (prop !== undefined) {
        sorted[key] = sortJsonValue(prop);
      }
    }
    return sorted;
  }
  return value;
}

export function hashRequestPayload(payload: unknown): string {
  const canonical = JSON.stringify(sortJsonValue(payload));
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export interface ExecuteIdempotentParams<T> {
  businessId: string;
  key?: string;
  endpoint: string;
  requestBody: unknown;
  statusCode: number;
  execute: () => T;
}

export interface IdempotentResult<T> {
  statusCode: number;
  body: T;
  replayed: boolean;
}

/**
 * Executes a mutation inside the active transaction while guarding against duplicate
 * client retries using the Idempotency-Key header.
 */
export function executeIdempotent<T>(
  tx: AppTransaction,
  params: ExecuteIdempotentParams<T>,
): IdempotentResult<T> {
  const trimmedKey = params.key?.trim();
  if (!trimmedKey) {
    const body = params.execute();
    return {
      statusCode: params.statusCode,
      body,
      replayed: false,
    };
  }

  const requestHash = hashRequestPayload(params.requestBody);

  const existing = tx
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.businessId, params.businessId),
        eq(idempotencyKeys.key, trimmedKey),
        eq(idempotencyKeys.endpoint, params.endpoint),
      ),
    )
    .get();

  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new AppError(
        409,
        'IDEMPOTENCY_CONFLICT',
        'Aynı Idempotency-Key farklı bir istek gövdesiyle yeniden kullanılamaz.',
      );
    }

    return {
      statusCode: existing.responseStatus,
      body: JSON.parse(existing.responseBody) as T,
      replayed: true,
    };
  }

  const body = params.execute();

  tx.insert(idempotencyKeys)
    .values({
      id: crypto.randomUUID(),
      businessId: params.businessId,
      key: trimmedKey,
      endpoint: params.endpoint,
      requestHash,
      responseStatus: params.statusCode,
      responseBody: JSON.stringify(body),
      createdAt: Date.now(),
    })
    .run();

  return {
    statusCode: params.statusCode,
    body,
    replayed: false,
  };
}
