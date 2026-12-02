import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Bike, Clock, History, Lock, Plus, Store, User, Utensils } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { api, ApiError, type TableWithOrder } from '../lib/api';
import {
  formatDateTime,
  formatElapsedMinutes,
  formatKurus,
  formatTime,
  getElapsedMinutes,
  ORDER_STATUS_LABELS,
} from '../lib/format';

type FloorTab = 'tables' | 'channels' | 'history';

export function FloorPage() {
  const { token, user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<FloorTab>('tables');
  const [selectedAreaId, setSelectedAreaId] = useState<string>('all');
  const [tableStatusFilter, setTableStatusFilter] = useState<'all' | 'open' | 'empty'>('all');
  const [selectedChannelId, setSelectedChannelId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [orderNote, setOrderNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const catalogQuery = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.getCatalog(token!),
    enabled: Boolean(token),
  });

  const openOrdersQuery = useQuery({
    queryKey: ['orders', 'open'],
    queryFn: () => api.listOrders(token!, { status: 'open' }),
    enabled: Boolean(token),
  });

  const [historyStatus, setHistoryStatus] = useState<'closed' | 'cancelled'>('closed');
  const historyOrdersQuery = useQuery({
    queryKey: ['orders', historyStatus],
    queryFn: () => api.listOrders(token!, { status: historyStatus }),
    enabled: Boolean(token && activeTab === 'history'),
  });

  const openOrderMutation = useMutation({
    mutationFn: (payload: Parameters<typeof api.openOrder>[1]) =>
      api.openOrder(token!, payload),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      navigate(`/orders/${res.order.id}`);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Adisyon açılamadı.');
    },
  });

  const catalog = catalogQuery.data;
  const nonTableChannels = useMemo(
    () => catalog?.channels.filter((c) => c.type !== 'table') ?? [],
    [catalog],
  );

  const effectiveChannelId = selectedChannelId || nonTableChannels[0]?.id || '';

  const filteredTables = useMemo(() => {
    if (!catalog) return [];
    if (selectedAreaId === 'all') return catalog.tables;
    return catalog.tables.filter((t) => t.areaId === selectedAreaId);
  }, [catalog, selectedAreaId]);

  const openTables = useMemo(
    () => filteredTables.filter((t) => Boolean(t.openOrder)),
    [filteredTables],
  );

  const emptyTables = useMemo(
    () => filteredTables.filter((t) => !t.openOrder),
    [filteredTables],
  );

  const openTablesTotalKurus = useMemo(
    () =>
      openTables.reduce((sum, t) => sum + (t.openOrder?.totalKurus ?? 0), 0),
    [openTables],
  );

  const nonTableOpenOrders = useMemo(
    () =>
      (openOrdersQuery.data?.orders ?? []).filter(
        (order) => order.channel?.type !== 'table',
      ),
    [openOrdersQuery.data],
  );

  const handleTableClick = (table: TableWithOrder) => {
    setErrorMsg(null);
    const lockedByOther =
      table.activeLock && user && table.activeLock.userId !== user.id;
    if (lockedByOther && user.role === 'waiter') {
      setErrorMsg(
        `Bu masada şu an ${table.activeLock!.userName} işlem yapıyor. İşlemi bitince girebilirsiniz.`,
      );
      return;
    }
    if (table.openOrder) {
      navigate(`/orders/${table.openOrder.id}`);
      return;
    }
    navigate(`/tables/${table.id}/new`);
  };

  const handleCreateChannelOrder = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!effectiveChannelId) return;

    openOrderMutation.mutate({
      channelId: effectiveChannelId,
      customerName: customerName.trim() || undefined,
      customerPhone: customerPhone.trim() || undefined,
      deliveryAddress: deliveryAddress.trim() || undefined,
      note: orderNote.trim() || undefined,
    });
  };

  if (catalogQuery.isLoading) {
    return (
      <div className="py-12 text-center text-sm text-[var(--color-text-muted)]">
        Masa ve menü bilgileri yükleniyor...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Main view toggle: Tables vs Delivery/Platform Channels */}
      <div className="flex gap-2 rounded-2xl bg-[var(--color-surface)] p-1.5 border border-[var(--color-border)]">
        <button
          type="button"
          onClick={() => setActiveTab('tables')}
          className={`flex-1 flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition-colors ${
            activeTab === 'tables'
              ? 'bg-[var(--color-primary)] text-white'
              : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
          }`}
        >
          <Utensils className="w-4 h-4" />
          Masalar
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('channels')}
          className={`flex-1 flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition-colors ${
            activeTab === 'channels'
              ? 'bg-[var(--color-primary)] text-white'
              : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
          }`}
        >
          <Bike className="w-4 h-4" />
          Paket & Platform
          {nonTableOpenOrders.length > 0 && (
            <span className="rounded-full bg-white/25 px-2 py-0.5 text-xs">
              {nonTableOpenOrders.length}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`flex-1 flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition-colors ${
            activeTab === 'history'
              ? 'bg-[var(--color-primary)] text-white'
              : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
          }`}
        >
          <History className="w-4 h-4" />
          Geçmiş
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-[var(--color-danger-soft)] px-4 py-2.5 text-sm font-medium text-[var(--color-danger)]">
          {errorMsg}
        </div>
      )}

      {activeTab === 'tables' && catalog && (
        <div className="space-y-4">
          {/* Open tables live summary bar */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3.5">
              <div className="text-xs text-[var(--color-text-muted)]">Açık Masalar</div>
              <div className="mt-0.5 text-lg font-bold text-[var(--color-text)]">
                {openTables.length}{' '}
                <span className="text-xs font-medium text-[var(--color-text-muted)]">
                  / {filteredTables.length} masa
                </span>
              </div>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-[var(--color-primary-soft)]/60 p-3.5">
              <div className="text-xs text-[var(--color-primary-hover)]">
                Açık Masalar Toplamı
              </div>
              <div className="mt-0.5 text-lg font-bold text-[var(--color-text)]">
                {formatKurus(openTablesTotalKurus)}
              </div>
            </div>
          </div>

          {/* Area & status filters */}
          <div className="space-y-2">
            <div className="flex gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setSelectedAreaId('all')}
                className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-semibold border transition-colors ${
                  selectedAreaId === 'all'
                    ? 'bg-[var(--color-text)] text-white border-[var(--color-text)]'
                    : 'bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)]'
                }`}
              >
                Tüm Alanlar ({catalog.tables.length})
              </button>
              {catalog.areas.map((area) => (
                <button
                  key={area.id}
                  type="button"
                  onClick={() => setSelectedAreaId(area.id)}
                  className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-semibold border transition-colors ${
                    selectedAreaId === area.id
                      ? 'bg-[var(--color-text)] text-white border-[var(--color-text)]'
                      : 'bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)]'
                  }`}
                >
                  {area.name}
                </button>
              ))}
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1">
              {(
                [
                  ['all', `Tümü (${filteredTables.length})`],
                  ['open', `Açık Masalar (${openTables.length})`],
                  ['empty', `Boş Masalar (${emptyTables.length})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTableStatusFilter(key)}
                  className={`shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-semibold border transition-colors ${
                    tableStatusFilter === key
                      ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]'
                      : 'bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Categorized table groups */}
          {(tableStatusFilter === 'all' || tableStatusFilter === 'open') && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[var(--color-text)]">
                  Açık Masalar ({openTables.length})
                </h2>
                <span className="text-xs font-bold text-[var(--color-primary-hover)]">
                  {formatKurus(openTablesTotalKurus)}
                </span>
              </div>

              {openTables.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--color-border)] bg-[var(--color-surface)] p-5 text-center text-xs text-[var(--color-text-muted)]">
                  Şu anda açık masa yok.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {openTables.map((table) => {
                    const lockedByOther =
                      Boolean(table.activeLock && user && table.activeLock.userId !== user.id);
                    const blockedForMe = lockedByOther && user?.role === 'waiter';
                    return (
                      <button
                        key={table.id}
                        type="button"
                        disabled={openOrderMutation.isPending}
                        onClick={() => handleTableClick(table)}
                        className={`rounded-2xl border p-4 text-left transition-all active:scale-[0.98] min-h-[112px] flex flex-col justify-between ${
                          blockedForMe
                            ? 'border-red-300 bg-red-50/70 opacity-85'
                            : 'border-amber-300 bg-[var(--color-primary-soft)]/70 shadow-xs'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-lg font-bold text-[var(--color-text)]">
                            {table.name}
                          </span>
                          {lockedByOther ? (
                            <StatusBadge tone="danger">
                              <Lock className="w-3 h-3 mr-1" />
                              İşlemde
                            </StatusBadge>
                          ) : (
                            <StatusBadge tone="primary">Dolu</StatusBadge>
                          )}
                        </div>
                        <div className="mt-3 space-y-1">
                          <div className="text-base font-bold text-[var(--color-text)]">
                            {formatKurus(table.openOrder!.totalKurus)}
                          </div>
                          {lockedByOther ? (
                            <div className="flex items-center gap-1 text-xs font-semibold text-[var(--color-danger)]">
                              <Lock className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">
                                {table.activeLock!.userName} işlemde
                              </span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1 text-xs font-medium text-[var(--color-primary-hover)]">
                              <User className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{table.openOrder!.openedByName}</span>
                            </div>
                          )}
                          <div className="flex items-center gap-1 text-xs text-[var(--color-text-muted)]">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Açık: {formatElapsedMinutes(table.openOrder!.openedAt, nowMs)}
                            </span>
                          </div>
                          {(() => {
                            const lastMs =
                              table.openOrder!.lastItemAt ?? table.openOrder!.openedAt;
                            const idleMin = getElapsedMinutes(lastMs, nowMs);
                            const toneClass =
                              idleMin >= 45
                                ? 'text-[var(--color-danger)] font-semibold'
                                : idleMin >= 20
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-[var(--color-text-muted)]';
                            return (
                              <div className={`flex items-center gap-1 text-[11px] ${toneClass}`}>
                                <Bell className="w-3 h-3 shrink-0" />
                                <span>
                                  Son sipariş: {formatElapsedMinutes(lastMs, nowMs)}
                                </span>
                              </div>
                            );
                          })()}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {(tableStatusFilter === 'all' || tableStatusFilter === 'empty') && (
            <div className="space-y-2.5">
              <h2 className="text-sm font-bold text-[var(--color-text-muted)]">
                Boş Masalar ({emptyTables.length})
              </h2>

              {emptyTables.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--color-border)] bg-[var(--color-surface)] p-5 text-center text-xs text-[var(--color-text-muted)]">
                  Boş masa kalmadı.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {emptyTables.map((table) => {
                    const lockedByOther =
                      Boolean(table.activeLock && user && table.activeLock.userId !== user.id);
                    const blockedForMe = lockedByOther && user?.role === 'waiter';
                    return (
                      <button
                        key={table.id}
                        type="button"
                        disabled={openOrderMutation.isPending}
                        onClick={() => handleTableClick(table)}
                        className={`rounded-2xl border p-4 text-left transition-all active:scale-[0.98] min-h-[104px] flex flex-col justify-between ${
                          blockedForMe
                            ? 'border-red-300 bg-red-50/70 opacity-85'
                            : 'border-[var(--color-border)] bg-[var(--color-surface)] hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-lg font-bold text-[var(--color-text)]">
                            {table.name}
                          </span>
                          {lockedByOther ? (
                            <StatusBadge tone="danger">
                              <Lock className="w-3 h-3 mr-1" />
                              İşlemde
                            </StatusBadge>
                          ) : (
                            <StatusBadge tone="neutral">Boş</StatusBadge>
                          )}
                        </div>
                        {lockedByOther ? (
                          <div className="mt-3 flex items-center gap-1 text-xs font-semibold text-[var(--color-danger)]">
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {table.activeLock!.userName} işlemde
                            </span>
                          </div>
                        ) : (
                          <div className="mt-3 text-xs text-[var(--color-text-muted)]">
                            Sipariş girmek için dokun
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'channels' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* New delivery / platform order form */}
          <form
            onSubmit={handleCreateChannelOrder}
            className="lg:col-span-5 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3"
          >
            <h2 className="font-bold text-base flex items-center gap-2">
              <Store className="w-4 h-4 text-[var(--color-primary)]" />
              Yeni Paket / Platform Siparişi
            </h2>

            <div className="grid grid-cols-2 gap-2">
              {nonTableChannels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setSelectedChannelId(ch.id)}
                  className={`rounded-xl border py-2.5 px-3 text-sm font-semibold transition-colors ${
                    effectiveChannelId === ch.id
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary-hover)]'
                      : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]'
                  }`}
                >
                  {ch.name}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Müşteri adı (opsiyonel)"
              className="w-full rounded-xl border border-[var(--color-border)] px-3.5 py-2.5 text-sm"
            />
            <input
              type="tel"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="Telefon (opsiyonel)"
              className="w-full rounded-xl border border-[var(--color-border)] px-3.5 py-2.5 text-sm"
            />
            <input
              type="text"
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
              placeholder="Adres (opsiyonel)"
              className="w-full rounded-xl border border-[var(--color-border)] px-3.5 py-2.5 text-sm"
            />
            <input
              type="text"
              value={orderNote}
              onChange={(e) => setOrderNote(e.target.value)}
              placeholder="Platform sipariş no / not"
              className="w-full rounded-xl border border-[var(--color-border)] px-3.5 py-2.5 text-sm"
            />

            <button
              type="submit"
              disabled={openOrderMutation.isPending || !effectiveChannelId}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] py-3 text-sm font-bold text-white hover:bg-[var(--color-primary-hover)]"
            >
              <Plus className="w-4 h-4" />
              Siparişi Aç
            </button>
          </form>

          {/* Open delivery / platform orders */}
          <div className="lg:col-span-7 space-y-3">
            <h2 className="font-bold text-base">
              Açık Paket & Platform Siparişleri ({nonTableOpenOrders.length})
            </h2>

            {nonTableOpenOrders.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--color-border)] bg-[var(--color-surface)] p-8 text-center text-sm text-[var(--color-text-muted)]">
                Şu anda açık paket veya platform siparişi yok.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {nonTableOpenOrders.map((order) => (
                  <button
                    key={order.id}
                    type="button"
                    onClick={() => navigate(`/orders/${order.id}`)}
                    className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-left hover:border-amber-300 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <StatusBadge tone="info">
                        {order.channel?.name ?? 'Paket'}
                      </StatusBadge>
                      <span className="text-xs text-[var(--color-text-muted)]">
                        #{order.orderNo} · {formatTime(order.openedAt)}
                      </span>
                    </div>
                    <div className="mt-2 font-bold text-sm text-[var(--color-text)]">
                      {order.customerName || order.note || `Sipariş #${order.orderNo}`}
                    </div>
                    {order.customerPhone && (
                      <div className="text-xs text-[var(--color-text-muted)]">
                        {order.customerPhone}
                      </div>
                    )}
                    <div className="mt-3 flex items-center justify-between text-sm">
                      <span className="text-[var(--color-text-muted)]">Kalan</span>
                      <strong className="text-base">
                        {formatKurus(order.balance.remainingKurus)}
                      </strong>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'history' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setHistoryStatus('closed')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold border ${
                  historyStatus === 'closed'
                    ? 'bg-[var(--color-text)] text-white border-[var(--color-text)]'
                    : 'bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)]'
                }`}
              >
                Kapanmış Adisyonlar
              </button>
              <button
                type="button"
                onClick={() => setHistoryStatus('cancelled')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold border ${
                  historyStatus === 'cancelled'
                    ? 'bg-[var(--color-text)] text-white border-[var(--color-text)]'
                    : 'bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)]'
                }`}
              >
                İptal Edilenler
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] divide-y divide-[var(--color-border)]">
            {historyOrdersQuery.isLoading ? (
              <div className="p-8 text-center text-sm text-[var(--color-text-muted)]">
                Geçmiş adisyonlar yükleniyor...
              </div>
            ) : (historyOrdersQuery.data?.orders.length ?? 0) === 0 ? (
              <div className="p-8 text-center text-sm text-[var(--color-text-muted)]">
                Bu durumda kayıtlı adisyon bulunmuyor.
              </div>
            ) : (
              historyOrdersQuery.data!.orders.slice(0, 40).map((order) => (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => navigate(`/orders/${order.id}`)}
                  className="w-full p-3.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--color-surface-muted)] transition-colors"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm">
                        #{order.orderNo} —{' '}
                        {order.table ? `Masa ${order.table.name}` : order.channel?.name}
                      </span>
                      <StatusBadge
                        tone={order.status === 'closed' ? 'success' : 'danger'}
                      >
                        {ORDER_STATUS_LABELS[order.status]}
                      </StatusBadge>
                    </div>
                    <div className="text-xs text-[var(--color-text-muted)] mt-0.5">
                      {formatDateTime(order.closedAt ?? order.openedAt)}
                      {order.customerName ? ` · ${order.customerName}` : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-bold text-sm">
                      {formatKurus(order.totalKurus)}
                    </div>
                    {order.balance.refundedKurus > 0 && (
                      <div className="text-[11px] font-medium text-[var(--color-danger)]">
                        İade: -{formatKurus(order.balance.refundedKurus)}
                      </div>
                    )}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
