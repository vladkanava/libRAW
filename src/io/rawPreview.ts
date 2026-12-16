// Запасний шлях для RAW, які LibRaw не розпакує (наприклад DNG зі стисненням JPEG XL):
// шукаємо вбудовані JPEG-перегляди в структурі TIFF/DNG (IFD0, SubIFD, EXIF) і беремо найбільший, що декодується.

interface Cand { off: number; len: number }

/** Orientation (тег 274) з першого IFD структури TIFF, що починається з base; 1 — якщо немає. */
export function tiffOrientation(dv: DataView, base: number, end: number): number {
  if (base + 8 > end) return 1;
  const bo = dv.getUint16(base); const le = bo === 0x4949; if (!le && bo !== 0x4d4d) return 1;
  const ifd = base + dv.getUint32(base + 4, le); if (ifd + 2 > end) return 1;
  const cnt = dv.getUint16(ifd, le);
  for (let i = 0; i < cnt && ifd + 14 + i * 12 <= end; i++) {
    const e = ifd + 2 + i * 12;
    if (dv.getUint16(e, le) === 274) { const v = dv.getUint16(e + 8, le); return v >= 1 && v <= 8 ? v : 1; }
  }
  return 1;
}

/** Чи має сам JPEG EXIF-орієнтацію (тоді браузер її вже застосує). */
export function jpegOrientation(b: Uint8Array): number {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 2;
  while (o + 4 <= b.length && b[o] === 0xff) {
    const m = b[o + 1], len = dv.getUint16(o + 2);
    if (m === 0xda || m === 0xd9) break;
    if (m === 0xe1 && b[o + 4] === 0x45 && b[o + 5] === 0x78 && b[o + 6] === 0x69 && b[o + 7] === 0x66) return tiffOrientation(dv, o + 10, Math.min(b.length, o + 2 + len));
    o += 2 + len;
  }
  return 1;
}

export function embeddedJpegs(buf: ArrayBuffer): Cand[] {
  const dv = new DataView(buf); const n = buf.byteLength;
  if (n < 16) return [];
  const bo = dv.getUint16(0);
  const le = bo === 0x4949; if (!le && bo !== 0x4d4d) return [];
  if (dv.getUint16(2, le) !== 42) return [];
  const out: Cand[] = []; const seen = new Set<number>();
  const u16 = (o: number) => dv.getUint16(o, le), u32 = (o: number) => dv.getUint32(o, le);
  const queue: number[] = [u32(4)];
  while (queue.length && seen.size < 64) {
    const ifd = queue.shift()!;
    if (!ifd || ifd + 2 > n || seen.has(ifd)) continue;
    seen.add(ifd);
    const cnt = u16(ifd); if (ifd + 2 + cnt * 12 + 4 > n) continue;
    const tags = new Map<number, number[]>();
    for (let i = 0; i < cnt; i++) {
      const e = ifd + 2 + i * 12; const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      const size = type === 3 ? 2 : type === 4 || type === 13 ? 4 : 0; if (!size || count > 4096) continue;
      const at = count * size <= 4 ? e + 8 : u32(e + 8); if (at + count * size > n) continue;
      const vals: number[] = []; for (let k = 0; k < count; k++) vals.push(size === 2 ? u16(at + k * 2) : u32(at + k * 4));
      tags.set(tag, vals);
    }
    const jo = tags.get(513)?.[0], jl = tags.get(514)?.[0];
    if (jo && jl && jo + jl <= n) out.push({ off: jo, len: jl });
    const comp = tags.get(259)?.[0]; const so = tags.get(273), sc = tags.get(279);
    if ((comp === 6 || comp === 7) && so?.length === 1 && sc?.length === 1 && so[0] + sc[0] <= n) out.push({ off: so[0], len: sc[0] });
    for (const t of [330, 34665]) for (const v of tags.get(t) ?? []) queue.push(v);
    const next = u32(ifd + 2 + cnt * 12); if (next) queue.push(next);
  }
  // лише справжні JPEG (SOI), найбільші першими
  const bytes = new Uint8Array(buf);
  return out.filter((c) => bytes[c.off] === 0xff && bytes[c.off + 1] === 0xd8).sort((a, b) => b.len - a.len);
}

/** Найбільший вбудований JPEG, який браузер може декодувати (з орієнтацією файлу), або null. */
export async function largestPreview(blob: Blob): Promise<Blob | null> {
  const buf = await blob.arrayBuffer();
  const orient = tiffOrientation(new DataView(buf), 0, buf.byteLength);
  for (const c of embeddedJpegs(buf).slice(0, 6)) {
    const bytes = new Uint8Array(buf, c.off, c.len);
    const jpeg = new Blob([bytes], { type: 'image/jpeg' });
    let bm: ImageBitmap;
    try { bm = await createImageBitmap(jpeg); } catch { continue; /* не JPEG для браузера (наприклад lossless) */ }
    if (bm.width < 64 || bm.height < 64) { bm.close(); continue; }
    if (orient === 1 || jpegOrientation(bytes) !== 1) { bm.close(); return jpeg; }
    // орієнтація записана лише в DNG — повертаємо перегляд уже повернутим (без втрат, PNG)
    const swap = orient >= 5; const w = swap ? bm.height : bm.width, h = swap ? bm.width : bm.height;
    const cv = new OffscreenCanvas(w, h); const ctx = cv.getContext('2d')!;
    const T: Record<number, [number, number, number, number, number, number]> = {
      2: [-1, 0, 0, 1, w, 0], 3: [-1, 0, 0, -1, w, h], 4: [1, 0, 0, -1, 0, h],
      5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, w, 0], 7: [0, -1, -1, 0, w, h], 8: [0, -1, 1, 0, 0, h],
    };
    ctx.setTransform(...T[orient]); ctx.drawImage(bm, 0, 0); bm.close();
    return cv.convertToBlob({ type: 'image/png' });
  }
  return null;
}
