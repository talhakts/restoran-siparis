import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { buildApp } from '../app.js';
import { createDb, type DbConnection } from '../db/index.js';
import { runMigrations } from '../db/migrate.js';
import { printJobs } from '../db/schema.js';
import { seedDatabase } from '../db/seed.js';
import { WsHub, type WsSocketLike } from '../lib/ws-hub.js';
import { decodeCp857 } from './escpos.js';
import type { PrintTransport } from './tcp-client.js';
import { PrintWorker } from './worker.js';

const TEST_SECRET = 'test-secret-key-for-print-tests';

describe('Persistent print queue, routing, retry, and recovery', () => {
  let connection: DbConnection;
  let app: FastifyInstance;
  let wsHub: WsHub;
  let businessId: string;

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

  async function login(pin: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/pin-login',
      payload: { pin },
    });
    expect(res.statusCode).toBe(200);
    return res.json().token as string;
  }

  it('routes bar and kitchen items to separate print_jobs and enqueues cancel ticket on item cancel', async () => {
    const waiterToken = await login('3333');
    const catalogRes = await app.inject({
      method: 'GET',
      url: '/api/catalog',
      headers: { authorization: `Bearer ${waiterToken}` },
    });
    const catalog = catalogRes.json();

    const tableChannel = catalog.channels.find(
      (c: { code: string }) => c.code === 'table',
    );
    const tableS1 = catalog.tables.find((t: { name: string }) => t.name === 'S1');
    const tea = catalog.products.find(
      (p: { name: string }) => p.name === 'Demleme Çay Cam Bardak',
    );
    const toast = catalog.products.find(
      (p: { name: string }) => p.name === 'Kaşarlı Tost',
    );

    const openRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS1.id,
        items: [
          { productId: tea.id, quantity: 2, note: 'Açık' },
          { productId: toast.id, quantity: 1 },
        ],
      },
    });
    expect(openRes.statusCode).toBe(201);
    const order = openRes.json().order;

    // Two distinct printers -> 2 pending kitchen_ticket jobs
    const jobsRes = await app.inject({
      method: 'GET',
      url: '/api/print-jobs?status=pending',
      headers: { authorization: `Bearer ${waiterToken}` },
    });
    expect(jobsRes.statusCode).toBe(200);
    const jobs = jobsRes.json().jobs as Array<{
      id: string;
      printerName: string;
      jobType: string;
    }>;
    expect(jobs).toHaveLength(2);
    expect(jobs.map((j) => j.printerName).sort()).toEqual([
      'Bar Yazıcı',
      'Mutfak Yazıcı',
    ]);

    // Cancel toast (admin only) -> enqueues a cancel_ticket to Mutfak Yazıcı
    const adminToken = await login('1111');
    const toastItem = order.items.find(
      (i: { productNameSnapshot: string }) =>
        i.productNameSnapshot === 'Kaşarlı Tost',
    );
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/items/${toastItem.id}/cancel`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { reason: 'Vazgeçildi' },
    });
    expect(cancelRes.statusCode).toBe(200);

    const delivered: Array<{ port: number; text: string }> = [];
    const mockTransport: PrintTransport = async ({ port, payload }) => {
      delivered.push({ port, text: decodeCp857(payload) });
    };

    const worker = new PrintWorker({
      db: connection.db,
      wsHub,
      transport: mockTransport,
    });
    const processed = await worker.processOnce();
    expect(processed).toBe(3);

    const barTicket = delivered.find((d) => d.port === 9100);
    const kitchenTickets = delivered.filter((d) => d.port === 9101);
    expect(barTicket?.text).toContain('2x Demleme Çay Cam Bardak');
    expect(barTicket?.text).toContain('Not: Açık');
    expect(kitchenTickets.some((t) => t.text.includes('1x Kaşarlı Tost'))).toBe(true);
    expect(kitchenTickets.some((t) => t.text.includes('*** İPTAL ***'))).toBe(true);
  });

  it('retries offline printer jobs with backoff, marks failed after maxAttempts, and succeeds on manual retry', async () => {
    const wsEvents: string[] = [];
    const mockSocket: WsSocketLike = {
      readyState: 1,
      send(raw: string) {
        wsEvents.push(JSON.parse(raw).type as string);
      },
    };
    wsHub.subscribe(businessId, mockSocket);

    const cashierToken = await login('2222');
    const catalog = (
      await app.inject({
        method: 'GET',
        url: '/api/catalog',
        headers: { authorization: `Bearer ${cashierToken}` },
      })
    ).json();
    const barPrinter = catalog.printers.find(
      (p: { name: string }) => p.name === 'Bar Yazıcı',
    );

    // Enqueue test print
    const testPrintRes = await app.inject({
      method: 'POST',
      url: `/api/printers/${barPrinter.id}/test`,
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(testPrintRes.statusCode).toBe(201);
    const jobId = testPrintRes.json().jobId as string;

    let printerOnline = false;
    const deliveredTexts: string[] = [];
    const flakyTransport: PrintTransport = async ({ payload }) => {
      if (!printerOnline) {
        throw new Error('ECONNREFUSED');
      }
      deliveredTexts.push(decodeCp857(payload));
    };

    const worker = new PrintWorker({
      db: connection.db,
      wsHub,
      transport: flakyTransport,
      maxAttempts: 2,
      backoffScheduleMs: [0, 0],
    });

    // Attempt 1 fails -> remains pending
    await worker.processOnce();
    const afterFirst = connection.db
      .select()
      .from(printJobs)
      .where(eq(printJobs.id, jobId))
      .get()!;
    expect(afterFirst.status).toBe('pending');
    expect(afterFirst.attempts).toBe(1);
    expect(afterFirst.lastError).toContain('ECONNREFUSED');

    // Attempt 2 fails -> reaches maxAttempts -> failed + WS print_job.failed
    await worker.processOnce();
    const afterSecond = connection.db
      .select()
      .from(printJobs)
      .where(eq(printJobs.id, jobId))
      .get()!;
    expect(afterSecond.status).toBe('failed');
    expect(afterSecond.attempts).toBe(2);
    expect(wsEvents).toContain('print_job.failed');

    // Printer comes back online + manual retry via API
    printerOnline = true;
    const retryRes = await app.inject({
      method: 'POST',
      url: `/api/print-jobs/${jobId}/retry`,
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(retryRes.statusCode).toBe(200);

    await worker.processOnce();
    const finalJob = connection.db
      .select()
      .from(printJobs)
      .where(eq(printJobs.id, jobId))
      .get()!;
    expect(finalJob.status).toBe('done');
    expect(wsEvents).toContain('print_job.updated');
    expect(deliveredTexts[0]).toContain('çÇ ğĞ ıİ öÖ şŞ üÜ');
  });

  it('recovers jobs stuck in printing state and enqueues non-fiscal info receipts', async () => {
    const waiterToken = await login('3333');
    const catalog = (
      await app.inject({
        method: 'GET',
        url: '/api/catalog',
        headers: { authorization: `Bearer ${waiterToken}` },
      })
    ).json();

    const tableChannel = catalog.channels.find(
      (c: { code: string }) => c.code === 'table',
    );
    const tableS2 = catalog.tables.find((t: { name: string }) => t.name === 'S2');
    const coffee = catalog.products.find(
      (p: { name: string }) => p.name === 'Geleneksel Türk Kahvesi',
    );

    const openRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: {
        channelId: tableChannel.id,
        tableId: tableS2.id,
        items: [{ productId: coffee.id, quantity: 1 }],
      },
    });
    const orderId = openRes.json().order.id as string;

    const receiptRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/print-receipt`,
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: {},
    });
    expect(receiptRes.statusCode).toBe(201);
    const receiptJobId = receiptRes.json().jobId as string;

    // Simulate crash while printing
    connection.db
      .update(printJobs)
      .set({ status: 'printing' })
      .where(eq(printJobs.id, receiptJobId))
      .run();

    const received: string[] = [];
    const worker = new PrintWorker({
      db: connection.db,
      wsHub,
      transport: async ({ payload }) => {
        received.push(decodeCp857(payload));
      },
    });

    const recovered = worker.recoverStuckJobs();
    expect(recovered).toBe(1);

    await worker.processOnce();
    expect(received.some((txt) => txt.includes('MALİ DEĞERİ YOKTUR'))).toBe(true);
  });
});
