// AI-маски на пристрої: обчислення у воркері, кеш растрів для фото й цілі в q-кадрі.
// Маски не зберігаються в рецепті (лише ціль), тож пресет з AI-маскою перераховується для кожного фото.
import type { Editor } from './editor';
import type { AITarget, Recipe } from '../core/recipe';
import type { Renderer } from '../gl/renderer';
import { beforeRecipe } from '../gl/renderer';
import { toast } from './dom';

export const AI_TARGETS: { id: AITarget; label: string; hint: string }[] = [
  { id: 'subject', label: 'Об’єкт', hint: 'люди, тварини, транспорт, предмети' },
  { id: 'background', label: 'Фон', hint: 'усе, крім об’єкта' },
  { id: 'sky', label: 'Небо', hint: 'алгоритм за кольором і зв’язністю' },
  { id: 'person', label: 'Люди', hint: '' },
  { id: 'skin', label: 'Шкіра', hint: '' },
  { id: 'hair', label: 'Волосся', hint: '' },
  { id: 'clothes', label: 'Одяг', hint: '' },
];

export function aiAvailable(_t: AITarget): boolean { return typeof Worker !== 'undefined'; }

const AI_LONG = 512;
interface Entry { w: number; h: number; data: Uint8Array; resized: Map<string, Uint8Array> }
const cache = new Map<string, Entry>();
const pending = new Map<string, Promise<boolean>>();
const failed = new Set<string>(); // не повторювати автоматично невдале обчислення (лише явною дією)
const listeners = new Set<() => void>();
export function onAIReady(f: () => void) { listeners.add(f); return () => listeners.delete(f); }

let seq = 0;
type WRes = { masks?: Record<string, Uint8Array>; w: number; h: number; error?: string; stats?: Record<string, number> };
const waiting = new Map<number, (m: WRes) => void>();
const workers: Record<string, Worker> = {};
function getWorker(kind: 'seg' | 'depth'): Worker {
  if (!workers[kind]) {
    const w = kind === 'seg'
      ? new Worker(new URL('../workers/ai.worker.ts', import.meta.url), { type: 'module' })
      : new Worker(new URL('../workers/depth.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => { const f = waiting.get(e.data.id); waiting.delete(e.data.id); f?.(e.data); };
    w.onerror = (e) => { for (const [id, f] of waiting) { waiting.delete(id); f({ w: 0, h: 0, error: e.message || 'помилка Worker' }); } };
    workers[kind] = w;
  }
  return workers[kind];
}
// Якщо у воркері немає WebGL (потрібен MediaPipe), сегментація йде в основному потоці.
let segOnMain = false; let mainCanvas: HTMLCanvasElement | null = null;
async function segMain(base: string, w: number, h: number, px: Uint8Array, targets: RasterTarget[]): Promise<WRes> {
  try {
    const { segmentTargets } = await import('../core/segment');
    mainCanvas ??= document.createElement('canvas');
    const r = await segmentTargets(base, w, h, new Uint8ClampedArray(px), targets as AITarget[], mainCanvas);
    return { w, h, ...r };
  } catch (e) { return { w, h, error: String((e as Error | null)?.message ?? e) }; }
}

/** Ціль растра: AI-маска або карта глибини (0 — близько, 255 — далеко). */
export type RasterTarget = AITarget | 'depth';

const geoKey = (r: Recipe) => JSON.stringify([r.orient, r.geometry, r.optics.distortion]);
const keyOf = (ren: Renderer, r: Recipe, t: string) => `${(ren as Renderer & { sourceId?: string }).sourceId ?? ''}|${t}|${geoKey(r)}`;

function resample(e: Entry, w: number, h: number): Uint8Array {
  const k = w + 'x' + h; const c = e.resized.get(k); if (c) return c;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = ((y + 0.5) / h) * e.h - 0.5; const y0 = Math.max(0, Math.floor(fy)), y1 = Math.min(e.h - 1, y0 + 1); const ty = Math.min(1, Math.max(0, fy - y0));
    for (let x = 0; x < w; x++) {
      const fx = ((x + 0.5) / w) * e.w - 0.5; const x0 = Math.max(0, Math.floor(fx)), x1 = Math.min(e.w - 1, x0 + 1); const tx = Math.min(1, Math.max(0, fx - x0));
      const a = e.data[y0 * e.w + x0] * (1 - tx) + e.data[y0 * e.w + x1] * tx;
      const b = e.data[y1 * e.w + x0] * (1 - tx) + e.data[y1 * e.w + x1] * tx;
      out[y * w + x] = Math.round(a * (1 - ty) + b * ty);
    }
  }
  e.resized.set(k, out);
  return out;
}

/** Синхронний доступ для Renderer.rasterFor: растр, якщо вже обчислено. */
export function aiRaster(ren: Renderer, r: Recipe, _compId: string, target: string, w: number, h: number): Uint8Array | null {
  const e = cache.get(keyOf(ren, r, target));
  if (!e) { if (!failed.has(keyOf(ren, r, target))) queueMicrotask(() => void computeAI(ren, r, [target as RasterTarget])); return null; }
  return resample(e, w, h);
}

/** Чи вже обчислено растр цілі для поточного фото й геометрії. */
export function rasterReady(ren: Renderer, r: Recipe, t: RasterTarget): boolean { return cache.has(keyOf(ren, r, t)); }

/** Глибина (0 — близько, 1 — далеко) у точці q кадру, якщо карту вже обчислено. */
export function depthAt(ren: Renderer, r: Recipe, q: [number, number]): number | null {
  const e = cache.get(keyOf(ren, r, 'depth')); if (!e) return null;
  const x = Math.min(e.w - 1, Math.max(0, Math.floor(q[0] * e.w))), y = Math.min(e.h - 1, Math.max(0, Math.floor(q[1] * e.h)));
  let s = 0, n = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= e.w || yy >= e.h) continue; s += e.data[yy * e.w + xx]; n++; }
  return s / n / 255;
}

/** Обчислити маски для цілей (якщо ще немає). Рендер оригіналу в q-кадрі → воркер. */
export function computeAI(ren: Renderer, r: Recipe, targets: RasterTarget[]): Promise<boolean> {
  const need = [...new Set(targets)].filter((t) => !cache.has(keyOf(ren, r, t)));
  if (!need.length) return Promise.resolve(true);
  const pk = keyOf(ren, r, need.join(','));
  const ex = pending.get(pk); if (ex) return ex;
  // ключі кешу фіксуються зараз: за час роботи воркера може відкритися інше фото (свайп) чи змінитися геометрія —
  // тоді маска цього фото не має потрапити під ключ іншого
  const keys = new Map(need.map((t) => [t, keyOf(ren, r, t)] as const));
  const p = (async () => {
    if (!ren.src) return false;
    // оригінальні кольори без правок і без кадрування, але з орієнтацією/геометрією (q-кадр)
    const b = beforeRecipe(r);
    b.crop = { cx: 0.5, cy: 0.5, cw: 1, ch: 1, angle: 0, aspect: 'free' };
    b.vignette.amount = 0; b.grain.amount = 0; b.masks = []; b.heal = [];
    const [W, H] = ren.outDims(b);
    const s = Math.min(1, AI_LONG / Math.max(W, H));
    const w = Math.max(8, Math.round(W * s)), h = Math.max(8, Math.round(H * s));
    const px = ren.renderRegion(b, w, h, { x: 0, y: 0, w, h }, null, { outSRGB: true, dither: false, noSharpen: true }, 'h');
    const base = new URL(import.meta.env.BASE_URL, location.href).href;
    const viaWorker = (kind: 'seg' | 'depth', targets: RasterTarget[]) => new Promise<WRes>((resolve) => {
      const id = ++seq;
      const timer = window.setTimeout(() => { waiting.delete(id); resolve({ w, h, error: 'немає відповіді (тайм-аут)' }); }, 180000);
      waiting.set(id, (m) => { clearTimeout(timer); resolve(m); });
      const rgba = new Uint8ClampedArray(px); // копія: кожен воркер отримує свій буфер
      getWorker(kind).postMessage({ id, base, w, h, rgba, targets }, [rgba.buffer]);
    });
    const run = async (kind: 'seg' | 'depth', targets: RasterTarget[]): Promise<WRes> => {
      if (kind === 'seg' && segOnMain) return segMain(base, w, h, px, targets);
      const r = await viaWorker(kind, targets);
      if (kind === 'seg' && r.error === 'no-webgl-in-worker') { segOnMain = true; return segMain(base, w, h, px, targets); }
      return r;
    };
    const segT = need.filter((t) => t !== 'depth'), depT = need.filter((t) => t === 'depth');
    const parts = await Promise.all([segT.length ? run('seg', segT) : null, depT.length ? run('depth', depT) : null]);
    const res: WRes = { w, h, masks: {}, stats: {} };
    for (const p of parts) {
      if (!p) continue;
      if (p.error || !p.masks) { console.error(p.error); toast((depT.length && !segT.length ? 'Карта глибини не вдалася: ' : 'AI-маска не вдалася: ') + (p.error ?? ''), true, 5000); for (const t of need) failed.add(keys.get(t)!); return false; }
      Object.assign(res.masks!, p.masks); Object.assign(res.stats!, p.stats); res.w = p.w; res.h = p.h;
    }
    for (const t of need) {
      const d = res.masks![t]; if (!d) continue;
      cache.set(keys.get(t)!, { w: res.w, h: res.h, data: d, resized: new Map() });
    }
    (globalThis as unknown as { __aiStats?: unknown }).__aiStats = res.stats;
    for (const f of listeners) f();
    return true;
  })().finally(() => pending.delete(pk));
  pending.set(pk, p);
  return p;
}

export function aiTargetsIn(r: Recipe): RasterTarget[] {
  const t: RasterTarget[] = r.masks.flatMap((m) => m.comps).filter((c) => c.type === 'ai').map((c) => (c as { target: AITarget }).target);
  if (r.lensBlur.amount > 0 || r.masks.some((m) => m.comps.some((c) => c.type === 'depth'))) t.push('depth');
  return t;
}

/** Для пакетної обробки й експорту: дочекатися всіх AI-масок рецепта. */
export async function prepareAI(ren: Renderer, r: Recipe): Promise<void> {
  const t = aiTargetsIn(r);
  if (t.length) await computeAI(ren, r, t);
}

export async function ensureAI(ed: Editor, t: RasterTarget): Promise<boolean> {
  if (!ed.ren) return false;
  ed.msg.textContent = t === 'depth' ? 'Обчислення карти глибини на пристрої…' : 'Обчислення маски на пристрої…'; ed.msg.classList.remove('hidden');
  failed.delete(keyOf(ed.ren, ed.recipe, t)); // явна дія — дозволити повтор
  try { return await computeAI(ed.ren, ed.recipe, [t]); } finally { ed.msg.classList.add('hidden'); }
}
