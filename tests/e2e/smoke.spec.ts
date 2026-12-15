import { test, expect } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

test('імпорт → експозиція → експорт', async ({ page }) => {
  const logs: string[] = [];
  page.on('console', (m) => logs.push(m.type() + ': ' + m.text()));
  page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
  await page.goto('./');
  await expect(page.getByText('Тут поки порожньо')).toBeVisible();
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, 'landscape.jpg'));
  await expect(page.locator('.cell')).toHaveCount(1);
  await page.screenshot({ path: 'tests/out/lib.png' });
  await page.locator('.cell').first().click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'tests/out/editor.png' });
  // змінити експозицію введенням числа
  const sl = page.locator('.sl[data-label="Експозиція"]');
  await sl.locator('.val').click();
  await sl.locator('input').fill('1');
  await sl.locator('input').press('Enter');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'tests/out/editor-exp.png' });
  // експорт
  await page.evaluate(() => { (navigator as any).canShare = () => true; (navigator as any).share = async (d: any) => { (window as any).__shared = { name: d.files[0].name, size: d.files[0].size, type: d.files[0].type }; }; });
  await page.getByLabel('Експорт').click();
  await page.getByText('Підготувати файл').click();
  await expect(page.getByTestId('save-photos')).toBeVisible({ timeout: 120000 });
  await page.screenshot({ path: 'tests/out/export.png' });
  await page.getByTestId('save-photos').click();
  await page.waitForFunction(() => (window as any).__shared);
  const shared = await page.evaluate(() => (window as any).__shared);
  console.log(shared);
  expect(shared.type).toBe('image/jpeg');
  expect(shared.size).toBeGreaterThan(10000);
  console.log(logs.filter((l) => /error/i.test(l)).join('\n'));
});
