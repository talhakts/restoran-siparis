import type {
  AddOrderItemsInput,
  ApplyDiscountInput,
  ChannelType,
  CreateAreaInput,
  CreateCategoryInput,
  CreateOrderInput,
  CreatePrinterInput,
  CreateProductInput,
  CreateProductOptionInput,
  CreateTableInput,
  CreateUserInput,
  OrderItemStatus,
  OrderStatus,
  PaymentMethod,
  PaymentType,
  PrintJobStatus,
  RecordPaymentInput,
  RecordRefundInput,
  TransferOrderItemsInput,
  UpdateAreaInput,
  UpdateCategoryInput,
  UpdatePrinterInput,
  UpdateProductInput,
  UpdateProductOptionInput,
  UpdateTableInput,
  UpdateUserInput,
  UserRole,
} from '@restoran/shared';
import { buildApiUrl } from './server-url';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Generates an idempotency key that also works on non-HTTPS LAN origins
 * where crypto.randomUUID might be unavailable.
 */
export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `idem-${Date.now()}-${rand}`;
}

async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    token?: string | null;
    body?: unknown;
    idempotent?: boolean;
  } = {},
): Promise<T> {
  const { method = 'GET', token, body, idempotent = false } = options;

  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (idempotent) {
    headers['Idempotency-Key'] = generateIdempotencyKey();
  }

  const response = await fetch(buildApiUrl(path), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};

  if (!response.ok) {
    const errObj = data.error as { code?: string; message?: string } | undefined;
    throw new ApiError(
      response.status,
      errObj?.code ?? 'API_ERROR',
      errObj?.message ?? `Sunucu hatası (${response.status})`,
    );
  }

  return data as T;
}

// --- DTO Types ---

export interface AuthUser {
  id: string;
  businessId: string;
  name: string;
  role: UserRole;
}

export interface AreaItem {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

export interface TableWithOrder {
  id: string;
  areaId: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  openOrder: {
    id: string;
    orderNo: number;
    totalKurus: number;
    openedAt: number;
    lastItemAt: number;
    openedByName: string;
  } | null;
  activeLock: {
    userId: string;
    userName: string;
  } | null;
}

export interface ChannelItem {
  id: string;
  code: string;
  name: string;
  type: ChannelType;
  isActive: boolean;
}

export interface CategoryItem {
  id: string;
  name: string;
  sortOrder: number;
  defaultPrinterId: string | null;
  isActive: boolean;
}

export interface ProductOptionItem {
  id: string;
  productId: string;
  groupName: string;
  name: string;
  priceDeltaKurus: number;
  isRequired: boolean;
  maxSelect: number;
  sortOrder: number;
  isActive: boolean;
}

export interface ProductItem {
  id: string;
  categoryId: string;
  name: string;
  priceKurus: number;
  printerId: string | null;
  sortOrder: number;
  isOutOfStock: boolean;
  isActive: boolean;
  options?: ProductOptionItem[];
}

export interface PrinterItem {
  id: string;
  name: string;
  host: string;
  port: number;
  codepage: string;
  isActive: boolean;
}

export interface CatalogData {
  areas: AreaItem[];
  tables: TableWithOrder[];
  channels: ChannelItem[];
  categories: CategoryItem[];
  products: ProductItem[];
  printers: PrinterItem[];
}

export interface OrderBalanceDto {
  paidKurus: number;
  refundedKurus: number;
  netPaidKurus: number;
  remainingKurus: number;
  isSettled: boolean;
}

export interface OrderItemModifierDto {
  optionId: string;
  groupName: string;
  name: string;
  priceDeltaKurus: number;
}

export interface OrderItemDto {
  id: string;
  productId: string;
  productNameSnapshot: string;
  unitPriceKurus: number;
  quantity: number;
  paidQuantity: number;
  status: OrderItemStatus;
  note: string | null;
  modifiers?: OrderItemModifierDto[];
  cancelReason: string | null;
  createdAt: number;
}

export interface OrderPaymentDto {
  id: string;
  type: PaymentType;
  method: PaymentMethod;
  amountKurus: number;
  reason: string | null;
  createdAt: number;
  items: Array<{
    id: string;
    orderItemId: string;
    quantity: number;
    amountKurus: number;
  }>;
}

export interface OrderSummaryDto {
  id: string;
  orderNo: number;
  channelId: string;
  tableId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  deliveryAddress: string | null;
  note: string | null;
  status: OrderStatus;
  subtotalKurus: number;
  discountKurus: number;
  totalKurus: number;
  openedAt: number;
  closedAt: number | null;
  channel: ChannelItem | null;
  table: { id: string; name: string } | null;
  balance: OrderBalanceDto;
}

export interface OrderDetailDto extends OrderSummaryDto {
  openedByName: string;
  lastItemAt: number;
  items: OrderItemDto[];
  payments: OrderPaymentDto[];
}

export interface SummaryReportDto {
  range: { fromMs: number; toMs: number };
  orderCount: number;
  openOrderCount: number;
  closedOrderCount: number;
  cancelledOrderCount: number;
  grossSalesKurus: number;
  discountTotalKurus: number;
  netSalesKurus: number;
  paymentsByMethod: Array<{
    method: PaymentMethod;
    paidKurus: number;
    refundedKurus: number;
    netKurus: number;
  }>;
  salesByChannel: Array<{
    channelId: string;
    code: string;
    name: string;
    type: ChannelType;
    orderCount: number;
    netSalesKurus: number;
  }>;
  cancellations: {
    count: number;
    totalAmountKurus: number;
    items: Array<{
      orderItemId: string;
      orderId: string;
      orderNo: number | null;
      locationName: string;
      productName: string;
      quantity: number;
      unitPriceKurus: number;
      totalKurus: number;
      reason: string | null;
      cancelledByName: string;
      cancelledAt: number;
    }>;
  };
  managerAnalytics: {
    kpis: {
      avgOrderKurus: number;
      avgTableDurationMinutes: number | null;
      openTablesCount: number;
      openTablesPendingKurus: number;
      previousNetSalesKurus: number;
      netSalesDeltaPercent: number | null;
    };
    topProducts: Array<{
      productId: string;
      productName: string;
      categoryName: string;
      quantity: number;
      totalKurus: number;
    }>;
    salesByCategory: Array<{
      categoryId: string;
      categoryName: string;
      quantity: number;
      totalKurus: number;
    }>;
    hourlyTraffic: Array<{
      hour: number;
      orderCount: number;
      netSalesKurus: number;
    }>;
    peakHour: number | null;
    lossSummary: {
      totalLossKurus: number;
      cancelledItemsCount: number;
      cancelledItemsKurus: number;
      complimentaryCount: number;
      complimentaryKurus: number;
      complimentaryItems: Array<{
        orderItemId: string;
        orderId: string;
        orderNo: number | null;
        locationName: string;
        productName: string;
        quantity: number;
        totalKurus: number;
        reason: string | null;
        createdAt: number;
      }>;
      discountOrderCount: number;
      discountTotalKurus: number;
      refundCount: number;
      refundTotalKurus: number;
      refunds: Array<{
        paymentId: string;
        orderId: string;
        orderNo: number | null;
        method: PaymentMethod;
        amountKurus: number;
        reason: string | null;
        createdByName: string;
        createdAt: number;
      }>;
    };
  } | null;
}

export interface PrintJobDto {
  id: string;
  printerId: string;
  printerName: string;
  orderId: string | null;
  jobType: string;
  status: PrintJobStatus;
  attempts: number;
  nextRetryAt: number | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface AdminUserDto {
  id: string;
  businessId: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  createdAt: number;
}

export interface AuditLogDto {
  id: string;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  createdAt: number;
}

export interface BackupEntryDto {
  fileName: string;
  filePath: string;
  sizeBytes: number;
  createdAtMs: number;
}

export const api = {
  checkHealth: async (baseUrlOverride?: string) => {
    const response = await fetch(buildApiUrl('/api/health', baseUrlOverride));
    if (!response.ok) {
      throw new ApiError(response.status, 'HEALTH_FAILED', 'Sunucu yanıt vermedi.');
    }
    return (await response.json()) as { status: string; db: string };
  },

  pinLogin: (pin: string) =>
    apiRequest<{ token: string; user: AuthUser }>('/api/auth/pin-login', {
      method: 'POST',
      body: { pin },
    }),

  logout: (token: string) =>
    apiRequest<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
      token,
    }),

  me: (token: string) => apiRequest<{ user: AuthUser }>('/api/auth/me', { token }),

  getCatalog: (token: string) => apiRequest<CatalogData>('/api/catalog', { token }),

  setProductStock: (token: string, productId: string, isOutOfStock: boolean) =>
    apiRequest<{ product: ProductItem }>(`/api/products/${productId}/stock`, {
      method: 'PATCH',
      token,
      body: { isOutOfStock },
    }),

  lockTable: (token: string, tableId: string) =>
    apiRequest<{ lock: { userId: string; userName: string } }>(
      `/api/tables/${tableId}/lock`,
      { method: 'POST', token },
    ),

  unlockTable: (token: string, tableId: string) =>
    apiRequest<{ ok: boolean; released: boolean }>(`/api/tables/${tableId}/lock`, {
      method: 'DELETE',
      token,
    }),

  listOrders: (token: string, params?: { status?: OrderStatus; channelId?: string }) => {
    const search = new URLSearchParams();
    if (params?.status) search.set('status', params.status);
    if (params?.channelId) search.set('channelId', params.channelId);
    const qs = search.toString();
    return apiRequest<{ orders: OrderSummaryDto[] }>(
      `/api/orders${qs ? `?${qs}` : ''}`,
      { token },
    );
  },

  getOrder: (token: string, orderId: string) =>
    apiRequest<{ order: OrderDetailDto }>(`/api/orders/${orderId}`, { token }),

  openOrder: (token: string, input: CreateOrderInput) =>
    apiRequest<{ order: OrderDetailDto }>('/api/orders', {
      method: 'POST',
      token,
      body: input,
      idempotent: true,
    }),

  addOrderItems: (token: string, orderId: string, input: AddOrderItemsInput) =>
    apiRequest<{ order: OrderDetailDto }>(`/api/orders/${orderId}/items`, {
      method: 'POST',
      token,
      body: input,
      idempotent: true,
    }),

  cancelOrderItem: (token: string, orderId: string, itemId: string, reason: string) =>
    apiRequest<{ order: OrderDetailDto }>(
      `/api/orders/${orderId}/items/${itemId}/cancel`,
      { method: 'POST', token, body: { reason } },
    ),

  compOrderItem: (token: string, orderId: string, itemId: string, reason?: string) =>
    apiRequest<{ order: OrderDetailDto }>(
      `/api/orders/${orderId}/items/${itemId}/complimentary`,
      { method: 'POST', token, body: reason ? { reason } : {} },
    ),

  applyDiscount: (token: string, orderId: string, input: ApplyDiscountInput) =>
    apiRequest<{ order: OrderDetailDto }>(`/api/orders/${orderId}/discount`, {
      method: 'POST',
      token,
      body: input,
    }),

  recordPayment: (token: string, orderId: string, input: RecordPaymentInput) =>
    apiRequest<{ order: OrderDetailDto; paymentId: string; closed: boolean }>(
      `/api/orders/${orderId}/payments`,
      { method: 'POST', token, body: input, idempotent: true },
    ),

  recordRefund: (token: string, orderId: string, input: RecordRefundInput) =>
    apiRequest<{ order: OrderDetailDto; paymentId: string }>(
      `/api/orders/${orderId}/refunds`,
      { method: 'POST', token, body: input, idempotent: true },
    ),

  cancelOrder: (token: string, orderId: string, reason: string) =>
    apiRequest<{ order: OrderDetailDto }>(`/api/orders/${orderId}/cancel`, {
      method: 'POST',
      token,
      body: { reason },
    }),

  transferOrderTable: (token: string, orderId: string, targetTableId: string) =>
    apiRequest<{ order: OrderDetailDto }>(`/api/orders/${orderId}/transfer-table`, {
      method: 'POST',
      token,
      body: { targetTableId },
    }),

  transferOrderItems: (
    token: string,
    orderId: string,
    input: TransferOrderItemsInput,
  ) =>
    apiRequest<{
      sourceOrder: OrderDetailDto;
      targetOrder: OrderDetailDto;
      sourceClosed: boolean;
    }>(`/api/orders/${orderId}/transfer-items`, {
      method: 'POST',
      token,
      body: input,
    }),

  printReceipt: (token: string, orderId: string, printerId?: string) =>
    apiRequest<{ jobId: string; printerName: string }>(
      `/api/orders/${orderId}/print-receipt`,
      { method: 'POST', token, body: printerId ? { printerId } : {} },
    ),

  getSummaryReport: (token: string, params?: { fromMs?: number; toMs?: number }) => {
    const search = new URLSearchParams();
    if (params?.fromMs !== undefined) search.set('fromMs', String(params.fromMs));
    if (params?.toMs !== undefined) search.set('toMs', String(params.toMs));
    const qs = search.toString();
    return apiRequest<SummaryReportDto>(
      `/api/reports/summary${qs ? `?${qs}` : ''}`,
      { token },
    );
  },

  listPrintJobs: (token: string, status?: PrintJobStatus) =>
    apiRequest<{ jobs: PrintJobDto[] }>(
      `/api/print-jobs${status ? `?status=${status}` : ''}`,
      { token },
    ),

  retryPrintJob: (token: string, jobId: string) =>
    apiRequest<{ job: { id: string; status: PrintJobStatus } }>(
      `/api/print-jobs/${jobId}/retry`,
      { method: 'POST', token },
    ),

  testPrinter: (token: string, printerId: string) =>
    apiRequest<{ jobId: string; printerName: string }>(
      `/api/printers/${printerId}/test`,
      { method: 'POST', token },
    ),

  admin: {
    listUsers: (token: string) =>
      apiRequest<{ users: AdminUserDto[] }>('/api/admin/users', { token }),
    createUser: (token: string, input: CreateUserInput) =>
      apiRequest<{ user: AdminUserDto }>('/api/admin/users', {
        method: 'POST',
        token,
        body: input,
      }),
    updateUser: (token: string, id: string, input: UpdateUserInput) =>
      apiRequest<{ user: AdminUserDto }>(`/api/admin/users/${id}`, {
        method: 'PATCH',
        token,
        body: input,
      }),

    listAreas: (token: string) =>
      apiRequest<{ areas: AreaItem[] }>('/api/admin/areas', { token }),
    createArea: (token: string, input: CreateAreaInput) =>
      apiRequest<{ area: AreaItem }>('/api/admin/areas', {
        method: 'POST',
        token,
        body: input,
      }),
    updateArea: (token: string, id: string, input: UpdateAreaInput) =>
      apiRequest<{ area: AreaItem }>(`/api/admin/areas/${id}`, {
        method: 'PATCH',
        token,
        body: input,
      }),

    listTables: (token: string) =>
      apiRequest<{ tables: Array<Omit<TableWithOrder, 'openOrder'>> }>(
        '/api/admin/tables',
        { token },
      ),
    createTable: (token: string, input: CreateTableInput) =>
      apiRequest<{ table: Omit<TableWithOrder, 'openOrder'> }>('/api/admin/tables', {
        method: 'POST',
        token,
        body: input,
      }),
    updateTable: (token: string, id: string, input: UpdateTableInput) =>
      apiRequest<{ table: Omit<TableWithOrder, 'openOrder'> }>(
        `/api/admin/tables/${id}`,
        { method: 'PATCH', token, body: input },
      ),

    listCategories: (token: string) =>
      apiRequest<{ categories: CategoryItem[] }>('/api/admin/categories', { token }),
    createCategory: (token: string, input: CreateCategoryInput) =>
      apiRequest<{ category: CategoryItem }>('/api/admin/categories', {
        method: 'POST',
        token,
        body: input,
      }),
    updateCategory: (token: string, id: string, input: UpdateCategoryInput) =>
      apiRequest<{ category: CategoryItem }>(`/api/admin/categories/${id}`, {
        method: 'PATCH',
        token,
        body: input,
      }),

    listProducts: (token: string) =>
      apiRequest<{ products: ProductItem[] }>('/api/admin/products', { token }),
    createProduct: (token: string, input: CreateProductInput) =>
      apiRequest<{ product: ProductItem }>('/api/admin/products', {
        method: 'POST',
        token,
        body: input,
      }),
    updateProduct: (token: string, id: string, input: UpdateProductInput) =>
      apiRequest<{ product: ProductItem }>(`/api/admin/products/${id}`, {
        method: 'PATCH',
        token,
        body: input,
      }),

    listProductOptions: (token: string, productId: string) =>
      apiRequest<{ options: ProductOptionItem[] }>(
        `/api/admin/products/${productId}/options`,
        { token },
      ),
    createProductOption: (
      token: string,
      productId: string,
      input: CreateProductOptionInput,
    ) =>
      apiRequest<{ option: ProductOptionItem }>(
        `/api/admin/products/${productId}/options`,
        { method: 'POST', token, body: input },
      ),
    updateProductOption: (
      token: string,
      id: string,
      input: UpdateProductOptionInput,
    ) =>
      apiRequest<{ option: ProductOptionItem }>(`/api/admin/product-options/${id}`, {
        method: 'PATCH',
        token,
        body: input,
      }),
    deleteProductOption: (token: string, id: string) =>
      apiRequest<{ ok: boolean }>(`/api/admin/product-options/${id}`, {
        method: 'DELETE',
        token,
      }),

    listPrinters: (token: string) =>
      apiRequest<{ printers: PrinterItem[] }>('/api/admin/printers', { token }),
    createPrinter: (token: string, input: CreatePrinterInput) =>
      apiRequest<{ printer: PrinterItem }>('/api/admin/printers', {
        method: 'POST',
        token,
        body: input,
      }),
    updatePrinter: (token: string, id: string, input: UpdatePrinterInput) =>
      apiRequest<{ printer: PrinterItem }>(`/api/admin/printers/${id}`, {
        method: 'PATCH',
        token,
        body: input,
      }),

    listAuditLogs: (token: string, limit = 50) =>
      apiRequest<{ logs: AuditLogDto[] }>(`/api/admin/audit-logs?limit=${limit}`, {
        token,
      }),

    listBackups: (token: string) =>
      apiRequest<{ backups: BackupEntryDto[] }>('/api/admin/backups', { token }),
    createBackup: (token: string) =>
      apiRequest<{ backup: BackupEntryDto }>('/api/admin/backup', {
        method: 'POST',
        token,
      }),
  },
};
