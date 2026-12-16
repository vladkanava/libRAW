// Растеризація масок-пензлів (і кешування растрів AI-масок) у q-кадрі.
// Растр — R8 з довгим боком RASTER_LONG; мазки зберігаються в рецепті у відносних координатах,
// тому однаково працюють для будь-якого розміру фото.
import type { BrushComp, BrushDab, Recipe } from './recipe';
import { orientedDims } from './geometry';

export const RASTER_LONG = 1024;

export interface Analysis { w: number; h: number; rgb: Float32Array }

export function rasterDims(r: Recipe, sw: number, sh: number): [number, number] {
  const [ow, oh] = orientedDims(r, sw, sh);
  const m = Math.max(ow, oh);
  return [Math.max(8, Math.round((RASTER_LONG * ow) / m)), Math.max(8, Math.round((RASTER_LONG * oh) / m))];
}

/** Колір для автомаски в точці q з аналізу (лінійний P3). */
export function analysisColor(a: Analysis, x: number, y: number): [number, number, number] {
  const ix = Math.min(a.w - 1, Math.max(0, Math.round(x * (a.w - 1)))), iy = Math.min(a.h - 1, Math.max(0, Math.round(y * (a.h - 1))));
  const i = (iy * a.w + ix) * 4;
  return [a.rgb[i], a.rgb[i + 1], a.rgb[i + 2]];
}

const cbrt = Math.cbrt;
function lab(c: [number, number, number]): [number, number, number] {
  // спрощений OkLab-подібний простір для порівняння кольорів
  const l = cbrt(Math.max(0, 0.4122 * c[0] + 0.5363 * c[1] + 0.0514 * c[2]));
  const m = cbrt(Math.max(0, 0.2119 * c[0] + 0.6807 * c[1] + 0.1074 * c[2]));
  const s = cbrt(Math.max(0, 0.0883 * c[0] + 0.2817 * c[1] + 0.6300 * c[2]));
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
}

/** Наносить мазки [from, dabs.length) на растр (значення 0..1). */
export function paintDabs(buf: Float32Array, w: number, h: number, dabs: BrushDab[], from: number, an: Analysis | null) {
  const L = Math.max(w, h);
  let labCache: Float32Array | null = null;
  for (let k = from; k < dabs.length; k++) {
    const d = dabs[k];
    const rp = Math.max(0.5, d.r * L);
    const cx = d.x * w, cy = d.y * h;
    const x0 = Math.max(0, Math.floor(cx - rp)), x1 = Math.min(w - 1, Math.ceil(cx + rp));
    const y0 = Math.max(0, Math.floor(cy - rp)), y1 = Math.min(h - 1, Math.ceil(cy + rp));
    const f = Math.min(1, Math.max(0.001, d.f));
    const ref = d.auto && d.c && an ? lab(d.c) : null;
    if (ref && !labCache) labCache = new Float32Array(w * h * 3).fill(NaN);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dd = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / rp;
      if (dd >= 1) continue;
      const t = Math.min(1, Math.max(0, (dd - (1 - f)) / f));
      let a = (1 - t * t * (3 - 2 * t)) * d.flow;
      const i = y * w + x;
      if (ref && an && labCache) {
        if (Number.isNaN(labCache[i * 3])) { const c = lab(analysisColor(an, (x + 0.5) / w, (y + 0.5) / h)); labCache.set(c, i * 3); }
        const dist = Math.hypot((labCache[i * 3] - ref[0]) * 0.8, labCache[i * 3 + 1] - ref[1], labCache[i * 3 + 2] - ref[2]);
        a *= 1 - Math.min(1, Math.max(0, (dist - 0.035) / 0.05));
      }
      if (a <= 0) continue;
      if (d.erase) buf[i] *= 1 - a;
      else if (buf[i] < d.dens) buf[i] = Math.min(d.dens, buf[i] + (d.dens - buf[i]) * a);
    }
  }
}

interface Cached { buf: Float32Array; w: number; h: number; n: number; sig: string; u8: Uint8Array; ver: number }

/** Кеш растрів пензлів з інкрементним доповненням під час малювання. */
export class BrushCache {
  private m = new Map<string, Cached>();
  ver = 0;
  get(c: BrushComp, w: number, h: number, an: Analysis | null): Cached {
    const first = c.dabs[0]; const sig = `${w}x${h}|${first ? first.x.toFixed(5) + first.y.toFixed(5) : ''}`;
    let e = this.m.get(c.id);
    if (!e || e.sig !== sig || e.n > c.dabs.length || (e.n > 0 && !dabEq(c.dabs[e.n - 1], e))) {
      e = { buf: new Float32Array(w * h), w, h, n: 0, sig, u8: new Uint8Array(w * h), ver: 0 };
      this.m.set(c.id, e);
    }
    if (e.n < c.dabs.length) {
      paintDabs(e.buf, w, h, c.dabs, e.n, an);
      e.n = c.dabs.length;
      for (let i = 0; i < e.buf.length; i++) e.u8[i] = Math.round(e.buf[i] * 255);
      e.ver = ++this.ver;
      (e as Cached & { last?: string }).last = dabKey(c.dabs[e.n - 1]);
    }
    return e;
  }
}
const dabKey = (d: BrushDab | undefined) => (d ? `${d.x},${d.y},${d.r},${d.erase}` : '');
function dabEq(d: BrushDab, e: Cached) { return (e as Cached & { last?: string }).last === dabKey(d); }

/** Постачальник растрів для Renderer.rasterFor: пензлі + AI-растри (з зовнішнього кешу). */
export function makeRasterProvider<R extends { full: { w: number; h: number }; analysisStats: Analysis | null; layerOf: Map<string, number> }>(ren: R,
  ai?: (ren: R, r: Recipe, compId: string, target: string, w: number, h: number) => Uint8Array | null) {
  const cache = new BrushCache();
  return (r: Recipe) => {
    const comps = r.masks.slice(0, 8).flatMap((m) => m.comps.slice(0, 8)).filter((c) => c.type === 'brush' || c.type === 'ai' || c.type === 'depth');
    ren.layerOf.clear();
    const lens = r.lensBlur.amount > 0;
    if (!comps.length && !lens) return null;
    const [w, h] = rasterDims(r, ren.full.w, ren.full.h);
    const layers: Uint8Array[] = []; const keys: string[] = [];
    for (const c of comps) {
      if (c.type === 'brush') {
        const e = cache.get(c, w, h, ren.analysisStats);
        ren.layerOf.set(c.id, layers.length); layers.push(e.u8); keys.push(c.id + ':' + e.ver);
      } else if (c.type === 'ai' && ai) {
        const px = ai(ren, r, c.id, c.target, w, h);
        if (px) { ren.layerOf.set(c.id, layers.length); layers.push(px); keys.push(c.id + ':' + c.target + ':' + w + JSON.stringify(r.orient) + JSON.stringify(r.geometry)); }
      }
    }
    // карта глибини: один шар на всі складові «Глибина» і розмиття фону
    const needDepth = lens || comps.some((c) => c.type === 'depth');
    if (needDepth && ai) {
      const px = ai(ren, r, '__depth', 'depth', w, h);
      if (px) {
        const li = layers.length; layers.push(px); keys.push('depth:' + w + JSON.stringify(r.orient) + JSON.stringify(r.geometry) + r.optics.distortion);
        ren.layerOf.set('__depth', li);
        for (const c of comps) if (c.type === 'depth') ren.layerOf.set(c.id, li);
      }
    }
    if (!layers.length) return null;
    return { layers, w, h, key: keys.join('|') };
  };
}
