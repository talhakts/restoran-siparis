import { describe, expect, it } from 'vitest';
import {
  assertNonNegativeIntKurus,
  assertPositiveInt,
  calculateItemSplitPayment,
  calculateOrderBalance,
  calculateOrderTotals,
  validateAmountPayment,
  validateRefundAmount,
} from './calculations.js';

describe('kurus and integer assertions', () => {
  it('rejects decimal and negative kurus values', () => {
    expect(() => assertNonNegativeIntKurus(12.5)).toThrow();
    expect(() => assertNonNegativeIntKurus(-100)).toThrow();
    expect(() => assertNonNegativeIntKurus(Number.NaN)).toThrow();
    expect(assertNonNegativeIntKurus(0)).toBe(0);
    expect(assertNonNegativeIntKurus(1500)).toBe(1500);
  });

  it('rejects zero, negative, and decimal positive ints', () => {
    expect(() => assertPositiveInt(0)).toThrow();
    expect(() => assertPositiveInt(-1)).toThrow();
    expect(() => assertPositiveInt(1.5)).toThrow();
    expect(assertPositiveInt(3)).toBe(3);
  });
});

describe('calculateOrderTotals', () => {
  it('returns zero totals for an empty order', () => {
    expect(calculateOrderTotals([])).toEqual({
      subtotalKurus: 0,
      discountKurus: 0,
      totalKurus: 0,
    });
  });

  it('includes only active items and ignores cancelled and complimentary items', () => {
    const totals = calculateOrderTotals(
      [
        { unitPriceKurus: 9500, quantity: 2, status: 'active' }, // 19000
        { unitPriceKurus: 12000, quantity: 1, status: 'cancelled' }, // 0
        { unitPriceKurus: 5500, quantity: 2, status: 'complimentary' }, // 0
        { unitPriceKurus: 4000, quantity: 1, status: 'active' }, // 4000
      ],
      3000,
    );

    expect(totals).toEqual({
      subtotalKurus: 23000,
      discountKurus: 3000,
      totalKurus: 20000,
    });
  });

  it('throws when discount exceeds subtotal', () => {
    expect(() =>
      calculateOrderTotals(
        [{ unitPriceKurus: 5000, quantity: 1, status: 'active' }],
        5001,
      ),
    ).toThrow();
  });

  it('rejects decimal discount or item values', () => {
    expect(() =>
      calculateOrderTotals(
        [{ unitPriceKurus: 5000, quantity: 1, status: 'active' }],
        10.5,
      ),
    ).toThrow();
    expect(() =>
      calculateOrderTotals(
        [{ unitPriceKurus: 50.5, quantity: 1, status: 'active' }],
        0,
      ),
    ).toThrow();
  });
});

describe('calculateOrderBalance and amount payments/refunds', () => {
  it('tracks partial payments and settlement', () => {
    const partial = calculateOrderBalance(25000, [
      { type: 'payment', amountKurus: 10000 },
    ]);
    expect(partial).toEqual({
      paidKurus: 10000,
      refundedKurus: 0,
      netPaidKurus: 10000,
      remainingKurus: 15000,
      isSettled: false,
    });

    expect(validateAmountPayment(15000, partial.remainingKurus)).toBe(15000);
    expect(() => validateAmountPayment(15001, partial.remainingKurus)).toThrow();

    const settled = calculateOrderBalance(25000, [
      { type: 'payment', amountKurus: 10000 },
      { type: 'payment', amountKurus: 15000 },
    ]);
    expect(settled.remainingKurus).toBe(0);
    expect(settled.isSettled).toBe(true);
  });

  it('updates remaining balance after refund and prevents over-refunding', () => {
    const afterRefund = calculateOrderBalance(20000, [
      { type: 'payment', amountKurus: 20000 },
      { type: 'refund', amountKurus: 5000 },
    ]);

    expect(afterRefund).toEqual({
      paidKurus: 20000,
      refundedKurus: 5000,
      netPaidKurus: 15000,
      remainingKurus: 5000,
      isSettled: false,
    });

    expect(validateRefundAmount(15000, afterRefund.netPaidKurus)).toBe(15000);
    expect(() => validateRefundAmount(15001, afterRefund.netPaidKurus)).toThrow();
  });
});

describe('calculateItemSplitPayment', () => {
  const orderItems = [
    {
      id: 'item-1',
      unitPriceKurus: 9500,
      quantity: 3,
      paidQuantity: 0,
      status: 'active' as const,
    },
    {
      id: 'item-2',
      unitPriceKurus: 14500,
      quantity: 1,
      paidQuantity: 0,
      status: 'active' as const,
    },
    {
      id: 'item-3',
      unitPriceKurus: 5000,
      quantity: 1,
      paidQuantity: 0,
      status: 'cancelled' as const,
    },
  ];

  it('computes split payment for partial quantities across multiple payments', () => {
    const firstSplit = calculateItemSplitPayment(
      orderItems,
      [{ orderItemId: 'item-1', quantity: 2 }],
      43000,
    );

    expect(firstSplit).toEqual({
      items: [{ orderItemId: 'item-1', quantity: 2, amountKurus: 19000 }],
      totalAmountKurus: 19000,
    });

    const updatedItems = orderItems.map((item) =>
      item.id === 'item-1' ? { ...item, paidQuantity: 2 } : item,
    );

    const secondSplit = calculateItemSplitPayment(
      updatedItems,
      [
        { orderItemId: 'item-1', quantity: 1 },
        { orderItemId: 'item-2', quantity: 1 },
      ],
      24000,
    );

    expect(secondSplit).toEqual({
      items: [
        { orderItemId: 'item-1', quantity: 1, amountKurus: 9500 },
        { orderItemId: 'item-2', quantity: 1, amountKurus: 14500 },
      ],
      totalAmountKurus: 24000,
    });
  });

  it('merges duplicate item selections and prevents paying more than unpaid quantity', () => {
    expect(() =>
      calculateItemSplitPayment(
        orderItems,
        [
          { orderItemId: 'item-1', quantity: 2 },
          { orderItemId: 'item-1', quantity: 2 },
        ],
        43000,
      ),
    ).toThrow();
  });

  it('rejects already paid items, cancelled items, and exceeding remaining order balance', () => {
    const fullyPaidItem = [
      {
        id: 'item-1',
        unitPriceKurus: 9500,
        quantity: 2,
        paidQuantity: 2,
        status: 'active' as const,
      },
    ];

    expect(() =>
      calculateItemSplitPayment(
        fullyPaidItem,
        [{ orderItemId: 'item-1', quantity: 1 }],
        10000,
      ),
    ).toThrow();

    expect(() =>
      calculateItemSplitPayment(
        orderItems,
        [{ orderItemId: 'item-3', quantity: 1 }],
        43000,
      ),
    ).toThrow();

    // Discounted order where remaining balance is lower than item unit prices sum
    expect(() =>
      calculateItemSplitPayment(
        orderItems,
        [{ orderItemId: 'item-2', quantity: 1 }],
        10000,
      ),
    ).toThrow();
  });
});
