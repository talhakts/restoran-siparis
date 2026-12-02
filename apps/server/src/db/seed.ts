import {
  areas,
  businesses,
  categories,
  channels,
  printers,
  productOptions,
  products,
  tables,
  users,
} from './schema.js';
import type { AppDatabase } from './index.js';
import { FULL_MENU_CATALOG, MENU_PRODUCT_IDS } from './menu-catalog.js';
import { computePinLookup, hashPin } from '../lib/pin.js';

const SEED_IDS = {
  business: '10000000-0000-4000-8000-000000000001',
  users: {
    admin: '10000000-0000-4000-8000-000000000101',
    cashier: '10000000-0000-4000-8000-000000000102',
    waiter: '10000000-0000-4000-8000-000000000103',
  },
  printers: {
    bar: '10000000-0000-4000-8000-000000000201',
    kitchen: '10000000-0000-4000-8000-000000000202',
  },
  areas: {
    salon: '10000000-0000-4000-8000-000000000301',
    garden: '10000000-0000-4000-8000-000000000302',
  },
  tables: {
    s1: '10000000-0000-4000-8000-000000000401',
    s2: '10000000-0000-4000-8000-000000000402',
    s3: '10000000-0000-4000-8000-000000000403',
    s4: '10000000-0000-4000-8000-000000000404',
    b1: '10000000-0000-4000-8000-000000000405',
    b2: '10000000-0000-4000-8000-000000000406',
  },
  channels: {
    table: '10000000-0000-4000-8000-000000000501',
    phoneDelivery: '10000000-0000-4000-8000-000000000502',
    yemeksepeti: '10000000-0000-4000-8000-000000000503',
    getir: '10000000-0000-4000-8000-000000000504',
    trendyol: '10000000-0000-4000-8000-000000000505',
  },
  productOptions: {
    tcSade: '10000000-0000-4000-8000-000000000801',
    tcAzSeker: '10000000-0000-4000-8000-000000000802',
    tcOrta: '10000000-0000-4000-8000-000000000803',
    tcSekerli: '10000000-0000-4000-8000-000000000804',
    latteNormalMilk: '10000000-0000-4000-8000-000000000805',
    latteOatMilk: '10000000-0000-4000-8000-000000000806',
    latteAlmondMilk: '10000000-0000-4000-8000-000000000807',
    latteExtraShot: '10000000-0000-4000-8000-000000000808',
    latteVanilla: '10000000-0000-4000-8000-000000000809',
    toastSucuk: '10000000-0000-4000-8000-000000000810',
    toastTomato: '10000000-0000-4000-8000-000000000811',
  },
} as const;

/**
 * Seeds initial demo cafe data idempotently inside a transaction.
 * Calling this multiple times will not duplicate rows.
 */
export function seedDatabase(
  db: AppDatabase,
  appSecret: string,
): { businessId: string } {
  const now = Date.now();

  return db.transaction((tx) => {
    const existingBusiness = tx.select().from(businesses).limit(1).get();
    const businessId = existingBusiness?.id ?? SEED_IDS.business;

    if (!existingBusiness) {
      tx.insert(businesses)
        .values({
          id: businessId,
          name: 'Örnek Kafe',
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
    }

    tx.insert(users)
      .values([
        {
          id: SEED_IDS.users.admin,
          businessId,
          name: 'Yönetici',
          role: 'admin',
          pinHash: hashPin('1111'),
          pinLookup: computePinLookup(businessId, '1111', appSecret),
          isActive: true,
          createdAt: now,
        },
        {
          id: SEED_IDS.users.cashier,
          businessId,
          name: 'Kasiyer',
          role: 'cashier',
          pinHash: hashPin('2222'),
          pinLookup: computePinLookup(businessId, '2222', appSecret),
          isActive: true,
          createdAt: now,
        },
        {
          id: SEED_IDS.users.waiter,
          businessId,
          name: 'Garson',
          role: 'waiter',
          pinHash: hashPin('3333'),
          pinLookup: computePinLookup(businessId, '3333', appSecret),
          isActive: true,
          createdAt: now,
        },
      ])
      .onConflictDoNothing()
      .run();

    tx.insert(printers)
      .values([
        {
          id: SEED_IDS.printers.bar,
          businessId,
          name: 'Bar Yazıcı',
          host: '127.0.0.1',
          port: 9100,
          codepage: 'cp857',
          isActive: true,
        },
        {
          id: SEED_IDS.printers.kitchen,
          businessId,
          name: 'Mutfak Yazıcı',
          host: '127.0.0.1',
          port: 9101,
          codepage: 'cp857',
          isActive: true,
        },
      ])
      .onConflictDoNothing()
      .run();

    tx.insert(areas)
      .values([
        {
          id: SEED_IDS.areas.salon,
          businessId,
          name: 'Salon',
          sortOrder: 1,
          isActive: true,
        },
        {
          id: SEED_IDS.areas.garden,
          businessId,
          name: 'Bahçe',
          sortOrder: 2,
          isActive: true,
        },
      ])
      .onConflictDoNothing()
      .run();

    tx.insert(tables)
      .values([
        {
          id: SEED_IDS.tables.s1,
          businessId,
          areaId: SEED_IDS.areas.salon,
          name: 'S1',
          sortOrder: 1,
          isActive: true,
        },
        {
          id: SEED_IDS.tables.s2,
          businessId,
          areaId: SEED_IDS.areas.salon,
          name: 'S2',
          sortOrder: 2,
          isActive: true,
        },
        {
          id: SEED_IDS.tables.s3,
          businessId,
          areaId: SEED_IDS.areas.salon,
          name: 'S3',
          sortOrder: 3,
          isActive: true,
        },
        {
          id: SEED_IDS.tables.s4,
          businessId,
          areaId: SEED_IDS.areas.salon,
          name: 'S4',
          sortOrder: 4,
          isActive: true,
        },
        {
          id: SEED_IDS.tables.b1,
          businessId,
          areaId: SEED_IDS.areas.garden,
          name: 'B1',
          sortOrder: 1,
          isActive: true,
        },
        {
          id: SEED_IDS.tables.b2,
          businessId,
          areaId: SEED_IDS.areas.garden,
          name: 'B2',
          sortOrder: 2,
          isActive: true,
        },
      ])
      .onConflictDoNothing()
      .run();

    tx.insert(channels)
      .values([
        {
          id: SEED_IDS.channels.table,
          businessId,
          code: 'table',
          name: 'Masa',
          type: 'table',
          isActive: true,
        },
        {
          id: SEED_IDS.channels.phoneDelivery,
          businessId,
          code: 'phone_delivery',
          name: 'Telefon Paket',
          type: 'phone_delivery',
          isActive: true,
        },
        {
          id: SEED_IDS.channels.yemeksepeti,
          businessId,
          code: 'yemeksepeti',
          name: 'Yemeksepeti',
          type: 'platform',
          isActive: true,
        },
        {
          id: SEED_IDS.channels.getir,
          businessId,
          code: 'getir',
          name: 'Getir',
          type: 'platform',
          isActive: true,
        },
        {
          id: SEED_IDS.channels.trendyol,
          businessId,
          code: 'trendyol',
          name: 'Trendyol',
          type: 'platform',
          isActive: true,
        },
      ])
      .onConflictDoNothing()
      .run();

    const categoryRows = FULL_MENU_CATALOG.map((cat, idx) => ({
      id: cat.id,
      businessId,
      name: cat.name,
      sortOrder: idx + 1,
      defaultPrinterId:
        cat.printer === 'bar' ? SEED_IDS.printers.bar : SEED_IDS.printers.kitchen,
      isActive: true,
    }));

    tx.insert(categories).values(categoryRows).onConflictDoNothing().run();

    const productRows = FULL_MENU_CATALOG.flatMap((cat) => {
      const printerId =
        cat.printer === 'bar' ? SEED_IDS.printers.bar : SEED_IDS.printers.kitchen;
      return cat.items.map((item, itemIdx) => ({
        id: item.id,
        businessId,
        categoryId: cat.id,
        name: item.name,
        priceKurus: Math.round(item.priceTL * 100),
        printerId,
        sortOrder: itemIdx + 1,
        isOutOfStock: false,
        isActive: true,
      }));
    });

    tx.insert(products).values(productRows).onConflictDoNothing().run();

    tx.insert(productOptions)
      .values([
        {
          id: SEED_IDS.productOptions.tcSade,
          businessId,
          productId: MENU_PRODUCT_IDS.gelenekselTurkKahvesi,
          groupName: 'Şeker',
          name: 'Sade',
          priceDeltaKurus: 0,
          isRequired: false,
          maxSelect: 1,
          sortOrder: 1,
          isActive: true,
        },
        {
          id: SEED_IDS.productOptions.tcAzSeker,
          businessId,
          productId: MENU_PRODUCT_IDS.gelenekselTurkKahvesi,
          groupName: 'Şeker',
          name: 'Az Şekerli',
          priceDeltaKurus: 0,
          isRequired: false,
          maxSelect: 1,
          sortOrder: 2,
          isActive: true,
        },
        {
          id: SEED_IDS.productOptions.tcOrta,
          businessId,
          productId: MENU_PRODUCT_IDS.gelenekselTurkKahvesi,
          groupName: 'Şeker',
          name: 'Orta',
          priceDeltaKurus: 0,
          isRequired: false,
          maxSelect: 1,
          sortOrder: 3,
          isActive: true,
        },
        {
          id: SEED_IDS.productOptions.tcSekerli,
          businessId,
          productId: MENU_PRODUCT_IDS.gelenekselTurkKahvesi,
          groupName: 'Şeker',
          name: 'Şekerli',
          priceDeltaKurus: 0,
          isRequired: false,
          maxSelect: 1,
          sortOrder: 4,
          isActive: true,
        },
        {
          id: SEED_IDS.productOptions.latteNormalMilk,
          businessId,
          productId: MENU_PRODUCT_IDS.latte,
          groupName: 'Süt Seçimi',
          name: 'Normal Süt',
          priceDeltaKurus: 0,
          isRequired: false,
          maxSelect: 1,
          sortOrder: 1,
          isActive: true,
        },
        {
          id: SEED_IDS.productOptions.latteOatMilk,
          businessId,
          productId: MENU_PRODUCT_IDS.latte,
          groupName: 'Süt Seçimi',
          name: 'Yulaf Sütü',
          priceDeltaKurus: 2500,
          isRequired: false,
          maxSelect: 1,
          sortOrder: 2,
          isActive: true,
        },
        {
          id: SEED_IDS.productOptions.latteAlmondMilk,
          businessId,
          productId: MENU_PRODUCT_IDS.latte,
          groupName: 'Süt Seçimi',
          name: 'Badem Sütü',
          priceDeltaKurus: 2500,
          isRequired: false,
          maxSelect: 1,
          sortOrder: 3,
          isActive: true,
        },
        {
          id: SEED_IDS.productOptions.latteExtraShot,
          businessId,
          productId: MENU_PRODUCT_IDS.latte,
          groupName: 'Ekstralar',
          name: 'Ekstra Shot',
          priceDeltaKurus: 3000,
          isRequired: false,
          maxSelect: 0,
          sortOrder: 4,
          isActive: true,
        },
        {
          id: SEED_IDS.productOptions.latteVanilla,
          businessId,
          productId: MENU_PRODUCT_IDS.latte,
          groupName: 'Ekstralar',
          name: 'Vanilya Şurubu',
          priceDeltaKurus: 2000,
          isRequired: false,
          maxSelect: 0,
          sortOrder: 5,
          isActive: true,
        },
        {
          id: SEED_IDS.productOptions.toastSucuk,
          businessId,
          productId: MENU_PRODUCT_IDS.kasarliTost,
          groupName: 'Ekstralar',
          name: 'Sucuk Ekle',
          priceDeltaKurus: 3500,
          isRequired: false,
          maxSelect: 0,
          sortOrder: 1,
          isActive: true,
        },
        {
          id: SEED_IDS.productOptions.toastTomato,
          businessId,
          productId: MENU_PRODUCT_IDS.kasarliTost,
          groupName: 'Ekstralar',
          name: 'Domates & Biber',
          priceDeltaKurus: 1000,
          isRequired: false,
          maxSelect: 0,
          sortOrder: 2,
          isActive: true,
        },
      ])
      .onConflictDoNothing()
      .run();

    return { businessId };
  });
}
