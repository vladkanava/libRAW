// RAW (DNG/ProRAW, CR2/CR3, NEF, ARW, RAF, ORF, RW2…): LibRaw у WebAssembly без потоків, у Worker.
// Вихід LibRaw — лінійний XYZ (D65) з балансом білого камери; тут → лінійний Display P3 (half-float) + базова експозиція DNG.
import type { Decoded, FullSource } from './decode';
import { XYZ_TO_P3, type Mat3 } from '../core/color';

interface RawOut { w: number; h: number; rgb: Uint16Array; info: { make: string; model: string; baseline: number; flip: number } }

function runWorker(buf: ArrayBuffer, half: boolean): Promise<RawOut> {
  return new Promise((res, rej) => {
    const wk = new Worker(new URL('../workers/raw.worker.ts', import.meta.url), { type: 'module' });
    wk.onmessage = (e) => { wk.terminate(); if (e.data.error) rej(new Error('RAW: ' + e.data.error)); else res(e.data as RawOut); };
    wk.onerror = (e) => { wk.terminate(); rej(new Error('RAW: ' + (e.message || 'помилка Worker'))); };
    wk.postMessage({ id: 1, base: import.meta.env.BASE_URL, buf, half }, [buf]);
  });
}

// float32 → half (IEEE 754 binary16)
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
export function toHalf(v: number): number {
  f32[0] = v; const x = u32[0];
  const s = (x >>> 16) & 0x8000; let e = ((x >>> 23) & 0xff) - 127 + 15; let m = x & 0x7fffff;
  if (e <= 0) { if (e < -10) return s; m = (m | 0x800000) >> (1 - e); return s | ((m + 0x1000) >> 13); } // перенос у нормалізовані — коректний
  if (e >= 31) return s | 0x7c00;
  // додавання (не OR): округлення мантиси може перенестися в експоненту (0.49999 → 0.5)
  return s | Math.min(0x7c00, (e << 10) + ((m + 0x1000) >> 13));
}
const toG = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - 0.055);

/** Матриця XYZ → лінійний P3 з урахуванням базової експозиції. */
function conv(info: RawOut['info']): Mat3 { const k = Math.pow(2, info.baseline || 0) / 65535; return XYZ_TO_P3.map((v) => v * k) as Mat3; }

/** Область (sx,sy,sw,sh) повного зображення з кроком step (усереднення step×step) → half RGBA і 8-біт P3. */
function region(o: RawOut, M: Mat3, sx: number, sy: number, sw: number, sh: number, step: number, want8: boolean) {
  const ow = Math.max(1, Math.floor(sw / step)), oh = Math.max(1, Math.floor(sh / step));
  const half = new Uint16Array(ow * oh * 4); const px8 = want8 ? new Uint8ClampedArray(ow * oh * 4) : null;
  const one = toHalf(1);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    let X = 0, Y = 0, Z = 0, n = 0;
    for (let dy = 0; dy < step; dy++) { const yy = sy + y * step + dy; if (yy >= o.h) break; for (let dx = 0; dx < step; dx++) { const xx = sx + x * step + dx; if (xx >= o.w) break; const i = (yy * o.w + xx) * 3; X += o.rgb[i]; Y += o.rgb[i + 1]; Z += o.rgb[i + 2]; n++; } }
    X /= n || 1; Y /= n || 1; Z /= n || 1;
    const r = Math.max(0, M[0] * X + M[1] * Y + M[2] * Z), g = Math.max(0, M[3] * X + M[4] * Y + M[5] * Z), b = Math.max(0, M[6] * X + M[7] * Y + M[8] * Z);
    const j = (y * ow + x) * 4;
    half[j] = toHalf(r); half[j + 1] = toHalf(g); half[j + 2] = toHalf(b); half[j + 3] = one;
    if (px8) { px8[j] = toG(Math.min(1, r)) * 255 + 0.5; px8[j + 1] = toG(Math.min(1, g)) * 255 + 0.5; px8[j + 2] = toG(Math.min(1, b)) * 255 + 0.5; px8[j + 3] = 255; }
  }
  return { half, px8, ow, oh };
}

export async function decodeRaw(b: Blob, maxEdge: number): Promise<Decoded> {
  const o = await runWorker(await b.arrayBuffer(), true); // половинний розмір — швидко, для перегляду
  const M = conv(o.info);
  const step = Math.max(1, Math.ceil(Math.max(o.w, o.h) / maxEdge));
  const { half, px8, ow, oh } = region(o, M, 0, 0, o.w, o.h, step, true);
  return { pixels: px8!, pw: ow, ph: oh, fullW: o.w * 2, fullH: o.h * 2, kind: 'raw', linear16: half };
}

export async function openRawFull(b: Blob): Promise<FullSource> {
  let o: RawOut;
  try { o = await runWorker(await b.arrayBuffer(), false); }
  catch (e) {
    // замало пам'яті для повного розміру — половинний (чесно про це в README)
    console.warn('RAW повного розміру не вдалося, половинний:', e);
    const h = await runWorker(await b.arrayBuffer(), true);
    o = h;
  }
  const M = conv(o.info);
  return {
    width: o.w, height: o.h, linear: true,
    read16: (sx, sy, sw, sh) => region(o, M, sx, sy, sw, sh, 1, false).half,
    read: (sx, sy, sw, sh) => region(o, M, sx, sy, sw, sh, 1, true).px8!,
    close: () => { o = null as unknown as RawOut; },
  };
}
