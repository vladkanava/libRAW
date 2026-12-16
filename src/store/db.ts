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
    const err = () => t.error ?? (r ? (r as IDBRequest<T>).error : null) ?? new Error('Помилка сховища');
    t.oncomplete = () => res(r ? (r as IDBRequest<T>).result : (undefined as T));
    t.onerror = () => rej(err());
    t.onabort = () => rej(err());
  }));
}

// Safari у приватному режимі (і WebKit без постійного профілю) не зберігає Blob в IndexedDB:
// тоді зберігаємо байти як ArrayBuffer і відновлюємо Blob/File під час читання.
interface Packed { __bytes: ArrayBuffer; type: string; name?: string; lastModified?: number }
let blobsUnsupported = false;
const isPacked = (v: unknown): v is Packed => !!v && typeof v === 'object' && (v as Packed).__bytes instanceof ArrayBuffer;
const unpack = <T>(v: unknown): T => (isPacked(v)
  ? (v.name != null ? new File([v.__bytes], v.name, { type: v.type, lastModified: v.lastModified }) : new Blob([v.__bytes], { type: v.type })) as T
  : v as T);
async function pack(v: Blob): Promise<Packed> {
  return { __bytes: await v.arrayBuffer(), type: v.type, name: v instanceof File ? v.name : undefined, lastModified: v instanceof File ? v.lastModified : undefined };
}
async function put(store: string, key: string, val: unknown): Promise<IDBValidKey> {
  const raw = (v: unknown) => tx<IDBValidKey>(store, 'readwrite', (s) => s.put(v, key));
  if (!(val instanceof Blob)) return raw(val);
  if (!blobsUnsupported) {
    try { return await raw(val); } catch (e) { blobsUnsupported = true; console.warn('IndexedDB не приймає Blob — зберігаю байти', e); }
  }
  return raw(await pack(val));
}

export const db = {
  get: <T>(store: string, key: string) => tx<unknown>(store, 'readonly', (s) => s.get(key)).then((v) => unpack<T>(v)),
  put,
  del: (store: string, key: string) => tx<undefined>(store, 'readwrite', (s) => s.delete(key)),
  all: <T>(store: string) => tx<unknown[]>(store, 'readonly', (s) => s.getAll()).then((a) => a.map((v) => unpack<T>(v))),
  keys: (store: string) => tx<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys()),
  clear: (store: string) => tx<undefined>(store, 'readwrite', (s) => s.clear()),
};

export async function persistStorage(): Promise<boolean> {
  try { if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true; return (await navigator.storage?.persist?.()) ?? false; } catch { return false; }
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try { const e = await navigator.storage.estimate(); return { usage: e.usage ?? 0, quota: e.quota ?? 0 }; } catch { return null; }
}
