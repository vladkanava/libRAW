// «Рідка» пігулка: дотик перетікає, вибраний варіант тягнеться пальцем із деформацією й прилипає з вібрацією;
// скло — одним шаром.
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

async function openEditor(page: Page) {
  await page.goto('./');
  await page.evaluate(() => {
    localStorage.setItem('proyavka.healHint', '1');
    (window as any).__hap = []; document.addEventListener('proyavka:haptic', (e: any) => (window as any).__hap.push(e.detail.selection ? 's' : 'snap'));
  });
  const fc = page.waitForEvent('filechooser'); await page.getByTestId('import').click(); (await fc).setFiles([path.join(FIX, 'landscape.jpg')]);
  await page.locator('.cell').first().click();
  await page.waitForFunction(() => (window as any).app.editor?.ready);
}
/** Положення пігулки й кнопок сегмента в координатах сторінки. */
const geo = (page: Page, sel: string) => page.evaluate((sel) => {
  const c = document.querySelector(sel) as HTMLElement; const p = c.querySelector(':scope > .pill') as HTMLElement;
  const pr = p.getBoundingClientRect(); const m = new DOMMatrix(getComputedStyle(p).transform);
  const b = [...c.querySelectorAll(':scope > button')].map((e) => { const r = e.getBoundingClientRect(); return { t: e.textContent, x: r.left, w: r.width, cx: r.left + r.width / 2, cy: r.top + r.height / 2, on: e.classList.contains('on'), under: e.classList.contains('under') }; });
  return { pcx: pr.left + pr.width / 2, pl: pr.left, pw: pr.width, sx: m.a, sy: m.d, lifted: p.classList.contains('lifted'), b, hap: (window as any).__hap.slice() };
}, sel);

test('сегмент: дотик перетікає; перетягування — за пальцем, з деформацією, прилипає з вібрацією', async ({ page }) => {
  await openEditor(page);
  await page.getByLabel('Експорт').click();
  const sel = '.sheetbg:not(.closing) .sheet .seg';
  await page.locator(sel).first().waitFor();
  await page.getByRole('button', { name: 'JPEG', exact: true }).click();
  await page.waitForTimeout(700);
  let g = await geo(page, sel);
  const [jpg, png, tif] = g.b;
  expect(Math.abs(g.pcx - jpg.cx)).toBeLessThan(1.5); // пігулка під вибраним
  // дотик: пігулка перетікає (у проміжку — між варіантами), а не стрибає
  await page.mouse.click(png.cx, png.cy);
  await page.waitForTimeout(70);
  g = await geo(page, sel);
  expect(g.pcx).toBeGreaterThan(jpg.cx + 3); expect(g.pcx).toBeLessThan(png.cx - 1);
  await page.waitForTimeout(700);
  g = await geo(page, sel);
  expect(Math.abs(g.pcx - g.b[1].cx)).toBeLessThan(1.5);
  expect(g.b[1].on).toBe(true);
  // перетягування з вибраного (PNG) до TIFF
  const b = g.b;
  await page.mouse.move(b[1].cx, b[1].cy); await page.mouse.down();
  for (let i = 1; i <= 4; i++) { await page.mouse.move(b[1].cx + i * 3, b[1].cy); await page.waitForTimeout(16); }
  g = await geo(page, sel);
  expect(g.lifted).toBe(true);
  expect(Math.abs(g.pcx - (b[1].cx + 12))).toBeLessThan(2.5); // іде за пальцем
  // швидкий рух — розтягується по горизонталі й стискається по вертикалі
  await page.mouse.move(b[1].cx + 40, b[1].cy, { steps: 2 });
  g = await geo(page, sel);
  console.log('stretch', g.sx.toFixed(3), g.sy.toFixed(3));
  expect(g.sx).toBeGreaterThan(g.sy + 0.04);
  // за пальцем до TIFF: підсвічено варіант під пігулкою, відчутний «тік»
  await page.mouse.move(b[2].cx, b[2].cy, { steps: 6 });
  await page.waitForTimeout(120);
  g = await geo(page, sel);
  expect(g.b[2].under).toBe(true);
  expect(g.hap).toContain('s');
  // гумовий край: далеко за останнім варіантом пігулка відстає від пальця
  await page.mouse.move(b[2].cx + 120, b[2].cy, { steps: 6 });
  g = await geo(page, sel);
  expect(g.pcx).toBeLessThan(b[2].cx + 60);
  expect(g.pcx).toBeGreaterThan(b[2].cx + 5);
  // відпустити між PNG і TIFF ближче до TIFF — прилипає до TIFF
  await page.mouse.move(b[2].cx - (b[2].cx - b[1].cx) * 0.35, b[2].cy, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  g = await geo(page, sel);
  expect(g.b[2].on).toBe(true);
  expect(Math.abs(g.pcx - g.b[2].cx)).toBeLessThan(1.5);
  expect(g.lifted).toBe(false);
  expect(g.hap).toContain('snap');
  // вибір дійсно застосовано (формат TIFF — рядок «Якість» сховано)
  await expect(page.locator('.sheetbg:not(.closing) .row', { hasText: 'Якість' })).toBeHidden();
  // відпустити біля початкового — вибір не змінюється
  const before = (await geo(page, sel)).b;
  await page.mouse.move(before[2].cx, before[2].cy); await page.mouse.down();
  await page.mouse.move(before[2].cx - 15, before[2].cy, { steps: 4 }); await page.mouse.up();
  await page.waitForTimeout(700);
  expect((await geo(page, sel)).b[2].on).toBe(true);
});

test('капсула вкладок: сенсорне перетягування пігулки вибирає інструмент і не прокручує капсулу', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'сенсорні події через CDP');
  await openEditor(page);
  await page.locator('.tab[data-tool="light"]').click();
  await page.waitForTimeout(700);
  const g = await geo(page, '.tabs');
  const light = g.b.find((x) => x.on)!; const color = g.b.find((x) => x.t?.includes('Колір'))!;
  expect(Math.abs(g.pcx - light.cx)).toBeLessThan(1.5);
  const sl0 = await page.evaluate(() => document.querySelector('.tabs')!.scrollLeft);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, x: number, y: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', light.cx, light.cy);
  const steps = 14;
  for (let i = 1; i <= steps; i++) { await touch('touchMove', light.cx + ((color.cx - light.cx) * i) / steps, light.cy); await page.waitForTimeout(16); }
  const mid = await geo(page, '.tabs');
  expect(mid.lifted).toBe(true);
  expect(Math.abs(mid.pcx - color.cx)).toBeLessThan(4);
  expect(await page.evaluate(() => document.querySelector('.tabs')!.scrollLeft)).toBeCloseTo(sl0, 0); // капсула не прокрутилась
  await touch('touchEnd', 0, 0);
  await page.waitForFunction(() => (window as any).app.editor.tool === 'color');
  await page.waitForTimeout(700);
  const end = await geo(page, '.tabs');
  expect(Math.abs(end.pcx - end.b.find((x) => x.on)!.cx)).toBeLessThan(1.5);
  // звичайний дотик по іншій вкладці — теж працює, пігулка перетікає
  await page.locator('.tab[data-tool="curves"]').click();
  await page.waitForFunction(() => (window as any).app.editor.tool === 'curves');
});

test('перебудована панель: пігулка перетікає з попереднього місця; скло — одним шаром', async ({ page }) => {
  await openEditor(page);
  await page.locator('.tab[data-tool="curves"]').click();
  const sel = '.panel .seg[aria-label]';
  await page.waitForTimeout(700);
  const g0 = await geo(page, sel);
  const target = g0.b.find((x) => !x.on)!;
  await page.mouse.click(target.cx, target.cy);
  await page.waitForTimeout(60);
  const g1 = await geo(page, sel); // панель перебудована, а пігулка ще в дорозі
  expect(Math.abs(g1.pcx - target.cx)).toBeGreaterThan(3);
  await page.waitForTimeout(700);
  const g2 = await geo(page, sel);
  expect(Math.abs(g2.pcx - g2.b.find((x) => x.on)!.cx)).toBeLessThan(1.5);
  // жодного скла всередині скла — у редакторі й в аркуші
  const layered = () => page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => {
    const bf = (el: Element) => { const cs = getComputedStyle(el) as any; const v = cs.backdropFilter || cs.webkitBackdropFilter; return v && v !== 'none'; };
    if (!bf(e) || (e as HTMLElement).offsetParent === null) return false;
    for (let a = e.parentElement; a; a = a.parentElement) if (bf(a)) return true;
    return false;
  }).map((e) => e.tagName + '.' + (e as HTMLElement).className));
  expect(await layered()).toEqual([]);
  await page.getByLabel('Експорт').click(); await page.waitForTimeout(500);
  expect(await layered()).toEqual([]);
  // фото не під склом: на полотні й сцені немає розмиття
  expect(await page.evaluate(() => { const cs = getComputedStyle(document.querySelector('.stage')!) as any; return cs.backdropFilter || 'none'; })).toBe('none');
});

test('«Менше руху»: пігулка без пружини й деформації', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'емуляція через CDP');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openEditor(page);
  await page.getByLabel('Експорт').click();
  const sel = '.sheetbg:not(.closing) .sheet .seg';
  await page.locator(sel).first().waitFor(); await page.waitForTimeout(200);
  let g = await geo(page, sel);
  await page.mouse.click(g.b[1].cx, g.b[1].cy);
  await page.waitForTimeout(40);
  g = await geo(page, sel);
  expect(Math.abs(g.pcx - g.b[1].cx)).toBeLessThan(1.5); // одразу на місці
  await page.mouse.move(g.b[1].cx, g.b[1].cy); await page.mouse.down();
  await page.mouse.move(g.b[1].cx + 50, g.b[1].cy, { steps: 2 });
  g = await geo(page, sel);
  expect(g.sx).toBeCloseTo(1, 2); expect(g.sy).toBeCloseTo(1, 2);
  await page.mouse.up();
});
