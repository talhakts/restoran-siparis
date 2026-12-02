import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { RefreshCw, Server, WifiOff } from 'lucide-react';
import {
  getServerBaseUrl,
  isNativeCapacitor,
  normalizeServerUrl,
  setServerBaseUrl,
} from '../lib/server-url';

async function probeServerHealth(baseUrl: string, timeoutMs = 3000): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/api/health`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { status?: string };
    return data.status === 'ok';
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * When running inside the Capacitor APK's bundled localhost shell, automatically
 * connects and redirects the WebView to the live cashier server so UI updates
 * never require reinstalling the APK.
 */
export function LiveServerGate({ children }: { children: ReactNode }) {
  const shouldGate =
    isNativeCapacitor() && window.location.hostname === 'localhost';

  const [savedUrl, setSavedUrl] = useState<string>(() => getServerBaseUrl());
  const [inputUrl, setInputUrl] = useState<string>(() => getServerBaseUrl());
  const [phase, setPhase] = useState<'checking' | 'setup' | 'offline'>(() =>
    getServerBaseUrl() ? 'checking' : 'setup',
  );
  const [errorText, setErrorText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const connectToUrl = useCallback(async (rawUrl: string) => {
    const normalized = normalizeServerUrl(rawUrl);
    if (!normalized) {
      setPhase('setup');
      setErrorText('Lütfen kasa sunucusunun IP ve port adresini girin.');
      return;
    }

    setBusy(true);
    setErrorText(null);
    const ok = await probeServerHealth(normalized);
    if (ok) {
      setServerBaseUrl(normalized);
      setSavedUrl(normalized);
      // Load the live UI directly from the cashier PC inside the WebView
      window.location.replace(normalized);
      return;
    }

    setBusy(false);
    setPhase('offline');
    setErrorText(
      `Kasa sunucusuna ulaşılamadı (${normalized}). Bilgisayarda sunucunun açık ve aynı Wi-Fi ağında olduğundan emin olun.`,
    );
  }, []);

  useEffect(() => {
    if (!shouldGate) return;
    if (!savedUrl) {
      setPhase('setup');
      return;
    }
    void connectToUrl(savedUrl);
  }, [shouldGate, savedUrl, connectToUrl]);

  if (!shouldGate) {
    return <>{children}</>;
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg)] px-4 py-8">
      <div className="w-full max-w-sm rounded-3xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6 sm:p-8 shadow-sm space-y-5">
        <div className="flex flex-col items-center text-center">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center mb-3 ${
              phase === 'offline'
                ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
                : 'bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
            }`}
          >
            {phase === 'offline' ? (
              <WifiOff className="w-6 h-6" />
            ) : (
              <Server className="w-6 h-6" />
            )}
          </div>
          <h1 className="text-xl font-bold text-[var(--color-text)]">
            {phase === 'checking'
              ? 'Kasa Sunucusuna Bağlanılıyor...'
              : phase === 'offline'
                ? 'Bağlantı Kurulamadı'
                : 'Kasa Sunucusu Kurulumu'}
          </h1>
          <p className="text-xs text-[var(--color-text-muted)] mt-1">
            {phase === 'checking'
              ? savedUrl
              : 'Kasadaki bilgisayarın yerel IP ve port adresini girin'}
          </p>
        </div>

        {errorText && (
          <div className="rounded-xl bg-[var(--color-danger-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--color-danger)]">
            {errorText}
          </div>
        )}

        {phase !== 'checking' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void connectToUrl(inputUrl);
            }}
            className="space-y-3"
          >
            <input
              type="text"
              value={inputUrl}
              onChange={(e) => setInputUrl(e.target.value)}
              placeholder="Örn: 172.26.34.245:3001"
              className="w-full rounded-xl border border-[var(--color-border)] px-3.5 py-3 text-sm font-medium"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-[var(--color-primary)] py-3 text-sm font-bold text-white hover:bg-[var(--color-primary-hover)]"
            >
              <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              {busy ? 'Bağlanılıyor...' : 'Bağlan'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
