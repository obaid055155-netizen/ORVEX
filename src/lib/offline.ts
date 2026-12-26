import type { OutboxItem } from '../shared/types';

const DB_NAME = 'orvex_offline_v1';
const DB_VERSION = 1;
const STORE_OUTBOX = 'outbox';
const STORE_CACHE = 'cache';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        db.createObjectStore(STORE_OUTBOX, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_CACHE)) {
        db.createObjectStore(STORE_CACHE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function cacheSet(key: string, value: unknown): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(STORE_CACHE, 'readwrite');
      tx.objectStore(STORE_CACHE).put({ key, value, updatedAt: new Date().toISOString() });
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch {
    // Ignore storage quota or SSR errors gracefully
  }
}

export async function cacheGet<T = unknown>(key: string): Promise<T | null> {
  try {
    const db = await openDB();
    return await new Promise<T | null>((res, rej) => {
      const tx = db.transaction(STORE_CACHE, 'readonly');
      const req = tx.objectStore(STORE_CACHE).get(key);
      req.onsuccess = () => res((req.result?.value as T) ?? null);
      req.onerror = () => rej(req.error);
    });
  } catch {
    return null;
  }
}

export function sortOutboxOldestFirst(items: OutboxItem[]): OutboxItem[] {
  return [...items].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

export function extractOutboxCreatedRefs(item: OutboxItem): string[] {
  const refs: string[] = [];
  if (item.id) refs.push(item.id);
  const p = (item.payload || {}) as Record<string, unknown>;
  if (typeof p.id === 'string' && p.id.trim()) refs.push(p.id.trim());
  if (typeof p.clientId === 'string' && p.clientId.trim()) refs.push(p.clientId.trim());
  return refs;
}

export function extractOutboxDepRefs(item: OutboxItem): string[] {
  const p = (item.payload || {}) as Record<string, unknown>;
  const raw = [p.dependsOnOpId, p.id, p.partyId, p.origDocId, p.docId];
  return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim());
}

export async function listOutbox(tenantId?: string, userId?: string): Promise<OutboxItem[]> {
  try {
    const db = await openDB();
    const all = await new Promise<OutboxItem[]>((res, rej) => {
      const tx = db.transaction(STORE_OUTBOX, 'readonly');
      const req = tx.objectStore(STORE_OUTBOX).getAll();
      req.onsuccess = () => res((req.result as OutboxItem[]) || []);
      req.onerror = () => rej(req.error);
    });
    const sorted = all.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return sorted.filter((x) => {
      // Legacy queued items before multi-tenant stamping may lack tenantId/userId; preserve them instead of dropping.
      if (tenantId && x.tenantId && x.tenantId !== tenantId) return false;
      if (userId && x.userId && x.userId !== userId) return false;
      return true;
    });
  } catch {
    return [];
  }
}

export async function clearCacheStore(userId?: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(STORE_CACHE, 'readwrite');
      const store = tx.objectStore(STORE_CACHE);
      if (!userId) {
        store.clear();
      } else {
        const req = store.getAllKeys();
        req.onsuccess = () => {
          const keys = req.result as string[];
          for (const k of keys) {
            if (typeof k === 'string' && k.includes(`:${userId}`)) {
              store.delete(k);
            }
          }
        };
      }
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

export async function enqueueOutbox(item: OutboxItem): Promise<void> {
  const db = await openDB();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    tx.objectStore(STORE_OUTBOX).put(item);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function updateOutboxItem(item: OutboxItem): Promise<void> {
  return enqueueOutbox(item);
}

export async function removeOutboxItem(id: string): Promise<void> {
  const db = await openDB();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    tx.objectStore(STORE_OUTBOX).delete(id);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}
