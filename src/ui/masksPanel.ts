// Панель «Маски»: пензель, лінійний і радіальний градієнти, діапазони кольору й яскравості, AI-маски;
// додавання / віднімання / перетин, інверсія, сила, назва, дублювання, показ маски, локальні правки.
import { h, sheet, promptSheet, toast, ib } from './dom';
import type { Editor } from './editor';
import type { PanelDef } from './panels';
import { curveCanvas } from './panels2';
import { defaultLocal, uid, type Mask, type MaskComp, type MaskMode, type BrushComp, type AITarget, type LocalAdj } from '../core/recipe';
import { applyM, cropMatrix, orientedDims } from '../core/geometry';
import { inv } from '../core/color';
import { AI_TARGETS, aiAvailable, ensureAI, rasterReady, type RasterTarget } from './ai';

let selMask = 0, selComp = 0;
let showMask = false;
const brush = { size: 12, feather: 50, flow: 60, density: 100, auto: false, erase: false };

export const COMP_LABEL: Record<string, string> = { brush: 'Пензель', linear: 'Лінійний градієнт', radial: 'Радіальний градієнт', color: 'Діапазон кольору', luma: 'Діапазон яскравості', ai: 'AI', depth: 'Глибина' };
const MODE_LABEL: Record<MaskMode, string> = { add: 'Додати', sub: 'Відняти', int: 'Перетнути' };
const dprOf = () => Math.min(3, window.devicePixelRatio || 1);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function qAsp(ed: Editor): [number, number] {
  const [ow, oh] = orientedDims(ed.recipe, ed.ren!.full.w, ed.ren!.full.h); const m = Math.max(ow, oh);
  return [ow / m, oh / m];
}
export function qToC(ed: Editor, q: [number, number]): [number, number] {
  const lp = ed.ren!.lastPreview!; const [ow, oh] = orientedDims(ed.recipe, ed.ren!.full.w, ed.ren!.full.h);
  const u = applyM(inv(cropMatrix(ed.recipe, ow, oh)), q[0], q[1]);
  return [lp.ox + u[0] * lp.fullW, lp.oy + u[1] * lp.fullH];
}
export function cToQ(ed: Editor, p: [number, number]): [number, number] | null {
  const u = ed.canvasToU(p[0], p[1]); if (!u) return null;
  const [ow, oh] = orientedDims(ed.recipe, ed.ren!.full.w, ed.ren!.full.h);
  return applyM(cropMatrix(ed.recipe, ow, oh), u[0], u[1]);
}
/** Пікселів канви на одиницю «довгого боку» q-кадру. */
export function pxPerLong(ed: Editor): number {
  const a = qToC(ed, [0.5, 0.5]); const [ax, ay] = qAsp(ed);
  const b = qToC(ed, [0.5 + 0.1 / ax, 0.5]); void ay;
  return Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1;
}

function newComp(type: MaskComp['type'], mode: MaskMode = 'add', target?: AITarget): MaskComp {
  const base = { id: uid(), mode, invert: false };
  switch (type) {
    case 'brush': return { ...base, type, dabs: [] };
    case 'linear': return { ...base, type, x0: 0.5, y0: 0.15, x1: 0.5, y1: 0.55 };
    case 'radial': return { ...base, type, cx: 0.5, cy: 0.5, rx: 0.22, ry: 0.22, angle: 0, feather: 50 };
    case 'color': return { ...base, type, samples: [], range: 50 };
    case 'luma': return { ...base, type, lo: 60, hi: 100, feather: 15 };
    case 'ai': return { ...base, type, target: target ?? 'subject' };
    default: return { ...base, type: 'depth', lo: 0, hi: 40, feather: 15 };
  }
}

const cur = (ed: Editor): Mask | null => ed.recipe.masks[selMask] ?? null;
const curComp = (ed: Editor): MaskComp | null => cur(ed)?.comps[selComp] ?? null;

function addMask(ed: Editor, type: MaskComp['type'], target?: AITarget) {
  if (ed.recipe.masks.length >= 8) { toast('Найбільше 8 масок на фото'); return; }
  const n = ed.recipe.masks.length + 1;
  const name = type === 'ai' ? (AI_TARGETS.find((t) => t.id === target)?.label ?? 'AI') : COMP_LABEL[type];
  const m: Mask = { id: uid(), name: `${name} ${n}`, amount: 100, invert: false, comps: [newComp(type, 'add', target)], adj: defaultLocal() };
  const r = structuredClone(ed.recipe); r.masks.push(m);
  selMask = r.masks.length - 1; selComp = 0;
  ed.setRecipe(r, 'Нова маска: ' + m.name);
  if (type === 'ai') void runAI(ed, target!);
  if (type === 'depth') void runAI(ed, 'depth');
}

async function runAI(ed: Editor, target: RasterTarget) {
  const ok = await ensureAI(ed, target);
  if (ok) { ed.requestRender(); ed.refreshPanel(); }
}

function addCompSheet(ed: Editor, mode: MaskMode) {
  sheet(MODE_LABEL[mode] + ' до маски', (b, close) => {
    const pick = (type: MaskComp['type'], target?: AITarget) => {
      const m = cur(ed); if (!m) return;
      if (m.comps.length >= 8) { toast('Найбільше 8 складових'); return; }
      const r = structuredClone(ed.recipe); r.masks[selMask].comps.push(newComp(type, mode, target));
      selComp = r.masks[selMask].comps.length - 1;
      close(); ed.setRecipe(r, `${MODE_LABEL[mode]}: ${COMP_LABEL[type]}`);
      if (type === 'ai') void runAI(ed, target!);
      if (type === 'depth') void runAI(ed, 'depth');
    };
    b.append(typeGrid(pick));
  });
}

function typeGrid(pick: (t: MaskComp['type'], target?: AITarget) => void) {
  const btn = (label: string, f: () => void, testid?: string) => h('button', { class: 'txtbtn', 'data-testid': testid, onclick: f }, label);
  const ai = AI_TARGETS.filter((t) => aiAvailable(t.id));
  return h('div', null,
    h('div', { class: 'row' },
      btn('Пензель', () => pick('brush'), 'mask-brush'), btn('Лінійна', () => pick('linear'), 'mask-linear'), btn('Радіальна', () => pick('radial'), 'mask-radial'),
      btn('Колір', () => pick('color'), 'mask-color'), btn('Яскравість', () => pick('luma'), 'mask-luma')),
    ai.length ? h('h3', null, 'Автоматично (на пристрої)') : null,
    ai.length ? h('div', { class: 'row' }, ...ai.map((t) => btn(t.label, () => pick('ai', t.id), 'mask-ai-' + t.id)), btn('Глибина', () => pick('depth'), 'mask-depth')) : null);
}

function maskMenu(ed: Editor) {
  const m = cur(ed); if (!m) return;
  sheet(m.name, (b, close) => {
    const li = (label: string, f: () => void, cls = '') => h('button', { class: 'li ' + cls, onclick: () => { close(); f(); } }, label);
    b.append(
      li('Перейменувати', async () => { const n = await promptSheet('Назва маски', m.name); if (n) { const r = structuredClone(ed.recipe); r.masks[selMask].name = n; ed.setRecipe(r, 'Маску перейменовано'); } }),
      li('Дублювати', () => {
        if (ed.recipe.masks.length >= 8) { toast('Найбільше 8 масок'); return; }
        const r = structuredClone(ed.recipe); const c = structuredClone(m);
        c.id = uid(); c.name = m.name + ' (копія)'; c.comps.forEach((k) => (k.id = uid()));
        r.masks.splice(selMask + 1, 0, c); selMask++; ed.setRecipe(r, 'Маску дубльовано');
      }),
      li(m.invert ? 'Скасувати інверсію' : 'Інвертувати', () => { const r = structuredClone(ed.recipe); r.masks[selMask].invert = !m.invert; ed.setRecipe(r, 'Інверсія маски'); }),
      li('Скинути правки маски', () => { const r = structuredClone(ed.recipe); r.masks[selMask].adj = defaultLocal(); ed.setRecipe(r, 'Скинуто правки маски'); }),
      li('Видалити маску', () => { const r = structuredClone(ed.recipe); r.masks.splice(selMask, 1); selMask = Math.max(0, selMask - 1); selComp = 0; ed.setRecipe(r, 'Маску видалено'); }, 'danger'));
  });
}

const ev = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2);

export const masksPanel: PanelDef = {
  id: 'masks', label: 'Маски', icon: 'mask',
  build(el, { ed }) {
    const r = ed.recipe;
    if (selMask >= r.masks.length) selMask = Math.max(0, r.masks.length - 1);
    const m = cur(ed);
    if (!m) {
      ed.maskShow = null; ed.stageHandler = null; ed.overlayDraw = null;
      el.append(h('h3', null, 'Нова маска'), typeGrid((t, target) => addMask(ed, t, target)),
        h('p', { class: 'hint' }, 'Маска обмежує правки частиною фото. Складові можна додавати, віднімати й перетинати.'));
      return;
    }
    if (selComp >= m.comps.length) selComp = 0;
    ed.maskShow = showMask ? selMask : null;
    // список масок
    el.append(h('div', { class: 'chips inpanel', role: 'group', 'aria-label': 'Маски' },
      ...r.masks.map((mm, i) => h('button', { class: 'chip' + (i === selMask ? ' on' : ''), onclick: () => { selMask = i; selComp = 0; ed.refreshPanel(); ed.requestRender(); } }, mm.name)),
      h('button', { class: 'chip', 'aria-label': 'Нова маска', onclick: () => sheet('Нова маска', (b, close) => b.append(typeGrid((t, target) => { close(); addMask(ed, t, target); }))) }, '+')));
    el.append(h('div', { class: 'row' },
      h('button', { class: 'txtbtn' + (showMask ? ' primary' : ''), 'aria-pressed': String(showMask), onclick: () => { showMask = !showMask; ed.refreshPanel(); ed.requestRender(); } }, 'Показати маску'),
      h('div', { style: 'flex:1' }),
      ib('more', 'Дії з маскою', () => maskMenu(ed))));
    // складові
    el.append(h('h3', null, 'Складові'));
    m.comps.forEach((c, i) => {
      const label = c.type === 'ai' ? AI_TARGETS.find((t) => t.id === c.target)?.label ?? 'AI' : COMP_LABEL[c.type];
      const row = h('div', { class: 'comp' + (i === selComp ? ' on' : ''), onclick: () => { selComp = i; ed.refreshPanel(); } },
        h('span', { class: 'cmode' }, i === 0 && c.mode !== 'sub' ? '' : c.mode === 'add' ? '+' : c.mode === 'sub' ? '−' : '∩'),
        h('span', { class: 'cname' }, label + (c.invert ? ' (інв.)' : '')),
        h('button', { class: 'txtbtn sm', onclick: (e: Event) => { e.stopPropagation(); const rr = structuredClone(ed.recipe); rr.masks[selMask].comps[i].invert = !c.invert; ed.setRecipe(rr, 'Інверсія складової'); } }, 'Інв.'),
        m.comps.length > 1 ? h('button', { class: 'txtbtn sm', 'aria-label': 'Видалити складову', onclick: (e: Event) => { e.stopPropagation(); const rr = structuredClone(ed.recipe); rr.masks[selMask].comps.splice(i, 1); selComp = 0; ed.setRecipe(rr, 'Складову видалено'); } }, '✕') : null);
      el.append(row);
    });
    el.append(h('div', { class: 'row' },
      h('button', { class: 'txtbtn', onclick: () => addCompSheet(ed, 'add') }, '+ Додати'),
      h('button', { class: 'txtbtn', onclick: () => addCompSheet(ed, 'sub') }, '− Відняти'),
      h('button', { class: 'txtbtn', onclick: () => addCompSheet(ed, 'int') }, '∩ Перетнути')));
    const c = curComp(ed)!;
    buildCompTools(el, ed, c);
    // сила маски
    el.append(h('h3', null, 'Маска'), ed.slider('amount', 'Сила маски', 0, 200, 1, 100, (v) => v + ' %', () => cur(ed) as unknown as Record<string, unknown>).el);
    // локальні правки
    const A = () => cur(ed)!.adj as unknown as Record<string, unknown>;
    const s = (k: keyof LocalAdj, l: string, mn = -100, mx = 100, st = 1, f?: (v: number) => string) => ed.slider(k, l, mn, mx, st, 0, f, A).el;
    el.append(h('h3', null, 'Світло'), s('exposure', 'Експозиція', -4, 4, 0.01, ev), s('contrast', 'Контраст'), s('highlights', 'Світлі ділянки'), s('shadows', 'Тіні'), s('whites', 'Точка білого'), s('blacks', 'Точка чорного'),
      h('h3', null, 'Колір'), s('temp', 'Температура'), s('tint', 'Відтінок'), s('hue', 'Зсув відтінку'), s('saturation', 'Насиченість'),
      h('h3', null, 'Ефекти'), s('texture', 'Текстура'), s('clarity', 'Чіткість'), s('dehaze', 'Видалення серпанку'),
      h('h3', null, 'Деталі'), s('sharpness', 'Різкість'), s('noise', 'Зменшення шуму', 0, 100),
      h('h3', null, 'Крива маски'));
    const cc = curveCanvas(ed, () => cur(ed)!.adj.curve); let rc!: HTMLButtonElement;
    el.append(cc.el, h('div', { class: 'row' }, rc = h('button', { class: 'txtbtn', disabled: JSON.stringify(cur(ed)!.adj.curve) === '[[0,0],[1,1]]', onclick: () => { const rr = structuredClone(ed.recipe); rr.masks[selMask].adj.curve = [[0, 0], [1, 1]]; ed.setRecipe(rr, 'Скинуто криву маски'); } }, 'Скинути криву')));
    // «Скинути криву» активна лише тоді, коли криву змінено (оновлюється й під час руху точки)
    ed.onRecipeChange = () => { const m2 = cur(ed); if (m2) rc.disabled = JSON.stringify(m2.adj.curve) === '[[0,0],[1,1]]'; };
    ed.onHistogram = () => cc.draw();
    ed.overlayDraw = (ctx) => drawOverlay(ed, ctx);
    ed.stageHandler = stageFor(ed, c);
  },
  leave({ ed }) { ed.maskShow = null; ed.stageHandler = null; ed.overlayDraw = null; },
};

function buildCompTools(el: HTMLElement, ed: Editor, c: MaskComp) {
  const C = () => curComp(ed) as unknown as Record<string, unknown>;
  if (c.type === 'brush') {
    const B = () => brush as unknown as Record<string, unknown>;
    el.append(h('h3', null, 'Пензель'),
      h('div', { class: 'row' },
        h('div', { class: 'seg' },
          h('button', { class: brush.erase ? '' : 'on', onclick: () => { brush.erase = false; ed.refreshPanel(); } }, 'Малювати'),
          h('button', { class: brush.erase ? 'on' : '', onclick: () => { brush.erase = true; ed.refreshPanel(); } }, 'Гумка')),
        h('button', { class: 'txtbtn' + (brush.auto ? ' primary' : ''), 'aria-pressed': String(brush.auto), onclick: () => { brush.auto = !brush.auto; ed.refreshPanel(); } }, 'Автомаска')),
      ed.slider('size', 'Розмір', 1, 100, 1, 12, undefined, B).el,
      ed.slider('feather', 'Розтушування', 0, 100, 1, 50, undefined, B).el,
      ed.slider('flow', 'Потік', 1, 100, 1, 60, undefined, B).el,
      ed.slider('density', 'Щільність', 1, 100, 1, 100, undefined, B).el,
      h('p', { class: 'hint' }, 'Малюйте одним пальцем; двома — масштаб. Автомаска не виходить за межі кольору під центром пензля.'));
  } else if (c.type === 'linear') {
    el.append(h('p', { class: 'hint' }, 'Тягніть білі точки: перша — повна дія, друга — кінець переходу. Тягніть середину, щоб зсунути.'));
  } else if (c.type === 'radial') {
    el.append(h('p', { class: 'hint' }, 'Тягніть центр, щоб зсунути; бічні точки — розмір; верхню — поворот.'), ed.slider('feather', 'Розтушування', 0, 100, 1, 50, undefined, C).el);
  } else if (c.type === 'color') {
    el.append(h('p', { class: 'hint' }, `Торкніться фото, щоб узяти колір (до 3). Зразків: ${c.samples.length}.`),
      ed.slider('range', 'Діапазон', 0, 100, 1, 50, undefined, C).el,
      h('div', { class: 'row' }, h('button', { class: 'txtbtn', onclick: () => { const r = structuredClone(ed.recipe); (r.masks[selMask].comps[selComp] as { samples: unknown[] }).samples = []; ed.setRecipe(r, 'Зразки кольору очищено'); } }, 'Очистити зразки')));
  } else if (c.type === 'luma') {
    el.append(ed.slider('lo', 'Від', 0, 100, 1, 60, undefined, C).el, ed.slider('hi', 'До', 0, 100, 1, 100, undefined, C).el, ed.slider('feather', 'Плавність', 0, 50, 1, 15, undefined, C).el);
  } else if (c.type === 'ai') {
    const ready = ed.ren?.layerOf.has(c.id);
    el.append(h('p', { class: 'hint' }, ready ? 'Маску обчислено на пристрої для цього фото.' : 'Обчислення маски…'));
  } else if (c.type === 'depth') {
    const ready = !!ed.ren && rasterReady(ed.ren, ed.recipe, 'depth');
    el.append(h('p', { class: 'hint' }, ready ? 'Діапазон глибини: 0 — найближче, 100 — найдальше.' : 'Обчислення карти глибини…'),
      ed.slider('lo', 'Від', 0, 100, 1, 0, undefined, C).el, ed.slider('hi', 'До', 0, 100, 1, 40, undefined, C).el, ed.slider('feather', 'Плавність', 0, 50, 1, 15, undefined, C).el);
  }
}

// ---------- Рамки й ручки на фото ----------
function linePts(c: { x0: number; y0: number; x1: number; y1: number }, ed: Editor) {
  const [ax, ay] = qAsp(ed);
  const a = [c.x0 * ax, c.y0 * ay], b = [c.x1 * ax, c.y1 * ay];
  const d = [b[0] - a[0], b[1] - a[1]]; const L = Math.hypot(d[0], d[1]) || 1;
  return { a, b, n: [-d[1] / L, d[0] / L], ax, ay };
}

function ellipsePts(c: { cx: number; cy: number; rx: number; ry: number; angle: number }, ed: Editor, k = 1): [number, number][] {
  const [ax, ay] = qAsp(ed); const an = (c.angle * Math.PI) / 180; const ca = Math.cos(an), sa = Math.sin(an);
  const out: [number, number][] = [];
  for (let i = 0; i <= 64; i++) {
    const t = (i / 64) * Math.PI * 2; const lx = c.rx * k * Math.cos(t), ly = c.ry * k * Math.sin(t);
    const dx = ca * lx - sa * ly, dy = sa * lx + ca * ly;
    out.push([c.cx + dx / ax, c.cy + dy / ay]);
  }
  return out;
}
function radialHandles(c: { cx: number; cy: number; rx: number; ry: number; angle: number }, ed: Editor) {
  const [ax, ay] = qAsp(ed); const an = (c.angle * Math.PI) / 180; const ca = Math.cos(an), sa = Math.sin(an);
  const P = (lx: number, ly: number): [number, number] => [c.cx + (ca * lx - sa * ly) / ax, c.cy + (sa * lx + ca * ly) / ay];
  return { center: [c.cx, c.cy] as [number, number], rx: P(c.rx, 0), ry: P(0, c.ry), rot: P(0, -c.ry * 1.25) };
}

let brushCursor: { p: [number, number]; r: number } | null = null;

function drawOverlay(ed: Editor, ctx: CanvasRenderingContext2D) {
  const c = curComp(ed); if (!c || !ed.ren?.lastPreview) return;
  const d = dprOf();
  ctx.save();
  ctx.lineWidth = 1.5 * d; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.fillStyle = '#fff';
  const dot = (q: [number, number], r = 7) => { const p = qToC(ed, q); ctx.beginPath(); ctx.arc(p[0], p[1], r * d, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.stroke(); ctx.strokeStyle = 'rgba(255,255,255,.9)'; };
  const poly = (pts: [number, number][], dash = false) => { ctx.setLineDash(dash ? [6 * d, 5 * d] : []); ctx.beginPath(); pts.forEach((q, i) => { const p = qToC(ed, q); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }); ctx.stroke(); ctx.setLineDash([]); };
  if (c.type === 'linear') {
    const { a, b, n, ax, ay } = linePts(c, ed);
    const line = (p: number[], dash: boolean) => poly([[(p[0] - n[0] * 3) / ax, (p[1] - n[1] * 3) / ay], [(p[0] + n[0] * 3) / ax, (p[1] + n[1] * 3) / ay]], dash);
    line(a, false); line(b, false); line([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], true);
    dot([c.x0, c.y0]); dot([c.x1, c.y1], 5);
  } else if (c.type === 'radial') {
    poly(ellipsePts(c, ed)); poly(ellipsePts(c, ed, Math.max(0.02, 1 - c.feather / 100)), true);
    const hd = radialHandles(c, ed);
    dot(hd.center); dot(hd.rx, 5); dot(hd.ry, 5); dot(hd.rot, 4);
  } else if (c.type === 'brush' && brushCursor) {
    const p = qToC(ed, brushCursor.p);
    ctx.beginPath(); ctx.arc(p[0], p[1], brushCursor.r, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([4 * d, 4 * d]); ctx.beginPath(); ctx.arc(p[0], p[1], brushCursor.r * (1 - brush.feather / 100 * 0.999), 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.restore();
}

function stageFor(ed: Editor, c: MaskComp): Editor['stageHandler'] {
  const tol = () => 28 * dprOf();
  const near = (p: [number, number], q: [number, number]) => { const a = qToC(ed, q); return Math.hypot(a[0] - p[0], a[1] - p[1]) < tol(); };
  if (c.type === 'brush') {
    let last: [number, number] | null = null; let ref: [number, number, number] | undefined;
    const rFrac = () => (brush.size / 100) * 0.25; // частка довгого боку
    const addDab = (q: [number, number]) => {
      const cc = curComp(ed) as BrushComp;
      cc.dabs.push({ x: +q[0].toFixed(5), y: +q[1].toFixed(5), r: +rFrac().toFixed(5), f: brush.feather / 100, flow: brush.flow / 100, dens: brush.density / 100, erase: brush.erase, auto: brush.auto, c: brush.auto ? ref : undefined });
    };
    return {
      down: (_e, p) => {
        const q = cToQ(ed, p); if (!q) return false;
        ref = brush.auto && ed.ren ? (ed.ren.sampleAnalysis(q) ?? undefined) as [number, number, number] | undefined : undefined;
        last = q; addDab(q); ed.dragging = true;
        if (!showMask) ed.maskShow = selMask;
        brushCursor = { p: q, r: rFrac() * pxPerLong(ed) };
        ed.changed();
        return true;
      },
      move: (_e, p) => {
        const q = cToQ(ed, p); if (!q || !last) return;
        const [ax, ay] = qAsp(ed);
        const dist = Math.hypot((q[0] - last[0]) * ax, (q[1] - last[1]) * ay);
        const step = Math.max(0.002, rFrac() * 0.3);
        if (dist >= step) {
          const n = Math.min(40, Math.floor(dist / step));
          for (let i = 1; i <= n; i++) addDab([last[0] + ((q[0] - last[0]) * i) / n, last[1] + ((q[1] - last[1]) * i) / n]);
          last = q; ed.changed();
        }
        brushCursor = { p: q, r: rFrac() * pxPerLong(ed) }; ed.drawOverlay();
      },
      up: () => { last = null; brushCursor = null; ed.dragging = false; if (!showMask) ed.maskShow = null; ed.commit(brush.erase ? 'Гумка маски' : 'Пензель маски'); },
    };
  }
  if (c.type === 'linear') {
    let mode: 'a' | 'b' | 'move' | null = null; let start: [number, number] = [0, 0]; let orig = { x0: 0, y0: 0, x1: 0, y1: 0 };
    return {
      down: (_e, p) => {
        const cc = curComp(ed) as typeof c; const q = cToQ(ed, p); if (!q) return false;
        mode = near(p, [cc.x0, cc.y0]) ? 'a' : near(p, [cc.x1, cc.y1]) ? 'b' : null;
        if (!mode) { // поруч із середньою лінією — зсув
          const m: [number, number] = [(cc.x0 + cc.x1) / 2, (cc.y0 + cc.y1) / 2];
          const a = qToC(ed, [cc.x0, cc.y0]), b = qToC(ed, [cc.x1, cc.y1]), mm = qToC(ed, m);
          const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          const along = ((p[0] - mm[0]) * (b[0] - a[0]) + (p[1] - mm[1]) * (b[1] - a[1])) / L;
          if (Math.abs(along) < tol()) mode = 'move'; else return false;
        }
        start = q; orig = { x0: cc.x0, y0: cc.y0, x1: cc.x1, y1: cc.y1 }; ed.dragging = true; return true;
      },
      move: (_e, p) => {
        const q = cToQ(ed, p); if (!q || !mode) return; const cc = curComp(ed) as typeof c;
        const dx = q[0] - start[0], dy = q[1] - start[1];
        if (mode === 'a') { cc.x0 = orig.x0 + dx; cc.y0 = orig.y0 + dy; }
        else if (mode === 'b') { cc.x1 = orig.x1 + dx; cc.y1 = orig.y1 + dy; }
        else { cc.x0 = orig.x0 + dx; cc.y0 = orig.y0 + dy; cc.x1 = orig.x1 + dx; cc.y1 = orig.y1 + dy; }
        ed.changed();
      },
      up: () => { if (mode) { ed.dragging = false; ed.commit('Лінійна маска'); } mode = null; },
    };
  }
  if (c.type === 'radial') {
    let mode: 'c' | 'rx' | 'ry' | 'rot' | null = null; let start: [number, number] = [0, 0]; let orig = { cx: 0, cy: 0, rx: 0, ry: 0, angle: 0 };
    return {
      down: (_e, p) => {
        const cc = curComp(ed) as typeof c; const q = cToQ(ed, p); if (!q) return false;
        const hd = radialHandles(cc, ed);
        mode = near(p, hd.rot) ? 'rot' : near(p, hd.rx) ? 'rx' : near(p, hd.ry) ? 'ry' : null;
        if (!mode) {
          const [ax, ay] = qAsp(ed); const an = (cc.angle * Math.PI) / 180;
          const dx = (q[0] - cc.cx) * ax, dy = (q[1] - cc.cy) * ay;
          const lx = Math.cos(an) * dx + Math.sin(an) * dy, ly = -Math.sin(an) * dx + Math.cos(an) * dy;
          if (Math.hypot(lx / cc.rx, ly / cc.ry) <= 1) mode = 'c'; else return false;
        }
        start = q; orig = { cx: cc.cx, cy: cc.cy, rx: cc.rx, ry: cc.ry, angle: cc.angle }; ed.dragging = true; return true;
      },
      move: (_e, p) => {
        const q = cToQ(ed, p); if (!q || !mode) return; const cc = curComp(ed) as typeof c;
        const [ax, ay] = qAsp(ed); const an = (orig.angle * Math.PI) / 180;
        const dx = (q[0] - orig.cx) * ax, dy = (q[1] - orig.cy) * ay;
        const lx = Math.cos(an) * dx + Math.sin(an) * dy, ly = -Math.sin(an) * dx + Math.cos(an) * dy;
        if (mode === 'c') { cc.cx = orig.cx + q[0] - start[0]; cc.cy = orig.cy + q[1] - start[1]; }
        else if (mode === 'rx') cc.rx = clamp(Math.abs(lx), 0.01, 2);
        else if (mode === 'ry') cc.ry = clamp(Math.abs(ly), 0.01, 2);
        else cc.angle = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 90) * 10) / 10;
        ed.changed();
      },
      up: () => { if (mode) { ed.dragging = false; ed.commit('Радіальна маска'); } mode = null; },
    };
  }
  if (c.type === 'color') {
    return {
      down: (_e, p) => {
        const q = cToQ(ed, p); if (!q || !ed.ren) return false;
        const rgb = ed.ren.sampleAnalysis(q); if (!rgb) return false;
        const r = structuredClone(ed.recipe); const cc = r.masks[selMask].comps[selComp] as { samples: [number, number, number][] };
        cc.samples = [...cc.samples, rgb as [number, number, number]].slice(-3);
        ed.setRecipe(r, 'Зразок кольору');
        return true;
      },
    };
  }
  return null;
}
