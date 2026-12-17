// Панель «Відновлення». Основний режим — пензель: замальовуєте пальцем те, що треба прибрати (видно напівпрозору заливку),
// і після відпускання ділянка заповнюється автоматично: текстура з підібраного поряд місця + узгодження кольору й яскравості
// з оточенням. Коротке торкання — для дрібних цяток. Джерело й лінію до нього видно лише в режимі «Клон» або після «Показати джерело».
import { h, toast } from './dom';
import type { Editor } from './editor';
import type { PanelDef } from './panels';
import { seg } from './panels2';
import { qToC, cToQ, pxPerLong } from './masksPanel';
import { uid, type HealSpot } from '../core/recipe';
import { orientedDims } from '../core/geometry';
import { MAX_STROKE_PTS, simplify, strokePts, distToPolyline } from '../core/healStroke';
import { MAX_HEAL } from '../gl/renderer';

type UiMode = 'remove' | 'clone';
const MODES: [UiMode, string][] = [['remove', 'Пензель'], ['clone', 'Клон']];
/** size — діаметр пензля в пунктах екрана (не залежить від масштабу: наблизили фото — пензель точніший). */
const st = { mode: 'remove' as UiMode, size: 24, feather: 50, opacity: 100 };
let sel = -1;
let showSrc = false;
const HINT_KEY = 'proyavka.healHint';
const dprOf = () => Math.min(3, window.devicePixelRatio || 1);
const uiMode = (m: HealSpot['mode']): UiMode => (m === 'clone' ? 'clone' : 'remove');

function asp(ed: Editor): [number, number] {
  const [ow, oh] = orientedDims(ed.recipe, ed.ren!.full.w, ed.ren!.full.h); const m = Math.max(ow, oh);
  return [ow / m, oh / m];
}
/** Діаметр у пунктах екрана ↔ радіус у частках довгого боку кадру. */
// два значущі знаки: те саме торкання за того ж масштабу дає той самий результат (без дрібного «тремтіння» розміру)
const rOf = (ed: Editor, size: number) => +Math.max(0.0015, Math.min(0.25, ((size / 2) * dprOf()) / Math.max(1, pxPerLong(ed)))).toPrecision(2);
const spot = (ed: Editor): HealSpot | null => ed.recipe.heal[sel] ?? null;
const srcVisible = () => st.mode === 'clone' || showSrc;

/** Стан поточного мазка (для малювання заливки). */
let live: { pts: [number, number][]; r: number; cur: [number, number] | null } | null = null;

export const healPanel: PanelDef = {
  id: 'heal', label: 'Відновлення', icon: 'heal',
  build(el, { ed }) {
    if (sel >= ed.recipe.heal.length) sel = ed.recipe.heal.length - 1;
    const s = spot(ed);
    // розмір пензля — лише для нових мазків (не береться з вибраної плями: торкання підбирає менший розмір під цятку)
    if (s) { st.mode = uiMode(s.mode); st.feather = s.feather; st.opacity = s.opacity; }
    el.append(
      seg(MODES, st.mode, (m) => {
        st.mode = m;
        const cur = spot(ed);
        if (cur && uiMode(cur.mode) !== m) { const r = structuredClone(ed.recipe); r.heal[sel].mode = m; ed.setRecipe(r, m === 'clone' ? 'Пляма: точна копія' : 'Пляма: пензель'); }
        else ed.refreshPanel();
      }, 'Режим'),
      h('p', { class: 'hint' }, st.mode === 'clone'
        ? 'Клон: замалюйте ділянку — її точно скопіює з місця-джерела (пунктир). Перетягніть джерело, щоб вибрати інше місце.'
        : 'Замалюйте пальцем те, що треба прибрати (родимку, прищик, пилинку, дріт) — після відпускання воно зникне. Маленьку цятку достатньо торкнутися. Два пальці — наблизити.'),
    );
    // повзунки керують вибраною плямою або параметрами нової
    const T = () => {
      const cur = spot(ed);
      return new Proxy(st as unknown as Record<string, unknown>, {
        set: (o, k, v) => {
          (o as Record<string, unknown>)[k as string] = v;
          if (cur) { if (k === 'feather') cur.feather = v as number; if (k === 'opacity') cur.opacity = v as number; }
          return true;
        },
      });
    };
    el.append(
      ed.slider('size', 'Розмір пензля', 8, 120, 1, 24, (v) => v + ' пт', T).el,
      ed.slider('feather', 'Розтушування', 0, 100, 1, 50, undefined, T).el,
      ed.slider('opacity', 'Непрозорість', 0, 100, 1, 100, (v) => v + ' %', T).el,
    );
    const row = h('div', { class: 'row' });
    if (s) {
      row.append(
        h('button', { class: 'txtbtn', onclick: () => {
          const r = structuredClone(ed.recipe); const p = r.heal[sel]; const P = strokePts(p);
          // кілька натискань поспіль перебирають різні місця
          const [sx, sy] = ed.ren!.findStrokeSource(P, p.r, [[p.sx, p.sy], ...altTried(p.id)]);
          remember(p.id, [p.sx, p.sy]);
          const dx = sx - P[0][0], dy = sy - P[0][1];
          p.sx = +(p.x + dx).toFixed(5); p.sy = +(p.y + dy).toFixed(5); ed.setRecipe(r, 'Інше джерело');
        } }, 'Інше джерело'),
      );
      if (st.mode !== 'clone') row.append(h('button', { class: 'txtbtn', 'aria-pressed': String(showSrc), onclick: () => { showSrc = !showSrc; ed.refreshPanel(); } }, showSrc ? 'Сховати джерело' : 'Показати джерело'));
      row.append(h('button', { class: 'txtbtn danger', onclick: () => { const r = structuredClone(ed.recipe); r.heal.splice(sel, 1); sel = -1; ed.setRecipe(r, 'Пляму видалено'); } }, 'Видалити пляму'));
    }
    if (ed.recipe.heal.length) row.append(h('button', { class: 'txtbtn', onclick: () => { const r = structuredClone(ed.recipe); r.heal = []; sel = -1; ed.setRecipe(r, 'Скинуто відновлення'); } }, 'Скинути всі'));
    row.append(h('button', { class: 'txtbtn', onclick: () => showHint(ed, true) }, 'Як прибирати'));
    el.append(row, h('p', { class: 'hint' }, ed.recipe.heal.length
      ? `Плям: ${ed.recipe.heal.length} із ${MAX_HEAL}. Торкніться позначки, щоб вибрати пляму. Утримуйте палець на фото — побачите «до».`
      : 'Плям ще немає. Утримуйте палець на фото — побачите «до».'));
    ed.overlayDraw = (ctx) => draw(ed, ctx);
    ed.stageHandler = stage(ed);
    ed.stage.classList.add('healing'); // гістограма не закриває фото під час ретуші
    if (!localStorage.getItem(HINT_KEY)) showHint(ed, false);
  },
  leave({ ed }) { ed.overlayDraw = null; ed.stageHandler = null; live = null; hideHint(); ed.stage.classList.remove('healing'); },
};

// «Інше джерело»: пам'ятаємо вже показані місця, щоб кожне натискання давало нове
const tried = new Map<string, [number, number][]>();
const altTried = (id: string) => tried.get(id) ?? [];
const remember = (id: string, p: [number, number]) => { const a = tried.get(id) ?? []; a.push(p); tried.set(id, a.slice(-12)); };

// ---------- Підказка при першому відкритті ----------
let hintEl: HTMLElement | null = null; let hintT = 0;
function hideHint() { clearTimeout(hintT); hintEl?.remove(); hintEl = null; }
function showHint(ed: Editor, replay: boolean) {
  hideHint();
  if (!replay) localStorage.setItem(HINT_KEY, '1');
  const svg = `<svg viewBox="0 0 200 120" aria-hidden="true">
    <circle cx="100" cy="56" r="9" class="hh-spot"/>
    <path class="hh-paint" d="M78 52 C 88 40, 112 40, 120 52 S 104 74, 86 64 S 96 46, 110 56"/>
    <g class="hh-finger"><circle r="13" class="hh-tip"/><circle r="5" class="hh-dot"/></g>
  </svg>`;
  const el = h('div', { class: 'heal-hint', role: 'status' });
  el.innerHTML = svg;
  el.append(h('div', { class: 'hh-text' }, 'Замалюйте пальцем те, що треба прибрати'));
  ed.stage.append(el); hintEl = el;
  const off = () => { hideHint(); ed.stage.removeEventListener('pointerdown', off, true); };
  ed.stage.addEventListener('pointerdown', off, true);
  hintT = window.setTimeout(off, 4200);
}

// ---------- Малювання поверх фото ----------
function strokePath(ctx: CanvasRenderingContext2D, ed: Editor, P: [number, number][], dx = 0, dy = 0) {
  ctx.beginPath();
  P.forEach(([x, y], i) => { const c = qToC(ed, [x + dx, y + dy]); if (i) ctx.lineTo(c[0], c[1]); else ctx.moveTo(c[0], c[1]); });
  // крихітний хвостик: мазок з однієї точки (торкання) теж малюється кружком (лінія нульової довжини не малюється)
  { const L = P[P.length - 1]; const c = qToC(ed, [L[0] + dx, L[1] + dy]); ctx.lineTo(c[0] + 0.01, c[1]); }
}
function centroid(P: [number, number][]): [number, number] {
  let x = 0, y = 0; for (const p of P) { x += p[0]; y += p[1]; } return [x / P.length, y / P.length];
}
function draw(ed: Editor, ctx: CanvasRenderingContext2D) {
  const d = dprOf(); const k = pxPerLong(ed);
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // спершу контур вибраної плями (і джерело), потім позначки — щоб «вирізання» контуру не стирало позначок
  const ss = ed.recipe.heal[sel];
  if (ss) {
    const s = ss; const P = strokePts(s); const R = s.r * k;
    {
      // вибрана пляма: лише тонкий контур її форми (результат під ним видно)
      ctx.lineWidth = 2 * R + 3 * d; ctx.strokeStyle = 'rgba(0,0,0,.45)'; strokePath(ctx, ed, P); ctx.stroke();
      ctx.lineWidth = 2 * R + 1.5 * d; ctx.strokeStyle = 'rgba(255,255,255,.95)'; strokePath(ctx, ed, P); ctx.stroke();
      ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.lineWidth = 2 * R; ctx.strokeStyle = '#000'; strokePath(ctx, ed, P); ctx.stroke(); ctx.restore();
      if (srcVisible()) {
        const dx = s.sx - s.x, dy = s.sy - s.y;
        ctx.setLineDash([5 * d, 4 * d]); ctx.lineWidth = 1.5 * d; ctx.strokeStyle = '#fff';
        // контур джерела: дві паралельні лінії неможливі для ламаної — показуємо форму джерела напівпрозоро з пунктирною віссю
        ctx.save(); ctx.lineWidth = 2 * R; ctx.strokeStyle = 'rgba(10,132,255,.28)'; ctx.setLineDash([]); strokePath(ctx, ed, P, dx, dy); ctx.stroke(); ctx.restore();
        strokePath(ctx, ed, P, dx, dy); ctx.stroke();
        const a = qToC(ed, centroid(P)), b = qToC(ed, centroid(P.map(([x, y]) => [x + dx, y + dy] as [number, number])));
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L > 2 * R) { const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L; ctx.beginPath(); ctx.moveTo(a[0] + ux * R, a[1] + uy * R); ctx.lineTo(b[0] - ux * R, b[1] - uy * R); ctx.stroke(); }
        ctx.setLineDash([]);
      }
    }
  }
  ed.recipe.heal.forEach((s, i) => {
    const P = strokePts(s); const on = i === sel;
    // позначка плями — маленька крапка в центрі
    const c = qToC(ed, centroid(P));
    ctx.beginPath(); ctx.arc(c[0], c[1], (on ? 5 : 4) * d, 0, Math.PI * 2);
    ctx.fillStyle = on ? '#fff' : 'rgba(255,255,255,.85)'; ctx.fill();
    ctx.lineWidth = 1.5 * d; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.stroke();
  });
  if (live) {
    // заливка мазка, що малюється: одним контуром, щоб перекриття не темніли
    const R = live.r * k;
    ctx.lineWidth = 2 * R; ctx.strokeStyle = 'rgba(255,59,48,.42)';
    strokePath(ctx, ed, live.pts); ctx.stroke();
    if (live.cur) {
      const c = qToC(ed, live.cur);
      ctx.lineWidth = 1.5 * d; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.arc(c[0], c[1], R, 0, Math.PI * 2); ctx.stroke();
    }
  }
  ctx.restore();
}

// ---------- Жести ----------
function stage(ed: Editor): Editor['stageHandler'] {
  let mode: 'paint' | 'src' | null = null;
  let start: [number, number] = [0, 0]; let startPx: [number, number] = [0, 0]; let orig = { sx: 0, sy: 0 };
  let raw: [number, number][] = []; let moved = false; let t0 = 0; let lpT = 0; let lp = false;
  const hitSpot = (p: [number, number]) => {
    const k = pxPerLong(ed); const [ax, ay] = asp(ed); const q = cToQ(ed, p); if (!q) return -1;
    for (let i = ed.recipe.heal.length - 1; i >= 0; i--) {
      const s = ed.recipe.heal[i]; const P = strokePts(s);
      const c = qToC(ed, centroid(P));
      if (Math.hypot(c[0] - p[0], c[1] - p[1]) < 22 * dprOf()) return i;
      if (distToPolyline(q[0], q[1], P, ax, ay) * k < s.r * k * 0.9) return i;
    }
    return -1;
  };
  const hitSrc = (p: [number, number]) => {
    const s = spot(ed); if (!s || !srcVisible()) return false;
    const [ax, ay] = asp(ed); const q = cToQ(ed, p); if (!q) return false;
    const P = strokePts(s).map(([x, y]) => [x + s.sx - s.x, y + s.sy - s.y] as [number, number]);
    return distToPolyline(q[0], q[1], P, ax, ay) * pxPerLong(ed) < Math.max(s.r * pxPerLong(ed), 22 * dprOf());
  };
  const reset = () => { clearTimeout(lpT); live = null; raw = []; mode = null; if (lp) { lp = false; ed.showBefore(false); } };
  return {
    down: (e, p) => {
      const q = cToQ(ed, p); if (!q || !ed.ren) return false;
      start = q; startPx = p; moved = false; t0 = e.timeStamp; lp = false;
      if (hitSrc(p)) { const s = spot(ed)!; orig = { sx: s.sx, sy: s.sy }; mode = 'src'; ed.dragging = true; return true; }
      if (q[0] < 0 || q[1] < 0 || q[0] > 1 || q[1] > 1) return false;
      mode = 'paint'; raw = [q];
      live = { pts: [q], r: rOf(ed, st.size), cur: q };
      // довге утримання без руху — показати «до»
      clearTimeout(lpT);
      lpT = window.setTimeout(() => { if (!moved && mode === 'paint') { lp = true; live = null; ed.drawOverlay(); ed.showBefore(true); } }, 450);
      ed.drawOverlay();
      return true;
    },
    move: (_e, p) => {
      const q = cToQ(ed, p); if (!q || !mode) return;
      if (Math.hypot(p[0] - startPx[0], p[1] - startPx[1]) > 6 * dprOf()) { if (!moved) clearTimeout(lpT); moved = true; }
      if (mode === 'src') {
        const s = spot(ed); if (!s) return;
        s.sx = +(orig.sx + q[0] - start[0]).toFixed(5); s.sy = +(orig.sy + q[1] - start[1]).toFixed(5);
        ed.changed(); ed.drawOverlay(); return;
      }
      if (lp || !live) return;
      const last = qToC(ed, raw[raw.length - 1]);
      const R = live.r * pxPerLong(ed);
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > Math.max(2 * dprOf(), R * 0.2)) { raw.push(q); live.pts = raw; }
      live.cur = q; ed.drawOverlay();
    },
    up: (e) => {
      clearTimeout(lpT);
      if (mode === 'src') { ed.dragging = false; ed.commit('Джерело плями'); mode = null; return; }
      if (lp || mode !== 'paint' || !live) { reset(); ed.drawOverlay(); return; }
      const r = live.r;
      // коротке торкання позначки — вибрати пляму
      if (!moved && e.timeStamp - t0 < 350) {
        const i = hitSpot(startPx);
        if (i >= 0) { reset(); if (i !== sel) { sel = i; } ed.refreshPanel(); return; }
      }
      const pts = moved ? raw : [start];
      reset();
      // торкання: розмір плями підбирається під цятку (не більший за пензель) — результат стабільний і акуратний
      commitStroke(ed, pts, moved ? r : +ed.ren!.fitTapRadius(start, r).toPrecision(2));
    },
    cancel: () => { if (mode === 'src') { const s = spot(ed); if (s) { s.sx = orig.sx; s.sy = orig.sy; } ed.dragging = false; ed.changed(); } reset(); ed.drawOverlay(); },
  };
}

/** Мазок → одна або кілька плям (довгий мазок ділиться на шматки по ≤16 точок, щоб не втратити форму). */
function commitStroke(ed: Editor, raw: [number, number][], r: number) {
  if (!ed.ren) return;
  const [ax, ay] = asp(ed);
  const P = raw.length > 1 ? simplify(raw, r * 0.25, ax, ay, Infinity) : raw;
  const chunks: [number, number][][] = [];
  if (P.length <= MAX_STROKE_PTS) chunks.push(P);
  else for (let i = 0; i < P.length - 1; i += MAX_STROKE_PTS - 1) chunks.push(P.slice(i, i + MAX_STROKE_PTS));
  const room = MAX_HEAL - ed.recipe.heal.length;
  if (room <= 0) { toast(`Найбільше ${MAX_HEAL} плям на фото. Видаліть зайві або скиньте всі.`); ed.drawOverlay(); return; }
  if (chunks.length > room) toast(`Найбільше ${MAX_HEAL} плям на фото — частину мазка не застосовано.`);
  const rr = structuredClone(ed.recipe);
  for (const C of chunks.slice(0, room)) {
    const [sx, sy] = ed.ren.findStrokeSource(C, r);
    const dx = sx - C[0][0], dy = sy - C[0][1];
    const s: HealSpot = {
      id: uid(), mode: st.mode, x: +C[0][0].toFixed(5), y: +C[0][1].toFixed(5), sx: +(C[0][0] + dx).toFixed(5), sy: +(C[0][1] + dy).toFixed(5),
      r, feather: st.feather, opacity: st.opacity,
    };
    // торкання — мазок з однієї точки (двічі та сама точка): те саме мембранне узгодження тону, що й у мазків
    s.pts = (C.length > 1 ? C : [C[0], C[0]]).flatMap(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]);
    rr.heal.push(s);
  }
  sel = rr.heal.length - 1;
  ed.setRecipe(rr, st.mode === 'clone' ? 'Клон: ділянку скопійовано' : 'Пензель: пляму прибрано');
}
