import type { OutboxItem, TenantSettings, UserSession } from '../shared/types';
import {
  cacheGet,
  cacheSet,
  enqueueOutbox,
  extractOutboxCreatedRefs,
  extractOutboxDepRefs,
  listOutbox,
  removeOutboxItem,
  sortOutboxOldestFirst,
  updateOutboxItem,
} from './offline';

const TOKEN_KEY = 'orvex_auth_token';
const SESSION_KEY = 'orvex_cached_session';

let memoryToken = '';

export function setAuthToken(token: string): void {
  memoryToken = token;
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function clearAuthToken(): void {
  memoryToken = '';
  try {
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function getAuthToken(): string {
  if (memoryToken) return memoryToken;
  try {
    const stored = window.localStorage.getItem(TOKEN_KEY);
    if (stored) {
      memoryToken = stored;
      return stored;
    }
  } catch {
    // Ignore storage errors
  }
  return '';
}

export interface CachedAuthSession {
  token: string;
  user: UserSession;
  settings: TenantSettings;
  cachedAt: string;
}

export function saveCachedSession(data: { token?: string; user: UserSession; settings?: TenantSettings }): void {
  try {
    const existing = getCachedSession();
    const token = data.token || getAuthToken() || existing?.token || '';
    const payload: CachedAuthSession = {
      token,
      user: data.user,
      settings: data.settings || existing?.settings || ({} as TenantSettings),
      cachedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota errors
  }
}

export function getCachedSession(): CachedAuthSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CachedAuthSession;
  } catch {
    return null;
  }
}

export function clearCachedSession(): void {
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

export const ASSISTANT_HISTORY_PREFIX = 'orvex_assistant_history:';

export function clearAssistantHistoryStorage(tenantId?: string, userId?: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (tenantId && userId) {
      window.localStorage.removeItem(`${ASSISTANT_HISTORY_PREFIX}${tenantId}:${userId}`);
    }
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(ASSISTANT_HISTORY_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }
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
  options: RequestInit & { cacheKey?: string; offlineLabel?: string; tenantId?: string; userId?: string } = {},
): Promise<T> {
  const { cacheKey, offlineLabel, tenantId, userId, ...init } = options;
  const headers = new Headers(init.headers || {});
  headers.set('X-Requested-With', 'ORVEX');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getAuthToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const method = (init.method || 'GET').toUpperCase();
  const isIdempotent = method === 'GET' || method === 'HEAD' || method === 'DELETE';
  const QUEUEABLE_ENDPOINTS = new Set(['/api/docs/post', '/api/docs/draft', '/api/visits', '/api/tasks', '/api/parties', '/api/hr/attendance']);

  const cachedSession = getCachedSession();
  const effectiveTenantId = tenantId || cachedSession?.user?.tenantId || '';
  const effectiveUserId = userId || cachedSession?.user?.id || '';

  // Pre-generate opId BEFORE the first network send so the identical opId is used across retries
  let resolvedOpId = headers.get('x-op-id')?.trim() || '';
  if (method === 'POST' && QUEUEABLE_ENDPOINTS.has(url) && init.body) {
    try {
      const bodyObj = JSON.parse(String(init.body)) as Record<string, unknown>;
      resolvedOpId =
        resolvedOpId ||
        (typeof bodyObj.opId === 'string' && bodyObj.opId.trim() ? bodyObj.opId.trim() : '') ||
        crypto.randomUUID();
      bodyObj.opId = resolvedOpId;
      if (effectiveUserId && !bodyObj.userId) {
        bodyObj.userId = effectiveUserId;
      }
      init.body = JSON.stringify(bodyObj);
      headers.set('x-op-id', resolvedOpId);
    } catch {
      // Non-JSON bodies keep existing headers
    }
  }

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
      const apiErr = new Error(String(data.error || `خطأ (${res.status})`)) as Error & { status?: number };
      apiErr.status = res.status;
      throw apiErr;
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

    // Offline POST queueing into Outbox with pre-generated or existing opId
    const isNetworkErr =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      (err instanceof TypeError && /fetch|network|load/i.test(err.message));
    if (isNetworkErr && method === 'POST' && QUEUEABLE_ENDPOINTS.has(url) && effectiveTenantId && init.body) {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(String(init.body)) as Record<string, unknown>;
      } catch {
        payload = {};
      }
      const opId = resolvedOpId || (typeof payload.opId === 'string' && payload.opId.trim()) || crypto.randomUUID();
      const queued: OutboxItem = {
        id: opId,
        tenantId: effectiveTenantId,
        userId: effectiveUserId || (typeof payload.userId === 'string' ? payload.userId : undefined),
        endpoint: url,
        method: 'POST',
        payload: { ...payload, opId, ...(effectiveUserId ? { userId: payload.userId || effectiveUserId } : {}) },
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

export function prepareSyncBatch(items: OutboxItem[], tenantId: string, userId?: string): {
  opsToSend: OutboxItem[];
  blockedByConflict: OutboxItem[];
  needsReview: OutboxItem[];
} {
  const scoped = items.filter((i) => {
    if (i.tenantId && i.tenantId !== tenantId) return false;
    if (userId && i.userId && i.userId !== userId) return false;
    return true;
  });
  const needsReview = sortOutboxOldestFirst(
    scoped.filter((i) => i.status === 'pending' && (!i.userId || !i.tenantId)),
  );
  const blockedRefs = new Set<string>();
  for (const c of scoped) {
    if (c.status === 'conflict') {
      extractOutboxCreatedRefs(c).forEach((r) => blockedRefs.add(r));
    }
  }
  for (const r of needsReview) {
    extractOutboxCreatedRefs(r).forEach((ref) => blockedRefs.add(ref));
  }
  const pendingBoundChronological = sortOutboxOldestFirst(
    scoped.filter((i) => i.status === 'pending' && Boolean(i.userId) && Boolean(i.tenantId)),
  );
  const opsToSend: OutboxItem[] = [];
  const blockedByConflict: OutboxItem[] = [];
  for (const op of pendingBoundChronological) {
    const deps = extractOutboxDepRefs(op);
    if (deps.some((d) => blockedRefs.has(d))) {
      blockedByConflict.push(op);
      extractOutboxCreatedRefs(op).forEach((r) => blockedRefs.add(r));
    } else {
      opsToSend.push(op);
    }
  }
  return { opsToSend, blockedByConflict, needsReview };
}

export async function syncPendingOutbox(
  tenantId: string,
  userId?: string,
): Promise<{ synced: number; conflicts: number; blocked: number; needsReview: number }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { synced: 0, conflicts: 0, blocked: 0, needsReview: 0 };
  const items = await listOutbox(tenantId, userId);
  const { opsToSend, blockedByConflict, needsReview } = prepareSyncBatch(items, tenantId, userId);
  if (opsToSend.length === 0) {
    return { synced: 0, conflicts: 0, blocked: blockedByConflict.length, needsReview: needsReview.length };
  }

  const resp = await apiFetch<{ results: Array<{ id: string; status: 'sent' | 'conflict'; error?: string }> }>('/api/sync/push', {
    method: 'POST',
    body: JSON.stringify({
      ops: opsToSend.map((p) => ({
        id: p.id,
        endpoint: p.endpoint,
        payload: p.payload,
        tenantId: p.tenantId,
        userId: p.userId,
        legacyApproved: p.legacyApproved,
      })),
    }),
  });

  let synced = 0;
  let conflicts = 0;
  for (const r of resp.results || []) {
    const orig = opsToSend.find((p) => p.id === r.id);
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
  return { synced, conflicts, blocked: blockedByConflict.length, needsReview: needsReview.length };
}
