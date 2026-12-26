import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

const DB_NAME = 'neonmark-db';
const DB_VERSION = 1;
const STORE_NAME = 'kv';
const YDOC_KEY = 'yjs-doc-v1';
const PENDING_KEY = 'sync-pending-v1';
const CURSOR_KEY = 'sync-cursor-v1';

interface NeonmarkDB extends DBSchema {
  kv: {
    key: string;
    value: Uint8Array;
  };
}

let dbPromise: Promise<IDBPDatabase<NeonmarkDB>> | null = null;

function getDb(): Promise<IDBPDatabase<NeonmarkDB>> {
  if (!dbPromise) {
    dbPromise = openDB<NeonmarkDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      },
    }).catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

export async function loadDocUpdate(): Promise<Uint8Array | undefined> {
  const db = await getDb();
  return db.get(STORE_NAME, YDOC_KEY);
}

export async function saveDocUpdate(update: Uint8Array): Promise<void> {
  const db = await getDb();
  // Copy into a plain Uint8Array bound to a fresh ArrayBuffer: some Safari
  // versions reject views over SharedArrayBuffer / resizable buffers in IDB.
  const copy = new Uint8Array(update.byteLength);
  copy.set(update);
  await db.put(STORE_NAME, copy, YDOC_KEY);
}

export async function loadPendingUpdates(): Promise<Uint8Array[]> {
  const db = await getDb();
  const raw = await db.get(STORE_NAME, PENDING_KEY);
  if (!raw || raw.byteLength === 0) return [];
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const updates: Uint8Array[] = [];
  let offset = 0;
  while (offset + 4 <= raw.byteLength) {
    const length = view.getUint32(offset, false);
    offset += 4;
    if (offset + length > raw.byteLength) break;
    updates.push(raw.slice(offset, offset + length));
    offset += length;
  }
  return updates;
}

export async function savePendingUpdates(updates: Uint8Array[]): Promise<void> {
  const db = await getDb();
  if (updates.length === 0) {
    await db.delete(STORE_NAME, PENDING_KEY);
    return;
  }
  let total = 0;
  for (const update of updates) total += 4 + update.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let offset = 0;
  for (const update of updates) {
    view.setUint32(offset, update.byteLength, false);
    offset += 4;
    out.set(update, offset);
    offset += update.byteLength;
  }
  await db.put(STORE_NAME, out, PENDING_KEY);
}

export async function loadSyncCursor(): Promise<number> {
  const db = await getDb();
  const value = await db.get(STORE_NAME, CURSOR_KEY);
  if (!(value instanceof Uint8Array) || value.byteLength < 4) return 0;
  return new DataView(value.buffer, value.byteOffset, value.byteLength).getUint32(0, false);
}

export async function saveSyncCursor(cursor: number): Promise<void> {
  const db = await getDb();
  const value = new Uint8Array(4);
  new DataView(value.buffer).setUint32(0, Math.max(0, Math.floor(cursor)) >>> 0, false);
  await db.put(STORE_NAME, value, CURSOR_KEY);
}

/** Close and delete the local IndexedDB database (used by the hidden factory reset). */
export async function wipeLocalDatabase(): Promise<void> {
  if (dbPromise) {
    try {
      (await dbPromise).close();
    } catch {
      // ignore
    }
    dbPromise = null;
  }
  await new Promise<void>((resolve) => {
    try {
      const request = indexedDB.deleteDatabase(DB_NAME);
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
      request.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}
