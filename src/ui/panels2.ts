// Панелі: криві, мікшер кольорів і Ч/б, колірна градація, кадрування.
import { h, toast } from './dom';
import type { Editor } from './editor';
import type { PanelDef } from './panels';
import { resetRow, uToQ } from './panels';
import { HSL_NAMES, HSL_COLORS, identityCurve, type Pt, type Recipe, type Wheel } from '../core/recipe';
import { makeSpline, makeParametric } from '../core/curves';
import { hueWeights, beforeRecipe } from '../gl/renderer';
import { ASPECTS, applyM, cropMatrix, cropInside, fitCrop, orientMatrix, orientedDims, straightenAnalysis, STRAIGHTEN_MIN_CONF } from '../core/geometry';
import { inv, mul, oklabToP3 } from '../core/color';

const dprOf = () => Math.min(3, window.devicePixelRatio || 1);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

// ================= Криві =================
type Ch = 'rgb' | 'r' | 'g' | 'b';
let curveMode: 'point' | 'param' = 'point';
let curveCh: Ch = 'rgb';
const CH_COL: Record<Ch, string> = { rgb: '#e6e6e6', r: '#e05555', g: '#55c055', b: '#5a8ae6' };

export function seg<T extends string>(items: [T, string][], cur: T, on: (v: T) => void, label: string) {
  return h('div', { class: 'seg', role: 'group', 'aria-label': label }, ...items.map(([v, l]) =>
    h('button', { class: v === cur ? 'on' : '', 'aria-pressed': String(v === cur), onclick: () => on(v) }, l)));
}

export function curveCanvas(ed: Editor, getPts?: () => Pt[], color = '#e6e6e6') {
  const cv = h('canvas', { class: 'curvecv', 'aria-label': 'Редактор кривої' });
  const pts = (): Pt[] => (getPts ? getPts() : ed.recipe.curve[curveCh]);
  const mode = () => (getPts ? 'point' : curveMode);
  const col = (): string => (getPts ? color : CH_COL[curveCh]);
  const draw = () => {
    const d = dprOf();
    const W = cv.clientWidth * d, H = cv.clientHeight * d;
    if (!W || !H) return;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const c = cv.getContext('2d')!;
    c.clearRect(0, 0, W, H);
    const P = 10 * d, iw = W - 2 * P, ih = H - 2 * P;
    const X = (x: number) => P + x * iw, Y = (y: number) => P + (1 - y) * ih;
    c.fillStyle = '#262626'; c.fillRect(P, P, iw, ih);
    // гістограма
    const hs = ed.hist;
    if (hs) {
      const a = getPts || curveCh === 'rgb' ? hs.l : hs[curveCh];
      let mx = 1; for (let i = 1; i < 255; i++) mx = Math.max(mx, a[i]);
      c.fillStyle = '#3a3a3a'; c.beginPath(); c.moveTo(X(0), Y(0));
      for (let i = 0; i < 256; i++) c.lineTo(X(i / 255), Y(Math.min(1, Math.sqrt(a[i] / mx)) * 0.9));
      c.lineTo(X(1), Y(0)); c.fill();
    }
    c.strokeStyle = '#3c3c3c'; c.lineWidth = d;
    for (let i = 1; i < 4; i++) { c.beginPath(); c.moveTo(X(i / 4), Y(0)); c.lineTo(X(i / 4), Y(1)); c.moveTo(X(0), Y(i / 4)); c.lineTo(X(1), Y(i / 4)); c.stroke(); }
    c.strokeStyle = '#555'; c.beginPath(); c.moveTo(X(0), Y(0)); c.lineTo(X(1), Y(1)); c.stroke();
    if (mode() === 'param') {
      const f = makeParametric(ed.recipe.pcurve);
      c.strokeStyle = '#e6e6e6'; c.lineWidth = 2 * d; c.beginPath();
      for (let i = 0; i <= 200; i++) { const x = i / 200; const y = f(x); if (i) c.lineTo(X(x), Y(y)); else c.moveTo(X(x), Y(y)); }
      c.stroke();
      c.strokeStyle = '#777'; c.lineWidth = d; c.setLineDash([4 * d, 4 * d]);
      for (const s of [ed.recipe.pcurve.s1, ed.recipe.pcurve.s2, ed.recipe.pcurve.s3]) { c.beginPath(); c.moveTo(X(s), Y(0)); c.lineTo(X(s), Y(1)); c.stroke(); }
      c.setLineDash([]);
      return;
    }
    const f = makeSpline(pts());
    c.strokeStyle = col(); c.lineWidth = 2 * d; c.beginPath();
    for (let i = 0; i <= 200; i++) { const x = i / 200; const y = clamp(f(x), 0, 1); if (i) c.lineTo(X(x), Y(y)); else c.moveTo(X(x), Y(y)); }
    c.stroke();
    for (const [x, y] of pts()) {
      c.fillStyle = '#1e1e1e'; c.strokeStyle = col(); c.lineWidth = 2 * d;
      c.beginPath(); c.arc(X(x), Y(y), 6 * d, 0, Math.PI * 2); c.fill(); c.stroke();
    }
  };
  // жести: торкнутися точки — тягнути; торкнутися поза точкою — додати; витягнути за межі — видалити; подвійний дотик — видалити
  let drag = -1; let lastTap = 0; let lastIdx = -1; let removed = false; let downAt = [0, 0];
  const toXY = (e: PointerEvent): [number, number] => {
    const r = cv.getBoundingClientRect(); const P = 10;
    return [(e.clientX - r.left - P) / (r.width - 2 * P), 1 - (e.clientY - r.top - P) / (r.height - 2 * P)];
  };
  cv.addEventListener('pointerdown', (e) => {
    if (mode() !== 'point') return;
    cv.setPointerCapture(e.pointerId);
    const [x, y] = toXY(e);
    const r = cv.getBoundingClientRect();
    const p = pts();
    let best = -1, bd = 26;
    p.forEach(([px, py], i) => { const dd = Math.hypot((px - x) * r.width, (py - y) * r.height); if (dd < bd) { bd = dd; best = i; } });
    if (best >= 0 && e.timeStamp - lastTap < 400 && lastIdx === best && best > 0 && best < p.length - 1) {
      p.splice(best, 1); ed.commit('Крива: точку видалено'); draw(); drag = -1; lastTap = 0; return;
    }
    lastTap = e.timeStamp; lastIdx = best; downAt = [e.clientX, e.clientY];
    if (best < 0) {
      if (p.length >= 16) return;
      const nx = clamp(x, 0.005, 0.995);
      const ny = clamp(makeSpline(p)(nx), 0, 1);
      p.push([nx, ny]); p.sort((a, b) => a[0] - b[0]);
      best = p.findIndex((q) => q[0] === nx);
      lastIdx = best;
    }
    drag = best; removed = false;
    ed.dragging = true;
  });
  cv.addEventListener('pointermove', (e) => {
    if (drag < 0) return;
    // перетягування — не перший дотик подвійного: наступне торкання точки її не видаляє
    if (Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 6) lastTap = 0;
    const p = pts();
    const [x, y] = toXY(e);
    const inner = drag > 0 && drag < p.length - 1;
    if (inner && (y < -0.18 || y > 1.18)) { // витягнуто за межі — видалити
      p.splice(drag, 1); drag = -1; removed = true; ed.changed(); draw(); return;
    }
    const lo = drag > 0 ? p[drag - 1][0] + 0.01 : 0, hi = drag < p.length - 1 ? p[drag + 1][0] - 0.01 : 1;
    p[drag] = [clamp(x, lo, hi), clamp(y, 0, 1)];
    ed.changed(); draw();
  });
  const up = () => {
    if (drag < 0 && !removed) { ed.dragging = false; return; }
    drag = -1; ed.dragging = false; ed.commit(removed ? 'Крива: точку видалено' : 'Крива'); removed = false; draw();
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  requestAnimationFrame(draw);
  return { el: cv, draw };
}

export const curvesPanel: PanelDef = {
  id: 'curves', label: 'Криві', icon: 'curve',
  build(el, { ed }) {
    const cc = curveCanvas(ed);
    ed.onRecipeChange = () => cc.draw();
    ed.onHistogram = () => cc.draw();
    el.append(h('div', { class: 'row' },
      seg<'point' | 'param'>([['point', 'Точкова'], ['param', 'Параметрична']], curveMode, (v) => { curveMode = v; ed.refreshPanel(); }, 'Тип кривої'),
      curveMode === 'point' ? seg<Ch>([['rgb', 'RGB'], ['r', 'R'], ['g', 'G'], ['b', 'B']], curveCh, (v) => { curveCh = v; ed.refreshPanel(); }, 'Канал') : null));
    el.append(cc.el);
    if (curveMode === 'point') {
      el.append(h('p', { class: 'hint' }, 'Торкніться кривої, щоб додати точку; подвійний дотик або витягування за межі — видалити.'),
        h('div', { class: 'row' },
          h('button', { class: 'txtbtn', onclick: () => { const d = structuredClone(ed.recipe); d.curve[curveCh] = identityCurve(); ed.setRecipe(d, 'Скинуто криву ' + curveCh.toUpperCase()); } }, 'Скинути канал'),
          resetRow(ed, ['curve', 'pcurve'], 'Криві')));
    } else {
      const pct = (v: number) => String(Math.round(v * 100));
      el.append(
        ed.slider('pcurve.highlights', 'Найсвітліші', -100, 100).el,
        ed.slider('pcurve.lights', 'Світлі', -100, 100).el,
        ed.slider('pcurve.darks', 'Темні', -100, 100).el,
        ed.slider('pcurve.shadows', 'Тіні', -100, 100).el,
        h('h3', null, 'Межі зон'),
        ed.slider('pcurve.s1', 'Тіні / темні', 0.05, 0.9, 0.01, 0.25, pct).el,
        ed.slider('pcurve.s2', 'Темні / світлі', 0.1, 0.95, 0.01, 0.5, pct).el,
        ed.slider('pcurve.s3', 'Світлі / найсвітліші', 0.15, 0.98, 0.01, 0.75, pct).el,
        h('div', { class: 'row' }, resetRow(ed, ['pcurve'], 'Параметрична крива')));
    }
  },
  leave({ ed }) { ed.onRecipeChange = null; ed.onHistogram = null; },
};

// ================= Мікшер кольорів і Ч/б =================
let mixMode: 'h' | 's' | 'l' = 's';

function dot(col: string) { return h('span', { class: 'cdot', style: `background:${col}` }); }

export const mixerPanel: PanelDef = {
  id: 'mixer', label: 'Мікшер', icon: 'mixer',
  build(el, { ed }) {
    const r = ed.recipe;
    const picking = onPhoto;
    const bw = r.bw;
    el.append(h('div', { class: 'row' },
      h('button', { class: 'txtbtn' + (bw ? ' primary' : ''), 'aria-pressed': String(bw), onclick: () => { ed.setRecipe({ ...ed.recipe, bw: !bw }, bw ? 'Колір' : 'Ч/б'); } }, 'Ч/б'),
      bw ? null : seg<'h' | 's' | 'l'>([['h', 'Відтінок'], ['s', 'Насиченість'], ['l', 'Яскравість']], mixMode, (v) => { mixMode = v; ed.refreshPanel(); }, 'Параметр мікшера'),
      h('button', { class: 'txtbtn' + (picking ? ' primary' : ''), 'aria-pressed': String(picking), onclick: () => {
        if (onPhoto) { onPhoto = false; ed.stageHandler = null; ed.refreshPanel(); return; }
        pcPick = false; onPhoto = true; startOnPhotoMixer(ed); ed.refreshPanel();
      } }, picking ? 'Тягніть по фото ↕' : 'На фото')));
    if (picking) el.append(h('p', { class: 'hint' }, 'Покладіть палець на колір у фото й тягніть угору або вниз.'));
    const base = bw ? 'bwMix' : `hsl.${mixMode}`;
    HSL_NAMES.forEach((n, i) => {
      const s = ed.slider(`${base}.${i}`, n, -100, 100);
      s.el.querySelector('.lb')!.prepend(dot(HSL_COLORS[i]));
      el.append(s.el);
    });
    el.append(h('div', { class: 'row' }, bw ? resetRow(ed, ['bwMix'], 'Ч/б мікшер') : resetRow(ed, ['hsl'], 'Мікшер')));
    if (!bw) pointColorSection(el, ed);
  },
  leave({ ed }) { ed.stageHandler = null; onPhoto = false; pcPick = false; },
};

// ================= Точковий колір =================
let onPhoto = false, pcPick = false, pcSel = 0;
function pcCss(pc: { L: number; C: number; h: number }) {
  const lin = oklabToP3([pc.L, pc.C * Math.cos(pc.h), pc.C * Math.sin(pc.h)]).map((v) => Math.round(255 * Math.min(1, Math.max(0, v)) ** (1 / 2.2)));
  return `rgb(${lin.join(',')})`;
}
function pointColorSection(el: HTMLElement, ed: Editor) {
  const list = ed.recipe.pointColor;
  if (pcSel >= list.length) pcSel = list.length - 1;
  el.append(h('h3', null, 'Точковий колір'));
  const row = h('div', { class: 'chips inpanel' },
    ...list.map((pc, i) => h('button', { class: 'chip' + (i === pcSel ? ' on' : ''), 'aria-label': `Точка ${i + 1}`, onclick: () => { pcSel = i; ed.refreshPanel(); } }, h('span', { class: 'cdot', style: `background:${pcCss(pc)}` }), String(i + 1))),
    h('button', { class: 'txtbtn' + (pcPick ? ' primary' : ''), 'aria-pressed': String(pcPick), onclick: () => {
      if (pcPick) { pcPick = false; ed.stageHandler = null; ed.refreshPanel(); return; }
      if (list.length >= 8) { toast('Найбільше 8 точок кольору'); return; }
      onPhoto = false; pcPick = true;
      ed.stageHandler = {
        down: (_e, p) => {
          const u = ed.canvasToU(p[0], p[1]); if (!u || !ed.ren || u[0] < 0 || u[1] < 0 || u[0] > 1 || u[1] > 1) return false;
          const c = ed.ren.samplePointColor(ed.recipe, u); if (!c) return false;
          if (c.C < 0.012) { toast('Тут майже немає кольору — виберіть кольорову ділянку'); return true; }
          const r = structuredClone(ed.recipe);
          r.pointColor.push({ L: +c.L.toFixed(4), C: +c.C.toFixed(4), h: +c.h.toFixed(4), hueShift: 0, satShift: 0, lumShift: 0, range: 50 });
          pcSel = r.pointColor.length - 1; pcPick = false; ed.stageHandler = null;
          ed.setRecipe(r, 'Точковий колір: вибрано');
          return true;
        },
      };
      ed.refreshPanel();
    } }, pcPick ? 'Торкніться кольору…' : '+ Піпетка'));
  el.append(row);
  if (pcPick) el.append(h('p', { class: 'hint' }, 'Торкніться на фото кольору, який треба змінити.'));
  const pc = list[pcSel];
  if (!pc) { if (!pcPick) el.append(h('p', { class: 'hint' }, 'Виберіть піпеткою колір на фото й змініть лише його: відтінок, насиченість, яскравість.')); return; }
  const T = () => ed.recipe.pointColor[pcSel] as unknown as Record<string, unknown>;
  el.append(
    ed.slider('hueShift', 'Зсув відтінку', -100, 100, 1, 0, undefined, T).el,
    ed.slider('satShift', 'Насиченість точки', -100, 100, 1, 0, undefined, T).el,
    ed.slider('lumShift', 'Яскравість точки', -100, 100, 1, 0, undefined, T).el,
    ed.slider('range', 'Діапазон', 0, 100, 1, 50, undefined, T).el,
    h('div', { class: 'row' }, h('button', { class: 'txtbtn danger', onclick: () => { const r = structuredClone(ed.recipe); r.pointColor.splice(pcSel, 1); pcSel = Math.max(0, pcSel - 1); ed.setRecipe(r, 'Точку кольору видалено'); } }, 'Видалити точку')),
  );
}

function startOnPhotoMixer(ed: Editor) {
  let w: number[] | null = null; let y0 = 0; let base: number[] = [];
  const arr = (): number[] => (ed.recipe.bw ? ed.recipe.bwMix : ed.recipe.hsl[mixMode]);
  ed.stageHandler = {
    down: (_e, p) => {
      const u = ed.canvasToU(p[0], p[1]); if (!u || !ed.ren || u[0] < 0 || u[1] < 0 || u[0] > 1 || u[1] > 1) return false;
      const rgb = ed.ren.sampleAnalysis(uToQ(ed, u)); if (!rgb) return false;
      const hw = hueWeights(rgb);
      if (hw.chroma < 0.015) { w = null; return true; } // нейтральний колір — нічого міняти
      w = hw.w; y0 = p[1]; base = arr().slice(); ed.dragging = true;
      return true;
    },
    move: (_e, p) => {
      if (!w) return;
      const delta = -(p[1] - y0) / dprOf() * 0.6; // 0.6 одиниці на css-піксель
      const a = arr();
      for (let i = 0; i < 8; i++) a[i] = Math.round(clamp(base[i] + delta * w[i], -100, 100));
      ed.changed();
    },
    up: () => { if (w) { ed.dragging = false; ed.commit(ed.recipe.bw ? 'Ч/б мікшер (на фото)' : 'Мікшер (на фото)'); ed.refreshPanel(); } w = null; },
  };
}

// ================= Колірна градація =================
type Zone = 'shadows' | 'midtones' | 'highlights' | 'global';
let gradeZone: Zone = 'midtones';
const ZONES: [Zone, string][] = [['shadows', 'Тіні'], ['midtones', 'Середні'], ['highlights', 'Світлі'], ['global', 'Загальне']];

function hsvCss(hDeg: number, s: number) {
  return `hsl(${hDeg}, ${Math.round(s * 100)}%, ${Math.round(50 + (1 - s) * 50 * 0.6)}%)`;
}

function wheelEl(ed: Editor, zone: Zone, onChange: () => void) {
  const cv = h('canvas', { class: 'wheel', 'aria-label': 'Коло відтінку й насиченості' });
  const wh = (): Wheel => ed.recipe.grade[zone];
  const draw = () => {
    const d = dprOf(); const S = cv.clientWidth * d; if (!S) return;
    if (cv.width !== S) { cv.width = S; cv.height = S; }
    const c = cv.getContext('2d')!; c.clearRect(0, 0, S, S);
    const R = S / 2 - 6 * d, cx = S / 2, cy = S / 2;
    // кольорове коло з сегментів (без декоративних градієнтів)
    for (let a = 0; a < 360; a += 3) {
      for (let k = 0; k < 6; k++) {
        const r0 = (k / 6) * R, r1 = ((k + 1) / 6) * R;
        c.fillStyle = hsvCss(a, (k + 0.5) / 6);
        c.beginPath(); const A0 = (-a - 1.6) * Math.PI / 180, A1 = (-a + 1.6) * Math.PI / 180;
        c.arc(cx, cy, r1, A0, A1); c.arc(cx, cy, r0, A1, A0, true); c.fill();
      }
    }
    c.fillStyle = 'rgba(30,30,30,.45)'; c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#555'; c.lineWidth = d; c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(cx - 6 * d, cy); c.lineTo(cx + 6 * d, cy); c.moveTo(cx, cy - 6 * d); c.lineTo(cx, cy + 6 * d); c.stroke();
    const w = wh(); const a = w.h * Math.PI / 180, rr = (w.s / 100) * R;
    const px = cx + Math.cos(a) * rr, py = cy - Math.sin(a) * rr;
    c.fillStyle = w.s ? hsvCss(w.h, Math.max(0.3, w.s / 100)) : '#888'; c.strokeStyle = '#fff'; c.lineWidth = 2 * d;
    c.beginPath(); c.arc(px, py, 8 * d, 0, Math.PI * 2); c.fill(); c.stroke();
  };
  let active = false; let grab: [number, number] = [0, 0]; let start: [number, number] = [0, 0]; let lastTap = 0;
  const pos = (e: PointerEvent): [number, number] => {
    const r = cv.getBoundingClientRect(); const R = r.width / 2 - 6;
    return [(e.clientX - r.left - r.width / 2) / R, -(e.clientY - r.top - r.height / 2) / R];
  };
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    if (e.timeStamp - lastTap < 300) { const w = wh(); w.h = 0; w.s = 0; ed.commit('Градація: скинуто коло'); onChange(); draw(); active = false; return; }
    lastTap = e.timeStamp;
    const w = wh(); const a = w.h * Math.PI / 180;
    grab = pos(e); start = [Math.cos(a) * w.s / 100, Math.sin(a) * w.s / 100];
    active = true; ed.dragging = true;
  });
  cv.addEventListener('pointermove', (e) => {
    if (!active) return;
    const p = pos(e);
    // відносне переміщення точки; повільний рух — точніше (0.35×)
    const k = 0.6;
    let x = start[0] + (p[0] - grab[0]) * k, y = start[1] + (p[1] - grab[1]) * k;
    const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
    const w = wh();
    w.s = Math.round(Math.hypot(x, y) * 100);
    w.h = Math.round(((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360);
    ed.changed(); onChange(); draw();
  });
  const up = () => { if (!active) return; active = false; ed.dragging = false; ed.commit('Колірна градація'); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  requestAnimationFrame(draw);
  return { el: cv, draw };
}

export const gradingPanel: PanelDef = {
  id: 'grading', label: 'Градація', icon: 'grade',
  build(el, { ed }) {
    const z = gradeZone;
    el.append(h('div', { class: 'row' }, seg<Zone>(ZONES, z, (v) => { gradeZone = v; ed.refreshPanel(); }, 'Зона градації')));
    const sH = ed.slider(`grade.${z}.h`, 'Відтінок', 0, 359, 1, 0, (v) => `${Math.round(v)}°`);
    const sS = ed.slider(`grade.${z}.s`, 'Насиченість', 0, 100);
    const wv = wheelEl(ed, z, () => { sH.set(ed.recipe.grade[z].h); sS.set(ed.recipe.grade[z].s); });
    ed.onRecipeChange = () => wv.draw();
    el.append(h('div', { class: 'wheelbox' }, wv.el, h('div', { class: 'wheelsl' }, sH.el, sS.el, ed.slider(`grade.${z}.l`, 'Яскравість', -100, 100).el)),
      h('h3', null, 'Для всіх зон'),
      ed.slider('grade.blending', 'Змішування', 0, 100, 1, 50).el,
      ed.slider('grade.balance', 'Баланс', -100, 100).el,
      h('div', { class: 'row' }, resetRow(ed, ['grade'], 'Колірна градація')));
  },
  leave({ ed }) { ed.onRecipeChange = null; },
};

// ================= Кадрування =================
export type GridKind = 'thirds' | 'grid' | 'diag' | 'golden' | 'none';
let gridKind: GridKind = 'thirds';
const GRIDS: [GridKind, string][] = [['thirds', 'Третини'], ['grid', 'Сітка'], ['diag', 'Діагоналі'], ['golden', 'Золотий перетин'], ['none', 'Без сітки']];

export const fullCrop = (r: Recipe): Recipe => ({ ...r, crop: { cx: 0.5, cy: 0.5, cw: 1, ch: 1, angle: 0, aspect: r.crop.aspect } });

function aspectValue(ed: Editor, id: string): number | null {
  const a = ASPECTS.find((x) => x.id === id);
  if (!a || a.r == null) return null;
  if (a.r === 0) { const [ow, oh] = orientedDims(ed.recipe, ed.ren!.full.w, ed.ren!.full.h); return ow / oh; }
  return a.r;
}

/** Найбільший t∈[0,1], для якого lerp(old,new,t) вміщується в зображення. */
function clampCrop(ed: Editor, oldC: Recipe['crop'], newC: Recipe['crop']): Recipe['crop'] {
  const { w, h: hh } = ed.ren!.full;
  const ok = (c: Recipe['crop']) => cropInside({ ...ed.recipe, crop: c }, w, hh);
  if (ok(newC)) return newC;
  if (!ok(oldC)) return newC;
  let lo = 0, hi = 1;
  const at = (t: number) => ({ ...newC, cx: oldC.cx + (newC.cx - oldC.cx) * t, cy: oldC.cy + (newC.cy - oldC.cy) * t, cw: oldC.cw + (newC.cw - oldC.cw) * t, ch: oldC.ch + (newC.ch - oldC.ch) * t });
  for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (ok(at(m))) lo = m; else hi = m; }
  return at(lo);
}

/** Зменшує кадр навколо центру, доки він не вміститься (після повороту). */
export function shrinkToFit(r: Recipe, sw: number, sh: number): Recipe['crop'] {
  const c = { ...r.crop };
  const ok = (k: number) => cropInside({ ...r, crop: { ...c, cw: c.cw * k, ch: c.ch * k } }, sw, sh);
  if (ok(1)) return c;
  // центр має бути всередині — інакше повертаємо в центр
  if (!ok(0.001)) { c.cx = 0.5; c.cy = 0.5; }
  let lo = 0.001, hi = 1;
  for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
  return { ...c, cw: c.cw * lo, ch: c.ch * lo };
}

/** Зміна орієнтації (поворот/віддзеркалення) зі збереженням кадру та локальних правок. */
export function reorient(r: Recipe, next: Recipe['orient'], sw: number, sh: number): Recipe {
  const M = mul(inv(orientMatrix({ ...r, orient: next })), orientMatrix(r)); // o_old → o_new
  const out: Recipe = structuredClone(r);
  out.orient = { ...next };
  const parity = ((r.orient.rot + next.rot) % 2) === 1;
  const flips = (r.orient.flipH !== next.flipH ? 1 : 0) + (r.orient.flipV !== next.flipV ? 1 : 0);
  const mirror = flips % 2 === 1;
  const c = r.crop;
  const [cx, cy] = applyM(M, c.cx, c.cy);
  out.crop = { ...c, cx, cy, cw: parity ? c.ch : c.cw, ch: parity ? c.cw : c.ch, angle: mirror ? -c.angle : c.angle,
    aspect: parity ? (ASPECTS.find((a) => a.id === c.aspect.split(':').reverse().join(':'))?.id ?? c.aspect) : c.aspect };
  // локальні правки живуть у q-кадрі; без геометрії q = o, тож переносимо координати
  const P = (x: number, y: number) => applyM(M, x, y);
  for (const m of out.masks) for (const k of m.comps) {
    if (k.type === 'linear') { [k.x0, k.y0] = P(k.x0, k.y0); [k.x1, k.y1] = P(k.x1, k.y1); }
    else if (k.type === 'radial') { [k.cx, k.cy] = P(k.cx, k.cy); if (parity) [k.rx, k.ry] = [k.ry, k.rx]; if (mirror) k.angle = -k.angle; }
    else if (k.type === 'brush') for (const d of k.dabs) [d.x, d.y] = P(d.x, d.y);
  }
  for (const s of out.heal) {
    [s.x, s.y] = P(s.x, s.y); [s.sx, s.sy] = P(s.sx, s.sy);
    if (s.pts) for (let i = 0; i + 1 < s.pts.length; i += 2) [s.pts[i], s.pts[i + 1]] = P(s.pts[i], s.pts[i + 1]);
  }
  if (!cropInside(out, sw, sh)) out.crop = shrinkToFit(out, sw, sh);
  return out;
}

function drawCropOverlay(ed: Editor, c: CanvasRenderingContext2D) {
  const lp = ed.ren?.lastPreview; if (!lp) return;
  const d = dprOf();
  const [ow, oh] = orientedDims(ed.recipe, ed.ren!.full.w, ed.ren!.full.h);
  const M = cropMatrix(ed.recipe, ow, oh);
  const toC = (u: number, v: number): [number, number] => { const q = applyM(M, u, v); return [lp.ox + q[0] * lp.fullW, lp.oy + q[1] * lp.fullH]; };
  const corners = [toC(0, 0), toC(1, 0), toC(1, 1), toC(0, 1)];
  const W = c.canvas.width, H = c.canvas.height;
  c.save();
  c.fillStyle = 'rgba(0,0,0,.55)';
  c.beginPath(); c.rect(0, 0, W, H);
  c.moveTo(...corners[0]); c.lineTo(...corners[3]); c.lineTo(...corners[2]); c.lineTo(...corners[1]); c.closePath();
  c.fill('evenodd');
  c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 1.5 * d;
  c.beginPath(); corners.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p))); c.closePath(); c.stroke();
  // сітка
  c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = d;
  const line = (a: [number, number], b: [number, number]) => { c.beginPath(); c.moveTo(...toC(...a)); c.lineTo(...toC(...b)); c.stroke(); };
  const g = gridKind;
  if (g === 'thirds') for (const t of [1 / 3, 2 / 3]) { line([t, 0], [t, 1]); line([0, t], [1, t]); }
  if (g === 'grid') for (let i = 1; i < 8; i++) { line([i / 8, 0], [i / 8, 1]); line([0, i / 8], [1, i / 8]); }
  if (g === 'diag') { line([0, 0], [1, 1]); line([1, 0], [0, 1]); }
  if (g === 'golden') for (const t of [0.382, 0.618]) { line([t, 0], [t, 1]); line([0, t], [1, t]); }
  // кутові ручки
  c.strokeStyle = '#fff'; c.lineWidth = 4 * d;
  const L = 0.06;
  const cn: [number, number, number, number][] = [[0, 0, 1, 1], [1, 0, -1, 1], [1, 1, -1, -1], [0, 1, 1, -1]];
  const [cw, ch] = [ed.recipe.crop.cw * ow, ed.recipe.crop.ch * oh];
  const lx = Math.min(L, (L * Math.max(cw, ch)) / cw), ly = Math.min(L, (L * Math.max(cw, ch)) / ch);
  for (const [u, v, su, sv] of cn) { c.beginPath(); c.moveTo(...toC(u + su * lx, v)); c.lineTo(...toC(u, v)); c.lineTo(...toC(u, v + sv * ly)); c.stroke(); }
  c.restore();
}

function cropHandler(ed: Editor): Editor['stageHandler'] {
  let mode: 'move' | 'corner' | 'edge' | null = null; let sx = 0, sy = 0; let startC: Recipe['crop'] | null = null; let startP: [number, number] = [0, 0];
  const orientedPx = (p: [number, number]): [number, number] | null => {
    const lp = ed.ren?.lastPreview; if (!lp) return null;
    const [ow, oh] = orientedDims(ed.recipe, ed.ren!.full.w, ed.ren!.full.h);
    return [((p[0] - lp.ox) / lp.fullW) * ow, ((p[1] - lp.oy) / lp.fullH) * oh];
  };
  return {
    down: (_e, p) => {
      const lp = ed.ren?.lastPreview; if (!lp) return false;
      const [ow, oh] = orientedDims(ed.recipe, ed.ren!.full.w, ed.ren!.full.h);
      const M = cropMatrix(ed.recipe, ow, oh);
      const toC = (u: number, v: number) => { const q = applyM(M, u, v); return [lp.ox + q[0] * lp.fullW, lp.oy + q[1] * lp.fullH]; };
      const tol = 30 * dprOf();
      mode = null;
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const c = toC(u, v);
        if (Math.hypot(c[0] - p[0], c[1] - p[1]) < tol) { mode = 'corner'; sx = u ? 1 : -1; sy = v ? 1 : -1; }
      }
      if (!mode && !aspectValue(ed, ed.recipe.crop.aspect)) {
        for (const [u, v, a, b] of [[0.5, 0, 0, -1], [1, 0.5, 1, 0], [0.5, 1, 0, 1], [0, 0.5, -1, 0]]) {
          const c = toC(u, v);
          if (Math.hypot(c[0] - p[0], c[1] - p[1]) < tol) { mode = 'edge'; sx = a; sy = b; }
        }
      }
      if (!mode) {
        const q: [number, number] = [(p[0] - lp.ox) / lp.fullW, (p[1] - lp.oy) / lp.fullH];
        const u = applyM(inv(M), q[0], q[1]);
        if (u[0] >= 0 && u[0] <= 1 && u[1] >= 0 && u[1] <= 1) mode = 'move'; else return false;
      }
      startC = { ...ed.recipe.crop }; startP = orientedPx(p)!; ed.dragging = true;
      return true;
    },
    move: (_e, p) => {
      if (!mode || !startC) return;
      const P = orientedPx(p)!; const { w: sw, h: sh } = ed.ren!.full;
      const [ow, oh] = orientedDims(ed.recipe, sw, sh);
      const c0 = startC; const a = c0.angle * Math.PI / 180;
      const ex = [Math.cos(a), Math.sin(a)], ey = [-Math.sin(a), Math.cos(a)];
      let next = { ...c0 };
      if (mode === 'move') {
        next.cx = c0.cx + (P[0] - startP[0]) / ow; next.cy = c0.cy + (P[1] - startP[1]) / oh;
      } else {
        const W0 = c0.cw * ow, H0 = c0.ch * oh, C = [c0.cx * ow, c0.cy * oh];
        const min = 0.04 * Math.max(ow, oh);
        const fsx = mode === 'edge' && sx === 0 ? 0 : sx, fsy = mode === 'edge' && sy === 0 ? 0 : sy;
        const F = [C[0] - fsx * ex[0] * W0 / 2 - fsy * ey[0] * H0 / 2, C[1] - fsx * ex[1] * W0 / 2 - fsy * ey[1] * H0 / 2];
        const dvec = [P[0] - F[0], P[1] - F[1]];
        let w = fsx ? Math.max(min, fsx * (dvec[0] * ex[0] + dvec[1] * ex[1])) : W0;
        let hh = fsy ? Math.max(min, fsy * (dvec[0] * ey[0] + dvec[1] * ey[1])) : H0;
        const ar = aspectValue(ed, c0.aspect);
        if (ar) { if (w / hh > ar) hh = w / ar; else w = hh * ar; }
        if (mode === 'edge') { // протилежний край нерухомий, по іншій осі — центр
          const nC = [F[0] + fsx * ex[0] * w / 2 + fsy * ey[0] * hh / 2, F[1] + fsx * ex[1] * w / 2 + fsy * ey[1] * hh / 2];
          next = { ...c0, cx: nC[0] / ow, cy: nC[1] / oh, cw: w / ow, ch: hh / oh };
        } else {
          const nC = [F[0] + fsx * ex[0] * w / 2 + fsy * ey[0] * hh / 2, F[1] + fsx * ex[1] * w / 2 + fsy * ey[1] * hh / 2];
          next = { ...c0, cx: nC[0] / ow, cy: nC[1] / oh, cw: w / ow, ch: hh / oh };
        }
      }
      ed.recipe.crop = clampCrop(ed, ed.recipe.crop, next);
      ed.drawOverlay();
    },
    up: () => { if (mode) { ed.dragging = false; ed.commit('Кадрування'); ed.requestRender(); } mode = null; startC = null; },
  };
}

async function autoAngle(ed: Editor): Promise<number | null> {
  const ren = ed.ren!;
  const r = fullCrop(beforeRecipe(ed.recipe));
  r.crop.angle = 0; r.vignette.amount = 0; r.grain.amount = 0;
  const [W, H] = ren.outDims(r);
  const s = Math.min(1, 640 / Math.max(W, H));
  const w = Math.max(8, Math.round(W * s)), hh = Math.max(8, Math.round(H * s));
  const px = ren.renderRegion(r, w, hh, { x: 0, y: 0, w, h: hh }, null, { outSRGB: true, dither: false, noSharpen: true }, 'h');
  const g = new Float32Array(w * hh);
  for (let i = 0; i < w * hh; i++) g[i] = (px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11) / 255;
  // рендер у FBO: рядок 0 readPixels — верх кадру
  const a = straightenAnalysis(g, w, hh);
  return a.conf < STRAIGHTEN_MIN_CONF ? null : Math.abs(a.angle) < 0.25 ? 0 : a.angle;
}

export const cropPanel: PanelDef = {
  id: 'crop', label: 'Кадр', icon: 'crop',
  build(el, { ed }) {
    ed.previewXform = fullCrop;
    ed.overlayDraw = (c) => drawCropOverlay(ed, c);
    ed.stageHandler = cropHandler(ed);
    const r = ed.recipe;
    const { w: sw, h: sh } = ed.ren?.full ?? { w: 1, h: 1 };
    const setAspect = (id: string) => {
      const d = structuredClone(ed.recipe); d.crop.aspect = id;
      const ar = aspectValue(ed, id);
      if (ar) d.crop = { ...fitCrop({ ...d, crop: { ...d.crop, cx: 0.5, cy: 0.5 } }, sw, sh, ar), aspect: id };
      ed.setRecipe(d, 'Пропорції: ' + (ASPECTS.find((a) => a.id === id)?.label ?? id));
    };
    el.append(h('div', { class: 'chips inpanel', role: 'group', 'aria-label': 'Пропорції' },
      ...ASPECTS.map((a) => h('button', { class: 'chip' + (r.crop.aspect === a.id ? ' on' : ''), onclick: () => setAspect(a.id) }, a.label))));
    const ang = ed.slider('crop.angle', 'Кут', -45, 45, 0.1, 0, (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '°');
    // після зміни кута кадр зменшується, щоб не було порожніх кутів
    ed.afterInput = (path) => { if (path === 'crop.angle') { ed.recipe.crop = shrinkToFit(ed.recipe, sw, sh); ed.drawOverlay(); } };
    el.append(ang.el);
    el.append(h('div', { class: 'row' },
      h('button', { class: 'txtbtn', onclick: async () => {
        const pid = ed.photo.id; const a = await autoAngle(ed);
        if (ed.photo.id !== pid) return; // тим часом відкрито інше фото — кут не для нього
        if (a == null) { toast('Прямих ліній не знайдено — вирівняйте кут вручну'); return; }
        const d = structuredClone(ed.recipe); d.crop.angle = Math.round(a * 10) / 10;
        const ar = aspectValue(ed, d.crop.aspect) ?? (d.crop.cw * orientedDims(d, sw, sh)[0]) / (d.crop.ch * orientedDims(d, sw, sh)[1]);
        d.crop = { ...fitCrop({ ...d, crop: { ...d.crop, cx: 0.5, cy: 0.5 } }, sw, sh, ar), aspect: d.crop.aspect };
        ed.setRecipe(d, `Автовирівнювання (${d.crop.angle.toFixed(1)}°)`);
      } }, 'Авто'),
      h('button', { class: 'txtbtn', 'aria-label': 'Повернути на 90°', onclick: () => ed.setRecipe(reorient(ed.recipe, { ...ed.recipe.orient, rot: (ed.recipe.orient.rot + 1) % 4 }, sw, sh), 'Поворот 90°') }, 'Поворот 90°'),
      h('button', { class: 'txtbtn', onclick: () => ed.setRecipe(reorient(ed.recipe, { ...ed.recipe.orient, flipH: !ed.recipe.orient.flipH }, sw, sh), 'Віддзеркалення ↔') }, '↔'),
      h('button', { class: 'txtbtn', onclick: () => ed.setRecipe(reorient(ed.recipe, { ...ed.recipe.orient, flipV: !ed.recipe.orient.flipV }, sw, sh), 'Віддзеркалення ↕') }, '↕'),
      h('button', { class: 'txtbtn', onclick: () => {
        const o = reorient(ed.recipe, { rot: 0, flipH: false, flipV: false }, sw, sh);
        o.crop = { cx: 0.5, cy: 0.5, cw: 1, ch: 1, angle: 0, aspect: 'free' };
        ed.setRecipe(o, 'Скинуто кадрування');
      } }, 'Скинути')));
    el.append(h('h3', null, 'Сітка'), h('div', { class: 'chips inpanel', role: 'group', 'aria-label': 'Сітка' },
      ...GRIDS.map(([k, l]) => h('button', { class: 'chip' + (gridKind === k ? ' on' : ''), onclick: () => { gridKind = k; ed.refreshPanel(); } }, l))));
    el.append(h('p', { class: 'hint' }, 'Тягніть кути або краї рамки; тягніть усередині, щоб зсунути кадр.'));
  },
  leave({ ed }) { ed.previewXform = null; ed.afterInput = null; ed.stageHandler = null; ed.requestRender(); },
};

export { gridKind };
