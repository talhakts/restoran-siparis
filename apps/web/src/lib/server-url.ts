const SERVER_URL_STORAGE_KEY = 'restoran_pos_server_url';

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }

  const withProtocol =
    trimmed.startsWith('http://') || trimmed.startsWith('https://')
      ? trimmed
      : `http://${trimmed}`;

  return withProtocol.replace(/\/+$/, '');
}

export function getServerBaseUrl(): string {
  try {
    return normalizeServerUrl(localStorage.getItem(SERVER_URL_STORAGE_KEY) ?? '');
  } catch {
    return '';
  }
}

export function setServerBaseUrl(raw: string): string {
  const normalized = normalizeServerUrl(raw);
  try {
    if (normalized) {
      localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized);
    } else {
      localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
  return normalized;
}

export function buildApiUrl(path: string, baseOverride?: string): string {
  const base =
    baseOverride !== undefined
      ? normalizeServerUrl(baseOverride)
      : getServerBaseUrl();
  return base ? `${base}${path}` : path;
}

export function buildWsUrl(token: string): string {
  const base = getServerBaseUrl();
  if (base) {
    const url = new URL(base);
    const wsProtocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProtocol}//${url.host}/ws?token=${encodeURIComponent(token)}`;
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
}

export function isNativeCapacitor(): boolean {
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  return win.Capacitor?.isNativePlatform?.() === true;
}
