import { describe, it, expect } from 'vitest';
import { buildICC } from '../../src/core/icc';
import { P3_TO_XYZ, SRGB_TO_XYZ, XYZ_TO_P3, P3_TO_SRGB, apply, toGamma, toLinear, p3ToOklab, oklabToP3, type Vec3 } from '../../src/core/color';

// Розбір ICC v2/v4: заголовок і таблиця тегів
function parse(b: Uint8Array) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const s4 = (o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  const n = dv.getUint32(128);
  const tags: Record<string, { off: number; len: number }> = {};
  for (let i = 0; i < n; i++) tags[s4(132 + i * 12)] = { off: dv.getUint32(136 + i * 12), len: dv.getUint32(140 + i * 12) };
  const s15 = (o: number) => dv.getInt32(o) / 65536;
  const xyz = (t: string) => { const o = tags[t].off; expect(s4(o)).toBe('XYZ '); return [s15(o + 8), s15(o + 12), s15(o + 16)]; };
  return { dv, s4, tags, xyz, size: dv.getUint32(0) };
}

describe('ICC-профілі для експорту', () => {
  for (const sp of ['p3', 'srgb'] as const) {
    it(`${sp}: коректний заголовок, теги, первинні кольори D50 і крива sRGB`, () => {
      const b = buildICC(sp); const p = parse(b);
      expect(p.size).toBe(b.length);
      expect(p.s4(36)).toBe('acsp');
      expect(p.s4(12)).toBe('mntr'); expect(p.s4(16)).toBe('RGB '); expect(p.s4(20)).toBe('XYZ ');
      for (const t of ['desc', 'wtpt', 'rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC', 'cprt']) expect(p.tags[t], t).toBeTruthy();
      for (const t of Object.values(p.tags)) expect(t.off + t.len).toBeLessThanOrEqual(b.length);
      // білий D50
      const w = p.xyz('wtpt'); expect(w[0]).toBeCloseTo(0.9642, 3); expect(w[1]).toBeCloseTo(1, 3); expect(w[2]).toBeCloseTo(0.8249, 3);
      // сума первинних = білий D50 (адаптація Bradford)
      const r = p.xyz('rXYZ'), g = p.xyz('gXYZ'), bl = p.xyz('bXYZ');
      for (let i = 0; i < 3; i++) expect(r[i] + g[i] + bl[i]).toBeCloseTo(w[i], 2);
      // відомі значення: червоний Display P3 і sRGB у D50
      if (sp === 'p3') { expect(r[0]).toBeCloseTo(0.5151, 2); expect(r[1]).toBeCloseTo(0.2412, 2); }
      else { expect(r[0]).toBeCloseTo(0.4361, 2); expect(r[1]).toBeCloseTo(0.2225, 2); }
      // крива: параметрична sRGB (para, тип 3: γ 2.4, a 1/1.055, b 0.055/1.055, c 1/12.92, d 0.04045) або таблиця
      const o = p.tags.rTRC.off; const kind = p.s4(o);
      if (kind === 'para') {
        const g0 = p.dv.getInt32(o + 12) / 65536; expect(g0).toBeCloseTo(2.4, 3);
        expect(p.dv.getInt32(o + 28) / 65536).toBeCloseTo(1 / 12.92, 3);
        expect(p.dv.getInt32(o + 32) / 65536).toBeCloseTo(0.04045, 3);
      } else {
        expect(kind).toBe('curv');
        const cnt = p.dv.getUint32(o + 8); expect(cnt).toBeGreaterThan(64);
        const at = (x: number) => p.dv.getUint16(o + 12 + Math.round(x * (cnt - 1)) * 2) / 65535;
        for (const x of [0.02, 0.2, 0.5, 0.9]) expect(at(x)).toBeCloseTo(toLinear(x), 2);
      }
    });
  }
});

describe('лінійний робочий простір Display P3', () => {
  it('матриці: білий D65 → Y=1, P3↔XYZ взаємно обернені, sRGB ⊂ P3', () => {
    const w = apply(P3_TO_XYZ, [1, 1, 1]); expect(w[1]).toBeCloseTo(1, 6); expect(w[0]).toBeCloseTo(0.9505, 3); expect(w[2]).toBeCloseTo(1.089, 3);
    const s = apply(SRGB_TO_XYZ, [1, 1, 1]); for (let i = 0; i < 3; i++) expect(s[i]).toBeCloseTo(w[i], 3);
    const back = apply(XYZ_TO_P3, apply(P3_TO_XYZ, [0.2, 0.5, 0.9])); [0.2, 0.5, 0.9].forEach((v, i) => expect(back[i]).toBeCloseTo(v, 9));
    // чистий червоний P3 поза sRGB (від'ємні складові), сірий — без змін
    const red = apply(P3_TO_SRGB, [1, 0, 0]); expect(red[0]).toBeGreaterThan(1); expect(red[1]).toBeLessThan(0);
    const gr = apply(P3_TO_SRGB, [0.18, 0.18, 0.18]); gr.forEach((v) => expect(v).toBeCloseTo(0.18, 4));
  });
  it('крива sRGB: обернена, лінійна ділянка, середній сірий 0.18 → 118', () => {
    for (let i = 0; i <= 100; i++) { const v = i / 100; expect(toGamma(toLinear(v))).toBeCloseTo(v, 9); }
    expect(Math.round(toGamma(0.18) * 255)).toBe(118);
    expect(toLinear(0.04)).toBeCloseTo(0.04 / 12.92, 9);
  });
  it('OkLab: туди й назад без втрат, нейтральні — без кольоровості', () => {
    const cs: Vec3[] = [[0.18, 0.18, 0.18], [0.9, 0.1, 0.05], [0.02, 0.4, 0.8], [1, 1, 1]];
    for (const c of cs) { const r = oklabToP3(p3ToOklab(c)); c.forEach((v, i) => expect(r[i]).toBeCloseTo(v, 6)); }
    const g = p3ToOklab([0.5, 0.5, 0.5]); expect(Math.hypot(g[1], g[2])).toBeLessThan(1e-4);
  });
});
