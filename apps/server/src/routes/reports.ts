import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDatabase } from '../db/index.js';
import { authenticateRequest, requireRoles } from '../lib/auth.js';
import { AppError } from '../lib/errors.js';
import { getSummaryReport } from '../services/report-service.js';

const summaryQuerySchema = z.object({
  fromMs: z.coerce.number().int().nonnegative().optional(),
  toMs: z.coerce.number().int().nonnegative().optional(),
});

function startOfTodayMs(): number {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now.getTime();
}

export function registerReportRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  appSecret: string,
): void {
  const authenticate = authenticateRequest(db, appSecret);
  const managerOrCashier = requireRoles(['cashier', 'admin']);

  app.get(
    '/api/reports/summary',
    { preHandler: [authenticate, managerOrCashier] },
    async (request, reply) => {
      const actor = request.authUser!;
      const isAdmin = actor.role === 'admin';
      const query = summaryQuerySchema.parse(request.query);

      // Cashiers are restricted to today's basic cash/sales summary only
      const fromMs = isAdmin ? (query.fromMs ?? startOfTodayMs()) : startOfTodayMs();
      const toMs = isAdmin ? (query.toMs ?? Date.now()) : Date.now();

      if (fromMs > toMs) {
        throw new AppError(
          400,
          'INVALID_DATE_RANGE',
          'Başlangıç zamanı bitiş zamanından büyük olamaz.',
        );
      }

      const report = getSummaryReport(db, actor.businessId, {
        fromMs,
        toMs,
        includeManagerAnalytics: isAdmin,
      });

      return reply.status(200).send(report);
    },
  );
}
