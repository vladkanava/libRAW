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

/** Автовирівнювання: структурний тензор (когерентні лінії важать більше за шум), гістограма кутів біля 0° і 90°. */
export function straightenAnalysis(grayIn: Float32Array, w: number, h: number): { angle: number; conf: number } {
  // легке розмиття 3×3 проти шуму
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      s += grayIn[yy * w + xx]; n++;
    }
    g[y * w + x] = s / n;
  }
  const N = w * h;
  const xx = new Float64Array(N), xy = new Float64Array(N), yy2 = new Float64Array(N);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = (g[i + 1] - g[i - 1]) * 2 + g[i - w + 1] - g[i - w - 1] + g[i + w + 1] - g[i + w - 1];
    const gy = (g[i + w] - g[i - w]) * 2 + g[i + w - 1] - g[i - w - 1] + g[i + w + 1] - g[i - w + 1];
    xx[i] = gx * gx; xy[i] = gx * gy; yy2[i] = gy * gy;
  }
  // інтегральні зображення для вікна (2R+1)²
  const R = 7, W1 = w + 1;
  const integ = (a: Float64Array) => {
    const I = new Float64Array(W1 * (h + 1));
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += a[y * w + x]; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row; } }
    return I;
  };
  const Ixx = integ(xx), Ixy = integ(xy), Iyy = integ(yy2);
  const box = (I: Float64Array, x0: number, y0: number, x1: number, y1: number) => I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0];
  const bins = new Float64Array(181); // −45..45 з кроком 0.5°
  const sums = new Float64Array(181);
  for (let y = R + 1; y < h - R - 1; y += 1) for (let x = R + 1; x < w - R - 1; x += 1) {
    const x0 = x - R, y0 = y - R, x1 = x + R + 1, y1 = y + R + 1;
    const a = box(Ixx, x0, y0, x1, y1), b = box(Ixy, x0, y0, x1, y1), c = box(Iyy, x0, y0, x1, y1);
    const tr = a + c; if (tr < 0.0016 * (2 * R + 1) * (2 * R + 1)) continue; // слабкі градієнти (плавне небо) — не лінії
    const d = Math.sqrt((a - c) * (a - c) + 4 * b * b);
    const coh = d / tr; // 0 — шум/текстура, 1 — пряма лінія
    if (coh < 0.85) continue;
    const wgt = coh * coh * Math.sqrt(d);
    // напрям градієнта → напрям краю
    let ang = (0.5 * Math.atan2(2 * b, a - c) * 180) / Math.PI + 90;
    ang = ((ang % 90) + 90) % 90;
    if (ang > 45) ang -= 90;
    const bi = Math.round((ang + 45) * 2); bins[bi] += wgt; sums[bi] += wgt * ang;
  }
  let best = 90, bv = -1;
  for (let k = 60; k <= 120; k++) {
    const v = bins[k - 1] * 0.5 + bins[k] + bins[k + 1] * 0.5;
    if (v > bv) { bv = v; best = k; }
  }
  // уточнення: зважене середнє точних кутів у ±1.5° від піку
  let sw = 0, sa = 0;
  for (let k = Math.max(0, best - 3); k <= Math.min(180, best + 3); k++) { sw += bins[k]; sa += sums[k]; }
  // кут лінії в кадрі (y донизу) = кут кадрування, що її вирівнює
  const angle = sw > 0 ? sa / sw : best / 2 - 45;
  // впевненість: частка ваги піку серед усіх кутів у ±15°
  let tot = 0; for (let k = 60; k <= 120; k++) tot += bins[k];
  return { angle, conf: tot > 0 ? sw / tot : 0 };
}

/** Кут кадрування, що вирівнює домінантні лінії; 0, якщо прямих ліній не знайдено. */
export const STRAIGHTEN_MIN_CONF = 0.3;
export function autoStraighten(gray: Float32Array, w: number, h: number): number {
  const { angle, conf } = straightenAnalysis(gray, w, h);
  if (conf < STRAIGHTEN_MIN_CONF || Math.abs(angle) < 0.25) return 0;
  return angle;
}
