import { getOfflineCache, setOfflineCache } from './offlineDb';

// Held strictly in JS memory (never in localStorage/sessionStorage)
let memoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function setUnauthorizedHandler(handler: () => void): void {
  unauthorizedHandler = handler;
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit & { cacheKey?: string } = {}
): Promise<T> {
  const { cacheKey, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);
  if (!reqHeaders.has('Content-Type') && rest.body) {
    reqHeaders.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    reqHeaders.set('Authorization', `Bearer ${memoryToken}`);
  }

  try {
    const res = await fetch(url, { ...rest, headers: reqHeaders });
    if (res.status === 401) {
      memoryToken = null;
      unauthorizedHandler?.();
      const errBody = await res.json().catch(() => ({ error: 'Session expired. Please sign in again.' }));
      throw new Error(errBody.error || 'Session expired.');
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }

    if (cacheKey && (!rest.method || rest.method.toUpperCase() === 'GET')) {
      void setOfflineCache(cacheKey, data);
    }
    return data as T;
  } catch (err) {
    if (cacheKey && (!rest.method || rest.method.toUpperCase() === 'GET')) {
      const cached = await getOfflineCache<T>(cacheKey);
      if (cached !== null) {
        return cached;
      }
    }
    throw err;
  }
}
