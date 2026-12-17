// Знімки всіх екранів iPhone-розміру (440×956, DPR 3) — звичайний режим і «Менше прозорості»; плюс перевірка,
// що анімації інтерфейсу (скло, пружини) не сповільнюють WebGL-рендер.
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

async function reduceTransparency(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
}
async function importFiles(page: Page, files: string[]) {
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(files.map((f) => path.join(FIX, f)));
  await expect(page.locator('.cell')).toHaveCount(files.length, { timeout: 60000 });
  await expect(page.locator('.toast')).toContainText('Імпортовано', { timeout: 60000 });
}
async function shot(page: Page, name: string) {
  await page.waitForTimeout(700); // анімації завершено
  await page.screenshot({ path: `tests/out/screens/${name}.png` });
}

for (const mode of ['glass', 'solid'] as const) {
  test(`усі екрани — ${mode === 'glass' ? 'скло' : 'менше прозорості'}`, async ({ page, browserName }) => {
    test.skip(mode === 'solid' && browserName !== 'chromium', 'емуляція через CDP');
    test.setTimeout(240000);
    if (mode === 'solid') await reduceTransparency(page);
    await page.goto('./');
    await page.evaluate(() => localStorage.setItem('proyavka.healHint', '1'));
    await page.getByTestId('import').waitFor();
    if (mode === 'solid') {
      const bf = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="import"]')!).backdropFilter);
      expect(bf === 'none' || bf === '').toBe(true);
    } else {
      const bf = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="import"]')!).backdropFilter);
      expect(bf).toContain('blur');
    }
    await shot(page, `${mode}-01-library-empty`);
    await importFiles(page, ['portrait.jpg', 'landscape.jpg', 'pd-portrait.jpg', 'dust.jpg']);
    await shot(page, `${mode}-02-library`);
    await page.getByTestId('select').click();
    await page.locator('.cell').nth(1).click(); await page.locator('.cell').nth(2).click();
    await shot(page, `${mode}-03-library-select`);
    await page.getByTestId('batch-actions').click();
    await shot(page, `${mode}-04-batch-sheet`);
    await page.locator('.sheetbg').click({ position: { x: 20, y: 20 } });
    await page.getByRole('button', { name: 'Скасувати' }).click();
    await page.getByLabel('Меню').click();
    await shot(page, `${mode}-05-library-menu`);
    await page.locator('.sheetbg').click({ position: { x: 20, y: 20 } });
    await page.locator('.cell').first().click();
    await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
    await page.locator('.tab[data-tool="presets"]').click();
    await shot(page, `${mode}-06-editor-presets`);
    for (const [tool, n] of [['light', '07'], ['color', '08'], ['heal', '09'], ['masks', '10'], ['crop', '11']] as const) {
      await page.locator(`.tab[data-tool="${tool}"]`).click();
      await shot(page, `${mode}-${n}-editor-${tool}`);
    }
    await page.locator('.tab[data-tool="light"]').click();
    await page.getByLabel('Меню').click();
    await shot(page, `${mode}-12-editor-menu`);
    await page.locator('.sheetbg').click({ position: { x: 20, y: 20 } });
    await page.getByLabel('Експорт').click();
    await shot(page, `${mode}-13-export`);
    await page.locator('.sheetbg').click({ position: { x: 20, y: 20 } });
    await page.getByLabel('Історія').click();
    await shot(page, `${mode}-14-history`);
  });
}

test('анімації інтерфейсу не сповільнюють рендер', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium');
  await page.goto('./');
  await importFiles(page, ['landscape.jpg']);
  await page.locator('.cell').first().click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(800);
  // час кадру рендера (мс): у спокої і під час пружинних анімацій аркуша/вкладок
  const measure = () => page.evaluate(async () => {
    const ed = (window as any).app.editor; const ren = ed.ren; const gl = ren.gl as WebGL2RenderingContext;
    const px = new Uint8Array(4); const t: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = JSON.parse(JSON.stringify(ed.recipe)); r.exposure = (i % 3) * 0.1;
      const a = performance.now(); ren.renderPreview(r, ed.view, {}); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); t.push(performance.now() - a);
      await new Promise((res) => requestAnimationFrame(res));
    }
    t.sort((x, y) => x - y); return t[6];
  });
  const idle = await measure();
  await page.getByLabel('Меню').click(); // аркуш з'являється пружиною
  const tabs = page.locator('.tab');
  const during = await measure();
  await page.locator('.sheetbg').click({ position: { x: 20, y: 20 } });
  await tabs.nth(3).click();
  const during2 = await measure();
  console.log('кадр рендера, мс: спокій', idle.toFixed(1), 'аркуш', during.toFixed(1), 'вкладка', during2.toFixed(1));
  expect(during).toBeLessThan(idle * 1.5 + 4);
  expect(during2).toBeLessThan(idle * 1.5 + 4);
  // анімації — лише transform/opacity: перевіряємо оголошені переходи ключових елементів
  const props = await page.evaluate(() => [...document.querySelectorAll('.tab, .txtbtn, .sl .th')].map((e) => getComputedStyle(e).transitionProperty).join(','));
  for (const p of props.split(',').map((x) => x.trim())) expect(['transform', 'opacity', 'background-color', 'color', 'all']).toContain(p);
  expect(props).not.toContain('all');
});

test('свайп між фото в редакторі, швидке копіювання/вставлення, підпис скасування', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('./');
  await importFiles(page, ['portrait.jpg', 'landscape.jpg', 'dust.jpg']);
  await page.locator('.cell').first().click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.locator('.tab[data-tool="light"]').click();
  const id0 = await page.evaluate(() => (window as any).app.editor.photo.id);
  // свайп ліворуч — наступне фото
  const box = (await page.locator('.stage').boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.8, y); await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, y, { steps: 10 }); await page.mouse.up();
  await expect.poll(() => page.evaluate(() => (window as any).app.editor.photo.id)).not.toBe(id0);
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  const id1 = await page.evaluate(() => (window as any).app.editor.photo.id);
  expect(page.url()).toContain(id1);
  // короткий рух — фото не змінюється
  await page.waitForTimeout(500);
  await page.mouse.move(box.x + box.width * 0.5, y); await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, y, { steps: 4 }); await page.mouse.up();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as any).app.editor.photo.id)).toBe(id1);
  // свайп праворуч — назад
  await page.mouse.move(box.x + box.width * 0.2, y); await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.85, y, { steps: 10 }); await page.mouse.up();
  await expect.poll(() => page.evaluate(() => (window as any).app.editor.photo.id)).toBe(id0);
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  // правка → скасування показує, що саме скасовано
  await page.evaluate(() => { const ed = (window as any).app.editor; const r = JSON.parse(JSON.stringify(ed.recipe)); r.exposure = 0.7; ed.setRecipe(r, 'Експозиція'); });
  await page.getByLabel('Скасувати').click();
  await expect(page.locator('.toast')).toHaveText('Скасовано: Експозиція');
  await page.getByLabel('Повторити').click();
  await expect(page.locator('.toast')).toHaveText('Повторено: Експозиція');
  // те саме кнопками внизу на фото (зона великого пальця): нижче середини екрана, ≥ 44 pt, жест сцени не починається
  const qb = (await page.getByLabel('Крок назад').boundingBox())!;
  expect(qb.y).toBeGreaterThan(956 / 2); expect(qb.width).toBeGreaterThanOrEqual(44);
  const idq = await page.evaluate(() => (window as any).app.editor.photo.id);
  await page.getByLabel('Крок назад').click();
  await expect(page.locator('.toast')).toHaveText('Скасовано: Експозиція');
  expect(await page.evaluate(() => (window as any).app.editor.recipe.exposure)).toBe(0);
  await page.getByLabel('Крок уперед').click();
  expect(await page.evaluate(() => (window as any).app.editor.recipe.exposure)).toBe(0.7);
  expect(await page.evaluate(() => [(window as any).app.editor.photo.id, (window as any).app.editor.before])).toEqual([idq, false]);
  // у «Кадрі» сховано (кутові ручки рамки)
  await page.locator('.tab[data-tool="crop"]').click();
  await expect(page.getByLabel('Крок назад')).toBeHidden();
  await page.locator('.tab[data-tool="light"]').click();
  await expect(page.getByLabel('Крок назад')).toBeVisible();
  // швидке копіювання з першої вкладки
  await page.locator('.tab[data-tool="presets"]').click();
  await expect(page.getByTestId('quick-copy')).toBeVisible();
  const box2 = (await page.getByTestId('quick-copy').boundingBox())!;
  expect(box2.height).toBeGreaterThanOrEqual(44); // ціль дотику ≥ 44 pt
});

test('«Зменшити рух»: без анімацій, аркуш закривається одразу, перехід із сітки й свайп працюють', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  await importFiles(page, ['portrait.jpg', 'landscape.jpg']);
  // тривалості анімацій і переходів зведено майже до нуля
  const dur = await page.evaluate(() => { const f = document.querySelector('[data-testid="import"]')!; const cs = getComputedStyle(f); return [parseFloat(cs.transitionDuration), parseFloat(getComputedStyle(document.querySelector('.toast') ?? f).animationDuration || '0')]; });
  expect(Math.max(...dur)).toBeLessThan(0.01);
  // аркуш закривається одразу, без 230 мс анімації
  await page.getByLabel('Меню').click();
  await expect(page.locator('.sheetbg')).toHaveCount(1);
  await page.locator('.sheetbg').click({ position: { x: 20, y: 20 } });
  expect(await page.locator('.sheetbg').count()).toBe(0);
  // відкриття фото без «злітання» з сітки
  await page.locator('.cell').first().click();
  expect(await page.locator('.fly').count()).toBe(0);
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  const id0 = await page.evaluate(() => (window as any).app.editor.photo.id);
  const box = (await page.locator('.stage').boundingBox())!; const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.8, y); await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, y, { steps: 10 }); await page.mouse.up();
  await expect.poll(() => page.evaluate(() => (window as any).app.editor.photo.id)).not.toBe(id0);
});

test('швидке перемикання фото: показується останнє відкрите, а не те, що довше декодувалося', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('./');
  await importFiles(page, ['landscape.jpg', 'synthetic.dng', 'portrait.jpg']);
  await page.locator('.cell[aria-label="landscape.jpg"]').click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  // відкриваємо RAW і одразу JPEG (як два швидкі свайпи)
  await page.evaluate(() => {
    const app = (window as any).app; const all = app.visiblePhotos();
    const raw = all.find((p: any) => p.name === 'synthetic.dng'); const jpg = all.find((p: any) => p.name === 'portrait.jpg');
    // оригінал RAW «читається» на 1.5 с довше — застаріле завантаження гарантовано завершується останнім
    const orig = app.getBlob.bind(app);
    app.getBlob = async (id: string) => { const b = await orig(id); if (id === raw.id) await new Promise((r) => setTimeout(r, 1500)); return b; };
    app.switchTo(raw); app.switchTo(jpg);
  });
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(4000); // дати застарілому завантаженню RAW завершитися
  const st = await page.evaluate(async () => {
    const app = (window as any).app; const ed = app.editor; const own = await app.getBlob(ed.photo.id);
    // оригінал, з якого робиться повнорозмірний експорт, — саме цього фото
    return { name: ed.photo.name, id: ed.photo.id, src: ed.ren.sourceId, full: ed.ren.full, w: ed.photo.w, h: ed.photo.h, ready: ed.ready, blobOk: ed.blob.size === own.size && ed.blob.type === own.type, msg: ed.msg.textContent };
  });
  expect(st.blobOk).toBe(true);
  expect(st.msg).not.toContain('Не вдалося');
  expect(st.name).toBe('portrait.jpg');
  expect(st.src).toBe(st.id);
  expect([st.full.w, st.full.h]).toEqual([st.w, st.h]);
  expect(st.ready).toBe(true);
  expect(page.url()).toContain(st.id);
});
