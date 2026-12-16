import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

async function open(page: Page, file: string) {
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, file));
  await page.locator(`.cell[aria-label="${file}"]`).click({ timeout: 60000 });
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(300);
}
/** Статистика рендеру 400 px: середнє, частка вибитих/провалених, NaN-перевірка. */
async function stats(page: Page) {
  return page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const [W, H] = ren.outDims(ed.recipe); const s = 400 / Math.max(W, H); const w = Math.round(W * s), h = Math.round(H * s);
    const px = ren.renderRegion(ed.recipe, w, h, { x: 0, y: 0, w, h }, null, { outSRGB: true, nanCheck: true }, 'h');
    let Y = 0, hi = 0, lo = 0, nan = 0;
    for (let i = 0; i < w * h; i++) {
      const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
      if (r === 255 && g === 0 && b === 255) nan++; // маркер NaN у режимі nanCheck
      const y = 0.23 * r + 0.69 * g + 0.08 * b; Y += y; if (y > 253) hi++; if (y < 2) lo++;
    }
    return { Y: Y / (w * h), hi: hi / (w * h), lo: lo / (w * h), nan };
  });
}

const SET: [string, string][] = [
  ['pd-portrait.jpg', 'портрет'], ['pd-aircraft-sky.jpg', 'небо'], ['landscape.jpg', 'пейзаж'],
  ['night.jpg', 'ніч'], ['backlit.jpg', 'контрове'], ['gradients.png', 'градієнти'], ['portrait.heic', 'HEIC'], ['synthetic.dng', 'RAW'],
];

test('набір тестових фото: Авто + типові правки, без NaN, скрини', async ({ page }) => {
  test.setTimeout(420000);
  await page.goto('./');
  const rows: string[] = [];
  for (const [f, label] of SET) {
    await open(page, f);
    await page.locator('.tab[data-tool="light"]').scrollIntoViewIfNeeded();
    await page.locator('.tab[data-tool="light"]').click();
    await page.locator('.panel').getByRole('button', { name: 'Авто', exact: true }).click();
    await page.evaluate(() => { const ed = (window as any).app.editor; const r = JSON.parse(JSON.stringify(ed.recipe)); r.clarity = 20; r.vibrance = 20; r.texture = 10; r.sharpen.amount = 40; r.nr.luma = 10; ed.setRecipe(r, 'test'); });
    await page.waitForTimeout(500);
    const st = await stats(page);
    rows.push(`${label}: Y ${st.Y.toFixed(0)}, вибито ${(st.hi * 100).toFixed(2)} %, провалено ${(st.lo * 100).toFixed(2)} %, NaN ${st.nan}`);
    expect(st.nan, f).toBe(0);
    expect(st.Y, f).toBeGreaterThan(20); expect(st.Y, f).toBeLessThan(200);
    expect(st.hi, f).toBeLessThan(0.03);
    await page.screenshot({ path: `tests/out/set-${f.replace(/\..+$/, '')}.png` });
    await page.getByRole('button', { name: 'До бібліотеки' }).click();
  }
  console.log(rows.join('\n'));
});

test('градієнти без смуг після сильних правок (дизеринг 8 біт)', async ({ page }) => {
  await page.goto('./');
  await open(page, 'gradients.png');
  const r = await page.evaluate(() => {
    const ed = (window as any).app.editor; const ren = ed.ren;
    const rec = JSON.parse(JSON.stringify(ed.recipe)); Object.assign(rec, { exposure: 0.6, contrast: 60, shadows: 50, highlights: -40, dehaze: 20 });
    const [w, h] = ren.outDims(rec);
    const px = ren.renderRegion(rec, w, h, { x: 0, y: 0, w, h }, null, { outSRGB: true, dither: true }, 'h');
    // сірий градієнт угорі: середнє по 20 рядках, далі крок між сусідніми стовпцями
    const y0 = Math.round(h * 0.03), y1 = Math.round(h * 0.2);
    const col = (x: number) => { let s = 0; for (let y = y0; y < y1; y++) s += px[(y * w + x) * 4 + 1]; return s / (y1 - y0); };
    let maxStep = 0, back = 0; let prev = col(4);
    for (let x = 5; x < w - 4; x++) { const c = col(x); maxStep = Math.max(maxStep, Math.abs(c - prev)); if (c < prev - 0.6) back++; prev = c; }
    // смуги: у сирому (без дизерингу) рядку рахуємо довжину найдовшої сходинки
    const raw = ren.renderRegion(rec, w, h, { x: 0, y: y0, w, h: 1 }, null, { outSRGB: true, dither: false }, 'h');
    let run = 1, maxRun = 1; for (let x = 1; x < w; x++) { if (raw[x * 4 + 1] === raw[(x - 1) * 4 + 1]) { run++; maxRun = Math.max(maxRun, run); } else run = 1; }
    return { w, maxStep, back, maxRun, first: col(4), last: col(w - 5) };
  });
  console.log(JSON.stringify(r));
  expect(r.back).toBe(0);            // монотонно
  expect(r.maxStep).toBeLessThan(2.5); // без стрибків (смуг)
  expect(r.last - r.first).toBeGreaterThan(150);
  await page.screenshot({ path: 'tests/out/set-gradients-strong.png' });
});
