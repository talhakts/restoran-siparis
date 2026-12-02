import { Delete } from 'lucide-react';

interface PinPadProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  error?: string | null;
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function PinPad({ value, onChange, disabled = false, error }: PinPadProps) {
  const pushDigit = (digit: string) => {
    if (disabled || value.length >= 4) return;
    onChange(value + digit);
  };

  const removeLast = () => {
    if (disabled || value.length === 0) return;
    onChange(value.slice(0, -1));
  };

  const clearAll = () => {
    if (disabled) return;
    onChange('');
  };

  return (
    <div className="w-full max-w-xs mx-auto">
      {/* 4-dot PIN display */}
      <div className="flex items-center justify-center gap-4 mb-5">
        {[0, 1, 2, 3].map((idx) => {
          const filled = idx < value.length;
          return (
            <div
              key={idx}
              className={`w-4 h-4 rounded-full border-2 transition-all ${
                filled
                  ? 'bg-[var(--color-primary)] border-[var(--color-primary)] scale-110'
                  : 'border-[var(--color-border)] bg-transparent'
              }`}
            />
          );
        })}
      </div>

      {error && (
        <div className="mb-4 rounded-xl bg-[var(--color-danger-soft)] px-3 py-2 text-center text-sm font-medium text-[var(--color-danger)]">
          {error}
        </div>
      )}

      {/* Numeric keypad */}
      <div className="grid grid-cols-3 gap-3">
        {DIGITS.map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={disabled}
            onClick={() => pushDigit(digit)}
            className="h-16 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] text-2xl font-semibold text-[var(--color-text)] shadow-xs active:scale-95 transition-transform hover:bg-[var(--color-surface-muted)]"
          >
            {digit}
          </button>
        ))}

        <button
          type="button"
          disabled={disabled || value.length === 0}
          onClick={clearAll}
          className="h-16 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] text-sm font-semibold text-[var(--color-text-muted)] active:scale-95 transition-transform"
        >
          Temizle
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => pushDigit('0')}
          className="h-16 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] text-2xl font-semibold text-[var(--color-text)] shadow-xs active:scale-95 transition-transform hover:bg-[var(--color-surface-muted)]"
        >
          0
        </button>

        <button
          type="button"
          disabled={disabled || value.length === 0}
          onClick={removeLast}
          aria-label="Sil"
          className="h-16 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] flex items-center justify-center text-[var(--color-text-muted)] active:scale-95 transition-transform"
        >
          <Delete className="w-6 h-6" />
        </button>
      </div>
    </div>
  );
}
