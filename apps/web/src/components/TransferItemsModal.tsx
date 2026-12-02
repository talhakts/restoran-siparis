import { useMemo, useState } from 'react';
import { ArrowRightLeft, Minus, Plus, X } from 'lucide-react';
import type { OrderItemDto, TableWithOrder } from '../lib/api';
import { formatKurus } from '../lib/format';
import { StatusBadge } from './StatusBadge';

interface TransferItemsModalProps {
  currentTableId: string;
  items: OrderItemDto[];
  tables: TableWithOrder[];
  currentUserId: string;
  currentUserRole: 'admin' | 'cashier' | 'waiter';
  isSubmitting: boolean;
  onClose: () => void;
  onConfirm: (payload: {
    targetTableId: string;
    items: Array<{ orderItemId: string; quantity: number }>;
  }) => void;
}

export function TransferItemsModal({
  currentTableId,
  items,
  tables,
  currentUserId,
  currentUserRole,
  isSubmitting,
  onClose,
  onConfirm,
}: TransferItemsModalProps) {
  const transferableItems = useMemo(
    () => items.filter((i) => i.status === 'active' && i.paidQuantity === 0),
    [items],
  );

  const [selectedQty, setSelectedQty] = useState<Record<string, number>>({});
  const [targetTableId, setTargetTableId] = useState<string>('');

  const availableTables = useMemo(
    () =>
      tables.filter((t) => {
        if (t.id === currentTableId) return false;
        const lockedByOther =
          Boolean(t.activeLock && t.activeLock.userId !== currentUserId);
        if (lockedByOther && currentUserRole === 'waiter') return false;
        return true;
      }),
    [tables, currentTableId, currentUserId, currentUserRole],
  );

  const openTargets = useMemo(
    () => availableTables.filter((t) => Boolean(t.openOrder)),
    [availableTables],
  );
  const emptyTargets = useMemo(
    () => availableTables.filter((t) => !t.openOrder),
    [availableTables],
  );

  const selectedEntries = useMemo(
    () =>
      Object.entries(selectedQty)
        .filter(([, qty]) => qty > 0)
        .map(([orderItemId, quantity]) => ({ orderItemId, quantity })),
    [selectedQty],
  );

  const totalSelectedCount = selectedEntries.reduce((s, e) => s + e.quantity, 0);

  const adjustQty = (item: OrderItemDto, delta: number) => {
    setSelectedQty((prev) => {
      const next = Math.max(0, Math.min(item.quantity, (prev[item.id] ?? 0) + delta));
      return { ...prev, [item.id]: next };
    });
  };

  const selectAllItems = () => {
    const all: Record<string, number> = {};
    for (const item of transferableItems) {
      all[item.id] = item.quantity;
    }
    setSelectedQty(all);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetTableId || selectedEntries.length === 0 || isSubmitting) return;
    onConfirm({ targetTableId, items: selectedEntries });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-[var(--color-surface)] shadow-xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between border-b border-[var(--color-border)] px-5 py-4">
          <h2 className="text-base font-bold flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-[var(--color-primary)]" />
            Masadan Masaya Ürün Aktar
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {/* Step 1: Items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wide text-[var(--color-text-muted)]">
                1. Aktarılacak Ürünleri Seçin
              </span>
              {transferableItems.length > 0 && (
                <button
                  type="button"
                  onClick={selectAllItems}
                  className="text-xs font-semibold text-[var(--color-primary-hover)] hover:underline"
                >
                  Tümünü Seç
                </button>
              )}
            </div>

            {transferableItems.length === 0 ? (
              <p className="rounded-xl bg-[var(--color-surface-muted)] p-4 text-center text-xs text-[var(--color-text-muted)]">
                Aktarılabilecek ödenmemiş aktif ürün bulunmuyor.
              </p>
            ) : (
              <div className="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)]">
                {transferableItems.map((item) => {
                  const qty = selectedQty[item.id] ?? 0;
                  return (
                    <div
                      key={item.id}
                      className="px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">
                          {item.productNameSnapshot}
                        </div>
                        {item.modifiers && item.modifiers.length > 0 && (
                          <div className="text-[11px] text-[var(--color-primary-hover)] truncate">
                            + {item.modifiers.map((m) => m.name).join(', ')}
                          </div>
                        )}
                        <div className="text-xs text-[var(--color-text-muted)]">
                          Mevcut: {item.quantity} adet · {formatKurus(item.unitPriceKurus)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => adjustQty(item, -1)}
                          disabled={qty === 0}
                          className="w-8 h-8 rounded-lg border border-[var(--color-border)] bg-white flex items-center justify-center disabled:opacity-40"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <span className="w-6 text-center text-sm font-bold">{qty}</span>
                        <button
                          type="button"
                          onClick={() => adjustQty(item, 1)}
                          disabled={qty >= item.quantity}
                          className="w-8 h-8 rounded-lg border border-[var(--color-border)] bg-white flex items-center justify-center disabled:opacity-40"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Step 2: Target table */}
          <div className="space-y-2.5">
            <span className="block text-xs font-bold uppercase tracking-wide text-[var(--color-text-muted)]">
              2. Hedef Masayı Seçin
            </span>

            {openTargets.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--color-primary-hover)]">
                  Açık Masalar (mevcut adisyona eklenir)
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {openTargets.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTargetTableId(t.id)}
                      className={`rounded-xl border p-2.5 text-left transition-colors ${
                        targetTableId === t.id
                          ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)]'
                          : 'border-amber-200 bg-amber-50/40 hover:border-amber-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-sm">{t.name}</span>
                        <StatusBadge tone="primary">Dolu</StatusBadge>
                      </div>
                      <div className="mt-1 text-[11px] text-[var(--color-text-muted)]">
                        {formatKurus(t.openOrder!.totalKurus)}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {emptyTargets.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--color-text-muted)]">
                  Boş Masalar (yeni adisyon açılır)
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {emptyTargets.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTargetTableId(t.id)}
                      className={`rounded-xl border p-2.5 text-center font-bold text-sm transition-colors ${
                        targetTableId === t.id
                          ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary-hover)]'
                          : 'border-[var(--color-border)] bg-[var(--color-surface)] hover:border-slate-300'
                      }`}
                    >
                      {t.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl border border-[var(--color-border)] py-3 text-sm font-semibold text-[var(--color-text-muted)]"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              disabled={!targetTableId || selectedEntries.length === 0 || isSubmitting}
              className="flex-[2] rounded-xl bg-[var(--color-primary)] py-3 text-sm font-bold text-white disabled:opacity-50"
            >
              {isSubmitting
                ? 'Aktarılıyor...'
                : `Seçili Ürünleri Aktar (${totalSelectedCount})`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
