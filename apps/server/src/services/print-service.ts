import crypto from 'node:crypto';
import { calculateOrderBalance, type PrintJobStatus } from '@restoran/shared';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { AppDatabase, AppTransaction } from '../db/index.js';
import {
  businesses,
  categories,
  channels,
  orderItems,
  orders,
  payments,
  printJobs,
  printers,
  products,
  tables,
} from '../db/schema.js';
import type { AuthUser } from '../lib/auth.js';
import { AppError } from '../lib/errors.js';
import {
  buildCancelTicket,
  buildInfoReceipt,
  buildKitchenTicket,
  buildTestTicket,
} from '../printing/escpos.js';

export interface AddedItemForPrint {
  productId: string;
  categoryId: string;
  printerId: string | null;
  name: string;
  quantity: number;
  note: string | null;
}

export interface EnqueueKitchenTicketsParams {
  businessId: string;
  orderId: string;
  orderNo: number;
  channelName: string;
  tableName: string | null;
  waiterName: string;
  customerName: string | null;
  customerPhone: string | null;
  deliveryAddress: string | null;
  orderNote: string | null;
  items: ReadonlyArray<AddedItemForPrint>;
  now: number;
}

/**
 * Resolves printer routing (product.printerId ?? category.defaultPrinterId),
 * groups items per active printer, and inserts durable print_jobs inside the transaction.
 */
export function enqueueKitchenTicketsInTx(
  tx: AppTransaction,
  params: EnqueueKitchenTicketsParams,
): string[] {
  if (params.items.length === 0) {
    return [];
  }

  const categoryIds = [...new Set(params.items.map((item) => item.categoryId))];
  const categoryRows = tx
    .select({
      id: categories.id,
      defaultPrinterId: categories.defaultPrinterId,
    })
    .from(categories)
    .where(
      and(
        eq(categories.businessId, params.businessId),
        inArray(categories.id, categoryIds),
      ),
    )
    .all();

  const categoryPrinterMap = new Map(
    categoryRows.map((c) => [c.id, c.defaultPrinterId]),
  );

  const itemsByPrinterId = new Map<string, AddedItemForPrint[]>();
  for (const item of params.items) {
    const resolvedPrinterId =
      item.printerId ?? categoryPrinterMap.get(item.categoryId) ?? null;
    if (!resolvedPrinterId) {
      continue;
    }
    const bucket = itemsByPrinterId.get(resolvedPrinterId) ?? [];
    bucket.push(item);
    itemsByPrinterId.set(resolvedPrinterId, bucket);
  }

  if (itemsByPrinterId.size === 0) {
    return [];
  }

  const targetPrinterIds = [...itemsByPrinterId.keys()];
  const activePrinters = tx
    .select()
    .from(printers)
    .where(
      and(
        eq(printers.businessId, params.businessId),
        eq(printers.isActive, true),
        inArray(printers.id, targetPrinterIds),
      ),
    )
    .all();

  const createdJobIds: string[] = [];

  for (const printer of activePrinters) {
    const groupedItems = itemsByPrinterId.get(printer.id);
    if (!groupedItems || groupedItems.length === 0) {
      continue;
    }

    const payload = buildKitchenTicket(
      {
        printerName: printer.name,
        orderNo: params.orderNo,
        channelName: params.channelName,
        tableName: params.tableName,
        waiterName: params.waiterName,
        customerName: params.customerName,
        customerPhone: params.customerPhone,
        deliveryAddress: params.deliveryAddress,
        orderNote: params.orderNote,
        createdAtMs: params.now,
        items: groupedItems.map((i) => ({
          name: i.name,
          quantity: i.quantity,
          note: i.note,
        })),
      },
      printer.codepage,
    );

    const jobId = crypto.randomUUID();
    tx.insert(printJobs)
      .values({
        id: jobId,
        businessId: params.businessId,
        printerId: printer.id,
        orderId: params.orderId,
        jobType: 'kitchen_ticket',
        payloadBase64: payload.toString('base64'),
        status: 'pending',
        attempts: 0,
        nextRetryAt: params.now,
        lastError: null,
        createdAt: params.now,
        updatedAt: params.now,
      })
      .run();

    createdJobIds.push(jobId);
  }

  return createdJobIds;
}

export interface EnqueueCancelTicketParams {
  businessId: string;
  orderId: string;
  orderNo: number;
  channelName: string;
  tableName: string | null;
  actorName: string;
  productId: string;
  productName: string;
  quantity: number;
  reason: string;
  now: number;
}

export function enqueueCancelTicketInTx(
  tx: AppTransaction,
  params: EnqueueCancelTicketParams,
): string | null {
  const product = tx
    .select({
      printerId: products.printerId,
      categoryId: products.categoryId,
    })
    .from(products)
    .where(
      and(
        eq(products.id, params.productId),
        eq(products.businessId, params.businessId),
      ),
    )
    .get();

  if (!product) {
    return null;
  }

  let targetPrinterId = product.printerId;
  if (!targetPrinterId) {
    const category = tx
      .select({ defaultPrinterId: categories.defaultPrinterId })
      .from(categories)
      .where(
        and(
          eq(categories.id, product.categoryId),
          eq(categories.businessId, params.businessId),
        ),
      )
      .get();
    targetPrinterId = category?.defaultPrinterId ?? null;
  }

  if (!targetPrinterId) {
    return null;
  }

  const printer = tx
    .select()
    .from(printers)
    .where(
      and(
        eq(printers.id, targetPrinterId),
        eq(printers.businessId, params.businessId),
        eq(printers.isActive, true),
      ),
    )
    .get();

  if (!printer) {
    return null;
  }

  const payload = buildCancelTicket(
    {
      printerName: printer.name,
      orderNo: params.orderNo,
      channelName: params.channelName,
      tableName: params.tableName,
      actorName: params.actorName,
      productName: params.productName,
      quantity: params.quantity,
      reason: params.reason,
      cancelledAtMs: params.now,
    },
    printer.codepage,
  );

  const jobId = crypto.randomUUID();
  tx.insert(printJobs)
    .values({
      id: jobId,
      businessId: params.businessId,
      printerId: printer.id,
      orderId: params.orderId,
      jobType: 'cancel_ticket',
      payloadBase64: payload.toString('base64'),
      status: 'pending',
      attempts: 0,
      nextRetryAt: params.now,
      lastError: null,
      createdAt: params.now,
      updatedAt: params.now,
    })
    .run();

  return jobId;
}

export function enqueueInfoReceipt(
  db: AppDatabase,
  actor: AuthUser,
  orderId: string,
  printerId?: string,
) {
  return db.transaction((tx) => {
    const now = Date.now();
    const order = tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.businessId, actor.businessId)))
      .get();

    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Adisyon bulunamadı.');
    }

    const business = tx
      .select()
      .from(businesses)
      .where(eq(businesses.id, actor.businessId))
      .get();

    const channel = tx
      .select()
      .from(channels)
      .where(
        and(eq(channels.id, order.channelId), eq(channels.businessId, actor.businessId)),
      )
      .get();

    const table = order.tableId
      ? tx
          .select()
          .from(tables)
          .where(
            and(eq(tables.id, order.tableId), eq(tables.businessId, actor.businessId)),
          )
          .get()
      : null;

    const printer = printerId
      ? tx
          .select()
          .from(printers)
          .where(
            and(
              eq(printers.id, printerId),
              eq(printers.businessId, actor.businessId),
              eq(printers.isActive, true),
            ),
          )
          .get()
      : tx
          .select()
          .from(printers)
          .where(
            and(eq(printers.businessId, actor.businessId), eq(printers.isActive, true)),
          )
          .limit(1)
          .get();

    if (!printer) {
      throw new AppError(404, 'PRINTER_NOT_FOUND', 'Aktif yazıcı bulunamadı.');
    }

    const activeItems = tx
      .select()
      .from(orderItems)
      .where(
        and(
          eq(orderItems.orderId, order.id),
          eq(orderItems.businessId, actor.businessId),
          eq(orderItems.status, 'active'),
        ),
      )
      .all();

    const orderPayments = tx
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.orderId, order.id),
          eq(payments.businessId, actor.businessId),
        ),
      )
      .all();

    const balance = calculateOrderBalance(order.totalKurus, orderPayments);

    const payload = buildInfoReceipt(
      {
        businessName: business?.name ?? 'Kafe',
        orderNo: order.orderNo,
        channelName: channel?.name ?? 'Sipariş',
        tableName: table?.name ?? null,
        printedAtMs: now,
        items: activeItems.map((i) => ({
          name: i.productNameSnapshot,
          quantity: i.quantity,
          unitPriceKurus: i.unitPriceKurus,
        })),
        subtotalKurus: order.subtotalKurus,
        discountKurus: order.discountKurus,
        totalKurus: order.totalKurus,
        netPaidKurus: balance.netPaidKurus,
        remainingKurus: balance.remainingKurus,
      },
      printer.codepage,
    );

    const jobId = crypto.randomUUID();
    tx.insert(printJobs)
      .values({
        id: jobId,
        businessId: actor.businessId,
        printerId: printer.id,
        orderId: order.id,
        jobType: 'info_receipt',
        payloadBase64: payload.toString('base64'),
        status: 'pending',
        attempts: 0,
        nextRetryAt: now,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    return { jobId, printerId: printer.id, printerName: printer.name };
  });
}

export function enqueueTestPrint(
  db: AppDatabase,
  actor: AuthUser,
  printerId: string,
) {
  return db.transaction((tx) => {
    const now = Date.now();
    const printer = tx
      .select()
      .from(printers)
      .where(
        and(
          eq(printers.id, printerId),
          eq(printers.businessId, actor.businessId),
          eq(printers.isActive, true),
        ),
      )
      .get();

    if (!printer) {
      throw new AppError(404, 'PRINTER_NOT_FOUND', 'Yazıcı bulunamadı veya pasif.');
    }

    const payload = buildTestTicket(printer.name, printer.codepage, now);
    const jobId = crypto.randomUUID();

    tx.insert(printJobs)
      .values({
        id: jobId,
        businessId: actor.businessId,
        printerId: printer.id,
        orderId: null,
        jobType: 'test',
        payloadBase64: payload.toString('base64'),
        status: 'pending',
        attempts: 0,
        nextRetryAt: now,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    return { jobId, printerId: printer.id, printerName: printer.name };
  });
}

export function listPrintJobs(
  db: AppDatabase,
  businessId: string,
  filters: { status?: PrintJobStatus } = {},
) {
  const conditions = [eq(printJobs.businessId, businessId)];
  if (filters.status) {
    conditions.push(eq(printJobs.status, filters.status));
  }

  const jobs = db
    .select()
    .from(printJobs)
    .where(and(...conditions))
    .orderBy(desc(printJobs.createdAt))
    .limit(50)
    .all();

  const businessPrinters = db
    .select({ id: printers.id, name: printers.name })
    .from(printers)
    .where(eq(printers.businessId, businessId))
    .all();
  const printerNameMap = new Map(businessPrinters.map((p) => [p.id, p.name]));

  return jobs.map((job) => ({
    id: job.id,
    printerId: job.printerId,
    printerName: printerNameMap.get(job.printerId) ?? 'Bilinmeyen Yazıcı',
    orderId: job.orderId,
    jobType: job.jobType,
    status: job.status,
    attempts: job.attempts,
    nextRetryAt: job.nextRetryAt,
    lastError: job.lastError,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  }));
}

export function retryPrintJob(db: AppDatabase, businessId: string, jobId: string) {
  const now = Date.now();
  const job = db
    .select()
    .from(printJobs)
    .where(and(eq(printJobs.id, jobId), eq(printJobs.businessId, businessId)))
    .get();

  if (!job) {
    throw new AppError(404, 'PRINT_JOB_NOT_FOUND', 'Yazdırma işi bulunamadı.');
  }

  if (job.status !== 'failed') {
    throw new AppError(
      409,
      'PRINT_JOB_NOT_FAILED',
      `Yalnızca başarısız (failed) işler tekrar kuyruğa alınabilir (mevcut: ${job.status}).`,
    );
  }

  db.update(printJobs)
    .set({
      status: 'pending',
      attempts: 0,
      nextRetryAt: now,
      lastError: null,
      updatedAt: now,
    })
    .where(and(eq(printJobs.id, jobId), eq(printJobs.businessId, businessId)))
    .run();

  return { id: jobId, status: 'pending' as const };
}
