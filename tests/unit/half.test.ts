import { describe, it, expect } from 'vitest';
import { toHalf } from '../../src/io/raw';

// Еталон: декодування half → float
function fromHalf(h: number): number {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
  if (e === 0) return s * m * Math.pow(2, -24);
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * Math.pow(2, e - 15);
}

describe('toHalf (float → half для RAW)', () => {
  it('відносна похибка ≤ 2^-11 на всьому діапазоні, зокрема біля степенів двійки', () => {
    const vals: number[] = [];
    for (let k = -14; k < 15; k++) { const p = Math.pow(2, k); vals.push(p, p * 0.99999, p * 1.00001, p * 1.5, p * 1.9999); }
    for (let i = 0; i < 2000; i++) vals.push(Math.random() * 4);
    for (const v of vals) {
      const r = fromHalf(toHalf(v));
      expect(Math.abs(r - v) / v).toBeLessThanOrEqual(Math.pow(2, -11) + 1e-9);
    }
  });
  it('0.4999 → 0.5 (перенос мантиси в експоненту), 1 → 0x3c00, переповнення → ∞', () => {
    expect(toHalf(0.49999)).toBe(0x3800);
    expect(toHalf(1)).toBe(0x3c00);
    expect(toHalf(1e6)).toBe(0x7c00);
    expect(toHalf(65519)).toBe(0x7bff);
  });
});
