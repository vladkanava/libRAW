import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
const FIX = path.resolve('tests/fixtures');

async function importPhoto(page: Page, file: string) {
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  await (await fc).setFiles(path.join(FIX, file));
}
async function openCell(page: Page, name: string) {
  await page.locator(`.cell[aria-label="${name}"]`).click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForFunction(() => (window as any).app.editor?.ready);
}
const mockShare = (page: Page) => page.evaluate(() => {
  (navigator as any).canShare = () => true;
  (navigator as any).share = async (d: any) => { const f = d.files[0]; (window as any).__shared = { name: f.name, type: f.type, text: f.type.includes('json') ? await f.text() : null, size: f.size }; };
});

// «усі параметри» фото А
const SET_ALL = () => {
  const R = (window as any).__px.R;
  const r = R.defaultRecipe();
  Object.assign(r, { exposure: 0.62, contrast: 18, highlights: -33, shadows: 27, whites: 9, blacks: -11, temp: 13, tint: -7, vibrance: 21, saturation: -9, texture: 14, clarity: 16, dehaze: 7, bw: false });
  r.curve.rgb = [[0, 0.05], [0.5, 0.55], [1, 0.97]]; r.curve.r = [[0, 0], [0.5, 0.52], [1, 1]];
  r.pcurve = { highlights: -10, lights: 5, darks: -4, shadows: 8, s1: 0.25, s2: 0.5, s3: 0.75 };
  r.hsl.h[0] = 12; r.hsl.s[5] = -20; r.hsl.l[3] = 15; r.bwMix[2] = 30;
  r.grade.shadows = { h: 210, s: 25, l: -4 }; r.grade.highlights = { h: 40, s: 15, l: 3 }; r.grade.blending = 65; r.grade.balance = 12;
  r.vignette = { amount: -22, midpoint: 45, roundness: 5, feather: 60, highlights: 10 };
  r.grain = { amount: 18, size: 30, roughness: 55 };
  r.sharpen = { amount: 55, radius: 1.3, detail: 35, masking: 20 };
  r.nr = { luma: 12, lumaDetail: 48, lumaContrast: 6, color: 28, colorDetail: 44, colorSmooth: 58 };
  r.calibration = { shadowTint: 4, redHue: 6, redSat: -5, greenHue: -3, greenSat: 4, blueHue: 2, blueSat: 9 };
  r.optics.defringePurple = 10;
  r.masks = [{ id: 'm1', name: 'Небо', amount: 80, invert: false, comps: [{ id: 'c1', type: 'linear', mode: 'add', invert: false, x0: 0.5, y0: 0, x1: 0.5, y1: 0.5 }], adj: { ...R.defaultLocal(), exposure: -0.4, saturation: 15 } }];
  r.bw = true; r.pointColor = [{ L: 0.6, C: 0.12, h: 1.1, hueShift: 8, satShift: -12, lumShift: 5, range: 40 }];
  r.lensBlur = { amount: 35, focus: 30, range: 25 };
  r.crop = { cx: 0.5, cy: 0.5, cw: 0.7, ch: 0.7, angle: 3, aspect: 'free' };
  r.geometry.vertical = 12;
  (window as any).app.editor.setRecipe(r, 'test');
  return JSON.parse(JSON.stringify((window as any).app.editor.recipe));
};

const COMPARE_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temp', 'tint', 'vibrance', 'saturation', 'texture', 'clarity', 'dehaze', 'curve', 'pcurve', 'hsl', 'bwMix', 'grade', 'vignette', 'grain', 'sharpen', 'nr', 'calibration', 'optics', 'profile', 'bw', 'pointColor', 'lensBlur'];

function compare(a: any, b: any) {
  for (const k of COMPARE_KEYS) expect(b[k], k).toEqual(a[k]);
  expect(b.masks.length).toBe(1);
  expect(b.masks[0].adj).toEqual(a.masks[0].adj);
  expect(b.masks[0].comps[0]).toMatchObject({ type: 'linear', x0: 0.5, y1: 0.5 });
  expect(b.crop.cw).toBe(1); // кадрування не переноситься
  expect(b.geometry.vertical).toBe(0);
}

test('пресет: А → зберегти → перезапуск → Б іншого розміру/орієнтації; експорт і повторний імпорт; копіювання', async ({ page }) => {
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto('./');
  await importPhoto(page, 'landscape.jpg');
  await importPhoto(page, 'portrait.jpg');
  await expect(page.locator('.cell')).toHaveCount(2);
  await openCell(page, 'landscape.jpg');
  const A = await page.evaluate(SET_ALL);
  await page.locator('.tab[data-tool="presets"]').click();
  await page.getByText('Зберегти пресет').first().click();
  await page.getByLabel('Назва пресета').fill('Мій тест');
  await page.getByTestId('save-preset-ok').click();
  await expect(page.getByText('Пресет «Мій тест» збережено')).toBeVisible();
  // копіювання налаштувань
  await page.getByLabel('Меню').click();
  await page.getByTestId('menu-copy').click();
  await page.getByTestId('copy-ok').click();
  await page.waitForTimeout(800);
  // перезапуск
  await page.reload();
  await page.waitForFunction(() => (window as any).app);
  if (await page.locator('.editor').count()) await page.getByLabel('До бібліотеки').click();
  await openCell(page, 'portrait.jpg');
  await page.locator('.tab[data-tool="presets"]').click();
  await page.locator('.chip', { hasText: 'Мої' }).click();
  const cell = page.locator('.pcell[data-preset="Мій тест"]');
  await expect(cell).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'tests/out/presets-panel.png' });
  await cell.locator('button').first().click();
  await page.waitForTimeout(500);
  const B = await page.evaluate(() => JSON.parse(JSON.stringify((window as any).app.editor.recipe)));
  compare(A, B);
  // сила 50 % через ручне введення
  const s = page.locator('.sl', { hasText: 'Сила: Мій тест' });
  await s.locator('.val').click(); await s.locator('input').fill('50'); await s.locator('input').press('Enter');
  const half = await page.evaluate(() => (window as any).app.editor.recipe.exposure);
  expect(half).toBeCloseTo(A.exposure / 2, 5);
  await s.locator('.val').click(); await s.locator('input').fill('200'); await s.locator('input').press('Enter');
  expect(await page.evaluate(() => (window as any).app.editor.recipe.contrast)).toBeCloseTo(36, 5);
  await page.screenshot({ path: 'tests/out/presets-200.png' });
  // скасування одним дотиком
  await page.getByTestId('preset-cancel').click();
  expect(await page.evaluate(() => (window as any).app.editor.recipe.exposure)).toBe(0);
  // вставка скопійованих налаштувань
  await page.getByLabel('Меню').click();
  await page.getByTestId('menu-paste').click();
  const P = await page.evaluate(() => JSON.parse(JSON.stringify((window as any).app.editor.recipe)));
  compare(A, P);
  // експорт пресета → видалення → повторний імпорт
  await mockShare(page);
  await page.locator('.pcell[data-preset="Мій тест"] .nm').click();
  await page.getByText('Поділитися пресетом').click();
  await page.getByTestId('share-presets').click();
  await page.waitForFunction(() => (window as any).__shared);
  const shared = await page.evaluate(() => (window as any).__shared);
  expect(shared.name).toMatch(/\.proyavka\.json$/);
  fs.mkdirSync('tests/out', { recursive: true });
  fs.writeFileSync('tests/out/exported.proyavka.json', shared.text);
  await page.locator('.pcell[data-preset="Мій тест"] .nm').click();
  await page.getByText('Видалити', { exact: true }).click();
  await page.locator('.sheetbg:not(.closing) .sheet .txtbtn.primary', { hasText: 'Видалити' }).click();
  await expect(page.locator('.pcell[data-preset="Мій тест"]')).toHaveCount(0);
  await page.getByLabel('До бібліотеки').click();
  await page.locator('.ib[aria-label="Меню"]').click();
  const fc = page.waitForEvent('filechooser');
  await page.getByText('Імпортувати пресети').click();
  const chooser = await fc;
  expect(await chooser.element().getAttribute('accept')).toBeNull(); // iOS не блокує .xmp/.cube
  await chooser.setFiles(['tests/out/exported.proyavka.json', path.join(FIX, 'presets/all-fields.xmp'), path.join(FIX, 'presets/all-fields.dng'), path.join(FIX, 'presets/with-settings.jpg'), path.join(FIX, 'presets/warm.cube'), path.join(FIX, 'presets/pack.zip')]);
  await expect(page.getByText(/Імпортовано пресетів: 8/)).toBeVisible();
  await expect(page.getByText('Не підтримується').first()).toBeVisible();
  await page.screenshot({ path: 'tests/out/import-report.png' });
  await page.getByText('Добре').click();
  // застосувати повторно імпортований до Б
  await openCell(page, 'portrait.jpg');
  await page.evaluate(() => (window as any).app.editor.setRecipe((window as any).__px.R.defaultRecipe(), 'reset'));
  await page.locator('.tab[data-tool="presets"]').click();
  await page.locator('.chip', { hasText: 'Мої' }).click();
  await page.locator('.pcell[data-preset="Мій тест"] button').first().click();
  await page.waitForTimeout(300);
  const B2 = await page.evaluate(() => JSON.parse(JSON.stringify((window as any).app.editor.recipe)));
  compare(A, B2);
  // LUT-пресет
  await page.locator('.chip', { hasText: 'Імпорт' }).click();
  await page.locator('.pcell[data-preset="Теплий тест"] button').first().click();
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => (window as any).app.editor.recipe.lut?.name)).toBe('Теплий тест');
  expect(await page.evaluate(() => (window as any).app.editor.ren.lutKey)).toBe(await page.evaluate(() => (window as any).app.editor.recipe.lut.id));
  await page.screenshot({ path: 'tests/out/lut.png' });
});

test('пакетне застосування пресета до кількох фото', async ({ page }) => {
  await page.goto('./');
  await importPhoto(page, 'night.jpg');
  await importPhoto(page, 'backlit.jpg');
  await page.getByTestId('select').click();
  await page.locator('.cell[aria-label="night.jpg"]').click();
  await page.locator('.cell[aria-label="backlit.jpg"]').click();
  await page.getByTestId('batch-actions').click();
  await page.getByText('Застосувати пресет…').click();
  await page.locator('.sheetbg:not(.closing) .sheet .li', { hasText: 'Ч/б класичний' }).click();
  await expect(page.getByText(/пресет «Ч\/б класичний»: 2 фото/)).toBeVisible({ timeout: 60000 });
  const bw = await page.evaluate(() => (window as any).app.photos.filter((p: any) => ['night.jpg', 'backlit.jpg'].includes(p.name)).map((p: any) => p.recipe.bw));
  expect(bw).toEqual([true, true]);
  await page.screenshot({ path: 'tests/out/batch.png' });
});

test('керування пресетами: папки, перейменування, вибране, оновлення, переміщення, видалення', async ({ page }) => {
  await page.goto('./');
  await importPhoto(page, 'landscape.jpg');
  await openCell(page, 'landscape.jpg');
  await page.locator('.tab[data-tool="presets"]').click();
  const save = async (name: string, folder: string, exposure: number) => {
    await page.evaluate((e) => { const ed = (window as any).app.editor; ed.setRecipe({ ...ed.recipe, exposure: e }, 'test'); }, exposure);
    await page.getByRole('button', { name: 'Зберегти пресет' }).click();
    await page.getByLabel('Назва пресета').fill(name);
    await page.getByLabel('Папка').fill(folder);
    await page.getByTestId('save-preset-ok').click();
    await expect(page.locator(`.pcell[data-preset="${name}"]`)).toHaveCount(1);
  };
  await save('Теплий', 'Літо', 0.3);
  await save('Холодний', 'Зима', -0.3);
  const manage = async (name: string, action: string) => {
    await page.locator(`.pcell[data-preset="${name}"] .nm`).click();
    await page.locator('.sheetbg:not(.closing) .sheet .li', { hasText: action }).click();
  };
  const prompt = async (v: string) => { const inp = page.locator('.sheetbg:not(.closing) .sheet input'); await inp.fill(v); await page.locator('.sheetbg:not(.closing) .sheet').getByRole('button', { name: 'Готово' }).click(); };
  // папки як фільтри
  await page.locator('.chips .chip', { hasText: 'Літо' }).click();
  await expect(page.locator('.pcell[data-preset="Теплий"]')).toBeVisible();
  await expect(page.locator('.pcell[data-preset="Холодний"]')).toHaveCount(0);
  // перейменування
  await manage('Теплий', 'Перейменувати'); await prompt('Теплий вечір');
  await expect(page.locator('.pcell[data-preset="Теплий вечір"]')).toBeVisible();
  // вибране
  await manage('Теплий вечір', 'Додати у вибране');
  await page.locator('.chips .chip', { hasText: 'Вибране' }).click();
  await expect(page.locator('.pcell[data-preset="Теплий вечір"] .nm')).toContainText('★ Теплий вечір');
  await expect(page.locator('.pcell[data-preset="Холодний"]')).toHaveCount(0);
  // переміщення в іншу папку
  await page.locator('.chips .chip', { hasText: 'Усі' }).first().click();
  await manage('Холодний', 'Перемістити в папку'); await prompt('Літо');
  await page.locator('.chips .chip', { hasText: 'Літо' }).click();
  await expect(page.locator('.pcell[data-preset="Холодний"]')).toBeVisible();
  // оновлення поточними налаштуваннями
  await page.evaluate(() => { const ed = (window as any).app.editor; ed.setRecipe({ ...ed.recipe, exposure: 1.1 }, 'test'); });
  await manage('Холодний', 'Оновити поточними налаштуваннями');
  await expect(page.getByLabel('Назва пресета')).toHaveValue('Холодний');
  await page.getByTestId('save-preset-ok').click();
  await page.evaluate(() => { const ed = (window as any).app.editor; ed.setRecipe({ ...ed.recipe, exposure: 0 }, 'test'); });
  await page.getByRole('button', { name: 'Застосувати Холодний' }).click();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).app.editor.recipe.exposure)).toBeCloseTo(1.1, 5);
  // збереження після перезапуску (застосунок повертається у редактор останнього фото)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // нічого не ламає у видимому стані
  await page.waitForTimeout(800);
  await page.reload();
  await page.waitForFunction(() => (window as any).app?.editor?.ready || !!document.querySelector('.cell'));
  if (await page.locator('.cell[aria-label="landscape.jpg"]').count()) await openCell(page, 'landscape.jpg');
  await page.waitForFunction(() => (window as any).app.editor?.ready);
  expect(await page.evaluate(() => (window as any).app.editor.recipe.exposure)).toBeCloseTo(1.1, 5);
  await page.locator('.tab[data-tool="presets"]').click();
  await page.locator('.chips .chip', { hasText: 'Усі' }).first().click();
  await expect(page.locator('.pcell[data-preset="Теплий вечір"] .nm')).toContainText('★');
  const st = await page.evaluate(async () => {
    const all: any[] = await new Promise((res) => { const r = indexedDB.open('proyavka'); r.onsuccess = () => { const db = r.result; const names = [...db.objectStoreNames]; const s = names.find((n) => n.includes('preset'))!; const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => res(q.result); }; });
    return all.filter((p) => !p.builtin).map((p) => ({ name: p.name, folder: p.folder, fav: p.favorite, exp: p.data.exposure }));
  });
  console.log(JSON.stringify(st));
  expect(st).toEqual(expect.arrayContaining([{ name: 'Теплий вечір', folder: 'Літо', fav: true, exp: 0.3 }, { name: 'Холодний', folder: 'Літо', fav: false, exp: 1.1 }]));
  // видалення з підтвердженням
  await manage('Холодний', 'Видалити');
  await page.locator('.sheetbg:not(.closing) .sheet').getByRole('button', { name: 'Видалити' }).click();
  await expect(page.locator('.pcell[data-preset="Холодний"]')).toHaveCount(0);
});
