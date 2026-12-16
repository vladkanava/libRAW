import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

/** Середня яскравість того, що реально показано на екрані (знімок елемента canvas). */
async function shown(page: Page) {
  const buf = await page.locator('.stage canvas').first().screenshot();
  return page.evaluate(async (b64) => {
    const bm = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
    const c = new OffscreenCanvas(bm.width, bm.height); const x = c.getContext('2d')!; x.drawImage(bm, 0, 0);
    const d = x.getImageData(0, 0, bm.width, bm.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    return s / (d.length / 4) / 3;
  }, buf.toString('base64'));
}

// Регресія: у WebKit після рендеру поза екраном (мініатюра, гістограма) канва показувала порожній або попередній кадр.
test('на екрані завжди поточний кадр (після відкриття, правки, мініатюри й гістограми)', async ({ page }) => {
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, 'landscape.jpg'));
  await expect(page.locator('.toast').last()).toHaveText('Імпортовано: 1', { timeout: 60000 });
  await page.locator('.cell').first().click({ timeout: 60000 });
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(800);
  const a = await shown(page);
  await page.evaluate(() => { const ed = (window as any).app.editor; const r = JSON.parse(JSON.stringify(ed.recipe)); r.exposure = 0.5; ed.setRecipe(r, 't'); });
  await page.waitForTimeout(1200); // рендер + гістограма + автозбереження з мініатюрою
  const b = await shown(page);
  await page.evaluate(() => { const ed = (window as any).app.editor; ed.ren.renderRegion(ed.recipe, 300, 200, { x: 0, y: 0, w: 300, h: 200 }, null, { outSRGB: true }, 'h'); });
  await page.waitForTimeout(300);
  const c = await shown(page);
  console.log('показано: відкрито', a.toFixed(1), 'після +0.5 EV', b.toFixed(1), 'після рендеру поза екраном', c.toFixed(1));
  expect(a).toBeGreaterThan(60); // не чорне (тло 33)
  expect(b).toBeGreaterThan(a + 6); // показано новий кадр, а не попередній
  expect(Math.abs(c - b)).toBeLessThan(1);
});
