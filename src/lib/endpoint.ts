function getBackendOrigin(): string {
  const raw = import.meta.env.VITE_BACKEND_URL;
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\/+$/, '');
}

export function getApiUrl(path: string): string {
  const origin = getBackendOrigin();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return origin ? `${origin}${normalizedPath}` : normalizedPath;
}

export function getLiveWsUrl(): string {
  const origin = getBackendOrigin();
  if (origin) {
    try {
      const parsed = new URL(origin);
      const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProtocol}//${parsed.host}/ws/live`;
    } catch {
      // Fall back to same-origin if VITE_BACKEND_URL is malformed
    }
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws/live`;
}
