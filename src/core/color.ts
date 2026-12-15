// Колірна математика (дзеркало шейдерів для тестів, піпетки, авто).
export type Vec3 = [number, number, number];
export type Mat3 = [number, number, number, number, number, number, number, number, number]; // row-major

export const P3_TO_XYZ: Mat3 = [
  0.4865709486, 0.2656676932, 0.1982172852,
  0.2289745641, 0.6917385218, 0.0792869141,
  0.0, 0.0451133819, 1.0439443689,
];
export const SRGB_TO_XYZ: Mat3 = [
  0.4123907993, 0.3575843394, 0.1804807884,
  0.2126390059, 0.7151686788, 0.0721923154,
  0.0193308187, 0.1191947798, 0.9505321522,
];
export const P3_LUMA: Vec3 = [0.2289745641, 0.6917385218, 0.0792869141];

export function mul(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    let s = 0; for (let k = 0; k < 3; k++) s += a[i * 3 + k] * b[k * 3 + j]; r[i * 3 + j] = s;
  }
  return r;
}
export function apply(m: Mat3, v: Vec3): Vec3 {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}
export function inv(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const s = 1 / det;
  return [A * s, -(b * i - c * h) * s, (b * f - c * e) * s, B * s, (a * i - c * g) * s, -(a * f - c * d) * s, C * s, -(a * h - b * g) * s, (a * e - b * d) * s];
}
export const IDENT: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export const XYZ_TO_P3 = inv(P3_TO_XYZ);
export const XYZ_TO_SRGB = inv(SRGB_TO_XYZ);
export const P3_TO_SRGB = mul(XYZ_TO_SRGB, P3_TO_XYZ);
export const SRGB_TO_P3 = mul(XYZ_TO_P3, SRGB_TO_XYZ);

// OkLab
const OK_M1: Mat3 = [0.8189330101, 0.3618667424, -0.1288597137, 0.0329845436, 0.9293118715, 0.0361456387, 0.0482003018, 0.2643662691, 0.633851707];
const OK_M2: Mat3 = [0.2104542553, 0.793617785, -0.0040720468, 1.9779984951, -2.428592205, 0.4505937099, 0.0259040371, 0.7827717662, -0.808675766];
export const P3_TO_LMS = mul(OK_M1, P3_TO_XYZ);
export const LMS_TO_P3 = inv(P3_TO_LMS);
export const OK_M2_INV = inv(OK_M2);
export const OK_M2_ = OK_M2;

export function p3ToOklab(c: Vec3): Vec3 {
  const l = apply(P3_TO_LMS, c).map((x) => Math.cbrt(x)) as Vec3;
  return apply(OK_M2, l);
}
export function oklabToP3(c: Vec3): Vec3 {
  const l = apply(OK_M2_INV, c).map((x) => x * x * x) as Vec3;
  return apply(LMS_TO_P3, l);
}

// Передавальна функція sRGB/P3
export const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
export const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

// ---- Баланс білого ----
// Bradford
const BRAD: Mat3 = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
const BRAD_INV = inv(BRAD);

function xyToXYZ(x: number, y: number): Vec3 { return [x / y, 1, (1 - x - y) / y]; }

/** Колірність чорного тіла / денного світла для CCT (Kelvin). */
export function cctToXy(T: number): [number, number] {
  T = Math.min(25000, Math.max(1667, T));
  let x: number;
  if (T <= 4000) x = -0.2661239e9 / T ** 3 - 0.2343589e6 / T ** 2 + 0.8776956e3 / T + 0.17991;
  else x = -3.0258469e9 / T ** 3 + 2.1070379e6 / T ** 2 + 0.2226347e3 / T + 0.24039;
  let y: number;
  if (T <= 2222) y = -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683;
  else if (T <= 4000) y = -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867;
  else y = 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  return [x, y];
}

export const D65_XY: [number, number] = [0.3127, 0.329];
const REF_MIRED = 1e6 / 6504;

/**
 * Відносні temp/tint (−100..100) → колірність «джерела світла», яке ми нейтралізуємо.
 * temp > 0 → тепліше зображення (нейтралізуємо холоднiше джерело).
 */
export function tempTintToWhiteXy(temp: number, tint: number): [number, number] {
  // ±100 ≈ ±120 mired
  const mired = REF_MIRED + temp * 1.2;
  const T = 1e6 / Math.max(20, mired);
  const [px, py] = cctToXy(T);
  const [rx, ry] = cctToXy(6504);
  // зсув відносно D65 уздовж локусу
  let x = D65_XY[0] + (px - rx);
  let y = D65_XY[1] + (py - ry);
  // tint: перпендикулярно (у uv), + → пурпурове зображення (нейтралізуємо зелене джерело)
  const tn = tint * 0.00055;
  // нормаль до локусу приблизно в напрямку (−dy, dx)
  const [ax, ay] = cctToXy(T * 1.01);
  let nx = -(ay - py), ny = ax - px; const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
  if (ny < 0) { nx = -nx; ny = -ny; }
  x += nx * tn; y += ny * tn;
  return [x, y];
}

/** Матриця WB у лінійному P3: адаптація від білого (temp,tint) до D65 (Bradford). */
export function wbMatrix(temp: number, tint: number): Mat3 {
  if (temp === 0 && tint === 0) return IDENT;
  const [wx, wy] = tempTintToWhiteXy(-temp, tint);
  const src = apply(BRAD, xyToXYZ(wx, wy));
  const dst = apply(BRAD, xyToXYZ(D65_XY[0], D65_XY[1]));
  const D: Mat3 = [dst[0] / src[0], 0, 0, 0, dst[1] / src[1], 0, 0, 0, dst[2] / src[2]];
  const M = mul(BRAD_INV, mul(D, BRAD));
  return mul(XYZ_TO_P3, mul(M, P3_TO_XYZ));
}

/** Піпетка: знайти temp/tint, що робить колір пікселя (лінійний P3) нейтральним. */
export function solveWB(rgb: Vec3, startTemp = 0, startTint = 0): { temp: number; tint: number } {
  const err = (t: number, n: number) => {
    const o = apply(wbMatrix(t, n), rgb);
    const lab = p3ToOklab([Math.max(o[0], 1e-6), Math.max(o[1], 1e-6), Math.max(o[2], 1e-6)]);
    return lab[1] * lab[1] + lab[2] * lab[2];
  };
  let t = startTemp, n = startTint;
  let step = 32;
  let best = err(t, n);
  for (let it = 0; it < 200 && step > 0.05; it++) {
    let moved = false;
    for (const [dt, dn] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const tt = Math.max(-100, Math.min(100, t + dt)), nn = Math.max(-100, Math.min(100, n + dn));
      const e = err(tt, nn);
      if (e < best) { best = e; t = tt; n = nn; moved = true; }
    }
    if (!moved) step /= 2;
  }
  return { temp: Math.round(t * 10) / 10, tint: Math.round(n * 10) / 10 };
}

/** Kelvin з XMP → відносна температура (для відрендерених зображень, база 5500K ≈ «як знято»). */
export function kelvinToRelative(K: number, asShotK = 5500): number {
  const d = (1e6 / asShotK - 1e6 / K) / 1.2;
  return Math.max(-100, Math.min(100, d));
}
