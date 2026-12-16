// Вбудовані профілі (власні, згенеровані): 3D-таблиця 33³ у гамма-просторі Display P3.
import { p3ToOklab, oklabToP3, toLinear, type Vec3 } from './color';

export const PROFILES: { id: string; label: string }[] = [
  { id: 'standard', label: 'Стандартний' },
  { id: 'vivid', label: 'Яскравий' },
  { id: 'landscape', label: 'Пейзаж' },
  { id: 'portrait', label: 'Портрет' },
  { id: 'neutral', label: 'Нейтральний' },
  { id: 'mono', label: 'Монохром' },
];
const toG = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const hueW = (h: number, c: number, s: number) => Math.exp(-0.5 * (((((h - c) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI) / s) ** 2);
/** Плавна S-крива яскравості OkLab навколо 0.55 (k > 0 — контрастніше). */
const sCurve = (L: number, k: number) => { const x = L - 0.55; return 0.55 + x * (1 + k) - k * x * x * x * 4; };

function transform(id: string, lab: Vec3): Vec3 {
  let [L, a, b] = lab;
  const C = Math.hypot(a, b), h = Math.atan2(b, a);
  let k = 1;
  // захист від перенасичення: що насиченіше, то менше підсилення
  const soft = (gain: number) => 1 + (gain - 1) * (1 - Math.min(1, C / 0.3));
  switch (id) {
    case 'vivid': k = soft(1.3); L = sCurve(L, 0.12); break;
    case 'landscape': k = soft(1 + 0.3 * Math.max(hueW(h, 2.4, 0.6), hueW(h, -1.9, 0.6)) + 0.08); L = sCurve(L, 0.08); break;
    case 'portrait': { const skin = hueW(h, 0.95, 0.45); k = 1 - 0.1 * skin + 0.04 * (1 - skin); L = L + 0.02 * skin * Math.sin(Math.PI * Math.min(1, L)); L = sCurve(L, -0.05); break; }
    case 'neutral': k = 0.88; L = sCurve(L, -0.12); break;
    case 'mono': k = 0; L = sCurve(L, 0.08); break;
  }
  return [Math.min(1.2, Math.max(0, L)), a * k, b * k];
}

const cache = new Map<string, Float32Array>();
export const PROFILE_N = 33;
/** RGB-таблиця (R найшвидший), вхід і вихід — гамма P3. */
export function buildProfile(id: string): Float32Array | null {
  if (id === 'standard' || !PROFILES.some((p) => p.id === id)) return null;
  const c = cache.get(id); if (c) return c;
  const n = PROFILE_N; const out = new Float32Array(n * n * n * 3);
  let i = 0;
  for (let bi = 0; bi < n; bi++) for (let gi = 0; gi < n; gi++) for (let ri = 0; ri < n; ri++) {
    const lin: Vec3 = [toLinear(ri / (n - 1)), toLinear(gi / (n - 1)), toLinear(bi / (n - 1))];
    const lab = p3ToOklab([Math.max(lin[0], 1e-7), Math.max(lin[1], 1e-7), Math.max(lin[2], 1e-7)]);
    const o = oklabToP3(transform(id, lab));
    out[i++] = toG(Math.min(1, Math.max(0, o[0]))); out[i++] = toG(Math.min(1, Math.max(0, o[1]))); out[i++] = toG(Math.min(1, Math.max(0, o[2])));
  }
  cache.set(id, out);
  return out;
}
