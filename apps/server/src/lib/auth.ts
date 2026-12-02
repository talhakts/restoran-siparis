import crypto from 'node:crypto';
import { userRoleSchema, type UserRole } from '@restoran/shared';
import { and, eq } from 'drizzle-orm';
import type { preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { AppDatabase } from '../db/index.js';
import { users } from '../db/schema.js';
import { AppError } from './errors.js';

export const DEFAULT_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

export interface AuthTokenClaims {
  userId: string;
  businessId: string;
  role: UserRole;
  sessionId: string;
}

export interface AuthUser {
  id: string;
  businessId: string;
  name: string;
  role: UserRole;
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

const tokenPayloadSchema = z.object({
  userId: z.string().min(1),
  businessId: z.string().min(1),
  role: userRoleSchema,
  sessionId: z.string().min(1),
  exp: z.number().int().positive(),
});

function signPayload(payloadB64: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');
}

/**
 * Creates a stateless HMAC-SHA256 signed authentication token bound to a single active sessionId.
 */
export function createAuthToken(
  claims: AuthTokenClaims,
  secret: string,
  ttlMs = DEFAULT_TOKEN_TTL_MS,
): string {
  const payload = {
    userId: claims.userId,
    businessId: claims.businessId,
    role: claims.role,
    sessionId: claims.sessionId,
    exp: Date.now() + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = signPayload(payloadB64, secret);
  return `${payloadB64}.${sigB64}`;
}

/**
 * Verifies token signature and expiration using constant-time comparison.
 */
export function verifyAuthToken(
  token: string,
  secret: string,
): AuthTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }

  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) {
    return null;
  }

  const expectedSig = signPayload(payloadB64, secret);
  const actualBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');

  if (actualBuf.length !== expectedBuf.length) {
    return null;
  }

  if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    );
    const parsed = tokenPayloadSchema.safeParse(decoded);
    if (!parsed.success) {
      return null;
    }

    if (parsed.data.exp <= Date.now()) {
      return null;
    }

    return {
      userId: parsed.data.userId,
      businessId: parsed.data.businessId,
      role: parsed.data.role,
      sessionId: parsed.data.sessionId,
    };
  } catch {
    return null;
  }
}

/**
 * Verifies token, checks user is active, and enforces single-device active session match.
 */
export function resolveActiveUserFromToken(
  db: AppDatabase,
  secret: string,
  token: string,
): AuthUser | null {
  const claims = verifyAuthToken(token, secret);
  if (!claims) {
    return null;
  }

  const user = db
    .select({
      id: users.id,
      businessId: users.businessId,
      name: users.name,
      role: users.role,
      activeSessionId: users.activeSessionId,
      isActive: users.isActive,
    })
    .from(users)
    .where(and(eq(users.id, claims.userId), eq(users.businessId, claims.businessId)))
    .get();

  if (!user || !user.isActive || user.activeSessionId !== claims.sessionId) {
    return null;
  }

  return {
    id: user.id,
    businessId: user.businessId,
    name: user.name,
    role: user.role,
    sessionId: claims.sessionId,
  };
}

export function authenticateRequest(
  db: AppDatabase,
  appSecret: string,
): preHandlerHookHandler {
  return async (request) => {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError(401, 'UNAUTHORIZED', 'Oturum anahtarı eksik veya geçersiz.');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    const user = resolveActiveUserFromToken(db, appSecret, token);
    if (!user) {
      throw new AppError(
        401,
        'SESSION_INVALID',
        'Oturum geçersiz veya başka bir cihazdan giriş yapıldığı için sonlandırıldı.',
      );
    }

    request.authUser = user;
  };
}

export function requireRoles(roles: ReadonlyArray<UserRole>): preHandlerHookHandler {
  return async (request) => {
    if (!request.authUser) {
      throw new AppError(401, 'UNAUTHORIZED', 'Oturum doğrulanamadı.');
    }

    if (!roles.includes(request.authUser.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Bu işlem için yetkiniz bulunmuyor.');
    }
  };
}
