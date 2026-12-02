import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Server, UtensilsCrossed } from 'lucide-react';
import { PinPad } from '../components/PinPad';
import { useAuth } from '../context/AuthContext';
import { api, ApiError } from '../lib/api';
import {
  getServerBaseUrl,
  isNativeCapacitor,
  setServerBaseUrl,
} from '../lib/server-url';

export function LoginPage() {
  const { user, loginWithPin, sessionNotice, clearSessionNotice } = useAuth();
  const navigate = useNavigate();

  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initialServerUrl = getServerBaseUrl();
  const [showServerConfig, setShowServerConfig] = useState<boolean>(
    () => isNativeCapacitor() && !initialServerUrl,
  );
  const [serverInput, setServerInput] = useState<string>(initialServerUrl);
  const [serverStatus, setServerStatus] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [testingServer, setTestingServer] = useState(false);

  useEffect(() => {
    if (user) {
      navigate('/', { replace: true });
    }
  }, [user, navigate]);

  const handlePinChange = async (next: string) => {
    setError(null);
    clearSessionNotice();
    setPin(next);

    if (next.length === 4) {
      setSubmitting(true);
      try {
        await loginWithPin(next);
        navigate('/', { replace: true });
      } catch (err) {
        setPin('');
        if (err instanceof ApiError) {
          setError(err.message);
        } else {
          setError('Sunucuya bağlanılamadı. Kasa sunucu adresini kontrol edin.');
        }
      } finally {
        setSubmitting(false);
      }
    }
  };

  const handleSaveServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerStatus(null);
    setTestingServer(true);

    try {
      const trimmed = serverInput.trim();
      const health = await api.checkHealth(trimmed);
      if (health.status !== 'ok') {
        throw new Error('Sunucu sağlıklı yanıt vermedi.');
      }
      const saved = setServerBaseUrl(trimmed);
      setServerInput(saved);
      if (saved && saved !== window.location.origin) {
        window.location.replace(saved);
        return;
      }
      setServerStatus({
        tone: 'ok',
        text: saved ? `Bağlantı doğrulandı: ${saved}` : 'Yerel otomatik mod aktif.',
      });
    } catch {
      setServerStatus({
        tone: 'error',
        text: 'Kasa sunucusuna ulaşılamadı. IP, port (3001) ve Wi-Fi bağlantısını kontrol edin.',
      });
    } finally {
      setTestingServer(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg)] px-4 py-8">
      <div className="w-full max-w-sm rounded-3xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6 sm:p-8 shadow-sm">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-12 h-12 rounded-2xl bg-[var(--color-primary-soft)] text-[var(--color-primary)] flex items-center justify-center mb-3">
            <UtensilsCrossed className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-[var(--color-text)]">
            Personel Girişi
          </h1>
          <p className="text-sm text-[var(--color-text-muted)] mt-1">
            4 haneli PIN kodunuzu girin
          </p>
        </div>

        <PinPad
          value={pin}
          onChange={(next) => {
            void handlePinChange(next);
          }}
          disabled={submitting}
          error={error ?? sessionNotice}
        />

        <p className="mt-5 text-center text-xs text-[var(--color-text-muted)]">
          Demo PIN: 1111 Yönetici · 2222 Kasiyer · 3333 Garson
        </p>

        {/* Server address settings (essential for Android APK on LAN) */}
        <div className="mt-5 pt-4 border-t border-[var(--color-border)]">
          <button
            type="button"
            onClick={() => setShowServerConfig((v) => !v)}
            className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          >
            <Server className="w-3.5 h-3.5" />
            <span>
              Kasa Sunucusu: {getServerBaseUrl() || 'Otomatik (Yerel)'}
            </span>
          </button>

          {showServerConfig && (
            <form onSubmit={handleSaveServer} className="mt-3 space-y-2">
              <input
                type="text"
                value={serverInput}
                onChange={(e) => setServerInput(e.target.value)}
                placeholder="Örn: 192.168.1.50:3001"
                className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={testingServer}
                className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-[var(--color-text)] py-2 text-xs font-semibold text-white"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {testingServer ? 'Test ediliyor...' : 'Bağlantıyı Test Et ve Kaydet'}
              </button>
              {serverStatus && (
                <div
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                    serverStatus.tone === 'ok'
                      ? 'bg-[var(--color-success-soft)] text-[var(--color-success)]'
                      : 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
                  }`}
                >
                  {serverStatus.text}
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
