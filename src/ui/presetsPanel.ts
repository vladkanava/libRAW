// Панель пресетів: застосування з мініатюрами, сила 0–200 %, збереження, керування, імпорт/експорт.
import { h, sheet, toast, confirmSheet, promptSheet, pickFiles, shareFile } from './dom';
import { Slider } from './slider';
import type { Editor } from './editor';
import type { PanelDef } from './panels';
import { applyPartial, cloneRecipe, pickGroups, GROUPS, defaultGroupSelection, groupsIn, uid, type GroupId, type Recipe } from '../core/recipe';
import { curveEval } from '../core/curves';
import type { Preset } from '../core/presets';
import { allPresets, savePreset, deletePreset, saveLut, ensureLut, ensureLutSync, lutsFor, getLut } from '../store/presets';
import { importPresetFiles, exportPresetsJson, type ImportResult } from '../io/presetio';
import type { ImportReport } from '../io/xmp';

export function applyPreset(base: Recipe, p: Preset, amount: number): Recipe {
  return applyPartial(base, p.data, amount, curveEval);
}

let folderFilter = '★';
let thumbJob = 0;

export const presetsPanel: PanelDef = {
  id: 'presets', label: 'Пресети', icon: 'presets',
  build(el, { ed }) {
    const head = h('div', { class: 'row' },
      h('button', { class: 'txtbtn primary', onclick: () => openSavePreset(ed) }, 'Зберегти пресет'),
      h('button', { class: 'txtbtn', onclick: () => importPresetsUI(() => ed.refreshPanel()) }, 'Імпорт'),
      h('button', { class: 'txtbtn', onclick: () => exportPresetsUI() }, 'Експорт усіх'));
    // швидкий доступ: копіювання/вставлення налаштувань одразу з першої вкладки (для інших фото — «Вибрати» в бібліотеці → «Дії»)
    const cp = h('div', { class: 'row' },
      h('button', { class: 'txtbtn', 'data-testid': 'quick-copy', onclick: () => copySettingsUI(ed) }, 'Скопіювати налаштування'),
      clipboardData() ? h('button', { class: 'txtbtn', 'data-testid': 'quick-paste', onclick: () => void pasteSettings(ed) }, 'Вставити') : null);
    el.append(head, cp);
    const sess = ed.presetSession;
    if (sess) {
      const s = new Slider({
        label: `Сила: ${sess.preset.name}`, min: 0, max: 200, step: 1, def: 100, value: sess.amount, fmt: (v) => v + ' %',
        onStart: () => { ed.dragging = true; },
        onInput: (v) => { sess.amount = v; ed.recipe = applyPreset(sess.base, sess.preset, v / 100); ed.dragging = true; ed.changed(); },
        onCommit: (v) => { sess.amount = v; ed.recipe = applyPreset(sess.base, sess.preset, v / 100); ed.commit(`Пресет «${sess.preset.name}» ${v} %`); },
      });
      el.append(s.el, h('div', { class: 'row' },
        h('button', { class: 'txtbtn', 'data-testid': 'preset-cancel', onclick: () => { ed.recipe = cloneRecipe(sess.base); ed.presetSession = null; ed.commit('Пресет скасовано'); ed.refreshPanel(); } }, 'Скасувати пресет'),
        h('button', { class: 'txtbtn', onclick: () => { ed.presetSession = null; ed.refreshPanel(); } }, 'Готово')));
    }
    const chips = h('div', { class: 'chips', style: 'padding-left:0;padding-right:0' });
    const grid = h('div', { class: 'preset-grid' });
    el.append(chips, grid);
    void allPresets().then((list) => {
      const folders = ['★', 'Усі', ...[...new Set(list.map((p) => p.folder || 'Мої'))]];
      if (!folders.includes(folderFilter)) folderFilter = 'Усі';
      if (folderFilter === '★' && !list.some((p) => p.favorite)) folderFilter = 'Усі';
      for (const f of folders) chips.append(h('button', { class: 'chip' + (f === folderFilter ? ' on' : ''), onclick: () => { folderFilter = f; ed.refreshPanel(); } }, f === '★' ? 'Вибране' : f));
      const shown = list.filter((p) => folderFilter === 'Усі' || (folderFilter === '★' ? p.favorite : (p.folder || 'Мої') === folderFilter));
      if (!shown.length) grid.append(h('div', { class: 'report' }, 'Тут немає пресетів.'));
      const cells: { p: Preset; cv: HTMLCanvasElement }[] = [];
      for (const p of shown) {
        const cv = h('canvas', { width: 160, height: 160 });
        const cell = h('div', { class: 'pcell' + (sess?.preset.id === p.id ? ' on' : ''), 'data-preset': p.name },
          h('button', { 'aria-label': 'Застосувати ' + p.name, onclick: () => void applyFromPanel(ed, p) }, cv),
          h('button', { class: 'nm', onclick: () => managePreset(ed, p) }, (p.favorite ? '★ ' : '') + p.name + ' ⋯'));
        grid.append(cell); cells.push({ p, cv });
      }
      void renderThumbs(ed, cells);
    });
  },
};

async function applyFromPanel(ed: Editor, p: Preset) {
  const base = ed.presetSession ? ed.presetSession.base : cloneRecipe(ed.recipe);
  ed.presetSession = { preset: p, base, amount: 100 };
  ed.recipe = applyPreset(base, p, 1);
  if (ed.ren) await ensureLut(ed.ren, ed.recipe);
  ed.commit(`Пресет «${p.name}»`);
  ed.refreshPanel();
}

async function renderThumbs(ed: Editor, cells: { p: Preset; cv: HTMLCanvasElement }[]) {
  const job = ++thumbJob;
  const ren = ed.ren; if (!ren?.src) return;
  const base = ed.presetSession ? ed.presetSession.base : ed.recipe;
  const [W, H] = ren.outDims(base);
  const s = 160 / Math.max(W, H);
  const w = Math.max(1, Math.round(W * s)), hh = Math.max(1, Math.round(H * s));
  for (const { p } of cells) if (p.data.lut) await getLut(p.data.lut.id);
  for (const { p, cv } of cells) {
    if (job !== thumbJob || !ed.ready) return;
    await new Promise((r) => setTimeout(r, 0));
    try {
      const r = applyPreset(base, p, 1);
      ensureLutSync(ren, r);
      const px = ren.renderRegion(r, w, hh, { x: 0, y: 0, w, h: hh }, null, { outSRGB: true }, 'h');
      cv.width = w; cv.height = hh;
      cv.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px), w, hh), 0, 0);
    } catch (e) { console.warn(e); }
  }
  ensureLutSync(ren, ed.recipe);
  ed.requestRender();
}

export function groupChecklist(sel: Record<GroupId, boolean>, present?: GroupId[]): HTMLElement {
  const box = h('div');
  for (const g of GROUPS) {
    if (present && !present.includes(g.id) && !sel[g.id]) continue;
    const cb = h('input', { type: 'checkbox', checked: sel[g.id] }) as HTMLInputElement;
    cb.addEventListener('change', () => { sel[g.id] = cb.checked; });
    box.append(h('label', { class: 'ck' }, cb, h('span', null, g.label)));
  }
  const all = h('div', { class: 'row' },
    h('button', { class: 'txtbtn', onclick: () => { for (const g of GROUPS) sel[g.id] = true; box.querySelectorAll('input').forEach((i) => ((i as HTMLInputElement).checked = true)); } }, 'Усе'),
    h('button', { class: 'txtbtn', onclick: () => { for (const g of GROUPS) sel[g.id] = false; box.querySelectorAll('input').forEach((i) => ((i as HTMLInputElement).checked = false)); } }, 'Нічого'));
  return h('div', null, all, box);
}

export function openSavePreset(ed: Editor, existing?: Preset) {
  void allPresets().then((list) => {
    const folders = [...new Set(list.filter((p) => !p.builtin).map((p) => p.folder))];
    sheet(existing ? 'Оновити пресет' : 'Зберегти пресет', (b, close) => {
      const name = h('input', { value: existing?.name ?? '', placeholder: 'Назва пресета', style: 'width:100%', 'aria-label': 'Назва пресета' }) as HTMLInputElement;
      const folder = h('input', { value: existing?.folder ?? folders[0] ?? 'Мої', list: 'pfolders', style: 'width:100%', 'aria-label': 'Папка' }) as HTMLInputElement;
      const dl = h('datalist', { id: 'pfolders' }, ...folders.map((f) => h('option', { value: f })));
      const sel = defaultGroupSelection();
      if (existing) for (const g of GROUPS) sel[g.id] = existing.groups.includes(g.id);
      b.append(h('div', { class: 'row' }, name), h('div', { class: 'row' }, h('span', { style: 'color:var(--tx2)' }, 'Папка'), folder, dl),
        h('h3', { style: 'font-size:0.875rem;color:var(--tx2)' }, 'Що зберегти'), groupChecklist(sel),
        h('div', { class: 'acts' }, h('button', { class: 'txtbtn', onclick: close }, 'Скасувати'),
          h('button', { class: 'txtbtn primary', 'data-testid': 'save-preset-ok', onclick: async () => {
            const nm = name.value.trim(); if (!nm) { name.focus(); toast('Вкажіть назву', true); return; }
            const data = pickGroups(ed.recipe, sel);
            if (!Object.keys(data).length) { toast('Виберіть хоча б одну групу', true); return; }
            const now = Date.now();
            const p: Preset = existing && !existing.builtin ? { ...existing, name: nm, folder: folder.value.trim() || 'Мої', data, groups: groupsIn(data), updated: now }
              : { id: uid(), name: nm, folder: folder.value.trim() || 'Мої', favorite: false, created: now, updated: now, data, groups: groupsIn(data) };
            await savePreset(p);
            close(); toast(existing ? 'Пресет оновлено' : `Пресет «${nm}» збережено`); ed.refreshPanel();
          } }, 'Зберегти')));
      setTimeout(() => name.focus(), 50);
    });
  });
}

function managePreset(ed: Editor, p: Preset) {
  sheet(p.name, (b, close) => {
    const li = (label: string, fn: () => void, cls = '') => h('button', { class: 'li ' + cls, onclick: () => { close(); fn(); } }, label);
    b.append(li(p.favorite ? 'Прибрати з вибраного' : 'Додати у вибране', async () => { p.favorite = !p.favorite; await savePreset(p); ed.refreshPanel(); }));
    b.append(li('Застосувати до кількох фото…', () => ed.host.batchApplyPreset?.(p)));
    b.append(li('Поділитися пресетом', () => void exportPresetsUI([p])));
    if (!p.builtin) {
      b.append(li('Перейменувати', async () => { const n = await promptSheet('Нова назва', p.name); if (n) { p.name = n; await savePreset(p); ed.refreshPanel(); } }));
      b.append(li('Перемістити в папку', async () => { const n = await promptSheet('Папка', p.folder); if (n) { p.folder = n; await savePreset(p); ed.refreshPanel(); } }));
      b.append(li('Оновити поточними налаштуваннями', () => openSavePreset(ed, p)));
      b.append(li('Видалити', async () => { if (await confirmSheet('Видалити пресет?', `Пресет «${p.name}» буде видалено назавжди.`, 'Видалити', true)) { await deletePreset(p); ed.refreshPanel(); toast('Пресет видалено'); } }, 'danger'));
    } else b.append(h('p', { class: 'report' }, 'Вбудований пресет: його не можна змінити чи видалити, але можна зберегти копію з власними змінами.'));
  });
}

export function reportView(rep: ImportReport): HTMLElement {
  const sec = (t: string, a: string[]) => (a.length ? h('div', null, h('b', null, `${t} (${a.length}):`), h('div', null, a.join('; '))) : null);
  return h('div', { class: 'report', style: 'margin:8px 0;padding-bottom:8px;border-bottom:1px solid #333' }, h('b', { style: 'font-size:0.9375rem' }, rep.name),
    sec('Перенесено', rep.applied), sec('Не підтримується', rep.unsupported), sec('Службові поля (на фото не впливають)', rep.ignored));
}

export async function importPresetsUI(after?: () => void) {
  const files = await pickFiles(null, true); // без accept — iOS не блокує .xmp/.cube/.dng
  if (!files.length) return;
  toast('Імпорт…', false, 30000);
  const res: ImportResult = await importPresetFiles(await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
  for (const it of res.items) { if (it.lut) await saveLut(it.lut); await savePreset(it.preset); }
  showImportReport(res);
  after?.();
}

export function showImportReport(res: ImportResult) {
  sheet(`Імпортовано пресетів: ${res.items.length}`, (b, close) => {
    for (const e of res.errors) b.append(h('div', { class: 'report', style: 'color:var(--danger);margin:6px 0' }, `${e.file}: ${e.error}`));
    for (const it of res.items) b.append(reportView(it.report));
    b.append(h('div', { class: 'acts' }, h('button', { class: 'txtbtn primary', onclick: close }, 'Добре')));
  });
}

export async function exportPresetsUI(list?: Preset[]) {
  const all = list ?? (await allPresets()).filter((p) => !p.builtin);
  if (!all.length) { toast('Немає власних пресетів для експорту'); return; }
  const json = exportPresetsJson(all, await lutsFor(all));
  const fname = all.length === 1 ? `${all[0].name.replace(/[\\/:*?"<>|]/g, '_')}.proyavka.json` : `Проявка-пресети-${new Date().toISOString().slice(0, 10)}.proyavka.json`;
  const file = new File([json], fname, { type: 'application/json' });
  // файл готовий — показуємо кнопку, яка викликає share одразу
  sheet('Експорт пресетів', (b, close) => {
    b.append(h('p', { class: 'report' }, `Пресетів: ${all.length}. Збережіть файл у «Файли» чи надішліть собі, щоб не втратити їх при зміні телефону.`),
      h('div', { class: 'acts' }, h('button', { class: 'txtbtn', onclick: close }, 'Закрити'),
        h('button', { class: 'txtbtn primary', 'data-testid': 'share-presets', onclick: async () => { const r = await shareFile(file); if (r !== 'cancelled') close(); } }, 'Поділитися')));
  });
}

// ---------- Копіювання / вставка налаштувань ----------
const CLIP = 'proyavka.clipboard';
export function copySettingsUI(ed: Editor) {
  sheet('Скопіювати налаштування', (b, close) => {
    const sel = defaultGroupSelection();
    b.append(groupChecklist(sel), h('div', { class: 'acts' }, h('button', { class: 'txtbtn', onclick: close }, 'Скасувати'),
      h('button', { class: 'txtbtn primary', 'data-testid': 'copy-ok', onclick: () => {
        const data = pickGroups(ed.recipe, sel);
        localStorage.setItem(CLIP, JSON.stringify({ data, groups: groupsIn(data), t: Date.now() }));
        close(); toast('Налаштування скопійовано');
      } }, 'Скопіювати')));
  });
}
export function clipboardData(): Partial<Recipe> | null {
  try { const c = JSON.parse(localStorage.getItem(CLIP) || 'null'); return c?.data ?? null; } catch { return null; }
}
export async function pasteSettings(ed: Editor) {
  const d = clipboardData(); if (!d) { toast('Спершу скопіюйте налаштування на іншому фото'); return; }
  ed.recipe = applyPartial(ed.recipe, d, 1, curveEval);
  if (ed.ren) await ensureLut(ed.ren, ed.recipe);
  ed.commit('Вставлено налаштування');
  ed.refreshPanel();
  toast('Налаштування вставлено');
}
