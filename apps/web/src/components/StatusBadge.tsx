import type { ReactNode } from 'react';

type BadgeTone = 'neutral' | 'primary' | 'success' | 'danger' | 'info';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
  primary:
    'bg-[var(--color-primary-soft)] text-[var(--color-primary-hover)] border-amber-200',
  success:
    'bg-[var(--color-success-soft)] text-[var(--color-success)] border-emerald-200',
  danger:
    'bg-[var(--color-danger-soft)] text-[var(--color-danger)] border-red-200',
  info: 'bg-[var(--color-info-soft)] text-[var(--color-info)] border-blue-200',
};

export function StatusBadge({
  tone = 'neutral',
  children,
}: {
  tone?: BadgeTone;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TONE_CLASSES[tone]}`}
    >
      {children}
    </span>
  );
}
