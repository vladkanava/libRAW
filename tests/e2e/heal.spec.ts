import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');
const rec = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).app.editor.recipe)));

async function open(page: Page, file: string) {
  await page.goto('./');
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
/** Відхилення рендеру в колі від середнього кільця навколо (0–255) і від того ж місця без плям. */
async function spotErr(page: Page, q: [number, number], rr: number) {
  return page.evaluate(({ q, rr }) => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [W, H] = ren.outDims(ed.recipe); const s = 600 / Math.max(W, H); const w = Math.round(W * s), h = Math.round(H * s);
    const meas = (r: any) => {
      const px = ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { dither: false }, 'h');
      const cx = q[0] * w, cy = q[1] * h, R = rr * Math.max(w, h);
      let si = 0, ni = 0, so = 0, no = 0;
      for (let y = Math.floor(cy - 2 * R); y <= cy + 2 * R; y++) for (let x = Math.floor(cx - 2 * R); x <= cx + 2 * R; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const d = Math.hypot(x - cx, y - cy); const i = (y * w + x) * 4; const l = px[i] * 0.23 + px[i + 1] * 0.69 + px[i + 2] * 0.08;
        if (d < R * 0.6) { si += l; ni++; } else if (d > R * 1.3 && d < R * 2) { so += l; no++; }
      }
      return { inner: si / ni, ring: so / no };
    };
    const noH = JSON.parse(JSON.stringify(ed.recipe)); noH.heal = [];
    return { m: meas(ed.recipe), o: meas(noH) };
  }, { q, rr });
}

/** Середня |різниця| пікселів у колі з тим самим колом, зсунутим на dx (період текстури): до і після. */
async function periodErr(page: Page, q: [number, number], rr: number, dx: number) {
  return page.evaluate(({ q, rr, dx }) => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [W, H] = ren.outDims(ed.recipe); const w = W, h = H;
    const meas = (r: any) => {
      const px = ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { dither: false }, 'h');
      const cx = q[0] * w, cy = q[1] * h, R = rr * Math.max(w, h), sh = Math.round(dx * w);
      let e = 0, n = 0;
      for (let y = Math.floor(cy - R); y <= cy + R; y++) for (let x = Math.floor(cx - R); x <= cx + R; x++) {
        if (Math.hypot(x - cx, y - cy) > R) continue;
        const i = (y * w + x) * 4, j = (y * w + x + sh) * 4;
        for (let c = 0; c < 3; c++) e += Math.abs(px[i + c] - px[j + c]);
        n += 3;
      }
      return e / n;
    };
    const noH = JSON.parse(JSON.stringify(ed.recipe)); noH.heal = [];
    return { m: meas(ed.recipe), o: meas(noH) };
  }, { q, rr, dx });
}

test('відновлення: видалення пилинок, тонове узгодження, клон, перетягування джерела', async ({ page }) => {
  test.setTimeout(180000);
  await open(page, 'dust.jpg');
  // 1. Видалення (типовий режим): торкання пилинки
  const D1: [number, number] = [0.6, 0.45];
  let p = await at(page, D1);
  await page.mouse.click(p[0], p[1]);
  let r = await rec(page);
  expect(r.heal.length).toBe(1);
  expect(r.heal[0].mode).toBe('remove');
  const s0 = r.heal[0];
  // джерело не перекриває ціль і лежить у кадрі
  const asp = 1200 / 1200, aspY = 800 / 1200;
  expect(Math.hypot((s0.sx - s0.x) * asp, (s0.sy - s0.y) * aspY)).toBeGreaterThan(2 * s0.r);
  // пилинка радіусом 16 px із 1200 → радіус плями за замовчуванням має її покрити
  expect(s0.r * 1200).toBeGreaterThan(18);
  await page.waitForTimeout(400);
  let e = await spotErr(page, D1, 0.012);
  console.log('remove', JSON.stringify(e));
  expect(e.o.ring - e.o.inner).toBeGreaterThan(40); // до: темна пляма
  expect(Math.abs(e.m.inner - e.m.ring)).toBeLessThan(5); // після: зливається з оточенням
  await page.screenshot({ path: 'tests/out/heal-remove.png' });

  // 2. Відновлення на текстурі (смуги): структура підбирається за кільцем
  await page.getByRole('button', { name: 'Відновлення', exact: true }).click();
  const D2: [number, number] = [0.5, 0.85];
  p = await at(page, D2);
  await page.mouse.click(p[0], p[1]);
  r = await rec(page);
  expect(r.heal.length).toBe(2);
  expect(r.heal[1].mode).toBe('heal');
  // смуги мають період 2π·9 px по x: чиста текстура збігається сама з собою через період
  const pe = await periodErr(page, D2, 0.011, (2 * Math.PI * 9) / 1200);
  console.log('heal texture', JSON.stringify(pe));
  expect(pe.o).toBeGreaterThan(30);
  expect(pe.m).toBeLessThan(12);

  // 3. Клон зі зсунутим у темнішу ділянку джерелом: без тонового узгодження → помітно; з відновленням → ні
  await page.getByRole('button', { name: 'Клон', exact: true }).click();
  const D3: [number, number] = [0.3, 0.3];
  p = await at(page, D3);
  await page.mouse.click(p[0], p[1]);
  r = await rec(page);
  expect(r.heal[2].mode).toBe('clone');
  // тягнемо коло-джерело далеко вгору-ліворуч (інший тон градієнта)
  const src = await at(page, [r.heal[2].sx, r.heal[2].sy]);
  const dst = await at(page, [0.08, 0.06]);
  await page.mouse.move(src[0], src[1]); await page.mouse.down();
  await page.mouse.move(dst[0], dst[1], { steps: 8 }); await page.mouse.up();
  r = await rec(page);
  expect(r.heal[2].sx).toBeLessThan(0.12);
  const eClone = await spotErr(page, D3, 0.01);
  // перемикаємо цю пляму в «Відновлення» — тон підлаштовується
  await page.getByRole('button', { name: 'Відновлення', exact: true }).click();
  expect((await rec(page)).heal[2].mode).toBe('heal');
  const eHeal = await spotErr(page, D3, 0.01);
  console.log('clone vs heal', JSON.stringify(eClone), JSON.stringify(eHeal));
  expect(Math.abs(eClone.m.inner - eClone.o.ring)).toBeGreaterThan(10);
  expect(Math.abs(eHeal.m.inner - eHeal.o.ring)).toBeLessThan(4);
  await page.screenshot({ path: 'tests/out/heal-all.png' });

  // 4. Видалити пляму, скасувати, скинути всі
  await page.getByRole('button', { name: 'Видалити пляму' }).click();
  expect((await rec(page)).heal.length).toBe(2);
  await page.getByLabel('Скасувати').click();
  expect((await rec(page)).heal.length).toBe(3);
  await page.getByRole('button', { name: 'Скинути всі' }).click();
  expect((await rec(page)).heal.length).toBe(0);
});

test('плитковий експорт: плитка з плямою читає й ділянку-джерело', async ({ page }) => {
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
    return { none, withSpot, outside };
  });
  console.log(JSON.stringify(b));
  expect(b.none[2]).toBeLessThan(0.3);
  expect(b.withSpot[2]).toBeGreaterThan(0.87); expect(b.withSpot[3]).toBeGreaterThan(0.82);
  expect(b.outside).toEqual(b.none);
});

