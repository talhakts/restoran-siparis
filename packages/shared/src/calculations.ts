import type { OrderItemStatus, PaymentType } from './enums.js';

/**
 * Verifies that a monetary value or non-negative counter is a safe integer >= 0.
 */
export function assertNonNegativeIntKurus(value: number, fieldName = 'amountKurus'): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${fieldName} negatif olmayan bir tam sayı (kuruş) olmalıdır. Alınan: ${value}`);
  }
  return value;
}

/**
 * Verifies that a quantity or payment amount is a safe integer > 0.
 */
export function assertPositiveInt(value: number, fieldName = 'quantity'): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${fieldName} pozitif bir tam sayı olmalıdır. Alınan: ${value}`);
  }
  return value;
}

export interface OrderItemCalculationInput {
  unitPriceKurus: number;
  quantity: number;
  status: OrderItemStatus;
}

export interface OrderTotals {
  subtotalKurus: number;
  discountKurus: number;
  totalKurus: number;
}

/**
 * Calculates subtotal, discount, and grand total in kurus.
 * Only items with status === 'active' contribute to subtotal.
 */
export function calculateOrderTotals(
  items: ReadonlyArray<OrderItemCalculationInput>,
  discountKurus = 0,
): OrderTotals {
  assertNonNegativeIntKurus(discountKurus, 'discountKurus');

  let subtotalKurus = 0;
  for (const item of items) {
    const unitPrice = assertNonNegativeIntKurus(item.unitPriceKurus, 'unitPriceKurus');
    const quantity = assertPositiveInt(item.quantity, 'quantity');

    if (item.status === 'active') {
      subtotalKurus += unitPrice * quantity;
    }
  }

  if (discountKurus > subtotalKurus) {
    throw new Error(
      `İndirim tutarı (${discountKurus}) ara toplamı (${subtotalKurus}) aşamaz.`,
    );
  }

  return {
    subtotalKurus,
    discountKurus,
    totalKurus: subtotalKurus - discountKurus,
  };
}

export interface PaymentBalanceInput {
  type: PaymentType;
  amountKurus: number;
}

export interface OrderBalance {
  paidKurus: number;
  refundedKurus: number;
  netPaidKurus: number;
  remainingKurus: number;
  isSettled: boolean;
}

/**
 * Calculates paid, refunded, net paid, and remaining balance for an order.
 */
export function calculateOrderBalance(
  totalKurus: number,
  payments: ReadonlyArray<PaymentBalanceInput>,
): OrderBalance {
  assertNonNegativeIntKurus(totalKurus, 'totalKurus');

  let paidKurus = 0;
  let refundedKurus = 0;

  for (const payment of payments) {
    const amount = assertPositiveInt(payment.amountKurus, 'payment.amountKurus');
    if (payment.type === 'payment') {
      paidKurus += amount;
    } else {
      refundedKurus += amount;
    }
  }

  const netPaidKurus = paidKurus - refundedKurus;
  const remainingKurus = totalKurus - netPaidKurus;

  return {
    paidKurus,
    refundedKurus,
    netPaidKurus,
    remainingKurus,
    isSettled: remainingKurus === 0,
  };
}

export interface SplitOrderItemInput {
  id: string;
  unitPriceKurus: number;
  quantity: number;
  paidQuantity: number;
  status: OrderItemStatus;
}

export interface SplitItemSelection {
  orderItemId: string;
  quantity: number;
}

export interface ComputedSplitPaymentItem {
  orderItemId: string;
  quantity: number;
  amountKurus: number;
}

export interface SplitPaymentResult {
  items: ComputedSplitPaymentItem[];
  totalAmountKurus: number;
}

/**
 * Validates and computes an item-based split payment against unpaid active items
 * and ensures the total does not exceed the remaining order balance.
 */
export function calculateItemSplitPayment(
  orderItems: ReadonlyArray<SplitOrderItemInput>,
  selections: ReadonlyArray<SplitItemSelection>,
  remainingOrderKurus: number,
): SplitPaymentResult {
  assertNonNegativeIntKurus(remainingOrderKurus, 'remainingOrderKurus');

  if (selections.length === 0) {
    throw new Error('Ürün bazlı ödeme için en az bir kalem seçilmelidir.');
  }

  const itemMap = new Map<string, SplitOrderItemInput>();
  for (const item of orderItems) {
    itemMap.set(item.id, item);
  }

  // Merge duplicate orderItemId selections so combined quantity is validated properly.
  const mergedSelections = new Map<string, number>();
  for (const selection of selections) {
    const qty = assertPositiveInt(selection.quantity, 'selection.quantity');
    mergedSelections.set(
      selection.orderItemId,
      (mergedSelections.get(selection.orderItemId) ?? 0) + qty,
    );
  }

  const computedItems: ComputedSplitPaymentItem[] = [];
  let totalAmountKurus = 0;

  for (const [orderItemId, requestedQty] of mergedSelections.entries()) {
    const item = itemMap.get(orderItemId);
    if (!item) {
      throw new Error(`Adisyonda bulunmayan kalem seçildi: ${orderItemId}`);
    }

    if (item.status !== 'active') {
      throw new Error(
        `Yalnızca aktif kalemler ödenebilir (${orderItemId}, durum: ${item.status}).`,
      );
    }

    const unitPrice = assertNonNegativeIntKurus(item.unitPriceKurus, 'unitPriceKurus');
    const totalQty = assertPositiveInt(item.quantity, 'item.quantity');
    const paidQty = assertNonNegativeIntKurus(item.paidQuantity, 'item.paidQuantity');
    const unpaidQty = totalQty - paidQty;

    if (requestedQty > unpaidQty) {
      throw new Error(
        `Kalem (${orderItemId}) için istenen miktar (${requestedQty}) ödenmemiş miktarı (${unpaidQty}) aşıyor.`,
      );
    }

    const amountKurus = unitPrice * requestedQty;
    totalAmountKurus += amountKurus;

    computedItems.push({
      orderItemId,
      quantity: requestedQty,
      amountKurus,
    });
  }

  if (totalAmountKurus > remainingOrderKurus) {
    throw new Error(
      `Seçilen ürünlerin toplamı (${totalAmountKurus}) kalan adisyon bakiyesini (${remainingOrderKurus}) aşıyor.`,
    );
  }

  return {
    items: computedItems,
    totalAmountKurus,
  };
}

/**
 * Validates an amount-based payment against remaining order balance.
 */
export function validateAmountPayment(
  amountKurus: number,
  remainingOrderKurus: number,
): number {
  assertPositiveInt(amountKurus, 'amountKurus');
  assertNonNegativeIntKurus(remainingOrderKurus, 'remainingOrderKurus');

  if (amountKurus > remainingOrderKurus) {
    throw new Error(
      `Ödeme tutarı (${amountKurus}) kalan adisyon tutarını (${remainingOrderKurus}) aşamaz.`,
    );
  }

  return amountKurus;
}

/**
 * Validates a refund amount against net paid amount.
 */
export function validateRefundAmount(
  refundKurus: number,
  netPaidKurus: number,
): number {
  assertPositiveInt(refundKurus, 'refundKurus');
  assertNonNegativeIntKurus(netPaidKurus, 'netPaidKurus');

  if (refundKurus > netPaidKurus) {
    throw new Error(
      `İade tutarı (${refundKurus}) net ödenen tutarı (${netPaidKurus}) aşamaz.`,
    );
  }

  return refundKurus;
}
