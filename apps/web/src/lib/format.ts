import type {
  OrderStatus,
  PaymentMethod,
  PrintJobStatus,
  UserRole,
} from '@restoran/shared';

export function formatKurus(kurus: number): string {
  const negative = kurus < 0;
  const abs = Math.abs(Math.trunc(kurus));
  const lira = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const liraFormatted = lira.toLocaleString('tr-TR');
  return `${negative ? '-' : ''}${liraFormatted},${frac} ₺`;
}

export function formatTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy} ${formatTime(ms)}`;
}

export function getElapsedMinutes(sinceMs: number, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - sinceMs) / 60_000));
}

export function formatElapsedMinutes(sinceMs: number, nowMs: number): string {
  const totalMin = getElapsedMinutes(sinceMs, nowMs);
  if (totalMin < 1) return '<1 dk';
  if (totalMin < 60) return `${totalMin} dk`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hours} sa ${mins} dk` : `${hours} sa`;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Yönetici',
  cashier: 'Kasiyer',
  waiter: 'Garson',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Nakit',
  card: 'Kart (POS)',
  online_platform: 'Online Platform',
  other: 'Diğer',
};

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  open: 'Açık',
  closed: 'Kapandı',
  cancelled: 'İptal',
};

export const PRINT_JOB_STATUS_LABELS: Record<PrintJobStatus, string> = {
  pending: 'Kuyrukta',
  printing: 'Yazdırılıyor',
  done: 'Tamamlandı',
  failed: 'Hatalı',
};
