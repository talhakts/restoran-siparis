import {
  addOrderItemsSchema,
  applyDiscountSchema,
  cancelOrderItemSchema,
  cancelOrderSchema,
  complimentaryOrderItemSchema,
  createOrderSchema,
  orderStatusSchema,
  recordPaymentSchema,
  recordRefundSchema,
  transferOrderItemsSchema,
  transferOrderTableSchema,
} from '@restoran/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDatabase } from '../db/index.js';
import { orders } from '../db/schema.js';
import { authenticateRequest, requireRoles } from '../lib/auth.js';
import type { TableLockManager } from '../lib/table-locks.js';
import type { WsHub } from '../lib/ws-hub.js';
import {
  addOrderItems,
  applyOrderDiscount,
  cancelOrder,
  cancelOrderItem,
  getOrderDetail,
  listOrders,
  markOrderItemComplimentary,
  openOrder,
  recordPayment,
  recordRefund,
  transferOrderItems,
  transferOrderTable,
} from '../services/order-service.js';

const listOrdersQuerySchema = z.object({
  status: orderStatusSchema.optional(),
  channelId: z.string().min(1).optional(),
  tableId: z.string().min(1).optional(),
});

function readIdempotencyKey(header: string | string[] | undefined): string | undefined {
  if (Array.isArray(header)) {
    return header[0];
  }
  return header;
}

export function registerOrderRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  appSecret: string,
  wsHub: WsHub,
  tableLocks: TableLockManager,
): void {
  const authenticate = authenticateRequest(db, appSecret);
  const managerOrCashier = requireRoles(['cashier', 'admin']);
  const adminOnly = requireRoles(['admin']);

  const assertOrderTableUnlocked = (
    actor: { id: string; businessId: string; role: 'admin' | 'cashier' | 'waiter' },
    orderId: string,
  ) => {
    if (actor.role !== 'waiter') return;
    const row = db
      .select({ tableId: orders.tableId })
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.businessId, actor.businessId)))
      .get();
    if (row?.tableId) {
      tableLocks.assertNotLockedByOtherWaiter(actor.businessId, row.tableId, actor);
    }
  };

  app.get('/api/orders', { preHandler: [authenticate] }, async (request, reply) => {
    const query = listOrdersQuerySchema.parse(request.query);
    const orders = listOrders(db, request.authUser!.businessId, query);
    return reply.status(200).send({ orders });
  });

  app.get('/api/orders/:id', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const order = getOrderDetail(db, request.authUser!.businessId, id);
    return reply.status(200).send({ order });
  });

  app.post('/api/orders', { preHandler: [authenticate] }, async (request, reply) => {
    const actor = request.authUser!;
    const body = createOrderSchema.parse(request.body);
    const key = readIdempotencyKey(request.headers['idempotency-key']);

    tableLocks.assertNotLockedByOtherWaiter(actor.businessId, body.tableId, actor);

    const result = openOrder(db, actor, body, key);
    if (!result.replayed) {
      wsHub.broadcast(actor.businessId, 'order.updated', {
        orderId: result.body.order.id,
        orderNo: result.body.order.orderNo,
        status: result.body.order.status,
      });
    }

    return reply.status(result.statusCode).send(result.body);
  });

  app.post(
    '/api/orders/:id/items',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const actor = request.authUser!;
      const { id } = request.params as { id: string };
      const body = addOrderItemsSchema.parse(request.body);
      const key = readIdempotencyKey(request.headers['idempotency-key']);

      assertOrderTableUnlocked(actor, id);

      const result = addOrderItems(db, actor, id, body, key);
      if (!result.replayed) {
        wsHub.broadcast(actor.businessId, 'order.updated', {
          orderId: result.body.order.id,
          orderNo: result.body.order.orderNo,
        });
      }

      return reply.status(result.statusCode).send(result.body);
    },
  );

  app.post(
    '/api/orders/:id/items/:itemId/cancel',
    { preHandler: [authenticate, adminOnly] },
    async (request, reply) => {
      const actor = request.authUser!;
      const { id, itemId } = request.params as { id: string; itemId: string };
      const body = cancelOrderItemSchema.parse(request.body);

      const result = cancelOrderItem(db, actor, id, itemId, body.reason);
      wsHub.broadcast(actor.businessId, 'order.updated', {
        orderId: id,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/orders/:id/items/:itemId/complimentary',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const actor = request.authUser!;
      const { id, itemId } = request.params as { id: string; itemId: string };
      const body = complimentaryOrderItemSchema.parse(request.body ?? {});

      const result = markOrderItemComplimentary(db, actor, id, itemId, body.reason);
      wsHub.broadcast(actor.businessId, 'order.updated', {
        orderId: id,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/orders/:id/discount',
    { preHandler: [authenticate, managerOrCashier] },
    async (request, reply) => {
      const actor = request.authUser!;
      const { id } = request.params as { id: string };
      const body = applyDiscountSchema.parse(request.body);

      const result = applyOrderDiscount(db, actor, id, body);
      wsHub.broadcast(actor.businessId, 'order.updated', {
        orderId: id,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/orders/:id/payments',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const actor = request.authUser!;
      const { id } = request.params as { id: string };
      const body = recordPaymentSchema.parse(request.body);
      const key = readIdempotencyKey(request.headers['idempotency-key']);

      assertOrderTableUnlocked(actor, id);

      const result = recordPayment(db, actor, id, body, key);
      if (!result.replayed) {
        wsHub.broadcast(actor.businessId, 'payment.recorded', {
          orderId: id,
          paymentId: result.body.paymentId,
        });
        if (result.body.closed) {
          wsHub.broadcast(actor.businessId, 'order.closed', {
            orderId: id,
          });
        }
      }

      return reply.status(result.statusCode).send(result.body);
    },
  );

  app.post(
    '/api/orders/:id/refunds',
    { preHandler: [authenticate, managerOrCashier] },
    async (request, reply) => {
      const actor = request.authUser!;
      const { id } = request.params as { id: string };
      const body = recordRefundSchema.parse(request.body);
      const key = readIdempotencyKey(request.headers['idempotency-key']);

      const result = recordRefund(db, actor, id, body, key);
      if (!result.replayed) {
        wsHub.broadcast(actor.businessId, 'refund.recorded', {
          orderId: id,
          paymentId: result.body.paymentId,
        });
      }

      return reply.status(result.statusCode).send(result.body);
    },
  );

  app.post(
    '/api/orders/:id/cancel',
    { preHandler: [authenticate, managerOrCashier] },
    async (request, reply) => {
      const actor = request.authUser!;
      const { id } = request.params as { id: string };
      const body = cancelOrderSchema.parse(request.body);

      const result = cancelOrder(db, actor, id, body.reason);
      wsHub.broadcast(actor.businessId, 'order.cancelled', {
        orderId: id,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/orders/:id/transfer-table',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const actor = request.authUser!;
      const { id } = request.params as { id: string };
      const body = transferOrderTableSchema.parse(request.body);

      assertOrderTableUnlocked(actor, id);
      tableLocks.assertNotLockedByOtherWaiter(actor.businessId, body.targetTableId, actor);

      const result = transferOrderTable(db, actor, id, body.targetTableId);
      wsHub.broadcast(actor.businessId, 'order.updated', {
        orderId: id,
        tableId: body.targetTableId,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/orders/:id/transfer-items',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const actor = request.authUser!;
      const { id } = request.params as { id: string };
      const body = transferOrderItemsSchema.parse(request.body);

      assertOrderTableUnlocked(actor, id);
      tableLocks.assertNotLockedByOtherWaiter(actor.businessId, body.targetTableId, actor);

      const result = transferOrderItems(db, actor, id, body);
      wsHub.broadcast(actor.businessId, 'order.updated', {
        orderId: id,
        targetOrderId: result.targetOrder.id,
        targetTableId: body.targetTableId,
      });

      return reply.status(200).send(result);
    },
  );
}
