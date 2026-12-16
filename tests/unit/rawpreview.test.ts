import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { embeddedJpegs, tiffOrientation, jpegOrientation } from '../../src/io/rawPreview';

describe('вбудований перегляд DNG', () => {
  const b = fs.readFileSync('tests/fixtures/jxl-preview.dng');
  const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  it('знаходить JPEG у IFD0 і не бере нечитабельні сирі дані SubIFD', () => {
    const c = embeddedJpegs(buf);
    expect(c.length).toBe(1);
    expect(b[c[0].off]).toBe(0xff); expect(b[c[0].off + 1]).toBe(0xd8);
    expect(b[c[0].off + c[0].len - 2]).toBe(0xff); expect(b[c[0].off + c[0].len - 1]).toBe(0xd9);
    expect(tiffOrientation(new DataView(buf), 0, buf.byteLength)).toBe(6);
    expect(jpegOrientation(new Uint8Array(buf, c[0].off, c[0].len))).toBe(1);
  });
  it('не падає на сміттєвих і обрізаних даних', () => {
    expect(embeddedJpegs(new ArrayBuffer(4))).toEqual([]);
    expect(embeddedJpegs(new Uint8Array([0x49, 0x49, 42, 0, 0xff, 0xff, 0xff, 0x7f, 1, 2, 3, 4, 5, 6, 7, 8]).buffer)).toEqual([]);
    const cut = buf.slice(0, 600); expect(() => embeddedJpegs(cut)).not.toThrow();
  });
});
