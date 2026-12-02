import { toggleProductStockSchema } from '@restoran/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AppDatabase } from '../db/index.js';
import {
  areas,
  categories,
  channels,
  orderItems,
  orders,
  printers,
  productOptions,
  products,
  tables,
  users,
} from '../db/schema.js';
import { authenticateRequest, requireRoles } from '../lib/auth.js';
import { AppError } from '../lib/errors.js';
import type { TableLockManager } from '../lib/table-locks.js';
import type { WsHub } from '../lib/ws-hub.js';

export function registerCatalogRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  appSecret: string,
  wsHub: WsHub,
  tableLocks: TableLockManager,
): void {
  const authenticate = authenticateRequest(db, appSecret);
  const managerOrCashier = requireRoles(['cashier', 'admin']);

  app.get('/api/catalog', { preHandler: [authenticate] }, async (request, reply) => {
    const businessId = request.authUser!.businessId;

    const activeAreas = db
      .select()
      .from(areas)
      .where(and(eq(areas.businessId, businessId), eq(areas.isActive, true)))
      .orderBy(asc(areas.sortOrder))
      .all();

    const activeTables = db
      .select()
      .from(tables)
      .where(and(eq(tables.businessId, businessId), eq(tables.isActive, true)))
      .orderBy(asc(tables.sortOrder))
      .all();

    const openOrders = db
      .select({
        id: orders.id,
        tableId: orders.tableId,
        orderNo: orders.orderNo,
        totalKurus: orders.totalKurus,
        openedAt: orders.openedAt,
        openedBy: orders.openedBy,
      })
      .from(orders)
      .where(and(eq(orders.businessId, businessId), eq(orders.status, 'open')))
      .all();

    const businessUsers = db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.businessId, businessId))
      .all();
    const userNameById = new Map(businessUsers.map((u) => [u.id, u.name]));

    const openOrderIds = openOrders.map((o) => o.id);
    const lastItemRows =
      openOrderIds.length > 0
        ? db
            .select({
              orderId: orderItems.orderId,
              lastItemAt: sql<number>`max(${orderItems.createdAt})`,
            })
            .from(orderItems)
            .where(
              and(
                eq(orderItems.businessId, businessId),
                inArray(orderItems.orderId, openOrderIds),
              ),
            )
            .groupBy(orderItems.orderId)
            .all()
        : [];
    const lastItemAtByOrderId = new Map(
      lastItemRows.map((row) => [row.orderId, row.lastItemAt]),
    );

    const openOrderByTableId = new Map<
      string,
      {
        id: string;
        orderNo: number;
        totalKurus: number;
        openedAt: number;
        lastItemAt: number;
        openedByName: string;
      }
    >();
    for (const order of openOrders) {
      if (order.tableId) {
        openOrderByTableId.set(order.tableId, {
          id: order.id,
          orderNo: order.orderNo,
          totalKurus: order.totalKurus,
          openedAt: order.openedAt,
          lastItemAt: lastItemAtByOrderId.get(order.id) ?? order.openedAt,
          openedByName: userNameById.get(order.openedBy) ?? 'Personel',
        });
      }
    }

    const activeLocks = tableLocks.getActiveLocksMap(businessId);
    const tablesWithStatus = activeTables.map((table) => ({
      ...table,
      openOrder: openOrderByTableId.get(table.id) ?? null,
      activeLock: activeLocks.get(table.id) ?? null,
    }));

    const activeChannels = db
      .select()
      .from(channels)
      .where(and(eq(channels.businessId, businessId), eq(channels.isActive, true)))
      .all();

    const activeCategories = db
      .select()
      .from(categories)
      .where(and(eq(categories.businessId, businessId), eq(categories.isActive, true)))
      .orderBy(asc(categories.sortOrder))
      .all();

    const activeProducts = db
      .select()
      .from(products)
      .where(and(eq(products.businessId, businessId), eq(products.isActive, true)))
      .orderBy(asc(products.sortOrder))
      .all();

    const activeOptions = db
      .select()
      .from(productOptions)
      .where(
        and(eq(productOptions.businessId, businessId), eq(productOptions.isActive, true)),
      )
      .orderBy(asc(productOptions.sortOrder))
      .all();

    const optionsByProductId = new Map<string, typeof activeOptions>();
    for (const opt of activeOptions) {
      const list = optionsByProductId.get(opt.productId) ?? [];
      list.push(opt);
      optionsByProductId.set(opt.productId, list);
    }

    const productsWithOptions = activeProducts.map((p) => ({
      ...p,
      options: optionsByProductId.get(p.id) ?? [],
    }));

    const activePrinters = db
      .select()
      .from(printers)
      .where(and(eq(printers.businessId, businessId), eq(printers.isActive, true)))
      .all();

    return reply.status(200).send({
      areas: activeAreas,
      tables: tablesWithStatus,
      channels: activeChannels,
      categories: activeCategories,
      products: productsWithOptions,
      printers: activePrinters,
    });
  });

  /**
   * Allows cashiers and admins to quickly lock/unlock a product as out-of-stock (86).
   */
  app.patch(
    '/api/products/:id/stock',
    { preHandler: [authenticate, managerOrCashier] },
    async (request, reply) => {
      const actor = request.authUser!;
      const { id } = request.params as { id: string };
      const body = toggleProductStockSchema.parse(request.body);

      const existing = db
        .select()
        .from(products)
        .where(and(eq(products.id, id), eq(products.businessId, actor.businessId)))
        .get();

      if (!existing) {
        throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Ürün bulunamadı.');
      }

      db.update(products)
        .set({ isOutOfStock: body.isOutOfStock })
        .where(and(eq(products.id, id), eq(products.businessId, actor.businessId)))
        .run();

      wsHub.broadcast(actor.businessId, 'catalog.updated', {
        productId: id,
        isOutOfStock: body.isOutOfStock,
      });

      return reply.status(200).send({
        product: {
          ...existing,
          isOutOfStock: body.isOutOfStock,
        },
      });
    },
  );

  /**
   * Soft table lock endpoints so two waiters cannot enter the same table simultaneously.
   */
  app.post(
    '/api/tables/:tableId/lock',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const actor = request.authUser!;
      const { tableId } = request.params as { tableId: string };

      const result = tableLocks.acquire(actor.businessId, tableId, {
        id: actor.id,
        name: actor.name,
        role: actor.role,
      });

      if (!result.acquired) {
        throw new AppError(
          409,
          'TABLE_LOCKED',
          `Bu masada şu an ${result.holder.userName} işlem yapıyor.`,
          { holder: result.holder },
        );
      }

      wsHub.broadcast(actor.businessId, 'table_lock.updated', {
        tableId,
        lock: result.lock,
      });

      return reply.status(200).send({ lock: result.lock });
    },
  );

  app.delete(
    '/api/tables/:tableId/lock',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const actor = request.authUser!;
      const { tableId } = request.params as { tableId: string };

      const released = tableLocks.release(actor.businessId, tableId, actor.id);
      if (released) {
        wsHub.broadcast(actor.businessId, 'table_lock.updated', {
          tableId,
          lock: null,
        });
      }

      return reply.status(200).send({ ok: true, released });
    },
  );
}
