import { z } from 'zod';
import { paymentMethodSchema, userRoleSchema } from './enums.js';

export const pinLoginSchema = z.object({
  pin: z.string().regex(/^\d{4}$/, 'PIN tam olarak 4 rakamdan oluşmalıdır.'),
  businessId: z.string().uuid().optional(),
});
export type PinLoginInput = z.infer<typeof pinLoginSchema>;

export const orderItemInputSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().positive(),
  note: z.string().trim().max(250).optional(),
  optionIds: z.array(z.string().min(1)).optional(),
});
export type OrderItemInput = z.infer<typeof orderItemInputSchema>;

export const createOrderSchema = z.object({
  channelId: z.string().min(1),
  tableId: z.string().min(1).nullable().optional(),
  customerName: z.string().trim().max(120).optional(),
  customerPhone: z.string().trim().max(40).optional(),
  deliveryAddress: z.string().trim().max(300).optional(),
  note: z.string().trim().max(300).optional(),
  items: z.array(orderItemInputSchema).optional(),
});
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const addOrderItemsSchema = z.object({
  items: z.array(orderItemInputSchema).min(1),
});
export type AddOrderItemsInput = z.infer<typeof addOrderItemsSchema>;

export const cancelOrderItemSchema = z.object({
  reason: z.string().trim().min(2).max(200),
});
export type CancelOrderItemInput = z.infer<typeof cancelOrderItemSchema>;

export const complimentaryOrderItemSchema = z.object({
  reason: z.string().trim().max(200).optional(),
});
export type ComplimentaryOrderItemInput = z.infer<typeof complimentaryOrderItemSchema>;

export const applyDiscountSchema = z.object({
  discountKurus: z.number().int().min(0),
  reason: z.string().trim().min(2).max(200),
});
export type ApplyDiscountInput = z.infer<typeof applyDiscountSchema>;

export const recordPaymentSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('amount'),
    method: paymentMethodSchema,
    amountKurus: z.number().int().positive(),
    autoClose: z.boolean().optional(),
  }),
  z.object({
    mode: z.literal('items'),
    method: paymentMethodSchema,
    items: z
      .array(
        z.object({
          orderItemId: z.string().min(1),
          quantity: z.number().int().positive(),
        }),
      )
      .min(1),
    autoClose: z.boolean().optional(),
  }),
]);
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;

export const recordRefundSchema = z.object({
  method: paymentMethodSchema,
  amountKurus: z.number().int().positive(),
  reason: z.string().trim().min(2).max(200),
});
export type RecordRefundInput = z.infer<typeof recordRefundSchema>;

export const cancelOrderSchema = z.object({
  reason: z.string().trim().min(2).max(200),
});
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;

export const transferOrderTableSchema = z.object({
  targetTableId: z.string().min(1),
});
export type TransferOrderTableInput = z.infer<typeof transferOrderTableSchema>;

export const transferOrderItemsSchema = z.object({
  targetTableId: z.string().min(1),
  items: z
    .array(
      z.object({
        orderItemId: z.string().min(1),
        quantity: z.number().int().positive(),
      }),
    )
    .min(1),
});
export type TransferOrderItemsInput = z.infer<typeof transferOrderItemsSchema>;

export const createProductOptionSchema = z.object({
  groupName: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(80),
  priceDeltaKurus: z.number().int().min(0).default(0),
  isRequired: z.boolean().optional(),
  maxSelect: z.number().int().min(0).max(20).optional(),
  sortOrder: z.number().int().min(0).optional(),
});
export type CreateProductOptionInput = z.infer<typeof createProductOptionSchema>;

export const updateProductOptionSchema = z.object({
  groupName: z.string().trim().min(1).max(60).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  priceDeltaKurus: z.number().int().min(0).optional(),
  isRequired: z.boolean().optional(),
  maxSelect: z.number().int().min(0).max(20).optional(),
  sortOrder: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateProductOptionInput = z.infer<typeof updateProductOptionSchema>;

export const createUserSchema = z.object({
  name: z.string().trim().min(2).max(80),
  role: userRoleSchema,
  pin: z.string().regex(/^\d{4}$/, 'PIN tam olarak 4 rakamdan oluşmalıdır.'),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  role: userRoleSchema.optional(),
  pin: z
    .string()
    .regex(/^\d{4}$/, 'PIN tam olarak 4 rakamdan oluşmalıdır.')
    .optional(),
  isActive: z.boolean().optional(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const createAreaSchema = z.object({
  name: z.string().trim().min(1).max(80),
  sortOrder: z.number().int().min(0).optional(),
});
export type CreateAreaInput = z.infer<typeof createAreaSchema>;

export const updateAreaSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  sortOrder: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateAreaInput = z.infer<typeof updateAreaSchema>;

export const createTableSchema = z.object({
  areaId: z.string().min(1),
  name: z.string().trim().min(1).max(40),
  sortOrder: z.number().int().min(0).optional(),
});
export type CreateTableInput = z.infer<typeof createTableSchema>;

export const updateTableSchema = z.object({
  areaId: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(40).optional(),
  sortOrder: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateTableInput = z.infer<typeof updateTableSchema>;

export const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  sortOrder: z.number().int().min(0).optional(),
  defaultPrinterId: z.string().min(1).nullable().optional(),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  sortOrder: z.number().int().min(0).optional(),
  defaultPrinterId: z.string().min(1).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

export const createProductSchema = z.object({
  categoryId: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  priceKurus: z.number().int().min(0),
  printerId: z.string().min(1).nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
});
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = z.object({
  categoryId: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  priceKurus: z.number().int().min(0).optional(),
  printerId: z.string().min(1).nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
  isOutOfStock: z.boolean().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

export const toggleProductStockSchema = z.object({
  isOutOfStock: z.boolean(),
});
export type ToggleProductStockInput = z.infer<typeof toggleProductStockSchema>;

export const createPrinterSchema = z.object({
  name: z.string().trim().min(1).max(80),
  host: z.string().trim().min(1).max(120),
  port: z.number().int().min(1).max(65535).optional(),
  codepage: z.string().trim().min(1).max(40).optional(),
});
export type CreatePrinterInput = z.infer<typeof createPrinterSchema>;

export const updatePrinterSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  host: z.string().trim().min(1).max(120).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  codepage: z.string().trim().min(1).max(40).optional(),
  isActive: z.boolean().optional(),
});
export type UpdatePrinterInput = z.infer<typeof updatePrinterSchema>;
