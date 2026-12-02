import crypto from 'node:crypto';
import {
  calculateItemSplitPayment,
  calculateOrderBalance,
  calculateOrderTotals,
  validateAmountPayment,
  validateRefundAmount,
  type AddOrderItemsInput,
  type ApplyDiscountInput,
  type CreateOrderInput,
  type OrderItemInput,
  type OrderStatus,
  type RecordPaymentInput,
  type RecordRefundInput,
  type TransferOrderItemsInput,
} from '@restoran/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { AppDatabase, AppTransaction, DbExecutor } from '../db/index.js';
import {
  channels,
  orderItems,
  orders,
  paymentItems,
  payments,
  productOptions,
  products,
  tables,
  users,
} from '../db/schema.js';
import { recordAuditLog } from '../lib/audit.js';
import type { AuthUser } from '../lib/auth.js';
import { AppError } from '../lib/errors.js';
import { executeIdempotent, type IdempotentResult } from '../lib/idempotency.js';
import {
  enqueueCancelTicketInTx,
  enqueueKitchenTicketsInTx,
} from './print-service.js';

function requireOrder(tx: DbExecutor, businessId: string, orderId: string) {
  const order = tx
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.businessId, businessId)))
    .get();

  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Adisyon bulunamadı.');
  }

  return order;
}

function requireOpenOrder(tx: DbExecutor, businessId: string, orderId: string) {
  const order = requireOrder(tx, businessId, orderId);
  if (order.status !== 'open') {
    throw new AppError(
      409,
      'ORDER_NOT_OPEN',
      `Bu işlem yalnızca açık adisyonlarda yapılabilir (mevcut durum: ${order.status}).`,
    );
  }
  return order;
}

function recalculateOrderInTx(
  tx: AppTransaction,
  businessId: string,
  orderId: string,
  discountKurus: number,
) {
  const items = tx
    .select()
    .from(orderItems)
    .where(and(eq(orderItems.orderId, orderId), eq(orderItems.businessId, businessId)))
    .all();

  let totals: ReturnType<typeof calculateOrderTotals>;
  try {
    totals = calculateOrderTotals(items, discountKurus);
  } catch (err) {
    throw new AppError(
      400,
      'INVALID_ORDER_TOTALS',
      err instanceof Error ? err.message : 'Adisyon toplamı hesaplanamadı.',
    );
  }

  const orderPayments = tx
    .select()
    .from(payments)
    .where(and(eq(payments.orderId, orderId), eq(payments.businessId, businessId)))
    .all();

  const balance = calculateOrderBalance(totals.totalKurus, orderPayments);
  if (balance.netPaidKurus > totals.totalKurus) {
    throw new AppError(
      409,
      'PAID_EXCEEDS_TOTAL',
      'Yeni adisyon toplamı net ödenen tutarın altına düşemez; önce iade yapılmalıdır.',
    );
  }

  tx.update(orders)
    .set({
      subtotalKurus: totals.subtotalKurus,
      discountKurus: totals.discountKurus,
      totalKurus: totals.totalKurus,
    })
    .where(and(eq(orders.id, orderId), eq(orders.businessId, businessId)))
    .run();

  return totals;
}

export interface OrderItemModifierSnapshot {
  optionId: string;
  groupName: string;
  name: string;
  priceDeltaKurus: number;
}

function parseModifiersJson(raw: string | null): OrderItemModifierSnapshot[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OrderItemModifierSnapshot[]) : [];
  } catch {
    return [];
  }
}

function insertOrderItemsInTx(
  tx: AppTransaction,
  actor: AuthUser,
  orderId: string,
  inputs: ReadonlyArray<OrderItemInput>,
  now: number,
) {
  const productIds = [...new Set(inputs.map((item) => item.productId))];
  const foundProducts = tx
    .select()
    .from(products)
    .where(
      and(
        eq(products.businessId, actor.businessId),
        inArray(products.id, productIds),
      ),
    )
    .all();

  const foundOptions =
    productIds.length > 0
      ? tx
          .select()
          .from(productOptions)
          .where(
            and(
              eq(productOptions.businessId, actor.businessId),
              eq(productOptions.isActive, true),
              inArray(productOptions.productId, productIds),
            ),
          )
          .all()
      : [];

  const optionsByProductId = new Map<string, typeof foundOptions>();
  for (const opt of foundOptions) {
    const list = optionsByProductId.get(opt.productId) ?? [];
    list.push(opt);
    optionsByProductId.set(opt.productId, list);
  }

  const productMap = new Map(foundProducts.map((p) => [p.id, p]));
  const insertedSummary: Array<{
    orderItemId: string;
    productId: string;
    categoryId: string;
    printerId: string | null;
    name: string;
    quantity: number;
    unitPriceKurus: number;
    note: string | null;
    modifiers: OrderItemModifierSnapshot[];
  }> = [];

  for (const input of inputs) {
    const product = productMap.get(input.productId);
    if (!product || !product.isActive) {
      throw new AppError(
        400,
        'INVALID_PRODUCT',
        `Ürün bulunamadı veya pasif: ${input.productId}`,
      );
    }

    if (product.isOutOfStock) {
      throw new AppError(
        409,
        'PRODUCT_OUT_OF_STOCK',
        `"${product.name}" şu anda tükendi (stokta yok).`,
      );
    }

    const availableOptions = optionsByProductId.get(product.id) ?? [];
    const optionMap = new Map(availableOptions.map((o) => [o.id, o]));
    const requestedOptionIds = [...new Set(input.optionIds ?? [])];

    const selectedOptions: typeof availableOptions = [];
    for (const optId of requestedOptionIds) {
      const opt = optionMap.get(optId);
      if (!opt) {
        throw new AppError(
          400,
          'INVALID_OPTION',
          `"${product.name}" için geçersiz opsiyon seçimi.`,
        );
      }
      selectedOptions.push(opt);
    }

    // Group validation: required groups & maxSelect limits
    const groupsMeta = new Map<
      string,
      { isRequired: boolean; maxSelect: number }
    >();
    for (const opt of availableOptions) {
      const prev = groupsMeta.get(opt.groupName);
      if (!prev) {
        groupsMeta.set(opt.groupName, {
          isRequired: opt.isRequired,
          maxSelect: opt.maxSelect,
        });
      } else {
        groupsMeta.set(opt.groupName, {
          isRequired: prev.isRequired || opt.isRequired,
          maxSelect:
            prev.maxSelect === 0 || opt.maxSelect === 0
              ? 0
              : Math.max(prev.maxSelect, opt.maxSelect),
        });
      }
    }

    const selectedCountByGroup = new Map<string, number>();
    for (const opt of selectedOptions) {
      selectedCountByGroup.set(
        opt.groupName,
        (selectedCountByGroup.get(opt.groupName) ?? 0) + 1,
      );
    }

    for (const [groupName, meta] of groupsMeta.entries()) {
      const count = selectedCountByGroup.get(groupName) ?? 0;
      if (meta.isRequired && count === 0) {
        throw new AppError(
          400,
          'REQUIRED_OPTION_MISSING',
          `"${product.name}" için "${groupName}" seçimi zorunludur.`,
        );
      }
      if (meta.maxSelect > 0 && count > meta.maxSelect) {
        throw new AppError(
          400,
          'TOO_MANY_OPTIONS',
          `"${product.name}" — "${groupName}" grubunda en fazla ${meta.maxSelect} seçim yapılabilir.`,
        );
      }
    }

    const modifiersSnapshot: OrderItemModifierSnapshot[] = selectedOptions.map(
      (opt) => ({
        optionId: opt.id,
        groupName: opt.groupName,
        name: opt.name,
        priceDeltaKurus: opt.priceDeltaKurus,
      }),
    );

    const modifierDeltaKurus = modifiersSnapshot.reduce(
      (sum, m) => sum + m.priceDeltaKurus,
      0,
    );
    const effectiveUnitPriceKurus = product.priceKurus + modifierDeltaKurus;

    const orderItemId = crypto.randomUUID();
    tx.insert(orderItems)
      .values({
        id: orderItemId,
        businessId: actor.businessId,
        orderId,
        productId: product.id,
        productNameSnapshot: product.name,
        unitPriceKurus: effectiveUnitPriceKurus,
        quantity: input.quantity,
        paidQuantity: 0,
        status: 'active',
        note: input.note ?? null,
        modifiersJson:
          modifiersSnapshot.length > 0 ? JSON.stringify(modifiersSnapshot) : null,
        cancelReason: null,
        createdBy: actor.id,
        createdAt: now,
      })
      .run();

    const modifierLabel =
      modifiersSnapshot.length > 0
        ? modifiersSnapshot.map((m) => m.name).join(', ')
        : null;
    const printNote = [modifierLabel, input.note ?? null]
      .filter(Boolean)
      .join(' | ') || null;

    insertedSummary.push({
      orderItemId,
      productId: product.id,
      categoryId: product.categoryId,
      printerId: product.printerId,
      name: product.name,
      quantity: input.quantity,
      unitPriceKurus: effectiveUnitPriceKurus,
      note: printNote,
      modifiers: modifiersSnapshot,
    });
  }

  return insertedSummary;
}

export function getOrderDetail(
  executor: DbExecutor,
  businessId: string,
  orderId: string,
) {
  const order = requireOrder(executor, businessId, orderId);

  const channel = executor
    .select()
    .from(channels)
    .where(and(eq(channels.id, order.channelId), eq(channels.businessId, businessId)))
    .get();

  const table = order.tableId
    ? executor
        .select()
        .from(tables)
        .where(and(eq(tables.id, order.tableId), eq(tables.businessId, businessId)))
        .get() ?? null
    : null;

  const items = executor
    .select()
    .from(orderItems)
    .where(and(eq(orderItems.orderId, orderId), eq(orderItems.businessId, businessId)))
    .orderBy(orderItems.createdAt)
    .all();

  const orderPayments = executor
    .select()
    .from(payments)
    .where(and(eq(payments.orderId, orderId), eq(payments.businessId, businessId)))
    .orderBy(payments.createdAt)
    .all();

  const paymentIds = orderPayments.map((p) => p.id);
  const splitRows =
    paymentIds.length > 0
      ? executor
          .select()
          .from(paymentItems)
          .where(
            and(
              eq(paymentItems.businessId, businessId),
              inArray(paymentItems.paymentId, paymentIds),
            ),
          )
          .all()
      : [];

  const splitByPaymentId = new Map<string, typeof splitRows>();
  for (const row of splitRows) {
    const list = splitByPaymentId.get(row.paymentId) ?? [];
    list.push(row);
    splitByPaymentId.set(row.paymentId, list);
  }

  const paymentsWithItems = orderPayments.map((payment) => ({
    ...payment,
    items: splitByPaymentId.get(payment.id) ?? [],
  }));

  const openedByUser = executor
    .select({ name: users.name })
    .from(users)
    .where(and(eq(users.id, order.openedBy), eq(users.businessId, businessId)))
    .get();

  const balance = calculateOrderBalance(order.totalKurus, orderPayments);
  const itemsWithModifiers = items.map((item) => ({
    ...item,
    modifiers: parseModifiersJson(item.modifiersJson),
  }));
  const lastItemAt =
    items.length > 0
      ? items.reduce((max, item) => (item.createdAt > max ? item.createdAt : max), order.openedAt)
      : order.openedAt;

  return {
    ...order,
    openedByName: openedByUser?.name ?? 'Personel',
    lastItemAt,
    channel: channel ?? null,
    table,
    items: itemsWithModifiers,
    payments: paymentsWithItems,
    balance,
  };
}

export function listOrders(
  db: AppDatabase,
  businessId: string,
  filters: {
    status?: OrderStatus;
    channelId?: string;
    tableId?: string;
  } = {},
) {
  const conditions = [eq(orders.businessId, businessId)];
  if (filters.status) {
    conditions.push(eq(orders.status, filters.status));
  }
  if (filters.channelId) {
    conditions.push(eq(orders.channelId, filters.channelId));
  }
  if (filters.tableId) {
    conditions.push(eq(orders.tableId, filters.tableId));
  }

  const orderRows = db
    .select()
    .from(orders)
    .where(and(...conditions))
    .orderBy(desc(orders.openedAt))
    .all();

  if (orderRows.length === 0) {
    return [];
  }

  const channelRows = db
    .select()
    .from(channels)
    .where(eq(channels.businessId, businessId))
    .all();
  const channelMap = new Map(channelRows.map((c) => [c.id, c]));

  const tableRows = db
    .select()
    .from(tables)
    .where(eq(tables.businessId, businessId))
    .all();
  const tableMap = new Map(tableRows.map((t) => [t.id, t]));

  const orderIds = orderRows.map((o) => o.id);
  const allPayments = db
    .select()
    .from(payments)
    .where(
      and(eq(payments.businessId, businessId), inArray(payments.orderId, orderIds)),
    )
    .all();

  const paymentsByOrderId = new Map<string, typeof allPayments>();
  for (const payment of allPayments) {
    const list = paymentsByOrderId.get(payment.orderId) ?? [];
    list.push(payment);
    paymentsByOrderId.set(payment.orderId, list);
  }

  return orderRows.map((order) => {
    const orderPayments = paymentsByOrderId.get(order.id) ?? [];
    return {
      ...order,
      channel: channelMap.get(order.channelId) ?? null,
      table: order.tableId ? tableMap.get(order.tableId) ?? null : null,
      balance: calculateOrderBalance(order.totalKurus, orderPayments),
    };
  });
}

export function openOrder(
  db: AppDatabase,
  actor: AuthUser,
  input: CreateOrderInput,
  idempotencyKey?: string,
): IdempotentResult<{ order: ReturnType<typeof getOrderDetail> }> {
  return db.transaction((tx) =>
    executeIdempotent(tx, {
      businessId: actor.businessId,
      key: idempotencyKey,
      endpoint: 'POST /api/orders',
      requestBody: input,
      statusCode: 201,
      execute: () => {
        const now = Date.now();
        const channel = tx
          .select()
          .from(channels)
          .where(
            and(
              eq(channels.id, input.channelId),
              eq(channels.businessId, actor.businessId),
            ),
          )
          .get();

        if (!channel || !channel.isActive) {
          throw new AppError(400, 'INVALID_CHANNEL', 'Sipariş kanalı geçersiz veya pasif.');
        }

        const resolvedTableId = input.tableId ?? null;
        let resolvedTableName: string | null = null;
        if (channel.type === 'table') {
          if (!resolvedTableId) {
            throw new AppError(
              400,
              'TABLE_REQUIRED',
              'Masa kanalı için tableId seçilmesi zorunludur.',
            );
          }

          if (!input.items || input.items.length === 0) {
            throw new AppError(
              400,
              'ITEMS_REQUIRED_FOR_TABLE',
              'Masa adisyonu en az bir ürün eklenerek açılabilir.',
            );
          }

          const table = tx
            .select()
            .from(tables)
            .where(
              and(
                eq(tables.id, resolvedTableId),
                eq(tables.businessId, actor.businessId),
              ),
            )
            .get();

          if (!table || !table.isActive) {
            throw new AppError(400, 'INVALID_TABLE', 'Masa bulunamadı veya pasif.');
          }
          resolvedTableName = table.name;

          const existingOpen = tx
            .select({ id: orders.id })
            .from(orders)
            .where(
              and(
                eq(orders.businessId, actor.businessId),
                eq(orders.tableId, resolvedTableId),
                eq(orders.status, 'open'),
              ),
            )
            .get();

          if (existingOpen) {
            throw new AppError(
              409,
              'TABLE_OCCUPIED',
              'Bu masada zaten açık bir adisyon bulunuyor.',
            );
          }
        } else if (resolvedTableId !== null) {
          throw new AppError(
            400,
            'TABLE_NOT_ALLOWED',
            'Masa dışı sipariş kanallarında masa ataması yapılamaz.',
          );
        }

        const maxOrderRow = tx
          .select({ maxNo: sql<number>`coalesce(max(${orders.orderNo}), 0)` })
          .from(orders)
          .where(eq(orders.businessId, actor.businessId))
          .get();

        const orderNo = (maxOrderRow?.maxNo ?? 0) + 1;
        const orderId = crypto.randomUUID();

        tx.insert(orders)
          .values({
            id: orderId,
            businessId: actor.businessId,
            channelId: channel.id,
            tableId: resolvedTableId,
            orderNo,
            customerName: input.customerName ?? null,
            customerPhone: input.customerPhone ?? null,
            deliveryAddress: input.deliveryAddress ?? null,
            note: input.note ?? null,
            status: 'open',
            subtotalKurus: 0,
            discountKurus: 0,
            totalKurus: 0,
            openedBy: actor.id,
            closedBy: null,
            openedAt: now,
            closedAt: null,
          })
          .run();

        recordAuditLog(tx, {
          businessId: actor.businessId,
          userId: actor.id,
          action: 'order_opened',
          entityType: 'order',
          entityId: orderId,
          details: {
            orderNo,
            channelId: channel.id,
            channelCode: channel.code,
            tableId: resolvedTableId,
          },
          createdAt: now,
        });

        if (input.items && input.items.length > 0) {
          const added = insertOrderItemsInTx(tx, actor, orderId, input.items, now);
          recalculateOrderInTx(tx, actor.businessId, orderId, 0);
          enqueueKitchenTicketsInTx(tx, {
            businessId: actor.businessId,
            orderId,
            orderNo,
            channelName: channel.name,
            tableName: resolvedTableName,
            waiterName: actor.name,
            customerName: input.customerName ?? null,
            customerPhone: input.customerPhone ?? null,
            deliveryAddress: input.deliveryAddress ?? null,
            orderNote: input.note ?? null,
            items: added,
            now,
          });
          recordAuditLog(tx, {
            businessId: actor.businessId,
            userId: actor.id,
            action: 'order_item_added',
            entityType: 'order',
            entityId: orderId,
            details: { items: added },
            createdAt: now,
          });
        }

        return {
          order: getOrderDetail(tx, actor.businessId, orderId),
        };
      },
    }),
  );
}

export function addOrderItems(
  db: AppDatabase,
  actor: AuthUser,
  orderId: string,
  input: AddOrderItemsInput,
  idempotencyKey?: string,
): IdempotentResult<{ order: ReturnType<typeof getOrderDetail> }> {
  return db.transaction((tx) =>
    executeIdempotent(tx, {
      businessId: actor.businessId,
      key: idempotencyKey,
      endpoint: `POST /api/orders/${orderId}/items`,
      requestBody: input,
      statusCode: 200,
      execute: () => {
        const now = Date.now();
        const order = requireOpenOrder(tx, actor.businessId, orderId);
        const added = insertOrderItemsInTx(tx, actor, orderId, input.items, now);
        recalculateOrderInTx(tx, actor.businessId, orderId, order.discountKurus);

        const channel = tx
          .select({ name: channels.name })
          .from(channels)
          .where(
            and(
              eq(channels.id, order.channelId),
              eq(channels.businessId, actor.businessId),
            ),
          )
          .get();
        const table = order.tableId
          ? tx
              .select({ name: tables.name })
              .from(tables)
              .where(
                and(
                  eq(tables.id, order.tableId),
                  eq(tables.businessId, actor.businessId),
                ),
              )
              .get()
          : null;

        enqueueKitchenTicketsInTx(tx, {
          businessId: actor.businessId,
          orderId,
          orderNo: order.orderNo,
          channelName: channel?.name ?? 'Sipariş',
          tableName: table?.name ?? null,
          waiterName: actor.name,
          customerName: order.customerName,
          customerPhone: order.customerPhone,
          deliveryAddress: order.deliveryAddress,
          orderNote: order.note,
          items: added,
          now,
        });

        recordAuditLog(tx, {
          businessId: actor.businessId,
          userId: actor.id,
          action: 'order_item_added',
          entityType: 'order',
          entityId: orderId,
          details: { items: added },
          createdAt: now,
        });

        return {
          order: getOrderDetail(tx, actor.businessId, orderId),
        };
      },
    }),
  );
}

function updateOrderItemStatus(
  db: AppDatabase,
  actor: AuthUser,
  orderId: string,
  itemId: string,
  targetStatus: 'cancelled' | 'complimentary',
  reason?: string,
) {
  return db.transaction((tx) => {
    const now = Date.now();
    const order = requireOpenOrder(tx, actor.businessId, orderId);

    const item = tx
      .select()
      .from(orderItems)
      .where(
        and(
          eq(orderItems.id, itemId),
          eq(orderItems.orderId, orderId),
          eq(orderItems.businessId, actor.businessId),
        ),
      )
      .get();

    if (!item) {
      throw new AppError(404, 'ORDER_ITEM_NOT_FOUND', 'Adisyon kalemi bulunamadı.');
    }

    if (item.status !== 'active') {
      throw new AppError(
        409,
        'ITEM_NOT_ACTIVE',
        `Yalnızca aktif kalemler güncellenebilir (mevcut durum: ${item.status}).`,
      );
    }

    if (item.paidQuantity > 0) {
      throw new AppError(
        409,
        'ITEM_ALREADY_PAID',
        'Kısmen veya tamamen ödenmiş kalem iptal/ikram yapılamaz.',
      );
    }

    tx.update(orderItems)
      .set({
        status: targetStatus,
        cancelReason: reason ?? null,
      })
      .where(and(eq(orderItems.id, itemId), eq(orderItems.businessId, actor.businessId)))
      .run();

    recalculateOrderInTx(tx, actor.businessId, orderId, order.discountKurus);

    if (targetStatus === 'cancelled') {
      const channel = tx
        .select({ name: channels.name })
        .from(channels)
        .where(
          and(
            eq(channels.id, order.channelId),
            eq(channels.businessId, actor.businessId),
          ),
        )
        .get();
      const table = order.tableId
        ? tx
            .select({ name: tables.name })
            .from(tables)
            .where(
              and(
                eq(tables.id, order.tableId),
                eq(tables.businessId, actor.businessId),
              ),
            )
            .get()
        : null;

      enqueueCancelTicketInTx(tx, {
        businessId: actor.businessId,
        orderId,
        orderNo: order.orderNo,
        channelName: channel?.name ?? 'Sipariş',
        tableName: table?.name ?? null,
        actorName: actor.name,
        productId: item.productId,
        productName: item.productNameSnapshot,
        quantity: item.quantity,
        reason: reason ?? 'Belirtilmedi',
        now,
      });
    }

    recordAuditLog(tx, {
      businessId: actor.businessId,
      userId: actor.id,
      action:
        targetStatus === 'cancelled'
          ? 'order_item_cancelled'
          : 'order_item_complimentary',
      entityType: 'order_item',
      entityId: itemId,
      details: {
        orderId,
        productName: item.productNameSnapshot,
        quantity: item.quantity,
        unitPriceKurus: item.unitPriceKurus,
        reason: reason ?? null,
      },
      createdAt: now,
    });

    return {
      order: getOrderDetail(tx, actor.businessId, orderId),
    };
  });
}

export function cancelOrderItem(
  db: AppDatabase,
  actor: AuthUser,
  orderId: string,
  itemId: string,
  reason: string,
) {
  return updateOrderItemStatus(db, actor, orderId, itemId, 'cancelled', reason);
}

export function markOrderItemComplimentary(
  db: AppDatabase,
  actor: AuthUser,
  orderId: string,
  itemId: string,
  reason?: string,
) {
  return updateOrderItemStatus(db, actor, orderId, itemId, 'complimentary', reason);
}

export function applyOrderDiscount(
  db: AppDatabase,
  actor: AuthUser,
  orderId: string,
  input: ApplyDiscountInput,
) {
  return db.transaction((tx) => {
    const now = Date.now();
    const order = requireOpenOrder(tx, actor.businessId, orderId);

    const totals = recalculateOrderInTx(
      tx,
      actor.businessId,
      orderId,
      input.discountKurus,
    );

    recordAuditLog(tx, {
      businessId: actor.businessId,
      userId: actor.id,
      action: 'order_discount_applied',
      entityType: 'order',
      entityId: orderId,
      details: {
        previousDiscountKurus: order.discountKurus,
        newDiscountKurus: totals.discountKurus,
        totalKurus: totals.totalKurus,
        reason: input.reason,
      },
      createdAt: now,
    });

    return {
      order: getOrderDetail(tx, actor.businessId, orderId),
    };
  });
}

export function recordPayment(
  db: AppDatabase,
  actor: AuthUser,
  orderId: string,
  input: RecordPaymentInput,
  idempotencyKey?: string,
): IdempotentResult<{
  order: ReturnType<typeof getOrderDetail>;
  paymentId: string;
  closed: boolean;
}> {
  return db.transaction((tx) =>
    executeIdempotent(tx, {
      businessId: actor.businessId,
      key: idempotencyKey,
      endpoint: `POST /api/orders/${orderId}/payments`,
      requestBody: input,
      statusCode: 201,
      execute: () => {
        const now = Date.now();
        const order = requireOpenOrder(tx, actor.businessId, orderId);

        const items = tx
          .select()
          .from(orderItems)
          .where(
            and(
              eq(orderItems.orderId, orderId),
              eq(orderItems.businessId, actor.businessId),
            ),
          )
          .all();

        const orderPayments = tx
          .select()
          .from(payments)
          .where(
            and(
              eq(payments.orderId, orderId),
              eq(payments.businessId, actor.businessId),
            ),
          )
          .all();

        const balance = calculateOrderBalance(order.totalKurus, orderPayments);
        const paymentId = crypto.randomUUID();
        let paymentAmountKurus: number;
        let splitDetails: Array<{
          orderItemId: string;
          quantity: number;
          amountKurus: number;
        }> = [];

        if (input.mode === 'amount') {
          try {
            paymentAmountKurus = validateAmountPayment(
              input.amountKurus,
              balance.remainingKurus,
            );
          } catch (err) {
            throw new AppError(
              400,
              'INVALID_PAYMENT',
              err instanceof Error ? err.message : 'Geçersiz ödeme tutarı.',
            );
          }

          tx.insert(payments)
            .values({
              id: paymentId,
              businessId: actor.businessId,
              orderId,
              type: 'payment',
              method: input.method,
              amountKurus: paymentAmountKurus,
              reason: null,
              createdBy: actor.id,
              createdAt: now,
            })
            .run();
        } else {
          let splitResult: ReturnType<typeof calculateItemSplitPayment>;
          try {
            splitResult = calculateItemSplitPayment(
              items,
              input.items,
              balance.remainingKurus,
            );
          } catch (err) {
            throw new AppError(
              400,
              'INVALID_SPLIT_PAYMENT',
              err instanceof Error ? err.message : 'Ürün bazlı ödeme geçersiz.',
            );
          }

          paymentAmountKurus = splitResult.totalAmountKurus;
          splitDetails = splitResult.items;

          if (paymentAmountKurus <= 0) {
            throw new AppError(
              400,
              'INVALID_PAYMENT',
              'Ödeme tutarı 0 kuruş olamaz.',
            );
          }

          tx.insert(payments)
            .values({
              id: paymentId,
              businessId: actor.businessId,
              orderId,
              type: 'payment',
              method: input.method,
              amountKurus: paymentAmountKurus,
              reason: null,
              createdBy: actor.id,
              createdAt: now,
            })
            .run();

          for (const splitItem of splitDetails) {
            tx.insert(paymentItems)
              .values({
                id: crypto.randomUUID(),
                businessId: actor.businessId,
                paymentId,
                orderItemId: splitItem.orderItemId,
                quantity: splitItem.quantity,
                amountKurus: splitItem.amountKurus,
              })
              .run();

            tx.update(orderItems)
              .set({
                paidQuantity: sql`${orderItems.paidQuantity} + ${splitItem.quantity}`,
              })
              .where(
                and(
                  eq(orderItems.id, splitItem.orderItemId),
                  eq(orderItems.businessId, actor.businessId),
                ),
              )
              .run();
          }
        }

        recordAuditLog(tx, {
          businessId: actor.businessId,
          userId: actor.id,
          action: 'payment_recorded',
          entityType: 'payment',
          entityId: paymentId,
          details: {
            orderId,
            mode: input.mode,
            method: input.method,
            amountKurus: paymentAmountKurus,
            ...(splitDetails.length > 0 ? { items: splitDetails } : {}),
          },
          createdAt: now,
        });

        const updatedBalance = calculateOrderBalance(order.totalKurus, [
          ...orderPayments,
          { type: 'payment', amountKurus: paymentAmountKurus },
        ]);

        let closed = false;
        if (updatedBalance.isSettled && input.autoClose !== false) {
          tx.update(orders)
            .set({
              status: 'closed',
              closedBy: actor.id,
              closedAt: now,
            })
            .where(and(eq(orders.id, orderId), eq(orders.businessId, actor.businessId)))
            .run();

          recordAuditLog(tx, {
            businessId: actor.businessId,
            userId: actor.id,
            action: 'order_closed',
            entityType: 'order',
            entityId: orderId,
            details: {
              orderNo: order.orderNo,
              totalKurus: order.totalKurus,
            },
            createdAt: now,
          });
          closed = true;
        }

        return {
          order: getOrderDetail(tx, actor.businessId, orderId),
          paymentId,
          closed,
        };
      },
    }),
  );
}

export function recordRefund(
  db: AppDatabase,
  actor: AuthUser,
  orderId: string,
  input: RecordRefundInput,
  idempotencyKey?: string,
): IdempotentResult<{
  order: ReturnType<typeof getOrderDetail>;
  paymentId: string;
}> {
  return db.transaction((tx) =>
    executeIdempotent(tx, {
      businessId: actor.businessId,
      key: idempotencyKey,
      endpoint: `POST /api/orders/${orderId}/refunds`,
      requestBody: input,
      statusCode: 201,
      execute: () => {
        const now = Date.now();
        const order = requireOrder(tx, actor.businessId, orderId);

        if (order.status === 'cancelled') {
          throw new AppError(
            409,
            'ORDER_CANCELLED',
            'İptal edilmiş adisyona iade kaydı eklenemez.',
          );
        }

        const orderPayments = tx
          .select()
          .from(payments)
          .where(
            and(
              eq(payments.orderId, orderId),
              eq(payments.businessId, actor.businessId),
            ),
          )
          .all();

        const balance = calculateOrderBalance(order.totalKurus, orderPayments);

        try {
          validateRefundAmount(input.amountKurus, balance.netPaidKurus);
        } catch (err) {
          throw new AppError(
            400,
            'INVALID_REFUND',
            err instanceof Error ? err.message : 'Geçersiz iade tutarı.',
          );
        }

        const paymentId = crypto.randomUUID();
        tx.insert(payments)
          .values({
            id: paymentId,
            businessId: actor.businessId,
            orderId,
            type: 'refund',
            method: input.method,
            amountKurus: input.amountKurus,
            reason: input.reason,
            createdBy: actor.id,
            createdAt: now,
          })
          .run();

        recordAuditLog(tx, {
          businessId: actor.businessId,
          userId: actor.id,
          action: 'refund_recorded',
          entityType: 'payment',
          entityId: paymentId,
          details: {
            orderId,
            orderStatus: order.status,
            method: input.method,
            amountKurus: input.amountKurus,
            reason: input.reason,
          },
          createdAt: now,
        });

        return {
          order: getOrderDetail(tx, actor.businessId, orderId),
          paymentId,
        };
      },
    }),
  );
}

export function cancelOrder(
  db: AppDatabase,
  actor: AuthUser,
  orderId: string,
  reason: string,
) {
  return db.transaction((tx) => {
    const now = Date.now();
    const order = requireOpenOrder(tx, actor.businessId, orderId);

    const orderPayments = tx
      .select()
      .from(payments)
      .where(
        and(eq(payments.orderId, orderId), eq(payments.businessId, actor.businessId)),
      )
      .all();

    const balance = calculateOrderBalance(order.totalKurus, orderPayments);
    if (balance.netPaidKurus > 0) {
      throw new AppError(
        409,
        'ORDER_HAS_PAYMENTS',
        'Net ödemesi bulunan adisyon iptal edilemez; önce iade kaydı oluşturulmalıdır.',
      );
    }

    tx.update(orders)
      .set({
        status: 'cancelled',
        closedBy: actor.id,
        closedAt: now,
      })
      .where(and(eq(orders.id, orderId), eq(orders.businessId, actor.businessId)))
      .run();

    recordAuditLog(tx, {
      businessId: actor.businessId,
      userId: actor.id,
      action: 'order_cancelled',
      entityType: 'order',
      entityId: orderId,
      details: {
        orderNo: order.orderNo,
        reason,
      },
      createdAt: now,
    });

    return {
      order: getOrderDetail(tx, actor.businessId, orderId),
    };
  });
}

export function transferOrderTable(
  db: AppDatabase,
  actor: AuthUser,
  orderId: string,
  targetTableId: string,
) {
  return db.transaction((tx) => {
    const now = Date.now();
    const order = requireOpenOrder(tx, actor.businessId, orderId);

    if (!order.tableId) {
      throw new AppError(
        400,
        'NOT_A_TABLE_ORDER',
        'Yalnızca masa adisyonları başka bir masaya taşınabilir.',
      );
    }

    if (order.tableId === targetTableId) {
      throw new AppError(400, 'SAME_TABLE', 'Adisyon zaten seçilen masada.');
    }

    const targetTable = tx
      .select()
      .from(tables)
      .where(
        and(eq(tables.id, targetTableId), eq(tables.businessId, actor.businessId)),
      )
      .get();

    if (!targetTable || !targetTable.isActive) {
      throw new AppError(400, 'INVALID_TABLE', 'Hedef masa bulunamadı veya pasif.');
    }

    const occupied = tx
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.businessId, actor.businessId),
          eq(orders.tableId, targetTableId),
          eq(orders.status, 'open'),
        ),
      )
      .get();

    if (occupied) {
      throw new AppError(
        409,
        'TABLE_OCCUPIED',
        'Hedef masada zaten açık bir adisyon bulunuyor.',
      );
    }

    const previousTableId = order.tableId;
    tx.update(orders)
      .set({ tableId: targetTableId })
      .where(and(eq(orders.id, orderId), eq(orders.businessId, actor.businessId)))
      .run();

    recordAuditLog(tx, {
      businessId: actor.businessId,
      userId: actor.id,
      action: 'order_table_transferred',
      entityType: 'order',
      entityId: orderId,
      details: {
        orderNo: order.orderNo,
        fromTableId: previousTableId,
        toTableId: targetTableId,
        toTableName: targetTable.name,
      },
      createdAt: now,
    });

    return {
      order: getOrderDetail(tx, actor.businessId, orderId),
    };
  });
}

/**
 * Transfers selected active, unpaid items (full or partial quantity) from one
 * open table order to another table. If the target table already has an open
 * order, items are merged into it; otherwise a new open order is created.
 * If the source order has no remaining active items and zero net payments, it
 * is automatically cancelled so no empty ghost table remains open.
 */
export function transferOrderItems(
  db: AppDatabase,
  actor: AuthUser,
  sourceOrderId: string,
  input: TransferOrderItemsInput,
) {
  return db.transaction((tx) => {
    const now = Date.now();
    const sourceOrder = requireOpenOrder(tx, actor.businessId, sourceOrderId);

    if (!sourceOrder.tableId) {
      throw new AppError(
        400,
        'NOT_A_TABLE_ORDER',
        'Yalnızca masa adisyonlarından başka masaya ürün aktarılabilir.',
      );
    }

    if (sourceOrder.tableId === input.targetTableId) {
      throw new AppError(400, 'SAME_TABLE', 'Hedef masa mevcut masa ile aynı olamaz.');
    }

    const targetTable = tx
      .select()
      .from(tables)
      .where(
        and(eq(tables.id, input.targetTableId), eq(tables.businessId, actor.businessId)),
      )
      .get();

    if (!targetTable || !targetTable.isActive) {
      throw new AppError(400, 'INVALID_TABLE', 'Hedef masa bulunamadı veya pasif.');
    }

    // Aggregate quantities per orderItemId
    const qtyByItemId = new Map<string, number>();
    for (const entry of input.items) {
      qtyByItemId.set(
        entry.orderItemId,
        (qtyByItemId.get(entry.orderItemId) ?? 0) + entry.quantity,
      );
    }

    const sourceItems = tx
      .select()
      .from(orderItems)
      .where(
        and(
          eq(orderItems.orderId, sourceOrderId),
          eq(orderItems.businessId, actor.businessId),
        ),
      )
      .all();
    const sourceItemMap = new Map(sourceItems.map((i) => [i.id, i]));

    for (const [itemId, transferQty] of qtyByItemId.entries()) {
      const item = sourceItemMap.get(itemId);
      if (!item) {
        throw new AppError(404, 'ORDER_ITEM_NOT_FOUND', 'Aktarılacak ürün kalemi bulunamadı.');
      }
      if (item.status !== 'active') {
        throw new AppError(
          409,
          'ITEM_NOT_ACTIVE',
          `Yalnızca aktif kalemler aktarılabilir: ${item.productNameSnapshot}`,
        );
      }
      if (item.paidQuantity > 0) {
        throw new AppError(
          409,
          'ITEM_ALREADY_PAID',
          `Kısmen veya tamamen ödenmiş kalem aktarılamaz: ${item.productNameSnapshot}`,
        );
      }
      if (transferQty > item.quantity) {
        throw new AppError(
          400,
          'INVALID_TRANSFER_QUANTITY',
          `"${item.productNameSnapshot}" için aktarım adedi mevcut adetten fazla olamaz.`,
        );
      }
    }

    // Find existing open order on target table or open a new one
    let targetOrder = tx
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.businessId, actor.businessId),
          eq(orders.tableId, input.targetTableId),
          eq(orders.status, 'open'),
        ),
      )
      .get();

    if (!targetOrder) {
      const maxOrderRow = tx
        .select({ maxNo: sql<number>`coalesce(max(${orders.orderNo}), 0)` })
        .from(orders)
        .where(eq(orders.businessId, actor.businessId))
        .get();
      const nextOrderNo = (maxOrderRow?.maxNo ?? 0) + 1;
      const newOrderId = crypto.randomUUID();

      const newOrderRow = {
        id: newOrderId,
        businessId: actor.businessId,
        channelId: sourceOrder.channelId,
        tableId: input.targetTableId,
        orderNo: nextOrderNo,
        customerName: null,
        customerPhone: null,
        deliveryAddress: null,
        note: null,
        status: 'open' as const,
        subtotalKurus: 0,
        discountKurus: 0,
        totalKurus: 0,
        openedBy: actor.id,
        closedBy: null,
        openedAt: now,
        closedAt: null,
      };
      tx.insert(orders).values(newOrderRow).run();
      targetOrder = newOrderRow;

      recordAuditLog(tx, {
        businessId: actor.businessId,
        userId: actor.id,
        action: 'order_opened',
        entityType: 'order',
        entityId: newOrderId,
        details: {
          orderNo: nextOrderNo,
          channelId: sourceOrder.channelId,
          tableId: input.targetTableId,
          createdByItemTransferFromOrderId: sourceOrderId,
        },
        createdAt: now,
      });
    }

    const movedSummary: Array<{
      productName: string;
      quantity: number;
      unitPriceKurus: number;
    }> = [];

    for (const [itemId, transferQty] of qtyByItemId.entries()) {
      const item = sourceItemMap.get(itemId)!;
      if (transferQty === item.quantity) {
        tx.update(orderItems)
          .set({ orderId: targetOrder.id })
          .where(
            and(eq(orderItems.id, item.id), eq(orderItems.businessId, actor.businessId)),
          )
          .run();
      } else {
        tx.update(orderItems)
          .set({ quantity: item.quantity - transferQty })
          .where(
            and(eq(orderItems.id, item.id), eq(orderItems.businessId, actor.businessId)),
          )
          .run();

        tx.insert(orderItems)
          .values({
            id: crypto.randomUUID(),
            businessId: actor.businessId,
            orderId: targetOrder.id,
            productId: item.productId,
            productNameSnapshot: item.productNameSnapshot,
            unitPriceKurus: item.unitPriceKurus,
            quantity: transferQty,
            paidQuantity: 0,
            status: 'active',
            note: item.note,
            modifiersJson: item.modifiersJson,
            cancelReason: null,
            createdBy: item.createdBy,
            createdAt: item.createdAt,
          })
          .run();
      }

      movedSummary.push({
        productName: item.productNameSnapshot,
        quantity: transferQty,
        unitPriceKurus: item.unitPriceKurus,
      });
    }

    // Recalculate target order
    recalculateOrderInTx(
      tx,
      actor.businessId,
      targetOrder.id,
      targetOrder.discountKurus,
    );

    // Check remaining active items and payments on source order
    const remainingSourceItems = tx
      .select()
      .from(orderItems)
      .where(
        and(
          eq(orderItems.orderId, sourceOrderId),
          eq(orderItems.businessId, actor.businessId),
        ),
      )
      .all();

    const remainingActiveItems = remainingSourceItems.filter((i) => i.status === 'active');
    const sourcePayments = tx
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.orderId, sourceOrderId),
          eq(payments.businessId, actor.businessId),
        ),
      )
      .all();
    const sourceNetPaid = calculateOrderBalance(0, sourcePayments).netPaidKurus;

    let sourceClosed = false;
    if (remainingActiveItems.length === 0 && sourceNetPaid === 0) {
      tx.update(orders)
        .set({
          subtotalKurus: 0,
          discountKurus: 0,
          totalKurus: 0,
          status: 'cancelled',
          closedBy: actor.id,
          closedAt: now,
        })
        .where(
          and(eq(orders.id, sourceOrderId), eq(orders.businessId, actor.businessId)),
        )
        .run();
      sourceClosed = true;
    } else {
      const remainingSubtotal = remainingActiveItems.reduce(
        (sum, i) => sum + i.unitPriceKurus * i.quantity,
        0,
      );
      const safeDiscount = Math.min(sourceOrder.discountKurus, remainingSubtotal);
      recalculateOrderInTx(tx, actor.businessId, sourceOrderId, safeDiscount);
    }

    recordAuditLog(tx, {
      businessId: actor.businessId,
      userId: actor.id,
      action: 'order_items_transferred',
      entityType: 'order',
      entityId: sourceOrderId,
      details: {
        fromOrderId: sourceOrderId,
        fromTableId: sourceOrder.tableId,
        toOrderId: targetOrder.id,
        toTableId: input.targetTableId,
        toTableName: targetTable.name,
        sourceClosed,
        items: movedSummary,
      },
      createdAt: now,
    });

    return {
      sourceOrder: getOrderDetail(tx, actor.businessId, sourceOrderId),
      targetOrder: getOrderDetail(tx, actor.businessId, targetOrder.id),
      sourceClosed,
    };
  });
}
