'use client';

import type { OfflineQueuedOrderInput } from '@chick-city/shared';

const DB_NAME = 'chick-city-offline-v1';
const DB_VERSION = 1;
const STORE_KEYS = 'keystore';
const STORE_SNAPSHOT = 'snapshots';
const STORE_ORDERS = 'queuedOrders';
const DEVICE_KEY_ID = 'pos-device-aes-gcm-256';

interface EncryptedBlobRecord {
  iv: number[];
  ciphertext: number[];
}

interface StoredQueueRecord {
  clientIdempotencyKey: string;
  branchId: string;
  capturedAtIso: string;
  payload: EncryptedBlobRecord;
}

export interface DecryptedQueuedOrder {
  order: OfflineQueuedOrderInput;
  summaryTitle: string;
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KEYS)) {
        db.createObjectStore(STORE_KEYS);
      }
      if (!db.objectStoreNames.contains(STORE_SNAPSHOT)) {
        db.createObjectStore(STORE_SNAPSHOT);
      }
      if (!db.objectStoreNames.contains(STORE_ORDERS)) {
        db.createObjectStore(STORE_ORDERS, { keyPath: 'clientIdempotencyKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Unable to open offline IndexedDB store.'));
  });
}

function idbReq<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

async function getOrCreateDeviceKey(db: IDBDatabase): Promise<CryptoKey> {
  const tx = db.transaction(STORE_KEYS, 'readwrite');
  const store = tx.objectStore(STORE_KEYS);
  const existing = (await idbReq(store.get(DEVICE_KEY_ID))) as CryptoKey | undefined;
  if (existing) {
    return existing;
  }

  // Generate a non-extractable Web Crypto AES-256-GCM key bound to this browser profile
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  const txWrite = db.transaction(STORE_KEYS, 'readwrite');
  await idbReq(txWrite.objectStore(STORE_KEYS).put(key, DEVICE_KEY_ID));
  return key;
}

async function encryptJson<T>(db: IDBDatabase, data: T): Promise<EncryptedBlobRecord> {
  const key = await getOrCreateDeviceKey(db);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(data));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  return {
    iv: Array.from(iv),
    ciphertext: Array.from(new Uint8Array(encrypted)),
  };
}

async function decryptJson<T>(db: IDBDatabase, record: EncryptedBlobRecord): Promise<T> {
  const key = await getOrCreateDeviceKey(db);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(record.iv) },
    key,
    new Uint8Array(record.ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(decrypted)) as T;
}

export async function saveCatalogSnapshot<T>(branchId: string, snapshot: T): Promise<void> {
  if (typeof window === 'undefined' || !('indexedDB' in window) || !window.crypto?.subtle) return;
  const db = await openOfflineDb();
  try {
    const encrypted = await encryptJson(db, snapshot);
    const tx = db.transaction(STORE_SNAPSHOT, 'readwrite');
    await idbReq(tx.objectStore(STORE_SNAPSHOT).put(encrypted, `catalog:${branchId}`));
  } finally {
    db.close();
  }
}

export async function loadCatalogSnapshot<T>(branchId: string): Promise<T | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window) || !window.crypto?.subtle) return null;
  const db = await openOfflineDb();
  try {
    const tx = db.transaction(STORE_SNAPSHOT, 'readonly');
    const record = (await idbReq(tx.objectStore(STORE_SNAPSHOT).get(`catalog:${branchId}`))) as
      | EncryptedBlobRecord
      | undefined;
    if (!record) return null;
    return await decryptJson<T>(db, record);
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function enqueueOfflineOrder(
  order: OfflineQueuedOrderInput,
  summaryTitle: string,
): Promise<void> {
  const db = await openOfflineDb();
  try {
    const payload = await encryptJson<DecryptedQueuedOrder>(db, { order, summaryTitle });
    const row: StoredQueueRecord = {
      clientIdempotencyKey: order.clientIdempotencyKey,
      branchId: order.branchId,
      capturedAtIso: order.capturedAtIso,
      payload,
    };
    const tx = db.transaction(STORE_ORDERS, 'readwrite');
    await idbReq(tx.objectStore(STORE_ORDERS).put(row));
  } finally {
    db.close();
  }
}

export async function listQueuedOrders(branchId: string): Promise<DecryptedQueuedOrder[]> {
  if (typeof window === 'undefined' || !('indexedDB' in window) || !window.crypto?.subtle) {
    return [];
  }
  const db = await openOfflineDb();
  try {
    const tx = db.transaction(STORE_ORDERS, 'readonly');
    const rows = (await idbReq(tx.objectStore(STORE_ORDERS).getAll())) as StoredQueueRecord[];
    const matching = rows
      .filter((r) => r.branchId === branchId)
      .sort((a, b) => a.capturedAtIso.localeCompare(b.capturedAtIso));
    const decrypted: DecryptedQueuedOrder[] = [];
    for (const row of matching) {
      try {
        decrypted.push(await decryptJson<DecryptedQueuedOrder>(db, row.payload));
      } catch {
        // Ignore entries unreadable with current device key
      }
    }
    return decrypted;
  } finally {
    db.close();
  }
}

export async function removeQueuedOrders(idempotencyKeys: string[]): Promise<void> {
  if (idempotencyKeys.length === 0) return;
  const db = await openOfflineDb();
  try {
    const tx = db.transaction(STORE_ORDERS, 'readwrite');
    const store = tx.objectStore(STORE_ORDERS);
    for (const key of idempotencyKeys) {
      await idbReq(store.delete(key));
    }
  } finally {
    db.close();
  }
}
