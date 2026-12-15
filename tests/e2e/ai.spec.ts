import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');
type Rect = [number, number, number, number];

async function open(page: Page, file: string) {
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, file));
  await page.locator(`.cell[aria-label="${path.basename(file)}"]`).click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(400);
  await page.locator('.tab[data-tool="masks"]').click();
}
/** Середнє значення останньої маски у прямокутниках (частки кадру), з растра рендерера. */
async function maskIn(page: Page, rects: Rect[]): Promise<number[]> {
  return page.evaluate((rects) => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const id = ed.recipe.masks[ed.recipe.masks.length - 1].comps[0].id;
    const rs = ren.rasterFor(ed.recipe); const L = rs.layers[ren.layerOf.get(id)]; const w = rs.w, h = rs.h;
    return rects.map(([x0, y0, x1, y1]) => { let s = 0, n = 0; for (let y = Math.floor(y0 * h); y < y1 * h; y++) for (let x = Math.floor(x0 * w); x < x1 * w; x++) { s += L[y * w + x]; n++; } return s / n / 255; });
  }, rects);
}
async function setNum(page: Page, label: string, v: string) {
  const sl = page.locator(`.panel .sl[data-label="${label}"]`).first();
  await sl.locator('.val').click(); await sl.locator('input').fill(v); await sl.locator('input').press('Enter');
}
/** Середня яскравість ділянок у рендері з масками (m) і без них (o). */
async function lum(page: Page, rects: Rect[]) {
  return page.evaluate((rects) => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [W, H] = ren.outDims(ed.recipe); const s = 300 / Math.max(W, H); const w = Math.round(W * s), h = Math.round(H * s);
    const meas = (r: any) => {
      const px = ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { dither: false }, 'h');
      return rects.map(([x0, y0, x1, y1]) => { let sum = 0, n = 0; for (let y = Math.floor(y0 * h); y < Math.floor(y1 * h); y++) for (let x = Math.floor(x0 * w); x < Math.floor(x1 * w); x++) { const i = (y * w + x) * 4; sum += px[i] * 0.23 + px[i + 1] * 0.69 + px[i + 2] * 0.08; n++; } return sum / n; });
    };
    const noM = JSON.parse(JSON.stringify(ed.recipe)); noM.masks = [];
    return { m: meas(ed.recipe), o: meas(noM) };
  }, rects);
}
async function addAI(page: Page, t: string, shot: string) {
  const t0 = Date.now();
  if (await page.getByLabel('Нова маска').count()) await page.getByLabel('Нова маска').click();
  await page.getByTestId('mask-ai-' + t).last().click();
  await page.waitForFunction(() => { const ed = (window as any).app.editor; const m = ed.recipe.masks[ed.recipe.masks.length - 1]; return ed.ren.layerOf.has(m.comps[0].id); }, null, { timeout: 120000 });
  const sec = (Date.now() - t0) / 1000;
  await page.getByRole('button', { name: 'Показати маску' }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `tests/out/ai-${shot}.png` });
  await page.getByRole('button', { name: 'Показати маску' }).click();
  return sec;
}

// Портрет NASA (суспільне надбання), 960×1200: обличчя в центрі зверху, прапор на тлі, помаранчевий скафандр.
const FACE: Rect = [0.44, 0.2, 0.56, 0.32];
const FLAG: Rect = [0.0, 0.0, 0.14, 0.2];
const SUIT: Rect = [0.3, 0.72, 0.7, 0.92];
const HAIR: Rect = [0.45, 0.13, 0.58, 0.17];

test('AI-маски на портреті: люди, шкіра, волосся, одяг, об’єкт, фон', async ({ page }) => {
  test.setTimeout(300000);
  await open(page, 'pd-portrait.jpg');
  const expectMask: Record<string, (v: number[]) => void> = {
    person: ([f, b, s]) => { expect(f).toBeGreaterThan(0.8); expect(s).toBeGreaterThan(0.8); expect(b).toBeLessThan(0.1); },
    skin: ([f, b, s]) => { expect(f).toBeGreaterThan(0.7); expect(s).toBeLessThan(0.15); expect(b).toBeLessThan(0.1); },
    clothes: ([f, b, s]) => { expect(s).toBeGreaterThan(0.7); expect(f).toBeLessThan(0.15); expect(b).toBeLessThan(0.1); },
    subject: ([f, b, s]) => { expect(f).toBeGreaterThan(0.8); expect(s).toBeGreaterThan(0.8); expect(b).toBeLessThan(0.1); },
    background: ([f, b, s]) => { expect(b).toBeGreaterThan(0.9); expect(f).toBeLessThan(0.2); expect(s).toBeLessThan(0.2); },
  };
  for (const t of ['person', 'skin', 'hair', 'clothes', 'subject', 'background']) {
    const sec = await addAI(page, t, 'portrait-' + t);
    const v = await maskIn(page, [FACE, FLAG, SUIT, HAIR]);
    console.log(t, sec.toFixed(1) + 'с', v.map((x) => x.toFixed(2)).join(' '));
    expect(sec).toBeLessThan(30);
    if (t === 'hair') { expect(v[3]).toBeGreaterThan(0.5); expect(v[0]).toBeLessThan(0.2); expect(v[2]).toBeLessThan(0.15); }
    else expectMask[t](v);
  }
});

// X-59 у польоті (NASA, суспільне надбання), 1400×933: небо у верхніх ~40 %, пустеля внизу, літак по центру.
const SKY: Rect = [0.05, 0.05, 0.95, 0.35];
const GROUND: Rect = [0.05, 0.78, 0.95, 0.98];
const PLANE: Rect = [0.36, 0.53, 0.46, 0.58];
const TAIL: Rect = [0.17, 0.5, 0.25, 0.6];

test('AI-маски на пейзажі: небо, об’єкт', async ({ page }) => {
  test.setTimeout(300000);
  await open(page, 'pd-aircraft-sky.jpg');
  let sec = await addAI(page, 'sky', 'aircraft-sky');
  let [s, g, p, tl] = await maskIn(page, [SKY, GROUND, PLANE, TAIL]);
  console.log('sky', sec.toFixed(1) + 'с', [s, g, p, tl].map((x) => x.toFixed(2)).join(' '));
  expect(s).toBeGreaterThan(0.9); expect(g).toBeLessThan(0.05); expect(p).toBeLessThan(0.1); expect(tl).toBeLessThan(0.1);
  // −1 EV на небі: небо темнішає, земля й літак — ні.
  await setNum(page, 'Експозиція', '-1');
  await page.waitForTimeout(300);
  const L = await lum(page, [SKY, GROUND, PLANE]);
  console.log('lum', JSON.stringify(L));
  expect(L.m[0]).toBeLessThan(L.o[0] - 20);
  expect(Math.abs(L.m[1] - L.o[1])).toBeLessThan(2);
  expect(Math.abs(L.m[2] - L.o[2])).toBeLessThan(6);
  sec = await addAI(page, 'subject', 'aircraft-subject');
  [s, g, p, tl] = await maskIn(page, [SKY, GROUND, PLANE, TAIL]);
  console.log('subject', sec.toFixed(1) + 'с', [s, g, p, tl].map((x) => x.toFixed(2)).join(' '));
  expect(p).toBeGreaterThan(0.6); expect(tl).toBeGreaterThan(0.6); expect(s).toBeLessThan(0.1); expect(g).toBeLessThan(0.1);
});

test('AI-маска у скопійованих налаштуваннях перераховується для іншого фото', async ({ page }) => {
  test.setTimeout(300000);
  await open(page, 'pd-aircraft-sky.jpg');
  await addAI(page, 'sky', 'copy-src');
  await setNum(page, 'Експозиція', '-1');
  await page.getByLabel('Меню').click();
  await page.getByTestId('menu-copy').click();
  await page.getByTestId('copy-ok').click();
  await page.waitForTimeout(500);
  await page.getByLabel('До бібліотеки').click();
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, 'pd-portrait.jpg'));
  await page.locator('.cell[aria-label="pd-portrait.jpg"]').click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.getByLabel('Меню').click();
  await page.getByTestId('menu-paste').click();
  const r = await page.evaluate(() => (window as any).app.editor.recipe.masks);
  expect(r.length).toBe(1);
  expect(r[0].comps[0].type).toBe('ai');
  await page.waitForFunction(() => { const ed = (window as any).app.editor; const m = ed.recipe.masks[0]; return ed.ren.layerOf.has(m.comps[0].id); }, null, { timeout: 120000 });
  const v = await maskIn(page, [FACE, SUIT, FLAG]);
  console.log('sky on portrait', v.map((x) => x.toFixed(2)).join(' '));
  // на портреті неба немає: обличчя та скафандр не зачеплені
  expect(v[0]).toBeLessThan(0.05); expect(v[1]).toBeLessThan(0.05);
  const L = await lum(page, [FACE, SUIT]);
  expect(Math.abs(L.m[0] - L.o[0])).toBeLessThan(3);
});
