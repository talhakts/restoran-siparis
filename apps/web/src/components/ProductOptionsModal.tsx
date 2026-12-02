import { useMemo, useState } from 'react';
import { Check, Minus, Plus, X } from 'lucide-react';
import type { ProductItem, ProductOptionItem } from '../lib/api';
import { formatKurus } from '../lib/format';

interface ProductOptionsModalProps {
  product: ProductItem;
  onClose: () => void;
  onConfirm: (payload: {
    product: ProductItem;
    quantity: number;
    note: string;
    selectedOptions: ProductOptionItem[];
  }) => void;
}

export function ProductOptionsModal({
  product,
  onClose,
  onConfirm,
}: ProductOptionsModalProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');

  const groups = useMemo(() => {
    const map = new Map<
      string,
      {
        groupName: string;
        isRequired: boolean;
        maxSelect: number;
        options: ProductOptionItem[];
      }
    >();
    for (const opt of product.options ?? []) {
      const existing = map.get(opt.groupName);
      if (!existing) {
        map.set(opt.groupName, {
          groupName: opt.groupName,
          isRequired: opt.isRequired,
          maxSelect: opt.maxSelect,
          options: [opt],
        });
      } else {
        existing.isRequired = existing.isRequired || opt.isRequired;
        existing.maxSelect =
          existing.maxSelect === 0 || opt.maxSelect === 0
            ? 0
            : Math.max(existing.maxSelect, opt.maxSelect);
        existing.options.push(opt);
      }
    }
    return [...map.values()];
  }, [product.options]);

  const toggleOption = (
    group: { groupName: string; isRequired: boolean; maxSelect: number; options: ProductOptionItem[] },
    opt: ProductOptionItem,
  ) => {
    setSelectedIds((prev) => {
      const isSelected = prev.includes(opt.id);
      if (group.maxSelect === 1) {
        const otherGroupIds = new Set(group.options.map((o) => o.id));
        const withoutGroup = prev.filter((id) => !otherGroupIds.has(id));
        if (isSelected && !group.isRequired) {
          return withoutGroup;
        }
        return [...withoutGroup, opt.id];
      }
      if (isSelected) {
        return prev.filter((id) => id !== opt.id);
      }
      if (group.maxSelect > 0) {
        const groupIds = new Set(group.options.map((o) => o.id));
        const currentCount = prev.filter((id) => groupIds.has(id)).length;
        if (currentCount >= group.maxSelect) {
          return prev;
        }
      }
      return [...prev, opt.id];
    });
  };

  const selectedOptions = useMemo(
    () => (product.options ?? []).filter((o) => selectedIds.includes(o.id)),
    [product.options, selectedIds],
  );

  const missingRequiredGroup = useMemo(() => {
    for (const g of groups) {
      if (!g.isRequired) continue;
      const hasOne = g.options.some((o) => selectedIds.includes(o.id));
      if (!hasOne) return g.groupName;
    }
    return null;
  }, [groups, selectedIds]);

  const unitPriceKurus =
    product.priceKurus +
    selectedOptions.reduce((sum, o) => sum + o.priceDeltaKurus, 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (missingRequiredGroup) return;
    onConfirm({
      product,
      quantity,
      note: note.trim(),
      selectedOptions,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-[var(--color-surface)] shadow-xl max-h-[88vh] flex flex-col">
        <div className="flex items-center justify-between border-b border-[var(--color-border)] px-5 py-4">
          <div>
            <h2 className="text-base font-bold">{product.name}</h2>
            <p className="text-xs text-[var(--color-text-muted)]">
              Temel fiyat: {formatKurus(product.priceKurus)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {groups.map((group) => (
            <div key={group.groupName} className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wide text-[var(--color-text)]">
                  {group.groupName}
                </span>
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                    group.isRequired
                      ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
                      : 'bg-[var(--color-surface-muted)] text-[var(--color-text-muted)]'
                  }`}
                >
                  {group.isRequired ? 'Zorunlu' : 'İsteğe bağlı'} ·{' '}
                  {group.maxSelect === 1 ? 'Tek seçim' : 'Çoklu seçim'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {group.options.map((opt) => {
                  const active = selectedIds.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => toggleOption(group, opt)}
                      className={`rounded-xl border px-3 py-2.5 text-left transition-colors flex items-center justify-between gap-2 ${
                        active
                          ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary-hover)]'
                          : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:border-slate-300'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{opt.name}</div>
                        <div className="text-[11px] text-[var(--color-text-muted)]">
                          {opt.priceDeltaKurus > 0
                            ? `+${formatKurus(opt.priceDeltaKurus)}`
                            : 'Ücretsiz'}
                        </div>
                      </div>
                      {active && <Check className="w-4 h-4 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)] mb-1">
              Not (Opsiyonel)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Örn: ekstra sıcak, buzsuz..."
              className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm"
            />
          </div>

          <div className="flex items-center justify-between rounded-xl bg-[var(--color-surface-muted)] px-3.5 py-2.5">
            <span className="text-xs font-semibold text-[var(--color-text-muted)]">
              Adet
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                className="w-8 h-8 rounded-lg border border-[var(--color-border)] bg-white flex items-center justify-center"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="w-6 text-center font-bold text-sm">{quantity}</span>
              <button
                type="button"
                onClick={() => setQuantity((q) => q + 1)}
                className="w-8 h-8 rounded-lg border border-[var(--color-border)] bg-white flex items-center justify-center"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          {missingRequiredGroup && (
            <p className="text-xs font-medium text-[var(--color-danger)]">
              Devam etmek için "{missingRequiredGroup}" seçimi yapmalısınız.
            </p>
          )}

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
              disabled={Boolean(missingRequiredGroup)}
              className="flex-[2] rounded-xl bg-[var(--color-primary)] py-3 text-sm font-bold text-white disabled:opacity-50"
            >
              Sepete Ekle · {formatKurus(unitPriceKurus * quantity)}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
