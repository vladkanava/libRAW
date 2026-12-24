// Повзунки (точність, подвійний дотик, прокрутка панелі з треку), «До/після», плавність прев'ю під час руху.
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

async function openEditor(page: Page) {
  await page.goto('./');
  await page.evaluate(() => localStorage.setItem('proyavka.healHint', '1'));
  const fc = page.waitForEvent('filechooser'); await page.getByTestId('import').click(); (await fc).setFiles([path.join(FIX, 'landscape.jpg')]);
  await page.locator('.cell').first().click();
  await page.waitForFunction(() => (window as any).app.editor?.ready);
  await page.locator('.tab[data-tool="light"]').click();
}
const val = (page: Page, k: string) => page.evaluate((k) => (window as any).app.editor.recipe[k], k);
const track = async (page: Page, label: string) => (await page.locator(`.panel .sl[data-label="${label}"] .tr`).boundingBox())!;

test('повзунок: повільний рух — точний, швидкий — грубий; подвійний дотик скидає; дотик по треку ставить значення', async ({ page }) => {
  await openEditor(page);
  const b = await track(page, 'Контраст');
  const y = b.y + b.height / 2, x0 = b.x + b.width / 2;
  // повільно на 40 px
  await page.mouse.move(x0, y); await page.mouse.down();
  for (let i = 1; i <= 40; i++) { await page.mouse.move(x0 + i, y); await page.waitForTimeout(25); }
  await page.mouse.up();
  const slow = await val(page, 'contrast');
  // швидко на 40 px
  await page.waitForTimeout(400);
  await page.mouse.move(x0, y); await page.mouse.down(); await page.mouse.move(x0 + 40, y, { steps: 2 }); await page.mouse.up();
  const fast = (await val(page, 'contrast')) - slow;
  console.log('повільно', slow, 'швидко', fast);
  expect(slow).toBeGreaterThan(0); expect(fast).toBeGreaterThan(slow * 2); // точніше при повільному русі
  // подвійний дотик — скидання
  await page.waitForTimeout(400);
  await page.mouse.click(x0 + 30, y); await page.waitForTimeout(80); await page.mouse.click(x0 + 30, y);
  await page.waitForTimeout(450);
  expect(await val(page, 'contrast')).toBe(0);
  // одиночний дотик — значення в точці дотику
  await page.waitForTimeout(400);
  await page.mouse.click(b.x + b.width * 0.75, y);
  await page.waitForTimeout(450);
  expect(await val(page, 'contrast')).toBeCloseTo(50, -1);
});

test('вертикальний жест, що почався на треку, прокручує панель і не змінює значення', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'сенсорні події через CDP');
  await openEditor(page);
  const before = await page.evaluate(() => JSON.stringify((window as any).app.editor.recipe));
  const b = await track(page, 'Контраст'); // вище за капсулу вкладок
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, x: number, y: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const x = b.x + b.width * 0.3, y = b.y + b.height / 2;
  const st0 = await page.evaluate(() => document.querySelector('.panel')!.scrollTop);
  await touch('touchStart', x, y);
  for (let i = 1; i <= 12; i++) { await touch('touchMove', x + (i % 2), y - i * 12); await page.waitForTimeout(16); }
  await touch('touchEnd', 0, 0);
  await page.waitForTimeout(500);
  const st1 = await page.evaluate(() => document.querySelector('.panel')!.scrollTop);
  console.log('прокрутка панелі', st0, '→', st1);
  expect(st1).toBeGreaterThan(st0 + 40);
  expect(await page.evaluate(() => JSON.stringify((window as any).app.editor.recipe))).toBe(before);
});

test('«До/після»: утримання показує оригінал, відпускання — результат; без правок кнопки немає', async ({ page }) => {
  await openEditor(page);
  const cmp = page.getByRole('button', { name: /До\/після/ });
  await expect(cmp).toBeDisabled(); // нема з чим порівнювати
  await page.evaluate(() => { const ed = (window as any).app.editor; const r = structuredClone(ed.recipe); r.exposure = 1; ed.setRecipe(r, 'test'); });
  await expect(cmp).toBeEnabled();
  const bb = (await cmp.boundingBox())!;
  expect(bb.width).toBeGreaterThanOrEqual(44);
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down();
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => (window as any).app.editor.before)).toBe(true);
  await expect(page.locator('.stage .badge')).toHaveText('До');
  await page.mouse.up();
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => (window as any).app.editor.before)).toBe(false);
  await expect(page.locator('.stage .badge')).toBeHidden();
  // з клавіатури — перемикання
  await cmp.focus(); await page.keyboard.press('Enter');
  expect(await page.evaluate(() => (window as any).app.editor.before)).toBe(true);
  await expect(cmp).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => (window as any).app.editor.before)).toBe(false);
  // правки не змінились
  expect(await page.evaluate(() => (window as any).app.editor.recipe.exposure)).toBe(1);
});

test('прев\'ю під час руху повзунка — без ривків: кадри дешевші за повний і не накопичуються', async ({ page }) => {
  // Тут WebGL програмний (без GPU), тож абсолютні мілісекунди не показові; перевіряємо те, що залежить від коду.
  await openEditor(page);
  const cost = await page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren; const gl = ren.gl as WebGL2RenderingContext;
    let k = 0; const t = (o: any) => { const ts: number[] = []; for (let i = 0; i < 5; i++) { const r = structuredClone(ed.recipe); r.exposure = 0.01 * ++k; r.clarity = 10 + (k % 7); r.shadows = k % 9; r.texture = k % 5; const a = performance.now(); ren.renderPreview(r, ed.view, o); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); ts.push(performance.now() - a); } ts.sort((x, y) => x - y); return ts[2]; };
    return { full: t({}), low: t({ lowRes: true }) };
  });
  console.log('кадр прев\'ю, мс: повний', cost.full.toFixed(1), 'під час руху', cost.low.toFixed(1));
  expect(cost.low).toBeLessThan(cost.full * 0.7); // під час руху — дешевший кадр
  await page.evaluate(() => {
    const w = window as any; w.__frames = 0; w.__moves = 0; w.__raf = 0;
    const ren = w.app.editor.ren; const orig = ren.renderPreview.bind(ren);
    ren.renderPreview = (...a: any[]) => { w.__frames++; return orig(...a); };
    addEventListener('pointermove', () => w.__moves++, true);
    const tick = () => { w.__raf++; if (w.__frames < 1e6) requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  });
  const b = await track(page, 'Експозиція');
  const y = b.y + b.height / 2;
  await page.mouse.move(b.x + b.width / 2, y); await page.mouse.down();
  for (let i = 1; i <= 40; i++) { await page.mouse.move(b.x + b.width / 2 + i * 3, y); await page.waitForTimeout(16); } // палець ~60 Гц
  await page.mouse.up(); await page.waitForTimeout(500);
  const r = await page.evaluate(() => { const w = window as any; return { frames: w.__frames, moves: w.__moves, raf: w.__raf }; });
  console.log('рухів', r.moves, 'кадрів рендера', r.frames, 'кадрів екрана', r.raf);
  expect(r.frames).toBeGreaterThan(3); // прев'ю оновлюється під час руху
  expect(r.frames).toBeLessThanOrEqual(r.raf + 1); // не більше одного рендера на кадр екрана — черга не росте
  expect(await page.evaluate(() => (window as any).app.editor.recipe.exposure)).toBeGreaterThan(0);
});
