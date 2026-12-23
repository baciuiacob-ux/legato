/** Stocare locală: IndexedDB (cu rezervă în memorie dacă browserul o refuză). Nimic nu părăsește dispozitivul. */
const DB = 'legato', STORE = 'kv';
let dbp: Promise<IDBDatabase | null> | null = null; const mem = new Map<string, any>();
function open(): Promise<IDBDatabase | null> {
  if (!dbp) dbp = new Promise(res => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onblocked = () => res(null);
    } catch { res(null); }
  });
  return dbp;
}
export async function kvGet<T>(key: string, def: T): Promise<T> {
  const db = await open(); if (!db) return mem.has(key) ? mem.get(key) : def;
  return new Promise(res => { try { const r = db.transaction(STORE).objectStore(STORE).get(key); r.onsuccess = () => res(r.result === undefined ? def : r.result); r.onerror = () => res(def); } catch { res(def); } });
}
export async function kvSet(key: string, val: any): Promise<void> {
  mem.set(key, val); const db = await open(); if (!db) return;
  return new Promise(res => { try { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(val, key); tx.oncomplete = () => res(); tx.onerror = () => res(); tx.onabort = () => res(); } catch { res(); } });
}
export async function kvDel(key: string): Promise<void> {
  mem.delete(key); const db = await open(); if (!db) return;
  return new Promise(res => { try { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).delete(key); tx.oncomplete = () => res(); tx.onerror = () => res(); } catch { res(); } });
}
export async function kvKeys(prefix: string): Promise<string[]> {
  const db = await open(); if (!db) return [...mem.keys()].filter(k => k.startsWith(prefix));
  return new Promise(res => { try { const r = db.transaction(STORE).objectStore(STORE).getAllKeys(); r.onsuccess = () => res((r.result as string[]).filter(k => typeof k === 'string' && k.startsWith(prefix))); r.onerror = () => res([]); } catch { res([]); } });
}
export const storageKind = async () => ((await open()) ? 'IndexedDB' : 'memorie temporară');
