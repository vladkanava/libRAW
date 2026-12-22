// Наскрізний шлях для кожного формату (JPEG, HEIC, RAW): імпорт → правки через інтерфейс (світло, колір, кадр,
// маска, відновлення плями) → скасування/повтор → перезапуск (збереження) → експорт через аркуш →
// експортований файл збігається з прев'ю на екрані.
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

async function setNum(page: Page, label: string, v: string) {
  const sl = page.locator(`.panel .sl[data-label="${label}"]`).first();
  await sl.locator('.val').click(); await sl.locator('input').fill(v); await sl.locator('input').press('Enter');
}
const rec = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).app.editor.recipe)));
async function openPhoto(page: Page, name: string) {
  await page.locator(`.cell[aria-label="${name}"]`).click();
  await page.waitForFunction(() => { const e = (window as any).app.editor; return location.hash.startsWith('#edit') && e?.ready && e.ren?.lastPreview; }, null, { timeout: 90000 });
}

for (const [file, kind] of [['landscape.jpg', 'JPEG'], ['portrait.heic', 'HEIC'], ['synthetic.dng', 'RAW']] as const) {
  test(`повний шлях ${kind}: імпорт → правки → скасування/повтор → збереження → експорт = прев'ю`, async ({ page }) => {
    test.setTimeout(300000);
    const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('proyavka.healHint', '1');
      (navigator as any).canShare = () => true;
      (navigator as any).share = async (d: any) => { (window as any).__file = d.files[0]; };
    });
    await page.goto('./');
    const fc = page.waitForEvent('filechooser'); await page.getByTestId('import').click(); (await fc).setFiles([path.join(FIX, file)]);
    await expect(page.locator(`.cell[aria-label="${file}"]`)).toBeVisible({ timeout: 90000 });
    await openPhoto(page, file);

    // правки через інтерфейс
    await page.locator('.tab[data-tool="light"]').click();
    await setNum(page, 'Експозиція', '0.4');
    await setNum(page, 'Контраст', '25');
    await setNum(page, 'Тіні', '30');
    await page.locator('.tab[data-tool="color"]').click();
    await setNum(page, 'Температура', '12');
    await setNum(page, 'Вібрація', '20');
    await page.locator('.tab[data-tool="effects"]').click();
    await setNum(page, 'Чіткість', '15');
    // кадр: кут 3°
    await page.locator('.tab[data-tool="crop"]').click();
    await setNum(page, 'Кут', '3');
    // маска: радіальна з власною експозицією
    await page.locator('.tab[data-tool="masks"]').click();
    await page.locator('.panel button', { hasText: 'Радіальна' }).first().click();
    await setNum(page, 'Експозиція', '-0.5');
    // відновлення: дотик у кадрі
    await page.locator('.tab[data-tool="heal"]').click();
    const c = (await page.locator('.stage canvas').first().boundingBox())!;
    await page.mouse.click(c.x + c.width * 0.3, c.y + c.height * 0.3);
    await page.waitForTimeout(300);
    let r = await rec(page);
    expect([r.exposure, r.contrast, r.shadows, r.temp, r.vibrance, r.clarity, r.crop.angle]).toEqual([0.4, 25, 30, 12, 20, 15, 3]);
    expect(r.masks.length).toBe(1); expect(r.masks[0].adj.exposure).toBe(-0.5);
    expect(r.heal.length).toBe(1);

    // скасування й повтор: тричі назад, двічі вперед
    for (let i = 0; i < 3; i++) await page.getByLabel('Скасувати').click();
    r = await rec(page);
    // скасовано: пляму, експозицію маски, саму маску; кут кадру лишився
    expect([r.heal.length, r.masks.length, r.crop.angle]).toEqual([0, 0, 3]);
    for (let i = 0; i < 2; i++) await page.getByLabel('Повторити').click();
    r = await rec(page);
    expect([r.heal.length, r.masks.length, r.masks[0].adj.exposure]).toEqual([0, 1, -0.5]);
    await expect(page.locator('.toast')).toHaveText(/Повторено/);
    await page.getByLabel('Повторити').click();
    r = await rec(page);
    expect(r.heal.length).toBe(1);
    await expect(page.getByLabel('Повторити')).toBeDisabled();
    const saved = JSON.stringify(r);

    // перезапуск: правки збережено
    await page.getByLabel('До бібліотеки').click();
    await page.reload();
    await expect(page.locator(`.cell[aria-label="${file}"]`)).toBeVisible({ timeout: 60000 });
    await openPhoto(page, file);
    expect(JSON.stringify(await rec(page))).toBe(saved);

    // експорт через аркуш: PNG, оригінальний розмір, колір як у прев'ю, без різкості виводу
    const p3 = await page.evaluate(() => (window as any).app.editor.ren.p3Canvas);
    await page.getByLabel('Експорт').click();
    const sh = page.locator('.sheetbg:not(.closing) .sheet').last();
    await sh.getByRole('button', { name: 'PNG', exact: true }).click();
    await sh.getByRole('button', { name: 'Оригінал', exact: true }).click();
    await sh.getByRole('button', { name: p3 ? 'Display P3' : 'sRGB', exact: true }).click();
    await sh.getByRole('button', { name: 'Немає', exact: true }).first().click(); // метадані «Немає» не впливають на пікселі
    await sh.locator('.row', { hasText: 'Різкість виводу' }).getByRole('button', { name: 'Немає', exact: true }).click();
    await sh.getByRole('button', { name: 'Підготувати файл' }).click();
    await sh.getByTestId('save-photos').click({ timeout: 180000 });
    await page.waitForFunction(() => !!(window as any).__file, null, { timeout: 30000 });

    // порівняння: блоки 24×24 (середні) прев'ю з екрана й експортованого файлу
    const d = await page.evaluate(async () => {
      const ed = (window as any).app.editor; const ren = ed.ren; const gl = ren.gl as WebGL2RenderingContext;
      ed.view = { zoom: 1, panX: 0, panY: 0 };
      ren.renderPreview(ed.recipe, ed.view, { dither: false });
      const lp = ren.lastPreview; const ch = gl.drawingBufferHeight;
      const pw = lp.fullW, ph = lp.fullH; const pv = new Uint8Array(pw * ph * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(lp.ox, ch - lp.oy - ph, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, pv);
      const f: File = (window as any).__file;
      const bmp = await createImageBitmap(f, { colorSpaceConversion: 'none' } as any);
      const cv = new OffscreenCanvas(bmp.width, bmp.height); const cx = cv.getContext('2d')!; cx.drawImage(bmp, 0, 0);
      const ex = cx.getImageData(0, 0, bmp.width, bmp.height).data;
      // середні блоків — у лінійному світлі: прев'ю інтерполює (збільшує малий RAW) у лінійному світлі, тож
      // середнє гамма-значень на різкому краю відрізнялося б лише через спосіб усереднення
      const lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      const enc = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
      // частка пікселя на межі блоку — точне покриття, без зсуву меж блоків між роздільностями
      const G = 24; let sum = 0, mx = 0, n = 0; const all: number[] = [];
      for (let by = 0; by < G; by++) for (let bx = 0; bx < G; bx++) for (let c = 0; c < 3; c++) {
        const avg = (src: Uint8Array | Uint8ClampedArray, W: number, H: number, flip: boolean) => {
          const x0 = bx * W / G, x1 = (bx + 1) * W / G, y0 = by * H / G, y1 = (by + 1) * H / G; let t = 0, wt = 0;
          for (let y = Math.floor(y0); y < Math.ceil(y1); y++) { const wy = Math.min(y + 1, y1) - Math.max(y, y0); if (wy <= 0) continue;
            for (let x = Math.floor(x0); x < Math.ceil(x1); x++) { const wx = Math.min(x + 1, x1) - Math.max(x, x0); if (wx <= 0) continue;
              t += wx * wy * lin(src[((flip ? H - 1 - y : y) * W + x) * 4 + c]); wt += wx * wy; } }
          return enc(t / wt);
        };
        const a = avg(pv, pw, ph, true), na = 1, b = avg(ex, bmp.width, bmp.height, false), nb = 1;
        const e = Math.abs(a / na - b / nb); sum += e; all.push(e); if (e > mx) { mx = e; (globalThis as any).__mxAt = [bx, by, c, +(a / na).toFixed(1), +(b / nb).toFixed(1)]; } n++;
      }
      return { mean: sum / n, max: mx, p99: all.sort((u, v) => u - v)[Math.floor(all.length * 0.99)], at: (globalThis as any).__mxAt, prev: [pw, ph], file: [bmp.width, bmp.height], type: f.type, name: f.name };
    });
    console.log(kind, 'export vs preview', JSON.stringify(d));
    expect(d.type).toBe('image/png');
    expect(Math.abs(d.prev[0] / d.prev[1] - d.file[0] / d.file[1])).toBeLessThan(0.01); // той самий кадр
    // середня різниця блоків (0–255, середні в лінійному світлі з точним покриттям пікселів)
    // RAW: прев'ю декодується в половинному розмірі (усереднення 2×2, швидко), експорт — повне демозаїкування;
    // на крихітному тестовому DNG (557 px, прев'ю розтягує його в 4.7 раза) краї в прев'ю м'якші — допуск ширший
    const lim = kind === 'RAW' ? { mean: 0.8, p99: 5.5, max: 10 } : { mean: 0.3, p99: 1, max: 2 };
    expect(d.mean).toBeLessThan(lim.mean);
    expect(d.p99).toBeLessThan(lim.p99);
    expect(d.max).toBeLessThan(lim.max);
    expect(errors).toEqual([]);
  });
}
