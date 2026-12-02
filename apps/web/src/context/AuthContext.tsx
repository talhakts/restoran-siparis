import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, type AuthUser } from '../lib/api';

const TOKEN_STORAGE_KEY = 'restoran_pos_token';

interface AuthContextValue {
  token: string | null;
  user: AuthUser | null;
  isLoading: boolean;
  sessionNotice: string | null;
  clearSessionNotice: () => void;
  loginWithPin: (pin: string) => Promise<AuthUser>;
  logout: (notice?: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() =>
    sessionStorage.getItem(TOKEN_STORAGE_KEY),
  );
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(() => Boolean(token));
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  const logout = useCallback(
    (notice?: string) => {
      const currentToken = sessionStorage.getItem(TOKEN_STORAGE_KEY);
      if (currentToken && !notice) {
        void api.logout(currentToken).catch(() => {
          // Best-effort server logout
        });
      }
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      setToken(null);
      setUser(null);
      setIsLoading(false);
      if (notice) {
        setSessionNotice(notice);
      }
    },
    [],
  );

  useEffect(() => {
    if (!token) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    api
      .me(token)
      .then((res) => {
        if (!cancelled) {
          setUser(res.user);
          setIsLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          logout('Oturumunuz sonlandırıldı. Lütfen tekrar giriş yapın.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token, logout]);

  const loginWithPin = useCallback(async (pin: string) => {
    const res = await api.pinLogin(pin);
    sessionStorage.setItem(TOKEN_STORAGE_KEY, res.token);
    setSessionNotice(null);
    setToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const value = useMemo(
    () => ({
      token,
      user,
      isLoading,
      sessionNotice,
      clearSessionNotice,
      loginWithPin,
      logout,
    }),
    [token, user, isLoading, sessionNotice, clearSessionNotice, loginWithPin, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
