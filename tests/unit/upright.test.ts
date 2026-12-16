import { describe, it, expect } from 'vitest';
import { lineElements, solveUpright, guideElements } from '../../src/core/upright';
import { uprightMatrix, applyM } from '../../src/core/geometry';
import { inv } from '../../src/core/color';
import type { Recipe } from '../../src/core/recipe';

const W = 360, H = 270;
const geo = (g: Partial<Recipe['geometry']>) => ({ geometry: { vertical: 0, horizontal: 0, rotate: 0, aspect: 0, scale: 100, offsetX: 0, offsetY: 0, ...g } } as Recipe);
/** «Фасад» у виправленому кадрі q: вертикальні й горизонтальні межі, згладжені; знімок = він же, викривлений геометрією g. */
function shot(g: Partial<Recipe['geometry']>) {
  const M = uprightMatrix(geo(g), W, H); // q → o
  const Mi = inv(M); // o → q
  const img = new Float32Array(W * H);
  const sm = (t: number) => 1 / (1 + Math.exp(-t * 2));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 0;
    for (let sy = 0; sy < 2; sy++) for (let sx = 0; sx < 2; sx++) {
      const q = applyM(Mi, (x + 0.25 + sx * 0.5) / W, (y + 0.25 + sy * 0.5) / H);
      const px = q[0] * W, py = q[1] * H;
      // вікна: решітка прямокутників
      const cx = ((px % 45) + 45) % 45, cy = ((py % 40) + 40) % 40;
      const win = sm(cx - 12) * sm(33 - cx) * sm(cy - 10) * sm(30 - cy);
      v += 0.75 - 0.5 * win;
    }
    img[y * W + x] = v / 4;
  }
  return img;
}

describe('автоматичне виправлення перспективи', () => {
  it('Вертикаль: знаходить нахил вертикалей', () => {
    for (const v of [-35, 20]) {
      const els = lineElements(shot({ vertical: v }), W, H);
      const s = solveUpright(els, 'vertical', W, H)!;
      expect(Math.abs(s.vertical - v)).toBeLessThan(4);
      expect(Math.abs(s.rotate)).toBeLessThan(0.6);
    }
  });
  it('Рівень: лише поворот', () => {
    const els = lineElements(shot({ rotate: 4 }), W, H);
    const s = solveUpright(els, 'level', W, H)!;
    expect(Math.abs(s.rotate - 4)).toBeLessThan(0.4);
    expect(s.vertical).toBe(0); expect(s.horizontal).toBe(0);
  });
  it('Повне: вертикаль + горизонталь + поворот', () => {
    const els = lineElements(shot({ vertical: 25, horizontal: -20, rotate: 2 }), W, H);
    const s = solveUpright(els, 'full', W, H)!;
    expect(Math.abs(s.vertical - 25)).toBeLessThan(5);
    expect(Math.abs(s.horizontal + 20)).toBeLessThan(5);
    expect(Math.abs(s.rotate - 2)).toBeLessThan(0.7);
  });
  it('без ліній — null; рівне фото — нулі', () => {
    expect(solveUpright(lineElements(new Float32Array(W * H).fill(0.5), W, H), 'auto', W, H)).toBeNull();
    const s = solveUpright(lineElements(shot({}), W, H), 'auto', W, H)!;
    expect(Math.abs(s.vertical)).toBeLessThan(1.5); expect(Math.abs(s.horizontal)).toBeLessThan(1.5); expect(Math.abs(s.rotate)).toBeLessThan(0.3);
  });
  it('Напрямні: дві вертикальні лінії задають вертикаль', () => {
    const M = uprightMatrix(geo({ vertical: 30 }), W, H);
    // дві вертикалі в кадрі q → у знімку o
    const line = (x: number): [number, number, number, number] => { const a = applyM(M, x, 0.2), b = applyM(M, x, 0.8); return [a[0], a[1], b[0], b[1]]; };
    const s = solveUpright(guideElements([line(0.2), line(0.8)], W, H), 'guided', W, H)!;
    expect(Math.abs(s.vertical - 30)).toBeLessThan(1.5);
  });
});
