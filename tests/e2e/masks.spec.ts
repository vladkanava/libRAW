import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');
const rec = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).app.editor.recipe)));

async function open(page: Page, file: string) {
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, file));
  await page.locator('.cell').first().click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(500);
  await page.locator('.tab[data-tool="masks"]').click();
}
async function setNum(page: Page, label: string, v: string) {
  const sl = page.locator(`.panel .sl[data-label="${label}"]`).first();
  await sl.locator('.val').click(); await sl.locator('input').fill(v); await sl.locator('input').press('Enter');
}
async function drag(page: Page, pts: [number, number][]) {
  await page.mouse.move(...pts[0]); await page.mouse.down();
  for (const p of pts.slice(1)) { await page.mouse.move(...p, { steps: 6 }); }
  await page.mouse.up();
}
/** Середня яскравість ділянок (у частках кадру) з масками і без. */
async function regions(page: Page, rects: [number, number, number, number][]) {
  return page.evaluate((rects) => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [W, H] = ren.outDims(ed.recipe); const s = 300 / Math.max(W, H); const w = Math.round(W * s), h = Math.round(H * s);
    const meas = (r: any) => {
      const px = ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { dither: false }, 'h');
      return rects.map(([x0, y0, x1, y1]) => {
        let sum = 0, sat = 0, n = 0;
        for (let y = Math.floor(y0 * h); y < Math.floor(y1 * h); y++) for (let x = Math.floor(x0 * w); x < Math.floor(x1 * w); x++) {
          const i = (y * w + x) * 4; sum += px[i] * 0.23 + px[i + 1] * 0.69 + px[i + 2] * 0.08; sat += Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]); n++;
        }
        return { l: sum / n, s: sat / n };
      });
    };
    const noM = JSON.parse(JSON.stringify(ed.recipe)); noM.masks = [];
    return { m: meas(ed.recipe), o: meas(noM) };
  }, rects);
}

test('маски: радіальна, лінійна, пензель і гумка, колір, яскравість, операції', async ({ page }) => {
  test.setTimeout(180000);
  const errs: string[] = []; page.on('pageerror', (e) => errs.push(e.message));
  await open(page, 'landscape.jpg');
  // ---- радіальна + експозиція
  await page.getByTestId('mask-radial').click();
  let r = await rec(page);
  expect(r.masks.length).toBe(1);
  expect(r.masks[0].comps[0].type).toBe('radial');
  await setNum(page, 'Експозиція', '1.5');
  let g = await regions(page, [[0.45, 0.45, 0.55, 0.55], [0.02, 0.02, 0.1, 0.1]]);
  console.log('радіальна: центр', g.o[0].l.toFixed(1), '→', g.m[0].l.toFixed(1), '; кут', g.o[1].l.toFixed(1), '→', g.m[1].l.toFixed(1));
  expect(g.m[0].l).toBeGreaterThan(g.o[0].l + 20);
  expect(Math.abs(g.m[1].l - g.o[1].l)).toBeLessThan(1.5);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'tests/out/mask-radial.png' });
  // перетягнути центр
  const st = (await page.locator('.stage').boundingBox())!;
  const cx = st.x + st.width / 2, cy = st.y + st.height / 2;
  await drag(page, [[cx, cy], [cx - 60, cy - 20]]);
  r = await rec(page);
  expect(r.masks[0].comps[0].cx).toBeLessThan(0.45);
  // показати маску
  await page.getByRole('button', { name: 'Показати маску' }).click();
  expect(await page.evaluate(() => (window as any).app.editor.maskShow)).toBe(0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'tests/out/mask-show.png' });
  await page.getByRole('button', { name: 'Показати маску' }).click();
  // відняти лінійний градієнт
  await page.getByRole('button', { name: '− Відняти' }).click();
  await page.getByTestId('mask-linear').last().click();
  r = await rec(page);
  expect(r.masks[0].comps.length).toBe(2);
  expect(r.masks[0].comps[1]).toMatchObject({ type: 'linear', mode: 'sub' });
  // інверсія маски через меню
  await page.getByLabel('Дії з маскою').click();
  await page.getByRole('button', { name: 'Інвертувати' }).click();
  expect((await rec(page)).masks[0].invert).toBe(true);
  // дублювати й перейменувати
  await page.getByLabel('Дії з маскою').click();
  await page.getByRole('button', { name: 'Дублювати' }).click();
  expect((await rec(page)).masks.length).toBe(2);
  await page.getByLabel('Дії з маскою').click();
  await page.getByRole('button', { name: 'Перейменувати' }).click();
  await page.locator('.sheetbg:not(.closing) .sheet input').fill('Небо тепліше');
  await page.locator('.sheetbg:not(.closing) .sheet input').press('Enter');
  await page.waitForTimeout(200);
  r = await rec(page);
  console.log('назви масок', r.masks.map((m: any) => m.name));
  expect(r.masks.some((m: any) => m.name === 'Небо тепліше')).toBe(true);
  // видалити обидві
  for (let i = 0; i < 2; i++) { await page.getByLabel('Дії з маскою').click(); await page.getByRole('button', { name: 'Видалити маску' }).click(); }
  expect((await rec(page)).masks.length).toBe(0);

  // ---- пензель: смуга посередині
  await page.getByTestId('mask-brush').click();
  await setNum(page, 'Експозиція', '-2');
  const lp = await page.evaluate(() => (window as any).app.editor.ren.lastPreview);
  const d = 3;
  const y = st.y + (lp.oy + lp.fullH * 0.5) / d;
  await drag(page, [[st.x + (lp.ox + lp.fullW * 0.1) / d, y], [st.x + (lp.ox + lp.fullW * 0.5) / d, y], [st.x + (lp.ox + lp.fullW * 0.9) / d, y]]);
  r = await rec(page);
  const nd = r.masks[0].comps[0].dabs.length;
  console.log('мазків', nd);
  expect(nd).toBeGreaterThan(10);
  g = await regions(page, [[0.4, 0.47, 0.6, 0.53], [0.4, 0.1, 0.6, 0.2]]);
  console.log('пензель: смуга', g.o[0].l.toFixed(1), '→', g.m[0].l.toFixed(1), '; поза', g.o[1].l.toFixed(1), '→', g.m[1].l.toFixed(1));
  expect(g.m[0].l).toBeLessThan(g.o[0].l - 15);
  expect(Math.abs(g.m[1].l - g.o[1].l)).toBeLessThan(1.5);
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'tests/out/mask-brush.png' });
  // гумка на лівій половині
  await page.getByRole('button', { name: 'Гумка' }).click();
  await setNum(page, 'Потік', '100');
  await drag(page, [[st.x + (lp.ox + lp.fullW * 0.05) / d, y], [st.x + (lp.ox + lp.fullW * 0.45) / d, y]]);
  await drag(page, [[st.x + (lp.ox + lp.fullW * 0.05) / d, y], [st.x + (lp.ox + lp.fullW * 0.45) / d, y]]);
  g = await regions(page, [[0.15, 0.48, 0.35, 0.52], [0.65, 0.48, 0.85, 0.52]]);
  console.log('гумка: стерто', g.o[0].l.toFixed(1), '→', g.m[0].l.toFixed(1), '; лишилось', g.o[1].l.toFixed(1), '→', g.m[1].l.toFixed(1));
  expect(Math.abs(g.m[0].l - g.o[0].l)).toBeLessThan(4);
  expect(g.m[1].l).toBeLessThan(g.o[1].l - 15);
  // скасування мазка
  await page.getByLabel('Скасувати').click();
  expect((await rec(page)).masks[0].comps[0].dabs.length).toBeLessThan((r.masks[0].comps[0].dabs.length as number) + 200);
  await page.getByLabel('Дії з маскою').click(); await page.getByRole('button', { name: 'Видалити маску' }).click();

  // ---- діапазон кольору: небо
  await page.getByTestId('mask-color').click();
  await page.mouse.click(st.x + (lp.ox + lp.fullW * 0.2) / d, st.y + (lp.oy + lp.fullH * 0.15) / d);
  r = await rec(page);
  expect(r.masks[0].comps[0].samples.length).toBe(1);
  await setNum(page, 'Насиченість', '-100');
  g = await regions(page, [[0.1, 0.1, 0.3, 0.2], [0.3, 0.8, 0.6, 0.95]]);
  console.log('колір: небо нас.', g.o[0].s.toFixed(1), '→', g.m[0].s.toFixed(1), '; трава', g.o[1].s.toFixed(1), '→', g.m[1].s.toFixed(1));
  expect(g.m[0].s).toBeLessThan(g.o[0].s * 0.4);
  expect(g.m[1].s).toBeGreaterThan(g.o[1].s * 0.85);
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'tests/out/mask-color.png' });
  await page.getByLabel('Дії з маскою').click(); await page.getByRole('button', { name: 'Видалити маску' }).click();

  // ---- діапазон яскравості: лише світле
  await page.getByTestId('mask-luma').click();
  await setNum(page, 'Експозиція', '-1');
  g = await regions(page, [[0.1, 0.05, 0.3, 0.15], [0.3, 0.85, 0.6, 0.95]]);
  console.log('яскравість: небо', g.o[0].l.toFixed(1), '→', g.m[0].l.toFixed(1), '; трава', g.o[1].l.toFixed(1), '→', g.m[1].l.toFixed(1));
  expect(g.m[0].l).toBeLessThan(g.o[0].l - 5);
  expect(Math.abs(g.m[1].l - g.o[1].l)).toBeLessThan(3);
  // крива маски
  const cv = page.locator('.panel .curvecv');
  await cv.scrollIntoViewIfNeeded();
  const b = (await cv.boundingBox())!;
  await drag(page, [[b.x + b.width * 0.5, b.y + b.height * 0.5], [b.x + b.width * 0.5, b.y + b.height * 0.35]]);
  expect((await rec(page)).masks[0].adj.curve.length).toBe(3);
  // перезапуск: маски зберігаються
  await page.waitForTimeout(900);
  await page.goto('./');
  await page.locator('.cell').first().click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  expect((await rec(page)).masks[0].comps[0].type).toBe('luma');
  expect(errs).toEqual([]);
});
