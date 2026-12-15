import { describe, it, expect } from 'vitest';
import { defaultRecipe, normalizeRecipe, applyPartial, pickGroups, defaultGroupSelection } from '../../src/core/recipe';
import { wbMatrix, apply, solveWB, IDENT } from '../../src/core/color';
import { buildICC } from '../../src/core/icc';

describe('рецепт', () => {
  it('normalize доповнює відсутні поля', () => {
    const r = normalizeRecipe({ exposure: 1 } as any);
    expect(r.exposure).toBe(1);
    expect(r.vignette.midpoint).toBe(50);
  });
  it('сила пресета 0..2', () => {
    const base = defaultRecipe();
    const p = { exposure: 1, contrast: 40 };
    expect(applyPartial(base, p, 0.5).exposure).toBeCloseTo(0.5);
    expect(applyPartial(base, p, 2).contrast).toBe(80);
    expect(applyPartial(base, p, 0).exposure).toBe(0);
  });
  it('групи: кадрування типово вимкнене', () => {
    const r = defaultRecipe(); r.crop.cw = 0.5; r.exposure = 1;
    const part = pickGroups(r, defaultGroupSelection());
    expect('crop' in part).toBe(false);
    expect(part.exposure).toBe(1);
  });
});

describe('баланс білого', () => {
  it('нуль — тотожність', () => { expect(wbMatrix(0, 0)).toEqual(IDENT); });
  it('temp>0 тепліше, tint>0 пурпуровіше', () => {
    const w = apply(wbMatrix(50, 0), [0.5, 0.5, 0.5]);
    expect(w[0]).toBeGreaterThan(w[2]);
    const t = apply(wbMatrix(0, 50), [0.5, 0.5, 0.5]);
    expect(t[1]).toBeLessThan((t[0] + t[2]) / 2);
  });
  it('піпетка нейтралізує колір', () => {
    const cast = apply(wbMatrix(-30, 10), [0.4, 0.4, 0.4]);
    const r = solveWB(cast);
    expect(r.temp).toBeCloseTo(30, -1);
    expect(r.tint).toBeCloseTo(-10, -1);
  });
});

describe('ICC', () => {
  it('профіль коректного розміру й підпису', () => {
    const p = buildICC('p3');
    const dv = new DataView(p.buffer);
    expect(dv.getUint32(0)).toBe(p.length);
    expect(String.fromCharCode(...p.slice(36, 40))).toBe('acsp');
  });
});
