// Нестиснений 8-бітний RGB TIFF з вбудованим ICC (тег 34675).
export function encodeTiff(px: Uint8ClampedArray, W: number, H: number, icc: Uint8Array | null, _exif: Uint8Array | null): Uint8Array {
  const pixBytes = W * H * 3;
  const entries: [number, number, number, number[] | number][] = []; // tag, type, count, value(s)
  const SHORT = 3, LONG = 4, RATIONAL = 5, UNDEF = 7;
  const nEntries = 13 + (icc ? 1 : 0);
  const ifdOff = 8;
  const ifdSize = 2 + nEntries * 12 + 4;
  let extra = ifdOff + ifdSize;
  const bpsOff = extra; extra += 6;
  const resOff = extra; extra += 16;
  const iccOff = extra; if (icc) extra += icc.length + (icc.length % 2);
  const dataOff = extra;
  entries.push([256, LONG, 1, W], [257, LONG, 1, H], [258, SHORT, 3, bpsOff], [259, SHORT, 1, 1], [262, SHORT, 1, 2],
    [273, LONG, 1, dataOff], [274, SHORT, 1, 1], [277, SHORT, 1, 3], [278, LONG, 1, H], [279, LONG, 1, pixBytes],
    [282, RATIONAL, 1, resOff], [283, RATIONAL, 1, resOff + 8], [296, SHORT, 1, 2]);
  if (icc) entries.push([34675, UNDEF, icc.length, iccOff]);
  entries.sort((a, b) => a[0] - b[0]);
  const out = new Uint8Array(dataOff + pixBytes);
  const dv = new DataView(out.buffer);
  out.set([0x4d, 0x4d, 0, 42]); dv.setUint32(4, ifdOff);
  dv.setUint16(ifdOff, entries.length);
  entries.forEach(([tag, type, count, val], i) => {
    const o = ifdOff + 2 + i * 12;
    dv.setUint16(o, tag); dv.setUint16(o + 2, type); dv.setUint32(o + 4, count);
    const v = val as number;
    if (type === SHORT && count === 1) dv.setUint16(o + 8, v); else dv.setUint32(o + 8, v);
  });
  dv.setUint32(ifdOff + 2 + entries.length * 12, 0);
  dv.setUint16(bpsOff, 8); dv.setUint16(bpsOff + 2, 8); dv.setUint16(bpsOff + 4, 8);
  dv.setUint32(resOff, 300); dv.setUint32(resOff + 4, 1); dv.setUint32(resOff + 8, 300); dv.setUint32(resOff + 12, 1);
  if (icc) out.set(icc, iccOff);
  let p = dataOff;
  for (let i = 0; i < W * H; i++) { out[p++] = px[i * 4]; out[p++] = px[i * 4 + 1]; out[p++] = px[i * 4 + 2]; }
  return out;
}
