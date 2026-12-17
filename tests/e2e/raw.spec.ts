import { test, expect } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

test('RAW (DNG): LibRaw у WebAssembly без потоків — колір, нейтральність, експорт', async ({ page }) => {
  test.setTimeout(180000);
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(m.type(), m.text()); });
  await page.goto('./');
  expect(await page.evaluate(() => (self as any).crossOriginIsolated)).toBe(false); // як на GitHub Pages
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, 'synthetic.dng'));
  await expect(page.locator('.cell')).toHaveCount(1, { timeout: 60000 });
  await page.locator('.cell').first().click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(500);
  const st = await page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [W, H] = ren.outDims(ed.recipe); const w = W, h = H;
    const px = ren.renderRegion(ed.recipe, w, h, { x: 0, y: 0, w, h }, null, { dither: false, outSRGB: true }, 'h');
    const patch = (cx: number, cy: number) => { let r = 0, g = 0, b = 0, n = 0; for (let y = cy - 20; y < cy + 20; y++) for (let x = cx - 20; x < cx + 20; x++) { const i = (y * w + x) * 4; r += px[i]; g += px[i + 1]; b += px[i + 2]; n++; } return [r / n, g / n, b / n].map((v) => Math.round(v)); };
    const grays = [0, 1, 2, 3, 4, 5].map((i) => patch(62 + i * 95, 70));
    const cols = [0, 1, 2, 3, 4, 5].map((i) => patch(62 + i * 95, 210));
    return { full: ren.full, src: [ren.src.w, ren.src.h], grays, cols };
  });
  console.log(JSON.stringify(st));
  expect(st.full).toEqual({ w: 600, h: 400 });
  // сіра шкала: нейтральна (баланс білого камери застосовано) і монотонна
  for (const g of st.grays) expect(Math.max(...g) - Math.min(...g)).toBeLessThanOrEqual(4);
  for (let i = 1; i < 6; i++) expect(st.grays[i][1]).toBeGreaterThan(st.grays[i - 1][1] + 5);
  // лінійне значення 0.18·… : середньо-сірий 0.25 → ~137 у sRGB (допуск на базову експозицію 0)
  expect(Math.abs(st.grays[3][1] - 137)).toBeLessThan(12);
  // кольорові плашки: червоний, зелений, синій домінують у своєму каналі
  const [red, green, blue] = st.cols;
  expect(red[0]).toBeGreaterThan(red[1] + 60); expect(red[0]).toBeGreaterThan(red[2] + 60);
  expect(green[1]).toBeGreaterThan(green[0] + 40); expect(green[1]).toBeGreaterThan(green[2] + 40);
  expect(blue[2]).toBeGreaterThan(blue[0] + 60); expect(blue[2]).toBeGreaterThan(blue[1] + 40);
  await page.screenshot({ path: 'tests/out/raw.png' });

  // експорт повного розміру (повне декодування в окремому Worker)
  await page.evaluate(() => { (navigator as any).canShare = () => true; (navigator as any).share = async (d: any) => { (window as any).__file = d.files[0]; }; });
  await page.getByLabel('Експорт').click();
  const sh = page.locator('.sheetbg:not(.closing) .sheet').last();
  await sh.locator('.row', { hasText: 'Формат' }).locator('button', { hasText: 'JPEG' }).click();
  await sh.locator('.row', { hasText: 'Розмір' }).first().locator('button', { hasText: 'Оригінал' }).click();
  await sh.getByPlaceholder('Текст водяного знака').fill('');
  await sh.getByText('Підготувати файл').click();
  await expect(page.getByTestId('save-photos')).toBeVisible({ timeout: 120000 });
  await page.getByTestId('save-photos').click();
  await page.waitForFunction(() => (window as any).__file);
  const f = await page.evaluate(async () => { const f: File = (window as any).__file; const bm = await createImageBitmap(f); return { name: f.name, w: bm.width, h: bm.height }; });
  console.log(JSON.stringify(f));
  expect(f.w).toBe(600); expect(f.h).toBe(400); expect(f.name).toMatch(/synthetic-proyavka\.jpg$/);
});
