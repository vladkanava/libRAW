// Панелі інструментів редактора.
import { h, toast } from './dom';
import { depthAt, ensureAI, rasterReady } from './ai';
import type { Editor } from './editor';
import { autoLight, autoWB } from '../core/auto';
import { solveWB } from '../core/color';

export interface PanelCtx { ed: Editor }
export interface PanelDef { id: string; label: string; icon: string; build(el: HTMLElement, c: PanelCtx): void; leave?(c: PanelCtx): void }

const ev = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2);

export function resetRow(ed: Editor, keys: string[], label: string) {
  return h('button', { class: 'txtbtn', onclick: () => {
    const d = JSON.parse(JSON.stringify((ed.recipe as unknown as Record<string, unknown>)));
    const def = JSON.parse(JSON.stringify(defaultsFor(keys)));
    for (const k of keys) d[k] = def[k];
    ed.setRecipe(d, `Скинуто: ${label}`);
  } }, 'Скинути');
}
import { defaultRecipe } from '../core/recipe';
function defaultsFor(keys: string[]) { const d = defaultRecipe() as unknown as Record<string, unknown>; const o: Record<string, unknown> = {}; for (const k of keys) o[k] = d[k]; return o; }

export const lightPanel: PanelDef = {
  id: 'light', label: 'Світло', icon: 'light',
  build(el, { ed }) {
    el.append(h('div', { class: 'row' },
      h('button', { class: 'txtbtn', onclick: () => {
        const st = ed.ren?.analysisStats; if (!st) return;
        const a = autoLight(st.lum);
        ed.setRecipe({ ...ed.recipe, ...a }, 'Авто (світло)');
      } }, 'Авто'),
      h('button', { class: 'txtbtn' + (ed.showClip ? ' primary' : ''), onclick: () => { ed.showClip = !ed.showClip; ed.refreshPanel(); ed.requestRender(); } }, 'Вибиті ділянки'),
      h('div', { class: 'sp', style: 'flex:1' }),
      resetRow(ed, ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'], 'Світло')));
    el.append(
      ed.slider('exposure', 'Експозиція', -5, 5, 0.01, 0, ev).el,
      ed.slider('contrast', 'Контраст', -100, 100).el,
      ed.slider('highlights', 'Світлі ділянки', -100, 100).el,
      ed.slider('shadows', 'Тіні', -100, 100).el,
      ed.slider('whites', 'Точка білого', -100, 100).el,
      ed.slider('blacks', 'Точка чорного', -100, 100).el,
    );
  },
};

export const WB_PRESETS: { label: string; temp: number; tint: number }[] = [
  { label: 'Як знято', temp: 0, tint: 0 },
  { label: 'Денне світло', temp: 8, tint: 2 },
  { label: 'Хмарно', temp: 22, tint: 4 },
  { label: 'Тінь', temp: 35, tint: 6 },
  { label: 'Лампа розжарювання', temp: -55, tint: -2 },
  { label: 'Флуоресцентна', temp: -28, tint: 22 },
  { label: 'Спалах', temp: 18, tint: 3 },
];

export const colorPanel: PanelDef = {
  id: 'color', label: 'Колір', icon: 'color',
  build(el, c) {
    const { ed } = c;
    const picking = ed.stageHandler != null;
    const sel = h('select', { 'aria-label': 'Пресет балансу білого', onchange: (e: Event) => {
      const v = (e.target as HTMLSelectElement).value;
      if (v === 'auto') {
        const st = ed.ren?.analysisStats; if (!st) return;
        ed.setRecipe({ ...ed.recipe, ...autoWB(st.rgb) }, 'Баланс білого: авто');
      } else if (v !== '') {
        const p = WB_PRESETS[+v]; ed.setRecipe({ ...ed.recipe, temp: p.temp, tint: p.tint }, 'Баланс білого: ' + p.label);
      }
    } }, h('option', { value: '' }, 'Пресет балансу…'), h('option', { value: 'auto' }, 'Авто'), ...WB_PRESETS.map((p, i) => h('option', { value: String(i) }, p.label)));
    el.append(h('div', { class: 'row' },
      h('button', { class: 'txtbtn' + (picking ? ' primary' : ''), onclick: () => {
        if (ed.stageHandler) { ed.stageHandler = null; ed.refreshPanel(); return; }
        ed.stageHandler = {
          down: (_e, p) => {
            const u = ed.canvasToU(p[0], p[1]); if (!u || !ed.ren) return true;
            const q = uToQ(ed, u);
            const rgb = ed.ren.sampleAnalysis(q);
            if (rgb) { const r = solveWB(rgb); ed.setRecipe({ ...ed.recipe, temp: r.temp, tint: r.tint }, 'Піпетка балансу білого'); }
            ed.stageHandler = null; ed.refreshPanel();
            return true;
          },
        };
        ed.refreshPanel();
      } }, picking ? 'Торкніться нейтральної ділянки' : 'Піпетка'), sel));
    el.append(
      ed.slider('temp', 'Температура', -100, 100).el,
      ed.slider('tint', 'Відтінок', -100, 100).el,
      h('h3', null, 'Насиченість'),
      ed.slider('vibrance', 'Вібрація', -100, 100).el,
      ed.slider('saturation', 'Насиченість', -100, 100).el,
      h('div', { class: 'row' }, resetRow(ed, ['temp', 'tint', 'vibrance', 'saturation'], 'Колір')),
      h('h3', null, 'Профіль'),
      h('div', { class: 'chips inpanel', role: 'group', 'aria-label': 'Профіль' }, ...PROFILES.map((p) =>
        h('button', { class: 'chip' + (ed.recipe.profile.id === p.id ? ' on' : ''), 'aria-pressed': String(ed.recipe.profile.id === p.id), onclick: () => { const r = structuredClone(ed.recipe); r.profile = { id: p.id, amount: r.profile.id === p.id ? r.profile.amount : 100 }; ed.setRecipe(r, 'Профіль: ' + p.label); } }, p.label))),
      ed.recipe.profile.id !== 'standard' ? ed.slider('profile.amount', 'Сила профілю', 0, 200, 1, 100, (v) => v + ' %').el : '',
      h('h3', null, 'Калібрування'),
      ed.slider('calibration.shadowTint', 'Відтінок тіней', -100, 100).el,
      ed.slider('calibration.redHue', 'Червоний: відтінок', -100, 100).el,
      ed.slider('calibration.redSat', 'Червоний: насиченість', -100, 100).el,
      ed.slider('calibration.greenHue', 'Зелений: відтінок', -100, 100).el,
      ed.slider('calibration.greenSat', 'Зелений: насиченість', -100, 100).el,
      ed.slider('calibration.blueHue', 'Синій: відтінок', -100, 100).el,
      ed.slider('calibration.blueSat', 'Синій: насиченість', -100, 100).el,
      h('div', { class: 'row' }, resetRow(ed, ['calibration', 'profile'], 'Профіль і калібрування')),
    );
  },
  leave({ ed }) { ed.stageHandler = null; },
};

/** u (кадр) → q через матрицю кадрування. */
import { cropMatrix, applyM, orientedDims } from '../core/geometry';
export function uToQ(ed: Editor, u: [number, number]): [number, number] {
  const [ow, oh] = orientedDims(ed.recipe, ed.ren!.full.w, ed.ren!.full.h);
  return applyM(cropMatrix(ed.recipe, ow, oh), u[0], u[1]);
}

export const effectsPanel: PanelDef = {
  id: 'effects', label: 'Ефекти', icon: 'effects',
  build(el, { ed }) {
    el.append(
      ed.slider('texture', 'Текстура', -100, 100).el,
      ed.slider('clarity', 'Чіткість', -100, 100).el,
      ed.slider('dehaze', 'Видалення серпанку', -100, 100).el,
      h('h3', null, 'Віньєтка'),
      ed.slider('vignette.amount', 'Сила', -100, 100).el,
      ed.slider('vignette.midpoint', 'Середина', 0, 100, 1, 50).el,
      ed.slider('vignette.roundness', 'Округлість', -100, 100).el,
      ed.slider('vignette.feather', 'Розтушування', 0, 100, 1, 50).el,
      ed.slider('vignette.highlights', 'Світлі', 0, 100).el,
      h('h3', null, 'Зерно'),
      ed.slider('grain.amount', 'Сила', 0, 100).el,
      ed.slider('grain.size', 'Розмір', 0, 100, 1, 25).el,
      ed.slider('grain.roughness', 'Шорсткість', 0, 100, 1, 50).el,
      h('div', { class: 'row' }, resetRow(ed, ['texture', 'clarity', 'dehaze', 'vignette', 'grain'], 'Ефекти')),
    );
    lensBlurSection(el, ed);
  },
  leave({ ed }) { if (focusPick) { focusPick = false; ed.stageHandler = null; } },
};

// ---------- Розмиття фону за картою глибини ----------
let focusPick = false;
function lensBlurSection(el: HTMLElement, ed: Editor) {
  const lb = ed.recipe.lensBlur;
  const ready = !!ed.ren && rasterReady(ed.ren, ed.recipe, 'depth');
  el.append(
    h('h3', null, 'Розмиття фону (карта глибини)'),
    h('p', { class: 'hint' }, lb.amount > 0 && !ready ? 'Обчислення карти глибини на пристрої…' : 'Глибину оцінює нейромережа на пристрої. Фокус — відстань, що лишається різкою (0 — найближче).'),
    ed.slider('lensBlur.amount', 'Сила розмиття', 0, 100).el,
    ed.slider('lensBlur.focus', 'Фокусна відстань', 0, 100, 1, 20).el,
    ed.slider('lensBlur.range', 'Глибина різкості', 0, 100, 1, 20).el,
    h('div', { class: 'row' },
      h('button', { class: 'txtbtn' + (focusPick ? ' primary' : ''), 'data-testid': 'focus-pick', 'aria-pressed': String(focusPick), onclick: () => {
        if (focusPick) { focusPick = false; ed.stageHandler = null; ed.refreshPanel(); return; }
        focusPick = true;
        ed.stageHandler = {
          down: (_e, p) => {
            const u = ed.canvasToU(p[0], p[1]); if (!u || !ed.ren || u[0] < 0 || u[1] < 0 || u[0] > 1 || u[1] > 1) return false;
            const d = depthAt(ed.ren, ed.recipe, uToQ(ed, u));
            if (d == null) { void ensureAI(ed, 'depth').then(() => ed.refreshPanel()); toast('Карта глибини ще обчислюється — торкніться ще раз за мить'); return true; }
            const r = structuredClone(ed.recipe);
            r.lensBlur.focus = Math.round(d * 100);
            if (r.lensBlur.amount === 0) r.lensBlur.amount = 50;
            focusPick = false; ed.stageHandler = null;
            ed.setRecipe(r, 'Фокус вибрано на фото');
            return true;
          },
        };
        if (!ready) void ensureAI(ed, 'depth').then(() => ed.refreshPanel());
        ed.refreshPanel();
      } }, focusPick ? 'Торкніться об’єкта…' : 'Фокус дотиком'),
      resetRow(ed, ['lensBlur'], 'Розмиття фону')),
  );
}

export const detailPanel: PanelDef = {
  id: 'detail', label: 'Деталі', icon: 'detail',
  build(el, { ed }) {
    el.append(
      h('h3', null, 'Різкість'),
      ed.slider('sharpen.amount', 'Сила', 0, 150).el,
      ed.slider('sharpen.radius', 'Радіус', 0.5, 3, 0.1, 1).el,
      ed.slider('sharpen.detail', 'Деталі', 0, 100, 1, 25).el,
      ed.slider('sharpen.masking', 'Маска', 0, 100).el,
      h('h3', null, 'Шумозаглушення яскравості'),
      ed.slider('nr.luma', 'Сила', 0, 100).el,
      ed.slider('nr.lumaDetail', 'Деталі', 0, 100, 1, 50).el,
      ed.slider('nr.lumaContrast', 'Контраст', 0, 100).el,
      h('h3', null, 'Шумозаглушення кольору'),
      ed.slider('nr.color', 'Сила', 0, 100).el,
      ed.slider('nr.colorDetail', 'Деталі', 0, 100, 1, 50).el,
      ed.slider('nr.colorSmooth', 'Плавність', 0, 100, 1, 50).el,
      h('p', { class: 'report' }, 'Порада: збільште фото двома пальцями, щоб оцінити різкість і шум.'),
      h('div', { class: 'row' }, resetRow(ed, ['sharpen', 'nr'], 'Деталі')),
    );
  },
};

import { presetsPanel } from './presetsPanel';
import { curvesPanel, mixerPanel, gradingPanel, cropPanel } from './panels2';
import { healPanel } from './healPanel';
import { PROFILES } from '../core/profiles';
import { geometryPanel } from './geometryPanel';
import { masksPanel } from './masksPanel';
// Порядок — за частотою: найуживаніші під великим пальцем у видимій частині капсули, рідкісні — далі.
export const PANELS: PanelDef[] = [presetsPanel, lightPanel, colorPanel, cropPanel, healPanel, masksPanel, curvesPanel, effectsPanel, detailPanel, mixerPanel, gradingPanel, geometryPanel];
