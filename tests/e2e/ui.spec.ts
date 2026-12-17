import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

async function importFile(page: Page, file: string) {
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, file));
  await expect(page.locator(`.cell[aria-label="${file}"]`)).toBeVisible({ timeout: 60000 });
}
async function openPhoto(page: Page, file: string) {
  await page.locator(`.cell[aria-label="${file}"]`).click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(300);
}
const rec = (page: Page) => page.evaluate(() => (window as any).app.editor.recipe);
/** Латинські слова у видимому тексті, крім назв форматів і стандартів. */
const ALLOWED = new Set(['JPEG', 'JPG', 'PNG', 'TIFF', 'HEIC', 'HEIF', 'RAW', 'DNG', 'AI', 'ICC', 'P3', 'sRGB', 'Display', 'LUT', 'XMP', 'EV', 'ISO', 'RGB', 'HSL', 'CR2', 'CR3', 'NEF', 'ARW', 'cube', 'zip', 'json', 'px', 'Мп', 'B', 'Ч']);
async function latinWords(page: Page) {
  const txt = await page.evaluate(() => document.body.innerText);
  return [...new Set((txt.match(/[A-Za-z][A-Za-z0-9]+/g) ?? []).filter((w) => !ALLOWED.has(w)))];
}
async function neutral(page: Page, sel: string) {
  return page.evaluate((sel) => {
    const els = [...document.querySelectorAll(sel)] as HTMLElement[];
    return els.map((e) => getComputedStyle(e).backgroundColor);
  }, sel);
}

test('порожні стани, помилка імпорту, завантаження; інтерфейс українською, нейтральне тло', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.empty')).toContainText('Тут поки порожньо');
  await page.screenshot({ path: 'tests/out/ui-empty.png' });
  // пошкоджений файл: зрозуміла помилка, застосунок працює далі
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles([{ name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('це не JPEG, а просто текст '.repeat(40)) }]);
  await expect(page.locator('.toast')).toContainText('Помилки', { timeout: 30000 });
  await expect(page.locator('.toast')).toContainText('broken.jpg: не вдалося прочитати — файл пошкоджений');
  await page.screenshot({ path: 'tests/out/ui-error.png' });
  await expect(page.locator('.cell')).toHaveCount(0);
  await importFile(page, 'landscape.jpg');
  // фільтр без збігів — інший порожній стан
  await page.getByRole('button', { name: '★ 5' }).click();
  await expect(page.locator('.empty')).toContainText('Нічого не знайдено');
  await page.screenshot({ path: 'tests/out/ui-nomatch.png' });
  await page.getByRole('button', { name: 'Усі' }).click();
  // відкриття: показується повідомлення завантаження
  const seen = page.waitForFunction(() => { const m = document.querySelector('.msg'); return !!m && !m.classList.contains('hidden') && (m.textContent ?? '').length > 0; }, null, { timeout: 10000, polling: 'raf' });
  await page.locator('.cell[aria-label="landscape.jpg"]').click();
  await seen;
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });

  // тло: нейтральний сірий (R=G=B) у верхній панелі, док, вкладки, сторінка
  const bgs = [...await neutral(page, 'body'), ...await neutral(page, '.top'), ...await neutral(page, '.dock'), ...await neutral(page, '.stage')];
  console.log('backgrounds', JSON.stringify(bgs));
  for (const c of bgs) {
    const m = c.match(/\d+(\.\d+)?/g)!.map(Number);
    if (m.length >= 4 && m[3] === 0) continue; // прозорий
    expect(Math.max(m[0], m[1], m[2]) - Math.min(m[0], m[1], m[2])).toBeLessThanOrEqual(2);
    expect(m[0]).toBeLessThan(60); // темний
  }
  // фото вгорі, інструменти внизу
  const stage = (await page.locator('.stage').boundingBox())!, tabs = (await page.locator('.tabs').boundingBox())!;
  expect(stage.y).toBeLessThan(tabs.y);
  expect(tabs.y + tabs.height).toBeLessThanOrEqual(956 + 1);
  // увесь видимий текст кожної панелі — українською
  const tools = await page.locator('.tab').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tool));
  const bad: Record<string, string[]> = {};
  for (const t of tools) {
    const el = page.locator(`.tab[data-tool="${t}"]`); await el.scrollIntoViewIfNeeded(); await el.click(); await page.waitForTimeout(150);
    const w = await latinWords(page); if (w.length) bad[t!] = w;
  }
  await page.locator('.top button').last().click(); await page.waitForTimeout(200);
  const menuWords = await latinWords(page); if (menuWords.length) bad.menu = menuWords;
  console.log('tools', tools.join(','), 'latin', JSON.stringify(bad));
  expect(bad).toEqual({});
});

test('повзунки: повільний рух точніший, подвійний дотик скидає, ручне введення', async ({ page }) => {
  await page.goto('./');
  await importFile(page, 'landscape.jpg');
  await openPhoto(page, 'landscape.jpg');
  const sl = page.locator('.panel .sl[data-label="Контраст"]');
  const tr = sl.locator('.tr');
  const b = (await tr.boundingBox())!;
  const cy = b.y + b.height / 2;
  // швидкий рух на 60 px
  await page.mouse.move(b.x + b.width / 2, cy); await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 60, cy, { steps: 2 }); await page.mouse.up();
  await page.waitForTimeout(400);
  const fast = (await rec(page)).contrast;
  // повільний рух на ті самі 60 px (кроки по 3 px кожні 60 мс)
  await page.mouse.move(b.x + b.width / 2, cy); await page.mouse.down();
  for (let i = 1; i <= 20; i++) { await page.mouse.move(b.x + b.width / 2 + i * 3, cy); await page.waitForTimeout(60); }
  await page.mouse.up(); await page.waitForTimeout(400);
  const slow = (await rec(page)).contrast - fast;
  console.log('fast', fast, 'slow', slow);
  expect(fast).toBeGreaterThan(10);
  expect(slow).toBeGreaterThan(0);
  expect(slow).toBeLessThan(fast * 0.4);
  // подвійний дотик — скидання до 0
  await tr.dblclick({ position: { x: b.width * 0.9, y: b.height / 2 } });
  await page.waitForTimeout(500);
  expect((await rec(page)).contrast).toBe(0);
  // ручне введення (кома як роздільник)
  await page.locator('.panel .sl[data-label="Експозиція"] .val').click();
  await page.locator('.panel .sl[data-label="Експозиція"] input').fill('1,25');
  await page.locator('.panel .sl[data-label="Експозиція"] input').press('Enter');
  expect((await rec(page)).exposure).toBe(1.25);
  await expect(page.locator('.panel .sl[data-label="Експозиція"] .val')).toHaveText('+1.25');
});

test('масштаб двома пальцями й подвійний дотик по фото', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'багатодотикові події — лише через CDP Chromium');
  await page.goto('./');
  await importFile(page, 'landscape.jpg');
  await openPhoto(page, 'landscape.jpg');
  const c = (await page.locator('.stage canvas').first().boundingBox())!;
  const cx = c.x + c.width / 2, cy = c.y + c.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, pts: [number, number][]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  await touch('touchStart', [[cx - 30, cy], [cx + 30, cy]]);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', [[cx - 30 - i * 9, cy], [cx + 30 + i * 9, cy]]); await page.waitForTimeout(30); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
  const z = await page.evaluate(() => (window as any).app.editor.view.zoom);
  console.log('pinch zoom', z);
  expect(z).toBeGreaterThan(2.2);
  await page.screenshot({ path: 'tests/out/ui-pinch.png' });
  // рендер при масштабі показує частину кадру з повною деталізацією
  const lp = await page.evaluate(() => (window as any).app.editor.ren.lastPreview);
  expect(lp.fullW).toBeGreaterThan(c.width * 3 * 2); // ширше за канву
  // подвійний дотик — повернення до «вмістити»
  await page.touchscreen.tap(cx, cy); await page.waitForTimeout(80); await page.touchscreen.tap(cx, cy);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (window as any).app.editor.view.zoom)).toBe(1);
});

test('safe area (виріз і індикатор) у портреті й альбомній орієнтації', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'емуляція вирізу — лише через CDP Chromium');
  const cdp = await page.context().newCDPSession(page);
  let emulated = true;
  try { await cdp.send('Emulation.setSafeAreaInsetsOverride' as any, { insets: { top: 62, bottom: 34, left: 0, right: 0 } }); } catch { emulated = false; }
  await page.goto('./');
  await importFile(page, 'landscape.jpg');
  await openPhoto(page, 'landscape.jpg');
  const pad = () => page.evaluate(() => ({
    top: parseFloat(getComputedStyle(document.querySelector('.top')!).paddingTop),
    // вкладки — плаваюча капсула: відступ від низу екрана (над індикатором «додому»)
    tabsBottom: innerHeight - document.querySelector('.tabs')!.getBoundingClientRect().bottom,
    tabsLeft: parseFloat(getComputedStyle(document.querySelector('.tabs')!).paddingLeft),
  }));
  const p = await pad();
  console.log('emulated', emulated, 'portrait padding', JSON.stringify(p));
  expect(emulated).toBe(true);
  expect(p.top).toBeGreaterThanOrEqual(62);
  expect(p.tabsBottom).toBeGreaterThanOrEqual(34);
  await page.screenshot({ path: 'tests/out/ui-safe-portrait.png' });
  // альбомна: виріз зліва, індикатор знизу
  await page.setViewportSize({ width: 956, height: 440 });
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as any, { insets: { top: 0, bottom: 21, left: 62, right: 62 } });
  await page.waitForTimeout(600);
  const geo = await page.evaluate(() => {
    const r = (s: string) => { const b = document.querySelector(s)!.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
    return { stage: r('.stage'), dock: r('.dock'), top: r('.top'), padTopL: parseFloat(getComputedStyle(document.querySelector('.top')!).paddingLeft), padDockR: parseFloat(getComputedStyle(document.querySelector('.dock')!).paddingRight) + parseFloat(getComputedStyle(document.querySelector('.panel')!).paddingRight) };
  });
  console.log('landscape', JSON.stringify(geo));
  expect(geo.dock.x).toBeGreaterThanOrEqual(geo.stage.x + geo.stage.w - 1); // фото ліворуч, інструменти праворуч
  expect(geo.stage.w).toBeGreaterThan(400);
  expect(geo.dock.x + geo.dock.w).toBeLessThanOrEqual(956 + 1);
  expect(geo.padTopL).toBeGreaterThanOrEqual(62);
  expect(geo.padDockR).toBeGreaterThanOrEqual(62);
  await page.screenshot({ path: 'tests/out/ui-safe-landscape.png' });
});

test('згортання застосунку одразу зберігає останню правку', async ({ page }) => {
  await page.goto('./');
  await importFile(page, 'landscape.jpg');
  await openPhoto(page, 'landscape.jpg');
  const saved = await page.evaluate(async () => {
    const ed = (window as any).app.editor; ed.setRecipe({ ...ed.recipe, exposure: 0.77 }, 'test');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 150)); // менше за затримку відкладеного збереження (600 мс)
    return new Promise<number>((res) => { const rq = indexedDB.open('proyavka'); rq.onsuccess = () => { const q = rq.result.transaction('photos').objectStore('photos').getAll(); q.onsuccess = () => res(q.result[0].recipe.exposure); }; });
  });
  expect(saved).toBe(0.77);
});
