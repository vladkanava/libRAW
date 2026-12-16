import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');
const rec = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).app.editor.recipe)));

async function open(page: Page, file: string) {
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, file));
  await page.locator(`.cell[aria-label="${file}"]`).click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(400);
  await page.locator('.tab[data-tool="geometry"]').click();
}
async function at(page: Page, q: [number, number]) {
  return page.evaluate((q) => {
    const ed = (window as any).app.editor; const lp = ed.ren.lastPreview; const c = ed.canvas.getBoundingClientRect();
    const k = c.width / ed.canvas.width;
    return [c.left + (lp.ox + q[0] * lp.fullW) * k, c.top + (lp.oy + q[1] * lp.fullH) * k] as [number, number];
  }, q);
}
/** Ліва й права межі фасаду (частки ширини виходу) на висотах ys: перехід небо (синє) → фасад. */
async function edges(page: Page, ys: number[]) {
  return page.evaluate((ys) => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [W, H] = ren.outDims(ed.recipe); const s = 600 / Math.max(W, H); const w = Math.round(W * s), h = Math.round(H * s);
    const px = ren.renderRegion(ed.recipe, w, h, { x: 0, y: 0, w, h }, null, { dither: false, outSRGB: true }, 'h');
    const sky = (x: number, y: number) => { const i = (y * w + x) * 4; return px[i + 2] - px[i] > 25; };
    return ys.map((fy) => {
      const y = Math.round(fy * (h - 1)); let L = -1, R = -1;
      for (let x = 0; x < w; x++) if (!sky(x, y)) { L = x; break; }
      for (let x = w - 1; x >= 0; x--) if (!sky(x, y)) { R = x; break; }
      return [L / w, R / w];
    });
  }, ys);
}
const slant = (e: number[][]) => Math.max(Math.abs(e[0][0] - e[1][0]), Math.abs(e[0][1] - e[1][1]));

test('геометрія: вертикаль за лініями, напрямні, ручні повзунки, заповнення кадру', async ({ page }) => {
  test.setTimeout(180000);
  await open(page, 'building.jpg');
  const ys = [0.2, 0.6];
  const e0 = await edges(page, ys);
  console.log('до', JSON.stringify(e0), slant(e0).toFixed(3));
  expect(slant(e0)).toBeGreaterThan(0.03);
  await page.locator('.chip', { hasText: 'Вертикаль' }).click();
  let r = await rec(page);
  console.log('Вертикаль →', JSON.stringify(r.geometry), JSON.stringify(r.crop));
  expect(r.upright.mode).toBe('vertical');
  expect(Math.abs(r.geometry.vertical)).toBeGreaterThan(10);
  const e1 = await edges(page, ys);
  console.log('після', JSON.stringify(e1), slant(e1).toFixed(4));
  expect(slant(e1)).toBeLessThan(0.006);
  // кадр лишається в межах зображення (без порожніх кутів)
  expect(await page.evaluate(() => { const ed = (window as any).app.editor; return (window as any).__px.G.cropInside(ed.recipe, ed.ren.full.w, ed.ren.full.h); })).toBe(true);
  await page.screenshot({ path: 'tests/out/geometry-vertical.png' });

  // Авто та Повне на цьому фото теж вирівнюють вертикалі
  for (const m of ['Авто', 'Повне']) {
    await page.locator('.chip', { hasText: m }).click();
    const e = await edges(page, ys); console.log(m, JSON.stringify((await rec(page)).geometry), slant(e).toFixed(4));
    expect(slant(e)).toBeLessThan(0.008);
  }
  // Вимк. → назад
  await page.locator('.chip', { hasText: 'Вимк.' }).click();
  r = await rec(page); expect(r.geometry.vertical).toBe(0);

  // Напрямні: дві лінії вздовж країв фасаду
  await page.locator('.chip', { hasText: 'Напрямні' }).click();
  // точка кадру o (до виправлення) → q з урахуванням поточної геометрії
  const o2q = (o: [number, number]) => page.evaluate((o) => {
    const ed = (window as any).app.editor; const G = (window as any).__px.G;
    const [ow, oh] = G.orientedDims(ed.recipe, ed.ren.full.w, ed.ren.full.h);
    const inv = (m: number[]) => {
      const [a, b, c, d, e, f, g, hh, i] = m;
      const det = a * (e * i - f * hh) - b * (d * i - f * g) + c * (d * hh - e * g);
      return [(e * i - f * hh), -(b * i - c * hh), (b * f - c * e), -(d * i - f * g), (a * i - c * g), -(a * f - c * d), (d * hh - e * g), -(a * hh - b * g), (a * e - b * d)].map((v) => v / det);
    };
    const q = G.applyM(inv(G.uprightMatrix(ed.recipe, ow, oh)), o[0], o[1]); // o → q
    return G.applyM(inv(G.cropMatrix(ed.recipe, ow, oh)), q[0], q[1]) as [number, number]; // q → u (кадр виходу)
  }, o);
  const drawLine = async (a: [number, number], b: [number, number]) => {
    const p = await at(page, await o2q(a)), q = await at(page, await o2q(b));
    await page.mouse.move(p[0], p[1]); await page.mouse.down(); await page.mouse.move(q[0], q[1], { steps: 10 }); await page.mouse.up();
  };
  // точки на краях фасаду (кадр поки без виправлення: q = o)
  const lx = (t: number) => (350 + (250 - 350) * t) / 1200, rx = (t: number) => (850 + (950 - 850) * t) / 1200, yy = (t: number) => (80 + 800 * t) / 900;
  await drawLine([lx(0.1), yy(0.1)], [lx(0.9), yy(0.9)]);
  r = await rec(page); expect(r.upright.guides.length).toBe(1);
  await drawLine([rx(0.1), yy(0.1)], [rx(0.9), yy(0.9)]);
  r = await rec(page); expect(r.upright.guides.length).toBe(2);
  console.log('напрямні →', JSON.stringify(r.geometry), JSON.stringify(r.upright.guides), [lx(0.1), yy(0.1), lx(0.9), yy(0.9), rx(0.1), rx(0.9)].map((v) => v.toFixed(4)).join(' '));
  const e2 = await edges(page, ys);
  console.log('напрямні', slant(e2).toFixed(4));
  expect(slant(e2)).toBeLessThan(0.006);
  await page.screenshot({ path: 'tests/out/geometry-guides.png' });
  await page.getByRole('button', { name: 'Видалити напрямні' }).click();
  r = await rec(page); expect(r.upright.guides.length).toBe(0); expect(r.geometry.vertical).toBe(0);

  // ручні повзунки: поворот і масштаб; кадр стискається, «Заповнити кадр» повертає максимум
  const setNum = async (label: string, v: string) => { const sl = page.locator(`.panel .sl[data-label="${label}"]`).first(); await sl.locator('.val').click(); await sl.locator('input').fill(v); await sl.locator('input').press('Enter'); };
  await setNum('Поворот', '5');
  r = await rec(page); expect(r.geometry.rotate).toBe(5);
  expect(r.crop.cw).toBeLessThan(1);
  expect(await page.evaluate(() => { const ed = (window as any).app.editor; return (window as any).__px.G.cropInside(ed.recipe, ed.ren.full.w, ed.ren.full.h); })).toBe(true);
  await page.getByRole('button', { name: 'Скинути' }).first().click();
  r = await rec(page); expect(r.geometry.rotate).toBe(0);
  await page.getByRole('button', { name: 'Заповнити кадр' }).click();
  r = await rec(page); expect(r.crop.cw).toBeGreaterThan(0.99);
});

test('оптика: віньєтування об’єктива, дисторсія, хроматична аберація й облямівка', async ({ page }) => {
  await open(page, 'building.jpg');
  const meas = () => page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [W, H] = ren.outDims(ed.recipe); const s = 600 / Math.max(W, H); const w = Math.round(W * s), h = Math.round(H * s);
    const px = ren.renderRegion(ed.recipe, w, h, { x: 0, y: 0, w, h }, null, { dither: false, outSRGB: true }, 'h');
    const reg = (x0: number, y0: number, x1: number, y1: number) => { let l = 0, n = 0; for (let y = Math.floor(y0 * h); y < y1 * h; y++) for (let x = Math.floor(x0 * w); x < x1 * w; x++) { const i = (y * w + x) * 4; l += px[i] * 0.23 + px[i + 1] * 0.69 + px[i + 2] * 0.08; n++; } return l / n; };
    // кольорова облямівка: середнє |R−B| уздовж темних меж вікон (там, де сусіди сильно різняться)
    let fr = 0, fn = 0;
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = (y * w + x) * 4; const g1 = px[i - 8 + 1], g2 = px[i + 8 + 1];
      if (Math.abs(g1 - g2) > 50) { fr += Math.abs(px[i] - px[i + 2] - ((px[i - 8] - px[i - 6] + px[i + 8] - px[i + 10]) / 2)); fn++; }
    }
    // положення лівого краю фасаду на середній висоті (дисторсія зсуває)
    const y = Math.round(h * 0.15); let L = 0; for (let x = Math.round(w * 0.1); x < w; x++) { const i = (y * w + x) * 4; if (px[i + 2] - px[i] < 25) { L = x / w; break; } }
    return { corner: reg(0, 0, 0.08, 0.08), center: reg(0.45, 0.45, 0.55, 0.55), fringe: fr / Math.max(1, fn), edgeL: L };
  });
  const set = async (patch: Record<string, number>) => { await page.evaluate((p) => { const ed = (window as any).app.editor; for (const [k, v] of Object.entries(p)) ed.recipe.optics[k] = v; ed.recipe.crop = { cx: 0.5, cy: 0.5, cw: 1, ch: 1, angle: 0, aspect: ed.recipe.crop.aspect }; ed.changed(); }, patch); await page.waitForTimeout(200); };
  const b = await meas();
  await set({ vignette: -80 }); const v1 = await meas();
  await set({ vignette: 80 }); const v2 = await meas();
  await set({ vignette: 0, distortion: 60 }); const d1 = await meas();
  await set({ distortion: -60 }); const d2 = await meas();
  await set({ distortion: 0, ca: 100 }); const c1 = await meas();
  await set({ defringePurple: 100, defringeGreen: 100 }); const c2 = await meas();
  console.log(JSON.stringify({ b, v1, v2, d1, d2, c1, c2 }));
  expect(v1.corner).toBeLessThan(b.corner - 10); expect(Math.abs(v1.center - b.center)).toBeLessThan(3);
  expect(v2.corner).toBeGreaterThan(b.corner + 5);
  expect(Math.abs(d1.edgeL - b.edgeL)).toBeGreaterThan(0.005); expect(Math.sign(d1.edgeL - b.edgeL)).toBe(-Math.sign(d2.edgeL - b.edgeL));
  expect(c1.fringe).toBeGreaterThan(b.fringe + 3);
});

test('облямівка: пурпурна й зелена на межах зникають, пурпуровий предмет — ні', async ({ page }) => {
  await open(page, 'fringe.png');
  const meas = () => page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const w = 600, h = 400;
    const px = ren.renderRegion(ed.recipe, w, h, { x: 0, y: 0, w, h }, null, { dither: false, outSRGB: true }, 'h');
    const sat = (x0: number, x1: number, y0: number, y1: number) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; s += Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]); n++; } return s / n; };
    return { purple: sat(138, 140, 80, 260), green: sat(170, 172, 80, 260), object: sat(490, 550, 100, 240) };
  });
  const b = await meas();
  await page.evaluate(() => { const ed = (window as any).app.editor; ed.recipe.optics.defringePurple = 100; ed.recipe.optics.defringeGreen = 100; ed.changed(); });
  await page.waitForTimeout(200);
  const a = await meas();
  console.log('облямівка', JSON.stringify({ b, a }));
  expect(a.purple).toBeLessThan(b.purple * 0.5);
  expect(a.green).toBeLessThan(b.green * 0.5);
  expect(a.object).toBeGreaterThan(b.object * 0.9);
});
