// Експорт: плитковий рендер тим самим конвеєром, кодування у воркері, ICC + EXIF.
import type { Recipe } from '../core/recipe';
import type { Renderer } from '../gl/renderer';
import { outputDims } from '../core/geometry';
import { buildICC } from '../core/icc';
import { buildExif, jpegInsert, pngInsert, type MetaInfo, type MetaMode } from './exif';
import { openFull, type FullSource } from './decode';
import { zlibSync } from 'fflate';

export interface ExportOpts {
  format: 'jpeg' | 'png' | 'tiff';
  quality: number; // 1..100
  longEdge: number | null; // null — оригінал
  meta: MetaMode;
  space: 'p3' | 'srgb';
  outputSharpen: number; // 0..1
  watermark?: { text: string; size: number; opacity: number; pos: string } | null;
}

let worker: Worker | null = null;
let jobId = 0;
const pending = new Map<number, (r: { ok: boolean; data?: ArrayBuffer; error?: string }) => void>();
function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('../workers/encode.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => { const cb = pending.get(e.data.id); if (cb) { pending.delete(e.data.id); cb(e.data); } };
    worker.onerror = (e) => { for (const cb of pending.values()) cb({ ok: false, error: e.message || 'Помилка воркера' }); pending.clear(); worker?.terminate(); worker = null; };
  }
  return worker;
}
export function encodeInWorker(format: 'jpeg' | 'png', w: number, h: number, data: ArrayBuffer, quality: number): Promise<Uint8Array> {
  return new Promise((res, rej) => {
    const id = ++jobId;
    pending.set(id, (r) => (r.ok ? res(new Uint8Array(r.data!)) : rej(new Error(r.error))));
    getWorker().postMessage({ id, format, w, h, data, quality }, [data]);
  });
}

export function exportDims(r: Recipe, ren: Renderer, longEdge: number | null): [number, number] {
  const [W, H] = outputDims(r, ren.full.w, ren.full.h);
  if (!longEdge || longEdge >= Math.max(W, H)) return [W, H];
  const s = longEdge / Math.max(W, H);
  return [Math.max(1, Math.round(W * s)), Math.max(1, Math.round(H * s))];
}

const TILE = 1536;

/** Рендер повного кадру в RGBA8 плитками. */
export async function renderFull(ren: Renderer, r: Recipe, W: number, H: number, blob: Blob | null, name: string, opts: { outSRGB: boolean; outputSharpen: number }, progress?: (f: number) => void): Promise<Uint8ClampedArray> {
  const [W0] = outputDims(r, ren.full.w, ren.full.h);
  const scale = W / W0; // вихідні px на px джерела
  const proxyRatio = ren.src!.w / ren.full.w;
  let full: FullSource | null = null;
  if (scale > proxyRatio * 1.02 && blob) full = await openFull(blob, name);
  const out = new Uint8ClampedArray(W * H * 4);
  const tiles: { x: number; y: number; w: number; h: number }[] = [];
  for (let y = 0; y < H; y += TILE) for (let x = 0; x < W; x += TILE) tiles.push({ x, y, w: Math.min(TILE, W - x), h: Math.min(TILE, H - y) });
  try {
    let i = 0;
    for (const t of tiles) {
      let tile = null as null | { tex: WebGLTexture; win: [number, number, number, number] };
      if (full) {
        const m = ren.margin(r, scale * Math.max(ren.full.w, ren.full.h) / 4000) + 8;
        const b = ren.sourceBounds(r, W, H, t, m);
        const sx = Math.max(0, Math.floor(b[0] * full.width)), sy = Math.max(0, Math.floor(b[1] * full.height));
        const ex = Math.min(full.width, Math.ceil(b[2] * full.width)), ey = Math.min(full.height, Math.ceil(b[3] * full.height));
        const sw = Math.max(1, ex - sx), sh = Math.max(1, ey - sy);
        if (full.linear && full.read16) tile = { tex: ren.makeSourceTexLinear(full.read16(sx, sy, sw, sh), sw, sh), win: [sx / full.width, sy / full.height, sw / full.width, sh / full.height] };
        else tile = { tex: ren.makeSourceTex(full.read(sx, sy, sw, sh), sw, sh, true), win: [sx / full.width, sy / full.height, sw / full.width, sh / full.height] };
      }
      const px = ren.renderRegion(r, W, H, t, tile, { outSRGB: opts.outSRGB, outputSharpen: opts.outputSharpen, dither: true }, 'x');
      if (tile) ren.deleteTex(tile.tex);
      for (let row = 0; row < t.h; row++) out.set(px.subarray(row * t.w * 4, (row + 1) * t.w * 4), ((t.y + row) * W + t.x) * 4);
      i++;
      progress?.(i / tiles.length);
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    full?.close();
    ren.freePrefix('x');
  }
  return out;
}

function drawWatermark(px: Uint8ClampedArray, W: number, H: number, wm: NonNullable<ExportOpts['watermark']>) {
  if (!wm.text) return;
  const size = Math.max(8, Math.round(Math.min(W, H) * wm.size / 100 * 0.12));
  const c = new OffscreenCanvas(1, 1).getContext('2d')!;
  c.font = `600 ${size}px -apple-system, system-ui, sans-serif`;
  const tw = Math.ceil(c.measureText(wm.text).width) + 4, th = Math.ceil(size * 1.3);
  const cv = new OffscreenCanvas(tw, th); const ctx = cv.getContext('2d')!;
  ctx.font = c.font; ctx.fillStyle = '#fff'; ctx.textBaseline = 'top'; ctx.fillText(wm.text, 2, size * 0.12);
  const m = ctx.getImageData(0, 0, tw, th).data;
  const pad = Math.round(Math.min(W, H) * 0.03);
  const [px0, py0] = wm.pos === 'tl' ? [pad, pad] : wm.pos === 'tr' ? [W - tw - pad, pad] : wm.pos === 'bl' ? [pad, H - th - pad] : wm.pos === 'c' ? [(W - tw) >> 1, (H - th) >> 1] : [W - tw - pad, H - th - pad];
  const op = wm.opacity / 100;
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    const X = px0 + x, Y = py0 + y; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
    const a = (m[(y * tw + x) * 4 + 3] / 255) * op; if (!a) continue;
    const i = (Y * W + X) * 4;
    px[i] = px[i] * (1 - a) + 255 * a; px[i + 1] = px[i + 1] * (1 - a) + 255 * a; px[i + 2] = px[i + 2] * (1 - a) + 255 * a;
  }
}

export async function exportImage(ren: Renderer, r: Recipe, blob: Blob | null, name: string, meta: MetaInfo, o: ExportOpts, progress?: (f: number, stage: string) => void): Promise<File> {
  const [W, H] = exportDims(r, ren, o.longEdge);
  progress?.(0, 'Рендер');
  const px = await renderFull(ren, r, W, H, blob, name, { outSRGB: o.space === 'srgb', outputSharpen: o.outputSharpen }, (f) => progress?.(f * 0.8, 'Рендер'));
  if (o.watermark) drawWatermark(px, W, H, o.watermark);
  progress?.(0.82, 'Кодування');
  const icc = buildICC(o.space);
  const exif = buildExif(meta, o.meta, W, H, o.space === 'p3');
  const base = name.replace(/\.[^.]+$/, '') || 'photo';
  let bytes: Uint8Array; let type: string; let ext: string;
  if (o.format === 'jpeg') {
    const enc = await encodeInWorker('jpeg', W, H, px.buffer as ArrayBuffer, o.quality);
    bytes = jpegInsert(enc, exif, icc); type = 'image/jpeg'; ext = 'jpg';
  } else if (o.format === 'png') {
    const enc = await encodeInWorker('png', W, H, px.buffer as ArrayBuffer, 0);
    bytes = pngInsert(enc, exif, icc, (d) => zlibSync(d, { level: 9 }), o.space === 'p3' ? 'Display P3' : 'sRGB'); type = 'image/png'; ext = 'png';
  } else {
    const { encodeTiff } = await import('./tiff');
    bytes = encodeTiff(px, W, H, icc, exif); type = 'image/tiff'; ext = 'tif';
  }
  progress?.(1, 'Готово');
  return new File([bytes as BlobPart], `${base}-proyavka.${ext}`, { type });
}
