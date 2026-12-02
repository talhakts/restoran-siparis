import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Search, Unlock } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { api, ApiError } from '../lib/api';
import { formatKurus } from '../lib/format';

export function StockPage() {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(
    null,
  );

  const catalogQuery = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.getCatalog(token!),
    enabled: Boolean(token),
  });

  const toggleStockMut = useMutation({
    mutationFn: ({ productId, isOutOfStock }: { productId: string; isOutOfStock: boolean }) =>
      api.setProductStock(token!, productId, isOutOfStock),
    onSuccess: (res) => {
      setNotice({
        tone: 'ok',
        text: res.product.isOutOfStock
          ? `"${res.product.name}" tükendi olarak kilitlendi.`
          : `"${res.product.name}" tekrar satışa açıldı.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'products'] });
    },
    onError: (err) => {
      setNotice({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Stok durumu güncellenemedi.',
      });
    },
  });

  const catalog = catalogQuery.data;

  const filteredProducts = useMemo(() => {
    if (!catalog) return [];
    const q = search.trim().toLocaleLowerCase('tr-TR');
    return catalog.products.filter((p) => {
      if (selectedCategoryId !== 'all' && p.categoryId !== selectedCategoryId) {
        return false;
      }
      if (q && !p.name.toLocaleLowerCase('tr-TR').includes(q)) {
        return false;
      }
      return true;
    });
  }, [catalog, selectedCategoryId, search]);

  const outOfStockCount = useMemo(
    () => (catalog?.products ?? []).filter((p) => p.isOutOfStock).length,
    [catalog],
  );

  if (catalogQuery.isLoading || !catalog) {
    return (
      <div className="py-12 text-center text-sm text-[var(--color-text-muted)]">
        Ürün listesi yükleniyor...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Stok / Tükendi Kilidi</h1>
          <p className="text-xs text-[var(--color-text-muted)]">
            Tükenen ürünleri kilitleyin; garson telefonlarında anında seçilemez olur
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge tone="success">
            Stokta: {catalog.products.length - outOfStockCount}
          </StatusBadge>
          <StatusBadge tone={outOfStockCount > 0 ? 'danger' : 'neutral'}>
            Tükendi: {outOfStockCount}
          </StatusBadge>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl px-4 py-2.5 text-sm font-medium ${
            notice.tone === 'error'
              ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
              : 'bg-[var(--color-success-soft)] text-[var(--color-success)]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Search + Category filter */}
      <div className="space-y-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--color-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Ürün ara..."
            className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] pl-10 pr-4 py-2.5 text-sm"
          />
        </div>

        <div className="flex gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setSelectedCategoryId('all')}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold border ${
              selectedCategoryId === 'all'
                ? 'bg-[var(--color-text)] text-white border-[var(--color-text)]'
                : 'bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)]'
            }`}
          >
            Tümü
          </button>
          {catalog.categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategoryId(cat.id)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold border ${
                selectedCategoryId === cat.id
                  ? 'bg-[var(--color-text)] text-white border-[var(--color-text)]'
                  : 'bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)]'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </div>

      {/* Product stock list */}
      <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] divide-y divide-[var(--color-border)]">
        {filteredProducts.length === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--color-text-muted)]">
            Eşleşen ürün bulunamadı.
          </div>
        ) : (
          filteredProducts.map((product) => {
            const locked = product.isOutOfStock;
            return (
              <div
                key={product.id}
                className="p-3.5 flex items-center justify-between gap-3"
              >
                <div>
                  <div
                    className={`font-semibold text-sm ${
                      locked ? 'line-through text-[var(--color-text-muted)]' : ''
                    }`}
                  >
                    {product.name}
                  </div>
                  <div className="text-xs text-[var(--color-text-muted)]">
                    {formatKurus(product.priceKurus)}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={toggleStockMut.isPending}
                  onClick={() =>
                    toggleStockMut.mutate({
                      productId: product.id,
                      isOutOfStock: !locked,
                    })
                  }
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
                    locked
                      ? 'bg-[var(--color-danger)] text-white'
                      : 'bg-[var(--color-success-soft)] text-[var(--color-success)] border border-emerald-200'
                  }`}
                >
                  {locked ? (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      Tükendi (Aç)
                    </>
                  ) : (
                    <>
                      <Unlock className="w-3.5 h-3.5" />
                      Stokta Var
                    </>
                  )}
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
