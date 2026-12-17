// Мазки пензля відновлення: спрощення ламаної, відстань до ламаної, точки вздовж мазка.
// Координати — q-кадр (0…1 по кожній осі); відстані — в частках довгого боку (через аспект ax, ay).
import type { HealSpot } from './recipe';

export const MAX_STROKE_PTS = 16;

/** Точки мазка як пари [x, y]; для старих круглих плям — одна точка в центрі. */
export function strokePts(s: Pick<HealSpot, 'x' | 'y' | 'pts'>): [number, number][] {
  const p = s.pts;
  if (!p || p.length < 2) return [[s.x, s.y]];
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < p.length; i += 2) out.push([p[i], p[i + 1]]);
  return out;
}

/** Ramer–Douglas–Peucker у метриці довгого боку; поріг росте, доки точок не стане ≤ maxN. */
export function simplify(pts: [number, number][], tol: number, ax: number, ay: number, maxN = MAX_STROKE_PTS): [number, number][] {
  if (pts.length <= 2) return pts.slice();
  const d2seg = (p: [number, number], a: [number, number], b: [number, number]) => {
    const px = (p[0] - a[0]) * ax, py = (p[1] - a[1]) * ay, bx = (b[0] - a[0]) * ax, by = (b[1] - a[1]) * ay;
    const t = Math.max(0, Math.min(1, (px * bx + py * by) / Math.max(1e-12, bx * bx + by * by)));
    return Math.hypot(px - bx * t, py - by * t);
  };
  const run = (eps: number) => {
    const keep = new Uint8Array(pts.length); keep[0] = 1; keep[pts.length - 1] = 1;
    const stack: [number, number][] = [[0, pts.length - 1]];
    while (stack.length) {
      const [i0, i1] = stack.pop()!; let best = -1, bd = 0;
      for (let i = i0 + 1; i < i1; i++) { const d = d2seg(pts[i], pts[i0], pts[i1]); if (d > bd) { bd = d; best = i; } }
      if (best > 0 && bd > eps) { keep[best] = 1; stack.push([i0, best], [best, i1]); }
    }
    return pts.filter((_, i) => keep[i]);
  };
  let eps = tol; let out = run(eps);
  while (out.length > maxN) { eps *= 1.5; out = run(eps); }
  return out;
}

/** Відстань (частки довгого боку) від точки до ламаної. */
export function distToPolyline(x: number, y: number, P: [number, number][], ax: number, ay: number): number {
  if (P.length === 1) return Math.hypot((x - P[0][0]) * ax, (y - P[0][1]) * ay);
  let best = Infinity;
  for (let j = 0; j + 1 < P.length; j++) {
    const a = P[j], b = P[j + 1];
    const px = (x - a[0]) * ax, py = (y - a[1]) * ay, bx = (b[0] - a[0]) * ax, by = (b[1] - a[1]) * ay;
    const t = Math.max(0, Math.min(1, (px * bx + py * by) / Math.max(1e-12, bx * bx + by * by)));
    best = Math.min(best, Math.hypot(px - bx * t, py - by * t));
  }
  return best;
}

/** Рівномірні точки вздовж ламаної з кроком step (частки довгого боку). */
export function resample(P: [number, number][], step: number, ax: number, ay: number): [number, number][] {
  if (P.length === 1) return [P[0]];
  const out: [number, number][] = [P[0]];
  for (let j = 0; j + 1 < P.length; j++) {
    const a = P[j], b = P[j + 1]; const L = Math.hypot((b[0] - a[0]) * ax, (b[1] - a[1]) * ay);
    const n = Math.max(1, Math.ceil(L / Math.max(1e-6, step)));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}

/** Центр і радіус кола, що охоплює мазок (частки довгого боку для радіуса). */
export function bounds(P: [number, number][], r: number, ax: number, ay: number): [number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let R = 0; for (const [x, y] of P) R = Math.max(R, Math.hypot((x - cx) * ax, (y - cy) * ay));
  return [cx, cy, R + r];
}
