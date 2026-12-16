import { describe, it, expect } from 'vitest';
import { autoLight } from '../../src/core/auto';

const fill = (parts: [number, number][]) => { const n = 10000; const a = new Float32Array(n); let i = 0; for (const [frac, v] of parts) for (let k = 0; k < frac * n; k++) a[i++] = v * (1 + ((k * 7919) % 100 - 50) / 2000); while (i < n) a[i++] = parts[0][1]; return a; };

describe('autoLight', () => {
  it('контрове: світле тло (85 %) і темний об’єкт — не топить об’єкт експозицією', () => {
    const a = autoLight(fill([[0.85, 0.85], [0.15, 0.012]]));
    expect(a.exposure).toBeGreaterThanOrEqual(-0.25);
    expect(a.highlights).toBeLessThanOrEqual(-80);
    expect(a.shadows).toBeGreaterThanOrEqual(65);
    expect(a.contrast).toBeLessThanOrEqual(0);
    expect(a.blacks).toBeGreaterThanOrEqual(0);
  });
  it('рівномірно світлий кадр (сніг) — темнішає експозицією як раніше', () => {
    const a = autoLight(fill([[1, 0.8]]));
    expect(a.exposure).toBeLessThan(-1);
  });
  it('темний кадр — піднімає експозицію', () => {
    expect(autoLight(fill([[1, 0.02]])).exposure).toBeGreaterThan(1);
  });
});
