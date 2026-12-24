// Дрібні DOM-утиліти, іконки, аркуші, тости.
type Attrs = Record<string, unknown> & { class?: string; style?: string };
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...kids: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'html') el.innerHTML = String(v);
    else if (k in el && k !== 'style' && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c != null && c !== false) el.append(c as Node | string);
  return el;
}

// Власні контурні іконки 24×24
const P: Record<string, string> = {
  back: 'M15 5l-7 7 7 7',
  undo: 'M9 7L4 12l5 5M4 12h10a6 6 0 010 12',
  undo2: 'M9 6L4 11l5 5M4 11h11a5 5 0 010 10h-3',
  redo2: 'M15 6l5 5-5 5M20 11H9a5 5 0 000 10h3',
  compare: 'M12 3v18M12 5H5a1 1 0 00-1 1v12a1 1 0 001 1h7M15 5h4a1 1 0 011 1v12a1 1 0 01-1 1h-4M15 9l2-2M15 13l4-4M15 17l4-4',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  share: 'M12 3v12M7 8l5-5 5 5M5 13v7h14v-7',
  plus: 'M12 5v14M5 12h14',
  light: 'M12 4v2M12 18v2M4 12h2M18 12h2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4M12 9a3 3 0 100 6 3 3 0 000-6z',
  color: 'M12 3a9 9 0 100 18c1 0 1.5-.8 1.5-1.5 0-1.2-1-1.3-1-2.5S13.5 15 15 15h2a4 4 0 004-4c0-4.4-4-8-9-8zM7.5 11h.01M10 7.5h.01M14.5 7.5h.01',
  effects: 'M12 3l2.2 5.4L20 9l-4.4 3.8L17 19l-5-3-5 3 1.4-6.2L4 9l5.8-.6z',
  detail: 'M4 4h6v6H4zM14 14h6v6h-6zM14 4l6 6M4 14l6 6',
  curve: 'M4 20C10 20 9 4 20 4M4 20h16M4 4v16',
  mixer: 'M6 4v16M12 4v16M18 4v16M4 9h4M10 15h4M16 7h4',
  grade: 'M12 3a9 9 0 110 18 9 9 0 010-18zM12 12l4-3',
  crop: 'M6 2v16h16M2 6h16v16',
  mask: 'M12 3a9 9 0 100 18V3z M12 3a9 9 0 010 18',
  heal: 'M8 4l12 12-4 4L4 8zM9 9l6 6',
  optics: 'M12 3a9 9 0 110 18 9 9 0 010-18zM3 12h18M12 3c3 3 3 15 0 18',
  geometry: 'M4 20L8 4h8l4 16zM12 4v16',
  presets: 'M4 6h16M4 12h16M4 18h10',
  hist: 'M4 20V12M8 20V8M12 20V5M16 20v-9M20 20v-5',
  clip: 'M4 4h16v16H4zM4 14l6-6 10 10',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z',
  check: 'M5 12l5 5 9-10',
  close: 'M6 6l12 12M18 6L6 18',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  star: 'M12 3l2.6 5.8 6.4.6-4.8 4.3 1.4 6.3L12 17l-5.6 3 1.4-6.3L3 9.4l6.4-.6z',
  flag: 'M5 21V4h11l-2 4 2 4H5',
  rotate: 'M4 12a8 8 0 1014-5.3M18 3v4h-4',
  flip: 'M12 3v18M8 7L3 12l5 5zM16 7l5 5-5 5z',
  picker: 'M4 20l3-1 9-9-2-2-9 9zM14 6l2-2 4 4-2 2',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  paste: 'M8 4h8v3H8zM6 6H4v15h16V6h-2',
  lens: 'M12 3a9 9 0 110 18 9 9 0 010-18zM12 8a4 4 0 110 8 4 4 0 010-8z',
  raw: 'M4 6h16v12H4zM8 10v4M12 10v4M16 10v4',
  depth: 'M3 20l6-10 4 6 3-4 5 8z',
  folder: 'M3 6h6l2 2h10v11H3z',
  versions: 'M6 4h12v16H6zM9 8h6M9 12h6',
};
export function icon(name: string): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', P[name] ?? P.more);
  s.append(p);
  return s;
}
export function ib(name: string, title: string, onclick: (e: Event) => void, cls = ''): HTMLButtonElement {
  return h('button', { class: 'ib ' + cls, title, 'aria-label': title, onclick }, icon(name));
}

let toastEl: HTMLElement | null = null; let toastT = 0;
export function toast(msg: string, err = false, ms = 2600) {
  toastEl?.remove();
  toastEl = h('div', { class: 'toast' + (err ? ' err' : ''), role: 'status' }, msg);
  document.getElementById('app')!.append(toastEl);
  clearTimeout(toastT);
  toastT = window.setTimeout(() => { toastEl?.remove(); toastEl = null; }, ms);
}

/** Тост із прогресом (імпорт): та сама капсула, смуга росте трансформацією. */
export function progressToast(msg: string, f: number) {
  if (!toastEl || !toastEl.querySelector('.progress')) {
    toastEl?.remove();
    toastEl = h('div', { class: 'toast', role: 'status' }, h('span'), h('div', { class: 'progress', style: 'margin:8px 0 0;min-width:180px' }, h('div')));
    document.getElementById('app')!.append(toastEl);
  }
  (toastEl.firstChild as HTMLElement).textContent = msg;
  (toastEl.querySelector('.progress') as HTMLElement).style.setProperty('--p', String(Math.max(0, Math.min(1, f))));
  clearTimeout(toastT);
  toastT = window.setTimeout(() => { toastEl?.remove(); toastEl = null; }, 60000);
}

export interface Sheet { el: HTMLElement; body: HTMLElement; close: () => void }
export function sheet(title: string, build: (body: HTMLElement, close: () => void) => void, onClose?: () => void): Sheet {
  const body = h('div', { class: 'sheet', role: 'dialog', 'aria-label': title }, h('h2', null, title));
  const bg = h('div', { class: 'sheetbg' }, body);
  let closed = false;
  // закриття з анімацією (аркуш з'їжджає вниз); під «менше руху» — одразу
  // Escape (клавіатура на iPad) закриває верхній аркуш
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || closed || e.defaultPrevented) return;
    if ([...document.querySelectorAll('.sheetbg:not(.closing)')].pop() !== bg) return;
    e.preventDefault(); close();
  };
  const close = () => {
    if (closed) return; closed = true; document.removeEventListener('keydown', onKey); onClose?.();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { bg.remove(); return; }
    // аркуш, що зникає, — лише картинка: недоступний для дотиків і читачів екрана, не плутається з новим
    bg.classList.add('closing'); bg.style.pointerEvents = 'none'; bg.inert = true; bg.setAttribute('aria-hidden', 'true');
    bg.querySelectorAll('[aria-label], [data-testid]').forEach((e) => { e.removeAttribute('aria-label'); e.removeAttribute('data-testid'); });
    setTimeout(() => bg.remove(), 230);
  };
  bg.addEventListener('pointerdown', (e) => { if (e.target === bg) close(); });
  document.addEventListener('keydown', onKey);
  build(body, close);
  document.getElementById('app')!.append(bg);
  return { el: bg, body, close };
}

export function confirmSheet(title: string, text: string, okLabel = 'Так', danger = false): Promise<boolean> {
  return new Promise((res) => {
    let done = false;
    sheet(title, (b, close) => {
      b.append(h('p', { class: 'report' }, text),
        h('div', { class: 'acts' },
          h('button', { class: 'txtbtn', onclick: () => { done = true; res(false); close(); } }, 'Скасувати'),
          h('button', { class: 'txtbtn primary', style: danger ? 'background:#ff6b5e;color:#111' : '', onclick: () => { done = true; res(true); close(); } }, okLabel)));
    }, () => { if (!done) res(false); });
  });
}

export function promptSheet(title: string, value: string, okLabel = 'Готово'): Promise<string | null> {
  return new Promise((res) => {
    let done = false;
    sheet(title, (b, close) => {
      const inp = h('input', { value, style: 'width:100%', enterkeyhint: 'done' });
      const ok = () => { done = true; res(inp.value.trim()); close(); };
      inp.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') ok(); });
      b.append(inp, h('div', { class: 'acts' }, h('button', { class: 'txtbtn', onclick: () => { done = true; res(null); close(); } }, 'Скасувати'), h('button', { class: 'txtbtn primary', onclick: ok }, okLabel)));
      setTimeout(() => inp.focus(), 50);
    }, () => { if (!done) res(null); });
  });
}

/** Вибір файлів. accept=null — без обмежень (щоб iOS не блокував .xmp/.cube). */
/** Незавершений попередній вибір файлів (браузер міг не надіслати cancel) — закривається новим викликом. */
let pickPending: (() => void) | null = null;
export function pickFiles(accept: string | null, multiple = true): Promise<File[]> {
  pickPending?.();
  return new Promise((res) => {
    const inp = h('input', { type: 'file', 'aria-hidden': 'true', tabindex: '-1', style: 'position:fixed;left:-1000px;top:0;opacity:0' }) as HTMLInputElement;
    if (accept) inp.accept = accept;
    inp.multiple = multiple;
    let settled = false;
    const done = () => { if (settled) return; settled = true; if (pickPending === done) pickPending = null; res(Array.from(inp.files ?? [])); inp.remove(); };
    pickPending = done;
    inp.addEventListener('change', done);
    // деякі браузери шлють cancel перед change — чекаємо й перевіряємо, чи файли все ж вибрано
    inp.addEventListener('cancel', () => setTimeout(done, 600));
    document.body.append(inp);
    inp.click();
  });
}

/** Поділитися/зберегти файл (у межах жесту користувача). */
export async function shareFile(file: File): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file] }); return 'shared'; }
    catch (e) { if ((e as Error).name === 'AbortError') return 'cancelled'; }
  }
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: file.name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'downloaded';
}

export function fmtBytes(n: number) { return n > 1e6 ? (n / 1e6).toFixed(1) + ' МБ' : Math.max(1, Math.round(n / 1e3)) + ' КБ'; }
