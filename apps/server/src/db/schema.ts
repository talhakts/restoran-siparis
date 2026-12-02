import {
  AUDIT_ACTIONS,
  CHANNEL_TYPES,
  ORDER_ITEM_STATUSES,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_TYPES,
  PRINT_JOB_STATUSES,
  USER_ROLES,
} from '@restoran/shared';
import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const businesses = sqliteTable('businesses', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    businessId: text('business_id')
      .notNull()
      .references(() => businesses.id),
    name: text('name').notNull(),
    role: text('role', { enum: USER_ROLES }).notNull(),
    pinHash: text('pin_hash').notNull(),
    pinLookup: text('pin_lookup').notNull(),
    activeSessionId: text('active_session_id'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('users_business_pin_lookup_idx').on(table.businessId, table.pinLookup),
  ],
);

export const areas = sqliteTable('areas', {
  id: text('id').primaryKey(),
  businessId: text('business_id')
    .notNull()
    .references(() => businesses.id),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
});

export const tables = sqliteTable('tables', {
  id: text('id').primaryKey(),
  businessId: text('business_id')
    .notNull()
    .references(() => businesses.id),
  areaId: text('area_id')
    .notNull()
    .references(() => areas.id),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
});

export const printers = sqliteTable('printers', {
  id: text('id').primaryKey(),
  businessId: text('business_id')
    .notNull()
    .references(() => businesses.id),
  name: text('name').notNull(),
  host: text('host').notNull(),
  port: integer('port').notNull().default(9100),
  codepage: text('codepage').notNull().default('cp857'),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
});

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  businessId: text('business_id')
    .notNull()
    .references(() => businesses.id),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  defaultPrinterId: text('default_printer_id').references(() => printers.id),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
});

export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  businessId: text('business_id')
    .notNull()
    .references(() => businesses.id),
  categoryId: text('category_id')
    .notNull()
    .references(() => categories.id),
  name: text('name').notNull(),
  priceKurus: integer('price_kurus').notNull(),
  printerId: text('printer_id').references(() => printers.id),
  sortOrder: integer('sort_order').notNull().default(0),
  isOutOfStock: integer('is_out_of_stock', { mode: 'boolean' })
    .notNull()
    .default(false),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
});

export const productOptions = sqliteTable('product_options', {
  id: text('id').primaryKey(),
  businessId: text('business_id')
    .notNull()
    .references(() => businesses.id),
  productId: text('product_id')
    .notNull()
    .references(() => products.id),
  groupName: text('group_name').notNull(),
  name: text('name').notNull(),
  priceDeltaKurus: integer('price_delta_kurus').notNull().default(0),
  isRequired: integer('is_required', { mode: 'boolean' }).notNull().default(false),
  maxSelect: integer('max_select').notNull().default(1),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
});

export const channels = sqliteTable(
  'channels',
  {
    id: text('id').primaryKey(),
    businessId: text('business_id')
      .notNull()
      .references(() => businesses.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    type: text('type', { enum: CHANNEL_TYPES }).notNull(),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  },
  (table) => [
    uniqueIndex('channels_business_code_idx').on(table.businessId, table.code),
  ],
);

export const orders = sqliteTable('orders', {
  id: text('id').primaryKey(),
  businessId: text('business_id')
    .notNull()
    .references(() => businesses.id),
  channelId: text('channel_id')
    .notNull()
    .references(() => channels.id),
  tableId: text('table_id').references(() => tables.id),
  orderNo: integer('order_no').notNull(),
  customerName: text('customer_name'),
  customerPhone: text('customer_phone'),
  deliveryAddress: text('delivery_address'),
  note: text('note'),
  status: text('status', { enum: ORDER_STATUSES }).notNull().default('open'),
  subtotalKurus: integer('subtotal_kurus').notNull().default(0),
  discountKurus: integer('discount_kurus').notNull().default(0),
  totalKurus: integer('total_kurus').notNull().default(0),
  openedBy: text('opened_by')
    .notNull()
    .references(() => users.id),
  closedBy: text('closed_by').references(() => users.id),
  openedAt: integer('opened_at').notNull(),
  closedAt: integer('closed_at'),
});

export const orderItems = sqliteTable('order_items', {
  id: text('id').primaryKey(),
  businessId: text('business_id')
    .notNull()
    .references(() => businesses.id),
  orderId: text('order_id')
    .notNull()
    .references(() => orders.id),
  productId: text('product_id')
    .notNull()
    .references(() => products.id),
  productNameSnapshot: text('product_name_snapshot').notNull(),
  unitPriceKurus: integer('unit_price_kurus').notNull(),
  quantity: integer('quantity').notNull(),
  paidQuantity: integer('paid_quantity').notNull().default(0),
  status: text('status', { enum: ORDER_ITEM_STATUSES }).notNull().default('active'),
  note: text('note'),
  modifiersJson: text('modifiers_json'),
  cancelReason: text('cancel_reason'),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: integer('created_at').notNull(),
});

export const payments = sqliteTable('payments', {
  id: text('id').primaryKey(),
  businessId: text('business_id')
    .notNull()
    .references(() => businesses.id),
  orderId: text('order_id')
    .notNull()
    .references(() => orders.id),
  type: text('type', { enum: PAYMENT_TYPES }).notNull(),
  method: text('method', { enum: PAYMENT_METHODS }).notNull(),
  amountKurus: integer('amount_kurus').notNull(),
  reason: text('reason'),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: integer('created_at').notNull(),
});

export const paymentItems = sqliteTable('payment_items', {
  id: text('id').primaryKey(),
  businessId: text('business_id')
    .notNull()
    .references(() => businesses.id),
  paymentId: text('payment_id')
    .notNull()
    .references(() => payments.id),
  orderItemId: text('order_item_id')
    .notNull()
    .references(() => orderItems.id),
  quantity: integer('quantity').notNull(),
  amountKurus: integer('amount_kurus').notNull(),
});

export const idempotencyKeys = sqliteTable(
  'idempotency_keys',
  {
    id: text('id').primaryKey(),
    businessId: text('business_id')
      .notNull()
      .references(() => businesses.id),
    key: text('key').notNull(),
    endpoint: text('endpoint').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: integer('response_status').notNull(),
    responseBody: text('response_body').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('idempotency_business_key_endpoint_idx').on(
      table.businessId,
      table.key,
      table.endpoint,
    ),
  ],
);

export const printJobs = sqliteTable('print_jobs', {
  id: text('id').primaryKey(),
  businessId: text('business_id')
    .notNull()
    .references(() => businesses.id),
  printerId: text('printer_id')
    .notNull()
    .references(() => printers.id),
  orderId: text('order_id').references(() => orders.id),
  jobType: text('job_type').notNull(),
  payloadBase64: text('payload_base64').notNull(),
  status: text('status', { enum: PRINT_JOB_STATUSES }).notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  nextRetryAt: integer('next_retry_at'),
  lastError: text('last_error'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const auditLogs = sqliteTable('audit_logs', {
  id: text('id').primaryKey(),
  businessId: text('business_id')
    .notNull()
    .references(() => businesses.id),
  userId: text('user_id').references(() => users.id),
  action: text('action', { enum: AUDIT_ACTIONS }).notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  detailsJson: text('details_json').notNull(),
  createdAt: integer('created_at').notNull(),
});
