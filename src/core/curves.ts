import type { Pt, Recipe } from './recipe';

/** Монотонний кубічний сплайн (Fritsch–Carlson) через точки кривої. */
export function makeSpline(ptsIn: Pt[]): (x: number) => number {
  const pts = [...ptsIn].sort((a, b) => a[0] - b[0]).filter((p, i, a) => i === 0 || p[0] - a[i - 1][0] > 1e-4);
  const n = pts.length;
  if (n < 2) return (x) => x;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  if (n === 2) {
    const [x0, x1] = xs, [y0, y1] = ys;
    return (x) => (x <= x0 ? y0 : x >= x1 ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0));
  }
  const d: number[] = [], m: number[] = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

export const curveEval = (pts: Pt[], x: number) => makeSpline(pts)(x);

const bell = (x: number, a: number, b: number) => {
  if (x <= a || x >= b) return 0;
  const t = (x - a) / (b - a);
  const s = Math.sin(Math.PI * t);
  return s * s;
};

/** Параметрична крива: 4 регіони з трьома межами. */
export function makeParametric(p: Recipe['pcurve']): (x: number) => number {
  const { highlights, lights, darks, shadows } = p;
  if (!highlights && !lights && !darks && !shadows) return (x) => x;
  const s1 = Math.min(Math.max(p.s1, 0.05), 0.9), s2 = Math.min(Math.max(p.s2, s1 + 0.02), 0.95), s3 = Math.min(Math.max(p.s3, s2 + 0.02), 0.98);
  const k = 0.0028; // ±100 → ±0.28 у піку
  const raw = (x: number) =>
    x + k * (shadows * bell(x, -0.02, s2 * 0.9) * 0.8 + darks * bell(x, s1 * 0.3, (s2 + s3) / 2) + lights * bell(x, (s1 + s2) / 2, s3 + (1 - s3) * 0.7) + highlights * bell(x, s2 * 1.05, 1.02) * 0.8);
  // монотонність
  const N = 1024; const tab = new Float64Array(N + 1);
  let prev = -Infinity;
  for (let i = 0; i <= N; i++) { let v = raw(i / N); v = Math.max(v, prev + 1e-5); tab[i] = v; prev = v; }
  return (x) => {
    const f = Math.min(Math.max(x, 0), 1) * N; const i = Math.min(N - 1, Math.floor(f)); const t = f - i;
    return Math.min(1, Math.max(0, tab[i] * (1 - t) + tab[i + 1] * t));
  };
}

export const LUT_SIZE = 1024;

/** RGBA-рядок LUT: R=майстер (параметрична ∘ RGB-крива), G,B,A = криві R,G,B. */
export function buildCurveRow(r: Pick<Recipe, 'curve' | 'pcurve'>): Float32Array {
  const out = new Float32Array(LUT_SIZE * 4);
  const par = makeParametric(r.pcurve);
  const m = makeSpline(r.curve.rgb), cr = makeSpline(r.curve.r), cg = makeSpline(r.curve.g), cb = makeSpline(r.curve.b);
  for (let i = 0; i < LUT_SIZE; i++) {
    const x = i / (LUT_SIZE - 1);
    out[i * 4] = clamp01(m(par(x)));
    out[i * 4 + 1] = clamp01(cr(x));
    out[i * 4 + 2] = clamp01(cg(x));
    out[i * 4 + 3] = clamp01(cb(x));
  }
  return out;
}

export function buildMaskCurveRow(pts: Pt[]): Float32Array {
  const out = new Float32Array(LUT_SIZE * 4);
  const m = makeSpline(pts);
  for (let i = 0; i < LUT_SIZE; i++) {
    const x = i / (LUT_SIZE - 1);
    out[i * 4] = clamp01(m(x)); out[i * 4 + 1] = x; out[i * 4 + 2] = x; out[i * 4 + 3] = x;
  }
  return out;
}

export function isIdentityCurve(pts: Pt[]): boolean {
  return pts.length === 2 && pts[0][0] === 0 && pts[0][1] === 0 && pts[1][0] === 1 && pts[1][1] === 1;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
