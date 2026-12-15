// Генератор ICC v2 профілю (матриця + TRC) для Display P3 і sRGB.
// Профіль генерується з публічних специфікацій кольорових просторів, без сторонніх файлів.
import { P3_TO_XYZ, SRGB_TO_XYZ, inv, mul, type Mat3 } from './color';

const BRAD: Mat3 = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
const D65 = [0.95047, 1.0, 1.08883];
const D50 = [0.96422, 1.0, 0.82521];

function adaptD65toD50(m: Mat3): Mat3 {
  const s = [0, 1, 2].map((i) => BRAD[i * 3] * D65[0] + BRAD[i * 3 + 1] * D65[1] + BRAD[i * 3 + 2] * D65[2]);
  const d = [0, 1, 2].map((i) => BRAD[i * 3] * D50[0] + BRAD[i * 3 + 1] * D50[1] + BRAD[i * 3 + 2] * D50[2]);
  const D: Mat3 = [d[0] / s[0], 0, 0, 0, d[1] / s[1], 0, 0, 0, d[2] / s[2]];
  return mul(inv(BRAD), mul(D, mul(BRAD, m)));
}

class W {
  buf: number[] = [];
  u8(v: number) { this.buf.push(v & 255); }
  u16(v: number) { this.u8(v >> 8); this.u8(v); }
  u32(v: number) { this.u16((v >>> 16) & 0xffff); this.u16(v & 0xffff); }
  s15(v: number) { this.u32(Math.round(v * 65536) | 0); }
  str(s: string) { for (const c of s) this.u8(c.charCodeAt(0)); }
  pad() { while (this.buf.length % 4) this.u8(0); }
}

function tagDesc(text: string): number[] {
  const w = new W();
  w.str('desc'); w.u32(0); w.u32(text.length + 1); w.str(text); w.u8(0);
  w.u32(0); w.u32(0); // unicode
  w.u16(0); w.u8(0); for (let i = 0; i < 67; i++) w.u8(0);
  w.pad();
  return w.buf;
}
function tagText(text: string): number[] {
  const w = new W(); w.str('text'); w.u32(0); w.str(text); w.u8(0); w.pad(); return w.buf;
}
function tagXYZ(x: number, y: number, z: number): number[] {
  const w = new W(); w.str('XYZ '); w.u32(0); w.s15(x); w.s15(y); w.s15(z); return w.buf;
}
function tagCurvSRGB(): number[] {
  const w = new W(); w.str('curv'); w.u32(0);
  const n = 1024; w.u32(n);
  for (let i = 0; i < n; i++) {
    const v = i / (n - 1);
    const l = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    w.u16(Math.round(l * 65535));
  }
  w.pad();
  return w.buf;
}

export function buildICC(space: 'p3' | 'srgb'): Uint8Array {
  const m = adaptD65toD50(space === 'p3' ? P3_TO_XYZ : SRGB_TO_XYZ);
  const name = space === 'p3' ? 'Display P3 (Proyavka)' : 'sRGB (Proyavka)';
  const trc = tagCurvSRGB();
  const tags: [string, number[]][] = [
    ['desc', tagDesc(name)],
    ['cprt', tagText('No copyright, use freely (CC0)')],
    ['wtpt', tagXYZ(D50[0], D50[1], D50[2])],
    ['rXYZ', tagXYZ(m[0], m[3], m[6])],
    ['gXYZ', tagXYZ(m[1], m[4], m[7])],
    ['bXYZ', tagXYZ(m[2], m[5], m[8])],
    ['rTRC', trc], ['gTRC', trc], ['bTRC', trc],
  ];
  const headerLen = 128, tableLen = 4 + tags.length * 12;
  let off = headerLen + tableLen;
  const entries: { sig: string; off: number; len: number }[] = [];
  const data: number[] = [];
  let trcOff = -1;
  for (const [sig, bytes] of tags) {
    if (sig.endsWith('TRC') && trcOff >= 0) { entries.push({ sig, off: trcOff, len: bytes.length }); continue; }
    entries.push({ sig, off, len: bytes.length });
    if (sig.endsWith('TRC')) trcOff = off;
    data.push(...bytes); off += bytes.length;
  }
  const total = off;
  const w = new W();
  w.u32(total); w.u32(0); w.u32(0x02100000); w.str('mntr'); w.str('RGB '); w.str('XYZ ');
  // дата 2026-01-01
  w.u16(2026); w.u16(1); w.u16(1); w.u16(0); w.u16(0); w.u16(0);
  w.str('acsp'); w.u32(0); w.u32(0); w.u32(0); w.u32(0); w.u32(0); w.u32(0); w.u32(0);
  w.s15(D50[0]); w.s15(D50[1]); w.s15(D50[2]);
  w.u32(0);
  while (w.buf.length < 128) w.u8(0);
  w.u32(tags.length);
  for (const e of entries) { w.str(e.sig); w.u32(e.off); w.u32(e.len); }
  const out = new Uint8Array(total);
  out.set(w.buf, 0); out.set(data, headerLen + tableLen);
  return out;
}
