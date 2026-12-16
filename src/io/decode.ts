// Декодування фото у P3-байти (sRGB-крива) зі зменшенням до проксі.

export interface Decoded {
  pixels: Uint8ClampedArray; pw: number; ph: number; // проксі
  fullW: number; fullH: number; // повний розмір (орієнтований)
  kind: 'image' | 'heic-wasm' | 'raw';
  linear16?: Uint16Array; // для RAW: half-float RGBA лінійні
  previewOnly?: boolean; // RAW не розпаковано — відкрито вбудований 8-біт перегляд
}

/** RAW, який LibRaw не розпакував: вбудований JPEG-перегляд або помилка з поясненням. */
async function rawFallback(blob: Blob, err: unknown): Promise<Blob> {
  console.warn('RAW не розпаковано, шукаю вбудований перегляд:', err);
  const { largestPreview } = await import('./rawPreview');
  const p = await largestPreview(blob).catch(() => null);
  if (!p) throw new Error('RAW не вдалося розпакувати (' + ((err as Error | null)?.message || 'невідомий формат') + '), а вбудованого перегляду немає');
  return p;
}

export function isHeic(name: string, type: string) { return /\.(heic|heif)$/i.test(name) || /hei[cf]/i.test(type); }
export function isRaw(name: string) { return /\.(dng|cr2|cr3|nef|arw|raf|orf|rw2|pef|srw)$/i.test(name); }

function p3Ctx(w: number, h: number): OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D {
  let c: OffscreenCanvas | HTMLCanvasElement;
  if (typeof OffscreenCanvas !== 'undefined') c = new OffscreenCanvas(w, h);
  else { c = document.createElement('canvas'); c.width = w; c.height = h; }
  const ctx = (c.getContext('2d', { colorSpace: 'display-p3', willReadFrequently: true }) ?? c.getContext('2d')) as OffscreenCanvasRenderingContext2D;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  return ctx;
}

export function readP3(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  const ctx = p3Ctx(dw, dh);
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, dw, dh);
  let id: ImageData;
  try { id = ctx.getImageData(0, 0, dw, dh, { colorSpace: 'display-p3' }); } catch { id = ctx.getImageData(0, 0, dw, dh); }
  (ctx.canvas as { width: number }).width = 1; // звільнити пам'ять
  return id.data;
}

async function loadImg(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

/** Повний розмір без повного декодування (заголовок). */
export async function imageDims(blob: Blob): Promise<[number, number]> {
  const img = await loadImg(blob);
  return [img.naturalWidth, img.naturalHeight];
}

/** Контейнер ISO BMFF з HEIF-маркою (ftyp heic/heix/mif1…) — навіть якщо розширення інше. */
async function looksHeif(blob: Blob): Promise<boolean> {
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (b.length < 12 || String.fromCharCode(b[4], b[5], b[6], b[7]) !== 'ftyp') return false;
  return /^(hei[cxms]|hev[cxms]|mif1|msf1)$/.test(String.fromCharCode(b[8], b[9], b[10], b[11]));
}

/** Декодувати файл у проксі до maxEdge. */
export async function decodeProxy(blob: Blob, name: string, maxEdge: number): Promise<Decoded> {
  if (isRaw(name)) {
    const { decodeRaw } = await import('./raw');
    try { return await decodeRaw(blob, maxEdge); }
    catch (e) { const d = await decodeProxy(await rawFallback(blob, e), 'preview.jpg', maxEdge); d.previewOnly = true; return d; }
  }
  let img: HTMLImageElement | null = null;
  try { img = await loadImg(blob); } catch { img = null; }
  if (img && img.naturalWidth > 0) {
    const fw = img.naturalWidth, fh = img.naturalHeight;
    const s = Math.min(1, maxEdge / Math.max(fw, fh));
    const pw = Math.max(1, Math.round(fw * s)), ph = Math.max(1, Math.round(fh * s));
    let src: CanvasImageSource = img;
    // для сильного зменшення — проміжний bitmap з якісним ресемплінгом
    if (s < 0.5 && typeof createImageBitmap !== 'undefined') {
      try { src = await createImageBitmap(img, { resizeWidth: pw, resizeHeight: ph, resizeQuality: 'high' }); } catch { src = img; }
    }
    const sw = src instanceof HTMLImageElement ? fw : (src as ImageBitmap).width;
    const sh = src instanceof HTMLImageElement ? fh : (src as ImageBitmap).height;
    const pixels = readP3(src, 0, 0, sw, sh, pw, ph);
    if (src !== img) (src as ImageBitmap).close?.();
    return { pixels, pw, ph, fullW: fw, fullH: fh, kind: 'image' };
  }
  if (isHeic(name, blob.type) || await looksHeif(blob)) {
    const { decodeHeicWasm } = await import('./heic');
    let d: Awaited<ReturnType<typeof decodeHeicWasm>>;
    try { d = await decodeHeicWasm(blob); } catch (e) { throw new Error('HEIC не вдалося прочитати (' + ((e as Error | null)?.message || 'помилка') + ')'); }
    const s = Math.min(1, maxEdge / Math.max(d.width, d.height));
    const pw = Math.max(1, Math.round(d.width * s)), ph = Math.max(1, Math.round(d.height * s));
    let pixels = d.data;
    if (s < 1) {
      const id = new ImageData(new Uint8ClampedArray(d.data), d.width, d.height);
      const bm = await createImageBitmap(id, { resizeWidth: pw, resizeHeight: ph, resizeQuality: 'high' });
      const ctx = p3Ctx(pw, ph); ctx.drawImage(bm, 0, 0); bm.close();
      pixels = ctx.getImageData(0, 0, pw, ph).data;
    }
    return { pixels, pw, ph, fullW: d.width, fullH: d.height, kind: 'heic-wasm' };
  }
  throw new Error('не вдалося прочитати — файл пошкоджений або формат не підтримується');
}

/** Джерело повної роздільності для плиткового експорту. */
export interface FullSource { width: number; height: number; read(sx: number, sy: number, sw: number, sh: number): Uint8ClampedArray; close(): void; linear?: boolean; read16?(sx: number, sy: number, sw: number, sh: number): Uint16Array }

export async function openFull(blob: Blob, name: string): Promise<FullSource> {
  if (isRaw(name)) {
    const { openRawFull } = await import('./raw');
    try { return await openRawFull(blob); }
    catch (e) { return openFull(await rawFallback(blob, e), 'preview.jpg'); }
  }
  let img: HTMLImageElement | null = null;
  try { img = await loadImg(blob); } catch { img = null; }
  if (img && img.naturalWidth > 0) {
    const el = img;
    return {
      width: el.naturalWidth, height: el.naturalHeight,
      read: (sx, sy, sw, sh) => readP3(el, sx, sy, sw, sh, sw, sh),
      close: () => { el.src = ''; },
    };
  }
  const { decodeHeicWasm } = await import('./heic');
  const d = await decodeHeicWasm(blob);
  return {
    width: d.width, height: d.height,
    read: (sx, sy, sw, sh) => {
      const out = new Uint8ClampedArray(sw * sh * 4);
      for (let y = 0; y < sh; y++) out.set(d.data.subarray(((sy + y) * d.width + sx) * 4, ((sy + y) * d.width + sx + sw) * 4), y * sw * 4);
      return out;
    },
    close: () => {},
  };
}
