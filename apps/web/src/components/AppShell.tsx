import { useCallback, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  LayoutGrid,
  LogOut,
  PackageX,
  Printer,
  Settings,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ROLE_LABELS } from '../lib/format';
import { useLiveUpdates } from '../lib/ws';
import { StatusBadge } from './StatusBadge';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutGrid;
  roles?: ReadonlyArray<'admin' | 'cashier' | 'waiter'>;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Masalar', icon: LayoutGrid },
  { to: '/stock', label: 'Stok', icon: PackageX, roles: ['cashier', 'admin'] },
  { to: '/reports', label: 'Raporlar', icon: BarChart3, roles: ['cashier', 'admin'] },
  { to: '/print-jobs', label: 'Yazıcılar', icon: Printer },
  { to: '/admin', label: 'Yönetim', icon: Settings, roles: ['admin'] },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { token, user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [printAlert, setPrintAlert] = useState<string | null>(null);

  const handlePrintFailed = useCallback((msg: string) => {
    setPrintAlert(msg);
  }, []);

  const handleSessionReplaced = useCallback(() => {
    logout('Bu hesap başka bir cihazdan açıldığı için oturumunuz sonlandırıldı.');
    navigate('/login', { replace: true });
  }, [logout, navigate]);

  const wsStatus = useLiveUpdates(token, handlePrintFailed, handleSessionReplaced);

  const visibleNav = NAV_ITEMS.filter(
    (item) => !item.roles || (user && item.roles.includes(user.role)),
  );

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--color-bg)]">
      {/* Top header */}
      <header className="sticky top-0 z-30 border-b border-[var(--color-border)] bg-[var(--color-surface)]/95 backdrop-blur">
        <div className="mx-auto max-w-6xl px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <Link to="/" className="font-bold text-lg tracking-tight text-[var(--color-text)]">
              Adisyon<span className="text-[var(--color-primary)]">POS</span>
            </Link>

            {/* Desktop navigation */}
            <nav className="hidden md:flex items-center gap-1">
              {visibleNav.map((item) => {
                const active =
                  item.to === '/'
                    ? location.pathname === '/' || location.pathname.startsWith('/orders/')
                    : location.pathname.startsWith(item.to);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium transition-colors ${
                      active
                        ? 'bg-[var(--color-primary-soft)] text-[var(--color-primary-hover)]'
                        : 'text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <span
              title={
                wsStatus === 'connected'
                  ? 'Canlı bağlantı aktif'
                  : 'Yeniden bağlanıyor...'
              }
              className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium ${
                wsStatus === 'connected'
                  ? 'bg-[var(--color-success-soft)] text-[var(--color-success)]'
                  : 'bg-[var(--color-primary-soft)] text-[var(--color-primary-hover)]'
              }`}
            >
              {wsStatus === 'connected' ? (
                <Wifi className="w-3.5 h-3.5" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">
                {wsStatus === 'connected' ? 'Canlı' : 'Bağlanıyor'}
              </span>
            </span>

            {user && (
              <div className="hidden sm:flex items-center gap-1.5">
                <span className="text-sm font-medium text-[var(--color-text)]">
                  {user.name}
                </span>
                <StatusBadge tone="neutral">{ROLE_LABELS[user.role]}</StatusBadge>
              </div>
            )}

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-border)] px-2.5 py-1.5 text-xs font-semibold text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] hover:text-[var(--color-text)]"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Çıkış</span>
            </button>
          </div>
        </div>

        {/* Live printer error banner */}
        {printAlert && (
          <div className="bg-[var(--color-danger)] text-white px-4 py-2 text-sm">
            <div className="mx-auto max-w-6xl flex items-center justify-between gap-2">
              <Link
                to="/print-jobs"
                onClick={() => setPrintAlert(null)}
                className="flex items-center gap-2 font-medium underline-offset-2 hover:underline"
              >
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{printAlert} — Kuyruğa gitmek için dokunun</span>
              </Link>
              <button
                type="button"
                onClick={() => setPrintAlert(null)}
                aria-label="Kapat"
                className="p-1 rounded hover:bg-white/15"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main content */}
      <main className="flex-1 mx-auto w-full max-w-6xl px-3 sm:px-4 pt-4 pb-24 md:pb-8">
        {children}
      </main>

      {/* Mobile bottom navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--color-border)] bg-[var(--color-surface)]">
        <div
          className="grid h-16"
          style={{ gridTemplateColumns: `repeat(${visibleNav.length}, minmax(0, 1fr))` }}
        >
          {visibleNav.map((item) => {
            const active =
              item.to === '/'
                ? location.pathname === '/' || location.pathname.startsWith('/orders/')
                : location.pathname.startsWith(item.to);
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex flex-col items-center justify-center gap-1 text-xs font-semibold ${
                  active
                    ? 'text-[var(--color-primary)]'
                    : 'text-[var(--color-text-muted)]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
