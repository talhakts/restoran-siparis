import crypto from 'node:crypto';
import type {
  CreateAreaInput,
  CreateCategoryInput,
  CreatePrinterInput,
  CreateProductInput,
  CreateProductOptionInput,
  CreateTableInput,
  CreateUserInput,
  UpdateAreaInput,
  UpdateCategoryInput,
  UpdatePrinterInput,
  UpdateProductInput,
  UpdateProductOptionInput,
  UpdateTableInput,
  UpdateUserInput,
} from '@restoran/shared';
import { and, asc, desc, eq, ne } from 'drizzle-orm';
import type { AppDatabase, DbExecutor } from '../db/index.js';
import {
  areas,
  auditLogs,
  categories,
  orders,
  printers,
  productOptions,
  products,
  tables,
  users,
} from '../db/schema.js';
import type { AuthUser } from '../lib/auth.js';
import { AppError } from '../lib/errors.js';
import { computePinLookup, hashPin } from '../lib/pin.js';

function assertPrinterBelongsToBusiness(
  tx: DbExecutor,
  businessId: string,
  printerId: string | null | undefined,
): void {
  if (!printerId) {
    return;
  }
  const printer = tx
    .select({ id: printers.id })
    .from(printers)
    .where(and(eq(printers.id, printerId), eq(printers.businessId, businessId)))
    .get();
  if (!printer) {
    throw new AppError(400, 'INVALID_PRINTER', 'Belirtilen yazıcı bulunamadı.');
  }
}

function assertAreaBelongsToBusiness(
  tx: DbExecutor,
  businessId: string,
  areaId: string,
): void {
  const area = tx
    .select({ id: areas.id })
    .from(areas)
    .where(and(eq(areas.id, areaId), eq(areas.businessId, businessId)))
    .get();
  if (!area) {
    throw new AppError(400, 'INVALID_AREA', 'Belirtilen alan bulunamadı.');
  }
}

function assertCategoryBelongsToBusiness(
  tx: DbExecutor,
  businessId: string,
  categoryId: string,
): void {
  const category = tx
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.id, categoryId), eq(categories.businessId, businessId)))
    .get();
  if (!category) {
    throw new AppError(400, 'INVALID_CATEGORY', 'Belirtilen kategori bulunamadı.');
  }
}

// --- Users ---

export function listUsers(db: AppDatabase, businessId: string) {
  return db
    .select({
      id: users.id,
      businessId: users.businessId,
      name: users.name,
      role: users.role,
      isActive: users.isActive,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.businessId, businessId))
    .orderBy(asc(users.createdAt))
    .all();
}

export function createUser(
  db: AppDatabase,
  businessId: string,
  appSecret: string,
  input: CreateUserInput,
) {
  return db.transaction((tx) => {
    const pinLookup = computePinLookup(businessId, input.pin, appSecret);
    const duplicate = tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.businessId, businessId), eq(users.pinLookup, pinLookup)))
      .get();

    if (duplicate) {
      throw new AppError(409, 'DUPLICATE_PIN', 'Bu PIN kodu başka bir kullanıcıda kayıtlı.');
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    tx.insert(users)
      .values({
        id,
        businessId,
        name: input.name,
        role: input.role,
        pinHash: hashPin(input.pin),
        pinLookup,
        isActive: true,
        createdAt: now,
      })
      .run();

    return {
      id,
      businessId,
      name: input.name,
      role: input.role,
      isActive: true,
      createdAt: now,
    };
  });
}

export function updateUser(
  db: AppDatabase,
  actor: AuthUser,
  appSecret: string,
  userId: string,
  input: UpdateUserInput,
) {
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(users)
      .where(and(eq(users.id, userId), eq(users.businessId, actor.businessId)))
      .get();

    if (!existing) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');
    }

    if (actor.id === userId && input.isActive === false) {
      throw new AppError(
        409,
        'SELF_DEACTIVATION_FORBIDDEN',
        'Aktif oturumdaki yönetici kendi hesabını pasife alamaz.',
      );
    }

    const nextRole = input.role ?? existing.role;
    const nextIsActive = input.isActive ?? existing.isActive;

    // Prevent leaving the business with zero active admins
    if (existing.role === 'admin' && existing.isActive && (nextRole !== 'admin' || !nextIsActive)) {
      const otherActiveAdmin = tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.businessId, actor.businessId),
            eq(users.role, 'admin'),
            eq(users.isActive, true),
            ne(users.id, userId),
          ),
        )
        .get();

      if (!otherActiveAdmin) {
        throw new AppError(
          409,
          'LAST_ADMIN_PROTECTED',
          'İşletmedeki son aktif yönetici pasife alınamaz veya rolü düşürülemez.',
        );
      }
    }

    let nextPinHash = existing.pinHash;
    let nextPinLookup = existing.pinLookup;
    if (input.pin !== undefined) {
      const candidateLookup = computePinLookup(actor.businessId, input.pin, appSecret);
      const duplicate = tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.businessId, actor.businessId),
            eq(users.pinLookup, candidateLookup),
            ne(users.id, userId),
          ),
        )
        .get();
      if (duplicate) {
        throw new AppError(
          409,
          'DUPLICATE_PIN',
          'Bu PIN kodu başka bir kullanıcıda kayıtlı.',
        );
      }
      nextPinHash = hashPin(input.pin);
      nextPinLookup = candidateLookup;
    }

    const nextName = input.name ?? existing.name;
    tx.update(users)
      .set({
        name: nextName,
        role: nextRole,
        pinHash: nextPinHash,
        pinLookup: nextPinLookup,
        isActive: nextIsActive,
      })
      .where(and(eq(users.id, userId), eq(users.businessId, actor.businessId)))
      .run();

    return {
      id: existing.id,
      businessId: existing.businessId,
      name: nextName,
      role: nextRole,
      isActive: nextIsActive,
      createdAt: existing.createdAt,
    };
  });
}

// --- Areas ---

export function listAreas(db: AppDatabase, businessId: string) {
  return db
    .select()
    .from(areas)
    .where(eq(areas.businessId, businessId))
    .orderBy(asc(areas.sortOrder))
    .all();
}

export function createArea(
  db: AppDatabase,
  businessId: string,
  input: CreateAreaInput,
) {
  const id = crypto.randomUUID();
  const row = {
    id,
    businessId,
    name: input.name,
    sortOrder: input.sortOrder ?? 0,
    isActive: true,
  };
  db.insert(areas).values(row).run();
  return row;
}

export function updateArea(
  db: AppDatabase,
  businessId: string,
  areaId: string,
  input: UpdateAreaInput,
) {
  const existing = db
    .select()
    .from(areas)
    .where(and(eq(areas.id, areaId), eq(areas.businessId, businessId)))
    .get();
  if (!existing) {
    throw new AppError(404, 'AREA_NOT_FOUND', 'Alan bulunamadı.');
  }

  const updated = {
    ...existing,
    name: input.name ?? existing.name,
    sortOrder: input.sortOrder ?? existing.sortOrder,
    isActive: input.isActive ?? existing.isActive,
  };

  db.update(areas)
    .set({
      name: updated.name,
      sortOrder: updated.sortOrder,
      isActive: updated.isActive,
    })
    .where(and(eq(areas.id, areaId), eq(areas.businessId, businessId)))
    .run();

  return updated;
}

// --- Tables ---

export function listTables(db: AppDatabase, businessId: string) {
  return db
    .select()
    .from(tables)
    .where(eq(tables.businessId, businessId))
    .orderBy(asc(tables.sortOrder))
    .all();
}

export function createTable(
  db: AppDatabase,
  businessId: string,
  input: CreateTableInput,
) {
  assertAreaBelongsToBusiness(db, businessId, input.areaId);
  const id = crypto.randomUUID();
  const row = {
    id,
    businessId,
    areaId: input.areaId,
    name: input.name,
    sortOrder: input.sortOrder ?? 0,
    isActive: true,
  };
  db.insert(tables).values(row).run();
  return row;
}

export function updateTable(
  db: AppDatabase,
  businessId: string,
  tableId: string,
  input: UpdateTableInput,
) {
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(tables)
      .where(and(eq(tables.id, tableId), eq(tables.businessId, businessId)))
      .get();
    if (!existing) {
      throw new AppError(404, 'TABLE_NOT_FOUND', 'Masa bulunamadı.');
    }

    if (input.areaId !== undefined) {
      assertAreaBelongsToBusiness(tx, businessId, input.areaId);
    }

    if (input.isActive === false) {
      const openOrder = tx
        .select({ id: orders.id })
        .from(orders)
        .where(
          and(
            eq(orders.businessId, businessId),
            eq(orders.tableId, tableId),
            eq(orders.status, 'open'),
          ),
        )
        .get();
      if (openOrder) {
        throw new AppError(
          409,
          'TABLE_HAS_OPEN_ORDER',
          'Üzerinde açık adisyon bulunan masa pasife alınamaz.',
        );
      }
    }

    const updated = {
      ...existing,
      areaId: input.areaId ?? existing.areaId,
      name: input.name ?? existing.name,
      sortOrder: input.sortOrder ?? existing.sortOrder,
      isActive: input.isActive ?? existing.isActive,
    };

    tx.update(tables)
      .set({
        areaId: updated.areaId,
        name: updated.name,
        sortOrder: updated.sortOrder,
        isActive: updated.isActive,
      })
      .where(and(eq(tables.id, tableId), eq(tables.businessId, businessId)))
      .run();

    return updated;
  });
}

// --- Categories ---

export function listCategories(db: AppDatabase, businessId: string) {
  return db
    .select()
    .from(categories)
    .where(eq(categories.businessId, businessId))
    .orderBy(asc(categories.sortOrder))
    .all();
}

export function createCategory(
  db: AppDatabase,
  businessId: string,
  input: CreateCategoryInput,
) {
  assertPrinterBelongsToBusiness(db, businessId, input.defaultPrinterId);
  const id = crypto.randomUUID();
  const row = {
    id,
    businessId,
    name: input.name,
    sortOrder: input.sortOrder ?? 0,
    defaultPrinterId: input.defaultPrinterId ?? null,
    isActive: true,
  };
  db.insert(categories).values(row).run();
  return row;
}

export function updateCategory(
  db: AppDatabase,
  businessId: string,
  categoryId: string,
  input: UpdateCategoryInput,
) {
  const existing = db
    .select()
    .from(categories)
    .where(and(eq(categories.id, categoryId), eq(categories.businessId, businessId)))
    .get();
  if (!existing) {
    throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Kategori bulunamadı.');
  }

  if (input.defaultPrinterId !== undefined) {
    assertPrinterBelongsToBusiness(db, businessId, input.defaultPrinterId);
  }

  const updated = {
    ...existing,
    name: input.name ?? existing.name,
    sortOrder: input.sortOrder ?? existing.sortOrder,
    defaultPrinterId:
      input.defaultPrinterId !== undefined
        ? input.defaultPrinterId
        : existing.defaultPrinterId,
    isActive: input.isActive ?? existing.isActive,
  };

  db.update(categories)
    .set({
      name: updated.name,
      sortOrder: updated.sortOrder,
      defaultPrinterId: updated.defaultPrinterId,
      isActive: updated.isActive,
    })
    .where(and(eq(categories.id, categoryId), eq(categories.businessId, businessId)))
    .run();

  return updated;
}

// --- Products ---

export function listProducts(db: AppDatabase, businessId: string) {
  return db
    .select()
    .from(products)
    .where(eq(products.businessId, businessId))
    .orderBy(asc(products.sortOrder))
    .all();
}

export function createProduct(
  db: AppDatabase,
  businessId: string,
  input: CreateProductInput,
) {
  assertCategoryBelongsToBusiness(db, businessId, input.categoryId);
  assertPrinterBelongsToBusiness(db, businessId, input.printerId);
  const id = crypto.randomUUID();
  const row = {
    id,
    businessId,
    categoryId: input.categoryId,
    name: input.name,
    priceKurus: input.priceKurus,
    printerId: input.printerId ?? null,
    sortOrder: input.sortOrder ?? 0,
    isOutOfStock: false,
    isActive: true,
  };
  db.insert(products).values(row).run();
  return row;
}

export function updateProduct(
  db: AppDatabase,
  businessId: string,
  productId: string,
  input: UpdateProductInput,
) {
  const existing = db
    .select()
    .from(products)
    .where(and(eq(products.id, productId), eq(products.businessId, businessId)))
    .get();
  if (!existing) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Ürün bulunamadı.');
  }

  if (input.categoryId !== undefined) {
    assertCategoryBelongsToBusiness(db, businessId, input.categoryId);
  }
  if (input.printerId !== undefined) {
    assertPrinterBelongsToBusiness(db, businessId, input.printerId);
  }

  const updated = {
    ...existing,
    categoryId: input.categoryId ?? existing.categoryId,
    name: input.name ?? existing.name,
    priceKurus: input.priceKurus ?? existing.priceKurus,
    printerId: input.printerId !== undefined ? input.printerId : existing.printerId,
    sortOrder: input.sortOrder ?? existing.sortOrder,
    isOutOfStock: input.isOutOfStock ?? existing.isOutOfStock,
    isActive: input.isActive ?? existing.isActive,
  };

  db.update(products)
    .set({
      categoryId: updated.categoryId,
      name: updated.name,
      priceKurus: updated.priceKurus,
      printerId: updated.printerId,
      sortOrder: updated.sortOrder,
      isOutOfStock: updated.isOutOfStock,
      isActive: updated.isActive,
    })
    .where(and(eq(products.id, productId), eq(products.businessId, businessId)))
    .run();

  return updated;
}

// --- Product Options (Modifiers / Extras) ---

export function listProductOptions(
  db: AppDatabase,
  businessId: string,
  productId: string,
) {
  return db
    .select()
    .from(productOptions)
    .where(
      and(
        eq(productOptions.businessId, businessId),
        eq(productOptions.productId, productId),
      ),
    )
    .orderBy(asc(productOptions.sortOrder), asc(productOptions.groupName))
    .all();
}

export function createProductOption(
  db: AppDatabase,
  businessId: string,
  productId: string,
  input: CreateProductOptionInput,
) {
  const prod = db
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.id, productId), eq(products.businessId, businessId)))
    .get();
  if (!prod) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Ürün bulunamadı.');
  }

  const row = {
    id: crypto.randomUUID(),
    businessId,
    productId,
    groupName: input.groupName,
    name: input.name,
    priceDeltaKurus: input.priceDeltaKurus ?? 0,
    isRequired: input.isRequired ?? false,
    maxSelect: input.maxSelect ?? 1,
    sortOrder: input.sortOrder ?? 0,
    isActive: true,
  };
  db.insert(productOptions).values(row).run();
  return row;
}

export function updateProductOption(
  db: AppDatabase,
  businessId: string,
  optionId: string,
  input: UpdateProductOptionInput,
) {
  const existing = db
    .select()
    .from(productOptions)
    .where(
      and(eq(productOptions.id, optionId), eq(productOptions.businessId, businessId)),
    )
    .get();
  if (!existing) {
    throw new AppError(404, 'OPTION_NOT_FOUND', 'Ürün opsiyonu bulunamadı.');
  }

  const updated = {
    ...existing,
    groupName: input.groupName ?? existing.groupName,
    name: input.name ?? existing.name,
    priceDeltaKurus: input.priceDeltaKurus ?? existing.priceDeltaKurus,
    isRequired: input.isRequired ?? existing.isRequired,
    maxSelect: input.maxSelect ?? existing.maxSelect,
    sortOrder: input.sortOrder ?? existing.sortOrder,
    isActive: input.isActive ?? existing.isActive,
  };

  db.update(productOptions)
    .set({
      groupName: updated.groupName,
      name: updated.name,
      priceDeltaKurus: updated.priceDeltaKurus,
      isRequired: updated.isRequired,
      maxSelect: updated.maxSelect,
      sortOrder: updated.sortOrder,
      isActive: updated.isActive,
    })
    .where(
      and(eq(productOptions.id, optionId), eq(productOptions.businessId, businessId)),
    )
    .run();

  return updated;
}

export function deleteProductOption(
  db: AppDatabase,
  businessId: string,
  optionId: string,
) {
  const existing = db
    .select({ id: productOptions.id })
    .from(productOptions)
    .where(
      and(eq(productOptions.id, optionId), eq(productOptions.businessId, businessId)),
    )
    .get();
  if (!existing) {
    throw new AppError(404, 'OPTION_NOT_FOUND', 'Ürün opsiyonu bulunamadı.');
  }

  db.delete(productOptions)
    .where(
      and(eq(productOptions.id, optionId), eq(productOptions.businessId, businessId)),
    )
    .run();
}

// --- Printers ---

export function listPrinters(db: AppDatabase, businessId: string) {
  return db
    .select()
    .from(printers)
    .where(eq(printers.businessId, businessId))
    .all();
}

export function createPrinter(
  db: AppDatabase,
  businessId: string,
  input: CreatePrinterInput,
) {
  const id = crypto.randomUUID();
  const row = {
    id,
    businessId,
    name: input.name,
    host: input.host,
    port: input.port ?? 9100,
    codepage: input.codepage ?? 'cp857',
    isActive: true,
  };
  db.insert(printers).values(row).run();
  return row;
}

export function updatePrinter(
  db: AppDatabase,
  businessId: string,
  printerId: string,
  input: UpdatePrinterInput,
) {
  const existing = db
    .select()
    .from(printers)
    .where(and(eq(printers.id, printerId), eq(printers.businessId, businessId)))
    .get();
  if (!existing) {
    throw new AppError(404, 'PRINTER_NOT_FOUND', 'Yazıcı bulunamadı.');
  }

  const updated = {
    ...existing,
    name: input.name ?? existing.name,
    host: input.host ?? existing.host,
    port: input.port ?? existing.port,
    codepage: input.codepage ?? existing.codepage,
    isActive: input.isActive ?? existing.isActive,
  };

  db.update(printers)
    .set({
      name: updated.name,
      host: updated.host,
      port: updated.port,
      codepage: updated.codepage,
      isActive: updated.isActive,
    })
    .where(and(eq(printers.id, printerId), eq(printers.businessId, businessId)))
    .run();

  return updated;
}

// --- Audit Logs ---

export function listAuditLogs(db: AppDatabase, businessId: string, limit = 50) {
  const safeLimit = Math.min(Math.max(1, limit), 200);
  const rows = db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.businessId, businessId))
    .orderBy(desc(auditLogs.createdAt))
    .limit(safeLimit)
    .all();

  return rows.map((row) => ({
    ...row,
    details: JSON.parse(row.detailsJson) as Record<string, unknown>,
  }));
}
