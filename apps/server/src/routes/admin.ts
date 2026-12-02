import {
  createAreaSchema,
  createCategorySchema,
  createPrinterSchema,
  createProductOptionSchema,
  createProductSchema,
  createTableSchema,
  createUserSchema,
  updateAreaSchema,
  updateCategorySchema,
  updatePrinterSchema,
  updateProductOptionSchema,
  updateProductSchema,
  updateTableSchema,
  updateUserSchema,
} from '@restoran/shared';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDatabase } from '../db/index.js';
import { authenticateRequest, requireRoles } from '../lib/auth.js';
import {
  createArea,
  createCategory,
  createPrinter,
  createProduct,
  createProductOption,
  createTable,
  createUser,
  deleteProductOption,
  listAreas,
  listAuditLogs,
  listCategories,
  listPrinters,
  listProductOptions,
  listProducts,
  listTables,
  listUsers,
  updateArea,
  updateCategory,
  updatePrinter,
  updateProduct,
  updateProductOption,
  updateTable,
  updateUser,
} from '../services/admin-service.js';
import {
  createDatabaseBackup,
  listDatabaseBackups,
} from '../services/backup-service.js';

const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export function registerAdminRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  sqlite: Database.Database,
  appSecret: string,
  backupDir: string,
): void {
  const authenticate = authenticateRequest(db, appSecret);
  const adminOnly = [authenticate, requireRoles(['admin'])];

  // Users
  app.get('/api/admin/users', { preHandler: adminOnly }, async (request, reply) => {
    const users = listUsers(db, request.authUser!.businessId);
    return reply.status(200).send({ users });
  });

  app.post('/api/admin/users', { preHandler: adminOnly }, async (request, reply) => {
    const body = createUserSchema.parse(request.body);
    const user = createUser(db, request.authUser!.businessId, appSecret, body);
    return reply.status(201).send({ user });
  });

  app.patch('/api/admin/users/:id', { preHandler: adminOnly }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = updateUserSchema.parse(request.body);
    const user = updateUser(db, request.authUser!, appSecret, id, body);
    return reply.status(200).send({ user });
  });

  // Areas
  app.get('/api/admin/areas', { preHandler: adminOnly }, async (request, reply) => {
    const areas = listAreas(db, request.authUser!.businessId);
    return reply.status(200).send({ areas });
  });

  app.post('/api/admin/areas', { preHandler: adminOnly }, async (request, reply) => {
    const body = createAreaSchema.parse(request.body);
    const area = createArea(db, request.authUser!.businessId, body);
    return reply.status(201).send({ area });
  });

  app.patch('/api/admin/areas/:id', { preHandler: adminOnly }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = updateAreaSchema.parse(request.body);
    const area = updateArea(db, request.authUser!.businessId, id, body);
    return reply.status(200).send({ area });
  });

  // Tables
  app.get('/api/admin/tables', { preHandler: adminOnly }, async (request, reply) => {
    const tables = listTables(db, request.authUser!.businessId);
    return reply.status(200).send({ tables });
  });

  app.post('/api/admin/tables', { preHandler: adminOnly }, async (request, reply) => {
    const body = createTableSchema.parse(request.body);
    const table = createTable(db, request.authUser!.businessId, body);
    return reply.status(201).send({ table });
  });

  app.patch('/api/admin/tables/:id', { preHandler: adminOnly }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = updateTableSchema.parse(request.body);
    const table = updateTable(db, request.authUser!.businessId, id, body);
    return reply.status(200).send({ table });
  });

  // Categories
  app.get('/api/admin/categories', { preHandler: adminOnly }, async (request, reply) => {
    const categories = listCategories(db, request.authUser!.businessId);
    return reply.status(200).send({ categories });
  });

  app.post('/api/admin/categories', { preHandler: adminOnly }, async (request, reply) => {
    const body = createCategorySchema.parse(request.body);
    const category = createCategory(db, request.authUser!.businessId, body);
    return reply.status(201).send({ category });
  });

  app.patch(
    '/api/admin/categories/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = updateCategorySchema.parse(request.body);
      const category = updateCategory(db, request.authUser!.businessId, id, body);
      return reply.status(200).send({ category });
    },
  );

  // Products
  app.get('/api/admin/products', { preHandler: adminOnly }, async (request, reply) => {
    const products = listProducts(db, request.authUser!.businessId);
    return reply.status(200).send({ products });
  });

  app.post('/api/admin/products', { preHandler: adminOnly }, async (request, reply) => {
    const body = createProductSchema.parse(request.body);
    const product = createProduct(db, request.authUser!.businessId, body);
    return reply.status(201).send({ product });
  });

  app.patch(
    '/api/admin/products/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = updateProductSchema.parse(request.body);
      const product = updateProduct(db, request.authUser!.businessId, id, body);
      return reply.status(200).send({ product });
    },
  );

  // Product Options (Modifiers / Extras)
  app.get(
    '/api/admin/products/:productId/options',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { productId } = request.params as { productId: string };
      const options = listProductOptions(db, request.authUser!.businessId, productId);
      return reply.status(200).send({ options });
    },
  );

  app.post(
    '/api/admin/products/:productId/options',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { productId } = request.params as { productId: string };
      const body = createProductOptionSchema.parse(request.body);
      const option = createProductOption(
        db,
        request.authUser!.businessId,
        productId,
        body,
      );
      return reply.status(201).send({ option });
    },
  );

  app.patch(
    '/api/admin/product-options/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = updateProductOptionSchema.parse(request.body);
      const option = updateProductOption(db, request.authUser!.businessId, id, body);
      return reply.status(200).send({ option });
    },
  );

  app.delete(
    '/api/admin/product-options/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      deleteProductOption(db, request.authUser!.businessId, id);
      return reply.status(200).send({ ok: true });
    },
  );

  // Printers
  app.get('/api/admin/printers', { preHandler: adminOnly }, async (request, reply) => {
    const printers = listPrinters(db, request.authUser!.businessId);
    return reply.status(200).send({ printers });
  });

  app.post('/api/admin/printers', { preHandler: adminOnly }, async (request, reply) => {
    const body = createPrinterSchema.parse(request.body);
    const printer = createPrinter(db, request.authUser!.businessId, body);
    return reply.status(201).send({ printer });
  });

  app.patch(
    '/api/admin/printers/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = updatePrinterSchema.parse(request.body);
      const printer = updatePrinter(db, request.authUser!.businessId, id, body);
      return reply.status(200).send({ printer });
    },
  );

  // Audit Logs
  app.get('/api/admin/audit-logs', { preHandler: adminOnly }, async (request, reply) => {
    const query = auditQuerySchema.parse(request.query);
    const logs = listAuditLogs(db, request.authUser!.businessId, query.limit);
    return reply.status(200).send({ logs });
  });

  // Backups
  app.get('/api/admin/backups', { preHandler: adminOnly }, async (_request, reply) => {
    const backups = listDatabaseBackups(backupDir);
    return reply.status(200).send({ backups });
  });

  app.post('/api/admin/backup', { preHandler: adminOnly }, async (_request, reply) => {
    const backup = await createDatabaseBackup(sqlite, backupDir);
    return reply.status(201).send({ backup });
  });
}
