import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const FIX = path.resolve('tests/fixtures');

const rec = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).app.editor.recipe)));

async function importFiles(page: Page, files: string[]) {
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(files);
}
async function openFirst(page: Page, name?: string) {
  await (name ? page.locator(`.cell[aria-label="${name}"]`) : page.locator('.cell').first()).click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 120000 });
  await page.waitForTimeout(600);
}
async function setNum(page: Page, label: string, v: string) {
  const sl = page.locator(`.sl[data-label="${label}"]`).first();
  await sl.locator('.val').click(); await sl.locator('input').fill(v); await sl.locator('input').press('Enter');
}
async function mockShare(page: Page) {
  await page.evaluate(() => {
    (navigator as any).canShare = () => true;
    (navigator as any).share = async (d: any) => {
      const f: File = d.files[0];
      (window as any).__shared = { name: f.name, size: f.size, type: f.type, bytes: Array.from(new Uint8Array(await f.slice(0, 2 << 20).arrayBuffer())) };
    };
  });
}
function jpegInfo(b: Buffer) {
  let i = 2; const out: { exif: boolean; icc: boolean; w: number; h: number } = { exif: false, icc: false, w: 0, h: 0 };
  while (i < b.length) {
    if (b[i] !== 0xff) break;
    const m = b[i + 1]; const len = b.readUInt16BE(i + 2);
    if (m === 0xe1 && b.subarray(i + 4, i + 8).toString() === 'Exif') out.exif = true;
    if (m === 0xe2 && b.subarray(i + 4, i + 15).toString() === 'ICC_PROFILE') out.icc = true;
    if (m >= 0xc0 && m <= 0xc2) { out.h = b.readUInt16BE(i + 5); out.w = b.readUInt16BE(i + 7); }
    if (m === 0xda) break;
    i += 2 + len;
  }
  return out;
}

test('гістограма, вибиті ділянки, до/після, скасування, історія, скидання', async ({ page }) => {
  const errs: string[] = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto('./');
  await importFiles(page, [path.join(FIX, 'backlit.jpg')]);
  await openFirst(page);
  // гістограма намальована (оновлюється через 150 мс після рендеру — чекаємо)
  await expect.poll(() => page.evaluate(() => {
    const c = document.querySelector('canvas.hist') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n;
  }), { timeout: 5000 }).toBeGreaterThan(500);
  // вибиті ділянки: експозиція +3 → червоні пікселі в рендері
  await setNum(page, 'Експозиція', '3');
  await page.getByRole('button', { name: 'Вибиті ділянки' }).click();
  await page.waitForTimeout(500);
  const clip = await page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [W, H] = ren.outDims(ed.recipe); const s = 300 / Math.max(W, H); const w = Math.round(W * s), h = Math.round(H * s);
    const a = ren.renderRegion(ed.recipe, w, h, { x: 0, y: 0, w, h }, null, { showClip: true, dither: false }, 'h');
    const b = ren.renderRegion(ed.recipe, w, h, { x: 0, y: 0, w, h }, null, { showClip: false, dither: false }, 'h');
    let red = 0, redB = 0;
    for (let i = 0; i < a.length; i += 4) { if (a[i] > 240 && a[i + 1] < 60 && a[i + 2] < 60) red++; if (b[i] > 240 && b[i + 1] < 60 && b[i + 2] < 60) redB++; }
    return { red, redB, on: ed.showClip };
  });
  expect(clip.on).toBe(true);
  expect(clip.red).toBeGreaterThan(clip.redB + 100);
  await page.screenshot({ path: 'tests/out/clipping.png' });
  await page.getByRole('button', { name: 'Вибиті ділянки' }).click();
  // до/після: довге натискання
  const st = (await page.locator('.stage').boundingBox())!;
  await page.mouse.move(st.x + st.width / 2, st.y + st.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await expect(page.locator('.badge')).toHaveText('До');
  await expect(page.locator('.badge')).toBeVisible();
  expect(await page.evaluate(() => (window as any).app.editor.before)).toBe(true);
  await page.screenshot({ path: 'tests/out/before.png' });
  await page.mouse.up();
  await expect(page.locator('.badge')).toBeHidden();
  // скасування / повтор
  await setNum(page, 'Контраст', '40');
  expect((await rec(page)).contrast).toBe(40);
  await page.getByLabel('Скасувати').click();
  expect((await rec(page)).contrast).toBe(0);
  expect((await rec(page)).exposure).toBe(3);
  await page.getByLabel('Повторити').click();
  expect((await rec(page)).contrast).toBe(40);
  // історія: повернення до «Відкрито»
  await page.getByLabel('Історія').click();
  await page.getByRole('button', { name: /Відкрито/ }).click();
  let r = await rec(page);
  expect(r.exposure).toBe(0); expect(r.contrast).toBe(0);
  await page.getByLabel('Повторити').click(); await page.getByLabel('Повторити').click();
  r = await rec(page);
  expect(r.exposure).toBe(3); expect(r.contrast).toBe(40);
  // подвійний дотик по повзунку — скидання параметра
  const tb = (await page.locator('.sl[data-label="Контраст"] .tr').boundingBox())!;
  await page.mouse.dblclick(tb.x + 20, tb.y + tb.height / 2);
  await page.waitForTimeout(400);
  expect((await rec(page)).contrast).toBe(0);
  expect((await rec(page)).exposure).toBe(3);
  // скинути все
  await page.getByLabel('Меню').click();
  await page.getByRole('button', { name: 'Скинути всі налаштування' }).click();
  await page.getByRole('button', { name: 'Скинути', exact: true }).last().click();
  r = await rec(page);
  expect(r.exposure).toBe(0);
  // і це теж можна скасувати
  await page.getByLabel('Скасувати').click();
  expect((await rec(page)).exposure).toBe(3);
  expect(errs).toEqual([]);
});

test('імпорт PNG і HEIC; експорт PNG і JPEG з метаданими й ICC', async ({ page }) => {
  test.setTimeout(240000);
  const errs: string[] = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto('./');
  await importFiles(page, [path.join(FIX, 'gradients.png'), path.join(FIX, 'portrait.heic')]);
  await expect(page.locator('.cell')).toHaveCount(2, { timeout: 60000 });
  await openFirst(page, 'portrait.heic');
  const d = await page.evaluate(() => [(window as any).app.editor.ren.full.w, (window as any).app.editor.ren.full.h]);
  expect(d).toEqual([900, 1200]);
  await page.screenshot({ path: 'tests/out/heic.png' });
  // JPEG з метаданими
  await mockShare(page);
  await page.getByLabel('Експорт').click();
  await page.getByText('Підготувати файл').click();
  await expect(page.getByTestId('save-photos')).toBeVisible({ timeout: 120000 });
  await page.getByTestId('save-photos').click();
  await page.waitForFunction(() => (window as any).__shared);
  let sh = await page.evaluate(() => (window as any).__shared);
  const ji = jpegInfo(Buffer.from(sh.bytes));
  expect(sh.type).toBe('image/jpeg');
  expect(ji).toMatchObject({ exif: true, icc: true, w: 900, h: 1200 });
  // назад, відкриваємо PNG, експорт PNG
  await page.keyboard.press('Escape');
  await page.getByLabel('До бібліотеки').click();
  await openFirst(page, 'gradients.png');
  await page.evaluate(() => { (window as any).__shared = null; });
  await page.getByLabel('Експорт').click();
  await page.getByRole('button', { name: 'PNG', exact: true }).click();
  await page.getByText('Підготувати файл').click();
  await expect(page.getByTestId('save-photos')).toBeVisible({ timeout: 120000 });
  await page.getByTestId('save-photos').click();
  await page.waitForFunction(() => (window as any).__shared);
  sh = await page.evaluate(() => (window as any).__shared);
  const b = Buffer.from(sh.bytes);
  expect(sh.type).toBe('image/png');
  expect(b.subarray(1, 4).toString()).toBe('PNG');
  expect(b[24]).toBe(8); // 8 біт на канал
  expect(b.includes(Buffer.from('iCCP'))).toBe(true);
  expect(errs).toEqual([]);
});

test('збереження після перезапуску, резервна копія й відновлення', async ({ page }) => {
  await page.goto('./');
  await importFiles(page, [path.join(FIX, 'night.jpg')]);
  await openFirst(page);
  await setNum(page, 'Експозиція', '1.5');
  await page.waitForTimeout(900);
  await page.getByLabel('До бібліотеки').click();
  await page.reload();
  await expect(page.locator('.cell')).toHaveCount(1);
  await openFirst(page);
  expect((await rec(page)).exposure).toBe(1.5);
  await page.getByLabel('До бібліотеки').click();
  // резервна копія
  await mockShare(page);
  await page.getByLabel('Меню').click();
  await page.getByRole('button', { name: 'Резервна копія каталогу' }).click();
  await page.getByTestId('share-backup').click({ timeout: 60000 });
  await page.waitForFunction(() => (window as any).__shared);
  const sh = await page.evaluate(() => (window as any).__shared);
  fs.mkdirSync('tests/out', { recursive: true });
  fs.writeFileSync('tests/out/backup.zip', Buffer.from(sh.bytes)); console.log('backup', sh.name, sh.size);
  expect(sh.size).toBeGreaterThan(50000);
  // очистити й відновити
  await page.getByLabel('Меню').click();
  await page.getByRole('button', { name: 'Очистити бібліотеку' }).click();
  await page.getByRole('button', { name: 'Видалити', exact: true }).click();
  await expect(page.locator('.cell')).toHaveCount(0);
  const fc = page.waitForEvent('filechooser');
  await page.getByLabel('Меню').click();
  await page.getByRole('button', { name: 'Відновити з резервної копії' }).click();
  (await fc).setFiles(path.resolve('tests/out/backup.zip'));
  await page.getByRole('button', { name: 'Відновити', exact: true }).click({ timeout: 20000 });
  await expect(page.locator('.cell')).toHaveCount(1, { timeout: 60000 });
  await openFirst(page);
  expect((await rec(page)).exposure).toBe(1.5);
});

test('втрата WebGL-контексту: відновлення', async ({ page }) => {
  await page.goto('./');
  await importFiles(page, [path.join(FIX, 'landscape.jpg')]);
  await openFirst(page);
  await setNum(page, 'Експозиція', '0.7');
  await page.evaluate(async () => {
    const ren = (window as any).app.editor.ren;
    const ext = ren.gl.getExtension('WEBGL_lose_context');
    ext.loseContext();
    await new Promise((r) => setTimeout(r, 300));
    ext.restoreContext();
  });
  await expect(page.locator('.msg')).toBeHidden({ timeout: 30000 });
  await page.waitForTimeout(800);
  const mean = await page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const px = ren.renderRegion(ed.recipe, 64, 43, { x: 0, y: 0, w: 64, h: 43 }, null, {}, 'h');
    let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i + 1]; return { s: s / (px.length / 4), lost: ren.lost };
  });
  expect(mean.lost).toBe(false);
  expect(mean.s).toBeGreaterThan(30);
  await page.screenshot({ path: 'tests/out/restored.png' });
  // контекст не повернувся — нова канва
  await page.evaluate(() => { const ren = (window as any).app.editor.ren; ren.gl.getExtension('WEBGL_lose_context').loseContext(); });
  await page.waitForTimeout(4000);
  await expect(page.locator('.msg')).toBeHidden({ timeout: 30000 });
  const ok = await page.evaluate(() => { const ed = (window as any).app.editor; return !ed.ren.lost && ed.canvas.isConnected; });
  expect(ok).toBe(true);
  expect((await rec(page)).exposure).toBe(0.7);
});

test('офлайн після першого відкриття (service worker)', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'у WebKit setOffline блокує й service worker — див. offline.spec');
  await page.goto('./');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.top')).toBeVisible();
  await importFiles(page, [path.join(FIX, 'portrait.jpg')]);
  await openFirst(page);
  await setNum(page, 'Експозиція', '0.5');
  expect((await rec(page)).exposure).toBe(0.5);
  // моделі AI-масок теж у кеші: маска «Люди» обчислюється без мережі
  await page.locator('.tab[data-tool="masks"]').click();
  await page.getByTestId('mask-ai-person').click();
  await page.waitForFunction(() => { const ed = (window as any).app.editor; const m = ed.recipe.masks[0]; return m && ed.ren.layerOf.has(m.comps[0].id); }, null, { timeout: 60000 });
  // і карта глибини (ONNX-модель + рушій WASM із кешу)
  await page.getByLabel('Нова маска').click();
  await page.getByTestId('mask-depth').last().click();
  await page.waitForFunction(() => { const ed = (window as any).app.editor; const m = ed.recipe.masks[1]; return m && ed.ren.layerOf.has(m.comps[0].id); }, null, { timeout: 120000 });
  await context.setOffline(false);
});

test('48 Мп: перегляд і експорт повного розміру плитками', async ({ page }) => {
  test.setTimeout(600000);
  const big = path.resolve('tests/out/big48.jpg');
  if (!fs.existsSync(big)) execFileSync('python3', ['scripts/gen_big.py', big]);
  const T = Date.now(); const lg = (m: string) => console.log(((Date.now() - T) / 1000).toFixed(1) + 's', m);
  page.on('pageerror', (e) => lg('pageerror ' + e.message));
  await page.goto('./');
  await importFiles(page, [big]);
  await expect(page.locator('.cell')).toHaveCount(1, { timeout: 120000 });
  lg('імпортовано');
  await openFirst(page);
  lg('відкрито');
  const info = await page.evaluate(() => { const ren = (window as any).app.editor.ren; return { full: ren.full, max: ren.maxTex }; });
  expect(info.full).toEqual({ w: 8000, h: 6000 });
  await page.locator('.tab[data-tool="effects"]').click();
  await setNum(page, 'Чіткість', '30');
  await mockShare(page);
  await page.getByLabel('Експорт').click();
  const t0 = Date.now();
  await page.getByText('Підготувати файл').click();
  const poll = setInterval(async () => { try { lg('прогрес: ' + (await page.locator('.sheetbg:not(.closing) .sheet').last().innerText()).replace(/\s+/g, ' ').slice(0, 80)); } catch { /* */ } }, 15000);
  await expect(page.getByTestId('save-photos')).toBeVisible({ timeout: 560000 }).finally(() => clearInterval(poll));
  console.log('експорт 48 Мп у тестовому Chromium (SwiftShader):', ((Date.now() - t0) / 1000).toFixed(0), 'с');
  await page.getByTestId('save-photos').click();
  await page.waitForFunction(() => (window as any).__shared);
  const sh = await page.evaluate(() => { const s = (window as any).__shared; return { size: s.size, head: s.bytes.slice(0, 4000) }; });
  const ji = jpegInfo(Buffer.from(sh.head));
  console.log('розмір файлу', (sh.size / 1e6).toFixed(1), 'МБ', ji);
  expect(ji.w).toBe(8000); expect(ji.h).toBe(6000);
});
