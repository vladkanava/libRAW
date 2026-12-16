import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

const rec = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).app.editor.recipe)));

async function openPhoto(page: Page, file: string) {
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, file));
  await expect(page.locator('.cell')).toHaveCount(1);
  await page.locator('.cell').first().click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(800);
}

async function drag(page: Page, x0: number, y0: number, x1: number, y1: number, steps = 12) {
  await page.mouse.move(x0, y0); await page.mouse.down();
  for (let i = 1; i <= steps; i++) { await page.mouse.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); await page.waitForTimeout(16); }
  await page.mouse.up();
}

test('криві, мікшер, Ч/б, градація', async ({ page }) => {
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await openPhoto(page, 'landscape.jpg');

  // ---- Криві: додати точку й потягнути вгору
  await page.locator('.tab[data-tool="curves"]').click();
  const cv = page.locator('.curvecv');
  const b = (await cv.boundingBox())!;
  await drag(page, b.x + b.width * 0.5, b.y + b.height * 0.5, b.x + b.width * 0.5, b.y + b.height * 0.3);
  let r = await rec(page);
  expect(r.curve.rgb.length).toBe(3);
  expect(r.curve.rgb[1][1]).toBeGreaterThan(0.55);
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'tests/out/curves.png' });
  // канал R
  await page.getByRole('button', { name: 'R', exact: true }).click();
  await drag(page, b.x + b.width * 0.5, b.y + b.height * 0.5, b.x + b.width * 0.5, b.y + b.height * 0.6);
  r = await rec(page);
  expect(r.curve.r.length).toBe(3);
  expect(r.curve.r[1][1]).toBeLessThan(0.5);
  // подвійний дотик по точці — видалити
  const pt = r.curve.r[1];
  const px = b.x + 10 + pt[0] * (b.width - 20), py = b.y + 10 + (1 - pt[1]) * (b.height - 20);
  await page.mouse.click(px, py); await page.waitForTimeout(60); await page.mouse.click(px, py);
  expect((await rec(page)).curve.r.length).toBe(2);
  // параметрична
  await page.getByRole('button', { name: 'Параметрична' }).click();
  const sl = page.locator('.sl[data-label="Світлі"]');
  await sl.locator('.val').click(); await sl.locator('input').fill('40'); await sl.locator('input').press('Enter');
  expect((await rec(page)).pcurve.lights).toBe(40);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'tests/out/pcurve.png' });

  // ---- Мікшер: зміна пальцем на фото (небо — верх кадру)
  await page.locator('.tab[data-tool="mixer"]').click();
  await page.getByRole('button', { name: 'Насиченість' }).click();
  await page.getByRole('button', { name: 'На фото' }).click();
  const st = (await page.locator('.stage').boundingBox())!;
  await drag(page, st.x + st.width * 0.5, st.y + st.height * 0.35, st.x + st.width * 0.5, st.y + st.height * 0.35 - 80);
  r = await rec(page);
  const sSum = r.hsl.s.reduce((a: number, v: number) => a + v, 0);
  console.log('hsl.s після жесту', r.hsl.s);
  expect(sSum).toBeGreaterThan(20);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'tests/out/mixer.png' });
  // Ч/б
  await page.getByRole('button', { name: 'Ч/б', exact: true }).click();
  expect((await rec(page)).bw).toBe(true);
  const bs = page.locator('.sl[data-label="Синій"]');
  await bs.locator('.val').click(); await bs.locator('input').fill('-50'); await bs.locator('input').press('Enter');
  expect((await rec(page)).bwMix[5]).toBe(-50);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'tests/out/bw.png' });
  await page.getByRole('button', { name: 'Ч/б', exact: true }).click();

  // ---- Градація: потягнути точку на колі
  await page.locator('.tab[data-tool="grading"]').click();
  await page.getByRole('button', { name: 'Тіні', exact: true }).click();
  const wh = (await page.locator('.wheel').boundingBox())!;
  await drag(page, wh.x + wh.width / 2, wh.y + wh.height / 2, wh.x + wh.width / 2 - 60, wh.y + wh.height / 2 - 20);
  r = await rec(page);
  expect(r.grade.shadows.s).toBeGreaterThan(20);
  expect(r.grade.shadows.h).toBeGreaterThan(90);
  expect(r.grade.shadows.h).toBeLessThan(270);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'tests/out/grading.png' });
  expect(errs).toEqual([]);
});

test('кадрування: пропорції, кут, авто, поворот, ручки', async ({ page }) => {
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await openPhoto(page, 'landscape.jpg');
  await page.locator('.tab[data-tool="crop"]').click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '1:1', exact: true }).click();
  let r = await rec(page);
  const dims = await page.evaluate(() => (window as any).app.editor.ren.outDims((window as any).app.editor.recipe));
  expect(Math.abs(dims[0] - dims[1])).toBeLessThanOrEqual(2);
  expect(r.crop.ch).toBeCloseTo(1, 2);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'tests/out/crop-1x1.png' });
  // кут
  const sl = page.locator('.sl[data-label="Кут"]');
  await sl.locator('.val').click(); await sl.locator('input').fill('8'); await sl.locator('input').press('Enter');
  r = await rec(page);
  expect(r.crop.angle).toBe(8);
  expect(r.crop.cw).toBeLessThan(0.67); // кадр зменшився, щоб не було порожніх кутів
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'tests/out/crop-angle.png' });
  // вільні пропорції, тягнемо кут
  await page.getByRole('button', { name: 'Вільно', exact: true }).click();
  await page.getByRole('button', { name: 'Скинути', exact: true }).click();
  r = await rec(page);
  expect(r.crop).toEqual({ cx: 0.5, cy: 0.5, cw: 1, ch: 1, angle: 0, aspect: 'free' });
  const lp = await page.evaluate(() => (window as any).app.editor.ren.lastPreview);
  const st = (await page.locator('.stage').boundingBox())!;
  const d = 3;
  const brX = st.x + (lp.ox + lp.fullW) / d - 2, brY = st.y + (lp.oy + lp.fullH) / d - 2;
  await drag(page, brX, brY, brX - 80, brY - 50);
  r = await rec(page);
  expect(r.crop.cw).toBeLessThan(0.9);
  expect(r.crop.ch).toBeLessThan(0.95);
  expect(r.crop.cx).toBeLessThan(0.5);
  // зсув кадру
  const cx0 = r.crop.cx;
  await drag(page, st.x + st.width * 0.4, st.y + st.height * 0.4, st.x + st.width * 0.4 + 40, st.y + st.height * 0.4);
  r = await rec(page);
  expect(r.crop.cx).toBeGreaterThan(cx0);
  // поворот 90°: орієнтований кадр стає портретним
  await page.getByRole('button', { name: 'Повернути на 90°' }).click();
  r = await rec(page);
  expect(r.orient.rot).toBe(1);
  const d2 = await page.evaluate(() => (window as any).app.editor.ren.outDims((window as any).app.editor.recipe));
  expect(d2[1]).toBeGreaterThan(d2[0] * 0.9);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'tests/out/crop-rot.png' });
  // віддзеркалення
  await page.getByRole('button', { name: '↔' }).click();
  expect((await rec(page)).orient.flipH).toBe(true);
  // авто: на тестовому фото горизонт рівний — кут ~0
  await page.getByRole('button', { name: 'Скинути', exact: true }).click();
  await page.getByRole('button', { name: 'Авто', exact: true }).click();
  r = await rec(page);
  console.log('автокут', r.crop.angle);
  expect(Math.abs(r.crop.angle)).toBeLessThan(2);
  // вихід з інструмента — показ обрізаного кадру
  await page.locator('.tab[data-tool="light"]').click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'tests/out/crop-done.png' });
  expect(errs).toEqual([]);
});

test('автовирівнювання на нахиленому фото', async ({ page }) => {
  await openPhoto(page, 'landscape.jpg');
  // нахиляємо через кут, рендеримо результат як нове "фото" й перевіряємо, що авто знаходить кут назад
  const found = await page.evaluate(async () => {
    const ed = (window as any).app.editor;
    const ren = ed.ren;
    const r = JSON.parse(JSON.stringify(ed.recipe));
    r.crop.angle = 5;
    const [W, H] = ren.outDims(r);
    const s = 900 / Math.max(W, H);
    const w = Math.round(W * s), h = Math.round(H * s);
    const px = ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { outSRGB: true, dither: false }, 'h');
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), 0, 0);
    const blob: Blob = await new Promise((res) => c.toBlob((b) => res(b!), 'image/png'));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  const fs = await import('node:fs');
  fs.mkdirSync('tests/out', { recursive: true });
  fs.writeFileSync('tests/out/tilted.png', Buffer.from(found));
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles('tests/out/tilted.png');
  await page.locator('.cell[aria-label="tilted.png"]').click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(500);
  await page.locator('.tab[data-tool="crop"]').click();
  await page.getByRole('button', { name: 'Авто', exact: true }).click();
  const r = await rec(page);
  console.log('знайдено кут', r.crop.angle);
  expect(Math.abs(r.crop.angle - -5)).toBeLessThan(0.8);
});

test('профіль і калібрування в панелі «Колір»', async ({ page }) => {
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(path.resolve('tests/fixtures'), 'landscape.jpg'));
  await page.locator('.cell').first().click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.locator('.tab[data-tool="color"]').click();
  await page.locator('.chip', { hasText: 'Яскравий' }).click();
  let r = await page.evaluate(() => (window as any).app.editor.recipe.profile);
  expect(r).toEqual({ id: 'vivid', amount: 100 });
  const sl = page.locator('.panel .sl[data-label="Сила профілю"]');
  await sl.locator('.val').click(); await sl.locator('input').fill('150'); await sl.locator('input').press('Enter');
  r = await page.evaluate(() => (window as any).app.editor.recipe.profile);
  expect(r.amount).toBe(150);
  const cal = page.locator('.panel .sl[data-label="Синій: насиченість"]');
  await cal.locator('.val').click(); await cal.locator('input').fill('40'); await cal.locator('input').press('Enter');
  expect(await page.evaluate(() => (window as any).app.editor.recipe.calibration.blueSat)).toBe(40);
  await page.screenshot({ path: 'tests/out/profile.png' });
  await page.locator('.chip', { hasText: 'Стандартний' }).click();
  expect(await page.locator('.panel .sl[data-label="Сила профілю"]').count()).toBe(0);
});
