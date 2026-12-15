// Геометрія кадру: джерело (s) → орієнтоване (o) → виправлене перспективою (q) → кадр (u).
// Усі матриці — 3×3 row-major, у нормованих координатах [0,1]².
import type { Recipe } from './recipe';
import { inv, mul, type Mat3 } from './color';

export const ASPECTS: { id: string; label: string; r: number | null }[] = [
  { id: 'free', label: 'Вільно', r: null },
  { id: 'orig', label: 'Оригінал', r: 0 },
  { id: '1:1', label: '1:1', r: 1 },
  { id: '4:5', label: '4:5', r: 4 / 5 },
  { id: '5:4', label: '5:4', r: 5 / 4 },
  { id: '3:2', label: '3:2', r: 3 / 2 },
  { id: '2:3', label: '2:3', r: 2 / 3 },
  { id: '4:3', label: '4:3', r: 4 / 3 },
  { id: '3:4', label: '3:4', r: 3 / 4 },
  { id: '16:9', label: '16:9', r: 16 / 9 },
  { id: '9:16', label: '9:16', r: 9 / 16 },
];

export function orientedDims(r: Recipe, sw: number, sh: number): [number, number] {
  return r.orient.rot % 2 ? [sh, sw] : [sw, sh];
}

/** o → s */
export function orientMatrix(r: Recipe): Mat3 {
  // спершу віддзеркалення в орієнтованому просторі, потім зворотний поворот
  let m: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (r.orient.flipH) m = mul([-1, 0, 1, 0, 1, 0, 0, 0, 1], m);
  if (r.orient.flipV) m = mul([1, 0, 0, 0, -1, 1, 0, 0, 1], m);
  const k = ((r.orient.rot % 4) + 4) % 4;
  let rot: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (k === 1) rot = [0, 1, 0, -1, 0, 1, 0, 0, 1]; // s = (o.y, 1 - o.x)
  if (k === 2) rot = [-1, 0, 1, 0, -1, 1, 0, 0, 1];
  if (k === 3) rot = [0, -1, 1, 1, 0, 0, 0, 0, 1]; // s = (1 - o.y, o.x)
  return mul(rot, m);
}

/** q → o: обернена гомографія геометрії (вертикаль, горизонталь, поворот, аспект, масштаб, зсув). */
export function uprightMatrix(r: Recipe, ow: number, oh: number): Mat3 {
  const g = r.geometry;
  if (!g.vertical && !g.horizontal && !g.rotate && !g.aspect && g.scale === 100 && !g.offsetX && !g.offsetY) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const hh = oh / 2;
  // нормовані → центровані (у частках півисоти)
  const N: Mat3 = [ow, 0, -ow / 2, 0, oh, -oh / 2, 0, 0, 1].map((v, i) => (i < 6 ? v / hh : v)) as Mat3;
  const Ninv = inv(N);
  const pv = (g.vertical / 100) * 0.45, ph = (g.horizontal / 100) * 0.45;
  const K: Mat3 = [1, 0, 0, 0, 1, 0, ph, pv, 1];
  const a = (g.rotate * Math.PI) / 180;
  const R: Mat3 = [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
  const asp = 1 + (g.aspect / 100) * 0.5;
  const A: Mat3 = [asp >= 1 ? 1 / asp : 1, 0, 0, 0, asp >= 1 ? 1 : asp, 0, 0, 0, 1];
  const s = 100 / g.scale;
  const S: Mat3 = [s, 0, 0, 0, s, 0, 0, 0, 1];
  const T: Mat3 = [1, 0, -(g.offsetX / 100) * 0.5 * (ow / hh), 0, 1, -(g.offsetY / 100), 0, 0, 1];
  // виправлений центр. → оригінальний центр.: K · R · A · S · T
  const G = mul(K, mul(R, mul(A, mul(S, T))));
  return mul(Ninv, mul(G, N));
}

/** u (вихідний кадр) → q. */
export function cropMatrix(r: Recipe, ow: number, oh: number): Mat3 {
  const c = r.crop;
  const a = (c.angle * Math.PI) / 180;
  const W = c.cw * ow, H = c.ch * oh;
  const cs = Math.cos(a), sn = Math.sin(a);
  // Qpx = C + R·((u-0.5)⊙(W,H)); q = Qpx/(ow,oh)
  const m: Mat3 = [
    (cs * W) / ow, (-sn * H) / ow, (c.cx * ow - 0.5 * cs * W + 0.5 * sn * H) / ow,
    (sn * W) / oh, (cs * H) / oh, (c.cy * oh - 0.5 * sn * W - 0.5 * cs * H) / oh,
    0, 0, 1,
  ];
  return m;
}

/** Розмір виходу у px джерела. */
export function outputDims(r: Recipe, sw: number, sh: number): [number, number] {
  const [ow, oh] = orientedDims(r, sw, sh);
  return [Math.max(1, Math.round(r.crop.cw * ow)), Math.max(1, Math.round(r.crop.ch * oh))];
}

export function applyM(m: Mat3, x: number, y: number): [number, number] {
  const X = m[0] * x + m[1] * y + m[2], Y = m[3] * x + m[4] * y + m[5], Z = m[6] * x + m[7] * y + m[8];
  return [X / Z, Y / Z];
}

export function lensMap(s: [number, number], k1: number, sw: number, sh: number, ca = 1): [number, number] {
  const hd = 0.5 * Math.hypot(sw, sh);
  const dx = ((s[0] - 0.5) * sw) / hd, dy = ((s[1] - 0.5) * sh) / hd;
  const k = 1 + k1 * (dx * dx + dy * dy);
  return [0.5 + (s[0] - 0.5) * k * ca, 0.5 + (s[1] - 0.5) * k * ca];
}

export function k1Of(r: Recipe): number {
  const d = r.optics.distortion / 100;
  // d>0 виправляє бочку; для подушки додаємо масштаб, щоб не було порожніх кутів
  return d >= 0 ? -d * 0.18 : -d * 0.18 / (1 - d * 0.18);
}

/** u → s повністю (для обчислення меж плиток). */
export function uToS(r: Recipe, sw: number, sh: number, u: [number, number]): [number, number] {
  const [ow, oh] = orientedDims(r, sw, sh);
  const q = applyM(cropMatrix(r, ow, oh), u[0], u[1]);
  const o = applyM(uprightMatrix(r, ow, oh), q[0], q[1]);
  const s = applyM(orientMatrix(r), o[0], o[1]);
  return lensMap(s, k1Of(r), sw, sh);
}

/** q → s (без кадру). */
export function qToS(r: Recipe, sw: number, sh: number, q: [number, number]): [number, number] {
  const [ow, oh] = orientedDims(r, sw, sh);
  const o = applyM(uprightMatrix(r, ow, oh), q[0], q[1]);
  const s = applyM(orientMatrix(r), o[0], o[1]);
  return lensMap(s, k1Of(r), sw, sh);
}

/** Чи весь кадр кропу всередині зображення (з урахуванням геометрії). */
export function cropInside(r: Recipe, sw: number, sh: number): boolean {
  for (let i = 0; i <= 8; i++) for (const [x, y] of [[i / 8, 0], [i / 8, 1], [0, i / 8], [1, i / 8]] as [number, number][]) {
    const s = uToS(r, sw, sh, [x, y]);
    if (s[0] < -1e-4 || s[0] > 1 + 1e-4 || s[1] < -1e-4 || s[1] > 1 + 1e-4) return false;
  }
  return true;
}

/** Найбільший кадр заданого аспекту й кута з центром (cx,cy), що вміщується в зображення. */
export function fitCrop(r: Recipe, sw: number, sh: number, aspect: number | null): Recipe['crop'] {
  const [ow, oh] = orientedDims(r, sw, sh);
  const c = { ...r.crop };
  const asp = aspect ?? (c.cw * ow) / (c.ch * oh);
  // бінарний пошук масштабу
  let lo = 0.02, hi = 1.0;
  const test = (sc: number) => {
    let W = ow * sc, H = W / asp;
    if (H > oh * sc) { H = oh * sc; W = H * asp; }
    const t = { ...r, crop: { ...c, cw: W / ow, ch: H / oh } };
    return [cropInside(t as Recipe, sw, sh), W / ow, H / oh] as const;
  };
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (test(m)[0]) lo = m; else hi = m; }
  const [, cw, ch] = test(lo);
  return { ...c, cw, ch };
}

/** Автовирівнювання горизонту: аналіз градієнтів (гістограма кутів біля 0° і 90°). */
export function autoStraighten(gray: Float32Array, w: number, h: number): number {
  const bins = new Float64Array(181); // −45..45 з кроком 0.5°
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = (gray[i + 1] - gray[i - 1]) * 2 + gray[i - w + 1] - gray[i - w - 1] + gray[i + w + 1] - gray[i + w - 1];
    const gy = (gray[i + w] - gray[i - w]) * 2 + gray[i + w - 1] - gray[i - w - 1] + gray[i + w + 1] - gray[i - w + 1];
    const m = Math.hypot(gx, gy);
    if (m < 0.08) continue;
    // напрям краю (перпендикуляр до градієнта)
    let a = (Math.atan2(gy, gx) * 180) / Math.PI + 90;
    a = ((a % 90) + 90) % 90; // 0..90
    if (a > 45) a -= 90; // −45..45 відносно горизонталі/вертикалі
    const b = Math.round((a + 45) * 2);
    bins[b] += m;
  }
  // згладжування й пошук піку поблизу 0 (|кут| ≤ 15°)
  let best = 90, bv = -1;
  for (let b = 60; b <= 120; b++) {
    const v = bins[b - 1] * 0.5 + bins[b] + bins[b + 1] * 0.5;
    if (v > bv) { bv = v; best = b; }
  }
  const angle = best / 2 - 45;
  // повертаємо кадр у протилежний бік
  return Math.abs(angle) < 0.25 ? 0 : -angle;
}
