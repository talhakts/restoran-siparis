import { printJobStatusSchema } from '@restoran/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDatabase } from '../db/index.js';
import { authenticateRequest, requireRoles } from '../lib/auth.js';
import {
  enqueueInfoReceipt,
  enqueueTestPrint,
  listPrintJobs,
  retryPrintJob,
} from '../services/print-service.js';

const listPrintJobsQuerySchema = z.object({
  status: printJobStatusSchema.optional(),
});

const printReceiptBodySchema = z.object({
  printerId: z.string().min(1).optional(),
});

export function registerPrinterRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  appSecret: string,
): void {
  const authenticate = authenticateRequest(db, appSecret);
  const managerOrCashier = requireRoles(['cashier', 'admin']);

  app.get('/api/print-jobs', { preHandler: [authenticate] }, async (request, reply) => {
    const query = listPrintJobsQuerySchema.parse(request.query);
    const jobs = listPrintJobs(db, request.authUser!.businessId, query);
    return reply.status(200).send({ jobs });
  });

  app.post(
    '/api/print-jobs/:id/retry',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const result = retryPrintJob(db, request.authUser!.businessId, id);
      return reply.status(200).send({ job: result });
    },
  );

  app.post(
    '/api/printers/:id/test',
    { preHandler: [authenticate, managerOrCashier] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const result = enqueueTestPrint(db, request.authUser!, id);
      return reply.status(201).send(result);
    },
  );

  app.post(
    '/api/orders/:id/print-receipt',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = printReceiptBodySchema.parse(request.body ?? {});
      const result = enqueueInfoReceipt(db, request.authUser!, id, body.printerId);
      return reply.status(201).send(result);
    },
  );
}
