import crypto from 'node:crypto';
import { pinLoginSchema } from '@restoran/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AppDatabase } from '../db/index.js';
import { businesses, users } from '../db/schema.js';
import { authenticateRequest, createAuthToken } from '../lib/auth.js';
import { AppError } from '../lib/errors.js';
import { computePinLookup, verifyPin } from '../lib/pin.js';
import type { TableLockManager } from '../lib/table-locks.js';
import type { WsHub } from '../lib/ws-hub.js';

export function registerAuthRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  appSecret: string,
  wsHub: WsHub,
  tableLocks: TableLockManager,
): void {
  const authenticate = authenticateRequest(db, appSecret);

  app.post('/api/auth/pin-login', async (request, reply) => {
    const body = pinLoginSchema.parse(request.body);

    let businessId = body.businessId;
    if (!businessId) {
      const firstBusiness = db.select({ id: businesses.id }).from(businesses).limit(1).get();
      if (!firstBusiness) {
        throw new AppError(404, 'BUSINESS_NOT_FOUND', 'İşletme kaydı bulunamadı.');
      }
      businessId = firstBusiness.id;
    }

    const pinLookup = computePinLookup(businessId, body.pin, appSecret);
    const user = db
      .select()
      .from(users)
      .where(and(eq(users.businessId, businessId), eq(users.pinLookup, pinLookup)))
      .get();

    if (!user || !user.isActive || !verifyPin(body.pin, user.pinHash)) {
      throw new AppError(401, 'INVALID_PIN', 'PIN kodu hatalı veya kullanıcı pasif.');
    }

    // Enforce single active session per user: replace any previous device session
    const sessionId = crypto.randomUUID();
    db.update(users)
      .set({ activeSessionId: sessionId })
      .where(and(eq(users.id, user.id), eq(users.businessId, user.businessId)))
      .run();

    wsHub.disconnectUser(user.businessId, user.id, 4001, 'SESSION_REPLACED');

    const token = createAuthToken(
      {
        userId: user.id,
        businessId: user.businessId,
        role: user.role,
        sessionId,
      },
      appSecret,
    );

    return reply.status(200).send({
      token,
      user: {
        id: user.id,
        businessId: user.businessId,
        name: user.name,
        role: user.role,
      },
    });
  });

  app.post('/api/auth/logout', { preHandler: [authenticate] }, async (request, reply) => {
    const actor = request.authUser!;
    db.update(users)
      .set({ activeSessionId: null })
      .where(and(eq(users.id, actor.id), eq(users.businessId, actor.businessId)))
      .run();

    wsHub.disconnectUser(actor.businessId, actor.id, 4002, 'LOGGED_OUT');
    const released = tableLocks.releaseAllForUser(actor.businessId, actor.id);
    for (const tableId of released) {
      wsHub.broadcast(actor.businessId, 'table_lock.updated', {
        tableId,
        lock: null,
      });
    }
    return reply.status(200).send({ ok: true });
  });

  app.get('/api/auth/me', { preHandler: [authenticate] }, async (request, reply) => {
    return reply.status(200).send({
      user: {
        id: request.authUser!.id,
        businessId: request.authUser!.businessId,
        name: request.authUser!.name,
        role: request.authUser!.role,
      },
    });
  });
}
