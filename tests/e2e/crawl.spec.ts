// «Павук»: обходить усі екрани, вкладки й аркуші, натискає КОЖНУ видиму кнопку з чистого стану й перевіряє,
// що вона щось робить (рецепт, аркуш, тост, вибір файлу, завантаження, перехід, зміна панелі), без помилок JS.
// Результат — інвентар tests/out/inventory.md (екрани, кнопки, повзунки, перемикачі, поля) і список мертвих кнопок.
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
const FIX = path.resolve('tests/fixtures');

type Ctx = { name: string; enter: (page: Page) => Promise<void>; root: string };
type Row = { ctx: string; label: string; effect: string };

async function importFiles(page: Page, files: string[]) {
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(files.map((f) => path.join(FIX, f)));
  await expect(page.locator('.cell')).toHaveCount(files.length, { timeout: 60000 });
}
const ed = (page: Page, js: string) => page.evaluate(`(() => { const ed = window.app.editor; ${js} })()`);

/** Стан, за яким видно наслідок натискання. */
async function snap(page: Page) {
  return page.evaluate(() => {
    const w = window as any; const e = w.app?.editor;
    const inEd = location.hash.startsWith('#edit');
    return {
      hash: location.hash,
      recipe: inEd && e ? JSON.stringify(e.recipe) : '',
      tool: inEd && e ? e.tool : '',
      view: inEd && e ? JSON.stringify(e.view) + e.before + e.showClip + e.showHist + (e.maskShow ?? '') : '',
      sheets: [...document.querySelectorAll('.sheetbg:not(.closing) .sheet')].map((s) => s.getAttribute('aria-label')).join('|'),
      toast: document.querySelector('.toast')?.textContent ?? '',
      app: (document.getElementById('app')?.innerHTML.length ?? 0) + ':' + [...document.querySelectorAll('.on, .sel, [aria-pressed="true"], .hidden, [hidden], [disabled]')].length,
      store: JSON.stringify(Object.keys(localStorage).sort().map((k) => k + '=' + localStorage.getItem(k)?.length)),
      cls: document.documentElement.className,
      focus: document.activeElement ? document.activeElement.tagName + '.' + document.activeElement.className : '',
    };
  });
}

test('павук: кожна кнопка кожного екрана щось робить, без помилок', async ({ page }) => {
  test.setTimeout(1500000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let chooser = 0, downloads = 0;
  page.on('filechooser', () => { chooser++; });
  page.on('download', () => { downloads++; });
  await page.addInitScript(() => {
    // share/вібрація в headless недоступні — рахуємо виклики як наслідок
    (window as any).__shared = 0;
    (navigator as any).share = async () => { (window as any).__shared++; };
    (navigator as any).canShare = () => true;
    localStorage.setItem('proyavka.healHint', '1');
  });
  await page.goto('./');
  await importFiles(page, ['landscape.jpg', 'portrait.jpg']);
  const pid = await page.evaluate(() => (window as any).app.visiblePhotos().find((p: any) => p.name === 'landscape.jpg').id);
  const base = { exposure: 0.3 } as const;

  const closeSheets = async () => {
    for (let i = 0; i < 4; i++) {
      const n = await page.locator('.sheetbg:not(.closing)').count(); if (!n) break;
      await page.locator('.sheetbg:not(.closing)').last().click({ position: { x: 8, y: 8 } }).catch(() => {});
      await page.waitForTimeout(60);
    }
    await page.evaluate(() => document.querySelectorAll('.sheetbg').forEach((e) => e.remove()));
  };
  const toLibrary = async () => {
    await closeSheets();
    if (await page.evaluate(() => location.hash.startsWith('#edit'))) { await page.getByLabel('До бібліотеки').click(); }
    await page.evaluate(() => { const a = (window as any).app; a.selecting = false; a.selected.clear(); a.filter = { kind: 'all' }; a.renderTop(); a.renderChips(); a.renderGrid(); });
    await expect(page.locator('.cell').first()).toBeVisible();
  };
  const toEditor = async (tool: string) => {
    await closeSheets();
    if (!(await page.evaluate((id) => location.hash === '#edit/' + id, pid))) {
      await toLibrary();
      await page.locator('.cell[aria-label="landscape.jpg"]').click();
      await page.waitForFunction(() => { const e = (window as any).app.editor; return location.hash.startsWith('#edit') && e?.ready; }, null, { timeout: 60000 });
    }
    await ed(page, `if (ed.before) ed.showBefore(false); ed.view = { zoom: 1, panX: 0, panY: 0 };`);
    await page.evaluate((b) => { const e = (window as any).app.editor; const r = (window as any).__base ?? ((window as any).__base = JSON.parse(JSON.stringify(e.recipe))); const c = JSON.parse(JSON.stringify(r)); Object.assign(c, b); e.recipe = c; e.history = [{ label: 'Відкрито', r: JSON.parse(JSON.stringify(c)) }]; e.hi = 0; e.updateUndo(); e.maskShow = null; e.showClip = false; }, base);
    await page.evaluate((t) => (window as any).app.editor.selectTool(t), tool);
    await page.waitForTimeout(120);
  };

  const ctxs: Ctx[] = [
    { name: 'Бібліотека', root: '.top, .chips, .fab', enter: toLibrary },
    { name: 'Бібліотека: вибір кількох', root: '.top, .fab', enter: async () => { await toLibrary(); await page.getByTestId('select').click(); await page.locator('.cell').first().click(); } },
    { name: 'Бібліотека: меню', root: '.sheet', enter: async () => { await toLibrary(); await page.getByLabel('Меню').click(); } },
    { name: 'Бібліотека: дії з фото', root: '.sheet', enter: async () => { await toLibrary(); await page.getByTestId('select').click(); await page.locator('.cell').first().click(); await page.getByTestId('batch-actions').click(); } },
    { name: 'Редактор: верхня панель', root: '.top', enter: () => toEditor('light') },
    { name: 'Редактор: меню', root: '.sheet', enter: async () => { await toEditor('light'); await page.getByLabel('Меню').click(); } },
    { name: 'Редактор: історія', root: '.sheet', enter: async () => { await toEditor('light'); await page.getByLabel('Історія').click(); } },
    { name: 'Редактор: експорт', root: '.sheet', enter: async () => { await toEditor('light'); await page.getByLabel('Експорт').click(); } },
  ];
  for (const t of ['presets', 'crop', 'geometry', 'light', 'curves', 'color', 'mixer', 'grading', 'effects', 'detail', 'masks', 'heal']) {
    ctxs.push({ name: 'Вкладка ' + t, root: '.panel', enter: () => toEditor(t) });
  }
  // маска з вибраною маскою — окремий стан панелі
  ctxs.push({ name: 'Вкладка masks (з маскою)', root: '.panel', enter: async () => { await toEditor('masks'); await page.locator('.panel button', { hasText: 'Радіальна' }).first().click(); await page.waitForTimeout(150); } });

  const rows: Row[] = []; const dead: string[] = []; const inv: string[] = [];
  for (const c of ctxs) {
    await c.enter(page);
    const list = await page.evaluate((root) => {
      const vis = (e: Element) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && +cs.opacity > 0.05; };
      const roots = [...document.querySelectorAll(root)].filter((r) => !r.closest('.sheetbg.closing'));
      const sheetOnly = root === '.sheet' ? roots.slice(-1) : roots;
      const btn = sheetOnly.flatMap((r) => [...r.querySelectorAll('button')]).filter((b) => vis(b) && !(b as HTMLButtonElement).disabled);
      const label = (b: Element) => ((b.getAttribute('aria-label') || b.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)) || '(без назви)';
      const sl = sheetOnly.flatMap((r) => [...r.querySelectorAll('.sl')]).filter(vis).map((s) => (s as HTMLElement).dataset.label || s.querySelector('.hd span')?.textContent || '?');
      const sel = sheetOnly.flatMap((r) => [...r.querySelectorAll('select, input')]).filter(vis).map((s) => (s.getAttribute('aria-label') || (s as HTMLInputElement).placeholder || s.tagName.toLowerCase()));
      return { buttons: btn.map(label), sliders: sl, fields: sel };
    }, c.root);
    inv.push(`## ${c.name}\n- Кнопки (${list.buttons.length}): ${list.buttons.join(' · ')}\n- Повзунки (${list.sliders.length}): ${list.sliders.join(' · ') || '—'}\n- Поля/списки (${list.fields.length}): ${list.fields.join(' · ') || '—'}\n`);
    for (let i = 0; i < list.buttons.length; i++) {
      await c.enter(page);
      const before = await snap(page); const ch0 = chooser, dl0 = downloads; const sh0 = await page.evaluate(() => (window as any).__shared); const err0 = errors.length;
      const ok = await page.evaluate(({ root, i }) => {
        const vis = (e: Element) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && +cs.opacity > 0.05; };
        const roots = [...document.querySelectorAll(root)].filter((r) => !r.closest('.sheetbg.closing'));
        const sheetOnly = root === '.sheet' ? roots.slice(-1) : roots;
        const btn = sheetOnly.flatMap((r) => [...r.querySelectorAll('button')]).filter((b) => vis(b) && !(b as HTMLButtonElement).disabled);
        const b = btn[i] as HTMLElement | undefined; if (!b) return false;
        document.querySelectorAll('[data-crawl]').forEach((e) => e.removeAttribute('data-crawl'));
        b.setAttribute('data-crawl', '1'); return b.classList.contains('on') || b.getAttribute('aria-selected') === 'true' ? 'active' : 'ok';
      }, { root: c.root, i });
      if (!ok) { rows.push({ ctx: c.name, label: list.buttons[i], effect: 'зникла після скидання стану' }); continue; }
      await page.locator('[data-crawl="1"]').click({ timeout: 20000 }).catch((e) => errors.push('click ' + list.buttons[i] + ': ' + String(e).slice(0, 80)));
      await page.waitForTimeout(450);
      // тривалі дії (AI-маска, глибина) — дочекатися завершення, щоб наступна кнопка не стояла в черзі
      await page.waitForFunction(() => { const m = document.querySelector('.msg'); return !m || m.classList.contains('hidden'); }, null, { timeout: 120000 }).catch(() => {});
      const after = await snap(page);
      const eff: string[] = [];
      if (after.hash !== before.hash) eff.push('перехід');
      if (after.recipe !== before.recipe) eff.push('рецепт');
      if (after.tool !== before.tool) eff.push('інструмент');
      if (after.view !== before.view) eff.push('вигляд');
      if (after.sheets !== before.sheets) eff.push('аркуш: ' + after.sheets.split('|').pop());
      if (after.toast && after.toast !== before.toast) eff.push('тост: ' + after.toast.slice(0, 40));
      if (chooser > ch0) eff.push('вибір файлу');
      if (downloads > dl0) eff.push('завантаження');
      if ((await page.evaluate(() => (window as any).__shared)) > sh0) eff.push('поділитися');
      if (after.store !== before.store || after.cls !== before.cls) eff.push('налаштування');
      if (after.focus !== before.focus && /INPUT|TEXTAREA|SELECT/.test(after.focus)) eff.push('поле введення');
      if (!eff.length && after.app !== before.app) eff.push('інтерфейс');
      if (errors.length > err0) eff.push('ПОМИЛКА: ' + errors.slice(err0).join('; ').slice(0, 120));
      rows.push({ ctx: c.name, label: list.buttons[i], effect: eff.join(', ') || 'НІЧОГО' });
      const active = ok === 'active';
      if (!eff.length && active) { rows[rows.length - 1].effect = 'вже активний (без змін — так задумано)'; await closeSheets(); continue; }
      if (!eff.length || errors.length > err0) dead.push(`${c.name} → «${list.buttons[i]}»: ${eff.join(', ') || 'нічого не відбувається'}`);
      // прибрати наслідки: аркуші, режим «до», вибір файлу
      await closeSheets();
    }
  }
  fs.mkdirSync('tests/out', { recursive: true });
  fs.writeFileSync('tests/out/inventory.md', '# Інвентар екранів і елементів керування (згенеровано crawl.spec.ts)\n\n' + inv.join('\n') +
    '\n# Натискання кожної кнопки\n\n| Екран | Кнопка | Наслідок |\n|---|---|---|\n' + rows.map((r) => `| ${r.ctx} | ${r.label.replace(/\|/g, '/')} | ${r.effect.replace(/\|/g, '/')} |`).join('\n') + '\n');
  console.log('кнопок перевірено', rows.length, 'мертвих/з помилкою', dead.length);
  for (const d of dead) console.log('  ✗', d);
  expect(dead).toEqual([]);
});
