import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

async function open(page: Page, file: string) {
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, file));
  await page.locator(`.cell[aria-label="${file}"]`).click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(300);
}
async function tab(page: Page, id: string) {
  const t = page.locator(`.tab[data-tool="${id}"]`); await t.scrollIntoViewIfNeeded(); await t.click();
}
/** Середня яскравість (0–255) прямокутників (частки кадру) у рендері 300 px; patch змінює копію рецепта. */
async function lum(page: Page, rects: number[][], patch?: string) {
  return page.evaluate(({ rects, patch }) => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const r = JSON.parse(JSON.stringify(ed.recipe)); if (patch) (0, eval)(patch)(r);
    const [W, H] = ren.outDims(r); const s = 300 / Math.max(W, H); const w = Math.round(W * s), h = Math.round(H * s);
    const px = ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { dither: false, outSRGB: true }, 'h');
    return rects.map(([x0, y0, x1, y1]) => { let a = 0, n = 0; for (let y = Math.floor(y0 * h); y < Math.ceil(y1 * h); y++) for (let x = Math.floor(x0 * w); x < Math.ceil(x1 * w); x++) { const i = (y * w + x) * 4; a += px[i] * 0.23 + px[i + 1] * 0.69 + px[i + 2] * 0.08; n++; } return a / n; });
  }, { rects, patch });
}
/** Середня яскравість (sRGB) прямокутника у частках кадру. */
async function regionY(page: Page, x0: number, y0: number, x1: number, y1: number) {
  return page.evaluate(([x0, y0, x1, y1]) => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [W, H] = ren.outDims(ed.recipe); const s = 300 / Math.max(W, H); const w = Math.round(W * s), h = Math.round(H * s);
    const px = ren.renderRegion(ed.recipe, w, h, { x: 0, y: 0, w, h }, null, { dither: false, outSRGB: true }, 'h');
    let t = 0, n = 0;
    for (let y = Math.round(y0 * h); y < Math.round(y1 * h); y++) for (let x = Math.round(x0 * w); x < Math.round(x1 * w); x++) { const i = (y * w + x) * 4; t += 0.23 * px[i] + 0.69 * px[i + 1] + 0.08 * px[i + 2]; n++; }
    return t / n;
  }, [x0, y0, x1, y1]);
}

async function rgbMean(page: Page) {
  return page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [W, H] = ren.outDims(ed.recipe); const s = 200 / Math.max(W, H); const w = Math.round(W * s), h = Math.round(H * s);
    const px = ren.renderRegion(ed.recipe, w, h, { x: 0, y: 0, w, h }, null, { dither: false, outSRGB: true }, 'h');
    const m = [0, 0, 0]; let clip = 0;
    for (let i = 0; i < w * h; i++) { for (let c = 0; c < 3; c++) m[c] += px[i * 4 + c]; if (px[i * 4] >= 254 && px[i * 4 + 1] >= 254 && px[i * 4 + 2] >= 254) clip++; }
    return { r: m[0] / (w * h), g: m[1] / (w * h), b: m[2] / (w * h), clip: clip / (w * h) };
  });
}

test('перегляд і експорт — один конвеєр; під час руху повзунка — знижена роздільність', async ({ page }) => {
  await open(page, 'landscape.jpg');
  await page.evaluate(() => { const ed = (window as any).app.editor; const r = JSON.parse(JSON.stringify(ed.recipe)); Object.assign(r, { exposure: 0.4, contrast: 30, shadows: 40, clarity: 30, vibrance: 25 }); r.vignette.amount = -30; ed.setRecipe(r, 'test'); });
  await page.waitForTimeout(400);
  const d = await page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren; const gl = ren.gl as WebGL2RenderingContext;
    ren.renderPreview(ed.recipe, ed.view, { dither: false });
    const lp = ren.lastPreview; const ch = gl.drawingBufferHeight;
    const bw = 120, bh = 120; const cx = Math.round(lp.ox + lp.fullW / 2 - bw / 2), cy = Math.round(lp.oy + lp.fullH / 2 - bh / 2);
    const pv = new Uint8Array(bw * bh * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(cx, ch - cy - bh, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, pv);
    const ex = ren.renderRegion(ed.recipe, lp.fullW, lp.fullH, { x: cx - lp.ox, y: cy - lp.oy, w: bw, h: bh }, null, { dither: false, outSRGB: !ren.p3Canvas }, 'h');
    let s = 0, n = 0, mx = 0;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) for (let c = 0; c < 3; c++) {
      const a = pv[((bh - 1 - y) * bw + x) * 4 + c], b = ex[(y * bw + x) * 4 + c]; const e = Math.abs(a - b); s += e; n++; mx = Math.max(mx, e);
    }
    return { mean: s / n, max: mx };
  });
  console.log('preview vs export', JSON.stringify(d));
  expect(d.mean).toBeLessThan(0.6);
  expect(d.max).toBeLessThanOrEqual(3);

  // знижена роздільність лише під час перетягування
  await tab(page, 'light');
  await page.evaluate(() => {
    const ren = (window as any).app.editor.ren; const orig = ren.renderPreview.bind(ren);
    (window as any).__lr = [];
    ren.renderPreview = (r: any, v: any, o: any) => { (window as any).__lr.push(!!o?.lowRes); return orig(r, v, o); };
  });
  const tr = page.locator('.panel .sl[data-label="Експозиція"] .tr');
  const b = (await tr.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
  for (let i = 1; i <= 12; i++) { await page.mouse.move(b.x + b.width / 2 + i * 8, b.y + b.height / 2); await page.waitForTimeout(40); }
  const during = await page.evaluate(() => (window as any).__lr.slice());
  await page.mouse.up(); await page.waitForTimeout(400);
  const after = await page.evaluate(() => (window as any).__lr.slice());
  console.log('lowRes during', JSON.stringify(during), 'last after', after[after.length - 1]);
  expect(during.filter(Boolean).length).toBeGreaterThan(2);
  expect(after[after.length - 1]).toBe(false);
});

test('світлі/тіні без ореолів на різкому переході', async ({ page }) => {
  await open(page, 'step.png');
  // профіль яскравості поперек межі (x = 0.5) на рядку 0.15 і навколо темного предмета
  const prof = async (patch: string) => page.evaluate((patch) => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const r = JSON.parse(JSON.stringify(ed.recipe)); (0, eval)(patch)(r);
    const [w, h] = ren.outDims(r);
    const px = ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { dither: false, outSRGB: true }, 'h');
    const col = (x0: number, x1: number) => { let a = 0, n = 0; for (let y = Math.round(h * 0.05); y < h * 0.3; y++) for (let x = x0; x < x1; x++) { a += px[(y * w + x) * 4 + 1]; n++; } return a / n; };
    const m = w / 2;
    return { darkNear: col(m - 12, m - 3), darkFar: col(m - 300, m - 150), brightNear: col(m + 3, m + 12), brightFar: col(m + 100, m + 200) };
  }, patch);
  const base = await prof('(r) => {}');
  const pushed = await prof('(r) => { r.shadows = 100; r.highlights = -100; r.clarity = 0; }');
  console.log('base', JSON.stringify(base), 'pushed', JSON.stringify(pushed));
  expect(pushed.darkFar - base.darkFar).toBeGreaterThan(15); // тіні справді підняті
  expect(base.brightFar - pushed.brightFar).toBeGreaterThan(5); // світлі справді знижені
  // ореол: біля межі значення мають бути як далеко від неї (±4 рівні з 255)
  expect(Math.abs(pushed.darkNear - pushed.darkFar)).toBeLessThan(4);
  expect(Math.abs(pushed.brightNear - pushed.brightFar)).toBeLessThan(4);
  await page.evaluate(() => { const ed = (window as any).app.editor; const r = JSON.parse(JSON.stringify(ed.recipe)); r.shadows = 100; r.highlights = -100; ed.setRecipe(r, 'test'); });
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'tests/out/halo-step.png' });
});

test('«Авто» світла на нічному й контровому фото; пресети балансу білого', async ({ page }) => {
  for (const f of ['night.jpg', 'backlit.jpg']) {
    await open(page, f);
    await tab(page, 'light');
    const before = await rgbMean(page);
    const subj0 = await regionY(page, 0.44, 0.6, 0.56, 0.88);
    await page.locator('.panel').getByRole('button', { name: 'Авто', exact: true }).click();
    await page.waitForTimeout(400);
    const subj1 = await regionY(page, 0.44, 0.6, 0.56, 0.88);
    console.log(f, 'об’єкт у центрі Y', subj0.toFixed(1), '→', subj1.toFixed(1), JSON.stringify(await page.evaluate(() => { const r = (window as any).app.editor.recipe; return [r.exposure, r.contrast, r.highlights, r.shadows, r.whites, r.blacks]; })));
    if (f === 'backlit.jpg') expect(subj1).toBeGreaterThan(subj0 * 1.2); // об'єкт проти світла піднято, а не втоплено
    const rec = await page.evaluate(() => { const r = (window as any).app.editor.recipe; return { exposure: r.exposure, contrast: r.contrast, highlights: r.highlights, shadows: r.shadows, whites: r.whites, blacks: r.blacks }; });
    const after = await rgbMean(page);
    const Y = (m: { r: number; g: number; b: number }) => 0.23 * m.r + 0.69 * m.g + 0.08 * m.b;
    console.log(f, 'auto', JSON.stringify(rec), 'Y', Y(before).toFixed(1), '→', Y(after).toFixed(1), 'clip', after.clip.toFixed(4));
    expect(Object.values(rec).some((v) => v !== 0)).toBe(true);
    if (f === 'night.jpg') { // ніч лишається ніччю: темне тло піднято, але не до «дня»
      expect(Y(after)).toBeGreaterThan(Y(before) * 2); expect(Y(after)).toBeLessThan(90);
    } else { expect(Y(after)).toBeGreaterThan(70); expect(Y(after)).toBeLessThan(190); } // високий ключ: світле тло лишається світлим, об'єкт піднято
    expect(Math.abs(Y(after) - 118)).toBeLessThan(Math.abs(Y(before) - 118) + 1); // ближче до середнього
    expect(after.clip).toBeLessThan(0.02);
    await page.screenshot({ path: `tests/out/auto-${f.replace('.jpg', '')}.png` });
  }
  // пресети балансу білого
  await tab(page, 'color');
  const base = await rgbMean(page);
  await page.getByLabel('Пресет балансу білого').selectOption({ label: 'Лампа розжарювання' });
  await page.waitForTimeout(300);
  const tung = await rgbMean(page);
  const t1 = await page.evaluate(() => (window as any).app.editor.recipe.temp);
  await page.getByLabel('Пресет балансу білого').selectOption({ label: 'Тінь' });
  await page.waitForTimeout(300);
  const shade = await rgbMean(page);
  const t2 = await page.evaluate(() => (window as any).app.editor.recipe.temp);
  console.log('wb', t1, t2, JSON.stringify({ base, tung, shade }));
  expect(t1).toBe(-55); expect(t2).toBe(35);
  expect(tung.b - tung.r).toBeGreaterThan(base.b - base.r + 10); // холодніше
  expect(shade.r - shade.b).toBeGreaterThan(base.r - base.b + 10); // тепліше
});

test('маски на GPU: лінійний градієнт і операції додавання/віднімання/перетину', async ({ page }) => {
  await open(page, 'step.png'); // ліва половина — рівне темне тло
  await tab(page, 'masks');
  if (await page.getByLabel('Нова маска').count()) await page.getByLabel('Нова маска').click();
  await page.getByTestId('mask-radial').last().click();
  await page.waitForTimeout(200);
  const pts = [[0.2, 0.1, 0.3, 0.14], [0.2, 0.38, 0.3, 0.42], [0.2, 0.86, 0.3, 0.9]];
  // лінійний: від y=0.2 до y=0.6, +1 EV
  const lin = `(r) => { const m = r.masks[0]; m.adj.exposure = 1; m.comps = [{ id: 'l1', mode: 'add', invert: false, type: 'linear', x0: 0.25, y0: 0.2, x1: 0.25, y1: 0.6 }]; }`;
  const off = await lum(page, pts, '(r) => { r.masks = []; }');
  const on = await lum(page, pts, lin);
  const boost = on.map((v, i) => v - off[i]);
  console.log('linear boost (top, mid, bottom)', boost.map((v) => v.toFixed(1)));
  expect(boost[0]).toBeGreaterThan(15); expect(Math.abs(boost[2])).toBeLessThan(1);
  expect(boost[1]).toBeGreaterThan(2); expect(boost[1]).toBeLessThan(boost[0] - 2);

  // дві радіальні області: A (y 0.3), B (y 0.7), перетин посередині
  const P = [[0.22, 0.2, 0.28, 0.24], [0.22, 0.48, 0.28, 0.52], [0.22, 0.76, 0.28, 0.8]];
  const two = (mode: string) => `(r) => { const m = r.masks[0]; m.adj.exposure = 1;
    m.comps = [{ id: 'a', mode: 'add', invert: false, type: 'radial', cx: 0.25, cy: 0.3, rx: 0.2, ry: 0.2, angle: 0, feather: 10 },
               { id: 'b', mode: '${mode}', invert: false, type: 'radial', cx: 0.25, cy: 0.7, rx: 0.2, ry: 0.2, angle: 0, feather: 10 }]; }`;
  const o2 = await lum(page, P, '(r) => { r.masks = []; }');
  const res: Record<string, number[]> = {};
  for (const mode of ['add', 'sub', 'int']) res[mode] = (await lum(page, P, two(mode))).map((v, i) => v - o2[i]);
  console.log('ops A/mid/B', JSON.stringify(res));
  // додавання: усі три
  expect(Math.min(...res.add)).toBeGreaterThan(15);
  // віднімання: A є, середина й B — ні
  expect(res.sub[0]).toBeGreaterThan(15); expect(res.sub[1]).toBeLessThan(3); expect(res.sub[2]).toBeLessThan(1);
  // перетин: лише середина
  expect(res.int[1]).toBeGreaterThan(15); expect(res.int[0]).toBeLessThan(1); expect(res.int[2]).toBeLessThan(1);
});

test('криві повзунків світла на сірому клині (як у зрілих редакторах)', async ({ page }) => {
  await open(page, 'ramp.png');
  const L = [10, 30, 60, 118, 190, 240, 250];
  const run = (mods: Record<string, number>) => page.evaluate(([mods, L]) => {
    const ed = (window as any).app.editor; const ren = ed.ren; const r = JSON.parse(JSON.stringify(ed.recipe)); Object.assign(r, mods);
    const w = 1024, h = 8; const px = ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { dither: false, outSRGB: true }, 'h');
    return (L as number[]).map((l) => px[(4 * w + Math.round(l / 255 * (w - 1))) * 4 + 1]);
  }, [mods, L] as const);
  const base = await run({});
  const hiNeg = await run({ highlights: -100 }), hiPos = await run({ highlights: 100 });
  const shPos = await run({ shadows: 100 }), rec = await run({ exposure: 1.5, highlights: -100 }), over = await run({ exposure: 1.5 });
  console.log(JSON.stringify({ base, hiNeg, hiPos, shPos, over, rec }));
  // нуль = без змін; джерело зберігається як 8-біт Display P3 (для P3-фото iPhone), округлення sRGB→P3 у WebKit — до 2 рівнів
  for (let i = 0; i < L.length; i++) expect(Math.abs(base[i] - L[i])).toBeLessThanOrEqual(2);
  // «Світлі −100»: біле не сіріє (250 → 195…225), середній сірий майже на місці
  expect(hiNeg[6]).toBeGreaterThan(195); expect(hiNeg[6]).toBeLessThan(225);
  expect(hiNeg[4]).toBeLessThan(175); expect(hiNeg[3]).toBeGreaterThanOrEqual(108); expect(hiNeg[1]).toBe(base[1]);
  expect(hiPos[4]).toBeLessThan(245); // «Світлі +100» не вибиває верхні середні
  // «Тіні +100»: глибокі тіні піднято відчутно, середній сірий — помірно, світлі не зачеплено
  expect(shPos[1]).toBeGreaterThan(50); expect(shPos[3]).toBeLessThan(140); expect(Math.abs(shPos[5] - base[5])).toBeLessThanOrEqual(3);
  // відновлення понад 1.0: після +1.5 EV «Світлі −100» повертає градацію у вибитих світлих
  expect(over[5]).toBeGreaterThanOrEqual(254); expect(rec[5]).toBeLessThan(240); expect(rec[6]).toBeGreaterThanOrEqual(rec[5]); expect(rec[5]).toBeGreaterThan(rec[4]);
  // монотонність
  for (const c of [hiNeg, hiPos, shPos, rec]) for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1]);
});
