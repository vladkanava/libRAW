// Пакетна обробка: окремий рендерер для мініатюр і експорту кількох фото.
import { Renderer } from '../gl/renderer';
import { decodeProxy } from '../io/decode';
import { exportImage, type ExportOpts } from '../io/export';
import { ensureLut } from '../store/presets';
import type { Photo } from '../store/db';
import { makeRasterProvider } from '../core/brush';
import { aiRaster, prepareAI } from './ai';

let ren: Renderer | null = null;
let loadedId = '';
function get(): Renderer {
  if (!ren || ren.lost) { const c = document.createElement('canvas'); c.width = 1; c.height = 1; ren = new Renderer(c); ren.rasterFor = makeRasterProvider(ren, aiRaster); loadedId = ''; }
  return ren;
}

async function load(p: Photo, blob: Blob, maxEdge: number) {
  const r = get();
  const key = p.id + ':' + maxEdge;
  if (loadedId === key) return r;
  const d = await decodeProxy(blob, p.name, maxEdge);
  const tex = d.linear16 ? r.makeSourceTexLinear(d.linear16, d.pw, d.ph) : r.makeSourceTex(d.pixels, d.pw, d.ph);
  r.setSource(tex, d.pw, d.ph, { w: d.fullW, h: d.fullH });
  r.sourceId = p.id;
  loadedId = key;
  return r;
}

export async function renderThumb(p: Photo, blob: Blob): Promise<{ px: Uint8Array; w: number; h: number }> {
  const r = await load(p, blob, 1024);
  await ensureLut(r, p.recipe);
  await prepareAI(r, p.recipe);
  const [W, H] = r.outDims(p.recipe);
  const s = Math.min(1, 480 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
  const px = r.renderRegion(p.recipe, w, h, { x: 0, y: 0, w, h }, null, { outSRGB: true }, 't');
  return { px, w, h };
}

export async function exportPhoto(p: Photo, blob: Blob, o: ExportOpts, progress?: (f: number) => void): Promise<File> {
  const r = await load(p, blob, 4096);
  await ensureLut(r, p.recipe);
  await prepareAI(r, p.recipe);
  return exportImage(r, p.recipe, blob, p.name, p.meta, o, (f) => progress?.(f));
}

export function releaseBatch() { ren?.dispose(); ren = null; loadedId = ''; }
