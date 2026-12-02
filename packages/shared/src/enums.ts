import { z } from 'zod';

export const USER_ROLES = ['admin', 'cashier', 'waiter'] as const;
export const userRoleSchema = z.enum(USER_ROLES);
export type UserRole = (typeof USER_ROLES)[number];

export const CHANNEL_TYPES = ['table', 'phone_delivery', 'platform'] as const;
export const channelTypeSchema = z.enum(CHANNEL_TYPES);
export type ChannelType = (typeof CHANNEL_TYPES)[number];

export const ORDER_STATUSES = ['open', 'closed', 'cancelled'] as const;
export const orderStatusSchema = z.enum(ORDER_STATUSES);
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_ITEM_STATUSES = ['active', 'cancelled', 'complimentary'] as const;
export const orderItemStatusSchema = z.enum(ORDER_ITEM_STATUSES);
export type OrderItemStatus = (typeof ORDER_ITEM_STATUSES)[number];

export const PAYMENT_TYPES = ['payment', 'refund'] as const;
export const paymentTypeSchema = z.enum(PAYMENT_TYPES);
export type PaymentType = (typeof PAYMENT_TYPES)[number];

export const PAYMENT_METHODS = ['cash', 'card', 'online_platform', 'other'] as const;
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PRINT_JOB_STATUSES = ['pending', 'printing', 'done', 'failed'] as const;
export const printJobStatusSchema = z.enum(PRINT_JOB_STATUSES);
export type PrintJobStatus = (typeof PRINT_JOB_STATUSES)[number];

export const AUDIT_ACTIONS = [
  'order_opened',
  'order_item_added',
  'order_item_cancelled',
  'order_item_complimentary',
  'order_discount_applied',
  'payment_recorded',
  'refund_recorded',
  'order_closed',
  'order_cancelled',
  'order_table_transferred',
  'order_items_transferred',
  'day_closed',
] as const;
export const auditActionSchema = z.enum(AUDIT_ACTIONS);
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
