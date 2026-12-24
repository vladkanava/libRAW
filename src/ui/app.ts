// Бібліотека, вибір кількох фото, пакетні дії, навігація.
import { h, ib, toast, progressToast, sheet, pickFiles, confirmSheet, promptSheet, shareFile, fmtBytes } from './dom';
import { Editor, type EditorHost } from './editor';
import { db, persistStorage, storageEstimate, type Photo, type Album } from '../store/db';
import { defaultRecipe, uid, normalizeRecipe, applyPartial, cloneRecipe } from '../core/recipe';
import { curveEval } from '../core/curves';
import { decodeProxy } from '../io/decode';
import { readMeta } from '../io/exif';
import type { Preset } from '../core/presets';
import { allPresets } from '../store/presets';
import { applyPreset, copySettingsUI, pasteSettings, clipboardData, openSavePreset, importPresetsUI, exportPresetsUI } from './presetsPanel';
import { renderThumb, exportPhoto } from './batch';
import { exportOptionsForm, loadExportOpts } from './exportSheet';
import { backupCatalog, restoreCatalog } from '../store/backup';

export const IMAGE_ACCEPT = 'image/*,.heic,.heif,.jpg,.jpeg,.png,.dng,.cr2,.cr3,.nef,.arw,.raf,.orf,.rw2,.pef,.srw';

type Sort = 'added' | 'taken' | 'name' | 'rating';
interface Filter { kind: 'all' | 'album' | 'rating' | 'flag' | 'rejected' | 'edited'; album?: string; rating?: number }

export class App implements EditorHost {
  root = document.getElementById('app')!;
  photos: Photo[] = [];
  albums: Album[] = [];
  thumbs = new Map<string, string>();
  editor: Editor | null = null;
  libEl!: HTMLElement; topEl!: HTMLElement; chipsEl!: HTMLElement;
  selecting = false; selected = new Set<string>(); fabEl?: HTMLButtonElement; actEl?: HTMLButtonElement;
  sort: Sort = (localStorage.getItem('proyavka.sort') as Sort) || 'added';
  filter: Filter = { kind: 'all' };

  async start() {
    void persistStorage();
    await this.reload();
    window.addEventListener('popstate', () => this.route());
    this.route();
  }
  async reload() {
    this.photos = ((await db.all<Photo>('photos')) ?? []).map((p) => ({ ...p, recipe: normalizeRecipe(p.recipe), albums: p.albums ?? [], versions: p.versions ?? [] }));
    this.albums = (await db.all<Album>('albums')) ?? [];
  }

  route() {
    const m = location.hash.match(/^#edit\/(.+)$/);
    if (m) { const p = this.photos.find((x) => x.id === m[1]); if (p) return this.showEditor(p); }
    this.showLibrary();
  }

  // ---------- Бібліотека ----------
  showLibrary() {
    this.root.innerHTML = '';
    this.topEl = h('div', { class: 'top' });
    this.chipsEl = h('div', { class: 'chips' });
    this.libEl = h('div', { class: 'lib' });
    this.fabEl = h('button', { class: 'fab', onclick: () => this.importPhotos(), 'data-testid': 'import' }, '+ Додати фото');
    // у режимі вибору внизу (зона великого пальця) — «Дії з n фото» замість «Додати фото»
    this.actEl = h('button', { class: 'fab', 'data-testid': 'batch-actions', onclick: () => this.batchMenu() }, 'Дії');
    this.root.append(this.topEl, this.chipsEl, this.libEl, this.fabEl, this.actEl);
    this.renderTop(); this.renderChips(); this.renderGrid();
  }

  renderTop() {
    const t = this.topEl; t.innerHTML = '';
    if (this.fabEl && this.actEl) {
      this.fabEl.hidden = this.selecting; this.actEl.hidden = !this.selecting;
      this.actEl.disabled = !this.selected.size; this.actEl.textContent = this.selected.size ? `Дії з ${this.selected.size} фото` : 'Виберіть фото';
    }
    if (this.selecting) {
      t.append(h('button', { class: 'txtbtn', onclick: () => { this.selecting = false; this.selected.clear(); this.renderTop(); this.renderGrid(); } }, 'Скасувати'),
        h('h1', null, `Вибрано: ${this.selected.size}`),
        h('button', { class: 'txtbtn', onclick: () => { const vis = this.visiblePhotos(); if (this.selected.size === vis.length) this.selected.clear(); else vis.forEach((p) => this.selected.add(p.id)); this.renderTop(); this.renderGrid(); } }, 'Усі'));
    } else {
      t.append(h('h1', null, 'Проявка'),
        h('button', { class: 'txtbtn', 'data-testid': 'select', onclick: () => { this.selecting = true; this.renderTop(); this.renderGrid(); } }, 'Вибрати'),
        ib('more', 'Меню', () => this.libMenu()));
    }
  }

  renderChips() {
    const c = this.chipsEl; c.innerHTML = '';
    const chip = (label: string, f: Filter) => {
      const on = JSON.stringify(f) === JSON.stringify(this.filter);
      c.append(h('button', { class: 'chip' + (on ? ' on' : ''), onclick: () => { this.filter = f; this.renderChips(); this.renderGrid(); } }, label));
    };
    chip('Усі', { kind: 'all' });
    chip('★ 3+', { kind: 'rating', rating: 3 });
    chip('★ 5', { kind: 'rating', rating: 5 });
    chip('Позначені', { kind: 'flag' });
    chip('Відхилені', { kind: 'rejected' });
    chip('Змінені', { kind: 'edited' });
    for (const a of this.albums) chip('▣ ' + a.name, { kind: 'album', album: a.id });
    const sortSel = h('select', { 'aria-label': 'Сортування', style: 'height:32px;padding:0 8px;flex:none', onchange: (e: Event) => { this.sort = (e.target as HTMLSelectElement).value as Sort; localStorage.setItem('proyavka.sort', this.sort); this.renderGrid(); } },
      ...([['added', 'За датою імпорту'], ['taken', 'За датою зйомки'], ['name', 'За назвою'], ['rating', 'За оцінкою']] as [Sort, string][]).map(([v, l]) => h('option', { value: v, selected: v === this.sort }, l)));
    c.append(sortSel);
  }

  visiblePhotos(): Photo[] {
    const f = this.filter;
    let l = this.photos.filter((p) => {
      switch (f.kind) {
        case 'album': return p.albums.includes(f.album!);
        case 'rating': return p.rating >= (f.rating ?? 0);
        case 'flag': return p.flag === 1;
        case 'rejected': return p.flag === -1;
        case 'edited': return p.edited > 0;
        default: return true;
      }
    });
    const taken = (p: Photo) => p.taken ?? parseExifDate(p.meta?.date) ?? p.added;
    l = l.sort((a, b) => this.sort === 'name' ? a.name.localeCompare(b.name, 'uk') : this.sort === 'rating' ? b.rating - a.rating || b.added - a.added : this.sort === 'taken' ? taken(b) - taken(a) : b.added - a.added);
    return l;
  }

  renderGrid() {
    const el = this.libEl; if (!el) return;
    el.innerHTML = '';
    if (!this.photos.length) {
      el.append(h('div', { class: 'empty' }, h('b', null, 'Тут поки порожньо'), 'Додайте фото з галереї кнопкою «Додати фото». Оригінали зберігаються лише на цьому телефоні й ніколи не змінюються.'));
      return;
    }
    const list = this.visiblePhotos();
    if (!list.length) { el.append(h('div', { class: 'empty' }, h('b', null, 'Нічого не знайдено'), 'Жодне фото не відповідає фільтру.')); return; }
    const g = h('div', { class: 'grid' });
    for (const p of list) {
      const img = h('img', { alt: p.name, loading: 'lazy' });
      void this.thumbUrl(p.id).then((u) => { if (u) img.src = u; });
      const badges = h('div', { class: 'badges' }, p.rating ? '★'.repeat(p.rating) : '', p.flag === 1 ? '⚑' : p.flag === -1 ? '✕' : '', p.edited ? '●' : '');
      const cell = h('button', { class: 'cell' + (this.selected.has(p.id) ? ' sel' : ''), 'data-id': p.id, 'aria-label': p.name }, img, badges, this.selecting ? h('span', { class: 'chk' }) : null);
      let lp = 0; let long = false;
      cell.addEventListener('pointerdown', () => { long = false; lp = window.setTimeout(() => { long = true; if (!this.selecting) { this.selecting = true; this.selected.add(p.id); this.renderTop(); this.renderGrid(); } }, 550); });
      cell.addEventListener('pointerup', () => clearTimeout(lp)); cell.addEventListener('pointercancel', () => clearTimeout(lp)); cell.addEventListener('pointermove', () => clearTimeout(lp));
      cell.addEventListener('click', () => {
        if (long) return;
        if (this.selecting) { if (this.selected.has(p.id)) this.selected.delete(p.id); else this.selected.add(p.id); cell.classList.toggle('sel'); this.renderTop(); }
        else this.openPhoto(p);
      });
      g.append(cell);
    }
    el.append(g);
  }

  async thumbUrl(id: string): Promise<string | null> {
    const c = this.thumbs.get(id); if (c) return c;
    const b = await db.get<Blob>('thumbs', id); if (!b) return null;
    const u = URL.createObjectURL(b); this.thumbs.set(id, u); return u;
  }

  async importPhotos(files?: File[]) {
    files = files ?? (await pickFiles(IMAGE_ACCEPT, true));
    if (!files.length) return;
    let ok = 0; const errs: string[] = []; const previews: string[] = [];
    for (const f of files) {
      try {
        progressToast(`Імпорт ${ok + errs.length + 1} з ${files.length}…`, (ok + errs.length) / files.length);
        const id = uid();
        const d = await decodeProxy(f, f.name, 512);
        if (d.previewOnly) previews.push(f.name);
        const meta = await readMeta(f);
        await db.put('files', id, f);
        const p: Photo = { id, name: f.name, type: f.type, size: f.size, added: Date.now() + ok, taken: parseExifDate(meta.date), w: d.fullW, h: d.fullH, rating: 0, flag: 0, albums: this.filter.kind === 'album' ? [this.filter.album!] : [], recipe: defaultRecipe(), versions: [], meta, edited: 0 };
        await db.put('photos', id, p);
        await this.saveThumbFromP3(id, d.pixels, d.pw, d.ph);
        this.photos.push(p);
        ok++;
      } catch (e) {
        console.error(e);
        errs.push(`${f.name}: ${(e as Error | null)?.message || 'не вдалося прочитати'}`);
      }
    }
    this.renderGrid();
    const pv = previews.length ? `. Дані RAW не розпаковано (формат не підтримується), відкрито лише вбудований 8-біт перегляд: ${previews.join(', ')}` : '';
    if (errs.length) toast(`Імпортовано ${ok}. Помилки: ${errs.join('; ')}${pv}`, true, 9000);
    else toast(`Імпортовано: ${ok}${pv}`, false, pv ? 9000 : 2600);
  }

  async saveThumbFromP3(id: string, px: Uint8Array | Uint8ClampedArray, w: number, hh: number, p3 = true) {
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const ctx = (c.getContext('2d', { colorSpace: p3 ? 'display-p3' : 'srgb' }) ?? c.getContext('2d'))!;
    let id2: ImageData;
    try { id2 = new ImageData(new Uint8ClampedArray(px), w, hh, { colorSpace: p3 ? 'display-p3' : 'srgb' }); } catch { id2 = new ImageData(new Uint8ClampedArray(px), w, hh); }
    ctx.putImageData(id2, 0, 0);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85));
    if (!blob) return;
    await db.put('thumbs', id, blob);
    const old = this.thumbs.get(id); if (old) URL.revokeObjectURL(old);
    this.thumbs.delete(id);
  }

  async refreshThumb(p: Photo) {
    const blob = await this.getBlob(p.id); if (!blob) return;
    const t = await renderThumb(p, blob);
    await this.saveThumbFromP3(p.id, t.px, t.w, t.h, false);
  }

  selectedPhotos(): Photo[] { return this.photos.filter((p) => this.selected.has(p.id)); }

  // ---------- Пакетні дії ----------
  batchMenu() {
    const n = this.selected.size;
    sheet(`Дії з ${n} фото`, (b, close) => {
      const li = (label: string, fn: () => void, cls = '') => h('button', { class: 'li ' + cls, onclick: () => { close(); fn(); } }, label);
      b.append(
        li('Застосувати пресет…', () => this.batchPresetPicker()),
        li('Вставити налаштування', () => this.batchPaste(), clipboardData() ? '' : 'hidden'),
        li('Експортувати…', () => this.batchExport()),
        li('Оцінка…', () => this.batchRating()),
        li('Позначити прапорцем', () => this.batchSet((p) => (p.flag = 1))),
        li('Відхилити', () => this.batchSet((p) => (p.flag = -1))),
        li('Зняти прапорець', () => this.batchSet((p) => (p.flag = 0))),
        li('Додати в альбом…', () => this.batchAlbum()),
        li('Прибрати з поточного альбому', () => this.batchSet((p) => (p.albums = p.albums.filter((a) => a !== this.filter.album))), this.filter.kind === 'album' ? '' : 'hidden'),
        li('Скинути налаштування', () => this.batchRecipe((p) => defaultRecipe(), 'скинуто')),
        li('Видалити з бібліотеки', () => this.batchDelete(), 'danger'),
      );
    });
  }
  async batchSet(fn: (p: Photo) => void) {
    for (const p of this.selectedPhotos()) { fn(p); await this.savePhoto(p); }
    this.renderGrid(); toast('Готово');
  }
  async batchRecipe(fn: (p: Photo) => import('../core/recipe').Recipe, what: string) {
    const list = this.selectedPhotos(); let i = 0;
    for (const p of list) {
      toast(`Обробка ${++i} з ${list.length}…`, false, 60000);
      p.recipe = normalizeRecipe(fn(p)); p.edited = Date.now();
      if (!p.versions) p.versions = [];
      await this.savePhoto(p);
      try { await this.refreshThumb(p); } catch (e) { console.warn(e); }
    }
    this.renderGrid(); toast(`Налаштування ${what}: ${list.length} фото`);
  }
  batchPaste() { const d = clipboardData(); if (!d) return; void this.batchRecipe((p) => applyPartial(p.recipe, d, 1, curveEval), 'вставлено'); }
  batchApplyPreset(p: Preset) {
    if (!this.editor || location.hash.startsWith('#edit')) {
      // з редактора: перейти до бібліотеки у режим вибору
      this.back(); this.selecting = true; this.renderTop(); this.renderGrid();
      toast(`Виберіть фото й натисніть «Дії» → «Застосувати пресет»`, false, 4000);
      return;
    }
  }
  async batchPresetPicker() {
    const list = await allPresets();
    sheet('Застосувати пресет', (b, close) => {
      let amount = 100;
      const r = h('input', { type: 'range', min: 0, max: 200, value: 100, style: 'flex:1', 'aria-label': 'Сила' }) as HTMLInputElement;
      const rv = h('span', null, '100 %');
      r.addEventListener('input', () => { amount = +r.value; rv.textContent = amount + ' %'; });
      b.append(h('div', { class: 'row' }, h('span', { style: 'color:var(--tx2)' }, 'Сила'), r, rv));
      for (const p of list) b.append(h('button', { class: 'li', onclick: () => { close(); void this.batchRecipe((ph) => applyPreset(ph.recipe, p, amount / 100), `пресет «${p.name}»`); } }, (p.favorite ? '★ ' : '') + p.name, h('span', { class: 'sub', style: 'margin-left:auto' }, p.folder)));
    });
  }
  batchRating() {
    sheet('Оцінка', (b, close) => {
      for (let r = 0; r <= 5; r++) b.append(h('button', { class: 'li', onclick: () => { close(); void this.batchSet((p) => (p.rating = r)); } }, r ? '★'.repeat(r) : 'Без оцінки'));
    });
  }
  batchAlbum() {
    sheet('Додати в альбом', (b, close) => {
      for (const a of this.albums) b.append(h('button', { class: 'li', onclick: () => { close(); void this.batchSet((p) => { if (!p.albums.includes(a.id)) p.albums.push(a.id); }); } }, a.name));
      b.append(h('button', { class: 'li', onclick: async () => { close(); const n = await promptSheet('Новий альбом', ''); if (!n) return; const a = await this.createAlbum(n); void this.batchSet((p) => p.albums.push(a.id)); } }, '+ Новий альбом'));
    });
  }
  async createAlbum(name: string): Promise<Album> {
    const a: Album = { id: uid(), name, created: Date.now() };
    await db.put('albums', a.id, a); this.albums.push(a); this.renderChips(); return a;
  }
  async batchDelete() {
    const list = this.selectedPhotos();
    if (!(await confirmSheet('Видалити фото?', `${list.length} фото буде видалено з бібліотеки застосунку разом із правками. Оригінали у «Фото» iPhone не зачіпаються.`, 'Видалити', true))) return;
    for (const p of list) { await db.del('photos', p.id); await db.del('files', p.id); await db.del('thumbs', p.id); }
    this.photos = this.photos.filter((p) => !this.selected.has(p.id));
    this.selected.clear(); this.selecting = false; this.renderTop(); this.renderGrid();
  }
  batchExport() {
    const list = this.selectedPhotos();
    const o = loadExportOpts();
    sheet(`Експорт ${list.length} фото`, (b, close) => {
      const form = exportOptionsForm(o, () => [0, 0], () => localStorage.setItem('proyavka.export', JSON.stringify(o)));
      form.querySelector('.report')?.remove();
      const bar = h('div', { class: 'progress hidden' }, h('div'));
      const status = h('div', { class: 'report' });
      const prep = h('button', { class: 'txtbtn primary' }, 'Підготувати файли');
      prep.addEventListener('click', async () => {
        prep.disabled = true; bar.classList.remove('hidden'); form.style.pointerEvents = 'none'; form.style.opacity = '.5';
        const files: File[] = []; const errs: string[] = [];
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          status.textContent = `Фото ${i + 1} з ${list.length}: ${p.name}`;
          try {
            const blob = await this.getBlob(p.id); if (!blob) throw new Error('немає оригіналу');
            files.push(await exportPhoto(p, blob, o, (f) => { bar.style.setProperty('--p', String((i + f) / list.length)); }));
          } catch (e) { errs.push(`${p.name}: ${(e as Error | null)?.message}`); }
        }
        const total = files.reduce((a, f) => a + f.size, 0);
        status.textContent = `Готово: ${files.length} файлів, ${fmtBytes(total)}` + (errs.length ? `. Помилки: ${errs.join('; ')}` : '');
        const save = h('button', { class: 'txtbtn primary', 'data-testid': 'save-photos' }, 'Зберегти у Фото');
        save.addEventListener('click', async () => {
          const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
          if (nav.share && nav.canShare?.({ files })) { try { await nav.share({ files }); close(); return; } catch (e) { if ((e as Error).name === 'AbortError') return; } }
          for (const f of files) await shareFile(f);
        });
        prep.replaceWith(save);
      });
      b.append(form, bar, status, h('div', { class: 'acts' }, h('button', { class: 'txtbtn', onclick: close }, 'Закрити'), prep));
    });
  }

  libMenu() {
    sheet('Меню', (b, close) => {
      const li = (label: string, fn: () => void, cls = '') => h('button', { class: 'li ' + cls, onclick: () => { close(); fn(); } }, label);
      b.append(
        li('Новий альбом', async () => { const n = await promptSheet('Назва альбому', ''); if (n) await this.createAlbum(n); }),
        li('Керувати альбомами', () => this.manageAlbums(), this.albums.length ? '' : 'hidden'),
        li('Імпортувати пресети (.xmp, .dng, .cube, .zip…)', () => void importPresetsUI()),
        li('Експортувати всі пресети', () => void exportPresetsUI()),
        li('Резервна копія каталогу', () => void backupCatalog(this)),
        li('Відновити з резервної копії', () => void restoreCatalog(this)),
        li(document.documentElement.classList.contains('solid') ? 'Прозорі панелі («скло»)' : 'Менше прозорості (суцільні панелі)', () => {
          const on = document.documentElement.classList.toggle('solid'); localStorage.setItem('proyavka.solid', on ? '1' : '0');
          toast(on ? 'Панелі суцільні' : 'Панелі прозорі');
        }),
        li('Сховище', async () => { const e = await storageEstimate(); const pers = await navigator.storage?.persisted?.(); toast(e ? `Використано ${fmtBytes(e.usage)} з ${fmtBytes(e.quota)}. ${pers ? 'Сховище захищене від очищення.' : 'Сховище може бути очищене системою — зробіть резервну копію.'}` : 'Немає даних', false, 6000); }),
        li('Очистити бібліотеку', async () => { if (await confirmSheet('Видалити всі фото?', 'Буде видалено всі фото з каталогу цього застосунку (оригінали у Фото iPhone не зачіпаються). Пресети залишаться.', 'Видалити', true)) { await db.clear('photos'); await db.clear('files'); await db.clear('thumbs'); this.photos = []; this.renderGrid(); } }, 'danger'),
      );
    });
  }
  manageAlbums() {
    sheet('Альбоми', (b, close) => {
      for (const a of this.albums) {
        b.append(h('div', { class: 'li' }, h('span', { style: 'flex:1' }, a.name),
          h('button', { class: 'txtbtn', onclick: async () => { const n = await promptSheet('Назва', a.name); if (n) { a.name = n; await db.put('albums', a.id, a); this.renderChips(); close(); } } }, 'Назва'),
          h('button', { class: 'txtbtn', style: 'color:var(--danger)', onclick: async () => {
            if (!(await confirmSheet('Видалити альбом?', `Альбом «${a.name}» буде видалено. Фото залишаться в бібліотеці.`, 'Видалити', true))) return;
            await db.del('albums', a.id); this.albums = this.albums.filter((x) => x.id !== a.id);
            for (const p of this.photos) if (p.albums.includes(a.id)) { p.albums = p.albums.filter((x) => x !== a.id); await this.savePhoto(p); }
            if (this.filter.album === a.id) this.filter = { kind: 'all' };
            this.renderChips(); this.renderGrid(); close();
          } }, 'Видалити')));
      }
    });
  }

  openPhoto(p: Photo) {
    const img = this.libEl?.querySelector<HTMLImageElement>(`.cell[data-id="${CSS.escape(p.id)}"] img`);
    const from = img?.complete && img.naturalWidth ? img.getBoundingClientRect() : null;
    history.pushState(null, '', '#edit/' + p.id); this.showEditor(p);
    if (from && img) this.flyIn(img, from);
  }
  /** Перехід із сітки: мініатюра «злітає» на місце фото в редакторі (лише transform/opacity), потім тане. */
  private flyIn(img: HTMLImageElement, from: DOMRect) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !this.editor) return;
    const st = this.editor.stage.getBoundingClientRect(); if (!st.width) return;
    const a = img.naturalWidth / img.naturalHeight; const k = Math.min(st.width / a, st.height);
    const tw = k * a, th = k; const tx = st.left + (st.width - tw) / 2, ty = st.top + (st.height - th) / 2;
    const fly = h('img', { class: 'fly', src: img.src, alt: '' }) as HTMLImageElement;
    // елемент має розмір цілі; початок — масштаб і зсув до клітинки сітки
    Object.assign(fly.style, { left: tx + 'px', top: ty + 'px', width: tw + 'px', height: th + 'px', objectFit: 'contain' });
    document.body.append(fly);
    // рівномірний масштаб (без сплющення): кадр уписаний у клітинку, по центру
    const s0 = Math.min(from.width / tw, from.height / th);
    const ox = from.left + (from.width - tw * s0) / 2 - tx, oy = from.top + (from.height - th * s0) / 2 - ty;
    fly.style.transformOrigin = '0 0';
    const anim = fly.animate([
      { transform: `translate(${ox}px, ${oy}px) scale(${s0})`, opacity: 1 },
      { transform: 'none', opacity: 1 },
    ], { duration: 480, easing: 'cubic-bezier(.2,.9,.25,1.05)', fill: 'forwards' });
    const ed = this.editor; const t0 = performance.now();
    const done = () => { const f = fly.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' }); f.onfinish = () => fly.remove(); };
    const wait = () => { if ((ed.ready && ed.ren?.lastPreview) || !location.hash.startsWith('#edit') || performance.now() - t0 > 4000) done(); else requestAnimationFrame(wait); };
    anim.onfinish = () => wait();
  }

  showEditor(p: Photo) {
    this.root.innerHTML = '';
    if (!this.editor) this.editor = new Editor(this);
    this.root.append(this.editor.root);
    void this.editor.open(p);
  }

  // ---------- EditorHost ----------
  getBlob(id: string) { return db.get<Blob>('files', id); }
  async savePhoto(p: Photo) { await db.put('photos', p.id, JSON.parse(JSON.stringify(p))); }
  async updateThumb(p: Photo, px: Uint8Array, w: number, hh: number) { await this.saveThumbFromP3(p.id, px, w, hh, false); }
  back() { if (location.hash) history.pushState(null, '', location.pathname); this.showLibrary(); }
  switchTo(p: Photo) { history.replaceState(null, '', '#edit/' + p.id); if (this.editor) void this.editor.open(p); }
  neighbors(id: string): [Photo | null, Photo | null] {
    const l = this.visiblePhotos(); const i = l.findIndex((p) => p.id === id);
    return [i > 0 ? l[i - 1] : null, i >= 0 && i < l.length - 1 ? l[i + 1] : null];
  }
  editorMenu(ed: Editor) {
    sheet('Дії', (b, close) => {
      const li = (label: string, fn: () => void, cls = '', tid = '') => h('button', { class: 'li ' + cls, 'data-testid': tid || null, onclick: () => { close(); fn(); } }, label);
      const p = ed.photo;
      const stars = h('div', { class: 'row rate' }, h('span', { style: 'color:var(--tx2);min-width:70px' }, 'Оцінка'),
        ...[1, 2, 3, 4, 5].map((r) => h('button', { class: 'ib', style: `font-size:1.375rem;color:${r <= p.rating ? '#fff' : '#555'}`, 'aria-label': `Оцінка ${r}`, onclick: () => { p.rating = p.rating === r ? 0 : r; void this.savePhoto(p); close(); toast(p.rating ? `Оцінка: ${'★'.repeat(p.rating)}` : 'Оцінку знято'); } }, '★')));
      const flags = h('div', { class: 'row' }, h('span', { style: 'color:var(--tx2);min-width:70px' }, 'Прапорець'),
        h('div', { class: 'seg' }, ...([[1, 'Позначено'], [0, 'Немає'], [-1, 'Відхилено']] as [0 | 1 | -1, string][]).map(([v, l]) => h('button', { class: p.flag === v ? 'on' : '', onclick: () => { p.flag = v; void this.savePhoto(p); close(); } }, l))));
      b.append(stars, flags,
        li('Скопіювати налаштування…', () => copySettingsUI(ed), '', 'menu-copy'),
        li('Вставити налаштування', () => void pasteSettings(ed), clipboardData() ? '' : 'hidden', 'menu-paste'),
        li('Зберегти пресет…', () => openSavePreset(ed)),
        li('Версії фото…', () => this.versionsSheet(ed)),
        li('Додати в альбом…', () => { this.selected = new Set([p.id]); this.batchAlbum(); }),
        li('Скинути всі налаштування', () => void ed.resetAll(), 'danger'),
      );
    });
  }
  versionsSheet(ed: Editor) {
    const p = ed.photo; p.versions = p.versions ?? [];
    sheet('Версії', (b, close) => {
      b.append(h('p', { class: 'report' }, 'Версія — збережений стан налаштувань цього фото. Можна мати кілька варіантів обробки й перемикатися між ними.'));
      for (const v of [...p.versions].reverse()) {
        b.append(h('div', { class: 'li' }, h('span', { style: 'flex:1' }, v.name, h('div', { class: 'sub' }, new Date(v.created).toLocaleString('uk-UA'))),
          h('button', { class: 'txtbtn', onclick: () => { ed.setRecipe(cloneRecipe(v.recipe), `Версія «${v.name}»`); close(); } }, 'Відкрити'),
          h('button', { class: 'txtbtn', style: 'color:var(--danger)', 'aria-label': 'Видалити версію', onclick: async () => { if (await confirmSheet('Видалити версію?', `«${v.name}»`, 'Видалити', true)) { p.versions = p.versions.filter((x) => x.id !== v.id); await this.savePhoto(p); close(); } } }, '✕')));
      }
      b.append(h('div', { class: 'acts' }, h('button', { class: 'txtbtn primary', 'data-testid': 'version-save', onclick: async () => {
        const n = await promptSheet('Назва версії', `Версія ${p.versions.length + 1}`); if (!n) return;
        p.versions.push({ id: uid(), name: n, recipe: cloneRecipe(ed.recipe), created: Date.now() });
        await this.savePhoto(p); toast('Версію збережено'); close();
      } }, 'Зберегти поточну як версію')));
    });
  }
}

export function parseExifDate(s?: string): number | undefined {
  if (!s) return undefined;
  const m = s.match(/(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return undefined;
  const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
  return isFinite(t) ? t : undefined;
}
