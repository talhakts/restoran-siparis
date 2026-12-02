import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, type DbConnection } from './index.js';
import { runMigrations } from './migrate.js';
import {
  areas,
  businesses,
  categories,
  channels,
  printers,
  products,
  tables,
  users,
} from './schema.js';
import { seedDatabase } from './seed.js';
import { computePinLookup, hashPin, isValidPinFormat, verifyPin } from '../lib/pin.js';

const TEST_SECRET = 'test-secret-key-1234';

describe('database migrations, constraints, seed, and PIN utilities', () => {
  let connection: DbConnection | undefined;

  afterEach(() => {
    connection?.close();
    connection = undefined;
  });

  it('applies migrations, enables foreign_keys, and enforces FK constraints', () => {
    connection = createDb(':memory:');
    runMigrations(connection.db);

    const fkEnabled = connection.sqlite.pragma('foreign_keys', { simple: true });
    expect(Number(fkEnabled)).toBe(1);

    expect(() =>
      connection!.db
        .insert(areas)
        .values({
          id: 'area-orphan',
          businessId: 'non-existent-business',
          name: 'Orphan',
          sortOrder: 1,
          isActive: true,
        })
        .run(),
    ).toThrow();
  });

  it('seeds demo cafe data idempotently without duplicating rows', () => {
    connection = createDb(':memory:');
    runMigrations(connection.db);

    const first = seedDatabase(connection.db, TEST_SECRET);
    const second = seedDatabase(connection.db, TEST_SECRET);

    expect(first.businessId).toBe(second.businessId);
    expect(connection.db.select().from(businesses).all()).toHaveLength(1);
    expect(connection.db.select().from(users).all()).toHaveLength(3);
    expect(connection.db.select().from(printers).all()).toHaveLength(2);
    expect(connection.db.select().from(areas).all()).toHaveLength(2);
    expect(connection.db.select().from(tables).all()).toHaveLength(6);
    expect(connection.db.select().from(channels).all()).toHaveLength(5);
    expect(connection.db.select().from(categories).all()).toHaveLength(24);
    expect(connection.db.select().from(products).all()).toHaveLength(180);
  });

  it('verifies seeded user PIN hashes and rejects invalid PINs', () => {
    connection = createDb(':memory:');
    runMigrations(connection.db);
    const { businessId } = seedDatabase(connection.db, TEST_SECRET);

    expect(isValidPinFormat('1111')).toBe(true);
    expect(isValidPinFormat('123')).toBe(false);
    expect(isValidPinFormat('12ab')).toBe(false);

    const lookup = computePinLookup(businessId, '3333', TEST_SECRET);
    const waiter = connection.db
      .select()
      .from(users)
      .where(eq(users.pinLookup, lookup))
      .get();

    expect(waiter).toBeDefined();
    expect(waiter?.role).toBe('waiter');
    expect(verifyPin('3333', waiter!.pinHash)).toBe(true);
    expect(verifyPin('9999', waiter!.pinHash)).toBe(false);

    const freshHash = hashPin('4567');
    expect(verifyPin('4567', freshHash)).toBe(true);
    expect(verifyPin('4568', freshHash)).toBe(false);
  });
});
