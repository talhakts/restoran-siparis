import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { buildApp } from '../app.js';
import { createDb, type DbConnection } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { auditLogs } from '../db/schema.js';
import { seedDatabase } from '../db/seed.js';
import { WsHub, type WsSocketLike } from '../lib/ws-hub.js';

const TEST_SECRET = 'test-secret-key-for-api-tests';

interface CatalogResponse {
  areas: Array<{ id: string; name: string }>;
  tables: Array<{ id: string; name: string; openOrder: { id: string } | null }>;
  channels: Array<{ id: string; code: string; name: string; type: string }>;
  categories: Array<{ id: string; name: string }>;
  products: Array<{ id: string; name: string; priceKurus: number }>;
}

describe('Core POS API flows', () => {
  let connection: DbConnection;
  let app: FastifyInstance;
  let wsHub: WsHub;
  let businessId: string;

  async function loginWithPin(pin: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/pin-login',
      payload: { pin },
    });
    return res;
  }

  async function getCatalog(token: string): Promise<CatalogResponse> {
    const res = await app.inject({
      method: 'GET',
      url: '/api/catalog',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as CatalogResponse;
  }

  beforeEach(async () => {
    connection = createDb(':memory:');
    runMigrations(connection.db);
    const seeded = seedDatabase(connection.db, TEST_SECRET);
    businessId = seeded.businessId;
    wsHub = new WsHub();
    app = await buildApp({
      db: connection.db,
      sqlite: connection.sqlite,
      appSecret: TEST_SECRET,
      wsHub,
    });
  });

  afterEach(async () => {
    await app.close();
    connection.close();
  });

  it('authenticates via 4-digit PIN and enforces role-based permissions', async () => {
    const invalidRes = await loginWithPin('9999');
    expect(invalidRes.statusCode).toBe(401);

    const noAuthCatalog = await app.inject({ method: 'GET', url: '/api/catalog' });
    expect(noAuthCatalog.statusCode).toBe(401);

    const waiterLogin = await loginWithPin('3333');
    expect(waiterLogin.statusCode).toBe(200);
    const waiterAuth = waiterLogin.json() as {
      token: string;
      user: { role: string; name: string };
    };
    expect(waiterAuth.user.role).toBe('waiter');

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${waiterAuth.token}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().user.role).toBe('waiter');

    // Waiter cannot view financial summary report
    const waiterReportRes = await app.inject({
      method: 'GET',
      url: '/api/reports/summary',
      headers: { authorization: `Bearer ${waiterAuth.token}` },
    });
    expect(waiterReportRes.statusCode).toBe(403);

    const catalog = await getCatalog(waiterAuth.token);
    const tableChannel = catalog.channels.find((c) => c.code === 'table')!;
    const tableS1 = catalog.tables.find((t) => t.name === 'S1')!;
    const tea = catalog.products.find((p) => p.name === 'Demleme Çay Cam Bardak')!;

    // Waiter opens order on table S1
    const openRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterAuth.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS1.id,
        items: [{ productId: tea.id, quantity: 2 }],
      },
    });
    expect(openRes.statusCode).toBe(201);
    const orderId = openRes.json().order.id as string;

    // Waiter is forbidden from discount, refund, and cancelling whole order
    const discountRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/discount`,
      headers: { authorization: `Bearer ${waiterAuth.token}` },
      payload: { discountKurus: 1000, reason: 'Müşteri ikramı' },
    });
    expect(discountRes.statusCode).toBe(403);

    const refundRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/refunds`,
      headers: { authorization: `Bearer ${waiterAuth.token}` },
      payload: { method: 'cash', amountKurus: 1000, reason: 'Yanlış çekim' },
    });
    expect(refundRes.statusCode).toBe(403);

    const cancelOrderRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/cancel`,
      headers: { authorization: `Bearer ${waiterAuth.token}` },
      payload: { reason: 'Müşteri kalktı' },
    });
    expect(cancelOrderRes.statusCode).toBe(403);
  });

  it('separates table vs phone/platform channels and blocks double-opening an occupied table', async () => {
    const waiterToken = (await loginWithPin('3333')).json().token as string;
    const catalog = await getCatalog(waiterToken);

    const tableChannel = catalog.channels.find((c) => c.code === 'table')!;
    const phoneChannel = catalog.channels.find((c) => c.code === 'phone_delivery')!;
    const yemeksepetiChannel = catalog.channels.find((c) => c.code === 'yemeksepeti')!;
    const tableS1 = catalog.tables.find((t) => t.name === 'S1')!;
    const latte = catalog.products.find((p) => p.name === 'Latte')!;

    // Table channel without tableId -> 400
    const missingTableRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: { channelId: tableChannel.id, items: [{ productId: latte.id, quantity: 1 }] },
    });
    expect(missingTableRes.statusCode).toBe(400);

    // Table channel without items (0 TL empty table) -> 400 ITEMS_REQUIRED_FOR_TABLE
    const emptyTableRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: { channelId: tableChannel.id, tableId: tableS1.id },
    });
    expect(emptyTableRes.statusCode).toBe(400);

    // Table S1 opened with an item -> catalog shows openedByName
    const firstTableOrder = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS1.id,
        items: [{ productId: latte.id, quantity: 1 }],
      },
    });
    expect(firstTableOrder.statusCode).toBe(201);

    const catalogAfterOpen = await getCatalog(waiterToken);
    const s1After = catalogAfterOpen.tables.find((t) => t.name === 'S1') as
      | { openOrder: { openedByName: string } | null }
      | undefined;
    expect(s1After?.openOrder?.openedByName).toBe('Garson');

    // Same table S1 again -> 409 TABLE_OCCUPIED
    const secondTableOrder = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS1.id,
        items: [{ productId: latte.id, quantity: 1 }],
      },
    });
    expect(secondTableOrder.statusCode).toBe(409);

    // Phone delivery with tableId -> 400 TABLE_NOT_ALLOWED
    const invalidPhoneRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: {
        channelId: phoneChannel.id,
        tableId: tableS1.id,
        customerName: 'Ahmet Yılmaz',
      },
    });
    expect(invalidPhoneRes.statusCode).toBe(400);

    // Valid phone delivery & Yemeksepeti orders
    const phoneRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: {
        channelId: phoneChannel.id,
        customerName: 'Ahmet Yılmaz',
        customerPhone: '05551112233',
        deliveryAddress: 'Atatürk Cad. No:5',
        items: [{ productId: latte.id, quantity: 1 }],
      },
    });
    expect(phoneRes.statusCode).toBe(201);
    expect(phoneRes.json().order.tableId).toBeNull();
    expect(phoneRes.json().order.totalKurus).toBe(17000);

    const ysRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: {
        channelId: yemeksepetiChannel.id,
        note: 'YS #4812',
        items: [{ productId: latte.id, quantity: 2 }],
      },
    });
    expect(ysRes.statusCode).toBe(201);
    expect(ysRes.json().order.totalKurus).toBe(34000);
  });

  it('prevents duplicate item additions with Idempotency-Key and rejects key reuse with mismatched body', async () => {
    const waiterToken = (await loginWithPin('3333')).json().token as string;
    const catalog = await getCatalog(waiterToken);
    const tableChannel = catalog.channels.find((c) => c.code === 'table')!;
    const tableS2 = catalog.tables.find((t) => t.name === 'S2')!;
    const tea = catalog.products.find((p) => p.name === 'Demleme Çay Cam Bardak')!;
    const latte = catalog.products.find((p) => p.name === 'Latte')!;

    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS2.id,
        items: [{ productId: latte.id, quantity: 1 }],
      },
    });
    const orderId = orderRes.json().order.id as string;

    const payload = { items: [{ productId: tea.id, quantity: 2, note: 'Demli' }] };

    const firstAdd = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/items`,
      headers: {
        authorization: `Bearer ${waiterToken}`,
        'idempotency-key': 'req-add-1',
      },
      payload,
    });
    expect(firstAdd.statusCode).toBe(200);
    expect(firstAdd.json().order.totalKurus).toBe(25000);

    // Retry with identical key and payload
    const replayAdd = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/items`,
      headers: {
        authorization: `Bearer ${waiterToken}`,
        'idempotency-key': 'req-add-1',
      },
      payload,
    });
    expect(replayAdd.statusCode).toBe(200);
    expect(replayAdd.json().order.items).toHaveLength(2);
    expect(replayAdd.json().order.totalKurus).toBe(25000);

    // Same key with different payload -> 409 conflict
    const conflictAdd = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/items`,
      headers: {
        authorization: `Bearer ${waiterToken}`,
        'idempotency-key': 'req-add-1',
      },
      payload: { items: [{ productId: latte.id, quantity: 1 }] },
    });
    expect(conflictAdd.statusCode).toBe(409);
  });

  it('handles item cancel, complimentary, discount, split payment, closing immutability, refunds, and summary reports', async () => {
    const wsEvents: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const mockSocket: WsSocketLike = {
      readyState: 1,
      send(raw: string) {
        const parsed = JSON.parse(raw) as {
          type: string;
          payload: Record<string, unknown>;
        };
        wsEvents.push({ type: parsed.type, payload: parsed.payload });
      },
    };
    wsHub.subscribe(businessId, mockSocket);

    const waiterToken = (await loginWithPin('3333')).json().token as string;
    const cashierToken = (await loginWithPin('2222')).json().token as string;
    const adminToken = (await loginWithPin('1111')).json().token as string;
    const catalog = await getCatalog(waiterToken);

    const tableChannel = catalog.channels.find((c) => c.code === 'table')!;
    const phoneChannel = catalog.channels.find((c) => c.code === 'phone_delivery')!;
    const tableS3 = catalog.tables.find((t) => t.name === 'S3')!;
    const tableS4 = catalog.tables.find((t) => t.name === 'S4')!;
    const tea = catalog.products.find((p) => p.name === 'Demleme Çay Cam Bardak')!; // 3000
    const toast = catalog.products.find((p) => p.name === 'Kaşarlı Tost')!; // 27000
    const croissant = catalog.products.find((p) => p.name === 'Klasik Kuruvasan')!; // 30000
    const coffee = catalog.products.find((p) => p.name === 'Geleneksel Türk Kahvesi')!; // 13000

    // 1. Open table S3 with 3 Teas (9000), 1 Toast (13000), 1 Croissant (11000), 1 Coffee (6500) -> 39500
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS3.id,
        items: [
          { productId: tea.id, quantity: 3 },
          { productId: toast.id, quantity: 1 },
          { productId: croissant.id, quantity: 1 },
          { productId: coffee.id, quantity: 1 },
        ],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const order = createRes.json().order;
    const orderId = order.id as string;
    const teaItemId = order.items[0].id as string;
    const toastItemId = order.items[1].id as string;
    const croissantItemId = order.items[2].id as string;
    const coffeeItemId = order.items[3].id as string;

    // 2. Only admin can cancel items (waiter & cashier -> 403); admin cancels Croissant (11000)
    const waiterCancelForbidden = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/items/${croissantItemId}/cancel`,
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: { reason: 'Garson denemesi' },
    });
    expect(waiterCancelForbidden.statusCode).toBe(403);

    const cashierCancelForbidden = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/items/${croissantItemId}/cancel`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { reason: 'Kasiyer denemesi' },
    });
    expect(cashierCancelForbidden.statusCode).toBe(403);

    const cancelItemRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/items/${croissantItemId}/cancel`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { reason: 'Müşteri vazgeçti' },
    });
    expect(cancelItemRes.statusCode).toBe(200);

    const compItemRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/items/${coffeeItemId}/complimentary`,
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: { reason: 'İşletme ikramı' },
    });
    expect(compItemRes.statusCode).toBe(200);
    expect(compItemRes.json().order.subtotalKurus).toBe(39000);
    expect(compItemRes.json().order.totalKurus).toBe(39000);

    // 3. Cashier applies 2000 kurus discount -> total = 37000
    const discountRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/discount`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { discountKurus: 2000, reason: 'Tanıdık indirimi' },
    });
    expect(discountRes.statusCode).toBe(200);
    expect(discountRes.json().order.totalKurus).toBe(37000);

    // 4. Item-split payment: pay 2 of 3 Teas (8000 kurus) by cash
    const splitPayRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/payments`,
      headers: {
        authorization: `Bearer ${waiterToken}`,
        'idempotency-key': 'pay-split-1',
      },
      payload: {
        mode: 'items',
        method: 'cash',
        items: [{ orderItemId: teaItemId, quantity: 2 }],
      },
    });
    expect(splitPayRes.statusCode).toBe(201);
    expect(splitPayRes.json().closed).toBe(false);
    expect(splitPayRes.json().order.balance.netPaidKurus).toBe(8000);
    expect(splitPayRes.json().order.balance.remainingKurus).toBe(29000);
    expect(
      splitPayRes.json().order.items.find((i: { id: string }) => i.id === teaItemId)
        .paidQuantity,
    ).toBe(2);

    // Partially paid item cannot be cancelled even by admin
    const cancelPaidItemRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/items/${teaItemId}/cancel`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { reason: 'Dene' },
    });
    expect(cancelPaidItemRes.statusCode).toBe(409);

    // 5. Remaining 29000 kurus paid by card -> order automatically closes
    const finalPayRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/payments`,
      headers: {
        authorization: `Bearer ${cashierToken}`,
        'idempotency-key': 'pay-final-1',
      },
      payload: {
        mode: 'amount',
        method: 'card',
        amountKurus: 29000,
      },
    });
    expect(finalPayRes.statusCode).toBe(201);
    expect(finalPayRes.json().closed).toBe(true);
    expect(finalPayRes.json().order.status).toBe('closed');
    expect(finalPayRes.json().order.balance.remainingKurus).toBe(0);

    // 6. Closed order immutability: cannot add items or record another payment
    const addToClosedRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/items`,
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: { items: [{ productId: tea.id, quantity: 1 }] },
    });
    expect(addToClosedRes.statusCode).toBe(409);

    const payClosedRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/payments`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { mode: 'amount', method: 'cash', amountKurus: 1000 },
    });
    expect(payClosedRes.statusCode).toBe(409);

    // 7. Cashier records a refund on closed order (4000 kurus card)
    const refundRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/refunds`,
      headers: {
        authorization: `Bearer ${cashierToken}`,
        'idempotency-key': 'refund-1',
      },
      payload: {
        method: 'card',
        amountKurus: 4000,
        reason: 'Kısmi iade düzeltmesi',
      },
    });
    expect(refundRes.statusCode).toBe(201);
    expect(refundRes.json().order.status).toBe('closed');
    expect(refundRes.json().order.items).toHaveLength(4);
    expect(refundRes.json().order.balance.netPaidKurus).toBe(33000);
    expect(toastItemId).toBeTruthy();

    // Over-refunding beyond netPaid (33000) is rejected
    const overRefundRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/refunds`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: {
        method: 'card',
        amountKurus: 33001,
        reason: 'Fazla iade',
      },
    });
    expect(overRefundRes.statusCode).toBe(400);

    // 8. Open a phone delivery order (1 Toast = 27000, paid cash) and cancel an unpaid table S4 order
    const phoneOrderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: {
        channelId: phoneChannel.id,
        customerName: 'Mehmet',
        items: [{ productId: toast.id, quantity: 1 }],
      },
    });
    const phoneOrderId = phoneOrderRes.json().order.id as string;
    await app.inject({
      method: 'POST',
      url: `/api/orders/${phoneOrderId}/payments`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { mode: 'amount', method: 'cash', amountKurus: 27000 },
    });

    const unpaidOrderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS4.id,
        items: [{ productId: tea.id, quantity: 1 }],
      },
    });
    const unpaidOrderId = unpaidOrderRes.json().order.id as string;
    const cancelWholeRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${unpaidOrderId}/cancel`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { reason: 'Masa boşaltıldı' },
    });
    expect(cancelWholeRes.statusCode).toBe(200);
    expect(cancelWholeRes.json().order.status).toBe('cancelled');

    // 9. Verify audit logs recorded for order actions
    const logs = connection.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.businessId, businessId))
      .all();
    const actions = logs.map((l) => l.action);
    expect(actions).toContain('order_opened');
    expect(actions).toContain('order_item_cancelled');
    expect(actions).toContain('order_item_complimentary');
    expect(actions).toContain('order_discount_applied');
    expect(actions).toContain('payment_recorded');
    expect(actions).toContain('order_closed');
    expect(actions).toContain('refund_recorded');
    expect(actions).toContain('order_cancelled');

    // 10. Verify WS events emitted
    const emittedTypes = wsEvents.map((e) => e.type);
    expect(emittedTypes).toContain('order.updated');
    expect(emittedTypes).toContain('payment.recorded');
    expect(emittedTypes).toContain('order.closed');
    expect(emittedTypes).toContain('refund.recorded');
    expect(emittedTypes).toContain('order.cancelled');

    // 11. Verify summary report totals in kurus
    const summaryRes = await app.inject({
      method: 'GET',
      url: '/api/reports/summary',
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(summaryRes.statusCode).toBe(200);
    const summary = summaryRes.json();

    expect(summary.orderCount).toBe(3);
    expect(summary.closedOrderCount).toBe(2);
    expect(summary.cancelledOrderCount).toBe(1);
    expect(summary.grossSalesKurus).toBe(66000); // 39000 + 27000
    expect(summary.discountTotalKurus).toBe(2000);
    expect(summary.netSalesKurus).toBe(64000); // 37000 + 27000

    const cashMethod = summary.paymentsByMethod.find(
      (m: { method: string }) => m.method === 'cash',
    );
    const cardMethod = summary.paymentsByMethod.find(
      (m: { method: string }) => m.method === 'card',
    );
    expect(cashMethod).toEqual({
      method: 'cash',
      paidKurus: 35000, // 8000 + 27000
      refundedKurus: 0,
      netKurus: 35000,
    });
    expect(cardMethod).toEqual({
      method: 'card',
      paidKurus: 29000,
      refundedKurus: 4000,
      netKurus: 25000,
    });

    const tableSales = summary.salesByChannel.find(
      (c: { code: string }) => c.code === 'table',
    );
    const phoneSales = summary.salesByChannel.find(
      (c: { code: string }) => c.code === 'phone_delivery',
    );
    expect(tableSales.orderCount).toBe(1);
    expect(tableSales.netSalesKurus).toBe(37000);
    expect(phoneSales.orderCount).toBe(1);
    expect(phoneSales.netSalesKurus).toBe(27000);

    // Cancelled items appear in summary report with admin actor & amount
    expect(summary.cancellations.count).toBe(1);
    expect(summary.cancellations.totalAmountKurus).toBe(30000);
    expect(summary.cancellations.items).toHaveLength(1);
    expect(summary.cancellations.items[0].productName).toBe('Klasik Kuruvasan');
    expect(summary.cancellations.items[0].cancelledByName).toBe('Yönetici');
    expect(summary.cancellations.items[0].reason).toBe('Müşteri vazgeçti');
  });
});
