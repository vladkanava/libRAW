// Панель «Відновлення»: відновлення (текстура джерела + тонове узгодження), клонування, видалення з автопідбором джерела.
import { h, toast } from './dom';
import type { Editor } from './editor';
import type { PanelDef } from './panels';
import { seg } from './panels2';
import { qToC, cToQ, pxPerLong } from './masksPanel';
import { uid, type HealSpot } from '../core/recipe';
import { orientedDims } from '../core/geometry';

const MAX_SPOTS = 24;
type Mode = HealSpot['mode'];
const MODES: [Mode, string][] = [['heal', 'Відновлення'], ['clone', 'Клон'], ['remove', 'Видалення']];
const st = { mode: 'remove' as Mode, size: 15, feather: 40, opacity: 100 };
let sel = -1;
const dprOf = () => Math.min(3, window.devicePixelRatio || 1);
/** Розмір повзунка (1–100) → радіус у частках довгого боку. */
const rOf = (size: number) => +(0.004 + (size / 100) * 0.12).toFixed(5);
const sizeOf = (r: number) => Math.round(((r - 0.004) / 0.12) * 100);

function asp(ed: Editor): [number, number] {
  const [ow, oh] = orientedDims(ed.recipe, ed.ren!.full.w, ed.ren!.full.h); const m = Math.max(ow, oh);
  return [ow / m, oh / m];
}
const spot = (ed: Editor): HealSpot | null => ed.recipe.heal[sel] ?? null;

export const healPanel: PanelDef = {
  id: 'heal', label: 'Відновлення', icon: 'heal',
  build(el, { ed }) {
    if (sel >= ed.recipe.heal.length) sel = ed.recipe.heal.length - 1;
    const s = spot(ed);
    if (s) { st.mode = s.mode; st.size = sizeOf(s.r); st.feather = s.feather; st.opacity = s.opacity; }
    el.append(
      seg(MODES, st.mode, (m) => {
        st.mode = m;
        const cur = spot(ed);
        if (cur) { const r = structuredClone(ed.recipe); r.heal[sel].mode = m; ed.setRecipe(r, 'Режим плями: ' + MODES.find((x) => x[0] === m)![1]); }
        else ed.refreshPanel();
      }, 'Режим'),
      h('p', { class: 'hint' }, st.mode === 'clone' ? 'Торкніться ділянки, яку треба закрити: її точно скопіює з кола-джерела. Перетягніть джерело, щоб вибрати інше місце.'
        : st.mode === 'heal' ? 'Торкніться дефекту: текстура береться з джерела, а колір і яскравість підлаштовуються під оточення.'
          : 'Торкніться дрібного об’єкта (пилинка, пляма, провід): джерело підбирається автоматично за схожим оточенням.'),
    );
    // повзунки керують вибраною плямою або параметрами нової
    const T = () => {
      const cur = spot(ed);
      return new Proxy(st as unknown as Record<string, unknown>, {
        set: (o, k, v) => {
          (o as Record<string, unknown>)[k as string] = v;
          if (cur) { if (k === 'size') cur.r = rOf(v as number); if (k === 'feather') cur.feather = v as number; if (k === 'opacity') cur.opacity = v as number; }
          return true;
        },
      });
    };
    el.append(
      ed.slider('size', 'Розмір', 1, 100, 1, 15, undefined, T).el,
      ed.slider('feather', 'Розтушування', 0, 100, 1, 40, undefined, T).el,
      ed.slider('opacity', 'Непрозорість', 0, 100, 1, 100, (v) => v + ' %', T).el,
    );
    const row = h('div', { class: 'row' });
    if (s) {
      row.append(
        h('button', { class: 'txtbtn', onclick: () => {
          const r = structuredClone(ed.recipe); const p = r.heal[sel];
          const [sx, sy] = ed.ren!.findHealSource(p.x, p.y, p.r, [[p.sx, p.sy]]);
          p.sx = +sx.toFixed(5); p.sy = +sy.toFixed(5); ed.setRecipe(r, 'Інше джерело');
        } }, 'Інше джерело'),
        h('button', { class: 'txtbtn danger', onclick: () => { const r = structuredClone(ed.recipe); r.heal.splice(sel, 1); sel = -1; ed.setRecipe(r, 'Пляму видалено'); } }, 'Видалити пляму'),
      );
    }
    if (ed.recipe.heal.length) row.append(h('button', { class: 'txtbtn', onclick: () => { const r = structuredClone(ed.recipe); r.heal = []; sel = -1; ed.setRecipe(r, 'Скинуто відновлення'); } }, 'Скинути всі'));
    el.append(row, h('p', { class: 'hint' }, `Плям: ${ed.recipe.heal.length} із ${MAX_SPOTS}.`));
    ed.overlayDraw = (ctx) => draw(ed, ctx);
    ed.stageHandler = stage(ed);
  },
  leave({ ed }) { ed.overlayDraw = null; ed.stageHandler = null; },
};

function draw(ed: Editor, ctx: CanvasRenderingContext2D) {
  const d = dprOf(); const k = pxPerLong(ed);
  ctx.save();
  ed.recipe.heal.forEach((s, i) => {
    const t = qToC(ed, [s.x, s.y]), o = qToC(ed, [s.sx, s.sy]); const R = s.r * k;
    const on = i === sel;
    ctx.lineWidth = (on ? 2 : 1.2) * d;
    ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.beginPath(); ctx.arc(t[0], t[1], R + d, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = on ? '#fff' : 'rgba(255,255,255,.7)'; ctx.beginPath(); ctx.arc(t[0], t[1], R, 0, Math.PI * 2); ctx.stroke();
    if (on) {
      ctx.setLineDash([5 * d, 4 * d]); ctx.beginPath(); ctx.arc(o[0], o[1], R, 0, Math.PI * 2); ctx.stroke();
      const L = Math.hypot(o[0] - t[0], o[1] - t[1]);
      if (L > 2 * R) { const ux = (o[0] - t[0]) / L, uy = (o[1] - t[1]) / L; ctx.beginPath(); ctx.moveTo(t[0] + ux * R, t[1] + uy * R); ctx.lineTo(o[0] - ux * R, o[1] - uy * R); ctx.stroke(); }
      ctx.setLineDash([]);
    }
  });
  ctx.restore();
}

function stage(ed: Editor): Editor['stageHandler'] {
  let mode: 't' | 's' | null = null; let start: [number, number] = [0, 0]; let orig = { x: 0, y: 0, sx: 0, sy: 0 };
  const hit = (p: [number, number], q: [number, number], r: number) => { const a = qToC(ed, q); return Math.hypot(a[0] - p[0], a[1] - p[1]) < Math.max(r * pxPerLong(ed), 22 * dprOf()); };
  return {
    down: (_e, p) => {
      const q = cToQ(ed, p); if (!q || !ed.ren) return false;
      // спершу джерело вибраної плями, потім цілі (зверху — останні)
      const cur = spot(ed);
      if (cur && hit(p, [cur.sx, cur.sy], cur.r)) mode = 's';
      else {
        let found = -1;
        for (let i = ed.recipe.heal.length - 1; i >= 0; i--) { const s = ed.recipe.heal[i]; if (hit(p, [s.x, s.y], s.r)) { found = i; break; } }
        if (found >= 0) { if (found !== sel) { sel = found; ed.refreshPanel(); } mode = 't'; }
        else {
          if (q[0] < 0 || q[1] < 0 || q[0] > 1 || q[1] > 1) return false;
          if (ed.recipe.heal.length >= MAX_SPOTS) { toast(`Найбільше ${MAX_SPOTS} плям на фото`); return true; }
          const r = rOf(st.size);
          const [sx, sy] = st.mode === 'clone' ? (() => { const [ax] = asp(ed); return [Math.min(1, q[0] + (2.5 * r) / ax), q[1]] as [number, number]; })() : ed.ren.findHealSource(q[0], q[1], r);
          const rr = structuredClone(ed.recipe);
          rr.heal.push({ id: uid(), mode: st.mode, x: +q[0].toFixed(5), y: +q[1].toFixed(5), sx: +sx.toFixed(5), sy: +sy.toFixed(5), r, feather: st.feather, opacity: st.opacity });
          sel = rr.heal.length - 1;
          ed.setRecipe(rr, MODES.find((x) => x[0] === st.mode)![1] + ': пляма');
          mode = null; return true;
        }
      }
      const s = spot(ed)!; start = q; orig = { x: s.x, y: s.y, sx: s.sx, sy: s.sy }; ed.dragging = true;
      return true;
    },
    move: (_e, p) => {
      const q = cToQ(ed, p); const s = spot(ed); if (!q || !mode || !s) return;
      const dx = q[0] - start[0], dy = q[1] - start[1];
      if (mode === 's') { s.sx = +(orig.sx + dx).toFixed(5); s.sy = +(orig.sy + dy).toFixed(5); }
      else { s.x = +(orig.x + dx).toFixed(5); s.y = +(orig.y + dy).toFixed(5); }
      ed.changed(); ed.drawOverlay();
    },
    up: () => { if (mode) { ed.dragging = false; ed.commit(mode === 's' ? 'Джерело плями' : 'Пляму зсунуто'); } mode = null; },
  };
}
