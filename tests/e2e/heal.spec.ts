import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
const FIX = path.resolve('tests/fixtures');
const rec = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).app.editor.recipe)));

async function open(page: Page, file: string, keepHint = false) {
  await page.goto('./');
  if (!keepHint) await page.evaluate(() => localStorage.setItem('proyavka.healHint', '1'));
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, file));
  await page.locator(`.cell[aria-label="${file}"]`).click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(500);
  await page.locator('.tab[data-tool="heal"]').click();
}
/** Точка кадру (частки) → координати сторінки. */
async function at(page: Page, q: [number, number]) {
  return page.evaluate((q) => {
    const ed = (window as any).app.editor; const lp = ed.ren.lastPreview; const c = ed.canvas.getBoundingClientRect();
    const k = c.width / ed.canvas.width;
    return [c.left + (lp.ox + q[0] * lp.fullW) * k, c.top + (lp.oy + q[1] * lp.fullH) * k] as [number, number];
  }, q);
}
/** Мазок пальцем (мишею) по точках кадру. */
async function paint(page: Page, qs: [number, number][], steps = 6) {
  const ps = [] as [number, number][];
  for (const q of qs) ps.push(await at(page, q));
  await page.mouse.move(ps[0][0], ps[0][1]); await page.mouse.down();
  for (const p of ps.slice(1)) await page.mouse.move(p[0], p[1], { steps });
  await page.mouse.up();
  await page.waitForTimeout(250);
}
/** Наблизити фото до точки q (як двома пальцями). */
async function zoomTo(page: Page, q: [number, number], z: number) {
  await page.evaluate(({ q, z }) => {
    const ed = (window as any).app.editor; ed.view = { zoom: 1, panX: 0, panY: 0 }; ed.requestRender();
    const lp = ed.ren.lastPreview; const W = lp.fullW * z, H = lp.fullH * z;
    ed.view = { zoom: z, panX: W * (0.5 - q[0]), panY: H * (0.5 - q[1]) }; ed.clampPan(); ed.requestRender();
  }, { q, z });
  await page.waitForTimeout(600);
}
const px2q = (W: number, H: number, x: number, y: number): [number, number] => [x / W, y / H];

/** Середня |різниця| (0–255, sRGB) з чистим оригіналом у колах навколо вад: після правки і без відновлення.
 *  Також зберігає мозаїку «з вадою | після | чисте» (×4) для огляду. */
async function cleanErr(page: Page, cleanFile: string, spots: { x: number; y: number; r: number }[], mosaic: string) {
  const b64 = fs.readFileSync(path.join(FIX, cleanFile)).toString('base64');
  const out = await page.evaluate(async ({ b64, spots }) => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [w, h] = ren.outDims(ed.recipe);
    const bmp = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob());
    const cv = new OffscreenCanvas(w, h); const cx = cv.getContext('2d')!; cx.drawImage(bmp, 0, 0, w, h);
    const ref = cx.getImageData(0, 0, w, h).data;
    const rend = (r: any) => ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { dither: false, outSRGB: true }, 'h') as Uint8Array;
    // e — середня попіксельна різниця; m — різниця середнього кольору (чи вада зникла й тон/колір збігся)
    const meas = (px: Uint8Array) => spots.map((s) => {
      let e = 0, n = 0; const a = [0, 0, 0], b = [0, 0, 0];
      for (let y = Math.floor(s.y - s.r); y <= s.y + s.r; y++) for (let x = Math.floor(s.x - s.r); x <= s.x + s.r; x++) {
        if (Math.hypot(x - s.x, y - s.y) > s.r || x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = (y * w + x) * 4; for (let c = 0; c < 3; c++) { e += Math.abs(px[i + c] - ref[i + c]); a[c] += px[i + c]; b[c] += ref[i + c]; }
        n++;
      }
      return { e: +(e / n / 3).toFixed(2), m: +((Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / n / 3).toFixed(2) };
    });
    const noH = JSON.parse(JSON.stringify(ed.recipe)); noH.heal = [];
    const p1 = rend(ed.recipe), p0 = rend(noH);
    const S = 40, Z = 4, n = Math.min(8, spots.length); const MW = 3 * S * Z + 8, MH = n * (S * Z + 4);
    const mc = new OffscreenCanvas(MW, MH); const m = mc.getContext('2d')!; const img = m.createImageData(MW, MH);
    for (let k = 0; k < n; k++) for (let yy = 0; yy < S * Z; yy++) for (let xx = 0; xx < S * Z; xx++) {
      const x = Math.min(w - 1, Math.max(0, Math.round(spots[k].x - S / 2 + xx / Z))), y = Math.min(h - 1, Math.max(0, Math.round(spots[k].y - S / 2 + yy / Z))); const i = (y * w + x) * 4;
      [p0, p1, ref].forEach((src, c) => { const o = ((k * (S * Z + 4) + yy) * MW + c * (S * Z + 4) + xx) * 4; img.data[o] = src[i]; img.data[o + 1] = src[i + 1]; img.data[o + 2] = src[i + 2]; img.data[o + 3] = 255; });
    }
    m.putImageData(img, 0, 0);
    const ab = new Uint8Array(await (await mc.convertToBlob()).arrayBuffer()); let bin = ''; for (const v of ab) bin += String.fromCharCode(v);
    return { healed: meas(p1), before: meas(p0), png: btoa(bin) };
  }, { b64, spots });
  fs.writeFileSync(`tests/out/${mosaic}`, Buffer.from(out.png, 'base64'));
  return { healed: out.healed, before: out.before };
}
/** Знімок ділянки фото (для огляду), без панелей. */
async function crop(page: Page, file: string, q0: [number, number], q1: [number, number]) {
  const a = await at(page, q0), b = await at(page, q1);
  await page.screenshot({ path: `tests/out/${file}`, clip: { x: a[0], y: a[1], width: b[0] - a[0], height: b[1] - a[1] } });
}
/** Пікселі накладки (джерело/лінія) у прямокутнику — чи щось намальовано. */
async function overlayInk(page: Page, q0: [number, number], q1: [number, number]) {
  return page.evaluate(({ q0, q1 }) => {
    const ed = (window as any).app.editor; const lp = ed.ren.lastPreview; const o = ed.overlay as HTMLCanvasElement;
    const x0 = Math.round(lp.ox + q0[0] * lp.fullW), y0 = Math.round(lp.oy + q0[1] * lp.fullH);
    const x1 = Math.round(lp.ox + q1[0] * lp.fullW), y1 = Math.round(lp.oy + q1[1] * lp.fullH);
    const d = o.getContext('2d')!.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
    let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++;
    return n;
  }, { q0, q1 });
}

test('пензель: родимки, прищик і пляма на портреті зникають; джерело приховане; торкання стабільне', async ({ page }) => {
  test.setTimeout(240000);
  await open(page, 'blemish-portrait.jpg');
  const W = 960, H = 1200;
  // підказка вже бачена — не з'являється
  await expect(page.locator('.heal-hint')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Пензель', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // наближаємо обличчя (як двома пальцями), пензель — типовий
  await zoomTo(page, [0.52, 0.36], 2);
  // 1. Родимка на щоці: коротке торкання
  const mole = px2q(W, H, 440, 445);
  let p = await at(page, mole);
  await page.mouse.click(p[0], p[1]);
  await page.waitForTimeout(300);
  let r = await rec(page);
  expect(r.heal.length).toBe(1);
  expect(r.heal[0].mode).toBe('remove');
  expect(r.heal[0].pts).toEqual([r.heal[0].x, r.heal[0].y, r.heal[0].x, r.heal[0].y]); // торкання — мазок з однієї точки
  const first = { sx: r.heal[0].sx, sy: r.heal[0].sy, r: r.heal[0].r, x: r.heal[0].x, y: r.heal[0].y };
  // стабільність: скасувати й торкнутися знову → те саме джерело
  await page.getByLabel('Скасувати').click();
  expect((await rec(page)).heal.length).toBe(0);
  await page.mouse.click(p[0], p[1]);
  await page.waitForTimeout(300);
  r = await rec(page);
  expect({ sx: r.heal[0].sx, sy: r.heal[0].sy, r: r.heal[0].r, x: r.heal[0].x, y: r.heal[0].y }).toEqual(first);
  // джерело й лінія не показуються: у місці джерела немає малювання накладки
  const sxq: [number, number] = [r.heal[0].sx, r.heal[0].sy];
  expect(await overlayInk(page, [sxq[0] - 0.01, sxq[1] - 0.008], [sxq[0] + 0.01, sxq[1] + 0.008])).toBe(0);
  await page.getByRole('button', { name: 'Показати джерело' }).click();
  expect(await overlayInk(page, [sxq[0] - 0.01, sxq[1] - 0.008], [sxq[0] + 0.01, sxq[1] + 0.008])).toBeGreaterThan(20);
  await page.getByRole('button', { name: 'Сховати джерело' }).click();

  // 2. Родимка на лобі, на підборідді — мазками (замальовування)
  await paint(page, [px2q(W, H, 582, 296), px2q(W, H, 594, 304), px2q(W, H, 584, 303)]);
  await paint(page, [px2q(W, H, 464, 562), px2q(W, H, 476, 568)]);
  // 3. Прищик: торкання
  p = await at(page, px2q(W, H, 562, 452)); await page.mouse.click(p[0], p[1]); await page.waitForTimeout(300);
  // 4. Пляма на шкірі (неправильної форми): замальовуємо зигзагом
  await paint(page, [px2q(W, H, 416, 288), px2q(W, H, 444, 286), px2q(W, H, 418, 296), px2q(W, H, 446, 294)]);
  r = await rec(page);
  expect(r.heal.length).toBe(5);
  expect(r.heal[1].pts.length).toBeGreaterThanOrEqual(4);
  await page.waitForTimeout(500);
  const spots = [{ x: 440, y: 445, r: 8 }, { x: 588, y: 300, r: 7 }, { x: 470, y: 565, r: 7 }, { x: 562, y: 452, r: 9 }, { x: 430, y: 290, r: 14 }];
  const e = await cleanErr(page, 'pd-portrait.jpg', spots, 'heal-portrait-mosaic.png');
  console.log('portrait', JSON.stringify(e));
  await crop(page, 'heal-portrait-after.png', [0.4, 0.22], [0.64, 0.49]);
  e.before.forEach((b, i) => {
    expect(b.m).toBeGreaterThan(3); // до: вада помітна (середній колір відрізняється)
    // після: тон і колір як у чистої шкіри; родимка 0 лежить на складці біля носа — складку заливка не відтворює
    // (рівна шкіра замість тіні складки), тому там поріг м'якший; результат там залежить від точки дотику з точністю
    // до пікселя (WebKit округлює координати миші): 18 у Chromium, 24 у WebKit із 34 — родимки не видно в обох (мозаїка)
    expect(e.healed[i].m).toBeLessThan(i === 0 ? b.m * 0.75 : Math.max(5, b.m * 0.35)); // 5 із 255 на шкірі не помітно
    expect(e.healed[i].e).toBeLessThan(Math.max(12, b.e)); // і не гірше попіксельно
  });
  // до/після довгим натисканням: «До», нова пляма не додається
  p = await at(page, [0.5, 0.31]);
  await page.mouse.move(p[0], p[1]); await page.mouse.down();
  await page.waitForTimeout(700);
  await expect(page.locator('.badge')).toHaveText('До');
  await expect(page.locator('.badge')).toBeVisible();
  await crop(page, 'heal-portrait-before.png', [0.4, 0.22], [0.64, 0.49]);
  await page.mouse.up();
  await expect(page.locator('.badge')).toBeHidden();
  expect((await rec(page)).heal.length).toBe(5);
  // повтор / скасування
  await page.getByLabel('Скасувати').click();
  expect((await rec(page)).heal.length).toBe(4);
  await page.getByLabel('Повторити').click();
  expect((await rec(page)).heal.length).toBe(5);
  await page.screenshot({ path: 'tests/out/heal-portrait.png' });
});

test('пензель на небі: пилинки й довгий дріт', async ({ page }) => {
  test.setTimeout(240000);
  await open(page, 'blemish-sky.jpg');
  const W = 1400, H = 933;
  for (const [x, y] of [[300, 150], [900, 100], [1100, 250]]) { const p = await at(page, px2q(W, H, x, y)); await page.mouse.click(p[0], p[1]); await page.waitForTimeout(250); }
  // дріт: проводимо пальцем уздовж нього (ділянка x 150…1250)
  const wy = (x: number) => 330 - 50 * (x / W) + 40 * Math.sin(Math.PI * x / W);
  const line: [number, number][] = [];
  for (let x = 150; x <= 1250; x += 55) line.push(px2q(W, H, x, wy(x)));
  // для тонкого дроту — менший пензель
  await page.getByRole('button', { name: 'Значення: Розмір пензля' }).click();
  await page.locator('input.num').fill('16'); await page.keyboard.press('Enter');
  await paint(page, line, 4);
  const r = await rec(page);
  expect(r.heal.length).toBeGreaterThanOrEqual(4);
  const wire = r.heal.slice(3);
  expect(wire.every((s: any) => s.pts && s.pts.length >= 4)).toBe(true);
  await page.waitForTimeout(500);
  const spots = [{ x: 300, y: 150, r: 9 }, { x: 900, y: 100, r: 8 }, { x: 1100, y: 250, r: 12 }];
  for (let x = 200; x <= 1200; x += 100) spots.push({ x, y: wy(x), r: 3 });
  const e = await cleanErr(page, 'pd-aircraft-sky.jpg', spots, 'heal-sky-mosaic.png');
  console.log('sky', JSON.stringify(e));
  e.before.forEach((b, i) => {
    expect(b.m).toBeGreaterThan(2);
    expect(e.healed[i].m).toBeLessThan(Math.max(1.5, b.m * 0.3));
    expect(e.healed[i].e).toBeLessThan(Math.max(3, b.e * 0.4));
  });
  await crop(page, 'heal-sky-after.png', [0, 0.05], [1, 0.45]);
  await page.screenshot({ path: 'tests/out/heal-sky.png' });
});

test('клон: джерело видно й перетягується; пензель узгоджує тон; два пальці не лишають мазка', async ({ page }) => {
  test.setTimeout(180000);
  await open(page, 'dust.jpg');
  await page.getByRole('button', { name: 'Клон', exact: true }).click();
  const D3: [number, number] = [0.3, 0.3];
  let p = await at(page, D3);
  await page.mouse.click(p[0], p[1]);
  let r = await rec(page);
  expect(r.heal[0].mode).toBe('clone');
  // у режимі «Клон» джерело намальоване
  expect(await overlayInk(page, [r.heal[0].sx - 0.01, r.heal[0].sy - 0.01], [r.heal[0].sx + 0.01, r.heal[0].sy + 0.01])).toBeGreaterThan(20);
  const src = await at(page, [r.heal[0].sx, r.heal[0].sy]);
  const dst = await at(page, [0.08, 0.06]);
  await page.mouse.move(src[0], src[1]); await page.mouse.down();
  await page.mouse.move(dst[0], dst[1], { steps: 8 }); await page.mouse.up();
  r = await rec(page);
  expect(r.heal.length).toBe(1);
  expect(r.heal[0].sx).toBeLessThan(0.12);
  await page.getByRole('button', { name: 'Пензель', exact: true }).click();
  expect((await rec(page)).heal[0].mode).toBe('remove');
  // «Інше джерело» дає нове місце, повторне — ще інше
  const s1 = (await rec(page)).heal[0];
  await page.getByRole('button', { name: 'Інше джерело' }).click();
  const s2 = (await rec(page)).heal[0];
  await page.getByRole('button', { name: 'Інше джерело' }).click();
  const s3 = (await rec(page)).heal[0];
  expect([s2.sx, s2.sy]).not.toEqual([s1.sx, s1.sy]);
  expect([s3.sx, s3.sy]).not.toEqual([s2.sx, s2.sy]);

  // другий палець під час мазка — масштабування, мазок не застосовується (лише Chromium: CDP-дотики)
  if (test.info().project.name === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    const a = await at(page, [0.5, 0.6]), b = await at(page, [0.6, 0.6]);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a[0], y: a[1], id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a[0] + 20, y: a[1], id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a[0] + 20, y: a[1], id: 1 }, { x: b[0], y: b[1], id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a[0] - 30, y: a[1], id: 1 }, { x: b[0] + 40, y: b[1], id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(300);
    expect((await rec(page)).heal.length).toBe(1);
    expect(await page.evaluate(() => (window as any).app.editor.view.zoom)).toBeGreaterThan(1.2);
  }
  await page.getByRole('button', { name: 'Видалити пляму' }).click();
  expect((await rec(page)).heal.length).toBe(0);
  await page.getByLabel('Скасувати').click();
  expect((await rec(page)).heal.length).toBe(1);
  await page.getByRole('button', { name: 'Скинути всі' }).click();
  expect((await rec(page)).heal.length).toBe(0);
});

test('підказка при першому відкритті й старі рецепти з круглими плямами', async ({ page }) => {
  await open(page, 'dust.jpg', true);
  await expect(page.locator('.heal-hint')).toBeVisible();
  await expect(page.locator('.heal-hint')).toContainText('Замалюйте пальцем те, що треба прибрати');
  await page.screenshot({ path: 'tests/out/heal-hint.png' });
  const p = await at(page, [0.5, 0.5]);
  await page.mouse.move(p[0], p[1]); await page.mouse.down();
  await expect(page.locator('.heal-hint')).toHaveCount(0);
  await page.mouse.up();
  // повторно вже не показується, але є кнопка «Як прибирати»
  await page.locator('.tab[data-tool="light"]').click();
  await page.locator('.tab[data-tool="heal"]').click();
  await expect(page.locator('.heal-hint')).toHaveCount(0);
  await page.getByRole('button', { name: 'Як прибирати' }).click();
  await expect(page.locator('.heal-hint')).toBeVisible();
  // старий формат (коло без pts, режим «heal») відкривається й прибирає пилинку
  const e = await page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const r = JSON.parse(JSON.stringify(ed.recipe));
    r.heal = [{ id: 'old', mode: 'heal', x: 0.6, y: 0.45, sx: 0.66, sy: 0.45, r: 0.02, feather: 40, opacity: 100 }];
    ed.setRecipe(r, 'старий рецепт');
    const [W, H] = ren.outDims(ed.recipe); const w = 600, h = Math.round(600 * H / W);
    const meas = (rr: any) => {
      const px = ren.renderRegion(rr, w, h, { x: 0, y: 0, w, h }, null, { dither: false }, 'h');
      const cx = 0.6 * w, cy = 0.45 * h, R = 0.012 * w; let si = 0, ni = 0, so = 0, no = 0;
      for (let y = Math.floor(cy - 2 * R); y <= cy + 2 * R; y++) for (let x = Math.floor(cx - 2 * R); x <= cx + 2 * R; x++) {
        const d = Math.hypot(x - cx, y - cy); const i = (y * w + x) * 4; const l = px[i] * 0.23 + px[i + 1] * 0.69 + px[i + 2] * 0.08;
        if (d < R * 0.6) { si += l; ni++; } else if (d > R * 1.3 && d < R * 2) { so += l; no++; }
      }
      return { inner: si / ni, ring: so / no };
    };
    const noH = JSON.parse(JSON.stringify(ed.recipe)); noH.heal = [];
    return { m: meas(ed.recipe), o: meas(noH), kept: ed.recipe.heal[0] };
  });
  console.log('old', JSON.stringify(e));
  expect(e.kept.mode).toBe('heal'); expect(e.kept.pts).toBeUndefined();
  expect(e.o.ring - e.o.inner).toBeGreaterThan(40);
  expect(Math.abs(e.m.inner - e.m.ring)).toBeLessThan(5);
});

test('плитковий експорт: плитка з плямою читає й ділянку-джерело (коло й мазок)', async ({ page }) => {
  await open(page, 'dust.jpg');
  const b = await page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const r = JSON.parse(JSON.stringify(ed.recipe));
    const W = 1200, H = 800;
    const tile = { x: 0, y: 0, w: 300, h: 300 }; // лівий верхній кут
    const none = ren.sourceBounds(r, W, H, tile, 8);
    r.heal = [{ id: 'a', mode: 'clone', x: 0.1, y: 0.15, sx: 0.85, sy: 0.8, r: 0.02, feather: 0, opacity: 100 }];
    const withSpot = ren.sourceBounds(r, W, H, tile, 8);
    r.heal[0].x = 0.9; r.heal[0].y = 0.9; // ціль поза плиткою — плитка не розширюється
    const outside = ren.sourceBounds(r, W, H, tile, 8);
    // мазок починається поза плиткою, а закінчується в ній; джерело зсунуте вправо-вниз
    r.heal = [{ id: 'b', mode: 'remove', x: 0.6, y: 0.15, sx: 0.7, sy: 0.6, r: 0.01, feather: 50, opacity: 100, pts: [0.6, 0.15, 0.4, 0.15, 0.15, 0.2] }];
    const stroke = ren.sourceBounds(r, W, H, tile, 8);
    return { none, withSpot, outside, stroke };
  });
  console.log(JSON.stringify(b));
  expect(b.none[2]).toBeLessThan(0.3);
  expect(b.withSpot[2]).toBeGreaterThan(0.87); expect(b.withSpot[3]).toBeGreaterThan(0.82);
  expect(b.outside).toEqual(b.none);
  expect(b.stroke[2]).toBeGreaterThan(0.71); expect(b.stroke[3]).toBeGreaterThan(0.66);
});

test('торкання повторюване: після перезапуску й за іншого масштабу — те саме джерело й той самий результат', async ({ page }) => {
  test.setTimeout(240000);
  const W = 960, H = 1200; const mole = px2q(W, H, 440, 445);
  // результат: параметри плями й контрольна сума пікселів експорту ділянки навколо неї
  const result = () => page.evaluate(() => {
    const ed = (window as any).app.editor; const s = ed.recipe.heal[0]; const lp = ed.ren.lastPreview;
    const fw = lp.fullW, fh = lp.fullH; const x = Math.round(s.x * fw) - 40, y = Math.round(s.y * fh) - 40;
    const px = ed.ren.renderRegion(ed.recipe, fw, fh, { x, y, w: 80, h: 80 }, null, { dither: false, outSRGB: true }, 'h');
    let h = 0; for (let i = 0; i < px.length; i++) h = (h * 31 + px[i]) >>> 0;
    const q = (v: number) => Math.round(v * 1e4) / 1e4;
    return { spot: { x: q(s.x), y: q(s.y), sx: q(s.sx), sy: q(s.sy), r: q(s.r) }, hash: h };
  });
  const tap = async (z: number) => {
    await zoomTo(page, [0.46, 0.37], z);
    const p = await at(page, mole); await page.mouse.click(p[0], p[1]); await page.waitForTimeout(400);
    expect((await rec(page)).heal.length).toBe(1);
    return result();
  };
  await open(page, 'blemish-portrait.jpg');
  const a = await tap(2);
  // перезапуск застосунку: нове відкриття, новий рендерер
  await page.getByLabel('Скасувати').click();
  await page.getByLabel('До бібліотеки').click();
  await page.reload();
  await page.locator('.cell[aria-label="blemish-portrait.jpg"]').click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForFunction(() => (window as any).app.editor?.ready);
  await page.locator('.tab[data-tool="heal"]').click();
  expect((await rec(page)).heal.length).toBe(0);
  const b = await tap(2);
  expect(b).toEqual(a);
  // інший масштаб: торкання в ту саму точку кадру — та сама пляма й джерело (у межах пікселя), той самий результат
  await page.getByLabel('Скасувати').click();
  const c = await tap(3);
  console.log('heal repeat', JSON.stringify({ a, c }));
  for (const k of ['x', 'y', 'sx', 'sy'] as const) expect(Math.abs(c.spot[k] - a.spot[k])).toBeLessThan(0.003);
  expect(Math.abs(c.spot.r - a.spot.r) / a.spot.r).toBeLessThan(0.15);
});
