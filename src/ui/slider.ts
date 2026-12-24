// Повзунок: повільний рух — точне налаштування, подвійний дотик — скидання, дотик по значенню — ручне введення.
import { h } from './dom';

export interface SliderOpts {
  label: string; min: number; max: number; step?: number; def?: number; value: number;
  fmt?: (v: number) => string; onInput: (v: number) => void; onCommit: (v: number) => void;
  onStart?: () => void;
}

export class Slider {
  el: HTMLElement; private th: HTMLElement; private thw: HTMLElement; private fl: HTMLElement; private valEl: HTMLElement;
  value: number; private o: SliderOpts;
  constructor(o: SliderOpts) {
    this.o = o; this.value = o.value;
    const tr = h('div', { class: 'tr' }, h('div', { class: 'ln' }));
    this.fl = h('div', { class: 'fl' }); this.th = h('div', { class: 'th' }); this.thw = h('div', { class: 'thw' }, this.th);
    const def = o.def ?? 0;
    if (def > o.min && def < o.max) tr.append(h('div', { class: 'zero', style: `left:${((def - o.min) / (o.max - o.min)) * 100}%` }));
    tr.append(this.fl, this.thw);
    this.valEl = h('button', { class: 'val', 'aria-label': `Значення: ${o.label}` });
    this.el = h('div', { class: 'sl', 'data-label': o.label }, h('div', { class: 'hd' }, h('span', { class: 'lb' }, o.label), this.valEl), tr);
    this.valEl.addEventListener('click', () => this.editNumber());
    this.bind(tr);
    this.render();
  }
  private fmt(v: number) {
    if (this.o.fmt) return this.o.fmt(v);
    const st = this.o.step ?? 1;
    const d = st < 1 ? Math.min(2, Math.ceil(-Math.log10(st))) : 0;
    const s = v.toFixed(d);
    return (v > 0 && this.o.min < 0 ? '+' : '') + s.replace('-', '−');
  }
  set(v: number) { this.value = v; this.render(); }
  private render() {
    const { min, max } = this.o; const def = this.o.def ?? 0;
    const f = (this.value - min) / (max - min), z = (Math.min(Math.max(def, min), max) - min) / (max - min);
    // лише transform: повзунець і заповнення рухаються на композиторі (без перерахунку розкладки)
    this.thw.style.transform = `translateX(${f * 100}%)`;
    this.fl.style.transform = `translateX(${Math.min(f, z) * 100}%) scaleX(${Math.abs(f - z)})`;
    this.valEl.textContent = this.fmt(this.value);
    this.el.classList.toggle('changed', Math.abs(this.value - def) > 1e-9);
  }
  private q(v: number) {
    const st = this.o.step ?? 1;
    v = Math.round(v / st) * st;
    return Math.min(this.o.max, Math.max(this.o.min, +v.toFixed(6)));
  }
  private bind(tr: HTMLElement) {
    let id = -1, lastX = 0, lastT = 0, raw = 0, moved = false, lastTap = 0, startX = 0;
    tr.addEventListener('pointerdown', (e) => {
      if (id !== -1) return;
      id = e.pointerId; tr.setPointerCapture(id);
      lastX = startX = e.clientX; lastT = e.timeStamp; raw = this.value; moved = false;
      const now = e.timeStamp;
      if (now - lastTap < 320) { // подвійний дотик — скидання
        lastTap = 0; id = -1;
        const d = this.o.def ?? 0; this.set(d); this.o.onInput(d); this.o.onCommit(d);
        return;
      }
      lastTap = now;
      this.o.onStart?.();
      this.el.classList.add('drag');
    });
    tr.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      const dx = e.clientX - lastX; const dt = Math.max(1, e.timeStamp - lastT);
      if (!moved && Math.abs(e.clientX - startX) < 3) return;
      moved = true;
      lastX = e.clientX; lastT = e.timeStamp;
      const speed = Math.abs(dx) / dt; // px/мс
      const gain = speed < 0.08 ? 0.12 : speed < 0.25 ? 0.35 : speed < 0.6 ? 0.7 : 1;
      this.el.classList.toggle('fine', gain < 0.5);
      const w = tr.clientWidth || 300;
      raw += (dx / w) * (this.o.max - this.o.min) * gain;
      raw = Math.min(this.o.max, Math.max(this.o.min, raw));
      const v = this.q(raw);
      if (v !== this.value) { this.set(v); this.o.onInput(v); }
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1; this.el.classList.remove('fine', 'drag');
      // жест забрав браузер (вертикальна прокрутка панелі) — нічого не змінюємо
      if (e.type === 'pointercancel') { if (moved) this.o.onCommit(this.value); else lastTap = 0; return; }
      if (!moved) {
        // одиночний дотик по треку: переміщення до точки (лише після паузи, щоб не заважати подвійному)
        const rect = tr.getBoundingClientRect();
        const f = (e.clientX - rect.left) / rect.width;
        const target = this.q(this.o.min + f * (this.o.max - this.o.min));
        const t0 = lastTap;
        setTimeout(() => { if (lastTap === t0 && t0 !== 0) { this.set(target); this.o.onInput(target); this.o.onCommit(target); } }, 330);
        return;
      }
      this.o.onCommit(this.value);
    };
    tr.addEventListener('pointerup', end); tr.addEventListener('pointercancel', end);
  }
  private editNumber() {
    const inp = h('input', { class: 'num', type: 'text', inputmode: 'decimal', value: String(this.value), enterkeyhint: 'done' }) as HTMLInputElement;
    this.valEl.replaceWith(inp);
    inp.focus(); inp.select();
    const done = () => {
      const v = parseFloat(inp.value.replace(',', '.').replace('−', '-'));
      inp.replaceWith(this.valEl);
      if (isFinite(v)) { const q = this.q(v); this.set(q); this.o.onInput(q); this.o.onCommit(q); }
    };
    inp.addEventListener('blur', done, { once: true });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { e.preventDefault(); inp.value = String(this.value); inp.blur(); } });
  }
}
