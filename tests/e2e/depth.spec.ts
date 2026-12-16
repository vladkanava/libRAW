import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');
type Rect = [number, number, number, number];

// NASA KSC-20210122-PH-KLS01_0068 (суспільне надбання), 1200×800: галька на передньому плані, гусениця краулера, далі дерева й небо.
const NEAR: Rect = [0.1, 0.84, 0.6, 0.97];
const FAR: Rect = [0.0, 0.32, 0.17, 0.42];

async function at(page: Page, u: [number, number]) {
  return page.evaluate((u) => {
    const ed = (window as any).app.editor; const lp = ed.ren.lastPreview; const c = ed.canvas.getBoundingClientRect();
    const k = c.width / ed.canvas.width;
    return [c.left + (lp.ox + u[0] * lp.fullW) * k, c.top + (lp.oy + u[1] * lp.fullH) * k] as [number, number];
  }, u);
}
async function setNum(page: Page, label: string, v: string) {
  const sl = page.locator(`.panel .sl[data-label="${label}"]`).first();
  await sl.locator('.val').click(); await sl.locator('input').fill(v); await sl.locator('input').press('Enter');
}
/** Різкість (середній |лапласіан| яскравості) і яскравість ділянок на повному розмірі виходу. */
async function measure(page: Page, rects: Rect[], patch?: (r: any) => void) {
  return page.evaluate(({ rects, patch }) => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const r = JSON.parse(JSON.stringify(ed.recipe)); if (patch) (0, eval)(patch)(r);
    const [w, h] = ren.outDims(r);
    const px = ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { dither: false }, 'h');
    const L = (x: number, y: number) => { const i = (y * w + x) * 4; return px[i] * 0.23 + px[i + 1] * 0.69 + px[i + 2] * 0.08; };
    return rects.map(([x0, y0, x1, y1]) => {
      let lap = 0, lum = 0, n = 0;
      for (let y = Math.max(1, Math.floor(y0 * h)); y < Math.min(h - 1, y1 * h); y++) for (let x = Math.max(1, Math.floor(x0 * w)); x < Math.min(w - 1, x1 * w); x++) {
        const c = L(x, y); lap += Math.abs(4 * c - L(x - 1, y) - L(x + 1, y) - L(x, y - 1) - L(x, y + 1)); lum += c; n++;
      }
      return { lap: lap / n, lum: lum / n };
    });
  }, { rects, patch: patch?.toString() });
}

test('карта глибини: розмиття фону з фокусом дотиком і маска за глибиною', async ({ page }) => {
  test.setTimeout(240000);
  page.on('console', (m) => { if (m.type() === 'error') console.log('console error:', m.text()); });
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, 'pd-depth.jpg'));
  await page.locator('.cell[aria-label="pd-depth.jpg"]').click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(400);
  await page.locator('.tab[data-tool="effects"]').scrollIntoViewIfNeeded();
  await page.locator('.tab[data-tool="effects"]').click();
  await expect(page.getByRole('heading', { name: 'Розмиття фону (карта глибини)' })).toBeVisible();

  // фокус дотиком на гальку переднього плану: карта глибини обчислюється на пристрої
  const t0 = Date.now();
  await page.getByTestId('focus-pick').click();
  await page.waitForFunction(() => (globalThis as any).__aiStats?.depthMs > 0, null, { timeout: 120000 });
  const depthSec = (Date.now() - t0) / 1000;
  await expect(page.locator('.msg')).toBeHidden();
  if (!(await page.getByTestId('focus-pick').getAttribute('aria-pressed') === 'true')) await page.getByTestId('focus-pick').click();
  const [px, py] = await at(page, [0.35, 0.92]);
  await page.mouse.click(px, py);
  await page.waitForFunction(() => (window as any).app.editor.recipe.lensBlur.amount > 0, null, { timeout: 10000 });
  const lb = await page.evaluate(() => (window as any).app.editor.recipe.lensBlur);
  console.log('depth s', depthSec.toFixed(1), 'lensBlur', JSON.stringify(lb), 'stats', JSON.stringify(await page.evaluate(() => (globalThis as any).__aiStats)));
  expect(lb.focus).toBeLessThanOrEqual(25); // передній план — близько
  await setNum(page, 'Сила розмиття', '100');
  await page.waitForFunction(() => (window as any).app.editor.ren.layerOf.has('__depth'));
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'tests/out/depth-blur.png' });

  await expect(page.locator('.panel')).not.toContainText('Обчислення карти глибини');
  const ALL: Rect = [0, 0, 1, 1];
  const off = await measure(page, [NEAR, FAR, ALL], (r: any) => { r.lensBlur.amount = 0; });
  const on = await measure(page, [NEAR, FAR, ALL]);
  console.log('sharpness off', JSON.stringify(off), 'on', JSON.stringify(on));
  expect(on[0].lap / off[0].lap).toBeGreaterThan(0.85); // у фокусі — різкість збережено
  expect(on[1].lap / off[1].lap).toBeLessThan(0.45);    // далекий фон — сильно розмитий
  expect(Math.abs(on[2].lum - off[2].lum)).toBeLessThan(8); // розмиття (у лінійному світлі) майже не змінює середню яскравість кадру

  // плитка з відступом дає ті самі пікселі, що й повний рендер (експорт плитками)
  const tileDiff = await page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren; const r = ed.recipe;
    const [w, h] = ren.outDims(r);
    const full = ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { dither: false }, 'h');
    const roi = { x: 10, y: Math.round(h * 0.3), w: 200, h: 90 };
    const t = ren.renderRegion(r, w, h, roi, null, { dither: false }, 'h');
    let d = 0, n = 0;
    for (let y = 0; y < roi.h; y++) for (let x = 0; x < roi.w; x++) for (let c = 0; c < 3; c++) { d += Math.abs(t[(y * roi.w + x) * 4 + c] - full[((roi.y + y) * w + roi.x + x) * 4 + c]); n++; }
    return d / n;
  });
  console.log('tile diff', tileDiff.toFixed(3));
  expect(tileDiff).toBeLessThan(1.5);

  // маска за глибиною: лише передній план (0–25) світлішає на +1 EV
  await page.evaluate(() => { const ed = (window as any).app.editor; const r = JSON.parse(JSON.stringify(ed.recipe)); r.lensBlur.amount = 0; ed.setRecipe(r, 'test'); });
  await page.locator('.tab[data-tool="masks"]').scrollIntoViewIfNeeded();
  await page.locator('.tab[data-tool="masks"]').click();
  if (await page.getByLabel('Нова маска').count()) await page.getByLabel('Нова маска').click();
  await page.getByTestId('mask-depth').last().click();
  await page.waitForFunction(() => { const ed = (window as any).app.editor; const m = ed.recipe.masks[ed.recipe.masks.length - 1]; return ed.ren.layerOf.has(m.comps[0].id); }, null, { timeout: 120000 });
  await page.evaluate(() => {
    const ed = (window as any).app.editor; const r = JSON.parse(JSON.stringify(ed.recipe));
    const m = r.masks[r.masks.length - 1]; m.comps[0].lo = 0; m.comps[0].hi = 25; m.comps[0].feather = 5; m.adj.exposure = 1; ed.setRecipe(r, 'test');
  });
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Показати маску' }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'tests/out/depth-mask.png' });
  await page.getByRole('button', { name: 'Показати маску' }).click();
  const noMask = await measure(page, [NEAR, FAR], (r: any) => { r.masks = []; });
  const withMask = await measure(page, [NEAR, FAR]);
  console.log('mask lum', noMask.map((x) => x.lum.toFixed(1)), withMask.map((x) => x.lum.toFixed(1)));
  expect(withMask[0].lum - noMask[0].lum).toBeGreaterThan(20);
  expect(Math.abs(withMask[1].lum - noMask[1].lum)).toBeLessThan(4);
});
