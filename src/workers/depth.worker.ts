// Карта глибини на пристрої: Depth Anything V2 Small (int8 ONNX) через onnxruntime-web (WASM, один потік, CPU).
// Вихід: 0 — найближче, 1 — найдальше (відносна глибина), уточнена за краями зображення guided filter.
import * as ort from 'onnxruntime-web/wasm';
import { guided } from '../core/guided';

interface Req { id: number; base: string; w: number; h: number; rgba: Uint8ClampedArray }

let session: Promise<ort.InferenceSession> | null = null;
function getSession(base: string) {
  if (!session) {
    ort.env.wasm.wasmPaths = base + 'ort/';
    ort.env.wasm.numThreads = 1; // без SharedArrayBuffer (GitHub Pages не дає COOP/COEP)
    ort.env.wasm.proxy = false;
    session = ort.InferenceSession.create(base + 'models/depth_anything_v2_small_int8.onnx', { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    session.catch(() => { session = null; });
  }
  return session;
}

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
const MODEL_LONG = 518; // розмір навчання моделі; сторони кратні 14

function bilinear(src: Float32Array, sw: number, sh: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = ((y + 0.5) / h) * sh - 0.5; const y0 = Math.max(0, Math.floor(fy)), y1 = Math.min(sh - 1, y0 + 1); const ty = Math.min(1, Math.max(0, fy - y0));
    for (let x = 0; x < w; x++) {
      const fx = ((x + 0.5) / w) * sw - 0.5; const x0 = Math.max(0, Math.floor(fx)), x1 = Math.min(sw - 1, x0 + 1); const tx = Math.min(1, Math.max(0, fx - x0));
      const a = src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx;
      const b = src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx;
      out[y * w + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

export async function estimateDepth(base: string, rgba: Uint8ClampedArray, w: number, h: number): Promise<Float32Array> {
  const s = await getSession(base);
  const k = MODEL_LONG / Math.max(w, h);
  const mw = Math.max(14, Math.round((w * k) / 14) * 14), mh = Math.max(14, Math.round((h * k) / 14) * 14);
  // вхід: RGB (sRGB 0..1), нормалізація ImageNet, білінійне масштабування
  const chans = [0, 1, 2].map((c) => { const a = new Float32Array(w * h); for (let i = 0; i < w * h; i++) a[i] = rgba[i * 4 + c] / 255; return bilinear(a, w, h, mw, mh); });
  const input = new Float32Array(3 * mw * mh);
  for (let c = 0; c < 3; c++) for (let i = 0; i < mw * mh; i++) input[c * mw * mh + i] = (chans[c][i] - MEAN[c]) / STD[c];
  const res = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, mh, mw]) });
  const out = res[s.outputNames[0]];
  const disp = out.data as Float32Array; const [oh, ow] = [out.dims[1], out.dims[2]];
  // відносна обернена глибина → 0 (близько) … 1 (далеко), стійкі межі за перцентилями
  const sorted = Float32Array.from(disp).sort();
  const lo = sorted[Math.floor(sorted.length * 0.01)], hi = sorted[Math.floor(sorted.length * 0.99)];
  const norm = new Float32Array(disp.length);
  for (let i = 0; i < disp.length; i++) norm[i] = 1 - Math.min(1, Math.max(0, (disp[i] - lo) / Math.max(1e-6, hi - lo)));
  out.dispose?.();
  const up = bilinear(norm, ow, oh, w, h);
  // уточнення країв за яскравістю зображення
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = (0.3 * rgba[i * 4] + 0.59 * rgba[i * 4 + 1] + 0.11 * rgba[i * 4 + 2]) / 255;
  return guided(L, up, w, h, Math.max(2, Math.round(Math.max(w, h) / 128)), 1e-3);
}

self.onmessage = async (e: MessageEvent<Req>) => {
  const { id, base, w, h, rgba } = e.data;
  try {
    const t0 = performance.now();
    const d = await estimateDepth(base, rgba, w, h);
    const u8 = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) u8[i] = Math.round(d[i] * 255);
    (self as unknown as Worker).postMessage({ id, w, h, masks: { depth: u8 }, stats: { depthMs: performance.now() - t0 } }, [u8.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, w, h, error: String((err as Error)?.message ?? err) });
  }
};
