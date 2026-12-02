import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentMethod } from '@restoran/shared';
import {
  ArrowLeft,
  ArrowRightLeft,
  Ban,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Gift,
  Minus,
  Percent,
  Plus,
  Printer,
  ReceiptText,
  Search,
  Send,
  ShoppingBag,
  SlidersHorizontal,
  Split,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  ActionModal,
  type OrderActionModalState,
} from '../components/ActionModal';
import { PaymentModal } from '../components/PaymentModal';
import { ProductOptionsModal } from '../components/ProductOptionsModal';
import { StatusBadge } from '../components/StatusBadge';
import { TransferItemsModal } from '../components/TransferItemsModal';
import { useAuth } from '../context/AuthContext';
import {
  api,
  ApiError,
  type ProductItem,
  type ProductOptionItem,
} from '../lib/api';
import {
  formatElapsedMinutes,
  formatKurus,
  formatTime,
  ORDER_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
} from '../lib/format';

interface DraftCartItem {
  product: ProductItem;
  quantity: number;
  note: string;
  selectedOptions: ProductOptionItem[];
}

type MobilePane = 'menu' | 'ticket';

export function OrderPage() {
  const { id: orderId, tableId } = useParams<{ id?: string; tableId?: string }>();
  const isNewTableMode = !orderId && Boolean(tableId);

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { token, user } = useAuth();

  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [productSearch, setProductSearch] = useState('');
  const [mobilePane, setMobilePane] = useState<MobilePane>('menu');
  const [mobileCartExpanded, setMobileCartExpanded] = useState(false);
  const [draftCart, setDraftCart] = useState<DraftCartItem[]>([]);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showTransferItemsModal, setShowTransferItemsModal] = useState(false);
  const [optionPickerProduct, setOptionPickerProduct] = useState<ProductItem | null>(
    null,
  );
  const [actionModal, setActionModal] = useState<OrderActionModalState | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [feedback, setFeedback] = useState<{ tone: 'error' | 'ok'; text: string } | null>(
    null,
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const isAdmin = user?.role === 'admin';
  const isCashierOrAdmin = user?.role === 'cashier' || user?.role === 'admin';

  const catalogQuery = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.getCatalog(token!),
    enabled: Boolean(token),
  });

  const orderQuery = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => api.getOrder(token!, orderId!),
    enabled: Boolean(token && orderId),
  });

  const invalidateAll = () => {
    if (orderId) {
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
    }
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
    void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    void queryClient.invalidateQueries({ queryKey: ['print-jobs'] });
    void queryClient.invalidateQueries({ queryKey: ['report'] });
  };

  const showError = (err: unknown) => {
    setFeedback({
      tone: 'error',
      text: err instanceof ApiError ? err.message : 'İşlem gerçekleştirilemedi.',
    });
  };

  const catalog = catalogQuery.data;
  const order = orderQuery.data?.order;

  // Default to Sıcak İçecekler or first category so mobile doesn't render all 180 items at once
  const effectiveCategoryId = useMemo(() => {
    if (selectedCategoryId) return selectedCategoryId;
    if (!catalog || catalog.categories.length === 0) return 'all';
    const hotDrinks = catalog.categories.find((c) =>
      c.name.toLocaleLowerCase('tr-TR').includes('sıcak içecek'),
    );
    return hotDrinks?.id ?? catalog.categories[0]!.id;
  }, [selectedCategoryId, catalog]);

  const targetTable = useMemo(
    () => (tableId ? catalog?.tables.find((t) => t.id === tableId) ?? null : null),
    [catalog, tableId],
  );
  const tableChannel = useMemo(
    () => catalog?.channels.find((c) => c.type === 'table') ?? null,
    [catalog],
  );

  const openTableWithItemsMutation = useMutation({
    mutationFn: () => {
      if (!tableChannel || !tableId) {
        throw new Error('Masa bilgisi bulunamadı.');
      }
      return api.openOrder(token!, {
        channelId: tableChannel.id,
        tableId,
        items: draftCart.map((c) => ({
          productId: c.product.id,
          quantity: c.quantity,
          note: c.note.trim() || undefined,
          optionIds:
            c.selectedOptions.length > 0
              ? c.selectedOptions.map((o) => o.id)
              : undefined,
        })),
      });
    },
    onSuccess: (res) => {
      setDraftCart([]);
      setMobileCartExpanded(false);
      invalidateAll();
      navigate(`/orders/${res.order.id}`, { replace: true });
    },
    onError: showError,
  });

  const addItemsMutation = useMutation({
    mutationFn: () =>
      api.addOrderItems(token!, orderId!, {
        items: draftCart.map((c) => ({
          productId: c.product.id,
          quantity: c.quantity,
          note: c.note.trim() || undefined,
          optionIds:
            c.selectedOptions.length > 0
              ? c.selectedOptions.map((o) => o.id)
              : undefined,
        })),
      }),
    onSuccess: () => {
      setDraftCart([]);
      setMobileCartExpanded(false);
      setFeedback({ tone: 'ok', text: 'Sipariş gönderildi.' });
      invalidateAll();
    },
    onError: showError,
  });

  const cancelItemMutation = useMutation({
    mutationFn: ({ itemId, reason }: { itemId: string; reason: string }) =>
      api.cancelOrderItem(token!, orderId!, itemId, reason),
    onSuccess: () => {
      setActionModal(null);
      setFeedback({ tone: 'ok', text: 'Kalem iptal edildi ve rapora işlendi.' });
      invalidateAll();
    },
    onError: showError,
  });

  const compItemMutation = useMutation({
    mutationFn: ({ itemId, reason }: { itemId: string; reason?: string }) =>
      api.compOrderItem(token!, orderId!, itemId, reason),
    onSuccess: () => {
      setActionModal(null);
      setFeedback({ tone: 'ok', text: 'Kalem ikram olarak işaretlendi.' });
      invalidateAll();
    },
    onError: showError,
  });

  const discountMutation = useMutation({
    mutationFn: ({ discountKurus, reason }: { discountKurus: number; reason: string }) =>
      api.applyDiscount(token!, orderId!, { discountKurus, reason }),
    onSuccess: () => {
      setActionModal(null);
      setFeedback({ tone: 'ok', text: 'İndirim uygulandı.' });
      invalidateAll();
    },
    onError: showError,
  });

  const paymentMutation = useMutation({
    mutationFn: (payload: Parameters<typeof api.recordPayment>[2]) =>
      api.recordPayment(token!, orderId!, payload),
    onSuccess: (res) => {
      invalidateAll();
      setShowPaymentModal(false);
      if (res.closed) {
        setFeedback({ tone: 'ok', text: 'Ödeme tamamlandı, adisyon kapatıldı.' });
      } else {
        setFeedback({ tone: 'ok', text: 'Kısmi ödeme kaydedildi.' });
      }
    },
    onError: showError,
  });

  const refundMutation = useMutation({
    mutationFn: ({
      method,
      amountKurus,
      reason,
    }: {
      method: PaymentMethod;
      amountKurus: number;
      reason: string;
    }) => api.recordRefund(token!, orderId!, { method, amountKurus, reason }),
    onSuccess: () => {
      invalidateAll();
      setShowPaymentModal(false);
      setFeedback({ tone: 'ok', text: 'İade kaydı eklendi.' });
    },
    onError: showError,
  });

  const cancelOrderMutation = useMutation({
    mutationFn: (reason: string) => api.cancelOrder(token!, orderId!, reason),
    onSuccess: () => {
      setActionModal(null);
      invalidateAll();
      navigate('/');
    },
    onError: showError,
  });

  const transferTableMutation = useMutation({
    mutationFn: (targetTableId: string) =>
      api.transferOrderTable(token!, orderId!, targetTableId),
    onSuccess: (res) => {
      setActionModal(null);
      setFeedback({
        tone: 'ok',
        text: `Adisyon ${res.order.table?.name ?? 'yeni masaya'} taşındı.`,
      });
      invalidateAll();
    },
    onError: showError,
  });

  const transferItemsMutation = useMutation({
    mutationFn: (payload: {
      targetTableId: string;
      items: Array<{ orderItemId: string; quantity: number }>;
    }) => api.transferOrderItems(token!, orderId!, payload),
    onSuccess: (res) => {
      setShowTransferItemsModal(false);
      invalidateAll();
      if (res.sourceClosed) {
        navigate(`/orders/${res.targetOrder.id}`, { replace: true });
      } else {
        setFeedback({
          tone: 'ok',
          text: `Seçili ürünler Masa ${res.targetOrder.table?.name ?? ''} adisyonuna aktarıldı.`,
        });
      }
    },
    onError: showError,
  });

  const printReceiptMutation = useMutation({
    mutationFn: () => api.printReceipt(token!, orderId!),
    onSuccess: (res) => {
      setFeedback({
        tone: 'ok',
        text: `Bilgi fişi kuyruğa eklendi (${res.printerName}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['print-jobs'] });
    },
    onError: showError,
  });

  const productCountByCategory = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of catalog?.products ?? []) {
      counts.set(p.categoryId, (counts.get(p.categoryId) ?? 0) + 1);
    }
    return counts;
  }, [catalog]);

  const filteredProducts = useMemo(() => {
    if (!catalog) return [];
    const q = productSearch.trim().toLocaleLowerCase('tr-TR');
    return catalog.products.filter((p) => {
      if (q) {
        return p.name.toLocaleLowerCase('tr-TR').includes(q);
      }
      if (effectiveCategoryId === 'all') return true;
      return p.categoryId === effectiveCategoryId;
    });
  }, [catalog, effectiveCategoryId, productSearch]);

  const draftQtyByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of draftCart) {
      map.set(entry.product.id, (map.get(entry.product.id) ?? 0) + entry.quantity);
    }
    return map;
  }, [draftCart]);

  const handleProductIncrement = (product: ProductItem) => {
    setFeedback(null);
    if (product.options && product.options.length > 0) {
      setOptionPickerProduct(product);
      return;
    }
    setDraftCart((prev) => {
      const idx = prev.findIndex(
        (c) =>
          c.product.id === product.id &&
          c.note === '' &&
          c.selectedOptions.length === 0,
      );
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx]!, quantity: next[idx]!.quantity + 1 };
        return next;
      }
      return [...prev, { product, quantity: 1, note: '', selectedOptions: [] }];
    });
  };

  const handleProductDecrement = (productId: string) => {
    setDraftCart((prev) => {
      // Decrement the last matching entry for this product
      let targetIdx = -1;
      for (let i = prev.length - 1; i >= 0; i -= 1) {
        if (prev[i]!.product.id === productId) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx < 0) return prev;
      const item = prev[targetIdx]!;
      if (item.quantity <= 1) {
        return prev.filter((_, i) => i !== targetIdx);
      }
      const next = [...prev];
      next[targetIdx] = { ...item, quantity: item.quantity - 1 };
      return next;
    });
  };

  const handleConfirmOptions = (payload: {
    product: ProductItem;
    quantity: number;
    note: string;
    selectedOptions: ProductOptionItem[];
  }) => {
    setOptionPickerProduct(null);
    const optKey = payload.selectedOptions
      .map((o) => o.id)
      .sort()
      .join(',');
    setDraftCart((prev) => {
      const idx = prev.findIndex(
        (c) =>
          c.product.id === payload.product.id &&
          c.note === payload.note &&
          c.selectedOptions
            .map((o) => o.id)
            .sort()
            .join(',') === optKey,
      );
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = {
          ...next[idx]!,
          quantity: next[idx]!.quantity + payload.quantity,
        };
        return next;
      }
      return [...prev, payload];
    });
  };

  const updateDraftQty = (index: number, delta: number) => {
    setDraftCart((prev) => {
      const item = prev[index];
      if (!item) return prev;
      const nextQty = item.quantity + delta;
      if (nextQty <= 0) {
        return prev.filter((_, i) => i !== index);
      }
      const next = [...prev];
      next[index] = { ...item, quantity: nextQty };
      return next;
    });
  };

  const updateDraftNote = (index: number, note: string) => {
    setDraftCart((prev) => {
      const next = [...prev];
      if (!next[index]) return prev;
      next[index] = { ...next[index]!, note };
      return next;
    });
  };

  const getDraftItemUnitPriceKurus = (entry: DraftCartItem) =>
    entry.product.priceKurus +
    entry.selectedOptions.reduce((s, o) => s + o.priceDeltaKurus, 0);

  const draftItemCount = draftCart.reduce((s, i) => s + i.quantity, 0);
  const draftTotalKurus = draftCart.reduce(
    (sum, item) => sum + getDraftItemUnitPriceKurus(item) * item.quantity,
    0,
  );

  const emptyTables = useMemo(
    () =>
      (catalog?.tables ?? []).filter(
        (t) => !t.openOrder && t.id !== order?.tableId,
      ),
    [catalog, order?.tableId],
  );

  useEffect(() => {
    if (isNewTableMode && targetTable?.openOrder) {
      navigate(`/orders/${targetTable.openOrder.id}`, { replace: true });
    }
  }, [isNewTableMode, targetTable?.openOrder, navigate]);

  const activeTableId = tableId ?? (order?.status === 'open' ? order.tableId : null);

  // Acquire soft table lock on enter, heartbeat every 15s, and release on leave
  useEffect(() => {
    if (!token || !activeTableId) return;

    let disposed = false;
    const acquireLock = () => {
      api.lockTable(token, activeTableId).catch((err) => {
        if (!disposed && err instanceof ApiError && err.status === 409) {
          navigate('/', { replace: true });
        }
      });
    };

    acquireLock();
    const timer = window.setInterval(acquireLock, 15_000);

    return () => {
      disposed = true;
      window.clearInterval(timer);
      void api.unlockTable(token, activeTableId).catch(() => {
        // Ignore unlock errors on unmount
      });
    };
  }, [token, activeTableId, navigate]);

  // Collapse mobile cart drawer automatically when cart becomes empty
  useEffect(() => {
    if (draftCart.length === 0) {
      setMobileCartExpanded(false);
    }
  }, [draftCart.length]);

  if (isNewTableMode) {
    if (catalogQuery.isLoading || targetTable?.openOrder) {
      return (
        <div className="py-12 text-center text-sm text-[var(--color-text-muted)]">
          Menü yükleniyor...
        </div>
      );
    }
  } else if (orderQuery.isLoading || !order) {
    return (
      <div className="py-12 text-center text-sm text-[var(--color-text-muted)]">
        Adisyon yükleniyor...
      </div>
    );
  }

  const isOpen = isNewTableMode || order?.status === 'open';
  const isSending =
    openTableWithItemsMutation.isPending || addItemsMutation.isPending;

  const activeTicketItemCount =
    order?.items
      .filter((i) => i.status === 'active')
      .reduce((sum, i) => sum + i.quantity, 0) ?? 0;

  const handleSendDraft = () => {
    if (draftCart.length === 0) return;
    if (isNewTableMode) {
      openTableWithItemsMutation.mutate();
    } else {
      addItemsMutation.mutate();
    }
  };

  const openTransferModal = () => {
    if (!order?.tableId) return;
    setActionModal({
      kind: 'transfer_table',
      currentTableId: order.tableId,
      emptyTables,
    });
  };

  const renderDraftCartItems = () => (
    <div className="space-y-2">
      {draftCart.map((entry, idx) => (
        <div
          key={`${entry.product.id}-${idx}`}
          className="rounded-xl bg-[var(--color-surface-muted)] p-2.5 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold text-xs sm:text-sm truncate">
                {entry.product.name}
              </div>
              {entry.selectedOptions.length > 0 && (
                <div className="text-[11px] font-medium text-[var(--color-primary-hover)] truncate">
                  + {entry.selectedOptions.map((o) => o.name).join(', ')}
                </div>
              )}
              <div className="text-[11px] text-[var(--color-text-muted)]">
                {formatKurus(getDraftItemUnitPriceKurus(entry) * entry.quantity)}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => updateDraftQty(idx, -1)}
                className="w-7 h-7 rounded-lg border border-[var(--color-border)] bg-white flex items-center justify-center active:scale-95"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="w-5 text-center font-bold text-xs sm:text-sm">
                {entry.quantity}
              </span>
              <button
                type="button"
                onClick={() => updateDraftQty(idx, 1)}
                className="w-7 h-7 rounded-lg border border-[var(--color-border)] bg-white flex items-center justify-center active:scale-95"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <input
            type="text"
            value={entry.note}
            onChange={(e) => updateDraftNote(idx, e.target.value)}
            placeholder="Not ekle (örn: az şekerli, buzsuz)"
            className="w-full rounded-lg border border-[var(--color-border)] bg-white px-2.5 py-1 text-xs"
          />
        </div>
      ))}
    </div>
  );

  return (
    <div className={`space-y-3 ${draftCart.length > 0 ? 'pb-24 lg:pb-0' : ''}`}>
      {/* Compact Order Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="rounded-xl border border-[var(--color-border)] p-2 hover:bg-[var(--color-surface-muted)] shrink-0"
          >
            <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-base sm:text-lg font-bold truncate">
                {isNewTableMode
                  ? `Masa ${targetTable?.name ?? ''}`
                  : order?.table
                    ? `Masa ${order.table.name}`
                    : order?.channel?.name}
              </h1>
              {isNewTableMode ? (
                <StatusBadge tone="neutral">Yeni</StatusBadge>
              ) : (
                order && (
                  <StatusBadge
                    tone={
                      order.status === 'open'
                        ? 'primary'
                        : order.status === 'closed'
                          ? 'success'
                          : 'danger'
                    }
                  >
                    {ORDER_STATUS_LABELS[order.status]}
                  </StatusBadge>
                )
              )}
            </div>
            <p className="text-[11px] sm:text-xs text-[var(--color-text-muted)] truncate">
              {isNewTableMode
                ? 'Ürün seçip gönderince masa açılır'
                : order && (
                    <>
                      #{order.orderNo} · {order.openedByName} · {formatTime(order.openedAt)}
                      {order.status === 'open' && (
                        <>
                          {' · '}Açık {formatElapsedMinutes(order.openedAt, nowMs)}
                          {' · '}Son {formatElapsedMinutes(order.lastItemAt ?? order.openedAt, nowMs)}
                        </>
                      )}
                      {order.customerName ? ` · ${order.customerName}` : ''}
                    </>
                  )}
            </p>
          </div>
        </div>

        {!isNewTableMode && order && (
          <div className="flex items-center gap-1.5">
            {isOpen && order.tableId && (
              <>
                <button
                  type="button"
                  onClick={() => setShowTransferItemsModal(true)}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--color-border)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
                >
                  <Split className="w-3.5 h-3.5" />
                  <span>Ürün Aktar</span>
                </button>
                <button
                  type="button"
                  onClick={openTransferModal}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--color-border)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  <span>Masa Taşı</span>
                </button>
              </>
            )}
            <button
              type="button"
              disabled={printReceiptMutation.isPending}
              onClick={() => printReceiptMutation.mutate()}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--color-border)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Bilgi Fişi</span>
            </button>
          </div>
        )}
      </div>

      {/* Mobile Mode Switcher: Menü vs Adisyon (eliminates scrolling past 180 items) */}
      {isOpen && (
        <div className="lg:hidden grid grid-cols-2 gap-1.5 rounded-2xl bg-[var(--color-surface)] p-1 border border-[var(--color-border)]">
          <button
            type="button"
            onClick={() => setMobilePane('menu')}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition-colors ${
              mobilePane === 'menu'
                ? 'bg-[var(--color-primary)] text-white'
                : 'text-[var(--color-text-muted)]'
            }`}
          >
            <UtensilsCrossed className="w-3.5 h-3.5" />
            <span>Menü</span>
            {draftItemCount > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  mobilePane === 'menu'
                    ? 'bg-white/25 text-white'
                    : 'bg-[var(--color-primary-soft)] text-[var(--color-primary-hover)]'
                }`}
              >
                +{draftItemCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('ticket')}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition-colors ${
              mobilePane === 'ticket'
                ? 'bg-[var(--color-text)] text-white'
                : 'text-[var(--color-text-muted)]'
            }`}
          >
            <ReceiptText className="w-3.5 h-3.5" />
            <span>
              Adisyon
              {order ? ` (${activeTicketItemCount})` : ''}
            </span>
            {order && order.totalKurus > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  mobilePane === 'ticket'
                    ? 'bg-white/20 text-white'
                    : 'bg-[var(--color-surface-muted)] text-[var(--color-text)]'
                }`}
              >
                {formatKurus(order.totalKurus)}
              </span>
            )}
          </button>
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl px-3.5 py-2 text-xs sm:text-sm font-medium flex items-center justify-between gap-2 ${
            feedback.tone === 'error'
              ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
              : 'bg-[var(--color-success-soft)] text-[var(--color-success)]'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-0.5 opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Menu (always shown on lg+, shown on mobile when mobilePane === 'menu') */}
        {isOpen && catalog && (
          <div
            className={`lg:col-span-7 space-y-2.5 ${
              mobilePane === 'menu' ? 'block' : 'hidden lg:block'
            }`}
          >
            {/* Compact Search + Category Bar */}
            <div className="space-y-2">
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--color-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder="Ürün ara... (örn: latte, tost, waffle, çay)"
                  className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] pl-9 pr-9 py-2 text-sm"
                />
                {productSearch && (
                  <button
                    type="button"
                    onClick={() => setProductSearch('')}
                    aria-label="Aramayı temizle"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--color-text-muted)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {!productSearch.trim() && (
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {catalog.categories.map((cat) => {
                    const count = productCountByCategory.get(cat.id) ?? 0;
                    const active = effectiveCategoryId === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategoryId(cat.id)}
                        className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border transition-colors ${
                          active
                            ? 'bg-[var(--color-text)] text-white border-[var(--color-text)]'
                            : 'bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)]'
                        }`}
                      >
                        {cat.name}{' '}
                        <span className="opacity-70">({count})</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryId('all')}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border transition-colors ${
                      effectiveCategoryId === 'all'
                        ? 'bg-[var(--color-text)] text-white border-[var(--color-text)]'
                        : 'bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)]'
                    }`}
                  >
                    Tümü ({catalog.products.length})
                  </button>
                </div>
              )}
            </div>

            {/* Product Grid with direct tap-to-increment & inline +/- stepper */}
            {filteredProducts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--color-border)] bg-[var(--color-surface)] py-8 text-center text-xs text-[var(--color-text-muted)]">
                Aramanızla eşleşen ürün bulunamadı.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {filteredProducts.map((product) => {
                  const outOfStock = product.isOutOfStock;
                  const hasOptions = Boolean(
                    product.options && product.options.length > 0,
                  );
                  const qty = draftQtyByProductId.get(product.id) ?? 0;

                  return (
                    <div
                      key={product.id}
                      className={`rounded-2xl border transition-all flex flex-col justify-between overflow-hidden ${
                        outOfStock
                          ? 'border-red-200 bg-slate-100 text-[var(--color-text-muted)]'
                          : qty > 0
                            ? 'border-2 border-[var(--color-primary)] bg-[var(--color-primary-soft)]/45 shadow-xs'
                            : 'border-[var(--color-border)] bg-[var(--color-surface)] hover:border-amber-300'
                      }`}
                    >
                      {/* Main tappable card body -> adds +1 (or opens options modal) */}
                      <button
                        type="button"
                        disabled={outOfStock}
                        onClick={() => handleProductIncrement(product)}
                        className="w-full p-2.5 sm:p-3 text-left flex-1 flex flex-col justify-between gap-1.5 active:scale-[0.98] transition-transform"
                      >
                        <div className="flex items-start justify-between gap-1">
                          <span
                            className={`font-semibold text-xs sm:text-sm leading-snug line-clamp-2 ${
                              outOfStock ? 'line-through' : ''
                            }`}
                          >
                            {product.name}
                          </span>
                          {outOfStock ? (
                            <StatusBadge tone="danger">Tükendi</StatusBadge>
                          ) : qty > 0 ? (
                            <span className="inline-flex items-center justify-center min-w-[22px] h-[22px] rounded-full bg-[var(--color-primary)] text-white text-xs font-bold px-1 shrink-0">
                              {qty}
                            </span>
                          ) : hasOptions ? (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--color-primary-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-primary-hover)] shrink-0">
                              <SlidersHorizontal className="w-2.5 h-2.5" />
                            </span>
                          ) : null}
                        </div>

                        <div className="flex items-center justify-between gap-1">
                          <span
                            className={`text-xs sm:text-sm font-bold ${
                              outOfStock
                                ? 'text-[var(--color-text-muted)]'
                                : 'text-[var(--color-primary-hover)]'
                            }`}
                          >
                            {formatKurus(product.priceKurus)}
                          </span>
                          {hasOptions && !outOfStock && qty === 0 && (
                            <span className="text-[10px] font-medium text-[var(--color-text-muted)]">
                              Seçenekli
                            </span>
                          )}
                        </div>
                      </button>

                      {/* Inline - / qty / + stepper shown directly on card once qty > 0 */}
                      {qty > 0 && !outOfStock && (
                        <div className="grid grid-cols-3 border-t border-amber-200 bg-white/90">
                          <button
                            type="button"
                            aria-label={`${product.name} azalt`}
                            onClick={() => handleProductDecrement(product.id)}
                            className="py-1.5 flex items-center justify-center text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]/60 active:scale-95"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <div className="py-1.5 flex items-center justify-center text-xs font-bold text-[var(--color-text)] border-x border-amber-100">
                            {qty} adet
                          </div>
                          <button
                            type="button"
                            aria-label={`${product.name} artır`}
                            onClick={() => handleProductIncrement(product)}
                            className="py-1.5 flex items-center justify-center text-[var(--color-success)] hover:bg-[var(--color-success-soft)]/60 active:scale-95"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Right: Desktop Draft Cart + Active Ticket (shown on mobile when !isOpen or mobilePane === 'ticket') */}
        <div
          className={`${isOpen ? 'lg:col-span-5' : 'lg:col-span-12'} space-y-3 ${
            !isOpen || mobilePane === 'ticket' ? 'block' : 'hidden lg:block'
          }`}
        >
          {/* Desktop Draft Cart Card (always visible at top of right column on lg+) */}
          {isOpen && draftCart.length > 0 && (
            <div className="hidden lg:block rounded-2xl border-2 border-[var(--color-primary)] bg-[var(--color-surface)] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold text-sm flex items-center gap-1.5">
                  <ShoppingBag className="w-4 h-4 text-[var(--color-primary)]" />
                  Gönderilecek ({draftItemCount})
                </h2>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm text-[var(--color-primary-hover)]">
                    {formatKurus(draftTotalKurus)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDraftCart([])}
                    title="Sepeti temizle"
                    className="rounded-lg p-1 text-[var(--color-text-muted)] hover:text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="max-h-[300px] overflow-y-auto pr-0.5">
                {renderDraftCartItems()}
              </div>

              <button
                type="button"
                disabled={isSending}
                onClick={handleSendDraft}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] py-2.5 text-sm font-bold text-white hover:bg-[var(--color-primary-hover)]"
              >
                <Send className="w-4 h-4" />
                {isSending
                  ? 'Gönderiliyor...'
                  : isNewTableMode
                    ? 'Masayı Aç ve Gönder'
                    : 'Siparişi Gönder (Mutfak / Bar)'}
              </button>
            </div>
          )}

          {/* Active Ticket & Totals */}
          <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-4">
            <h2 className="font-bold text-base">Adisyon Kalemleri</h2>

            {isNewTableMode || !order ? (
              <p className="py-6 text-center text-sm text-[var(--color-text-muted)]">
                Henüz sipariş gönderilmedi. Ürün seçip gönderdiğinizde masa açılır; vazgeçerseniz masa boş kalır.
              </p>
            ) : (
              <>
                {order.items.length === 0 ? (
                  <p className="py-6 text-center text-sm text-[var(--color-text-muted)]">
                    Henüz ürün eklenmedi.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--color-border)]">
                    {order.items.map((item) => {
                      const inactive = item.status !== 'active';
                      return (
                        <div
                          key={item.id}
                          className="py-2.5 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div
                              className={`font-semibold text-sm ${
                                inactive
                                  ? 'line-through text-[var(--color-text-muted)]'
                                  : ''
                              }`}
                            >
                              {item.quantity}x {item.productNameSnapshot}
                            </div>
                            {item.modifiers && item.modifiers.length > 0 && (
                              <div className="text-xs font-medium text-[var(--color-primary-hover)]">
                                +{' '}
                                {item.modifiers
                                  .map((m) =>
                                    m.priceDeltaKurus > 0
                                      ? `${m.name} (+${formatKurus(m.priceDeltaKurus)})`
                                      : m.name,
                                  )
                                  .join(', ')}
                              </div>
                            )}
                            {item.note && (
                              <div className="text-xs text-[var(--color-text-muted)]">
                                Not: {item.note}
                              </div>
                            )}
                            <div className="mt-1 flex flex-wrap gap-1.5">
                              {item.status === 'cancelled' && (
                                <StatusBadge tone="danger">
                                  İptal{item.cancelReason ? `: ${item.cancelReason}` : ''}
                                </StatusBadge>
                              )}
                              {item.status === 'complimentary' && (
                                <StatusBadge tone="info">İkram</StatusBadge>
                              )}
                              {item.paidQuantity > 0 && (
                                <StatusBadge tone="success">
                                  Ödenen: {item.paidQuantity}/{item.quantity}
                                </StatusBadge>
                              )}
                            </div>
                          </div>

                          <div className="text-right shrink-0 space-y-1">
                            <div className="font-bold text-sm">
                              {inactive
                                ? '0,00 ₺'
                                : formatKurus(item.unitPriceKurus * item.quantity)}
                            </div>
                            {isOpen &&
                              item.status === 'active' &&
                              item.paidQuantity === 0 && (
                                <div className="flex items-center justify-end gap-1">
                                  <button
                                    type="button"
                                    title="İkram"
                                    onClick={() =>
                                      setActionModal({
                                        kind: 'comp_item',
                                        itemId: item.id,
                                        itemName: item.productNameSnapshot,
                                      })
                                    }
                                    className="rounded-lg border border-[var(--color-border)] p-1 text-[var(--color-info)] hover:bg-[var(--color-info-soft)]"
                                  >
                                    <Gift className="w-3.5 h-3.5" />
                                  </button>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      title="Ürün İptal (Yönetici)"
                                      onClick={() =>
                                        setActionModal({
                                          kind: 'cancel_item',
                                          itemId: item.id,
                                          itemName: item.productNameSnapshot,
                                        })
                                      }
                                      className="rounded-lg border border-[var(--color-border)] p-1 text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
                                    >
                                      <Ban className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Totals box */}
                <div className="rounded-xl bg-[var(--color-surface-muted)] p-3.5 space-y-1.5 text-sm">
                  <div className="flex justify-between">
                    <span className="text-[var(--color-text-muted)]">Ara Toplam</span>
                    <span>{formatKurus(order.subtotalKurus)}</span>
                  </div>
                  {order.discountKurus > 0 && (
                    <div className="flex justify-between text-[var(--color-danger)]">
                      <span>İndirim</span>
                      <span>-{formatKurus(order.discountKurus)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-base pt-1 border-t border-[var(--color-border)]">
                    <span>Toplam</span>
                    <span>{formatKurus(order.totalKurus)}</span>
                  </div>
                  <div className="flex justify-between text-[var(--color-success)]">
                    <span>Net Ödenen</span>
                    <span>{formatKurus(order.balance.netPaidKurus)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-base">
                    <span>Kalan</span>
                    <span>{formatKurus(order.balance.remainingKurus)}</span>
                  </div>
                </div>

                {/* Payments history */}
                {order.payments.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
                      Ödeme & İade Geçmişi
                    </h3>
                    {order.payments.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between text-xs rounded-lg border border-[var(--color-border)] px-3 py-2"
                      >
                        <div>
                          <span className="font-semibold">
                            {p.type === 'refund' ? 'İADE — ' : ''}
                            {PAYMENT_METHOD_LABELS[p.method]}
                          </span>
                          {p.reason && (
                            <span className="text-[var(--color-text-muted)]">
                              {' '}
                              ({p.reason})
                            </span>
                          )}
                        </div>
                        <strong
                          className={
                            p.type === 'refund'
                              ? 'text-[var(--color-danger)]'
                              : 'text-[var(--color-success)]'
                          }
                        >
                          {p.type === 'refund' ? '-' : '+'}
                          {formatKurus(p.amountKurus)}
                        </strong>
                      </div>
                    ))}
                  </div>
                )}

                {/* Action buttons */}
                <div className="flex flex-wrap gap-2 pt-1">
                  {isOpen && order.balance.remainingKurus > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowPaymentModal(true)}
                      className="flex-1 min-w-[160px] flex items-center justify-center gap-2 rounded-xl bg-[var(--color-success)] py-3 px-4 text-sm font-bold text-white"
                    >
                      <CreditCard className="w-4 h-4" />
                      Ödeme Al / Böl
                    </button>
                  )}

                  {!isOpen && isCashierOrAdmin && order.balance.netPaidKurus > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowPaymentModal(true)}
                      className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-[var(--color-danger)] py-3 px-4 text-sm font-bold text-white"
                    >
                      İade Kaydı Oluştur
                    </button>
                  )}

                  {isOpen && isCashierOrAdmin && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setActionModal({
                            kind: 'discount',
                            currentDiscountKurus: order.discountKurus,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-border)] px-3 py-2.5 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
                      >
                        <Percent className="w-4 h-4" />
                        İndirim
                      </button>
                      {order.balance.netPaidKurus === 0 && (
                        <button
                          type="button"
                          onClick={() => setActionModal({ kind: 'cancel_order' })}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 px-3 py-2.5 text-xs font-semibold text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]"
                        >
                          <Ban className="w-4 h-4" />
                          Adisyon İptal
                        </button>
                      )}
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Sticky Bottom Draft Cart Bar + Expandable Note/Detail Sheet */}
      {isOpen && draftCart.length > 0 && (
        <div className="lg:hidden fixed bottom-16 md:bottom-0 inset-x-0 z-40 px-3 pb-2 pointer-events-none">
          <div className="mx-auto max-w-2xl pointer-events-auto rounded-2xl border-2 border-[var(--color-primary)] bg-[var(--color-surface)] shadow-2xl overflow-hidden">
            {mobileCartExpanded && (
              <div className="border-b border-[var(--color-border)] p-3 space-y-2.5 max-h-[48vh] overflow-y-auto">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[var(--color-text)]">
                    Sepet Detayı & Sipariş Notları
                  </span>
                  <button
                    type="button"
                    onClick={() => setDraftCart([])}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--color-danger)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Temizle
                  </button>
                </div>
                {renderDraftCartItems()}
              </div>
            )}

            <div className="p-2.5 flex items-center justify-between gap-2 bg-[var(--color-surface)]">
              <button
                type="button"
                onClick={() => setMobileCartExpanded((prev) => !prev)}
                className="flex items-center gap-2 text-left min-w-0 px-1.5 py-1 rounded-xl hover:bg-[var(--color-surface-muted)]"
              >
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-[var(--color-primary-soft)] text-[var(--color-primary-hover)] font-bold text-sm shrink-0">
                  {draftItemCount}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[var(--color-text)] leading-tight">
                    {formatKurus(draftTotalKurus)}
                  </div>
                  <div className="text-[11px] font-medium text-[var(--color-text-muted)] flex items-center gap-0.5">
                    <span>{mobileCartExpanded ? 'Gizle' : 'Detay / Not'}</span>
                    {mobileCartExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronUp className="w-3.5 h-3.5" />
                    )}
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={isSending}
                onClick={handleSendDraft}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--color-primary)] px-4 py-2.5 text-sm font-bold text-white hover:bg-[var(--color-primary-hover)] active:scale-95 shrink-0"
              >
                <Send className="w-4 h-4" />
                <span>
                  {isSending
                    ? 'Gönderiliyor...'
                    : isNewTableMode
                      ? 'Masayı Aç'
                      : 'Gönder'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showPaymentModal && order && (
        <PaymentModal
          order={order}
          canRefund={isCashierOrAdmin}
          isSubmitting={paymentMutation.isPending || refundMutation.isPending}
          error={feedback?.tone === 'error' ? feedback.text : null}
          onClose={() => setShowPaymentModal(false)}
          onPayAmount={(method, amountKurus) =>
            paymentMutation.mutate({ mode: 'amount', method, amountKurus })
          }
          onPayItems={(method, items) =>
            paymentMutation.mutate({ mode: 'items', method, items })
          }
          onRefund={(method, amountKurus, reason) =>
            refundMutation.mutate({ method, amountKurus, reason })
          }
        />
      )}

      {optionPickerProduct && (
        <ProductOptionsModal
          product={optionPickerProduct}
          onClose={() => setOptionPickerProduct(null)}
          onConfirm={handleConfirmOptions}
        />
      )}

      {showTransferItemsModal && order && order.tableId && catalog && user && (
        <TransferItemsModal
          currentTableId={order.tableId}
          items={order.items}
          tables={catalog.tables}
          currentUserId={user.id}
          currentUserRole={user.role}
          isSubmitting={transferItemsMutation.isPending}
          onClose={() => setShowTransferItemsModal(false)}
          onConfirm={(payload) => transferItemsMutation.mutate(payload)}
        />
      )}

      {actionModal && (
        <ActionModal
          state={actionModal}
          isSubmitting={
            cancelItemMutation.isPending ||
            compItemMutation.isPending ||
            discountMutation.isPending ||
            cancelOrderMutation.isPending ||
            transferTableMutation.isPending
          }
          onClose={() => setActionModal(null)}
          onConfirmCancelItem={(itemId, reason) =>
            cancelItemMutation.mutate({ itemId, reason })
          }
          onConfirmCompItem={(itemId, reason) =>
            compItemMutation.mutate({ itemId, reason })
          }
          onConfirmDiscount={(discountKurus, reason) =>
            discountMutation.mutate({ discountKurus, reason })
          }
          onConfirmCancelOrder={(reason) => cancelOrderMutation.mutate(reason)}
          onConfirmTransferTable={(targetTableId) =>
            transferTableMutation.mutate(targetTableId)
          }
        />
      )}
    </div>
  );
}
