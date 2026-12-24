// Наскрізний шлях для кожного формату (JPEG, HEIC, RAW): імпорт → правки через інтерфейс (світло, колір, кадр,
// маска, відновлення плями) → скасування/повтор → перезапуск (збереження) → експорт через аркуш →
// експортований файл збігається з прев'ю на екрані.
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { unzlibSync } from 'fflate';
const FIX = path.resolve('tests/fixtures');

/** Мінімальний декодер PNG (8 біт, RGB/RGBA, без черезрядковості) — щоб браузер не застосовував кольорові профілі. */
function decodePNG(buf: Buffer) {
  let p = 8, w = 0, h = 0, ct = 0, iccName = ''; const idat: Buffer[] = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); if (d[8] !== 8 || d[12] !== 0) throw new Error('непідтримуваний PNG'); ct = d[9]; }
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'iCCP') iccName = d.toString('latin1', 0, d.indexOf(0));
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const bpp = ct === 6 ? 4 : ct === 2 ? 3 : 0; if (!bpp) throw new Error('тип кольору ' + ct);
  const z = unzlibSync(new Uint8Array(Buffer.concat(idat))); const stride = w * bpp;
  const out = new Uint8Array(w * h * 4); const prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = z[y * (stride + 1)]; const row = z.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pr = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      cur[i] = (row[i] + pr) & 255;
    }
    for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; out[o] = cur[x * bpp]; out[o + 1] = cur[x * bpp + 1]; out[o + 2] = cur[x * bpp + 2]; out[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255; }
    prev.set(cur);
  }
  return { w, h, px: out, iccName };
}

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
    // пікселі прев'ю з екрана й байти файлу; PNG декодуємо тут власним декодером — без кольорового керування браузера
    const raw = await page.evaluate(async () => {
      const ed = (window as any).app.editor; const ren = ed.ren; const gl = ren.gl as WebGL2RenderingContext;
      ed.view = { zoom: 1, panX: 0, panY: 0 };
      ren.renderPreview(ed.recipe, ed.view, { dither: false });
      const lp = ren.lastPreview; const ch = gl.drawingBufferHeight;
      const pw = lp.fullW, ph = lp.fullH; const pv = new Uint8Array(pw * ph * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(lp.ox, ch - lp.oy - ph, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, pv);
      const f: File = (window as any).__file;
      const b64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
      return { pv: b64(pv), pw, ph, file: b64(new Uint8Array(await f.arrayBuffer())), type: f.type, name: f.name };
    });
    const pv = Buffer.from(raw.pv, 'base64'); const pw = raw.pw, ph = raw.ph;
    const png = decodePNG(Buffer.from(raw.file, 'base64'));
    const ex = png.px;
    // середні блоків — у лінійному світлі: прев'ю інтерполює (збільшує малий RAW) у лінійному світлі, тож
    // середнє гамма-значень на різкому краю відрізнялося б лише через спосіб усереднення
    const lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const enc = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
    // частка пікселя на межі блоку — точне покриття, без зсуву меж блоків між роздільностями
    const G = 24; let sum = 0, mx = 0, n = 0; const all: number[] = []; let at: number[] = [];
    for (let by = 0; by < G; by++) for (let bx = 0; bx < G; bx++) for (let c = 0; c < 3; c++) {
      const avg = (src: Uint8Array, W: number, H: number, flip: boolean) => {
        const x0 = bx * W / G, x1 = (bx + 1) * W / G, y0 = by * H / G, y1 = (by + 1) * H / G; let t = 0, wt = 0;
        for (let y = Math.floor(y0); y < Math.ceil(y1); y++) { const wy = Math.min(y + 1, y1) - Math.max(y, y0); if (wy <= 0) continue;
          for (let x = Math.floor(x0); x < Math.ceil(x1); x++) { const wx = Math.min(x + 1, x1) - Math.max(x, x0); if (wx <= 0) continue;
            t += wx * wy * lin(src[((flip ? H - 1 - y : y) * W + x) * 4 + c]); wt += wx * wy; } }
        return enc(t / wt);
      };
      const a = avg(pv, pw, ph, true), b = avg(ex, png.w, png.h, false);
      const e = Math.abs(a - b); sum += e; all.push(e); if (e > mx) { mx = e; at = [bx, by, c, +a.toFixed(1), +b.toFixed(1)]; } n++;
    }
    const d = { mean: sum / n, max: mx, p99: all.sort((u, v) => u - v)[Math.floor(all.length * 0.99)], at, prev: [pw, ph], file: [png.w, png.h], type: raw.type, name: raw.name, icc: png.iccName };
    console.log(kind, 'export vs preview', JSON.stringify(d));
    expect(d.type).toBe('image/png');
    expect(d.icc).toBe(p3 ? 'Display P3' : 'sRGB'); // підпис профілю відповідає вибраному простору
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
