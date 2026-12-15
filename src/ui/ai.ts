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
const listeners = new Set<() => void>();
export function onAIReady(f: () => void) { listeners.add(f); return () => listeners.delete(f); }

let worker: Worker | null = null; let seq = 0;
const waiting = new Map<number, (m: { masks?: Record<string, Uint8Array>; w: number; h: number; error?: string; stats?: Record<string, number> }) => void>();
function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('../workers/ai.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => { const f = waiting.get(e.data.id); waiting.delete(e.data.id); f?.(e.data); };
  }
  return worker;
}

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
  if (!e) { queueMicrotask(() => void computeAI(ren, r, [target as AITarget])); return null; }
  return resample(e, w, h);
}

/** Обчислити маски для цілей (якщо ще немає). Рендер оригіналу в q-кадрі → воркер. */
export function computeAI(ren: Renderer, r: Recipe, targets: AITarget[]): Promise<boolean> {
  const need = [...new Set(targets)].filter((t) => !cache.has(keyOf(ren, r, t)));
  if (!need.length) return Promise.resolve(true);
  const pk = keyOf(ren, r, need.join(','));
  const ex = pending.get(pk); if (ex) return ex;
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
    const id = ++seq;
    const base = new URL(import.meta.env.BASE_URL, location.href).href;
    const res = await new Promise<{ masks?: Record<string, Uint8Array>; w: number; h: number; error?: string; stats?: Record<string, number> }>((resolve) => {
      waiting.set(id, resolve);
      getWorker().postMessage({ id, base, w, h, rgba: new Uint8ClampedArray(px.buffer), targets: need }, [px.buffer]);
    });
    if (res.error || !res.masks) { console.error(res.error); toast('AI-маска не вдалася: ' + (res.error ?? ''), true, 5000); return false; }
    for (const t of need) {
      const d = res.masks[t]; if (!d) continue;
      cache.set(keyOf(ren, r, t), { w: res.w, h: res.h, data: d, resized: new Map() });
    }
    (globalThis as unknown as { __aiStats?: unknown }).__aiStats = res.stats;
    for (const f of listeners) f();
    return true;
  })().finally(() => pending.delete(pk));
  pending.set(pk, p);
  return p;
}

export function aiTargetsIn(r: Recipe): AITarget[] {
  return r.masks.flatMap((m) => m.comps).filter((c) => c.type === 'ai').map((c) => (c as { target: AITarget }).target);
}

/** Для пакетної обробки й експорту: дочекатися всіх AI-масок рецепта. */
export async function prepareAI(ren: Renderer, r: Recipe): Promise<void> {
  const t = aiTargetsIn(r);
  if (t.length) await computeAI(ren, r, t);
}

export async function ensureAI(ed: Editor, t: AITarget): Promise<boolean> {
  if (!ed.ren) return false;
  ed.msg.textContent = 'Обчислення маски на пристрої…'; ed.msg.classList.remove('hidden');
  try { return await computeAI(ed.ren, ed.recipe, [t]); } finally { ed.msg.classList.add('hidden'); }
}
