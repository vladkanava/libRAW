// Каталог у IndexedDB: фото (метадані + рецепт), оригінали (Blob), пресети, альбоми.
import type { Recipe } from '../core/recipe';
import type { MetaInfo } from '../io/exif';

export interface Version { id: string; name: string; recipe: Recipe; created: number }
export interface Photo {
  id: string; name: string; type: string; size: number; added: number; taken?: number;
  w: number; h: number; rating: number; flag: 0 | 1 | -1; albums: string[];
  recipe: Recipe; versions: Version[]; meta: MetaInfo; edited: number;
}
export interface Album { id: string; name: string; created: number }

const DB = 'proyavka';
const VER = 1;
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const rq = indexedDB.open(DB, VER);
    rq.onupgradeneeded = () => {
      const d = rq.result;
      for (const s of ['photos', 'files', 'thumbs', 'presets', 'albums', 'kv']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then((d) => new Promise<T>((res, rej) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    const r = fn(s);
    t.oncomplete = () => res(r ? (r as IDBRequest<T>).result : (undefined as T));
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error ?? new Error('Транзакцію скасовано'));
  }));
}

export const db = {
  get: <T>(store: string, key: string) => tx<T>(store, 'readonly', (s) => s.get(key) as IDBRequest<T>),
  put: (store: string, key: string, val: unknown) => tx<IDBValidKey>(store, 'readwrite', (s) => s.put(val, key)),
  del: (store: string, key: string) => tx<undefined>(store, 'readwrite', (s) => s.delete(key)),
  all: <T>(store: string) => tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>),
  keys: (store: string) => tx<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys()),
  clear: (store: string) => tx<undefined>(store, 'readwrite', (s) => s.clear()),
};

export async function persistStorage(): Promise<boolean> {
  try { if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true; return (await navigator.storage?.persist?.()) ?? false; } catch { return false; }
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try { const e = await navigator.storage.estimate(); return { usage: e.usage ?? 0, quota: e.quota ?? 0 }; } catch { return null; }
}
