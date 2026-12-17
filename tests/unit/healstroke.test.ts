import { describe, it, expect } from 'vitest';
import { simplify, strokePts, distToPolyline, resample, bounds, MAX_STROKE_PTS } from '../../src/core/healStroke';
import { defaultRecipe, normalizeRecipe } from '../../src/core/recipe';

describe('мазок відновлення', () => {
  it('спрощення лишає форму і не більше 16 точок', () => {
    const P: [number, number][] = []; for (let i = 0; i <= 400; i++) P.push([i / 400, 0.5 + 0.1 * Math.sin(i / 20)]);
    const S = simplify(P, 0.002, 1, 1, MAX_STROKE_PTS);
    expect(S.length).toBeLessThanOrEqual(MAX_STROKE_PTS);
    expect(S[0]).toEqual(P[0]); expect(S[S.length - 1]).toEqual(P[400]);
    // без обмеження кількості — точність у межах порога
    const F = simplify(P, 0.002, 1, 1, Infinity);
    for (const p of P) expect(distToPolyline(p[0], p[1], F, 1, 1)).toBeLessThan(0.0021);
  });
  it('відстань, рівномірні точки й охопне коло', () => {
    const P: [number, number][] = [[0, 0], [1, 0]];
    expect(distToPolyline(0.5, 0.2, P, 1, 1)).toBeCloseTo(0.2);
    expect(distToPolyline(1.3, 0, P, 1, 1)).toBeCloseTo(0.3);
    expect(resample(P, 0.25, 1, 1).length).toBe(5);
    const [cx, cy, R] = bounds(P, 0.1, 1, 1); expect([cx, cy]).toEqual([0.5, 0]); expect(R).toBeCloseTo(0.6);
    // торкання — мазок з однієї точки (двічі та сама точка)
    expect(distToPolyline(0.1, 0, [[0, 0], [0, 0]], 1, 1)).toBeCloseTo(0.1);
  });
  it('старі круглі плями лишаються без змін; pts очищуються', () => {
    const r = defaultRecipe();
    r.heal = [
      { id: 'old', mode: 'heal', x: 0.5, y: 0.5, sx: 0.6, sy: 0.5, r: 0.02, feather: 40, opacity: 100 },
      { id: 'b', mode: 'remove', x: 0.1, y: 0.1, sx: 0.2, sy: 0.1, r: 0.01, feather: 50, opacity: 100, pts: [0.1, 0.1, 0.2, 0.15] },
    ];
    const n = normalizeRecipe(JSON.parse(JSON.stringify(r)));
    expect(n.heal[0]).toEqual(r.heal[0]);
    expect(n.heal[1].pts).toEqual([0.1, 0.1, 0.2, 0.15]);
    expect(strokePts(n.heal[0])).toEqual([[0.5, 0.5]]);
    expect(strokePts(n.heal[1])).toEqual([[0.1, 0.1], [0.2, 0.15]]);
    const bad = defaultRecipe() as any;
    bad.heal = [{ id: 'x', mode: 'weird', x: 0.3, y: 0.3, sx: 0.4, sy: 0.3, r: 0.02, pts: [0.3, 0.3, 'a', 0.4, 0.5] }, { id: 'y', x: 'no' }];
    const m = normalizeRecipe(bad);
    expect(m.heal.length).toBe(1);
    expect(m.heal[0].mode).toBe('remove'); expect(m.heal[0].feather).toBe(40); expect(m.heal[0].opacity).toBe(100);
    expect(m.heal[0].pts).toEqual([0.3, 0.3, 0.4, 0.5]);
  });
});
