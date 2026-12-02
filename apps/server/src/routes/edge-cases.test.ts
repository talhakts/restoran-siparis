import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { createDb, type DbConnection } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { businesses, channels, orders, printers, users } from '../db/schema.js';
import { seedDatabase } from '../db/seed.js';
import { createAuthToken } from '../lib/auth.js';
import { computePinLookup, hashPin } from '../lib/pin.js';

const TEST_SECRET = 'edge-case-test-secret-key-9999';

describe('Admin CRUD, Backup, Security, and Adversarial Edge Cases', () => {
  let connection: DbConnection;
  let app: FastifyInstance;
  let backupDir: string;
  let businessId: string;

  beforeEach(async () => {
    connection = createDb(':memory:');
    runMigrations(connection.db);
    const seeded = seedDatabase(connection.db, TEST_SECRET);
    businessId = seeded.businessId;
    backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restoran-backup-test-'));

    app = await buildApp({
      db: connection.db,
      sqlite: connection.sqlite,
      appSecret: TEST_SECRET,
      backupDir,
    });
  });

  afterEach(async () => {
    await app.close();
    connection.close();
    fs.rmSync(backupDir, { recursive: true, force: true });
  });

  async function login(pin: string, targetBusinessId?: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/pin-login',
      payload: targetBusinessId ? { pin, businessId: targetBusinessId } : { pin },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as { token: string; user: { id: string; role: string } };
  }

  async function getCatalog(token: string) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/catalog',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    return res.json();
  }

  it('enforces admin-only access, instant token revocation on deactivation, last-admin lock, duplicate PIN guard, and no secret leaks', async () => {
    const adminAuth = await login('1111');
    const cashierAuth = await login('2222');
    const waiterAuth = await login('3333');

    // Non-admins blocked from admin endpoints
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/admin/users',
          headers: { authorization: `Bearer ${cashierAuth.token}` },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/admin/users',
          headers: { authorization: `Bearer ${waiterAuth.token}` },
        })
      ).statusCode,
    ).toBe(403);

    // Expired or tampered tokens rejected
    const expiredToken = createAuthToken(
      { userId: adminAuth.user.id, businessId, role: 'admin', sessionId: 'expired-sid' },
      TEST_SECRET,
      -1000,
    );
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { authorization: `Bearer ${expiredToken}` },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { authorization: `Bearer ${adminAuth.token}tampered` },
        })
      ).statusCode,
    ).toBe(401);

    // Users list never leaks pinHash or pinLookup
    const usersRes = await app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${adminAuth.token}` },
    });
    expect(usersRes.statusCode).toBe(200);
    for (const u of usersRes.json().users) {
      expect(u.pinHash).toBeUndefined();
      expect(u.pinLookup).toBeUndefined();
    }

    // Duplicate PIN rejected with 409
    const dupPinRes = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${adminAuth.token}` },
      payload: { name: 'Yeni Garson', role: 'waiter', pin: '3333' },
    });
    expect(dupPinRes.statusCode).toBe(409);

    // Last active admin cannot deactivate self or demote role
    const selfDeactivate = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${adminAuth.user.id}`,
      headers: { authorization: `Bearer ${adminAuth.token}` },
      payload: { isActive: false },
    });
    expect(selfDeactivate.statusCode).toBe(409);

    const demoteLastAdmin = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${adminAuth.user.id}`,
      headers: { authorization: `Bearer ${adminAuth.token}` },
      payload: { role: 'cashier' },
    });
    expect(demoteLastAdmin.statusCode).toBe(409);

    // Deactivating waiter immediately invalidates their existing valid token
    const deactivateWaiter = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${waiterAuth.user.id}`,
      headers: { authorization: `Bearer ${adminAuth.token}` },
      payload: { isActive: false },
    });
    expect(deactivateWaiter.statusCode).toBe(200);

    const revokedAttempt = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${waiterAuth.token}` },
    });
    expect(revokedAttempt.statusCode).toBe(401);
  });

  it('preserves historical order item price snapshots after menu price changes and blocks inactive products', async () => {
    const admin = await login('1111');
    const catalog = await getCatalog(admin.token);
    const tableChannel = catalog.channels.find((c: { code: string }) => c.code === 'table');
    const tableS1 = catalog.tables.find((t: { name: string }) => t.name === 'S1');
    const tea = catalog.products.find(
      (p: { name: string }) => p.name === 'Demleme Çay Cam Bardak',
    ); // 4000

    const openRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${admin.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS1.id,
        items: [{ productId: tea.id, quantity: 1 }],
      },
    });
    const orderId = openRes.json().order.id as string;
    expect(openRes.json().order.totalKurus).toBe(4000);

    // Admin raises Tea price from 4000 to 5000
    const priceChangeRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/products/${tea.id}`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { priceKurus: 5000 },
    });
    expect(priceChangeRes.statusCode).toBe(200);

    // Adding a second Tea uses new 5000 price while first item stays 4000 -> total 9000
    const addRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/items`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { items: [{ productId: tea.id, quantity: 1 }] },
    });
    expect(addRes.statusCode).toBe(200);
    expect(addRes.json().order.items[0].unitPriceKurus).toBe(4000);
    expect(addRes.json().order.items[1].unitPriceKurus).toBe(5000);
    expect(addRes.json().order.totalKurus).toBe(9000);

    // Deactivating product prevents adding it to orders
    await app.inject({
      method: 'PATCH',
      url: `/api/admin/products/${tea.id}`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { isActive: false },
    });

    const inactiveAddRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/items`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { items: [{ productId: tea.id, quantity: 1 }] },
    });
    expect(inactiveAddRes.statusCode).toBe(400);
  });

  it('guards against payment/discount/cancel race & edge conflicts and supports autoClose: false', async () => {
    const cashier = await login('2222');
    const catalog = await getCatalog(cashier.token);
    const tableChannel = catalog.channels.find((c: { code: string }) => c.code === 'table');
    const tableS2 = catalog.tables.find((t: { name: string }) => t.name === 'S2');
    const latte = catalog.products.find((p: { name: string }) => p.name === 'Latte'); // 17000
    const tea = catalog.products.find(
      (p: { name: string }) => p.name === 'Demleme Çay Cam Bardak',
    ); // 4000

    // Open order: 2 Lattes (34000) + 1 Tea (4000) = 38000
    const openRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS2.id,
        items: [
          { productId: latte.id, quantity: 2 },
          { productId: tea.id, quantity: 1 },
        ],
      },
    });
    const order = openRes.json().order;
    const orderId = order.id as string;
    const latteItemId = order.items[0].id as string;
    const teaItemId = order.items[1].id as string;

    // Pay 1 Latte via item-split (17000) -> remaining 21000
    const pay1 = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/payments`,
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: {
        mode: 'items',
        method: 'cash',
        items: [{ orderItemId: latteItemId, quantity: 1 }],
      },
    });
    expect(pay1.statusCode).toBe(201);

    // Trying to pay 2 Lattes now fails (only 1 unpaid remains)
    const doubleSplit = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/payments`,
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: {
        mode: 'items',
        method: 'cash',
        items: [{ orderItemId: latteItemId, quantity: 2 }],
      },
    });
    expect(doubleSplit.statusCode).toBe(400);

    // Discount pushing total below netPaid (17000) -> 409 PAID_EXCEEDS_TOTAL
    const excessiveDiscount = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/discount`,
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: { discountKurus: 22000, reason: 'Fazla indirim' },
    });
    expect(excessiveDiscount.statusCode).toBe(409);

    // Valid discount of 2000 -> total 36000, remaining 19000
    const okDiscount = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/discount`,
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: { discountKurus: 2000, reason: 'Kısmi indirim' },
    });
    expect(okDiscount.statusCode).toBe(200);

    // Selecting remaining 1 Latte (17000) + 1 Tea (4000) = 21000 > remaining 19000 -> rejected (400)
    const exceedRemainingSplit = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/payments`,
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: {
        mode: 'items',
        method: 'card',
        items: [
          { orderItemId: latteItemId, quantity: 1 },
          { orderItemId: teaItemId, quantity: 1 },
        ],
      },
    });
    expect(exceedRemainingSplit.statusCode).toBe(400);

    // Cancelling open order while netPaid > 0 -> 409 ORDER_HAS_PAYMENTS
    const cancelWithPayment = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/cancel`,
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: { reason: 'İptal denemesi' },
    });
    expect(cancelWithPayment.statusCode).toBe(409);

    // Refund the 17000 -> netPaid becomes 0 -> now cancelling succeeds
    const fullRefund = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/refunds`,
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: { method: 'cash', amountKurus: 17000, reason: 'Tam iade' },
    });
    expect(fullRefund.statusCode).toBe(201);

    const cancelAfterRefund = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/cancel`,
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: { reason: 'İade sonrası iptal' },
    });
    expect(cancelAfterRefund.statusCode).toBe(200);
    expect(cancelAfterRefund.json().order.status).toBe('cancelled');

    // Table S2 is now free again; test autoClose: false on full payment
    const reopenRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS2.id,
        items: [{ productId: tea.id, quantity: 1 }],
      },
    });
    expect(reopenRes.statusCode).toBe(201);
    const secondOrderId = reopenRes.json().order.id as string;

    const payNoAutoClose = await app.inject({
      method: 'POST',
      url: `/api/orders/${secondOrderId}/payments`,
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: {
        mode: 'amount',
        method: 'cash',
        amountKurus: 4000,
        autoClose: false,
      },
    });
    expect(payNoAutoClose.statusCode).toBe(201);
    expect(payNoAutoClose.json().closed).toBe(false);
    expect(payNoAutoClose.json().order.status).toBe('open');
  });

  it('protects occupied tables from deactivation and scopes Idempotency-Key per endpoint', async () => {
    const admin = await login('1111');
    const catalog = await getCatalog(admin.token);
    const tableChannel = catalog.channels.find((c: { code: string }) => c.code === 'table');
    const tableS3 = catalog.tables.find((t: { name: string }) => t.name === 'S3');
    const tea = catalog.products.find(
      (p: { name: string }) => p.name === 'Demleme Çay Cam Bardak',
    );

    const sharedKey = 'same-key-across-endpoints';
    const openRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${admin.token}`,
        'idempotency-key': sharedKey,
      },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS3.id,
        items: [{ productId: tea.id, quantity: 1 }],
      },
    });
    expect(openRes.statusCode).toBe(201);
    const orderId = openRes.json().order.id as string;

    // Same idempotency key on a DIFFERENT endpoint succeeds independently
    const addRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/items`,
      headers: {
        authorization: `Bearer ${admin.token}`,
        'idempotency-key': sharedKey,
      },
      payload: { items: [{ productId: tea.id, quantity: 1 }] },
    });
    expect(addRes.statusCode).toBe(200);

    // Occupied table cannot be deactivated
    const deactivateOccupied = await app.inject({
      method: 'PATCH',
      url: `/api/admin/tables/${tableS3.id}`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { isActive: false },
    });
    expect(deactivateOccupied.statusCode).toBe(409);

    // Close order (2 Teas = 8000) -> table can now be deactivated
    await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/payments`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { mode: 'amount', method: 'cash', amountKurus: 8000 },
    });

    const deactivateFree = await app.inject({
      method: 'PATCH',
      url: `/api/admin/tables/${tableS3.id}`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { isActive: false },
    });
    expect(deactivateFree.statusCode).toBe(200);
  });

  it('strictly isolates data between two businesses (multi-tenant readiness)', async () => {
    const bizBId = crypto.randomUUID();
    const userBId = crypto.randomUUID();
    const channelBId = crypto.randomUUID();
    const printerBId = crypto.randomUUID();
    const orderBId = crypto.randomUUID();
    const now = Date.now();

    connection.db
      .insert(businesses)
      .values({ id: bizBId, name: 'İkinci Kafe', createdAt: now })
      .run();
    connection.db
      .insert(users)
      .values({
        id: userBId,
        businessId: bizBId,
        name: 'B Admin',
        role: 'admin',
        pinHash: hashPin('5555'),
        pinLookup: computePinLookup(bizBId, '5555', TEST_SECRET),
        isActive: true,
        createdAt: now,
      })
      .run();
    connection.db
      .insert(channels)
      .values({
        id: channelBId,
        businessId: bizBId,
        code: 'phone_delivery',
        name: 'Telefon Paket',
        type: 'phone_delivery',
        isActive: true,
      })
      .run();
    connection.db
      .insert(printers)
      .values({
        id: printerBId,
        businessId: bizBId,
        name: 'B Yazıcı',
        host: '127.0.0.1',
        port: 9199,
        codepage: 'cp857',
        isActive: true,
      })
      .run();
    connection.db
      .insert(orders)
      .values({
        id: orderBId,
        businessId: bizBId,
        channelId: channelBId,
        tableId: null,
        orderNo: 1,
        status: 'closed',
        subtotalKurus: 50000,
        discountKurus: 0,
        totalKurus: 50000,
        openedBy: userBId,
        closedBy: userBId,
        openedAt: now,
        closedAt: now,
      })
      .run();

    const adminA = await login('1111', businessId);

    // Business A cannot read Business B's order or test Business B's printer
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${orderBId}`,
          headers: { authorization: `Bearer ${adminA.token}` },
        })
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/printers/${printerBId}/test`,
          headers: { authorization: `Bearer ${adminA.token}` },
        })
      ).statusCode,
    ).toBe(404);

    // Business A's summary report does not include Business B's 50000 kurus sale
    const reportA = await app.inject({
      method: 'GET',
      url: '/api/reports/summary',
      headers: { authorization: `Bearer ${adminA.token}` },
    });
    expect(reportA.statusCode).toBe(200);
    expect(reportA.json().netSalesKurus).toBe(0);
  });

  it('creates a valid, readable SQLite online backup file via POST /api/admin/backup', async () => {
    const admin = await login('1111');

    const backupRes = await app.inject({
      method: 'POST',
      url: '/api/admin/backup',
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(backupRes.statusCode).toBe(201);
    const { backup } = backupRes.json() as {
      backup: { fileName: string; filePath: string; sizeBytes: number };
    };
    expect(backup.sizeBytes).toBeGreaterThan(0);
    expect(fs.existsSync(backup.filePath)).toBe(true);

    // Open the backup file as a real SQLite DB and verify seeded data survived intact
    const restored = createDb(backup.filePath);
    try {
      const restoredBusinesses = restored.db.select().from(businesses).all();
      const restoredUsers = restored.db.select().from(users).all();
      expect(restoredBusinesses).toHaveLength(1);
      expect(restoredBusinesses[0]?.name).toBe('Örnek Kafe');
      expect(restoredUsers).toHaveLength(3);
    } finally {
      restored.close();
    }

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/admin/backups',
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().backups).toHaveLength(1);
  });

  it('enforces single active session per user across devices and invalidates previous token on new login or logout', async () => {
    // Device 1 logs in as Waiter
    const device1 = await login('3333');
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { authorization: `Bearer ${device1.token}` },
        })
      ).statusCode,
    ).toBe(200);

    // Device 2 logs in with the SAME Waiter PIN -> Device 1 is immediately kicked (401)
    const device2 = await login('3333');
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { authorization: `Bearer ${device1.token}` },
        })
      ).statusCode,
    ).toBe(401);

    // Device 2 works normally
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { authorization: `Bearer ${device2.token}` },
        })
      ).statusCode,
    ).toBe(200);

    // Device 2 logs out -> token becomes invalid
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { authorization: `Bearer ${device2.token}` },
    });
    expect(logoutRes.statusCode).toBe(200);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { authorization: `Bearer ${device2.token}` },
        })
      ).statusCode,
    ).toBe(401);
  });

  it('transfers an open table order to an empty table and blocks transferring to occupied tables or non-table orders', async () => {
    const waiter = await login('3333');
    const catalog = await getCatalog(waiter.token);
    const tableChannel = catalog.channels.find((c: { code: string }) => c.code === 'table');
    const phoneChannel = catalog.channels.find(
      (c: { code: string }) => c.code === 'phone_delivery',
    );
    const tableS1 = catalog.tables.find((t: { name: string }) => t.name === 'S1');
    const tableS2 = catalog.tables.find((t: { name: string }) => t.name === 'S2');
    const tableB1 = catalog.tables.find((t: { name: string }) => t.name === 'B1');
    const tea = catalog.products.find(
      (p: { name: string }) => p.name === 'Demleme Çay Cam Bardak',
    );

    const order1Res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS1.id,
        items: [{ productId: tea.id, quantity: 2 }],
      },
    });
    const order1Id = order1Res.json().order.id as string;

    // Occupy S2 as well
    await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS2.id,
        items: [{ productId: tea.id, quantity: 1 }],
      },
    });

    // Cannot transfer S1 -> occupied S2 (409)
    const toOccupied = await app.inject({
      method: 'POST',
      url: `/api/orders/${order1Id}/transfer-table`,
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: { targetTableId: tableS2.id },
    });
    expect(toOccupied.statusCode).toBe(409);

    // Transfer S1 -> empty B1 (200)
    const toEmpty = await app.inject({
      method: 'POST',
      url: `/api/orders/${order1Id}/transfer-table`,
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: { targetTableId: tableB1.id },
    });
    expect(toEmpty.statusCode).toBe(200);
    expect(toEmpty.json().order.tableId).toBe(tableB1.id);
    expect(toEmpty.json().order.table.name).toBe('B1');

    // Non-table phone order cannot be transferred (400)
    const phoneOrderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: {
        channelId: phoneChannel.id,
        items: [{ productId: tea.id, quantity: 1 }],
      },
    });
    const phoneOrderId = phoneOrderRes.json().order.id as string;

    const transferPhone = await app.inject({
      method: 'POST',
      url: `/api/orders/${phoneOrderId}/transfer-table`,
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: { targetTableId: tableS1.id },
    });
    expect(transferPhone.statusCode).toBe(400);
  });

  it('allows cashier/admin to lock out-of-stock products, blocks waiter from toggling or ordering locked items', async () => {
    const waiter = await login('3333');
    const cashier = await login('2222');
    const catalog = await getCatalog(waiter.token);
    const tableChannel = catalog.channels.find((c: { code: string }) => c.code === 'table');
    const tableS4 = catalog.tables.find((t: { name: string }) => t.name === 'S4');
    const cheesecake = catalog.products.find(
      (p: { name: string }) => p.name === 'San Sebastian',
    );

    // Waiter cannot toggle stock -> 403
    const waiterToggle = await app.inject({
      method: 'PATCH',
      url: `/api/products/${cheesecake.id}/stock`,
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: { isOutOfStock: true },
    });
    expect(waiterToggle.statusCode).toBe(403);

    // Cashier marks Cheesecake out of stock -> 200
    const lockRes = await app.inject({
      method: 'PATCH',
      url: `/api/products/${cheesecake.id}/stock`,
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: { isOutOfStock: true },
    });
    expect(lockRes.statusCode).toBe(200);
    expect(lockRes.json().product.isOutOfStock).toBe(true);

    // Waiter trying to order locked Cheesecake -> 409 PRODUCT_OUT_OF_STOCK
    const blockedOrder = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS4.id,
        items: [{ productId: cheesecake.id, quantity: 1 }],
      },
    });
    expect(blockedOrder.statusCode).toBe(409);

    // Cashier unlocks Cheesecake -> waiter can order again -> 201
    const unlockRes = await app.inject({
      method: 'PATCH',
      url: `/api/products/${cheesecake.id}/stock`,
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: { isOutOfStock: false },
    });
    expect(unlockRes.statusCode).toBe(200);

    const allowedOrder = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS4.id,
        items: [{ productId: cheesecake.id, quantity: 1 }],
      },
    });
    expect(allowedOrder.statusCode).toBe(201);
  });

  it('prevents a second waiter from entering or mutating a table while another waiter holds the active table lock', async () => {
    const admin = await login('1111');
    const waiter1 = await login('3333');

    const createWaiter2 = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { name: 'Garson İki', role: 'waiter', pin: '3336' },
    });
    expect(createWaiter2.statusCode).toBe(201);
    const waiter2 = await login('3336');

    const catalog = await getCatalog(waiter1.token);
    const tableChannel = catalog.channels.find((c: { code: string }) => c.code === 'table');
    const tableB2 = catalog.tables.find((t: { name: string }) => t.name === 'B2');
    const tea = catalog.products.find(
      (p: { name: string }) => p.name === 'Demleme Çay Cam Bardak',
    );

    // Waiter 1 enters table B2 and acquires lock
    const lock1 = await app.inject({
      method: 'POST',
      url: `/api/tables/${tableB2.id}/lock`,
      headers: { authorization: `Bearer ${waiter1.token}` },
    });
    expect(lock1.statusCode).toBe(200);

    // Catalog shows activeLock on B2
    const catalogLocked = await getCatalog(waiter2.token);
    const b2Locked = catalogLocked.tables.find((t: { name: string }) => t.name === 'B2');
    expect(b2Locked.activeLock?.userName).toBe('Garson');

    // Waiter 2 cannot acquire lock or open order on locked table B2 -> 409 TABLE_LOCKED
    const lock2 = await app.inject({
      method: 'POST',
      url: `/api/tables/${tableB2.id}/lock`,
      headers: { authorization: `Bearer ${waiter2.token}` },
    });
    expect(lock2.statusCode).toBe(409);

    const waiter2OrderBlocked = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiter2.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableB2.id,
        items: [{ productId: tea.id, quantity: 1 }],
      },
    });
    expect(waiter2OrderBlocked.statusCode).toBe(409);

    // Waiter 1 releases lock -> Waiter 2 can now lock and open order
    const unlock1 = await app.inject({
      method: 'DELETE',
      url: `/api/tables/${tableB2.id}/lock`,
      headers: { authorization: `Bearer ${waiter1.token}` },
    });
    expect(unlock1.statusCode).toBe(200);

    const lock2After = await app.inject({
      method: 'POST',
      url: `/api/tables/${tableB2.id}/lock`,
      headers: { authorization: `Bearer ${waiter2.token}` },
    });
    expect(lock2After.statusCode).toBe(200);
  });

  it('enforces required product options, applies modifier price deltas, and supports admin option CRUD', async () => {
    const admin = await login('1111');
    const waiter = await login('3333');

    const catRes = await app.inject({
      method: 'GET',
      url: '/api/catalog',
      headers: { authorization: `Bearer ${waiter.token}` },
    });
    expect(catRes.statusCode).toBe(200);
    const catalog = catRes.json() as {
      channels: Array<{ id: string; type: string }>;
      tables: Array<{ id: string; name: string }>;
      products: Array<{
        id: string;
        name: string;
        priceKurus: number;
        options: Array<{
          id: string;
          groupName: string;
          name: string;
          priceDeltaKurus: number;
          isRequired: boolean;
        }>;
      }>;
    };

    const tableChannel = catalog.channels.find((c) => c.type === 'table')!;
    const tableS1 = catalog.tables.find((t) => t.name === 'S1')!;
    const turkishCoffee = catalog.products.find(
      (p) => p.name === 'Geleneksel Türk Kahvesi',
    )!;
    const latte = catalog.products.find((p) => p.name === 'Latte')!;

    // Admin adds a required 'Boyut' option to Türk Kahvesi -> omitting optionIds must fail with 400 REQUIRED_OPTION_MISSING
    const reqOptRes = await app.inject({
      method: 'POST',
      url: `/api/admin/products/${turkishCoffee.id}/options`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: {
        groupName: 'Boyut',
        name: 'Double',
        priceDeltaKurus: 1500,
        isRequired: true,
        maxSelect: 1,
      },
    });
    expect(reqOptRes.statusCode).toBe(201);
    const doubleOptId = reqOptRes.json().option.id as string;

    const missingReqRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS1.id,
        items: [{ productId: turkishCoffee.id, quantity: 1 }],
      },
    });
    expect(missingReqRes.statusCode).toBe(400);
    expect(missingReqRes.json().error.code).toBe('REQUIRED_OPTION_MISSING');

    // Latte (95 TL) + Yulaf Sütü (+25 TL) + Ekstra Shot (+30 TL) = 150 TL (15000 kuruş)
    // Türk Kahvesi (65 TL) + Orta (0 TL) + Double (+15 TL) = 80 TL (8000 kuruş)
    const oatMilk = latte.options.find((o) => o.name === 'Yulaf Sütü')!;
    const extraShot = latte.options.find((o) => o.name === 'Ekstra Shot')!;
    const ortaSeker = turkishCoffee.options.find((o) => o.name === 'Orta')!;

    const openRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS1.id,
        items: [
          {
            productId: latte.id,
            quantity: 2,
            optionIds: [oatMilk.id, extraShot.id],
          },
          {
            productId: turkishCoffee.id,
            quantity: 1,
            optionIds: [ortaSeker.id, doubleOptId],
          },
        ],
      },
    });
    expect(openRes.statusCode).toBe(201);
    const { order } = openRes.json() as {
      order: {
        id: string;
        totalKurus: number;
        lastItemAt: number;
        items: Array<{
          productNameSnapshot: string;
          unitPriceKurus: number;
          modifiers: Array<{ name: string; priceDeltaKurus: number }>;
        }>;
      };
    };

    // 2 * 22500 + 1 * 14500 = 59500 kuruş (Latte 170+25+30=225 TL, Türk Kahvesi 130+15=145 TL)
    expect(order.totalKurus).toBe(59500);
    expect(order.lastItemAt).toBeGreaterThan(0);
    const latteItem = order.items.find((i) => i.productNameSnapshot === 'Latte')!;
    expect(latteItem.unitPriceKurus).toBe(22500);
    expect(latteItem.modifiers.map((m) => m.name).sort()).toEqual([
      'Ekstra Shot',
      'Yulaf Sütü',
    ]);

    // Admin creates and deletes a custom option
    const createOptRes = await app.inject({
      method: 'POST',
      url: `/api/admin/products/${latte.id}/options`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: {
        groupName: 'Ekstralar',
        name: 'Karamel Şurubu',
        priceDeltaKurus: 2000,
        isRequired: false,
        maxSelect: 0,
      },
    });
    expect(createOptRes.statusCode).toBe(201);
    const createdOptId = createOptRes.json().option.id as string;

    const delOptRes = await app.inject({
      method: 'DELETE',
      url: `/api/admin/product-options/${createdOptId}`,
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(delOptRes.statusCode).toBe(200);
  });

  it('transfers partial and full items between tables, updates totals and lastItemAt, and closes emptied source table', async () => {
    const waiter = await login('3333');

    const catRes = await app.inject({
      method: 'GET',
      url: '/api/catalog',
      headers: { authorization: `Bearer ${waiter.token}` },
    });
    const catalog = catRes.json() as {
      channels: Array<{ id: string; type: string }>;
      tables: Array<{ id: string; name: string }>;
      products: Array<{ id: string; name: string; priceKurus: number }>;
    };

    const tableChannel = catalog.channels.find((c) => c.type === 'table')!;
    const tableS2 = catalog.tables.find((t) => t.name === 'S2')!;
    const tableS3 = catalog.tables.find((t) => t.name === 'S3')!;
    const tea = catalog.products.find((p) => p.name === 'Demleme Çay Cam Bardak')!; // 4000 kuruş
    const lemonade = catalog.products.find((p) => p.name === 'Limonata')!; // 18000 kuruş

    // Open S2 with 3x Çay (120 TL) + 1x Limonata (180 TL) = 300 TL (30000 kuruş)
    const openS2 = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS2.id,
        items: [
          { productId: tea.id, quantity: 3 },
          { productId: lemonade.id, quantity: 1 },
        ],
      },
    });
    expect(openS2.statusCode).toBe(201);
    const s2Order = openS2.json().order as {
      id: string;
      items: Array<{ id: string; productNameSnapshot: string; quantity: number }>;
    };
    const teaItem = s2Order.items.find(
      (i) => i.productNameSnapshot === 'Demleme Çay Cam Bardak',
    )!;
    const lemonadeItem = s2Order.items.find((i) => i.productNameSnapshot === 'Limonata')!;

    // Transfer 1x Çay from S2 -> empty S3 (creates new order on S3)
    const partialRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${s2Order.id}/transfer-items`,
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: {
        targetTableId: tableS3.id,
        items: [{ orderItemId: teaItem.id, quantity: 1 }],
      },
    });
    expect(partialRes.statusCode).toBe(200);
    const partialBody = partialRes.json() as {
      sourceOrder: { totalKurus: number; status: string };
      targetOrder: { id: string; totalKurus: number; status: string };
      sourceClosed: boolean;
    };
    expect(partialBody.sourceClosed).toBe(false);
    expect(partialBody.sourceOrder.totalKurus).toBe(26000); // 2*4000 + 18000
    expect(partialBody.targetOrder.totalKurus).toBe(4000); // 1*4000

    // Verify catalog exposes lastItemAt for open tables
    const catAfter = await app.inject({
      method: 'GET',
      url: '/api/catalog',
      headers: { authorization: `Bearer ${waiter.token}` },
    });
    const s3Entry = (
      catAfter.json().tables as Array<{
        id: string;
        openOrder: { openedAt: number; lastItemAt: number } | null;
      }>
    ).find((t) => t.id === tableS3.id)!;
    expect(s3Entry.openOrder).not.toBeNull();
    expect(s3Entry.openOrder!.lastItemAt).toBeGreaterThan(0);

    // Transfer ALL remaining items from S2 -> already-open S3 (merges & auto-closes empty S2)
    const fullRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${s2Order.id}/transfer-items`,
      headers: { authorization: `Bearer ${waiter.token}` },
      payload: {
        targetTableId: tableS3.id,
        items: [
          { orderItemId: teaItem.id, quantity: 2 },
          { orderItemId: lemonadeItem.id, quantity: 1 },
        ],
      },
    });
    expect(fullRes.statusCode).toBe(200);
    const fullBody = fullRes.json() as {
      sourceOrder: { status: string; totalKurus: number };
      targetOrder: { id: string; totalKurus: number };
      sourceClosed: boolean;
    };
    expect(fullBody.sourceClosed).toBe(true);
    expect(fullBody.sourceOrder.status).toBe('cancelled');
    expect(fullBody.targetOrder.id).toBe(partialBody.targetOrder.id);
    expect(fullBody.targetOrder.totalKurus).toBe(30000);
  });

  it('returns full managerAnalytics for admin and restricts cashier to today basic summary', async () => {
    const admin = await login('1111');
    const cashier = await login('2222');

    const catRes = await app.inject({
      method: 'GET',
      url: '/api/catalog',
      headers: { authorization: `Bearer ${admin.token}` },
    });
    const catalog = catRes.json() as {
      channels: Array<{ id: string; type: string }>;
      tables: Array<{ id: string; name: string }>;
      products: Array<{ id: string; name: string; priceKurus: number }>;
    };
    const tableChannel = catalog.channels.find((c) => c.type === 'table')!;
    const tableS4 = catalog.tables.find((t) => t.name === 'S4')!;
    const tea = catalog.products.find((p) => p.name === 'Demleme Çay Cam Bardak')!; // 4000
    const toast = catalog.products.find((p) => p.name === 'Kaşarlı Tost')!; // 27000

    // Open order with 2x Çay + 1x Kaşarlı Tost, comp 1 line, discount, pay, and refund
    const openRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${admin.token}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS4.id,
        items: [
          { productId: tea.id, quantity: 2 },
          { productId: toast.id, quantity: 1 },
        ],
      },
    });
    expect(openRes.statusCode).toBe(201);
    const order = openRes.json().order as {
      id: string;
      items: Array<{ id: string; productNameSnapshot: string }>;
    };
    const teaItem = order.items.find(
      (i) => i.productNameSnapshot === 'Demleme Çay Cam Bardak',
    )!;

    await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/items/${teaItem.id}/complimentary`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { reason: 'Müdavim ikramı' },
    });

    await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/discount`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { discountKurus: 1000, reason: 'Kasa indirimi' },
    });

    await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/payments`,
      headers: { authorization: `Bearer ${cashier.token}` },
      payload: { mode: 'amount', method: 'cash', amountKurus: 26000 },
    });

    await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/refunds`,
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { method: 'cash', amountKurus: 2000, reason: 'Kısmi iade' },
    });

    // Admin gets full managerAnalytics
    const adminRepRes = await app.inject({
      method: 'GET',
      url: '/api/reports/summary',
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(adminRepRes.statusCode).toBe(200);
    const adminRep = adminRepRes.json() as {
      managerAnalytics: {
        topProducts: Array<{ productName: string; quantity: number; totalKurus: number }>;
        salesByCategory: Array<{ categoryName: string; totalKurus: number }>;
        hourlyTraffic: Array<{ hour: number; orderCount: number }>;
        lossSummary: {
          complimentaryCount: number;
          complimentaryKurus: number;
          discountTotalKurus: number;
          refundTotalKurus: number;
          totalLossKurus: number;
        };
      } | null;
    };
    expect(adminRep.managerAnalytics).not.toBeNull();
    expect(adminRep.managerAnalytics!.topProducts[0]?.productName).toBe('Kaşarlı Tost');
    expect(adminRep.managerAnalytics!.salesByCategory.length).toBeGreaterThan(0);
    expect(adminRep.managerAnalytics!.hourlyTraffic).toHaveLength(24);
    expect(adminRep.managerAnalytics!.lossSummary.complimentaryCount).toBe(2);
    expect(adminRep.managerAnalytics!.lossSummary.complimentaryKurus).toBe(8000);
    expect(adminRep.managerAnalytics!.lossSummary.discountTotalKurus).toBe(1000);
    expect(adminRep.managerAnalytics!.lossSummary.refundTotalKurus).toBe(2000);
    expect(adminRep.managerAnalytics!.lossSummary.totalLossKurus).toBe(11000);

    // Cashier gets managerAnalytics: null and cannot query historical ranges
    const cashierRepRes = await app.inject({
      method: 'GET',
      url: '/api/reports/summary?fromMs=0&toMs=1000000',
      headers: { authorization: `Bearer ${cashier.token}` },
    });
    expect(cashierRepRes.statusCode).toBe(200);
    const cashierRep = cashierRepRes.json() as {
      range: { fromMs: number; toMs: number };
      managerAnalytics: unknown;
    };
    expect(cashierRep.managerAnalytics).toBeNull();
    expect(cashierRep.range.fromMs).toBeGreaterThan(1_000_000);
  });
});
