import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
const FIX = path.resolve('tests/fixtures');

async function exportWith(page: Page, opts: { format: string; sharpen?: string; wm?: string; pos?: string }) {
  await page.evaluate(() => { (window as any).__file = null; });
  await page.getByLabel('Експорт').click();
  const sh = page.locator('.sheetbg:not(.closing) .sheet').last();
  const pick = async (row: string, btn: string) => { await sh.locator('.row', { hasText: row }).first().locator('button', { hasText: btn }).first().click(); };
  await pick('Формат', opts.format);
  await pick('Розмір', '1080');
  await pick('Колір', 'sRGB');
  await pick('Різкість виводу', opts.sharpen ?? 'Немає');
  await sh.getByPlaceholder('Текст водяного знака').fill(opts.wm ?? '');
  if (opts.wm && opts.pos) await pick('Позиція', opts.pos);
  await sh.getByText('Підготувати файл').click();
  await expect(page.getByTestId('save-photos')).toBeVisible({ timeout: 60000 });
  await page.getByTestId('save-photos').click();
  await page.waitForFunction(() => (window as any).__file);
  await expect(page.getByTestId('save-photos')).toHaveCount(0, { timeout: 5000 });
  await page.waitForTimeout(300);
}
/** Декодований останній файл (PNG/JPEG) → статистика ділянок. */
async function decoded(page: Page) {
  return page.evaluate(async () => {
    const f: File = (window as any).__file;
    const bm = await createImageBitmap(f);
    const c = new OffscreenCanvas(bm.width, bm.height); const x = c.getContext('2d')!; x.drawImage(bm, 0, 0);
    const d = x.getImageData(0, 0, bm.width, bm.height).data; const w = bm.width, h = bm.height;
    const mean = (x0: number, y0: number, x1: number, y1: number) => { let s = 0, n = 0; for (let y = Math.floor(y0 * h); y < y1 * h; y++) for (let xx = Math.floor(x0 * w); xx < x1 * w; xx++) { const i = (y * w + xx) * 4; s += (d[i] + d[i + 1] + d[i + 2]) / 3; n++; } return s / n; };
    let lap = 0, n = 0;
    for (let y = 1; y < h - 1; y += 2) for (let xx = 1; xx < w - 1; xx += 2) { const i = (y * w + xx) * 4 + 1; lap += Math.abs(4 * d[i] - d[i - 4] - d[i + 4] - d[i - w * 4] - d[i + w * 4]); n++; }
    return { w, h, br: mean(0.7, 0.85, 0.97, 0.97), tl: mean(0.03, 0.03, 0.3, 0.15), mid: mean(0.3, 0.3, 0.7, 0.7), lap: lap / n, center: Array.from(d.slice(((h >> 1) * w + (w >> 1)) * 4, ((h >> 1) * w + (w >> 1)) * 4 + 3)), type: f.type, name: f.name, size: f.size };
  });
}

test('експорт: TIFF з ICC, водяний знак, різкість для виводу', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('./');
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.join(FIX, 'pd-aircraft-sky.jpg'));
  await page.locator('.cell').first().click();
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.evaluate(() => {
    (navigator as any).canShare = () => true;
    (navigator as any).share = async (d: any) => { (window as any).__file = d.files[0]; };
  });

  await exportWith(page, { format: 'PNG' });
  const base = await decoded(page);
  console.log('PNG', JSON.stringify({ ...base, center: base.center }));
  expect(base.w).toBe(1080); expect(base.type).toBe('image/png');

  // TIFF: заголовок, розміри, ICC, пікселі збігаються з PNG
  await exportWith(page, { format: 'TIFF' });
  const t = await page.evaluate(async () => {
    const f: File = (window as any).__file; const b = new Uint8Array(await f.arrayBuffer()); const dv = new DataView(b.buffer);
    const le = b[0] === 0x49; const u16 = (o: number) => dv.getUint16(o, le), u32 = (o: number) => dv.getUint32(o, le);
    const ifd = u32(4); const n = u16(ifd); const tags: Record<number, number> = {}; const counts: Record<number, number> = {};
    for (let i = 0; i < n; i++) { const o = ifd + 2 + i * 12; const tag = u16(o), type = u16(o + 2); counts[tag] = u32(o + 4); tags[tag] = type === 3 && u32(o + 4) === 1 ? u16(o + 8) : u32(o + 8); }
    const W = tags[256], H = tags[257], off = tags[273];
    const ci = off + ((H >> 1) * W + (W >> 1)) * 3;
    const icc = new TextDecoder().decode(b.slice(tags[34675] + 36, tags[34675] + 40));
    return { magic: String.fromCharCode(b[0], b[1]) + u16(2), W, H, comp: tags[259], spp: tags[277], iccLen: counts[34675], iccSig: icc, center: [b[ci], b[ci + 1], b[ci + 2]], name: f.name, type: f.type, size: b.length };
  });
  console.log('TIFF', JSON.stringify(t));
  expect(t.magic).toMatch(/^(MM|II)42$/);
  expect(t.W).toBe(1080); expect(t.H).toBe(base.h); expect(t.comp).toBe(1); expect(t.spp).toBe(3);
  expect(t.iccLen).toBeGreaterThan(300); expect(t.iccSig).toBe('acsp');
  expect(t.name).toMatch(/\.tif$/);
  for (let i = 0; i < 3; i++) expect(Math.abs(t.center[i] - base.center[i])).toBeLessThanOrEqual(2);

  // водяний знак у правому нижньому куті: там світліше, решта без змін
  await exportWith(page, { format: 'PNG', wm: 'ПРОЯВКА · ТЕСТ', pos: '↘' });
  const wm = await decoded(page);
  console.log('водяний знак', wm.br.toFixed(1), 'було', base.br.toFixed(1), '; ліво-верх', wm.tl.toFixed(1), base.tl.toFixed(1));
  expect(wm.br).toBeGreaterThan(base.br + 4);
  expect(Math.abs(wm.tl - base.tl)).toBeLessThan(0.5);
  await page.evaluate(async () => { const f: File = (window as any).__file; const bm = await createImageBitmap(f); const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; c.getContext('2d')!.drawImage(bm, 0, 0); (window as any).__png = c.toDataURL('image/png'); });
  const png = await page.evaluate(() => (window as any).__png as string);
  fs.writeFileSync('tests/out/export-watermark.png', Buffer.from(png.split(',')[1], 'base64'));
  // у верхньому лівому — теж працює
  await exportWith(page, { format: 'PNG', wm: 'ПРОЯВКА · ТЕСТ', pos: '↖' });
  const wm2 = await decoded(page);
  expect(wm2.tl).toBeGreaterThan(base.tl + 4); expect(Math.abs(wm2.br - base.br)).toBeLessThan(0.5);

  // різкість для виводу підсилює дрібні межі, середня яскравість та сама
  await exportWith(page, { format: 'PNG', sharpen: 'Сильна' });
  const sh = await decoded(page);
  console.log('різкість: лаплас', base.lap.toFixed(2), '→', sh.lap.toFixed(2));
  expect(sh.lap).toBeGreaterThan(base.lap * 1.15);
  expect(Math.abs(sh.mid - base.mid)).toBeLessThan(1);
});
