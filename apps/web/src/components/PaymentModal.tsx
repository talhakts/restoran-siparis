import { useMemo, useState } from 'react';
import { PAYMENT_METHODS, type PaymentMethod } from '@restoran/shared';
import { Minus, Plus, X } from 'lucide-react';
import type { OrderDetailDto } from '../lib/api';
import { formatKurus, PAYMENT_METHOD_LABELS } from '../lib/format';

interface PaymentModalProps {
  order: OrderDetailDto;
  canRefund: boolean;
  isSubmitting: boolean;
  error: string | null;
  onClose: () => void;
  onPayAmount: (method: PaymentMethod, amountKurus: number) => void;
  onPayItems: (
    method: PaymentMethod,
    items: Array<{ orderItemId: string; quantity: number }>,
  ) => void;
  onRefund: (method: PaymentMethod, amountKurus: number, reason: string) => void;
}

type ModalTab = 'amount' | 'items' | 'refund';

export function PaymentModal({
  order,
  canRefund,
  isSubmitting,
  error,
  onClose,
  onPayAmount,
  onPayItems,
  onRefund,
}: PaymentModalProps) {
  const isOpenOrder = order.status === 'open';
  const [tab, setTab] = useState<ModalTab>(isOpenOrder ? 'amount' : 'refund');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [amountInput, setAmountInput] = useState<string>(
    (order.balance.remainingKurus / 100).toFixed(2).replace('.', ','),
  );
  const [refundInput, setRefundInput] = useState<string>('');
  const [refundReason, setRefundReason] = useState<string>('');
  const [selectedQty, setSelectedQty] = useState<Record<string, number>>({});

  const payableItems = useMemo(
    () =>
      order.items.filter(
        (item) => item.status === 'active' && item.quantity > item.paidQuantity,
      ),
    [order.items],
  );

  const selectedItemsTotalKurus = useMemo(() => {
    let sum = 0;
    for (const item of payableItems) {
      const qty = selectedQty[item.id] ?? 0;
      sum += qty * item.unitPriceKurus;
    }
    return sum;
  }, [payableItems, selectedQty]);

  const parseTLToKurus = (raw: string): number => {
    const normalized = raw.trim().replace(',', '.');
    const num = Number(normalized);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num * 100);
  };

  const adjustItemQty = (itemId: string, delta: number, maxQty: number) => {
    setSelectedQty((prev) => {
      const current = prev[itemId] ?? 0;
      const next = Math.max(0, Math.min(maxQty, current + delta));
      return { ...prev, [itemId]: next };
    });
  };

  const handleSubmit = () => {
    if (tab === 'amount') {
      const kurus = parseTLToKurus(amountInput);
      if (kurus > 0) {
        onPayAmount(method, kurus);
      }
      return;
    }

    if (tab === 'items') {
      const selections = Object.entries(selectedQty)
        .filter(([, qty]) => qty > 0)
        .map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
      if (selections.length > 0) {
        onPayItems(method, selections);
      }
      return;
    }

    const kurus = parseTLToKurus(refundInput);
    if (kurus > 0 && refundReason.trim().length >= 2) {
      onRefund(method, kurus, refundReason.trim());
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-[var(--color-surface)] shadow-xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--color-border)] px-5 py-4">
          <div>
            <h2 className="text-lg font-bold">
              {tab === 'refund' ? 'İade Kaydı' : 'Ödeme Al'} — Adisyon #{order.orderNo}
            </h2>
            <p className="text-xs text-[var(--color-text-muted)]">
              Toplam: {formatKurus(order.totalKurus)} · Ödenen:{' '}
              {formatKurus(order.balance.netPaidKurus)} · Kalan:{' '}
              <strong className="text-[var(--color-text)]">
                {formatKurus(order.balance.remainingKurus)}
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode tabs */}
        <div className="flex gap-1.5 border-b border-[var(--color-border)] px-5 py-3">
          {isOpenOrder && (
            <>
              <button
                type="button"
                onClick={() => setTab('amount')}
                className={`flex-1 rounded-xl py-2 text-sm font-semibold transition-colors ${
                  tab === 'amount'
                    ? 'bg-[var(--color-primary)] text-white'
                    : 'bg-[var(--color-surface-muted)] text-[var(--color-text-muted)]'
                }`}
              >
                Tutara Göre
              </button>
              <button
                type="button"
                onClick={() => setTab('items')}
                className={`flex-1 rounded-xl py-2 text-sm font-semibold transition-colors ${
                  tab === 'items'
                    ? 'bg-[var(--color-primary)] text-white'
                    : 'bg-[var(--color-surface-muted)] text-[var(--color-text-muted)]'
                }`}
              >
                Ürün Seçerek
              </button>
            </>
          )}
          {canRefund && order.balance.netPaidKurus > 0 && (
            <button
              type="button"
              onClick={() => setTab('refund')}
              className={`flex-1 rounded-xl py-2 text-sm font-semibold transition-colors ${
                tab === 'refund'
                  ? 'bg-[var(--color-danger)] text-white'
                  : 'bg-[var(--color-surface-muted)] text-[var(--color-text-muted)]'
              }`}
            >
              İade
            </button>
          )}
        </div>

        {/* Body */}
        <div className="overflow-y-auto px-5 py-4 space-y-4">
          {/* Payment method selector */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)] mb-2">
              Ödeme Türü
            </label>
            <div className="grid grid-cols-2 gap-2">
              {PAYMENT_METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={`rounded-xl border py-2.5 px-3 text-sm font-semibold transition-colors ${
                    method === m
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary-hover)]'
                      : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]'
                  }`}
                >
                  {PAYMENT_METHOD_LABELS[m]}
                </button>
              ))}
            </div>
          </div>

          {tab === 'amount' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
                  Tutar (TL)
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setAmountInput(
                      (order.balance.remainingKurus / 100)
                        .toFixed(2)
                        .replace('.', ','),
                    )
                  }
                  className="text-xs font-semibold text-[var(--color-primary)] hover:underline"
                >
                  Kalanın Tamamı ({formatKurus(order.balance.remainingKurus)})
                </button>
              </div>
              <input
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="Örn: 150,00"
                className="w-full rounded-xl border border-[var(--color-border)] px-4 py-3 text-xl font-bold focus:outline-none focus:border-[var(--color-primary)]"
              />
            </div>
          )}

          {tab === 'items' && (
            <div className="space-y-2">
              <p className="text-xs text-[var(--color-text-muted)]">
                Ödenecek ürün adetlerini seçin:
              </p>
              {payableItems.length === 0 ? (
                <p className="text-sm text-[var(--color-text-muted)] py-4 text-center">
                  Ödenmemiş ürün kalemi kalmadı.
                </p>
              ) : (
                payableItems.map((item) => {
                  const unpaidQty = item.quantity - item.paidQuantity;
                  const chosen = selectedQty[item.id] ?? 0;
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between rounded-xl border border-[var(--color-border)] px-3 py-2.5"
                    >
                      <div>
                        <div className="font-semibold text-sm">
                          {item.productNameSnapshot}
                        </div>
                        <div className="text-xs text-[var(--color-text-muted)]">
                          Birim: {formatKurus(item.unitPriceKurus)} · Kalan adet:{' '}
                          {unpaidQty}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={chosen <= 0}
                          onClick={() => adjustItemQty(item.id, -1, unpaidQty)}
                          className="w-9 h-9 rounded-lg border border-[var(--color-border)] flex items-center justify-center"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <span className="w-6 text-center font-bold">{chosen}</span>
                        <button
                          type="button"
                          disabled={chosen >= unpaidQty}
                          onClick={() => adjustItemQty(item.id, 1, unpaidQty)}
                          className="w-9 h-9 rounded-lg border border-[var(--color-border)] flex items-center justify-center"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}

              <div className="rounded-xl bg-[var(--color-surface-muted)] p-3 flex items-center justify-between text-sm">
                <span className="text-[var(--color-text-muted)]">Seçilen Toplam</span>
                <strong className="text-base">
                  {formatKurus(selectedItemsTotalKurus)}
                </strong>
              </div>
            </div>
          )}

          {tab === 'refund' && (
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
                    İade Tutarı (TL)
                  </label>
                  <span className="text-xs text-[var(--color-text-muted)]">
                    En fazla: {formatKurus(order.balance.netPaidKurus)}
                  </span>
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  value={refundInput}
                  onChange={(e) => setRefundInput(e.target.value)}
                  placeholder="Örn: 50,00"
                  className="w-full rounded-xl border border-[var(--color-border)] px-4 py-3 text-lg font-bold focus:outline-none focus:border-[var(--color-danger)]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)] mb-1">
                  İade Sebebi (Zorunlu)
                </label>
                <input
                  type="text"
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="Örn: Yanlış çekim düzeltmesi"
                  className="w-full rounded-xl border border-[var(--color-border)] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[var(--color-danger)]"
                />
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-[var(--color-danger-soft)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-danger)]">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-[var(--color-border)] px-5 py-4 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-[var(--color-border)] py-3 text-sm font-semibold text-[var(--color-text-muted)]"
          >
            Vazgeç
          </button>
          <button
            type="button"
            disabled={
              isSubmitting ||
              (tab === 'amount' && parseTLToKurus(amountInput) <= 0) ||
              (tab === 'items' && selectedItemsTotalKurus <= 0) ||
              (tab === 'refund' &&
                (parseTLToKurus(refundInput) <= 0 || refundReason.trim().length < 2))
            }
            onClick={handleSubmit}
            className={`flex-[2] rounded-xl py-3 text-sm font-bold text-white ${
              tab === 'refund'
                ? 'bg-[var(--color-danger)]'
                : 'bg-[var(--color-success)]'
            }`}
          >
            {isSubmitting
              ? 'İşleniyor...'
              : tab === 'refund'
                ? 'İadeyi Kaydet'
                : tab === 'items'
                  ? `Seçilenleri Öde (${formatKurus(selectedItemsTotalKurus)})`
                  : 'Ödemeyi Kaydet'}
          </button>
        </div>
      </div>
    </div>
  );
}
