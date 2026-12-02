import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  Clock,
  Flame,
  Layers,
  TrendingDown,
  TrendingUp,
  Utensils,
} from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { formatDateTime, formatKurus, PAYMENT_METHOD_LABELS } from '../lib/format';

type RangePreset = 'today' | 'yesterday' | 'week' | 'month';
type LossTab = 'cancellations' | 'complimentary' | 'refunds';

const PRESET_LABELS: Array<{ key: RangePreset; label: string }> = [
  { key: 'today', label: 'Bugün' },
  { key: 'yesterday', label: 'Dün' },
  { key: 'week', label: 'Son 7 Gün' },
  { key: 'month', label: 'Bu Ay' },
];

export function ReportsPage() {
  const { token, user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [preset, setPreset] = useState<RangePreset>('today');
  const [lossTab, setLossTab] = useState<LossTab>('cancellations');

  const range = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);

    if (!isAdmin || preset === 'today') {
      return { fromMs: startOfToday.getTime(), toMs: Date.now() };
    }

    if (preset === 'yesterday') {
      const start = new Date(startOfToday);
      start.setDate(start.getDate() - 1);
      const end = new Date(startOfToday.getTime() - 1);
      return { fromMs: start.getTime(), toMs: end.getTime() };
    }

    if (preset === 'week') {
      const start = new Date(startOfToday);
      start.setDate(start.getDate() - 6);
      return { fromMs: start.getTime(), toMs: Date.now() };
    }

    // month
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    return { fromMs: start.getTime(), toMs: Date.now() };
  }, [preset, isAdmin]);

  const reportQuery = useQuery({
    queryKey: ['report', isAdmin ? preset : 'today', user?.role],
    queryFn: () => api.getSummaryReport(token!, isAdmin ? range : undefined),
    enabled: Boolean(token),
  });

  const report = reportQuery.data;
  const analytics = report?.managerAnalytics ?? null;

  const visibleHours = useMemo(() => {
    if (!analytics) return [];
    const active = analytics.hourlyTraffic.filter(
      (h) => h.orderCount > 0 || (h.hour >= 8 && h.hour <= 23),
    );
    return active;
  }, [analytics]);

  const maxHourSales = useMemo(
    () => Math.max(1, ...visibleHours.map((h) => h.netSalesKurus)),
    [visibleHours],
  );

  const totalCategorySales = useMemo(
    () =>
      (analytics?.salesByCategory ?? []).reduce((s, c) => s + c.totalKurus, 0),
    [analytics],
  );

  const topProductMaxSales = useMemo(
    () =>
      Math.max(1, ...(analytics?.topProducts ?? []).map((p) => p.totalKurus)),
    [analytics],
  );

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">
            {isAdmin ? 'Yönetici Kokpiti & Raporlar' : 'Günlük Kasa & Satış Özeti'}
          </h1>
          <p className="text-xs text-[var(--color-text-muted)]">
            {isAdmin
              ? 'Satış performansı, ürün/kategori dağılımı, saatlik yoğunluk ve kaçak/fire denetimi'
              : 'Bugünkü temel satış ve ödeme yöntemi özeti'}
          </p>
        </div>

        {isAdmin ? (
          <div className="flex flex-wrap gap-1.5 rounded-xl bg-[var(--color-surface)] p-1 border border-[var(--color-border)]">
            {PRESET_LABELS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setPreset(item.key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  preset === item.key
                    ? 'bg-[var(--color-primary)] text-white'
                    : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : (
          <StatusBadge tone="neutral">Yalnızca Bugün</StatusBadge>
        )}
      </div>

      {reportQuery.isLoading || !report ? (
        <div className="py-12 text-center text-sm text-[var(--color-text-muted)]">
          Rapor hesaplanıyor...
        </div>
      ) : (
        <>
          {/* KPI Cards */}
          {isAdmin && analytics ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[var(--color-text-muted)]">Net Satış</span>
                  {analytics.kpis.netSalesDeltaPercent !== null && (
                    <span
                      className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        analytics.kpis.netSalesDeltaPercent >= 0
                          ? 'bg-[var(--color-success-soft)] text-[var(--color-success)]'
                          : 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
                      }`}
                    >
                      {analytics.kpis.netSalesDeltaPercent >= 0 ? (
                        <TrendingUp className="w-3 h-3" />
                      ) : (
                        <TrendingDown className="w-3 h-3" />
                      )}
                      {analytics.kpis.netSalesDeltaPercent >= 0 ? '+' : ''}
                      {analytics.kpis.netSalesDeltaPercent}%
                    </span>
                  )}
                </div>
                <div className="mt-1 text-xl font-bold text-[var(--color-success)]">
                  {formatKurus(report.netSalesKurus)}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--color-text-muted)]">
                  Brüt: {formatKurus(report.grossSalesKurus)}
                </div>
              </div>

              <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
                <div className="text-xs text-[var(--color-text-muted)]">
                  Ortalama Adisyon
                </div>
                <div className="mt-1 text-xl font-bold">
                  {formatKurus(analytics.kpis.avgOrderKurus)}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--color-text-muted)]">
                  {report.closedOrderCount} kapalı · {report.openOrderCount} açık ·{' '}
                  {report.cancelledOrderCount} iptal
                </div>
              </div>

              <div className="rounded-2xl border border-amber-200 bg-[var(--color-primary-soft)]/50 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[var(--color-primary-hover)]">
                    Canlı Açık Masalar
                  </span>
                  <Utensils className="w-3.5 h-3.5 text-[var(--color-primary)]" />
                </div>
                <div className="mt-1 text-xl font-bold text-[var(--color-text)]">
                  {analytics.kpis.openTablesCount} masa
                </div>
                <div className="mt-0.5 text-[11px] font-semibold text-[var(--color-primary-hover)]">
                  Bekleyen: {formatKurus(analytics.kpis.openTablesPendingKurus)}
                </div>
              </div>

              <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[var(--color-text-muted)]">
                    Ort. Masa Süresi
                  </span>
                  <Clock className="w-3.5 h-3.5 text-[var(--color-text-muted)]" />
                </div>
                <div className="mt-1 text-xl font-bold">
                  {analytics.kpis.avgTableDurationMinutes !== null
                    ? `${analytics.kpis.avgTableDurationMinutes} dk`
                    : '—'}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--color-text-muted)]">
                  Kapanan masa adisyonları ortalaması
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
                <div className="text-xs text-[var(--color-text-muted)]">Net Satış</div>
                <div className="mt-1 text-xl font-bold text-[var(--color-success)]">
                  {formatKurus(report.netSalesKurus)}
                </div>
              </div>
              <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
                <div className="text-xs text-[var(--color-text-muted)]">Brüt Satış</div>
                <div className="mt-1 text-xl font-bold">
                  {formatKurus(report.grossSalesKurus)}
                </div>
              </div>
              <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
                <div className="text-xs text-[var(--color-text-muted)]">Toplam İndirim</div>
                <div className="mt-1 text-xl font-bold text-[var(--color-danger)]">
                  {formatKurus(report.discountTotalKurus)}
                </div>
              </div>
              <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
                <div className="text-xs text-[var(--color-text-muted)]">Adisyonlar</div>
                <div className="mt-1 text-xl font-bold">{report.orderCount}</div>
                <div className="text-[11px] text-[var(--color-text-muted)]">
                  {report.closedOrderCount} kapalı · {report.openOrderCount} açık ·{' '}
                  {report.cancelledOrderCount} iptal
                </div>
              </div>
            </div>
          )}

          {/* Manager-only: Top Products & Category Distribution */}
          {isAdmin && analytics && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-bold text-base flex items-center gap-2">
                    <Flame className="w-4 h-4 text-[var(--color-primary)]" />
                    En Çok Satan Ürünler (İlk 10)
                  </h2>
                </div>
                {analytics.topProducts.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[var(--color-text-muted)]">
                    Bu dönemde satış kaydı yok.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {analytics.topProducts.map((prod, idx) => {
                      const pct = Math.max(
                        6,
                        Math.round((prod.totalKurus / topProductMaxSales) * 100),
                      );
                      return (
                        <div key={prod.productId} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0 flex items-center gap-1.5">
                              <span className="font-bold text-[var(--color-text-muted)] w-4">
                                {idx + 1}.
                              </span>
                              <span className="font-semibold truncate">
                                {prod.productName}
                              </span>
                              <span className="text-[11px] text-[var(--color-text-muted)]">
                                ({prod.quantity} adet)
                              </span>
                            </div>
                            <strong className="shrink-0">
                              {formatKurus(prod.totalKurus)}
                            </strong>
                          </div>
                          <div className="h-2 rounded-full bg-[var(--color-surface-muted)] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[var(--color-primary)]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3">
                <h2 className="font-bold text-base flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[var(--color-info)]" />
                  Kategori Dağılımı
                </h2>
                {analytics.salesByCategory.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[var(--color-text-muted)]">
                    Bu dönemde kategori satış verisi yok.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {analytics.salesByCategory.map((cat) => {
                      const share =
                        totalCategorySales > 0
                          ? Math.round((cat.totalKurus / totalCategorySales) * 100)
                          : 0;
                      return (
                        <div key={cat.categoryId} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <div>
                              <span className="font-semibold">{cat.categoryName}</span>
                              <span className="ml-1.5 text-xs text-[var(--color-text-muted)]">
                                {cat.quantity} ürün · %{share}
                              </span>
                            </div>
                            <strong>{formatKurus(cat.totalKurus)}</strong>
                          </div>
                          <div className="h-2 rounded-full bg-[var(--color-surface-muted)] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[var(--color-info)]"
                              style={{ width: `${Math.max(4, share)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Manager-only: Hourly Traffic */}
          {isAdmin && analytics && (
            <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-base flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[var(--color-primary)]" />
                  Saatlik Yoğunluk
                </h2>
                {analytics.peakHour !== null && (
                  <StatusBadge tone="primary">
                    En Yoğun Saat: {String(analytics.peakHour).padStart(2, '0')}:00 –{' '}
                    {String((analytics.peakHour + 1) % 24).padStart(2, '0')}:00
                  </StatusBadge>
                )}
              </div>

              <div className="grid grid-cols-4 sm:grid-cols-8 md:grid-cols-16 gap-1.5 items-end pt-2">
                {visibleHours.map((slot) => {
                  const heightPct =
                    slot.netSalesKurus > 0
                      ? Math.max(14, Math.round((slot.netSalesKurus / maxHourSales) * 100))
                      : 4;
                  const isPeak = analytics.peakHour === slot.hour && slot.orderCount > 0;
                  return (
                    <div
                      key={slot.hour}
                      title={`${String(slot.hour).padStart(2, '0')}:00 — ${slot.orderCount} adisyon · ${formatKurus(slot.netSalesKurus)}`}
                      className="flex flex-col items-center gap-1"
                    >
                      <div className="text-[10px] font-semibold text-[var(--color-text-muted)]">
                        {slot.orderCount > 0 ? slot.orderCount : ''}
                      </div>
                      <div className="w-full h-24 rounded-lg bg-[var(--color-surface-muted)] flex items-end p-0.5">
                        <div
                          className={`w-full rounded-md transition-all ${
                            isPeak
                              ? 'bg-[var(--color-primary)]'
                              : slot.orderCount > 0
                                ? 'bg-amber-300'
                                : 'bg-slate-200'
                          }`}
                          style={{ height: `${heightPct}%` }}
                        />
                      </div>
                      <div className="text-[10px] font-medium text-[var(--color-text-muted)]">
                        {String(slot.hour).padStart(2, '0')}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Sales by Channel & Payments by Method (visible to both Cashier and Admin) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
              <h2 className="font-bold text-base mb-3">Kanal Bazlı Satışlar</h2>
              <div className="divide-y divide-[var(--color-border)]">
                {report.salesByChannel.map((ch) => (
                  <div
                    key={ch.channelId}
                    className="py-2.5 flex items-center justify-between text-sm"
                  >
                    <div>
                      <div className="font-semibold">{ch.name}</div>
                      <div className="text-xs text-[var(--color-text-muted)]">
                        {ch.orderCount} adisyon
                      </div>
                    </div>
                    <strong className="text-base">
                      {formatKurus(ch.netSalesKurus)}
                    </strong>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
              <h2 className="font-bold text-base mb-3">Ödeme Türüne Göre Kasa</h2>
              <div className="divide-y divide-[var(--color-border)]">
                {report.paymentsByMethod.map((row) => (
                  <div
                    key={row.method}
                    className="py-2.5 flex items-center justify-between text-sm"
                  >
                    <div>
                      <div className="font-semibold">
                        {PAYMENT_METHOD_LABELS[row.method]}
                      </div>
                      <div className="text-xs text-[var(--color-text-muted)]">
                        Tahsilat: {formatKurus(row.paidKurus)} · İade:{' '}
                        {formatKurus(row.refundedKurus)}
                      </div>
                    </div>
                    <strong className="text-base">{formatKurus(row.netKurus)}</strong>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Manager-only: Unified Loss / Fire Summary (Cancellations + Complimentary + Discounts + Refunds) */}
          {isAdmin && analytics && (
            <div className="rounded-2xl border border-red-200 bg-[var(--color-surface)] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-base flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[var(--color-danger)]" />
                  Kaçak & Fire Özeti
                </h2>
                <div className="text-sm font-bold text-[var(--color-danger)]">
                  Toplam: {formatKurus(analytics.lossSummary.totalLossKurus)}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl bg-[var(--color-danger-soft)]/60 p-3">
                  <div className="text-[11px] font-semibold text-[var(--color-danger)]">
                    İptaller ({analytics.lossSummary.cancelledItemsCount} adet)
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-[var(--color-text)]">
                    {formatKurus(analytics.lossSummary.cancelledItemsKurus)}
                  </div>
                </div>
                <div className="rounded-xl bg-[var(--color-info-soft)]/70 p-3">
                  <div className="text-[11px] font-semibold text-[var(--color-info)]">
                    İkramlar ({analytics.lossSummary.complimentaryCount} adet)
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-[var(--color-text)]">
                    {formatKurus(analytics.lossSummary.complimentaryKurus)}
                  </div>
                </div>
                <div className="rounded-xl bg-amber-50 p-3">
                  <div className="text-[11px] font-semibold text-amber-800">
                    İndirimler ({analytics.lossSummary.discountOrderCount} adisyon)
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-[var(--color-text)]">
                    {formatKurus(analytics.lossSummary.discountTotalKurus)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-100 p-3">
                  <div className="text-[11px] font-semibold text-[var(--color-text-muted)]">
                    İadeler ({analytics.lossSummary.refundCount} işlem)
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-[var(--color-text)]">
                    {formatKurus(analytics.lossSummary.refundTotalKurus)}
                  </div>
                </div>
              </div>

              <div className="flex gap-1.5 border-b border-[var(--color-border)] pb-2">
                {(
                  [
                    ['cancellations', `İptaller (${report.cancellations.items.length})`],
                    [
                      'complimentary',
                      `İkramlar (${analytics.lossSummary.complimentaryItems.length})`,
                    ],
                    ['refunds', `İadeler (${analytics.lossSummary.refunds.length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setLossTab(key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      lossTab === key
                        ? 'bg-[var(--color-text)] text-white'
                        : 'bg-[var(--color-surface-muted)] text-[var(--color-text-muted)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {lossTab === 'cancellations' && (
                <>
                  {report.cancellations.items.length === 0 ? (
                    <p className="py-4 text-center text-xs text-[var(--color-text-muted)]">
                      Bu aralıkta iptal edilen ürün kaydı yok.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--color-border)]">
                      {report.cancellations.items.map((item) => (
                        <div
                          key={item.orderItemId}
                          className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm"
                        >
                          <div>
                            <div className="font-semibold">
                              {item.quantity}x {item.productName}
                            </div>
                            <div className="text-xs text-[var(--color-text-muted)]">
                              {item.locationName}
                              {item.orderNo ? ` (#${item.orderNo})` : ''} · İptal eden:{' '}
                              {item.cancelledByName} · {formatDateTime(item.cancelledAt)}
                            </div>
                            {item.reason && (
                              <div className="text-xs text-[var(--color-danger)]">
                                Sebep: {item.reason}
                              </div>
                            )}
                          </div>
                          <strong className="text-[var(--color-danger)]">
                            {formatKurus(item.totalKurus)}
                          </strong>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {lossTab === 'complimentary' && (
                <>
                  {analytics.lossSummary.complimentaryItems.length === 0 ? (
                    <p className="py-4 text-center text-xs text-[var(--color-text-muted)]">
                      Bu aralıkta ikram kaydı yok.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--color-border)]">
                      {analytics.lossSummary.complimentaryItems.map((item) => (
                        <div
                          key={item.orderItemId}
                          className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm"
                        >
                          <div>
                            <div className="font-semibold">
                              {item.quantity}x {item.productName}
                            </div>
                            <div className="text-xs text-[var(--color-text-muted)]">
                              {item.locationName}
                              {item.orderNo ? ` (#${item.orderNo})` : ''} ·{' '}
                              {formatDateTime(item.createdAt)}
                            </div>
                            {item.reason && (
                              <div className="text-xs text-[var(--color-info)]">
                                Not: {item.reason}
                              </div>
                            )}
                          </div>
                          <strong className="text-[var(--color-info)]">
                            {formatKurus(item.totalKurus)}
                          </strong>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {lossTab === 'refunds' && (
                <>
                  {analytics.lossSummary.refunds.length === 0 ? (
                    <p className="py-4 text-center text-xs text-[var(--color-text-muted)]">
                      Bu aralıkta iade kaydı yok.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--color-border)]">
                      {analytics.lossSummary.refunds.map((ref) => (
                        <div
                          key={ref.paymentId}
                          className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm"
                        >
                          <div>
                            <div className="font-semibold">
                              {PAYMENT_METHOD_LABELS[ref.method]} İadesi
                              {ref.orderNo ? ` (#${ref.orderNo})` : ''}
                            </div>
                            <div className="text-xs text-[var(--color-text-muted)]">
                              İşlemi yapan: {ref.createdByName} ·{' '}
                              {formatDateTime(ref.createdAt)}
                            </div>
                            {ref.reason && (
                              <div className="text-xs text-[var(--color-danger)]">
                                Sebep: {ref.reason}
                              </div>
                            )}
                          </div>
                          <strong className="text-[var(--color-danger)]">
                            -{formatKurus(ref.amountKurus)}
                          </strong>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
