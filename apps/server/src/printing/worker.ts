import { and, asc, eq, isNull, lte, or } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.js';
import { printJobs, printers } from '../db/schema.js';
import type { WsHub } from '../lib/ws-hub.js';
import { sendToTcpPrinter, type PrintTransport } from './tcp-client.js';

const DEFAULT_BACKOFF_SCHEDULE_MS = [2000, 5000, 15000, 30000, 60000] as const;

export interface PrintWorkerOptions {
  db: AppDatabase;
  wsHub: WsHub;
  transport?: PrintTransport;
  pollIntervalMs?: number;
  maxAttempts?: number;
  backoffScheduleMs?: ReadonlyArray<number>;
  logger?: {
    warn: (obj: unknown, msg?: string) => void;
    error: (obj: unknown, msg?: string) => void;
  };
}

/**
 * Asynchronous persistent print queue worker backed by SQLite print_jobs.
 */
export class PrintWorker {
  private readonly db: AppDatabase;
  private readonly wsHub: WsHub;
  private readonly transport: PrintTransport;
  private readonly pollIntervalMs: number;
  private readonly maxAttempts: number;
  private readonly backoffScheduleMs: ReadonlyArray<number>;
  private readonly logger?: PrintWorkerOptions['logger'];

  private timer: NodeJS.Timeout | null = null;
  private isProcessing = false;

  constructor(options: PrintWorkerOptions) {
    this.db = options.db;
    this.wsHub = options.wsHub;
    this.transport = options.transport ?? sendToTcpPrinter;
    this.pollIntervalMs = options.pollIntervalMs ?? 1000;
    this.maxAttempts = options.maxAttempts ?? 5;
    this.backoffScheduleMs = options.backoffScheduleMs ?? DEFAULT_BACKOFF_SCHEDULE_MS;
    this.logger = options.logger;
  }

  /**
   * Recovers jobs left in 'printing' state after an unexpected server restart.
   */
  recoverStuckJobs(): number {
    const now = Date.now();
    const result = this.db
      .update(printJobs)
      .set({
        status: 'pending',
        nextRetryAt: now,
        updatedAt: now,
      })
      .where(eq(printJobs.status, 'printing'))
      .run();

    return result.changes;
  }

  start(): void {
    if (this.timer) {
      return;
    }
    this.recoverStuckJobs();
    this.timer = setInterval(() => {
      void this.processOnce();
    }, this.pollIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Processes all due pending print jobs once. Safe against concurrent ticks.
   */
  async processOnce(): Promise<number> {
    if (this.isProcessing) {
      return 0;
    }
    this.isProcessing = true;

    let processed = 0;
    try {
      const now = Date.now();
      const dueJobs = this.db
        .select()
        .from(printJobs)
        .where(
          and(
            eq(printJobs.status, 'pending'),
            or(isNull(printJobs.nextRetryAt), lte(printJobs.nextRetryAt, now)),
          ),
        )
        .orderBy(asc(printJobs.createdAt))
        .limit(10)
        .all();

      for (const job of dueJobs) {
        processed += 1;
        await this.processJob(job);
      }
    } finally {
      this.isProcessing = false;
    }

    return processed;
  }

  private async processJob(job: typeof printJobs.$inferSelect): Promise<void> {
    const printer = this.db
      .select()
      .from(printers)
      .where(
        and(eq(printers.id, job.printerId), eq(printers.businessId, job.businessId)),
      )
      .get();

    const now = Date.now();
    if (!printer || !printer.isActive) {
      const message = 'Hedef yazıcı bulunamadı veya pasif.';
      this.db
        .update(printJobs)
        .set({
          status: 'failed',
          lastError: message,
          nextRetryAt: null,
          updatedAt: now,
        })
        .where(eq(printJobs.id, job.id))
        .run();

      this.wsHub.broadcast(job.businessId, 'print_job.failed', {
        jobId: job.id,
        printerId: job.printerId,
        orderId: job.orderId,
        error: message,
      });
      return;
    }

    this.db
      .update(printJobs)
      .set({
        status: 'printing',
        updatedAt: now,
      })
      .where(eq(printJobs.id, job.id))
      .run();

    try {
      const payload = Buffer.from(job.payloadBase64, 'base64');
      await this.transport({
        host: printer.host,
        port: printer.port,
        payload,
      });

      const doneAt = Date.now();
      this.db
        .update(printJobs)
        .set({
          status: 'done',
          lastError: null,
          nextRetryAt: null,
          updatedAt: doneAt,
        })
        .where(eq(printJobs.id, job.id))
        .run();

      this.wsHub.broadcast(job.businessId, 'print_job.updated', {
        jobId: job.id,
        printerId: job.printerId,
        orderId: job.orderId,
        status: 'done',
      });
    } catch (error) {
      const failedAt = Date.now();
      const nextAttempts = job.attempts + 1;
      const errorMessage = error instanceof Error ? error.message : String(error);

      if (nextAttempts >= this.maxAttempts) {
        this.db
          .update(printJobs)
          .set({
            status: 'failed',
            attempts: nextAttempts,
            lastError: errorMessage,
            nextRetryAt: null,
            updatedAt: failedAt,
          })
          .where(eq(printJobs.id, job.id))
          .run();

        this.logger?.error(
          { jobId: job.id, printerName: printer.name, error: errorMessage },
          'Yazdırma işi maksimum deneme sonrasında başarısız oldu',
        );

        this.wsHub.broadcast(job.businessId, 'print_job.failed', {
          jobId: job.id,
          printerId: job.printerId,
          printerName: printer.name,
          orderId: job.orderId,
          error: errorMessage,
        });
      } else {
        const delayMs =
          this.backoffScheduleMs[
            Math.min(nextAttempts - 1, this.backoffScheduleMs.length - 1)
          ] ?? 5000;

        this.db
          .update(printJobs)
          .set({
            status: 'pending',
            attempts: nextAttempts,
            lastError: errorMessage,
            nextRetryAt: failedAt + delayMs,
            updatedAt: failedAt,
          })
          .where(eq(printJobs.id, job.id))
          .run();

        this.logger?.warn(
          {
            jobId: job.id,
            printerName: printer.name,
            attempts: nextAttempts,
            nextRetryInMs: delayMs,
            error: errorMessage,
          },
          'Yazdırma işi tekrar denenecek',
        );
      }
    }
  }
}
