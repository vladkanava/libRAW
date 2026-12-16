import { test, expect } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

test('RAW з непідтримуваним стисненням (JPEG XL): відкривається вбудований перегляд з повідомленням', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, 'jxl-preview.dng'));
  await expect(page.locator('.toast').last()).toContainText('лише вбудований 8-біт перегляд', { timeout: 60000 });
  await expect(page.locator('.cell')).toHaveCount(1);
  await page.locator('.cell').first().click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await expect(page.locator('.toast').last()).toContainText('вбудований 8-біт перегляд');
  const st = await page.evaluate(async () => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [w, h] = ren.outDims(ed.recipe);
    const px = ren.renderRegion(ed.recipe, w, h, { x: 0, y: 0, w, h }, null, { dither: false, outSRGB: true }, 'h');
    const at = (x: number, y: number) => { const i = (y * w + x) * 4; return [px[i], px[i + 1], px[i + 2]]; };
    // повне джерело для експорту теж через запасний шлях
    const f = await (window as any).__px.openFull(ed.blob, 'x.dng'); const r = { w: f.width, h: f.height, top: Array.from(f.read(100, 40, 1, 1)).slice(0, 3), bot: Array.from(f.read(100, 280, 1, 1)).slice(0, 3) }; f.close();
    return { full: ren.full, top: at(100, 40), bot: at(100, 280), f: r };
  });
  console.log(JSON.stringify(st));
  // Orientation=6 з DNG застосовано: ліва (червона) половина стала верхньою
  expect(st.full).toEqual({ w: 200, h: 320 });
  expect(st.top[0]).toBeGreaterThan(st.top[2] + 100);
  expect(st.bot[2]).toBeGreaterThan(st.bot[0] + 100);
  expect([st.f.w, st.f.h]).toEqual([200, 320]);
  expect(st.f.top[0]).toBeGreaterThan(st.f.top[2] + 100);
  expect(st.f.bot[2]).toBeGreaterThan(st.f.bot[0] + 100);
});
