import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'Beklenmeyen bir arayüz hatası oluştu.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('UI ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg)] px-4">
          <div className="w-full max-w-sm rounded-3xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6 text-center space-y-4">
            <h1 className="text-lg font-bold text-[var(--color-danger)]">
              Ekran yüklenirken hata oluştu
            </h1>
            <p className="text-xs text-[var(--color-text-muted)] break-words">
              {this.state.message}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  window.location.href = '/';
                }}
                className="flex-1 rounded-xl border border-[var(--color-border)] py-2.5 text-sm font-semibold"
              >
                Ana Sayfa
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="flex-1 rounded-xl bg-[var(--color-primary)] py-2.5 text-sm font-bold text-white"
              >
                Yenile
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
