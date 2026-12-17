import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');
const rec = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).app.editor.recipe)));
const names = (page: Page) => page.locator('.grid .cell').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
const chip = (page: Page, t: string) => page.locator('.chip', { hasText: t }).first();

async function setNum(page: Page, label: string, v: string) {
  const sl = page.locator(`.sl[data-label="${label}"]`).first();
  await sl.locator('.val').click(); await sl.locator('input').fill(v); await sl.locator('input').press('Enter');
}
async function prompt(page: Page, v: string) {
  const inp = page.locator('.sheetbg:not(.closing) .sheet input').last(); await inp.fill(v); await inp.press('Enter');
}
async function openCell(page: Page, n: string) {
  await page.locator(`.cell[aria-label="${n}"]`).click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(300);
}
async function selectCells(page: Page, ns: string[]) {
  await page.getByTestId('select').click();
  for (const n of ns) await page.locator(`.cell[aria-label="${n}"]`).click();
}
async function batch(page: Page, action: string) {
  await page.getByTestId('batch-actions').click();
  await page.locator('.sheetbg:not(.closing) .sheet .li', { hasText: action }).first().click();
}

test('бібліотека: оцінки, прапорці, фільтри, сортування, альбоми, версії, пакетний експорт', async ({ page }) => {
  test.setTimeout(240000);
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(['landscape.jpg', 'portrait.jpg', 'night.jpg'].map((f) => path.join(FIX, f)));
  await expect(page.locator('.grid .cell')).toHaveCount(3, { timeout: 60000 });

  // оцінка і прапорець у редакторі
  await openCell(page, 'landscape.jpg');
  await page.getByLabel('Меню').click(); await page.getByLabel('Оцінка 5').click();
  await page.getByLabel('Меню').click(); await page.locator('.sheetbg:not(.closing) .sheet .seg button', { hasText: 'Позначено' }).click();
  await page.getByLabel('До бібліотеки').click();
  await expect(page.locator('.cell[aria-label="landscape.jpg"] .badges')).toContainText('★★★★★');

  // пакетна оцінка й відхилення
  await selectCells(page, ['portrait.jpg', 'night.jpg']);
  await batch(page, 'Оцінка…'); await page.locator('.sheetbg:not(.closing) .sheet .li', { hasText: /^★★★$/ }).click();
  await expect(page.locator('.toast', { hasText: 'Готово' })).toBeVisible();
  await batch(page, 'Відхилити');
  await page.locator('.top .txtbtn', { hasText: 'Скасувати' }).click();

  // фільтри
  await chip(page, '★ 5').click(); expect(await names(page)).toEqual(['landscape.jpg']);
  await chip(page, '★ 3+').click(); expect((await names(page)).length).toBe(3);
  await chip(page, 'Позначені').click(); expect(await names(page)).toEqual(['landscape.jpg']);
  await chip(page, 'Відхилені').click(); expect((await names(page)).sort()).toEqual(['night.jpg', 'portrait.jpg']);
  await chip(page, 'Усі').click();

  // сортування
  await page.getByLabel('Сортування').selectOption('name');
  expect(await names(page)).toEqual(['landscape.jpg', 'night.jpg', 'portrait.jpg']);
  await page.getByLabel('Сортування').selectOption('rating');
  expect((await names(page))[0]).toBe('landscape.jpg');

  // альбом: створити, додати 2 фото, фільтр, перейменувати
  await page.getByLabel('Меню').click(); await page.locator('.sheetbg:not(.closing) .sheet .li', { hasText: 'Новий альбом' }).click();
  await prompt(page, 'Подорож');
  await selectCells(page, ['landscape.jpg', 'portrait.jpg']);
  await batch(page, 'Додати в альбом…'); await page.locator('.sheetbg:not(.closing) .sheet .li', { hasText: 'Подорож' }).click();
  await expect(page.locator('.toast', { hasText: 'Готово' })).toBeVisible();
  await page.locator('.top .txtbtn', { hasText: 'Скасувати' }).click();
  await chip(page, '▣ Подорож').click();
  expect((await names(page)).sort()).toEqual(['landscape.jpg', 'portrait.jpg']);
  await page.getByLabel('Меню').click(); await page.locator('.sheetbg:not(.closing) .sheet .li', { hasText: 'Керувати альбомами' }).click();
  await page.locator('.sheetbg:not(.closing) .sheet .txtbtn', { hasText: 'Назва' }).click(); await prompt(page, 'Карпати');
  await expect(chip(page, '▣ Карпати')).toBeVisible();

  // після перезапуску все збережено
  await page.reload();
  await page.waitForFunction(() => (window as any).app);
  await expect(page.locator('.grid .cell')).toHaveCount(3, { timeout: 30000 });
  await chip(page, '▣ Карпати').click();
  expect((await names(page)).sort()).toEqual(['landscape.jpg', 'portrait.jpg']);
  await chip(page, 'Відхилені').click(); expect((await names(page)).sort()).toEqual(['night.jpg', 'portrait.jpg']);
  await chip(page, 'Усі').click();

  // версії
  await openCell(page, 'portrait.jpg');
  await setNum(page, 'Експозиція', '1');
  await page.getByLabel('Меню').click(); await page.locator('.sheetbg:not(.closing) .sheet .li', { hasText: 'Версії фото' }).click();
  await page.getByTestId('version-save').click(); await prompt(page, 'Світла');
  await expect(page.locator('.toast', { hasText: 'Версію збережено' })).toBeVisible();
  await setNum(page, 'Експозиція', '-1');
  await page.getByLabel('Меню').click(); await page.locator('.sheetbg:not(.closing) .sheet .li', { hasText: 'Версії фото' }).click();
  await expect(page.locator('.sheetbg:not(.closing) .sheet .li', { hasText: 'Світла' })).toBeVisible();
  await page.locator('.sheetbg:not(.closing) .sheet .li', { hasText: 'Світла' }).locator('.txtbtn', { hasText: 'Відкрити' }).click();
  expect((await rec(page)).exposure).toBe(1);
  await page.getByLabel('До бібліотеки').click();
  await expect(page.locator('.cell[aria-label="portrait.jpg"] .badges')).toContainText('●');

  // пакетний експорт трьох фото
  await page.evaluate(() => {
    (navigator as any).canShare = () => true;
    (navigator as any).share = async (d: any) => { (window as any).__sharedFiles = d.files.map((f: File) => ({ name: f.name, size: f.size, type: f.type })); };
  });
  await page.getByTestId('select').click();
  await page.locator('.top .txtbtn', { hasText: 'Усі' }).click();
  await batch(page, 'Експортувати…');
  await page.locator('.sheetbg:not(.closing) .sheet .txtbtn', { hasText: 'Підготувати файли' }).click();
  await expect(page.getByTestId('save-photos')).toBeVisible({ timeout: 120000 });
  await expect(page.locator('.sheetbg:not(.closing) .sheet .report').last()).toContainText('Готово: 3 файлів');
  await page.getByTestId('save-photos').click();
  await page.waitForFunction(() => (window as any).__sharedFiles);
  const files = await page.evaluate(() => (window as any).__sharedFiles);
  console.log(JSON.stringify(files));
  expect(files.length).toBe(3);
  for (const f of files) { expect(f.size).toBeGreaterThan(5000); expect(f.type).toMatch(/image\/(jpeg|png)/); }
});
