import { PAYMENT_METHODS, type PaymentMethod } from '@restoran/shared';
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.js';
import {
  auditLogs,
  categories,
  channels,
  orderItems,
  orders,
  payments,
  products,
  tables,
  users,
} from '../db/schema.js';

export interface SummaryReportFilter {
  fromMs: number;
  toMs: number;
  includeManagerAnalytics?: boolean;
}

export function getSummaryReport(
  db: AppDatabase,
  businessId: string,
  filter: SummaryReportFilter,
) {
  const orderRows = db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.businessId, businessId),
        gte(orders.openedAt, filter.fromMs),
        lte(orders.openedAt, filter.toMs),
      ),
    )
    .all();

  let openOrderCount = 0;
  let closedOrderCount = 0;
  let cancelledOrderCount = 0;
  let grossSalesKurus = 0;
  let discountTotalKurus = 0;
  let netSalesKurus = 0;

  const channelAccumulators = new Map<
    string,
    { orderCount: number; netSalesKurus: number }
  >();

  for (const order of orderRows) {
    if (order.status === 'open') {
      openOrderCount += 1;
    } else if (order.status === 'closed') {
      closedOrderCount += 1;
    } else {
      cancelledOrderCount += 1;
    }

    if (order.status !== 'cancelled') {
      grossSalesKurus += order.subtotalKurus;
      discountTotalKurus += order.discountKurus;
      netSalesKurus += order.totalKurus;

      const current = channelAccumulators.get(order.channelId) ?? {
        orderCount: 0,
        netSalesKurus: 0,
      };
      current.orderCount += 1;
      current.netSalesKurus += order.totalKurus;
      channelAccumulators.set(order.channelId, current);
    }
  }

  const businessChannels = db
    .select()
    .from(channels)
    .where(eq(channels.businessId, businessId))
    .all();
  const channelMap = new Map(businessChannels.map((c) => [c.id, c]));

  const salesByChannel = businessChannels.map((ch) => {
    const acc = channelAccumulators.get(ch.id) ?? {
      orderCount: 0,
      netSalesKurus: 0,
    };
    return {
      channelId: ch.id,
      code: ch.code,
      name: ch.name,
      type: ch.type,
      orderCount: acc.orderCount,
      netSalesKurus: acc.netSalesKurus,
    };
  });

  const paymentRows = db
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.businessId, businessId),
        gte(payments.createdAt, filter.fromMs),
        lte(payments.createdAt, filter.toMs),
      ),
    )
    .all();

  const methodTotals = new Map<
    PaymentMethod,
    { paidKurus: number; refundedKurus: number }
  >();
  for (const method of PAYMENT_METHODS) {
    methodTotals.set(method, { paidKurus: 0, refundedKurus: 0 });
  }

  for (const payment of paymentRows) {
    const entry = methodTotals.get(payment.method) ?? {
      paidKurus: 0,
      refundedKurus: 0,
    };
    if (payment.type === 'payment') {
      entry.paidKurus += payment.amountKurus;
    } else {
      entry.refundedKurus += payment.amountKurus;
    }
    methodTotals.set(payment.method, entry);
  }

  const paymentsByMethod = PAYMENT_METHODS.map((method) => {
    const totals = methodTotals.get(method)!;
    return {
      method,
      paidKurus: totals.paidKurus,
      refundedKurus: totals.refundedKurus,
      netKurus: totals.paidKurus - totals.refundedKurus,
    };
  });

  // Item cancellations recorded in audit_logs within the requested date range
  const cancelAuditRows = db
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.businessId, businessId),
        eq(auditLogs.action, 'order_item_cancelled'),
        gte(auditLogs.createdAt, filter.fromMs),
        lte(auditLogs.createdAt, filter.toMs),
      ),
    )
    .orderBy(desc(auditLogs.createdAt))
    .all();

  const businessUsers = db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.businessId, businessId))
    .all();
  const userNameMap = new Map(businessUsers.map((u) => [u.id, u.name]));

  const businessTables = db
    .select({ id: tables.id, name: tables.name })
    .from(tables)
    .where(eq(tables.businessId, businessId))
    .all();
  const tableNameMap = new Map(businessTables.map((t) => [t.id, t.name]));

  const cancelledOrderIds = new Set<string>();
  const parsedCancels = cancelAuditRows.map((row) => {
    const details = JSON.parse(row.detailsJson) as {
      orderId?: string;
      productName?: string;
      quantity?: number;
      unitPriceKurus?: number;
      reason?: string | null;
    };
    if (details.orderId) {
      cancelledOrderIds.add(details.orderId);
    }
    return { row, details };
  });

  const relatedOrders =
    cancelledOrderIds.size > 0
      ? db
          .select({
            id: orders.id,
            orderNo: orders.orderNo,
            channelId: orders.channelId,
            tableId: orders.tableId,
          })
          .from(orders)
          .where(
            and(
              eq(orders.businessId, businessId),
              inArray(orders.id, [...cancelledOrderIds]),
            ),
          )
          .all()
      : [];
  const relatedOrderMap = new Map(relatedOrders.map((o) => [o.id, o]));

  let cancelledQuantityTotal = 0;
  let cancelledAmountKurus = 0;

  const cancelledItems = parsedCancels.map(({ row, details }) => {
    const quantity = details.quantity ?? 1;
    const unitPriceKurus = details.unitPriceKurus ?? 0;
    const totalKurus = quantity * unitPriceKurus;
    cancelledQuantityTotal += quantity;
    cancelledAmountKurus += totalKurus;

    const relOrder = details.orderId ? relatedOrderMap.get(details.orderId) : undefined;
    const chName = relOrder ? channelMap.get(relOrder.channelId)?.name ?? 'Sipariş' : 'Sipariş';
    const tblName =
      relOrder?.tableId ? tableNameMap.get(relOrder.tableId) ?? null : null;

    return {
      orderItemId: row.entityId,
      orderId: details.orderId ?? '',
      orderNo: relOrder?.orderNo ?? null,
      locationName: tblName ? `${chName} - ${tblName}` : chName,
      productName: details.productName ?? 'Ürün',
      quantity,
      unitPriceKurus,
      totalKurus,
      reason: details.reason ?? null,
      cancelledByName: row.userId ? userNameMap.get(row.userId) ?? 'Yönetici' : 'Yönetici',
      cancelledAt: row.createdAt,
    };
  });

  let managerAnalytics: {
    kpis: {
      avgOrderKurus: number;
      avgTableDurationMinutes: number | null;
      openTablesCount: number;
      openTablesPendingKurus: number;
      previousNetSalesKurus: number;
      netSalesDeltaPercent: number | null;
    };
    topProducts: Array<{
      productId: string;
      productName: string;
      categoryName: string;
      quantity: number;
      totalKurus: number;
    }>;
    salesByCategory: Array<{
      categoryId: string;
      categoryName: string;
      quantity: number;
      totalKurus: number;
    }>;
    hourlyTraffic: Array<{
      hour: number;
      orderCount: number;
      netSalesKurus: number;
    }>;
    peakHour: number | null;
    lossSummary: {
      totalLossKurus: number;
      cancelledItemsCount: number;
      cancelledItemsKurus: number;
      complimentaryCount: number;
      complimentaryKurus: number;
      complimentaryItems: Array<{
        orderItemId: string;
        orderId: string;
        orderNo: number | null;
        locationName: string;
        productName: string;
        quantity: number;
        totalKurus: number;
        reason: string | null;
        createdAt: number;
      }>;
      discountOrderCount: number;
      discountTotalKurus: number;
      refundCount: number;
      refundTotalKurus: number;
      refunds: Array<{
        paymentId: string;
        orderId: string;
        orderNo: number | null;
        method: PaymentMethod;
        amountKurus: number;
        reason: string | null;
        createdByName: string;
        createdAt: number;
      }>;
    };
  } | null = null;

  if (filter.includeManagerAnalytics) {
    const nonCancelledOrders = orderRows.filter((o) => o.status !== 'cancelled');
    const nonCancelledOrderIds = nonCancelledOrders.map((o) => o.id);
    const orderById = new Map(orderRows.map((o) => [o.id, o]));

    const avgOrderKurus =
      nonCancelledOrders.length > 0
        ? Math.round(netSalesKurus / nonCancelledOrders.length)
        : 0;

    // Average duration of closed table orders in this period
    const closedTableDurationsMin: number[] = [];
    let discountOrderCount = 0;
    for (const o of nonCancelledOrders) {
      if (o.discountKurus > 0) {
        discountOrderCount += 1;
      }
      if (o.status === 'closed' && o.tableId && o.closedAt && o.closedAt >= o.openedAt) {
        closedTableDurationsMin.push((o.closedAt - o.openedAt) / 60_000);
      }
    }
    const avgTableDurationMinutes =
      closedTableDurationsMin.length > 0
        ? Math.round(
            closedTableDurationsMin.reduce((a, b) => a + b, 0) /
              closedTableDurationsMin.length,
          )
        : null;

    // Live currently-open tables snapshot
    const liveOpenTableOrders = db
      .select({ totalKurus: orders.totalKurus, tableId: orders.tableId })
      .from(orders)
      .where(and(eq(orders.businessId, businessId), eq(orders.status, 'open')))
      .all()
      .filter((o) => Boolean(o.tableId));
    const openTablesCount = liveOpenTableOrders.length;
    const openTablesPendingKurus = liveOpenTableOrders.reduce(
      (sum, o) => sum + o.totalKurus,
      0,
    );

    // Previous equal-length period comparison
    const spanMs = Math.max(60_000, filter.toMs - filter.fromMs);
    const prevFromMs = Math.max(0, filter.fromMs - spanMs - 1);
    const prevToMs = Math.max(0, filter.fromMs - 1);
    const prevOrders =
      prevToMs > prevFromMs
        ? db
            .select({ status: orders.status, totalKurus: orders.totalKurus })
            .from(orders)
            .where(
              and(
                eq(orders.businessId, businessId),
                gte(orders.openedAt, prevFromMs),
                lte(orders.openedAt, prevToMs),
              ),
            )
            .all()
        : [];
    const previousNetSalesKurus = prevOrders
      .filter((o) => o.status !== 'cancelled')
      .reduce((sum, o) => sum + o.totalKurus, 0);
    const netSalesDeltaPercent =
      previousNetSalesKurus > 0
        ? Math.round(
            ((netSalesKurus - previousNetSalesKurus) / previousNetSalesKurus) * 100,
          )
        : null;

    // Hourly traffic (0..23)
    const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      orderCount: 0,
      netSalesKurus: 0,
    }));
    for (const o of nonCancelledOrders) {
      const hr = new Date(o.openedAt).getHours();
      const bucket = hourlyBuckets[hr];
      if (bucket) {
        bucket.orderCount += 1;
        bucket.netSalesKurus += o.totalKurus;
      }
    }
    let peakHour: number | null = null;
    let peakSales = 0;
    for (const b of hourlyBuckets) {
      if (b.netSalesKurus > peakSales || (b.netSalesKurus === peakSales && b.orderCount > 0 && peakHour === null)) {
        peakSales = b.netSalesKurus;
        peakHour = b.hour;
      }
    }

    // Products & Categories breakdown + Complimentary items
    const businessProducts = db
      .select({
        id: products.id,
        categoryId: products.categoryId,
      })
      .from(products)
      .where(eq(products.businessId, businessId))
      .all();
    const productCategoryMap = new Map(
      businessProducts.map((p) => [p.id, p.categoryId]),
    );

    const businessCategories = db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.businessId, businessId))
      .all();
    const categoryNameMap = new Map(businessCategories.map((c) => [c.id, c.name]));

    const rangeOrderItems =
      nonCancelledOrderIds.length > 0
        ? db
            .select()
            .from(orderItems)
            .where(
              and(
                eq(orderItems.businessId, businessId),
                inArray(orderItems.orderId, nonCancelledOrderIds),
              ),
            )
            .all()
        : [];

    const productAgg = new Map<
      string,
      {
        productId: string;
        productName: string;
        categoryName: string;
        quantity: number;
        totalKurus: number;
      }
    >();
    const categoryAgg = new Map<
      string,
      {
        categoryId: string;
        categoryName: string;
        quantity: number;
        totalKurus: number;
      }
    >();

    let complimentaryCount = 0;
    let complimentaryKurus = 0;
    const complimentaryItems: Array<{
      orderItemId: string;
      orderId: string;
      orderNo: number | null;
      locationName: string;
      productName: string;
      quantity: number;
      totalKurus: number;
      reason: string | null;
      createdAt: number;
    }> = [];

    for (const item of rangeOrderItems) {
      const lineTotal = item.unitPriceKurus * item.quantity;
      if (item.status === 'active') {
        const catId = productCategoryMap.get(item.productId) ?? 'uncategorized';
        const catName = categoryNameMap.get(catId) ?? 'Diğer';

        const pEntry = productAgg.get(item.productId) ?? {
          productId: item.productId,
          productName: item.productNameSnapshot,
          categoryName: catName,
          quantity: 0,
          totalKurus: 0,
        };
        pEntry.quantity += item.quantity;
        pEntry.totalKurus += lineTotal;
        productAgg.set(item.productId, pEntry);

        const cEntry = categoryAgg.get(catId) ?? {
          categoryId: catId,
          categoryName: catName,
          quantity: 0,
          totalKurus: 0,
        };
        cEntry.quantity += item.quantity;
        cEntry.totalKurus += lineTotal;
        categoryAgg.set(catId, cEntry);
      } else if (item.status === 'complimentary') {
        complimentaryCount += item.quantity;
        complimentaryKurus += lineTotal;
        const ord = orderById.get(item.orderId);
        const chName = ord ? channelMap.get(ord.channelId)?.name ?? 'Sipariş' : 'Sipariş';
        const tblName = ord?.tableId ? tableNameMap.get(ord.tableId) ?? null : null;
        complimentaryItems.push({
          orderItemId: item.id,
          orderId: item.orderId,
          orderNo: ord?.orderNo ?? null,
          locationName: tblName ? `${chName} - ${tblName}` : chName,
          productName: item.productNameSnapshot,
          quantity: item.quantity,
          totalKurus: lineTotal,
          reason: item.cancelReason ?? null,
          createdAt: item.createdAt,
        });
      }
    }

    const topProducts = [...productAgg.values()]
      .sort((a, b) => b.totalKurus - a.totalKurus || b.quantity - a.quantity)
      .slice(0, 10);

    const salesByCategory = [...categoryAgg.values()].sort(
      (a, b) => b.totalKurus - a.totalKurus || b.quantity - a.quantity,
    );

    // Refunds list in range
    const refundPayments = paymentRows.filter((p) => p.type === 'refund');
    const refundOrderIds = [...new Set(refundPayments.map((p) => p.orderId))];
    const refundOrderRows =
      refundOrderIds.length > 0
        ? db
            .select({ id: orders.id, orderNo: orders.orderNo })
            .from(orders)
            .where(
              and(
                eq(orders.businessId, businessId),
                inArray(orders.id, refundOrderIds),
              ),
            )
            .all()
        : [];
    const refundOrderNoMap = new Map(refundOrderRows.map((o) => [o.id, o.orderNo]));

    const refundTotalKurus = refundPayments.reduce((s, p) => s + p.amountKurus, 0);
    const refunds = refundPayments
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((p) => ({
        paymentId: p.id,
        orderId: p.orderId,
        orderNo: refundOrderNoMap.get(p.orderId) ?? null,
        method: p.method,
        amountKurus: p.amountKurus,
        reason: p.reason ?? null,
        createdByName: userNameMap.get(p.createdBy) ?? 'Personel',
        createdAt: p.createdAt,
      }));

    managerAnalytics = {
      kpis: {
        avgOrderKurus,
        avgTableDurationMinutes,
        openTablesCount,
        openTablesPendingKurus,
        previousNetSalesKurus,
        netSalesDeltaPercent,
      },
      topProducts,
      salesByCategory,
      hourlyTraffic: hourlyBuckets,
      peakHour,
      lossSummary: {
        totalLossKurus:
          cancelledAmountKurus +
          complimentaryKurus +
          discountTotalKurus +
          refundTotalKurus,
        cancelledItemsCount: cancelledQuantityTotal,
        cancelledItemsKurus: cancelledAmountKurus,
        complimentaryCount,
        complimentaryKurus,
        complimentaryItems: complimentaryItems.sort((a, b) => b.createdAt - a.createdAt),
        discountOrderCount,
        discountTotalKurus,
        refundCount: refunds.length,
        refundTotalKurus,
        refunds,
      },
    };
  }

  return {
    range: {
      fromMs: filter.fromMs,
      toMs: filter.toMs,
    },
    orderCount: orderRows.length,
    openOrderCount,
    closedOrderCount,
    cancelledOrderCount,
    grossSalesKurus,
    discountTotalKurus,
    netSalesKurus,
    paymentsByMethod,
    salesByChannel,
    cancellations: {
      count: cancelledQuantityTotal,
      totalAmountKurus: cancelledAmountKurus,
      items: cancelledItems,
    },
    managerAnalytics,
  };
}
