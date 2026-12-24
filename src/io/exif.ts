// Мінімальний запис EXIF (TIFF) з вибраних тегів + вставка сегментів у JPEG/PNG.

export interface MetaInfo {
  make?: string; model?: string; lens?: string; lensMake?: string; date?: string; // 'YYYY:MM:DD HH:MM:SS'
  exposure?: number; fnumber?: number; iso?: number; focal?: number; focal35?: number;
  lat?: number; lon?: number; alt?: number; artist?: string; copyright?: string;
}

export type MetaMode = 'all' | 'nogps' | 'none';

type Entry = { tag: number; type: number; count: number; data: number[] };
const ASCII = 2, SHORT = 3, LONG = 4, RATIONAL = 5;

function ascii(tag: number, s: string): Entry {
  const bytes = Array.from(new TextEncoder().encode(s)).concat([0]);
  return { tag, type: ASCII, count: bytes.length, data: bytes };
}
function short(tag: number, v: number): Entry { return { tag, type: SHORT, count: 1, data: [(v >> 8) & 255, v & 255, 0, 0] }; }
function long(tag: number, v: number): Entry { return { tag, type: LONG, count: 1, data: [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255] }; }
function u32(v: number) { return [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255]; }
function rational(tag: number, vals: number[]): Entry {
  const data: number[] = [];
  for (const v of vals) {
    let den = 1;
    while (Math.abs(v * den - Math.round(v * den)) > 1e-6 && den < 1e6) den *= 10;
    if (v > 0 && v < 1) { const inv = 1 / v; if (Math.abs(inv - Math.round(inv)) < 1e-3) { data.push(...u32(1), ...u32(Math.round(inv))); continue; } }
    data.push(...u32(Math.round(v * den)), ...u32(den));
  }
  return { tag, type: RATIONAL, count: vals.length, data };
}
function byteGps(tag: number, ref: string): Entry { return ascii(tag, ref); }

const typeSize: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };

function writeIfd(entries: Entry[], start: number, next = 0): { bytes: number[]; size: number } {
  entries.sort((a, b) => a.tag - b.tag);
  const n = entries.length;
  const head = 2 + n * 12 + 4;
  let dataOff = start + head;
  const body: number[] = [];
  const out: number[] = [(n >> 8) & 255, n & 255];
  for (const e of entries) {
    const sz = typeSize[e.type] * e.count;
    out.push((e.tag >> 8) & 255, e.tag & 255, (e.type >> 8) & 255, e.type & 255, ...u32(e.count));
    if (sz <= 4) { const d = e.data.slice(0, 4); while (d.length < 4) d.push(0); out.push(...d); }
    else {
      out.push(...u32(dataOff));
      body.push(...e.data); if (e.data.length % 2) body.push(0);
      dataOff += e.data.length + (e.data.length % 2);
    }
  }
  out.push(...u32(next));
  return { bytes: out.concat(body), size: out.length + body.length };
}

/** Повертає TIFF-блок EXIF (без заголовка 'Exif\0\0'). */
export function buildExif(m: MetaInfo, mode: MetaMode, w: number, h: number, p3: boolean): Uint8Array | null {
  if (mode === 'none') return null;
  const ifd0: Entry[] = [short(0x0112, 1), ascii(0x0131, 'Proyavka')];
  if (m.make) ifd0.push(ascii(0x010f, m.make));
  if (m.model) ifd0.push(ascii(0x0110, m.model));
  if (m.date) ifd0.push(ascii(0x0132, m.date));
  if (m.artist) ifd0.push(ascii(0x013b, m.artist));
  if (m.copyright) ifd0.push(ascii(0x8298, m.copyright));
  const ex: Entry[] = [short(0xa001, p3 ? 0xffff : 1), long(0xa002, w), long(0xa003, h)];
  if (m.exposure) ex.push(rational(0x829a, [m.exposure]));
  if (m.fnumber) ex.push(rational(0x829d, [m.fnumber]));
  if (m.iso) ex.push(short(0x8827, Math.min(65535, Math.round(m.iso))));
  if (m.date) ex.push(ascii(0x9003, m.date));
  if (m.focal) ex.push(rational(0x920a, [m.focal]));
  if (m.focal35) ex.push(short(0xa405, Math.round(m.focal35)));
  if (m.lensMake) ex.push(ascii(0xa433, m.lensMake));
  if (m.lens) ex.push(ascii(0xa434, m.lens));
  const gps: Entry[] = [];
  if (mode === 'all' && m.lat != null && m.lon != null && isFinite(m.lat) && isFinite(m.lon)) {
    const dms = (v: number) => { v = Math.abs(v); const d = Math.floor(v); const mm = Math.floor((v - d) * 60); const s = ((v - d) * 60 - mm) * 60; return [d, mm, Math.round(s * 100) / 100]; };
    gps.push({ tag: 0, type: 1, count: 4, data: [2, 3, 0, 0] });
    gps.push(byteGps(1, m.lat >= 0 ? 'N' : 'S'), rational(2, dms(m.lat)), byteGps(3, m.lon >= 0 ? 'E' : 'W'), rational(4, dms(m.lon)));
    if (m.alt != null && isFinite(m.alt)) { gps.push({ tag: 5, type: 1, count: 1, data: [m.alt < 0 ? 1 : 0, 0, 0, 0] }, rational(6, [Math.abs(m.alt)])); }
  }
  // розміщення: заголовок (8) → IFD0 → ExifIFD → GPS
  ifd0.push(long(0x8769, 0));
  if (gps.length) ifd0.push(long(0x8825, 0));
  const ifd0Size = writeIfd(ifd0.map((e) => ({ ...e })), 8).size;
  const exifOff = 8 + ifd0Size;
  const exB = writeIfd(ex, exifOff);
  const gpsOff = exifOff + exB.size;
  const fixed = ifd0.map((e) => (e.tag === 0x8769 ? long(0x8769, exifOff) : e.tag === 0x8825 ? long(0x8825, gpsOff) : e));
  const i0 = writeIfd(fixed, 8);
  const parts = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, ...i0.bytes, ...exB.bytes];
  if (gps.length) parts.push(...writeIfd(gps, gpsOff).bytes);
  return new Uint8Array(parts);
}

/** Вставити APP1 (EXIF) і APP2 (ICC) після SOI JPEG. */
export function jpegInsert(jpeg: Uint8Array, exif: Uint8Array | null, icc: Uint8Array | null): Uint8Array {
  const segs: Uint8Array[] = [];
  if (exif) {
    const len = exif.length + 8;
    const s = new Uint8Array(len + 2);
    s.set([0xff, 0xe1, (len >> 8) & 255, len & 255, 0x45, 0x78, 0x69, 0x66, 0, 0], 0);
    s.set(exif, 10); segs.push(s);
  }
  if (icc) {
    const sig = new TextEncoder().encode('ICC_PROFILE\0');
    const len = 2 + sig.length + 2 + icc.length;
    const s = new Uint8Array(len + 2);
    s.set([0xff, 0xe2, (len >> 8) & 255, len & 255], 0); s.set(sig, 4); s.set([1, 1], 4 + sig.length); s.set(icc, 6 + sig.length);
    segs.push(s);
  }
  // пропускаємо SOI та APP0 (JFIF) — вставляємо після них
  let pos = 2;
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) pos = 4 + ((jpeg[4] << 8) | jpeg[5]);
  const total = jpeg.length + segs.reduce((a, s) => a + s.length, 0);
  const out = new Uint8Array(total);
  out.set(jpeg.subarray(0, pos), 0);
  let o = pos;
  for (const s of segs) { out.set(s, o); o += s.length; }
  out.set(jpeg.subarray(pos), o);
  return out;
}

const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(b: Uint8Array, start = 0, end = b.length) { let c = 0xffffffff; for (let i = start; i < end; i++) c = crcTable[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/** Вставити iCCP та eXIf після IHDR у PNG. zlib — функція стиснення. */
export function pngInsert(png: Uint8Array, exif: Uint8Array | null, icc: Uint8Array | null, zlib: (d: Uint8Array) => Uint8Array, iccName = 'Display P3'): Uint8Array {
  const chunks: Uint8Array[] = [];
  if (icc) {
    const name = new TextEncoder().encode(iccName); // назва профілю — та, що всередині (sRGB чи Display P3)
    const comp = zlib(icc);
    const d = new Uint8Array(name.length + 2 + comp.length);
    d.set(name, 0); d[name.length] = 0; d[name.length + 1] = 0; d.set(comp, name.length + 2);
    chunks.push(pngChunk('iCCP', d));
  }
  if (exif) chunks.push(pngChunk('eXIf', exif));
  // видалити наявні sRGB/gAMA/iCCP, щоб не конфліктували
  const pos = 8 + 25; // підпис + IHDR
  const rest: Uint8Array[] = [];
  let p = pos;
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  while (p < png.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(png[p + 4], png[p + 5], png[p + 6], png[p + 7]);
    const end = p + 12 + len;
    if (!(icc && (type === 'sRGB' || type === 'gAMA' || type === 'iCCP' || type === 'cHRM'))) rest.push(png.subarray(p, end));
    p = end;
  }
  const total = pos + chunks.reduce((a, c) => a + c.length, 0) + rest.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(total);
  out.set(png.subarray(0, pos), 0);
  let o = pos;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  for (const c of rest) { out.set(c, o); o += c.length; }
  return out;
}

/** Читання метаданих (exifr) у MetaInfo. */
export async function readMeta(blob: Blob): Promise<MetaInfo> {
  try {
    const exifr = (await import('exifr')).default;
    const t = await exifr.parse(blob, { tiff: true, exif: true, gps: true, xmp: false, icc: false, iptc: false, translateValues: false, reviveValues: false }) as Record<string, unknown> | undefined;
    if (!t) return {};
    const s = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined);
    const n = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : Array.isArray(v) && typeof v[0] === 'number' ? v[0] : undefined);
    const m: MetaInfo = {
      make: s(t.Make), model: s(t.Model), lens: s(t.LensModel), lensMake: s(t.LensMake),
      date: s(t.DateTimeOriginal) ?? s(t.DateTime),
      exposure: n(t.ExposureTime), fnumber: n(t.FNumber), iso: n(t.ISO) ?? n(t.ISOSpeedRatings), focal: n(t.FocalLength), focal35: n(t.FocalLengthIn35mmFormat),
      artist: s(t.Artist), copyright: s(t.Copyright),
    };
    const lat = t.GPSLatitude as number[] | undefined, lon = t.GPSLongitude as number[] | undefined;
    if (Array.isArray(lat) && Array.isArray(lon)) {
      const dd = (a: number[]) => a[0] + (a[1] ?? 0) / 60 + (a[2] ?? 0) / 3600;
      m.lat = dd(lat) * (t.GPSLatitudeRef === 'S' ? -1 : 1);
      m.lon = dd(lon) * (t.GPSLongitudeRef === 'W' ? -1 : 1);
      const alt = n(t.GPSAltitude); if (alt != null) m.alt = alt * (t.GPSAltitudeRef === 1 ? -1 : 1);
    }
    return m;
  } catch {
    return {};
  }
}
