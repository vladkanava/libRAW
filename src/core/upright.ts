// Автоматичне виправлення перспективи (вертикаль / горизонталь / поворот) за прямими лініями кадру.
import type { Recipe } from './recipe';
import { uprightMatrix, applyM } from './geometry';
import { inv, type Mat3 } from './color';

/** Елемент лінії в кадрі o (до виправлення): позиція (частки кадру), напрям (одиничний, у пікселях), вага. */
export interface LineEl { x: number; y: number; dx: number; dy: number; w: number }
export type UprightMode = 'level' | 'vertical' | 'auto' | 'full' | 'guided';

/** Когерентні краї зі структурного тензора (вікно 7×7), на сітці з кроком 2 px. */
export function lineElements(grayIn: Float32Array, w: number, h: number): LineEl[] {
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      s += grayIn[yy * w + xx]; n++;
    }
    g[y * w + x] = s / n;
  }
  const N = w * h; const W1 = w + 1;
  const xx = new Float64Array(N), xy = new Float64Array(N), yy = new Float64Array(N);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = (g[i + 1] - g[i - 1]) * 2 + g[i - w + 1] - g[i - w - 1] + g[i + w + 1] - g[i + w - 1];
    const gy = (g[i + w] - g[i - w]) * 2 + g[i + w - 1] - g[i - w - 1] + g[i + w + 1] - g[i - w + 1];
    xx[i] = gx * gx; xy[i] = gx * gy; yy[i] = gy * gy;
  }
  const integ = (a: Float64Array) => {
    const I = new Float64Array(W1 * (h + 1));
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += a[y * w + x]; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row; } }
    return I;
  };
  const Ixx = integ(xx), Ixy = integ(xy), Iyy = integ(yy);
  const box = (I: Float64Array, x0: number, y0: number, x1: number, y1: number) => I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0];
  const R = 3, A = (2 * R + 1) ** 2;
  const out: LineEl[] = [];
  for (let y = R + 1; y < h - R - 1; y += 2) for (let x = R + 1; x < w - R - 1; x += 2) {
    const a = box(Ixx, x - R, y - R, x + R + 1, y + R + 1), b = box(Ixy, x - R, y - R, x + R + 1, y + R + 1), c = box(Iyy, x - R, y - R, x + R + 1, y + R + 1);
    const tr = a + c; if (tr < 0.004 * A) continue;
    const d = Math.sqrt((a - c) * (a - c) + 4 * b * b);
    const coh = d / tr; if (coh < 0.9) continue;
    const th = 0.5 * Math.atan2(2 * b, a - c) + Math.PI / 2; // напрям краю (перпендикуляр до градієнта)
    out.push({ x: x / w, y: y / h, dx: Math.cos(th), dy: Math.sin(th), w: coh * coh * Math.sqrt(d / A) });
  }
  return out;
}

/** Відхилення (рад) напряму від найближчої осі та клас: 0 — горизонтальна, 1 — вертикальна. */
function axisDev(dx: number, dy: number): [number, 0 | 1] {
  const a = Math.atan2(dy, dx); // −π..π
  let t = ((a % Math.PI) + Math.PI) % Math.PI; // 0..π
  if (t > Math.PI / 2) t -= Math.PI; // −π/2..π/2, 0 = горизонталь
  if (Math.abs(t) <= Math.PI / 4) return [t, 0];
  return [t > 0 ? t - Math.PI / 2 : t + Math.PI / 2, 1];
}

type G = Recipe['geometry'];
const ZERO: G = { vertical: 0, horizontal: 0, rotate: 0, aspect: 0, scale: 100, offsetX: 0, offsetY: 0 };

/** Вартість: зважені робастні відхилення від осей після виправлення (лише елементи, що до нього були близькі до осі). */
function cost(els: LineEl[], cls: (0 | 1)[], g: G, ow: number, oh: number, use: [boolean, boolean], robust = true): number {
  const M = uprightMatrix({ geometry: g } as Recipe, ow, oh);
  const Mi: Mat3 = inv(M); // o → q
  const c2 = robust ? (3 * Math.PI / 180) ** 2 : Infinity;
  let s = 0;
  for (let i = 0; i < els.length; i++) {
    const e = els[i]; if (!use[cls[i]]) continue;
    const eps = 0.004;
    const p0 = applyM(Mi, e.x, e.y), p1 = applyM(Mi, e.x + eps * e.dx / ow, e.y + eps * e.dy / oh);
    const [dev] = axisDev((p1[0] - p0[0]) * ow, (p1[1] - p0[1]) * oh);
    const d2 = dev * dev;
    s += robust ? e.w * d2 / (d2 + c2) : e.w * d2;
  }
  return s;
}

/** Підбір вертикалі, горизонталі й повороту для режиму. Повертає null, якщо ліній замало. */
export function solveUpright(els: LineEl[], mode: UprightMode, ow: number, oh: number): Pick<G, 'vertical' | 'horizontal' | 'rotate'> | null {
  // лише елементи близько (≤ 25°) до осі: діагоналі не враховуються
  const keep: LineEl[] = []; const cls: (0 | 1)[] = [];
  for (const e of els) { const [d, c] = axisDev(e.dx * ow, e.dy * oh); if (Math.abs(d) < (25 * Math.PI) / 180) { keep.push(e); cls.push(c); } }
  let wv = 0, wh = 0; keep.forEach((e, i) => { if (cls[i]) wv += e.w; else wh += e.w; });
  const tot = wv + wh;
  if (mode !== 'guided' && tot < 1e-6) return null;
  let params: (keyof G)[] = mode === 'level' ? ['rotate'] : mode === 'vertical' ? ['vertical', 'rotate'] : ['vertical', 'horizontal', 'rotate'];
  if (mode === 'guided') {
    // напрямні (по 5 елементів): перспективу виправляємо лише за двома й більше лініями свого напряму
    const nv = cls.filter((c) => c === 1).length / 5, nh = cls.filter((c) => c === 0).length / 5;
    params = ['rotate', ...(nv >= 2 ? ['vertical' as const] : []), ...(nh >= 2 ? ['horizontal' as const] : [])];
  }
  const lim: Record<string, number> = { rotate: 15, vertical: mode === 'auto' ? 60 : 100, horizontal: mode === 'auto' ? 30 : 100 };
  // для «Вертикалі» поворот — за вертикалями; горизонталі не тягнуть кадр
  const use: [boolean, boolean] = mode === 'vertical' ? [false, true] : [true, true];
  if (mode === 'vertical' && wv < tot * 0.05) return null;
  const g: G = { ...ZERO };
  let best = cost(keep, cls, g, ow, oh, use, mode !== 'guided');
  for (const step of [8, 4, 2, 1, 0.5, 0.25, 0.1]) {
    for (let it = 0; it < 6; it++) {
      let moved = false;
      for (const k of params) {
        for (const dir of [1, -1]) {
          const t = { ...g, [k]: Math.max(-lim[k], Math.min(lim[k], (g[k] as number) + dir * step * (k === 'rotate' ? 0.25 : 1))) };
          const c = cost(keep, cls, t, ow, oh, use, mode !== 'guided');
          if (c < best - 1e-9 * (1 + best)) { best = c; Object.assign(g, t); moved = true; }
        }
      }
      if (!moved) break;
    }
  }
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return { vertical: r1(g.vertical), horizontal: r1(g.horizontal), rotate: r1(g.rotate) };
}

/** Напрямні (у частках кадру o) → елементи ліній з великою вагою. */
export function guideElements(guides: [number, number, number, number][], ow: number, oh: number): LineEl[] {
  const out: LineEl[] = [];
  for (const [x0, y0, x1, y1] of guides) {
    const dx = (x1 - x0) * ow, dy = (y1 - y0) * oh; const L = Math.hypot(dx, dy); if (L < 1e-6) continue;
    for (let k = 0; k <= 4; k++) out.push({ x: x0 + ((x1 - x0) * k) / 4, y: y0 + ((y1 - y0) * k) / 4, dx: dx / L, dy: dy / L, w: 10 });
  }
  return out;
}
