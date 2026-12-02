import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatKurus } from '../lib/format';
import { StatusBadge } from './StatusBadge';

interface ProductOptionsEditorProps {
  token: string;
  productId: string;
  onNotice: (tone: 'ok' | 'error', text: string) => void;
}

export function ProductOptionsEditor({
  token,
  productId,
  onNotice,
}: ProductOptionsEditorProps) {
  const queryClient = useQueryClient();
  const [groupName, setGroupName] = useState('Ekstralar');
  const [name, setName] = useState('');
  const [priceDeltaTL, setPriceDeltaTL] = useState('0');
  const [isRequired, setIsRequired] = useState(false);
  const [multiSelect, setMultiSelect] = useState(true);

  const optionsQuery = useQuery({
    queryKey: ['admin', 'product-options', productId],
    queryFn: () => api.admin.listProductOptions(token, productId),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({
      queryKey: ['admin', 'product-options', productId],
    });
    void queryClient.invalidateQueries({ queryKey: ['catalog'] });
  };

  const createMut = useMutation({
    mutationFn: () => {
      const parsed = Number(priceDeltaTL.trim().replace(',', '.'));
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error('Geçersiz ek fiyat.');
      }
      return api.admin.createProductOption(token, productId, {
        groupName: groupName.trim(),
        name: name.trim(),
        priceDeltaKurus: Math.round(parsed * 100),
        isRequired,
        maxSelect: multiSelect ? 0 : 1,
      });
    },
    onSuccess: () => {
      setName('');
      setPriceDeltaTL('0');
      onNotice('ok', 'Ürün opsiyonu eklendi.');
      invalidate();
    },
    onError: (err) => {
      onNotice('error', err instanceof ApiError ? err.message : 'Opsiyon eklenemedi.');
    },
  });

  const deleteMut = useMutation({
    mutationFn: (optionId: string) => api.admin.deleteProductOption(token, optionId),
    onSuccess: () => {
      onNotice('ok', 'Opsiyon silindi.');
      invalidate();
    },
    onError: (err) => {
      onNotice('error', err instanceof ApiError ? err.message : 'Opsiyon silinemedi.');
    },
  });

  const options = optionsQuery.data?.options ?? [];

  return (
    <div className="mt-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-muted)]/60 p-3 space-y-3">
      <div className="text-xs font-bold text-[var(--color-text)]">
        Ürün Opsiyonları & Ekstralar ({options.length})
      </div>

      {options.length > 0 && (
        <div className="space-y-1.5">
          {options.map((opt) => (
            <div
              key={opt.id}
              className="flex items-center justify-between gap-2 rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)] px-2.5 py-1.5 text-xs"
            >
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <StatusBadge tone="neutral">{opt.groupName}</StatusBadge>
                <span className="font-semibold">{opt.name}</span>
                <span className="text-[var(--color-primary-hover)] font-bold">
                  {opt.priceDeltaKurus > 0 ? `+${formatKurus(opt.priceDeltaKurus)}` : 'Ücretsiz'}
                </span>
                {opt.isRequired && <StatusBadge tone="danger">Zorunlu</StatusBadge>}
                <span className="text-[11px] text-[var(--color-text-muted)]">
                  ({opt.maxSelect === 1 ? 'Tek seçim' : 'Çoklu'})
                </span>
              </div>
              <button
                type="button"
                disabled={deleteMut.isPending}
                onClick={() => deleteMut.mutate(opt.id)}
                className="rounded-lg p-1 text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
                title="Sil"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (groupName.trim() && name.trim()) {
            createMut.mutate();
          }
        }}
        className="grid grid-cols-1 sm:grid-cols-12 gap-2"
      >
        <input
          type="text"
          required
          value={groupName}
          onChange={(e) => setGroupName(e.target.value)}
          placeholder="Grup (örn: Süt, Ekstralar)"
          className="sm:col-span-3 rounded-lg border border-[var(--color-border)] bg-white px-2.5 py-1.5 text-xs"
        />
        <input
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Seçenek (örn: Yulaf Sütü)"
          className="sm:col-span-4 rounded-lg border border-[var(--color-border)] bg-white px-2.5 py-1.5 text-xs"
        />
        <input
          type="text"
          inputMode="decimal"
          value={priceDeltaTL}
          onChange={(e) => setPriceDeltaTL(e.target.value)}
          placeholder="+TL (0)"
          className="sm:col-span-2 rounded-lg border border-[var(--color-border)] bg-white px-2.5 py-1.5 text-xs"
        />
        <button
          type="submit"
          disabled={createMut.isPending}
          className="sm:col-span-3 inline-flex items-center justify-center gap-1 rounded-lg bg-[var(--color-primary)] px-2.5 py-1.5 text-xs font-bold text-white"
        >
          <Plus className="w-3.5 h-3.5" />
          Ekle
        </button>

        <div className="sm:col-span-12 flex flex-wrap items-center gap-4 pt-0.5 text-xs text-[var(--color-text-muted)]">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={isRequired}
              onChange={(e) => setIsRequired(e.target.checked)}
            />
            Seçim zorunlu
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={multiSelect}
              onChange={(e) => setMultiSelect(e.target.checked)}
            />
            Birden fazla seçilebilsin (Ekstra gibi)
          </label>
        </div>
      </form>
    </div>
  );
}
