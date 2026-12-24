import type { OutboxItem } from '../shared/types';
import { cacheGet, cacheSet, enqueueOutbox, listOutbox, removeOutboxItem, updateOutboxItem } from './offline';

let memoryToken = '';

export function setAuthToken(token: string): void {
  memoryToken = token;
}

export function clearAuthToken(): void {
  memoryToken = '';
}

export function getAuthToken(): string {
  return memoryToken;
}

export function resolveApiUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const rawBase = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || '';
  const base = rawBase.trim().replace(/\/+$/, '');
  if (!base) return url;
  return `${base}${url.startsWith('/') ? url : `/${url}`}`;
}

export async function apiFetch<T = Record<string, unknown>>(
  url: string,
  options: RequestInit & { cacheKey?: string; offlineLabel?: string; tenantId?: string } = {},
): Promise<T> {
  const { cacheKey, offlineLabel, tenantId, ...init } = options;
  const headers = new Headers(init.headers || {});
  headers.set('X-Requested-With', 'ORVEX');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const method = (init.method || 'GET').toUpperCase();
  const isIdempotent = method === 'GET' || method === 'HEAD' || method === 'DELETE';

  const executeFetch = async () => {
    const res = await fetch(resolveApiUrl(url), {
      ...init,
      headers,
      credentials: 'include',
    });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text || 'استجابة غير متوقعة من الخادم' };
    }
    if (!res.ok) {
      throw new Error(String(data.error || `خطأ (${res.status})`));
    }
    if (cacheKey && method === 'GET') {
      await cacheSet(cacheKey, data);
    }
    return data as T;
  };

  try {
    try {
      return await executeFetch();
    } catch (firstErr) {
      const isTransientNetErr =
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        firstErr instanceof TypeError &&
        /fetch|network|load/i.test(firstErr.message);
      if (isIdempotent && isTransientNetErr) {
        await new Promise((r) => setTimeout(r, 300));
        return await executeFetch();
      }
      throw firstErr;
    }
  } catch (err) {
    // Offline GET fallback from IndexedDB cache
    if (cacheKey && method === 'GET') {
      const cached = await cacheGet<T>(cacheKey);
      if (cached) return cached;
    }

    // Offline POST queueing into Outbox
    const QUEUEABLE_ENDPOINTS = new Set(['/api/docs/post', '/api/docs/draft', '/api/visits', '/api/tasks', '/api/parties', '/api/hr/attendance']);
    const isNetworkErr =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      (err instanceof TypeError && /fetch|network|load/i.test(err.message));
    if (isNetworkErr && method === 'POST' && QUEUEABLE_ENDPOINTS.has(url) && tenantId && init.body) {
      const payload = JSON.parse(String(init.body)) as Record<string, unknown>;
      const providedOpId =
        (typeof payload.opId === 'string' && payload.opId.trim()) ||
        headers.get('x-op-id')?.trim() ||
        '';
      const opId = providedOpId || crypto.randomUUID();
      const queued: OutboxItem = {
        id: opId,
        tenantId,
        endpoint: url,
        method: 'POST',
        payload: { ...payload, opId },
        label: offlineLabel || `عملية (${String(payload.kind || payload.type || payload.title || 'عملية')})`,
        status: 'pending',
        tries: 0,
        createdAt: new Date().toISOString(),
      };
      await enqueueOutbox(queued);
      return { queuedOffline: true, opId } as unknown as T;
    }
    if (isNetworkErr) {
      throw new Error('تعذر الاتصال بالخادم — يرجى التحقق من الشبكة والمحاولة مرة أخرى.');
    }
    throw err;
  }
}

export async function syncPendingOutbox(tenantId: string): Promise<{ synced: number; conflicts: number }> {
  if (!navigator.onLine) return { synced: 0, conflicts: 0 };
  const items = await listOutbox(tenantId);
  const pending = items.filter((i) => i.status === 'pending');
  if (pending.length === 0) return { synced: 0, conflicts: 0 };

  const resp = await apiFetch<{ results: Array<{ id: string; status: 'sent' | 'conflict'; error?: string }> }>('/api/sync/push', {
    method: 'POST',
    body: JSON.stringify({
      ops: pending.map((p) => ({ id: p.id, endpoint: p.endpoint, payload: p.payload })),
    }),
  });

  let synced = 0;
  let conflicts = 0;
  for (const r of resp.results || []) {
    const orig = pending.find((p) => p.id === r.id);
    if (!orig) continue;
    if (r.status === 'sent') {
      await removeOutboxItem(r.id);
      synced++;
    } else {
      await updateOutboxItem({
        ...orig,
        status: 'conflict',
        tries: orig.tries + 1,
        lastError: r.error || 'تعارض عند المزامنة',
      });
      conflicts++;
    }
  }
  return { synced, conflicts };
}
