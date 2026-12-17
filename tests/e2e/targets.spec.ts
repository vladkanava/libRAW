import { test, expect } from '@playwright/test';
import path from 'node:path';
// Усі кнопки, вкладки й поля — не менше 44×44 pt на кожному екрані.
test('цілі дотику ≥ 44 pt у бібліотеці й на всіх вкладках', async ({ page }) => {
  await page.goto('./');
  const fc = page.waitForEvent('filechooser'); await page.getByTestId('import').click(); (await fc).setFiles([path.resolve('tests/fixtures/portrait.jpg')]);
  await expect(page.locator('.cell')).toHaveCount(1);
  const small = async (where: string) => expect(await page.evaluate(() => [...document.querySelectorAll('button, select, input, [role=tab]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.height < 43.5 || r.width < 43.5); }).map((e) => `${e.className}|${(e.textContent || e.getAttribute('aria-label') || '').slice(0, 14)}|${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`)), where).toEqual([]);
  await small('lib');
  await page.locator('.cell').first().click(); await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  for (const t of ['presets', 'light', 'color', 'heal', 'masks', 'crop', 'curves', 'effects', 'detail', 'geometry', 'mixer', 'grading']) { await page.locator(`.tab[data-tool="${t}"]`).click(); if (t === 'presets') await expect(page.locator('.pcell .nm').first()).toBeVisible(); await small(t); }
});
