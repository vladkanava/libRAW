// Аудит верстки на різних iPhone: safe area (острів/виріз і індикатор), обрізаний текст, накладання, елементи за
// краєм екрана або закриті іншими, цілі дотику ≥ 44 pt — для кожного екрана, у т.ч. зі збільшеним шрифтом.
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
const FIX = path.resolve('tests/fixtures');

type Dev = { name: string; w: number; h: number; dpr: number; st: number; sb: number; sl: number; sr: number };
// Найгірші випадки safe area: застосунок з острівцем (59–62 pt згори), індикатор (34 pt), альбомна (виріз збоку).
const DEVICES: Dev[] = [
  { name: 'SE', w: 375, h: 667, dpr: 2, st: 20, sb: 0, sl: 0, sr: 0 },
  { name: 'mini', w: 375, h: 812, dpr: 3, st: 50, sb: 34, sl: 0, sr: 0 },
  { name: '16', w: 393, h: 852, dpr: 3, st: 59, sb: 34, sl: 0, sr: 0 },
  { name: 'ProMax', w: 440, h: 956, dpr: 3, st: 62, sb: 34, sl: 0, sr: 0 },
  { name: 'ProMax-land', w: 956, h: 440, dpr: 3, st: 0, sb: 21, sl: 62, sr: 62 },
];
const SCALES = (process.env.LAYOUT_SCALES ?? '1,1.35').split(',').map(Number);

/** Перевірки поточного екрана. Повертає список проблем. */
function audit(ins: { st: number; sb: number; sl: number; sr: number }) {
  const vw = innerWidth, vh = innerHeight; const out: string[] = [];
  const root: Element = document.querySelector('.sheetbg:not(.closing) > .sheet') ?? document.getElementById('app') ?? document.body;
  const vis = (e: Element) => { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return false; const r = e.getBoundingClientRect(); return r.width > 0.5 && r.height > 0.5; };
  const hiddenAnc = (e: Element) => { for (let a: Element | null = e; a; a = a.parentElement) { const cs = getComputedStyle(a); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05 || a.closest('[inert],[aria-hidden="true"]')) return true; } return false; };
  const name = (e: Element) => ((e.getAttribute('aria-label') || (e as HTMLElement).innerText || e.getAttribute('placeholder') || '') .trim().replace(/\s+/g, ' ').slice(0, 36) || e.tagName.toLowerCase() + '.' + (e as HTMLElement).className).replace(/\n/g, ' ');
  const scrollerOf = (e: Element) => { for (let a = e.parentElement; a; a = a.parentElement) { const cs = getComputedStyle(a); if (/(auto|scroll)/.test(cs.overflowX + cs.overflowY) && (a.scrollWidth > a.clientWidth + 1 || a.scrollHeight > a.clientHeight + 1)) return a; } return null; };
  // видима частина з урахуванням усіх предків, що обрізають
  const clip = (e: Element) => {
    const r = e.getBoundingClientRect(); let l = r.left, t = r.top, rr = r.right, b = r.bottom; let hard = false;
    for (let a = e.parentElement; a; a = a.parentElement) {
      const cs = getComputedStyle(a); if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const q = a.getBoundingClientRect(); const nl = Math.max(l, q.left), nt = Math.max(t, q.top), nr = Math.min(rr, q.right), nb = Math.min(b, q.bottom);
      // обрізання по осі, яку предок не прокручує, — жорстке (вміст не дістати)
      if ((nl > l + 1 || nr < rr - 1) && !/(auto|scroll)/.test(cs.overflowX)) hard = true;
      if ((nt > t + 1 || nb < b - 1) && !/(auto|scroll)/.test(cs.overflowY)) hard = true;
      l = nl; t = nt; rr = nr; b = nb;
    }
    return { l, t, r: rr, b, w: rr - l, h: b - t, full: r, hard };
  };
  const hits = (e: Element, x: number, y: number) => { const t = document.elementFromPoint(x, y); return !!t && (t === e || e.contains(t) || (t as Element).contains?.(e) && false); };
  const coverName = (x: number, y: number) => { const t = document.elementFromPoint(x, y); return t ? t.tagName.toLowerCase() + '.' + String((t as HTMLElement).className).split(' ')[0] : '—'; };
  const inter = [...root.querySelectorAll('button, input:not([type=hidden]), select, textarea, [role=tab], [role=slider], .sl .tr, .cell')].filter((e) => vis(e) && !hiddenAnc(e) && !e.closest('.stage .ov'));
  const checkEl = (e: Element, where: string) => {
    const c = clip(e); if (c.w < 1 || c.h < 1) return;
    const n = name(e);
    if (c.hard && (c.w < c.full.width - 1 || c.h < c.full.height - 1)) out.push(`${where}обрізано контейнером: «${n}» видно ${Math.round(c.w)}×${Math.round(c.h)} з ${Math.round(c.full.width)}×${Math.round(c.full.height)}`);
    if (c.l < ins.sl - 0.5 || c.r > vw - ins.sr + 0.5) out.push(`${where}за краєм/у вирізі збоку: «${n}» x ${Math.round(c.l)}–${Math.round(c.r)}`);
    if (c.t < ins.st - 0.5) out.push(`${where}під островом/статус-баром: «${n}» y ${Math.round(c.t)} < ${ins.st}`);
    if (c.b > vh - ins.sb + 0.5) out.push(`${where}під індикатором: «${n}» низ ${Math.round(c.b)} > ${vh - ins.sb}`);
    const cx = (c.l + c.r) / 2, cy = (c.t + c.b) / 2;
    if (!(e as HTMLButtonElement).disabled && cx >= 0 && cy >= 0 && cx < vw && cy < vh && !hits(e, cx, cy)) out.push(`${where}закрито: «${n}» під ${coverName(cx, cy)}`);
  };
  // 1) елементи поза прокруткою — як є; у прокрутці — спершу прокрутити до елемента (по центру), як зробив би користувач
  const saved = new Map<Element, [number, number]>();
  for (const e of inter) {
    const sc = scrollerOf(e);
    if (sc) {
      for (let a = e.parentElement; a; a = a.parentElement) if (!saved.has(a) && (a.scrollLeft || a.scrollTop || a.scrollWidth > a.clientWidth || a.scrollHeight > a.clientHeight)) saved.set(a, [a.scrollLeft, a.scrollTop]);
      e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior });
      checkEl(e, '[прокрутка] ');
    } else checkEl(e, '');
  }
  for (const [sc, [x, y]] of saved) { sc.scrollLeft = x; sc.scrollTop = y; }
  // 2) цілі дотику ≥ 44 pt (з урахуванням розширення зони дотику псевдоелементом)
  for (const e of inter) {
    if (e.matches('.cell, .sl .tr, input[type=range]')) continue;
    const r = (e.closest('label') ?? e).getBoundingClientRect(); let w = r.width, h = r.height;
    for (const p of ['::before', '::after']) { const cs = getComputedStyle(e, p); if (cs.content !== 'none' && cs.position === 'absolute') { const ex = (v: string) => -Math.min(0, parseFloat(v) || 0); w = Math.max(w, r.width + ex(cs.left) + ex(cs.right)); h = Math.max(h, r.height + ex(cs.top) + ex(cs.bottom)); } }
    if (w < 43.5 || h < 43.5) out.push(`ціль < 44: «${name(e)}» ${Math.round(w)}×${Math.round(h)}`);
  }
  // 3) текст: обрізаний (без трьох крапок) або вилазить за межі свого блоку
  const texts = [...root.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && vis(e) && !hiddenAnc(e) && !e.closest('.stage .ov, canvas, svg, .msg'));
  for (const e of texts) {
    const el = e as HTMLElement; const cs = getComputedStyle(el); const n = name(el);
    if (el.closest('input, textarea, select')) continue;
    const sc = scrollerOf(el); if (sc) for (let a = el.parentElement; a; a = a.parentElement) if (!saved.has(a)) saved.set(a, [a.scrollLeft, a.scrollTop]);
    if (sc) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior });
    const c = clip(el);
    if (c.w < 1 || c.h < 1) continue;
    if (cs.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1) out.push(cs.textOverflow === 'ellipsis' ? `скорочено «…»: «${n}»` : `обрізаний текст (ширина): «${n}» ${el.scrollWidth}>${el.clientWidth}`);
    const clamp = (cs as any).webkitLineClamp && (cs as any).webkitLineClamp !== 'none';
    if (cs.overflowY !== 'visible' && !/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 2) out.push(clamp ? `скорочено «…»: «${n}»` : `обрізаний текст (висота): «${n}» ${el.scrollHeight}>${el.clientHeight}`);
    // фактичні рядки тексту проти рамки блоку (текст, що вилазить при overflow: visible)
    const rg = document.createRange(); rg.selectNodeContents(el); const tr = rg.getBoundingClientRect(); const br = el.getBoundingClientRect();
    if (cs.overflowX === 'visible' && (tr.left < br.left - 2 || tr.right > br.right + 2)) out.push(`текст виходить за блок (ширина): «${n}» ${Math.round(tr.width)}>${Math.round(br.width)}`);
    if (cs.overflowY === 'visible' && (tr.top < br.top - 3 || tr.bottom > br.bottom + 3)) out.push(`текст виходить за блок (висота): «${n}» ${Math.round(tr.height)}>${Math.round(br.height)}`);
    if (el.closest('button, [role=tab]') && !el.closest('.pcell .nm, .li, .heal-hint')) { const tops = new Set([...rg.getClientRects()].filter((q) => q.width > 1).map((q) => Math.round(q.top / 4))); if (tops.size > 1) out.push(`підпис кнопки переноситься: «${n}»`); }
    if (c.hard && c.w < tr.width - 1 && cs.textOverflow !== 'ellipsis') out.push(`текст обрізано контейнером: «${n}»`);
    if (!sc) { if (c.t < ins.st - 0.5 && c.b > 0) out.push(`текст під островом: «${n}»`); if (c.b > vh - ins.sb + 0.5 && c.t < vh) out.push(`текст під індикатором: «${n}»`); }
  }
  for (const [sc, [x, y]] of saved) { sc.scrollLeft = x; sc.scrollTop = y; }
  // 4) інтерактивні елементи, що накладаються один на одного
  const boxes = inter.filter((e) => !scrollerOf(e)).map((e) => ({ e, r: e.getBoundingClientRect() }));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j]; if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
    const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (ox > 2 && oy > 2) out.push(`накладаються: «${name(a.e)}» і «${name(b.e)}» (${Math.round(ox)}×${Math.round(oy)})`);
  }
  for (const e of document.querySelectorAll('.panel, .sheet, .lib, #app')) if ((e as HTMLElement).scrollWidth > (e as HTMLElement).clientWidth + 1 && getComputedStyle(e).overflowX !== 'hidden') out.push(`вміст ширший за контейнер: ${(e as HTMLElement).className || e.id} ${(e as HTMLElement).scrollWidth}>${(e as HTMLElement).clientWidth}`);
  return [...new Set(out)];
}

async function setup(page: Page, d: Dev, scale: number) {
  // safe area: Chromium не емулює env(), тож задаємо ті самі змінні, що їх читає застосунок
  await page.addInitScript(({ d, scale }) => {
    localStorage.setItem('proyavka.healHint', '1');
    const css = `:root{--st:${d.st}px!important;--sb:${d.sb}px!important;--sl:${d.sl}px!important;--sr:${d.sr}px!important}#fs-probe{font-size:${17 * scale}px!important}`;
    // вставити, щойно з'явиться <head> — до запуску модулів застосунку
    const put = () => { if (!document.head || document.getElementById('lay-css')) return !!document.head; const st = document.createElement('style'); st.id = 'lay-css'; st.textContent = css; document.head.appendChild(st); return true; };
    if (!put()) { const mo = new MutationObserver(() => { if (put()) mo.disconnect(); }); mo.observe(document, { childList: true, subtree: true }); }
  }, { d, scale });
}

for (const d of DEVICES) for (const scale of SCALES) {
  test.describe(`${d.name} ${d.w}×${d.h}, шрифт ×${scale}`, () => {
    test.use({ viewport: { width: d.w, height: d.h }, deviceScaleFactor: d.dpr });
    test('верстка всіх екранів', async ({ page }) => {
      test.setTimeout(300000);
      await setup(page, d, scale);
      await page.goto('./');
      const report: string[] = [];
      const dir = `tests/out/layout/${d.name}-x${scale}`; fs.mkdirSync(dir, { recursive: true });
      const check = async (screen: string) => {
        await page.waitForTimeout(650);
        const p = await page.evaluate(audit, d);
        await page.screenshot({ path: `${dir}/${screen}.png` });
        for (const s of p) report.push(`${screen}: ${s}`);
      };
      const closeSheet = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(450); };
      await check('01-library-empty');
      const fc = page.waitForEvent('filechooser'); await page.getByTestId('import').click();
      (await fc).setFiles(['portrait.jpg', 'landscape.jpg', 'pd-portrait.jpg', 'dust.jpg'].map((f) => path.join(FIX, f)));
      await expect(page.locator('.cell')).toHaveCount(4, { timeout: 60000 });
      await page.waitForTimeout(2500);
      await check('02-library');
      await page.getByLabel('Меню').click(); await check('03-library-menu'); await closeSheet();
      await page.getByTestId('select').click(); await page.locator('.cell').nth(1).click(); await page.locator('.cell').nth(2).click();
      await check('04-library-select');
      await page.getByTestId('batch-actions').click(); await check('05-batch-sheet'); await closeSheet();
      await page.getByRole('button', { name: 'Скасувати' }).click();
      await page.locator('.cell').nth(1).click();
      await page.waitForFunction(() => (window as any).app.editor?.ready, null, { timeout: 60000 });
      for (const t of ['presets', 'crop', 'geometry', 'light', 'curves', 'color', 'mixer', 'grading', 'effects', 'detail', 'masks', 'heal']) {
        await page.locator(`.tab[data-tool="${t}"]`).click();
        await check(`10-tab-${t}`);
      }
      await page.locator('.tab[data-tool="masks"]').click();
      await page.locator('.panel button', { hasText: 'Радіальна' }).first().click();
      await check('11-mask-radial');
      await page.locator('.tab[data-tool="light"]').click();
      await page.getByLabel('Меню').click(); await check('12-editor-menu'); await closeSheet();
      await page.getByLabel('Експорт').click(); await check('13-export'); await closeSheet();
      await page.getByLabel('Історія').click(); await check('14-history'); await closeSheet();
      await page.locator('.tab[data-tool="presets"]').click();
      await page.getByText('Зберегти пресет').first().click(); await check('15-save-preset'); await closeSheet();
      fs.writeFileSync(`${dir}/report.txt`, report.join('\n') + '\n');
      console.log(`${d.name} ×${scale}: проблем ${report.length}\n` + report.slice(0, 80).join('\n'));
      expect(report).toEqual([]);
    });
  });
}

// Світла системна тема (застосунок навмисно темний — системні елементи не мають ставати світлими й нечитабельними)
// і найдовші користувацькі назви: фото, пресет, маска.
test.describe('світла тема й довгі назви', () => {
  const d = DEVICES[0]; // найменший екран
  test.use({ viewport: { width: d.w, height: d.h }, deviceScaleFactor: d.dpr, colorScheme: 'light' });
  test('довгі назви не ламають верстку; світла тема системи не змінює вигляд', async ({ page }) => {
    test.setTimeout(240000);
    await setup(page, d, 1.35);
    await page.goto('./');
    const report: string[] = []; const dir = `tests/out/layout/long-light`; fs.mkdirSync(dir, { recursive: true });
    // елементи, де довгий користувацький текст законно скорочується «…» (повна назва є в меню/аркуші)
    const okEllipsis = /^скорочено «…»: «(Карпати|Дуже довга)/;
    const check = async (screen: string) => {
      await page.waitForTimeout(650);
      const p = await page.evaluate(audit, d);
      await page.screenshot({ path: `${dir}/${screen}.png` });
      for (const s of p) if (!okEllipsis.test(s)) report.push(`${screen}: ${s}`);
    };
    const LONG = 'Карпати-серпень-2026-світанок-над-Говерлою-панорама-остаточна-версія.jpg';
    const fc = page.waitForEvent('filechooser'); await page.getByTestId('import').click();
    (await fc).setFiles([{ name: LONG, mimeType: 'image/jpeg', buffer: fs.readFileSync(path.join(FIX, 'landscape.jpg')) }]);
    await expect(page.locator('.cell')).toHaveCount(1, { timeout: 60000 });
    await page.waitForTimeout(1500);
    // системні кольори полів і прапорців — темні (color-scheme: dark), а не світлі
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toContain('dark');
    await check('01-library');
    await page.locator('.cell').first().click();
    await page.waitForFunction(() => (window as any).app.editor?.ready, null, { timeout: 60000 });
    await check('02-editor');
    await page.locator('.tab[data-tool="presets"]').click();
    await page.getByText('Зберегти пресет').first().click();
    await page.getByLabel('Назва пресета').fill('Дуже довга назва пресета для вечірніх портретів у теплому світлі');
    await check('03-save-preset-long');
    await page.getByTestId('save-preset-ok').click();
    await page.locator('.chip', { hasText: 'Мої' }).click();
    await check('04-presets-long');
    await page.locator('.tab[data-tool="masks"]').click();
    await page.locator('.panel button', { hasText: 'Радіальна' }).first().click();
    await page.evaluate(() => { const ed = (window as any).app.editor; const r = structuredClone(ed.recipe); r.masks[0].name = 'Дуже довга назва маски для неба над горами'; ed.setRecipe(r, 'test'); ed.selectTool('masks'); });
    await check('05-mask-long');
    await page.getByLabel('Експорт').click(); await check('06-export'); await page.keyboard.press('Escape');
    fs.writeFileSync(`${dir}/report.txt`, report.join('\n') + '\n');
    console.log(`довгі/світла: проблем ${report.length}\n` + report.join('\n'));
    expect(report).toEqual([]);
  });
});
