import { test, expect } from 'vitest';
import { autoStraighten, straightenAnalysis, cropInside, fitCrop, applyM, cropMatrix, orientMatrix } from '../../src/core/geometry';
import { defaultRecipe } from '../../src/core/recipe';
import { inv, mul } from '../../src/core/color';

// синтетична сцена: горизонт і кілька вертикалей, повернуті на кут a (y донизу), з шумом
function scene(a: number, w = 480, h = 320) {
  const g = new Float32Array(w * h);
  const ca = Math.cos(a * Math.PI / 180), sa = Math.sin(a * Math.PI / 180);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let acc = 0; // 4×4 надвибірка (згладжені краї, як на фото)
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const dx = x + (sx + 0.5) / 4 - w / 2, dy = y + (sy + 0.5) / 4 - h / 2;
      const u = dx * ca + dy * sa, v = -dx * sa + dy * ca; // координати сцени
      let val = v > 20 ? 0.3 : 0.7; // горизонт
      if (v > 20 && Math.abs(((u + 1000) % 90) - 45) < 8) val = 0.5; // стовпи
      acc += val;
    }
    g[y * w + x] = acc / 16 + (rnd() - 0.5) * 0.15;
  }
  return g;
}

test('автовирівнювання знаходить нахил лінії (y донизу)', () => {
  for (const a of [-7, -3, 0, 2.5, 6]) {
    const got = autoStraighten(scene(a), 480, 320);
    expect(Math.abs(got - a)).toBeLessThan(0.6);
  }
});

test('без прямих ліній (хвилясті пагорби) — кут 0', () => {
  const w = 480, h = 320, g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const hill = 180 + 40 * Math.sin(x / 45) + 25 * Math.sin(x / 17 + 1);
    g[y * w + x] = y > hill ? 0.3 : 0.7 - y / h * 0.2;
  }
  expect(straightenAnalysis(g, w, h).conf).toBeLessThan(0.3);
  expect(autoStraighten(g, w, h)).toBe(0);
});

test('кадрування вміщується в зображення після повороту', () => {
  const r = defaultRecipe();
  r.crop.angle = 10;
  expect(cropInside(r, 4000, 3000)).toBe(false);
  r.crop = fitCrop(r, 4000, 3000, 4000 / 3000);
  expect(cropInside(r, 4000, 3000)).toBe(true);
  expect(r.crop.cw).toBeGreaterThan(0.6);
  // пропорції збережено
  expect((r.crop.cw * 4000) / (r.crop.ch * 3000)).toBeCloseTo(4 / 3, 3);
});

test('центр кадру → q через cropMatrix', () => {
  const r = defaultRecipe(); r.crop = { cx: 0.3, cy: 0.6, cw: 0.4, ch: 0.2, angle: 0, aspect: 'free' };
  const q = applyM(cropMatrix(r, 1000, 500), 0.5, 0.5);
  expect(q[0]).toBeCloseTo(0.3, 6); expect(q[1]).toBeCloseTo(0.6, 6);
});

test('поворот на 90° переносить точку з тим самим вмістом', () => {
  const a = defaultRecipe(); const b = defaultRecipe(); b.orient.rot = 1;
  const M = mul(inv(orientMatrix(b)), orientMatrix(a));
  const p = applyM(M, 0.2, 0.1);
  // та сама точка джерела
  const sA = applyM(orientMatrix(a), 0.2, 0.1), sB = applyM(orientMatrix(b), p[0], p[1]);
  expect(sB[0]).toBeCloseTo(sA[0], 6); expect(sB[1]).toBeCloseTo(sA[1], 6);
});
