import { useState } from 'react';
import { ArrowRightLeft, X } from 'lucide-react';
import type { TableWithOrder } from '../lib/api';

export type OrderActionModalState =
  | { kind: 'cancel_item'; itemId: string; itemName: string }
  | { kind: 'comp_item'; itemId: string; itemName: string }
  | { kind: 'discount'; currentDiscountKurus: number }
  | { kind: 'cancel_order' }
  | { kind: 'transfer_table'; currentTableId: string; emptyTables: TableWithOrder[] };

interface ActionModalProps {
  state: OrderActionModalState;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirmCancelItem: (itemId: string, reason: string) => void;
  onConfirmCompItem: (itemId: string, reason?: string) => void;
  onConfirmDiscount: (discountKurus: number, reason: string) => void;
  onConfirmCancelOrder: (reason: string) => void;
  onConfirmTransferTable: (targetTableId: string) => void;
}

const CANCEL_ITEM_PRESETS = [
  'Müşteri vazgeçti',
  'Yanlış girildi',
  'Ürün tükendi',
  'Geç kaldı',
];

const COMP_PRESETS = ['İşletme ikramı', 'Müşteri memnuniyeti'];

const DISCOUNT_PRESETS = ['Müdavim indirimi', 'Personel indirimi', 'Yönetici indirimi'];

const CANCEL_ORDER_PRESETS = ['Masa boşaltıldı', 'Yanlış açıldı', 'Müşteri vazgeçti'];

export function ActionModal({
  state,
  isSubmitting,
  onClose,
  onConfirmCancelItem,
  onConfirmCompItem,
  onConfirmDiscount,
  onConfirmCancelOrder,
  onConfirmTransferTable,
}: ActionModalProps) {
  const [reason, setReason] = useState('');
  const [discountTL, setDiscountTL] = useState(
    state.kind === 'discount'
      ? (state.currentDiscountKurus / 100).toFixed(2).replace('.', ',')
      : '',
  );

  const title =
    state.kind === 'cancel_item'
      ? `Ürün İptal: ${state.itemName}`
      : state.kind === 'comp_item'
        ? `İkram: ${state.itemName}`
        : state.kind === 'discount'
          ? 'İndirim Uygula'
          : state.kind === 'cancel_order'
            ? 'Adisyonu İptal Et'
            : 'Masa Taşı';

  const presets =
    state.kind === 'cancel_item'
      ? CANCEL_ITEM_PRESETS
      : state.kind === 'comp_item'
        ? COMP_PRESETS
        : state.kind === 'discount'
          ? DISCOUNT_PRESETS
          : state.kind === 'cancel_order'
            ? CANCEL_ORDER_PRESETS
            : [];

  const parseDiscountKurus = () => {
    const num = Number(discountTL.trim().replace(',', '.'));
    if (!Number.isFinite(num) || num < 0) return -1;
    return Math.round(num * 100);
  };

  const canSubmit = () => {
    if (isSubmitting) return false;
    if (state.kind === 'comp_item') return true;
    if (state.kind === 'discount') {
      return parseDiscountKurus() >= 0 && reason.trim().length >= 2;
    }
    return reason.trim().length >= 2;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit()) return;

    if (state.kind === 'cancel_item') {
      onConfirmCancelItem(state.itemId, reason.trim());
    } else if (state.kind === 'comp_item') {
      onConfirmCompItem(state.itemId, reason.trim() || undefined);
    } else if (state.kind === 'discount') {
      onConfirmDiscount(parseDiscountKurus(), reason.trim());
    } else if (state.kind === 'cancel_order') {
      onConfirmCancelOrder(reason.trim());
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-[var(--color-surface)] shadow-xl max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between border-b border-[var(--color-border)] px-5 py-4">
          <h2 className="text-base font-bold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {state.kind === 'transfer_table' ? (
          <div className="p-5 overflow-y-auto space-y-3">
            <p className="text-xs text-[var(--color-text-muted)]">
              Adisyonu taşımak istediğiniz boş masayı seçin:
            </p>
            {state.emptyTables.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--color-text-muted)]">
                Şu anda boş masa bulunmuyor.
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2.5">
                {state.emptyTables.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => onConfirmTransferTable(t.id)}
                    className="rounded-xl border border-[var(--color-border)] py-3.5 px-2 text-center font-bold text-sm hover:border-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]/50 active:scale-95 transition-all flex flex-col items-center gap-1"
                  >
                    <ArrowRightLeft className="w-4 h-4 text-[var(--color-primary)]" />
                    <span>{t.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
            {state.kind === 'discount' && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)] mb-1">
                  İndirim Tutarı (TL)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={discountTL}
                  onChange={(e) => setDiscountTL(e.target.value)}
                  placeholder="Örn: 20,00"
                  className="w-full rounded-xl border border-[var(--color-border)] px-3.5 py-2.5 text-lg font-bold"
                />
              </div>
            )}

            {presets.length > 0 && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)] mb-2">
                  Hızlı Seçim
                </label>
                <div className="flex flex-wrap gap-2">
                  {presets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setReason(preset)}
                      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        reason === preset
                          ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary-hover)]'
                          : 'border-[var(--color-border)] bg-[var(--color-surface-muted)] text-[var(--color-text)]'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)] mb-1">
                {state.kind === 'comp_item' ? 'Not (Opsiyonel)' : 'Sebep (Zorunlu)'}
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Sebep yazın..."
                className="w-full rounded-xl border border-[var(--color-border)] px-3.5 py-2.5 text-sm"
              />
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
                disabled={!canSubmit()}
                className={`flex-[2] rounded-xl py-3 text-sm font-bold text-white ${
                  state.kind === 'cancel_item' || state.kind === 'cancel_order'
                    ? 'bg-[var(--color-danger)]'
                    : 'bg-[var(--color-primary)]'
                }`}
              >
                {isSubmitting ? 'İşleniyor...' : 'Onayla'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
