import type { FastifyInstance } from 'fastify';
import type { AppDatabase } from '../db/index.js';
import { resolveActiveUserFromToken } from '../lib/auth.js';
import type { TableLockManager } from '../lib/table-locks.js';
import type { WsHub } from '../lib/ws-hub.js';

export function registerWsRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  appSecret: string,
  wsHub: WsHub,
  tableLocks: TableLockManager,
): void {
  app.get('/ws', { websocket: true }, (socket, request) => {
    const query = request.query as { token?: string };
    const token = typeof query?.token === 'string' ? query.token.trim() : '';
    const user = token ? resolveActiveUserFromToken(db, appSecret, token) : null;

    if (!user) {
      socket.close(1008, 'Unauthorized');
      return;
    }

    wsHub.subscribe(user.businessId, socket, user.id);
    socket.send(
      JSON.stringify({
        type: 'connected',
        businessId: user.businessId,
        timestamp: Date.now(),
        payload: { userId: user.id, role: user.role },
      }),
    );

    const handleDisconnect = () => {
      wsHub.unsubscribe(user.businessId, socket, user.id);
      const released = tableLocks.releaseAllForUser(user.businessId, user.id);
      for (const tableId of released) {
        wsHub.broadcast(user.businessId, 'table_lock.updated', {
          tableId,
          lock: null,
        });
      }
    };

    socket.on('close', handleDisconnect);
    socket.on('error', handleDisconnect);
  });
}
