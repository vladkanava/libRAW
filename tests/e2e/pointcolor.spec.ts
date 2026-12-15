import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');
type Rect = [number, number, number, number];
const rec = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).app.editor.recipe)));

async function setNum(page: Page, label: string, v: string) {
  const sl = page.locator(`.panel .sl[data-label="${label}"]`).first();
  await sl.locator('.val').click(); await sl.locator('input').fill(v); await sl.locator('input').press('Enter');
}
async function at(page: Page, q: [number, number]) {
  return page.evaluate((q) => {
    const ed = (window as any).app.editor; const lp = ed.ren.lastPreview; const c = ed.canvas.getBoundingClientRect();
    const k = c.width / ed.canvas.width;
    return [c.left + (lp.ox + q[0] * lp.fullW) * k, c.top + (lp.oy + q[1] * lp.fullH) * k] as [number, number];
  }, q);
}
/** Середні яскравість і насиченість (max−min) у ділянках: з точковим кольором (m) і без (o). */
async function regions(page: Page, rects: Rect[]) {
  return page.evaluate((rects) => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [W, H] = ren.outDims(ed.recipe); const s = 300 / Math.max(W, H); const w = Math.round(W * s), h = Math.round(H * s);
    const meas = (r: any) => {
      const px = ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { dither: false }, 'h');
      return rects.map(([x0, y0, x1, y1]) => {
        let l = 0, sat = 0, rr = 0, bb = 0, n = 0;
        for (let y = Math.floor(y0 * h); y < Math.floor(y1 * h); y++) for (let x = Math.floor(x0 * w); x < Math.floor(x1 * w); x++) {
          const i = (y * w + x) * 4; l += px[i] * 0.23 + px[i + 1] * 0.69 + px[i + 2] * 0.08; sat += Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]); rr += px[i]; bb += px[i + 2]; n++;
        }
        return { l: l / n, s: sat / n, r: rr / n, b: bb / n };
      });
    };
    const no = JSON.parse(JSON.stringify(ed.recipe)); no.pointColor = [];
    return { m: meas(ed.recipe), o: meas(no) };
  }, rects);
}

test('точковий колір: піпетка, зсув відтінку, насиченість, яскравість, діапазон', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, 'pd-aircraft-sky.jpg'));
  await page.locator('.cell[aria-label="pd-aircraft-sky.jpg"]').click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(400);
  await page.locator('.tab[data-tool="mixer"]').click();
  await page.getByRole('button', { name: '+ Піпетка' }).click();
  const p = await at(page, [0.5, 0.15]);
  await page.mouse.click(p[0], p[1]);
  let r = await rec(page);
  expect(r.pointColor.length).toBe(1);
  const pc = r.pointColor[0];
  console.log('вибрано', JSON.stringify(pc));
  // синє небо: OkLab-відтінок ~ 240–270° (−2.1…−1.4 рад), помітна хрома
  expect(pc.h).toBeGreaterThan(-2.3); expect(pc.h).toBeLessThan(-1.3); expect(pc.C).toBeGreaterThan(0.04);
  const SKY: Rect = [0.1, 0.05, 0.9, 0.3], GROUND: Rect = [0.1, 0.8, 0.9, 0.97], PLANE: Rect = [0.36, 0.53, 0.46, 0.58];
  // насиченість −100: небо сіріє, земля й білий літак не змінюються
  await setNum(page, 'Насиченість точки', '-100');
  let g = await regions(page, [SKY, GROUND, PLANE]);
  console.log('нас.', JSON.stringify(g));
  expect(g.m[0].s).toBeLessThan(g.o[0].s * 0.35);
  expect(Math.abs(g.m[1].s - g.o[1].s)).toBeLessThan(3);
  expect(Math.abs(g.m[2].l - g.o[2].l)).toBeLessThan(4);
  await setNum(page, 'Насиченість точки', '0');
  // зсув відтінку: небо стає бірюзовим/фіолетовим (змінюється співвідношення R/B), земля — ні
  await setNum(page, 'Зсув відтінку', '100');
  g = await regions(page, [SKY, GROUND]);
  console.log('відтінок', JSON.stringify(g));
  expect(Math.abs((g.m[0].r - g.m[0].b) - (g.o[0].r - g.o[0].b))).toBeGreaterThan(12);
  expect(Math.abs(g.m[1].r - g.o[1].r)).toBeLessThan(3);
  await setNum(page, 'Зсув відтінку', '0');
  // яскравість −100: небо темнішає
  await setNum(page, 'Яскравість точки', '-100');
  g = await regions(page, [SKY, GROUND]);
  expect(g.m[0].l).toBeLessThan(g.o[0].l - 15);
  expect(Math.abs(g.m[1].l - g.o[1].l)).toBeLessThan(2);
  // діапазон: вужчий зачіпає менше неба біля горизонту (світліше й менш насичене)
  const LOW: Rect = [0.1, 0.33, 0.9, 0.4];
  await setNum(page, 'Діапазон', '100');
  const wide = (await regions(page, [LOW])); const dW = wide.o[0].l - wide.m[0].l;
  await setNum(page, 'Діапазон', '0');
  const narrow = (await regions(page, [LOW])); const dN = narrow.o[0].l - narrow.m[0].l;
  console.log('діапазон: широкий', dW.toFixed(1), 'вузький', dN.toFixed(1));
  expect(dW).toBeGreaterThan(dN + 3);
  await page.screenshot({ path: 'tests/out/pointcolor.png' });
  // видалення точки
  await page.getByRole('button', { name: 'Видалити точку' }).click();
  expect((await rec(page)).pointColor.length).toBe(0);
});
