// Екран редагування: фото вгорі, інструменти внизу.
import { h, ib, icon, toast, sheet, confirmSheet } from './dom';
import { Slider } from './slider';
import { Renderer, type View } from '../gl/renderer';
import { cloneRecipe, defaultRecipe, isDefault, normalizeRecipe, type Recipe } from '../core/recipe';
import { getPath, setPath } from '../core/path';
import { decodeProxy } from '../io/decode';
import type { Photo } from '../store/db';
import { PANELS, type PanelCtx } from './panels';
import { openExportSheet } from './exportSheet';
import { ensureLut } from '../store/presets';
import { makeRasterProvider } from '../core/brush';
import { aiRaster, onAIReady } from './ai';

export interface EditorHost {
  getBlob(id: string): Promise<Blob | null>;
  savePhoto(p: Photo): Promise<void>;
  updateThumb(p: Photo, px: Uint8Array, w: number, h: number): Promise<void>;
  back(): void;
  editorMenu(ed: Editor): void;
  batchApplyPreset?(p: import('../core/presets').Preset): void;
  neighbors?(id: string): [Photo | null, Photo | null];
  /** Відкрити інше фото з редактора (свайп), без нового запису в історії навігації. */
  switchTo?(p: Photo): void;
}

interface Hist { label: string; r: Recipe }

export class Editor {
  root: HTMLElement; stage: HTMLElement; canvas: HTMLCanvasElement; overlay: HTMLCanvasElement;
  panelEl: HTMLElement; tabsEl: HTMLElement; histCanvas: HTMLCanvasElement; badge: HTMLElement; msg: HTMLElement;
  ren: Renderer | null = null;
  photo!: Photo; blob: Blob | null = null;
  recipe: Recipe = defaultRecipe();
  history: Hist[] = []; hi = 0;
  view: View = { zoom: 1, panX: 0, panY: 0 };
  tool = 'light';
  dragging = false; before = false; showClip = false; showHist = true;
  maskShow: number | null = null;
  private raf = 0; private histT = 0; private saveT = 0; private enterT = 0;
  undoBtn!: HTMLButtonElement; redoBtn!: HTMLButtonElement; qUndo!: HTMLButtonElement; qRedo!: HTMLButtonElement; cmpBtn!: HTMLButtonElement;
  overlayDraw: ((ctx: CanvasRenderingContext2D) => void) | null = null;
  stageHandler: { down?(e: PointerEvent, p: [number, number]): boolean; move?(e: PointerEvent, p: [number, number]): void; up?(e: PointerEvent, p: [number, number]): void; cancel?(): void } | null = null;
  onRecipeChange: (() => void) | null = null;
  onHistogram: (() => void) | null = null;
  /** Підміна рецепта лише для перегляду (напр. кадрування показує весь кадр). */
  previewXform: ((r: Recipe) => Recipe) | null = null;
  afterInput: ((path: string) => void) | null = null;
  ready = false;
  presetSession: { preset: import('../core/presets').Preset; base: Recipe; amount: number } | null = null;

  constructor(public host: EditorHost) {
    this.canvas = h('canvas', { 'aria-label': 'Фото' });
    this.overlay = h('canvas', { class: 'ovl' });
    this.histCanvas = h('canvas', { class: 'hist', width: 300, height: 128 });
    this.badge = h('div', { class: 'badge hidden' });
    this.msg = h('div', { class: 'msg' }, 'Завантаження фото…');
    // iOS може вивантажити застосунок одразу після згортання — зберегти правки негайно
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.flushPending(); });
    window.addEventListener('pagehide', () => this.flushPending());
    this.stage = h('div', { class: 'stage' }, this.canvas, this.overlay, this.histCanvas, this.badge, this.msg);
    this.panelEl = h('div', { class: 'panel' });
    this.tabsEl = h('div', { class: 'tabs', role: 'tablist' });
    this.undoBtn = ib('undo2', 'Скасувати', () => this.undo());
    this.redoBtn = ib('redo2', 'Повторити', () => this.redo());
    // крок назад/уперед — ще й унизу на фото, у зоні великого пальця (однією рукою); у «Кадрі» сховано (кутові ручки)
    this.qUndo = ib('undo2', 'Крок назад', () => this.undo()); this.qRedo = ib('redo2', 'Крок уперед', () => this.redo());
    const quick = h('div', { class: 'quick' }, this.qUndo, this.qRedo);
    quick.addEventListener('pointerdown', (e) => e.stopPropagation()); // не починати жест сцени
    // «До/після»: утримувати — оригінал (як у Фото); з клавіатури/VoiceOver — перемикання
    this.cmpBtn = ib('compare', 'До/після: утримуйте, щоб побачити оригінал', () => { if (!cmpHeld) { this.showBefore(!this.before); this.cmpBtn.setAttribute('aria-pressed', String(this.before)); } });
    this.cmpBtn.setAttribute('aria-pressed', 'false');
    let cmpHeld = false;
    this.cmpBtn.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (this.cmpBtn.disabled) return; cmpHeld = true; this.cmpBtn.setPointerCapture(e.pointerId); this.showBefore(true); this.cmpBtn.classList.add('on'); });
    const cmpUp = () => { if (!cmpHeld) return; this.showBefore(false); this.cmpBtn.classList.remove('on'); setTimeout(() => { cmpHeld = false; }, 0); };
    this.cmpBtn.addEventListener('pointerup', cmpUp); this.cmpBtn.addEventListener('pointercancel', cmpUp);
    this.cmpBtn.addEventListener('contextmenu', (e) => e.preventDefault()); // довге натискання на iOS не відкриває меню
    const quickR = h('div', { class: 'quick quick-r' }, this.cmpBtn);
    this.stage.append(quick, quickR);
    const top = h('div', { class: 'top' },
      ib('back', 'До бібліотеки', () => this.close()),
      h('div', { class: 'sp' }),
      this.undoBtn, this.redoBtn,
      ib('versions', 'Історія', () => this.openHistory()),
      ib('more', 'Меню', () => host.editorMenu(this)),
      ib('share', 'Експорт', () => this.openExport()));
    this.root = h('div', { class: 'editor-wrap', style: 'display:flex;flex-direction:column;flex:1;min-height:0' }, top,
      h('div', { class: 'editor' }, this.stage, h('div', { class: 'dock' }, this.panelEl, this.tabsEl)));
    this.buildTabs();
    this.bindStage();
    onAIReady(() => { if (this.ready) { this.requestRender(); if (this.tool === 'masks' || this.tool === 'effects') this.refreshPanel(); } });
    new ResizeObserver(() => { this.resize(); this.revealTab(false); }).observe(this.stage);
  }

  /** Номер останнього відкриття: швидкі свайпи можуть почати кілька завантажень, показується лише останнє. */
  private openTok = 0;
  async open(photo: Photo) {
    const tok = ++this.openTok;
    this.ready = false; // до завантаження нового фото правки й рендер не йдуть на старе джерело
    this.photo = photo;
    this.recipe = normalizeRecipe(photo.recipe);
    this.history = [{ label: 'Відкрито', r: cloneRecipe(this.recipe) }]; this.hi = 0;
    this.view = { zoom: 1, panX: 0, panY: 0 };
    this.presetSession = null;
    this.updateUndo();
    this.msg.textContent = 'Завантаження фото…'; this.msg.classList.remove('hidden');
    try {
      if (!this.ren) this.createRenderer();
      await this.reloadSource(tok);
      if (tok !== this.openTok) return; // тим часом відкрито інше фото
      await ensureLut(this.ren!, this.recipe);
      if (tok !== this.openTok) return;
      this.msg.classList.add('hidden');
      this.ready = true;
      this.selectTool(this.tool);
      this.resize();
      this.requestRender();
    } catch (e) {
      if (tok !== this.openTok) return;
      console.error(e);
      this.msg.textContent = 'Не вдалося відкрити фото: ' + ((e as Error | null)?.message || e);
    }
  }

  /** Рендерер з відновленням після втрати WebGL-контексту (iOS скидає його під тиском пам'яті). */
  private createRenderer() {
    const ren = new Renderer(this.canvas);
    this.ren = ren;
    ren.rasterFor = makeRasterProvider(ren, aiRaster);
    ren.onRestored = () => { void this.afterRestore(); };
    this.canvas.addEventListener('webglcontextlost', () => {
      if (this.ren !== ren) return;
      this.msg.textContent = 'Графіку тимчасово вимкнено системою, відновлюю…'; this.msg.classList.remove('hidden');
      // якщо система не повернула контекст — створюємо нову канву
      window.setTimeout(() => {
        if (this.ren !== ren || !ren.lost) return;
        const c = h('canvas', { 'aria-label': 'Фото' });
        this.canvas.replaceWith(c); this.canvas = c;
        this.resize();
        this.createRenderer();
        void this.afterRestore();
      }, 2500);
    });
  }
  private async afterRestore() {
    try {
      await this.reloadSource();
      if (this.ren) { await ensureLut(this.ren, this.recipe); }
      this.msg.classList.add('hidden');
      this.resize(); this.requestRender();
    } catch (e) { this.msg.textContent = 'Не вдалося відновити графіку: ' + ((e as Error | null)?.message || e); }
  }

  private async reloadSource(tok = this.openTok) {
    const photo = this.photo;
    const blob = await this.host.getBlob(photo.id);
    if (tok !== this.openTok) return; // застаріле завантаження (відкрито інше фото) — нічого не чіпати
    if (!blob) throw new Error('оригінал не знайдено в сховищі');
    this.blob = blob;
    const ren = this.ren!;
    const d = await decodeProxy(blob, photo.name, ren.maxTex);
    if (tok !== this.openTok) return;
    const tex = d.linear16 ? ren.makeSourceTexLinear(d.linear16, d.pw, d.ph) : ren.makeSourceTex(d.pixels, d.pw, d.ph);
    ren.setSource(tex, d.pw, d.ph, { w: d.fullW, h: d.fullH });
    ren.sourceId = this.photo.id;
    if (this.photo.w !== d.fullW || this.photo.h !== d.fullH) { this.photo.w = d.fullW; this.photo.h = d.fullH; }
    if (d.previewOnly) toast('RAW-дані цього файлу не підтримуються — редагується вбудований 8-біт перегляд', false, 5000);
  }

  close() {
    this.flushSave();
    this.ready = false;
    this.host.back();
  }

  // ---------- Вкладки й панелі ----------
  buildTabs() {
    this.tabsEl.innerHTML = '';
    for (const p of PANELS) {
      const b = h('button', { class: 'tab', role: 'tab', 'data-tool': p.id, onclick: () => this.selectTool(p.id) }, icon(p.icon), h('span', null, p.label));
      this.tabsEl.append(b);
    }
  }
  selectTool(id: string) {
    const prev = PANELS.find((p) => p.id === this.tool);
    prev?.leave?.(this.ctx());
    this.tool = id; this.stage.dataset.tool = id;
    this.overlayDraw = null; this.stageHandler = null; this.maskShow = null; this.previewXform = null; this.afterInput = null; this.onRecipeChange = null; this.onHistogram = null;
    for (const b of this.tabsEl.querySelectorAll('.tab')) b.classList.toggle('on', (b as HTMLElement).dataset.tool === id);
    this.refreshPanel(); this.revealTab(true);
    // вміст нової вкладки з'являється з легким пружинним зсувом (лише transform/opacity)
    this.panelEl.classList.remove('enter'); void this.panelEl.offsetWidth; this.panelEl.classList.add('enter');
    clearTimeout(this.enterT); this.enterT = window.setTimeout(() => this.panelEl.classList.remove('enter'), 500);
    this.requestRender();
  }
  /** Вибрана вкладка завжди видна в капсулі (після повороту, переходу з меню тощо). */
  revealTab(smooth: boolean) {
    const t = this.tabsEl, b = t.querySelector<HTMLElement>('.tab.on'); if (!b || !t.clientWidth) return;
    const l = b.offsetLeft, r = l + b.offsetWidth, behavior: ScrollBehavior = smooth ? 'smooth' : 'auto';
    if (l < t.scrollLeft + 6) t.scrollTo({ left: l - 14, behavior });
    else if (r > t.scrollLeft + t.clientWidth - 6) t.scrollTo({ left: r - t.clientWidth + 14, behavior });
  }
  refreshPanel() {
    const p = PANELS.find((x) => x.id === this.tool) ?? PANELS[0];
    const st = this.panelEl.scrollTop;
    this.panelEl.innerHTML = '';
    p.build(this.panelEl, this.ctx());
    this.panelEl.scrollTop = st;
    this.drawOverlay();
  }
  ctx(): PanelCtx { return { ed: this }; }

  /** Повзунок, прив'язаний до шляху в рецепті. */
  slider(path: string, label: string, min: number, max: number, step = 1, def?: number, fmt?: (v: number) => string, target?: () => Record<string, unknown>): Slider {
    const obj = () => (target ? target() : (this.recipe as unknown as Record<string, unknown>));
    const d = def ?? (getPath(defaultRecipe(), path) as number) ?? 0;
    const s = new Slider({
      label, min, max, step, def: d, value: (getPath(obj(), path) as number) ?? d, fmt,
      onStart: () => { this.dragging = true; },
      onInput: (v) => { setPath(obj(), path, v); this.dragging = true; this.afterInput?.(path); this.changed(); },
      onCommit: (v) => { setPath(obj(), path, v); this.afterInput?.(path); this.dragging = false; this.commit(label); },
    });
    return s;
  }

  // ---------- Зміни, історія ----------
  changed() { this.onRecipeChange?.(); this.requestRender(); }
  commit(label: string) {
    this.dragging = false;
    const last = this.history[this.hi];
    if (last && JSON.stringify(last.r) === JSON.stringify(this.recipe)) { this.requestRender(); return; }
    this.history = this.history.slice(0, this.hi + 1);
    this.history.push({ label, r: cloneRecipe(this.recipe) });
    if (this.history.length > 200) this.history.shift();
    this.hi = this.history.length - 1;
    this.updateUndo();
    this.requestRender();
    this.scheduleSave();
  }
  setRecipe(r: Recipe, label: string) { this.recipe = normalizeRecipe(r); this.commit(label); this.refreshPanel(); }
  // історія видима: після скасування/повтору коротко показуємо, яку саме дію
  undo() { if (this.hi > 0) { const l = this.history[this.hi].label; this.hi--; this.recipe = cloneRecipe(this.history[this.hi].r); this.afterJump(); toast('Скасовано: ' + l, false, 1400); } }
  redo() { if (this.hi < this.history.length - 1) { this.hi++; this.recipe = cloneRecipe(this.history[this.hi].r); this.afterJump(); toast('Повторено: ' + this.history[this.hi].label, false, 1400); } }
  private afterJump() { if (this.ren) void ensureLut(this.ren, this.recipe).then((c) => c && this.requestRender()); this.updateUndo(); this.refreshPanel(); this.requestRender(); this.scheduleSave(); this.onRecipeChange?.(); }
  updateUndo() { this.undoBtn.disabled = this.qUndo.disabled = this.hi <= 0; this.redoBtn.disabled = this.qRedo.disabled = this.hi >= this.history.length - 1; this.cmpBtn.disabled = isDefault(this.recipe); }
  openHistory() {
    sheet('Історія', (b, close) => {
      this.history.map((x, i) => ({ x, i })).reverse().forEach(({ x, i }) => {
        b.append(h('button', { class: 'li', style: i === this.hi ? 'font-weight:700' : '', onclick: () => { this.hi = i; this.recipe = cloneRecipe(x.r); this.afterJump(); close(); } },
          h('span', null, x.label), h('span', { class: 'sub', style: 'margin-left:auto' }, i === this.hi ? 'поточний' : '')));
      });
    });
  }
  async resetAll() {
    if (!(await confirmSheet('Скинути все?', 'Усі налаштування цього фото повернуться до початкових. Дію можна скасувати.', 'Скинути'))) return;
    this.setRecipe(defaultRecipe(), 'Скинуто все');
  }
  scheduleSave() { clearTimeout(this.saveT); this.saveT = window.setTimeout(() => this.flushSave(), 600); }
  /** Невідкладне збереження, якщо є незбережені зміни (перед згортанням застосунку). */
  flushPending() { if (this.saveT) this.flushSave(); }
  flushSave() {
    clearTimeout(this.saveT); this.saveT = 0;
    if (!this.photo || !this.ren?.src) return;
    this.photo.recipe = cloneRecipe(this.recipe);
    this.photo.edited = Date.now();
    void this.host.savePhoto(this.photo);
    try {
      const [W, H] = this.ren.outDims(this.recipe);
      const s = Math.min(1, 480 / Math.max(W, H));
      const w = Math.max(1, Math.round(W * s)), hh = Math.max(1, Math.round(H * s));
      const px = this.ren.renderRegion(this.recipe, w, hh, { x: 0, y: 0, w, h: hh }, null, { outSRGB: true }, 't');
      void this.host.updateThumb(this.photo, px, w, hh);
    } catch (e) { console.warn(e); }
  }

  // ---------- Рендер ----------
  resize() {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(this.stage.clientWidth * dpr)), hh = Math.max(1, Math.round(this.stage.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== hh) { this.canvas.width = w; this.canvas.height = hh; }
    if (this.overlay.width !== w || this.overlay.height !== hh) { this.overlay.width = w; this.overlay.height = hh; }
    this.requestRender();
  }
  requestRender() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (!this.ren?.src || !this.ready) return;
      try {
        this.ren.renderPreview(this.previewXform ? this.previewXform(this.recipe) : this.recipe, this.view, { lowRes: this.dragging, showClip: this.showClip, before: this.before, maskShow: this.maskShow });
      } catch (e) { console.error(e); toast('Помилка рендеру: ' + (e as Error | null)?.message, true); }
      this.drawOverlay();
      if (!this.dragging) { clearTimeout(this.histT); this.histT = window.setTimeout(() => this.updateHistogram(), 150); }
    });
  }
  drawOverlay() {
    const c = this.overlay.getContext('2d')!;
    c.clearRect(0, 0, this.overlay.width, this.overlay.height);
    if (this.overlayDraw && this.ren?.lastPreview) this.overlayDraw(c);
  }
  hist: { r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array } | null = null;
  updateHistogram() {
    if (!this.ren?.src) return;
    this.histCanvas.classList.toggle('hidden', !this.showHist);
    try {
      const [W, H] = this.ren.outDims(this.recipe);
      const s = Math.min(1, 256 / Math.max(W, H));
      const w = Math.max(1, Math.round(W * s)), hh = Math.max(1, Math.round(H * s));
      const px = this.ren.renderRegion(this.recipe, w, hh, { x: 0, y: 0, w, h: hh }, null, { outSRGB: false, dither: false }, 'h');
      const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), l = new Uint32Array(256);
      for (let i = 0; i < px.length; i += 4) { r[px[i]]++; g[px[i + 1]]++; b[px[i + 2]]++; l[Math.round(px[i] * 0.23 + px[i + 1] * 0.69 + px[i + 2] * 0.08)]++; }
      this.hist = { r, g, b, l };
      if (this.showHist) this.drawHistogram();
      this.onHistogram?.();
    } catch (e) { console.warn(e); }
  }
  drawHistogram() {
    const hs = this.hist; if (!hs) return;
    const c = this.histCanvas.getContext('2d')!; const W = this.histCanvas.width, H = this.histCanvas.height;
    c.clearRect(0, 0, W, H);
    let mx = 1; for (const a of [hs.r, hs.g, hs.b]) for (let i = 1; i < 255; i++) mx = Math.max(mx, a[i]);
    c.globalCompositeOperation = 'lighter';
    for (const [a, col] of [[hs.r, '#b33'], [hs.g, '#3a3'], [hs.b, '#36c']] as [Uint32Array, string][]) {
      c.fillStyle = col; c.beginPath(); c.moveTo(0, H);
      for (let i = 0; i < 256; i++) c.lineTo((i / 255) * W, H - Math.min(1, Math.sqrt(a[i] / mx)) * (H - 4));
      c.lineTo(W, H); c.fill();
    }
    c.globalCompositeOperation = 'source-over';
    // індикатори вибитих
    const tot = hs.l.reduce((x, y) => x + y, 0) || 1;
    if ((hs.r[255] + hs.g[255] + hs.b[255]) / tot > 0.002) { c.fillStyle = '#fff'; c.fillRect(W - 8, 0, 8, 8); }
    if ((hs.l[0]) / tot > 0.002) { c.fillStyle = '#fff'; c.fillRect(0, 0, 8, 8); }
  }

  // ---------- Жести на фото ----------
  /** Координати канви (px пристрою) → q (нормовані координати зображення) */
  canvasToU(x: number, y: number): [number, number] | null {
    const lp = this.ren?.lastPreview; if (!lp) return null;
    return [(x - lp.ox) / lp.fullW, (y - lp.oy) / lp.fullH];
  }
  private bindStage() {
    const pts = new Map<number, { x: number; y: number }>();
    let start: { d: number; zoom: number; panX: number; panY: number; cx: number; cy: number } | null = null;
    let lpT = 0; let moved = false; let downAt = { x: 0, y: 0 }; let lastTap = 0; let handled = false; let swiping = false; let switching = false;
    const dpr = () => Math.min(3, window.devicePixelRatio || 1);
    const pos = (e: PointerEvent): [number, number] => { const r = this.stage.getBoundingClientRect(); return [(e.clientX - r.left) * dpr(), (e.clientY - r.top) * dpr()]; };
    this.stage.addEventListener('pointerdown', (e) => {
      this.stage.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) {
        moved = false; swiping = false; downAt = { x: e.clientX, y: e.clientY };
        handled = !!this.stageHandler?.down?.(e, pos(e));
        if (!handled) {
          clearTimeout(lpT);
          lpT = window.setTimeout(() => { if (!moved && pts.size === 1) this.showBefore(true); }, 380);
        }
      } else if (pts.size === 2) {
        clearTimeout(lpT);
        // свайп, перерваний другим пальцем, — фото повертається на місце
        if (swiping) { swiping = false; this.slideStage(0, true); }
        // другий палець — масштабування: незавершена дія інструмента скасовується, а не застосовується
        if (handled) { const h0 = this.stageHandler; if (h0?.cancel) h0.cancel(); else h0?.up?.(e, pos(e)); handled = false; }
        const [a, b] = [...pts.values()];
        start = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.view.zoom, panX: this.view.panX, panY: this.view.panY, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      }
    });
    this.stage.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) moved = true;
      if (pts.size === 2 && start) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const z = Math.min(16, Math.max(1, start.zoom * d / Math.max(1, start.d)));
        const rect = this.stage.getBoundingClientRect();
        const cx = (a.x + b.x) / 2 - rect.left - rect.width / 2, cy = (a.y + b.y) / 2 - rect.top - rect.height / 2;
        const scx = start.cx - rect.left - rect.width / 2, scy = start.cy - rect.top - rect.height / 2;
        const k = z / start.zoom;
        this.view.zoom = z;
        this.view.panX = (cx - (scx - start.panX / dpr()) * k) * dpr();
        this.view.panY = (cy - (scy - start.panY / dpr()) * k) * dpr();
        this.clampPan();
        this.dragging = true;
        this.requestRender();
      } else if (pts.size === 1) {
        if (handled) { this.stageHandler?.move?.(e, pos(e)); return; }
        // свайп між фото (без наближення): фото їде за пальцем
        const sx = e.clientX - downAt.x, sy = e.clientY - downAt.y;
        if (this.view.zoom <= 1.01 && !this.before && (swiping || (Math.abs(sx) > 14 && Math.abs(sx) > Math.abs(sy) * 1.5)) && this.host.neighbors) {
          if (!swiping) { swiping = true; clearTimeout(lpT); }
          this.slideStage(sx, false); return;
        }
        if (this.view.zoom > 1 && moved) {
          clearTimeout(lpT);
          this.view.panX += dx * dpr(); this.view.panY += dy * dpr(); this.clampPan();
          this.dragging = true; this.requestRender();
        }
      }
    });
    const up = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      clearTimeout(lpT);
      if (handled && pts.size === 0) { this.stageHandler?.up?.(e, pos(e)); handled = false; }
      if (pts.size < 2) start = null;
      if (this.before) this.showBefore(false);
      if (swiping && pts.size === 0) {
        swiping = false; const dx = e.clientX - downAt.x;
        const [prev, next] = this.host.neighbors?.(this.photo.id) ?? [null, null];
        const target = dx < -80 ? next : dx > 80 ? prev : null;
        if (target && this.host.switchTo && e.type === 'pointerup' && !switching) {
          switching = true; this.slideStage(Math.sign(dx) * this.stage.clientWidth, true);
          window.setTimeout(() => { switching = false; this.flushSave(); this.host.switchTo!(target); this.slideIn(-Math.sign(dx)); }, 200);
        } else this.slideStage(0, true);
        return;
      }
      if (pts.size === 0) {
        if (!moved && !handled && e.type === 'pointerup') {
          const now = e.timeStamp;
          if (now - lastTap < 400) { // подвійний дотик: 1× ↔ 3×
            this.view = this.view.zoom > 1.01 ? { zoom: 1, panX: 0, panY: 0 } : { zoom: 3, panX: 0, panY: 0 };
            lastTap = 0;
          } else lastTap = now;
        }
        this.dragging = false;
        this.requestRender();
      }
    };
    this.stage.addEventListener('pointerup', up); this.stage.addEventListener('pointercancel', up);
  }
  /** Зсув фото під час свайпу (transform на композиторі; WebGL не перемальовується). */
  slideStage(dx: number, animate: boolean) {
    for (const c of [this.canvas, this.overlay]) {
      c.classList.toggle('swipe', animate);
      c.style.transform = dx ? `translateX(${dx}px)` : '';
      c.style.opacity = animate && Math.abs(dx) >= this.stage.clientWidth ? '0' : '';
    }
  }
  /** Нове фото після свайпу в'їжджає з протилежного боку. */
  private slideIn(dir: number) {
    for (const c of [this.canvas, this.overlay]) { c.classList.remove('swipe'); c.style.transform = `translateX(${dir * 40}px)`; c.style.opacity = '0'; }
    void this.canvas.offsetWidth;
    requestAnimationFrame(() => { for (const c of [this.canvas, this.overlay]) { c.classList.add('swipe'); c.style.transform = ''; c.style.opacity = ''; } });
  }
  /** Показати фото до правок (довге натискання), з позначкою «До». */
  showBefore(on: boolean) {
    if (this.before === on) return;
    this.before = on; this.badge.textContent = 'До'; this.badge.classList.toggle('hidden', !on); this.requestRender();
  }
  clampPan() {
    const lp = this.ren?.lastPreview; if (!lp) return;
    const z = this.view.zoom;
    const maxX = Math.max(0, (lp.fullW / (this.view.zoom || 1)) * z - this.canvas.width) / 2 + 40;
    const maxY = Math.max(0, (lp.fullH / (this.view.zoom || 1)) * z - this.canvas.height) / 2 + 40;
    this.view.panX = Math.max(-maxX, Math.min(maxX, this.view.panX));
    this.view.panY = Math.max(-maxY, Math.min(maxY, this.view.panY));
    if (z <= 1.001) { this.view.panX = 0; this.view.panY = 0; }
  }

  openExport() { if (this.ren?.src) openExportSheet(this); }
}
