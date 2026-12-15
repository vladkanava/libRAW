// AI-сегментація у Web Worker: MediaPipe Tasks (WASM, однопотоково, CPU) з моделями з репозиторію.
// Небо — алгоритмічно (колір, яскравість, текстура, зв'язність із верхнім краєм).
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

type Target = 'subject' | 'background' | 'sky' | 'person' | 'skin' | 'hair' | 'clothes';
interface Req { id: number; base: string; w: number; h: number; rgba: Uint8ClampedArray; targets: Target[] }

// Завантажувач MediaPipe очікує importScripts, а модульний воркер його не має: виконуємо скрипт у глобальній області.
const g = self as unknown as { importScripts: (...u: string[]) => void };
g.importScripts = (...urls: string[]) => {
  for (const u of urls) {
    const x = new XMLHttpRequest(); x.open('GET', u, false); x.send();
    if (x.status !== 200 && x.status !== 0) throw new Error('Не вдалося завантажити ' + u);
    (0, eval)(x.responseText);
  }
};

type Fileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
let fileset: Fileset | null = null;
const segs = new Map<string, ImageSegmenter>();

async function seg(base: string, model: string): Promise<ImageSegmenter> {
  if (!fileset) fileset = { wasmLoaderPath: base + 'mediapipe/vision_wasm_internal.js', wasmBinaryPath: base + 'mediapipe/vision_wasm_internal.wasm' } as Fileset;
  let s = segs.get(model);
  if (!s) {
    s = await ImageSegmenter.createFromOptions(fileset!, {
      baseOptions: { modelAssetPath: base + 'models/' + model, delegate: 'CPU' },
      runningMode: 'IMAGE', outputCategoryMask: false, outputConfidenceMasks: true,
    });
    segs.set(model, s);
  }
  return s;
}

function confidences(s: ImageSegmenter, img: ImageData): Float32Array[] {
  const res = s.segment(img);
  const out = (res.confidenceMasks ?? []).map((m) => m.getAsFloat32Array().slice());
  res.close();
  return out;
}

// ---------- Згладження з урахуванням країв (guided filter) ----------
function boxBlur(a: Float32Array, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let s = 0; const row = y * w;
    for (let x = -r; x <= r; x++) s += a[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      t[row + x] = s / (2 * r + 1);
      s += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += t[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      o[y * w + x] = s / (2 * r + 1);
      s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
    }
  }
  return o;
}
function guided(I: Float32Array, p: Float32Array, w: number, h: number, r: number, eps: number): Float32Array {
  const n = w * h;
  const mI = boxBlur(I, w, h, r), mp = boxBlur(p, w, h, r);
  const Ip = new Float32Array(n), II = new Float32Array(n);
  for (let i = 0; i < n; i++) { Ip[i] = I[i] * p[i]; II[i] = I[i] * I[i]; }
  const mIp = boxBlur(Ip, w, h, r), mII = boxBlur(II, w, h, r);
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) { const v = mII[i] - mI[i] * mI[i]; a[i] = (mIp[i] - mI[i] * mp[i]) / (v + eps); b[i] = mp[i] - a[i] * mI[i]; }
  const ma = boxBlur(a, w, h, r), mb = boxBlur(b, w, h, r);
  const q = new Float32Array(n);
  for (let i = 0; i < n; i++) q[i] = Math.min(1, Math.max(0, ma[i] * I[i] + mb[i]));
  return q;
}

// ---------- Небо ----------
function skyMask(px: Uint8ClampedArray, w: number, h: number): Float32Array {
  const n = w * h; const L = new Float32Array(n);
  const like = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = px[i * 4] / 255, gg = px[i * 4 + 1] / 255, b = px[i * 4 + 2] / 255;
    const l = 0.3 * r + 0.59 * gg + 0.11 * b; L[i] = l;
    const blue = b - Math.max(r, gg) * 0.92; // блакитне небо
    const neutralBright = l > 0.62 && Math.max(r, gg, b) - Math.min(r, gg, b) < 0.16 ? 1 : 0; // хмари / сіре небо
    const warm = l > 0.35 && r > b && r - b < 0.45 && gg > b * 0.85; // захід сонця
    like[i] = Math.max(Math.min(1, Math.max(0, blue * 6 + 0.25 * l)), neutralBright * 0.8, warm ? 0.45 : 0);
  }
  // текстура: небо гладке
  const gm = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; gm[i] = Math.abs(L[i + 1] - L[i - 1]) + Math.abs(L[i + w] - L[i - w]); }
  const tex = boxBlur(gm, w, h, 2);
  // поріг текстури адаптивний: від текстури верхнього краю (чисте небо дуже гладке, хмари — ні)
  const top: number[] = [];
  for (let y = 0; y < Math.max(2, Math.round(h * 0.04)); y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (like[i] > 0.35) top.push(tex[i]); }
  top.sort((a, b) => a - b);
  const tq = top.length ? top[Math.floor(top.length * 0.75)] : 0.01;
  const tMax = Math.min(0.06, Math.max(0.012, tq * 4));
  const cand = new Uint8Array(n);
  for (let i = 0; i < n; i++) cand[i] = like[i] > 0.35 && tex[i] < tMax ? 1 : 0;
  // зв'язність із верхнім краєм (заливка), з урахуванням положення
  const lab = new Uint8Array(n); const st: number[] = [];
  for (let x = 0; x < w; x++) for (let y = 0; y < Math.max(2, Math.round(h * 0.04)); y++) { const i = y * w + x; if (cand[i] && !lab[i]) { lab[i] = 1; st.push(i); } }
  while (st.length) {
    const i = st.pop()!; const x = i % w, y = (i / w) | 0;
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const j of nb) if (j >= 0 && !lab[j] && cand[j] && Math.abs(L[j] - L[i]) < 0.03) { lab[j] = 1; st.push(j); }
  }
  const m = new Float32Array(n);
  for (let i = 0; i < n; i++) m[i] = lab[i];
  return guided(L, boxBlur(m, w, h, 1), w, h, Math.max(2, Math.round(Math.max(w, h) / 160)), 2e-3);
}

self.onmessage = async (e: MessageEvent<Req>) => {
  const { id, base, w, h, rgba, targets } = e.data;
  try {
    const img = new ImageData(new Uint8ClampedArray(rgba), w, h);
    const n = w * h;
    const I = new Float32Array(n);
    for (let i = 0; i < n; i++) I[i] = (rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.59 + rgba[i * 4 + 2] * 0.11) / 255;
    const rr = Math.max(2, Math.round(Math.max(w, h) / 200));
    const out: Record<string, Uint8Array> = {};
    const needPeople = targets.some((t) => ['person', 'skin', 'hair', 'clothes', 'subject', 'background'].includes(t));
    const needObj = targets.some((t) => t === 'subject' || t === 'background' || t === 'sky');
    let people: Float32Array[] | null = null; let obj: Float32Array[] | null = null;
    if (needPeople) people = confidences(await seg(base, 'selfie_multiclass_256x256.tflite'), img);
    if (needObj) obj = confidences(await seg(base, 'deeplab_v3.tflite'), img);
    const fromConf = (f: (i: number) => number) => { const p = new Float32Array(n); for (let i = 0; i < n; i++) p[i] = f(i); return guided(I, p, w, h, rr, 1e-3); };
    let subject: Float32Array | null = null;
    if (needObj && obj && people) {
      // будь-який клас VOC, крім фону, або людина з моделі людей
      const bg = obj[0];
      // крута крива впевненості: прибирає слабкий «туман» 0.1–0.2 по всьому кадру
      const ss = (v: number) => { const t = Math.min(1, Math.max(0, (v - 0.3) / 0.4)); return t * t * (3 - 2 * t); };
      subject = fromConf((i) => ss(Math.max(1 - bg[i], 1 - people![0][i])));
    }
    const pack = (p: Float32Array) => { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = Math.round(p[i] * 255); return u; };
    for (const t of targets) {
      if (t === 'sky') {
        // небо мінус розпізнані об'єкти (літаки, птахи, люди…)
        const sk = skyMask(rgba, w, h);
        if (obj) { const o = fromConf((i) => 1 - obj![0][i]); for (let i = 0; i < n; i++) sk[i] *= 1 - o[i]; }
        out[t] = pack(sk);
      }
      else if (t === 'subject' && subject) out[t] = pack(subject);
      else if (t === 'background' && subject) out[t] = pack(subject.map((v) => 1 - v));
      else if (people) {
        const c = people;
        if (t === 'person') out[t] = pack(fromConf((i) => 1 - c[0][i]));
        if (t === 'hair') out[t] = pack(fromConf((i) => c[1][i]));
        if (t === 'skin') out[t] = pack(fromConf((i) => c[2][i] + c[3][i]));
        if (t === 'clothes') out[t] = pack(fromConf((i) => c[4][i]));
      }
    }
    const stats: Record<string, number> = {};
    for (const [k, v] of Object.entries(out)) { let s = 0; for (let i = 0; i < n; i++) s += v[i]; stats[k] = s / n / 255; }
    (self as unknown as Worker).postMessage({ id, w, h, masks: out, stats }, Object.values(out).map((u) => u.buffer));
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String((err as Error)?.message ?? err) });
  }
};
