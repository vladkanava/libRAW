// Панель «Геометрія»: автоматичне виправлення перспективи, напрямні, ручні трансформації, оптика об'єктива.
import { h, toast } from './dom';
import type { Editor } from './editor';
import type { PanelDef } from './panels';
import { resetRow } from './panels';
import { fullCrop, shrinkToFit } from './panels2';
import { qToC, cToQ } from './masksPanel';
import { beforeRecipe } from '../gl/renderer';
import { lineElements, solveUpright, guideElements, type UprightMode } from '../core/upright';
import { applyM, fitCrop, orientedDims, uprightMatrix } from '../core/geometry';
import { inv } from '../core/color';
import type { Recipe } from '../core/recipe';

const MODES: [string, string][] = [['off', 'Вимк.'], ['auto', 'Авто'], ['level', 'Рівень'], ['vertical', 'Вертикаль'], ['full', 'Повне'], ['guided', 'Напрямні']];
const dprOf = () => Math.min(3, window.devicePixelRatio || 1);

/** Сірий знімок кадру до виправлення (o), ≤ 640 px. */
function grayO(ed: Editor): { g: Float32Array; w: number; h: number } {
  const ren = ed.ren!;
  const r = fullCrop(beforeRecipe(ed.recipe));
  r.geometry = { ...r.geometry, vertical: 0, horizontal: 0, rotate: 0, aspect: 0, scale: 100, offsetX: 0, offsetY: 0 };
  r.vignette.amount = 0; r.grain.amount = 0; r.masks = [];
  const [W, H] = ren.outDims(r); const s = Math.min(1, 640 / Math.max(W, H));
  const w = Math.max(8, Math.round(W * s)), hh = Math.max(8, Math.round(H * s));
  const px = ren.renderRegion(r, w, hh, { x: 0, y: 0, w, h: hh }, null, { outSRGB: true, dither: false, noSharpen: true }, 'h');
  const g = new Float32Array(w * hh);
  for (let i = 0; i < w * hh; i++) g[i] = (px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11) / 255;
  return { g, w, h: hh };
}
const dims = (ed: Editor) => orientedDims(ed.recipe, ed.ren!.full.w, ed.ren!.full.h);

function applyGeom(ed: Editor, r: Recipe, label: string) {
  const { w: sw, h: sh } = ed.ren!.full;
  r.crop = shrinkToFit(r, sw, sh);
  ed.setRecipe(r, label);
}

function runMode(ed: Editor, mode: string) {
  const r = structuredClone(ed.recipe);
  r.upright.mode = mode;
  if (mode === 'off') { r.geometry = { ...r.geometry, vertical: 0, horizontal: 0, rotate: 0 }; applyGeom(ed, r, 'Вирівнювання вимкнено'); return; }
  const [ow, oh] = dims(ed);
  let sol;
  if (mode === 'guided') {
    if (!r.upright.guides.length) { ed.setRecipe(r, 'Напрямні'); return; }
    sol = solveUpright(guideElements(r.upright.guides as [number, number, number, number][], ow, oh), 'guided', ow, oh);
  } else {
    const { g, w, h: hh } = grayO(ed);
    sol = solveUpright(lineElements(g, w, hh), mode as UprightMode, ow, oh);
  }
  if (!sol) { toast('Прямих ліній не знайдено — виправте вручну повзунками'); r.upright.mode = 'off'; ed.setRecipe(r, 'Вирівнювання'); return; }
  r.geometry = { ...r.geometry, ...sol };
  applyGeom(ed, r, 'Вирівнювання: ' + MODES.find((m) => m[0] === mode)![1]);
}

/** Точка кадру o (до виправлення) ↔ q (після). */
function oToQ(ed: Editor, p: [number, number]): [number, number] { const [ow, oh] = dims(ed); return applyM(inv(uprightMatrix(ed.recipe, ow, oh)), p[0], p[1]); }
function qToO(ed: Editor, p: [number, number]): [number, number] { const [ow, oh] = dims(ed); return applyM(uprightMatrix(ed.recipe, ow, oh), p[0], p[1]); }

export const geometryPanel: PanelDef = {
  id: 'geometry', label: 'Геометрія', icon: 'geometry',
  build(el, { ed }) {
    const mode = ed.recipe.upright.mode;
    el.append(h('h3', null, 'Вирівнювання за лініями'),
      h('div', { class: 'chips inpanel', role: 'group', 'aria-label': 'Режим вирівнювання' }, ...MODES.map(([m, l]) =>
        h('button', { class: 'chip' + (m === mode ? ' on' : ''), 'aria-pressed': String(m === mode), onclick: () => runMode(ed, m) }, l))));
    if (mode === 'guided') {
      el.append(h('p', { class: 'hint' }, 'Проведіть пальцем уздовж лінії, яка має бути вертикальною або горизонтальною (до 4). Кінці напрямних можна перетягувати.'),
        h('div', { class: 'row' }, h('button', { class: 'txtbtn', onclick: () => { const r = structuredClone(ed.recipe); r.upright.guides = []; r.geometry = { ...r.geometry, vertical: 0, horizontal: 0, rotate: 0 }; applyGeom(ed, r, 'Напрямні видалено'); } }, 'Видалити напрямні')));
      ed.stageHandler = guideStage(ed); ed.overlayDraw = (ctx) => drawGuides(ed, ctx);
    } else { ed.stageHandler = null; ed.overlayDraw = null; }
    const { w: sw, h: sh } = ed.ren!.full;
    ed.afterInput = (path) => { if (path.startsWith('geometry.') || path === 'optics.distortion') ed.recipe.crop = shrinkToFit(ed.recipe, sw, sh); };
    el.append(h('h3', null, 'Трансформація'),
      ed.slider('geometry.vertical', 'Вертикаль', -100, 100, 0.1).el,
      ed.slider('geometry.horizontal', 'Горизонталь', -100, 100, 0.1).el,
      ed.slider('geometry.rotate', 'Поворот', -20, 20, 0.1, 0, (v) => v.toFixed(1) + '°').el,
      ed.slider('geometry.aspect', 'Пропорції', -100, 100, 1).el,
      ed.slider('geometry.scale', 'Масштаб', 50, 150, 1, 100, (v) => v + ' %').el,
      ed.slider('geometry.offsetX', 'Зсув X', -100, 100, 1).el,
      ed.slider('geometry.offsetY', 'Зсув Y', -100, 100, 1).el,
      h('div', { class: 'row' },
        h('button', { class: 'txtbtn', onclick: () => {
          const r = structuredClone(ed.recipe);
          const asp = (r.crop.cw * dims(ed)[0]) / (r.crop.ch * dims(ed)[1]);
          r.crop = fitCrop({ ...r, crop: { ...r.crop, cx: 0.5, cy: 0.5 } }, sw, sh, asp);
          ed.setRecipe(r, 'Кадр заповнено');
        } }, 'Заповнити кадр'),
        resetRow(ed, ['geometry', 'upright'], 'Геометрія')),
      h('h3', null, 'Оптика'),
      h('p', { class: 'hint' }, 'Профілів об’єктивів немає: корекції задаються вручну.'),
      ed.slider('optics.distortion', 'Дисторсія', -100, 100, 1).el,
      ed.slider('optics.vignette', 'Віньєтування об’єктива', -100, 100, 1).el,
      ed.slider('optics.vignetteMid', 'Середина', 0, 100, 1, 50).el,
      ed.slider('optics.ca', 'Хроматична аберація', -100, 100, 1).el,
      ed.slider('optics.defringePurple', 'Пурпурна облямівка', 0, 100, 1).el,
      ed.slider('optics.defringeGreen', 'Зелена облямівка', 0, 100, 1).el,
      h('div', { class: 'row' }, resetRow(ed, ['optics'], 'Оптика')));
  },
  leave({ ed }) { ed.stageHandler = null; ed.overlayDraw = null; ed.afterInput = null; },
};

function drawGuides(ed: Editor, ctx: CanvasRenderingContext2D) {
  const d = dprOf(); ctx.save();
  for (const g of ed.recipe.upright.guides) {
    const a = qToC(ed, oToQ(ed, [g[0], g[1]])), b = qToC(ed, oToQ(ed, [g[2], g[3]]));
    ctx.lineWidth = 3 * d; ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    ctx.lineWidth = 1.5 * d; ctx.strokeStyle = '#ffd400'; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    ctx.fillStyle = '#ffd400';
    for (const p of [a, b]) { ctx.beginPath(); ctx.arc(p[0], p[1], 6 * d, 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.restore();
}

function guideStage(ed: Editor): Editor['stageHandler'] {
  let gi = -1, end = 0; let fresh = false;
  const setPt = (o: [number, number]) => { const g = ed.recipe.upright.guides[gi]; g[end * 2] = +o[0].toFixed(5); g[end * 2 + 1] = +o[1].toFixed(5); };
  return {
    down: (_e, p) => {
      const q = cToQ(ed, p); if (!q) return false;
      const tol = 26 * dprOf();
      gi = -1;
      ed.recipe.upright.guides.forEach((g, i) => {
        for (const k of [0, 1]) { const c = qToC(ed, oToQ(ed, [g[k * 2], g[k * 2 + 1]])); if (Math.hypot(c[0] - p[0], c[1] - p[1]) < tol) { gi = i; end = k; } }
      });
      fresh = false;
      if (gi < 0) {
        if (ed.recipe.upright.guides.length >= 4) { toast('Найбільше 4 напрямні'); return true; }
        const o = qToO(ed, q);
        ed.recipe.upright.guides.push([o[0], o[1], o[0], o[1]]); gi = ed.recipe.upright.guides.length - 1; end = 1; fresh = true;
      }
      ed.dragging = true; return true;
    },
    move: (_e, p) => { if (gi < 0) return; const q = cToQ(ed, p); if (!q) return; setPt(qToO(ed, q)); ed.drawOverlay(); },
    up: () => {
      if (gi < 0) return;
      const g = ed.recipe.upright.guides[gi];
      const [ow, oh] = dims(ed);
      if (Math.hypot((g[2] - g[0]) * ow, (g[3] - g[1]) * oh) < Math.max(ow, oh) * 0.04) { ed.recipe.upright.guides.splice(gi, 1); gi = -1; ed.dragging = false; ed.drawOverlay(); if (fresh) toast('Проведіть довшу лінію'); return; }
      gi = -1; ed.dragging = false;
      runMode(ed, 'guided');
    },
  };
}
