// «Рідка» пігулка вибору для сегментів (.seg) і капсули вкладок (.tabs).
// • Дотик — пігулка перетікає до нового варіанта з пружиною (і між перебудовами панелі — з того місця, де була).
// • Натиснути на вибраний варіант і вести пальцем — пігулка «піднімається», іде за пальцем, розтягується
//   по швидкості (пружна деформація), підсвічує варіант під собою; відпустити — прилипає до найближчого
//   з легкою вібрацією й вибирає його. За краями — гумовий опір; капсула вкладок сама прокручується біля краю.
// Лише transform (композитор). «Менше руху» — без деформації й пружин.
import { haptic } from './haptic';

type St = { pill: HTMLElement; key: string; x: number; w: number; drag: boolean; cw: number };
const state = new WeakMap<HTMLElement, St>();
const last = new Map<string, { x: number; w: number }>(); // позиція за ключем — для перебудованих панелей
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const btns = (c: HTMLElement) => [...c.children].filter((e): e is HTMLElement => e instanceof HTMLElement && (e.tagName === 'BUTTON') && e.offsetParent !== null);
const keyOf = (c: HTMLElement) => (c.classList.contains('tabs') ? 'tabs' : 'seg:' + (c.getAttribute('aria-label') ?? '') + ':' + btns(c).map((b) => b.textContent).join('|'));

function place(st: St, x: number, w: number, top: number, h: number, sx = 1, sy = 1) {
  st.x = x; st.w = w;
  st.pill.style.width = `${w}px`; st.pill.style.height = `${h}px`;
  st.pill.style.transform = `translate(${x}px, ${top}px) scale(${sx}, ${sy})`;
}
function toOn(c: HTMLElement, animate: boolean) {
  const st = state.get(c); if (!st) return;
  const on = btns(c).find((b) => b.classList.contains('on'));
  st.pill.classList.toggle('none', !on);
  if (!on) return;
  if (!animate || reduced()) st.pill.classList.add('instant');
  place(st, on.offsetLeft, on.offsetWidth, on.offsetTop, on.offsetHeight);
  last.set(st.key, { x: st.x, w: st.w });
  if (!animate || reduced()) { void st.pill.offsetWidth; st.pill.classList.remove('instant'); }
}

function attach(c: HTMLElement) {
  if (state.has(c)) { ensurePill(c); return; }
  const pill = document.createElement('div'); pill.className = 'pill'; pill.setAttribute('aria-hidden', 'true');
  const st: St = { pill, key: keyOf(c), x: 0, w: 0, drag: false, cw: c.clientWidth };
  state.set(c, st);
  c.classList.add('has-pill');
  c.prepend(pill);
  // перебудована панель: стартуємо з попереднього місця й перетікаємо до нового
  const prev = last.get(st.key);
  const on = btns(c).find((b) => b.classList.contains('on'));
  if (prev && on && !reduced() && (Math.abs(prev.x - on.offsetLeft) > 1 || Math.abs(prev.w - on.offsetWidth) > 1)) {
    pill.classList.add('instant'); place(st, prev.x, prev.w, on.offsetTop, on.offsetHeight); void pill.offsetWidth; pill.classList.remove('instant');
    requestAnimationFrame(() => toOn(c, true));
  } else toOn(c, false);
  c.addEventListener('pointerdown', (e) => down(c, e));
  c.addEventListener('click', (e) => { if (suppress.has(c)) { e.stopPropagation(); e.preventDefault(); } }, true);
  ro.observe(c);
}
function ensurePill(c: HTMLElement) {
  const st = state.get(c)!; if (st.pill.parentElement === c) return;
  // вміст сегмента перебудовано: повертаємо пігулку на старе місце без анімації — далі вона перетече до нового
  c.prepend(st.pill);
  const on = btns(c).find((b) => b.classList.contains('on'));
  st.pill.classList.add('instant'); if (on) place(st, st.x, st.w, on.offsetTop, on.offsetHeight);
  void st.pill.offsetWidth; st.pill.classList.remove('instant');
}
// зміна розміру (поворот, шрифт) — переставити без анімації; перше спрацювання після observe() пропускаємо,
// інакше воно зупинило б перетікання з попереднього місця
const ro = new ResizeObserver((es) => { for (const e of es) { const c = e.target as HTMLElement; const st = state.get(c); if (!st || st.drag || Math.abs(c.clientWidth - st.cw) < 0.5) continue; st.cw = c.clientWidth; toOn(c, false); } });
const suppress = new Set<HTMLElement>();

function down(c: HTMLElement, e: PointerEvent) {
  if (e.button > 0) return;
  const st = state.get(c)!; const items = btns(c);
  const start = items.find((b) => b.contains(e.target as Node));
  if (!start || !start.classList.contains('on') || (start as HTMLButtonElement).disabled) return; // дотик до іншого — звичайний клік
  const cr = c.getBoundingClientRect();
  const toX = (cx: number) => cx - cr.left - c.clientLeft + c.scrollLeft; // координата у вмісті контейнера
  const x0 = toX(e.clientX), grab = x0 - st.x; // де саме схопили пігулку
  const w0 = start.offsetWidth, top = start.offsetTop, hh = start.offsetHeight;
  const maxScroll = c.scrollWidth - c.clientWidth; // до жесту: пігулка за краєм не розширює межу прокрутки
  let moved = false, px = st.x, vx = 0, lt = performance.now(), cur: HTMLElement = start, lastCX = e.clientX, raf = 0, alive = true;
  const minX = items[0].offsetLeft, maxX = items[items.length - 1].offsetLeft + items[items.length - 1].offsetWidth;
  const nearest = (cx: number) => items.reduce((a, b) => (Math.abs(b.offsetLeft + b.offsetWidth / 2 - cx) < Math.abs(a.offsetLeft + a.offsetWidth / 2 - cx) ? b : a));
  const frame = () => {
    if (!alive) return;
    // капсула прокручується, коли пальцем біля її краю
    if (moved && maxScroll > 1) {
      const r = c.getBoundingClientRect(); const edge = 36;
      const d = lastCX < r.left + edge ? -(r.left + edge - lastCX) : lastCX > r.right - edge ? lastCX - (r.right - edge) : 0;
      const nl = Math.max(0, Math.min(maxScroll, c.scrollLeft + Math.max(-12, Math.min(12, d * 0.35))));
      if (d && nl !== c.scrollLeft) { c.scrollLeft = nl; follow(lastCX); }
    }
    vx *= 0.82; // деформація згасає, коли палець зупинився
    if (moved) render();
    raf = requestAnimationFrame(frame);
  };
  const render = () => {
    const red = reduced();
    const stretch = red ? 0 : Math.min(0.32, Math.abs(vx) * 0.22);
    const lift = red ? 0 : 0.1; // «піднята» пігулка під пальцем, як системна
    // центр ширини лишається на місці, тож зсуваємо ліворуч на половину приросту
    const w = w0;
    place(st, px, w, top, hh, 1 + lift + stretch, 1 + lift - stretch * 0.45);
  };
  const follow = (cx: number) => {
    const raw = toX(cx) - grab;
    // гумовий опір за крайніми варіантами
    const lo = minX, hi = maxX - w0;
    px = raw < lo ? lo - (lo - raw) * 0.3 : raw > hi ? hi + (raw - hi) * 0.3 : raw;
    const under = nearest(px + w0 / 2);
    if (under !== cur) { cur.classList.remove('under'); cur = under; cur.classList.add('under'); haptic(true); }
  };
  const move = (ev: PointerEvent) => {
    const now = performance.now(); const dt = Math.max(1, now - lt);
    if (!moved && Math.abs(ev.clientX - e.clientX) < 6) return;
    if (!moved) { moved = true; st.drag = true; c.classList.add('dragging'); start.classList.add('under'); st.pill.classList.add('lifted'); try { c.setPointerCapture(e.pointerId); } catch { /* без захоплення */ } }
    ev.preventDefault();
    const nx = ev.clientX; vx = vx * 0.5 + ((nx - lastCX) / dt) * 0.5; lastCX = nx; lt = now;
    follow(nx); render();
  };
  const up = (ev: PointerEvent) => {
    alive = false; cancelAnimationFrame(raf);
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
    if (!moved) return;
    c.classList.remove('dragging'); st.pill.classList.remove('lifted'); // st.drag лишається до вибору — пігулка не стрибає назад
    items.forEach((b) => b.classList.remove('under'));
    const target = ev.type === 'pointercancel' ? start : nearest(px + w0 / 2);
    // прилипання: пружина до найближчого варіанта
    place(st, target.offsetLeft, target.offsetWidth, target.offsetTop, target.offsetHeight);
    haptic();
    suppress.add(c);
    setTimeout(() => {
      suppress.delete(c);
      if (target !== start) target.click(); // вибір через звичайний обробник кнопки
      st.drag = false;
      if (c.isConnected) toOn(c, true);
    }, 0);
  };
  addEventListener('pointermove', move, { passive: false });
  addEventListener('pointerup', up); addEventListener('pointercancel', up);
  raf = requestAnimationFrame(frame);
}

export function watchPills() {
  const sel = '.seg, .tabs';
  const scan = (n: ParentNode) => n.querySelectorAll<HTMLElement>(sel).forEach(attach);
  scan(document);
  new MutationObserver((ms) => {
    const moved = new Set<HTMLElement>();
    for (const m of ms) {
      if (m.type === 'childList') {
        for (const n of m.addedNodes) if (n instanceof HTMLElement) { if (n.matches(sel)) attach(n); scan(n); }
        const t = m.target as HTMLElement; if (t.matches?.(sel) && state.has(t)) { ensurePill(t); moved.add(t); }
      } else {
        const p = (m.target as HTMLElement).parentElement; if (p && state.has(p) && (m.target as HTMLElement).tagName === 'BUTTON') moved.add(p);
      }
    }
    for (const c of moved) if (!state.get(c)!.drag) toOn(c, true);
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
}
