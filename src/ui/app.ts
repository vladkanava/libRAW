// Бібліотека й навігація.
import { h, ib, toast, sheet, pickFiles, confirmSheet } from './dom';
import { Editor, type EditorHost } from './editor';
import { db, persistStorage, type Photo } from '../store/db';
import { defaultRecipe, uid, normalizeRecipe } from '../core/recipe';
import { decodeProxy } from '../io/decode';
import { readMeta } from '../io/exif';

export const IMAGE_ACCEPT = 'image/*,.heic,.heif,.jpg,.jpeg,.png';

export class App implements EditorHost {
  root = document.getElementById('app')!;
  photos: Photo[] = [];
  thumbs = new Map<string, string>();
  editor: Editor | null = null;
  libEl!: HTMLElement;

  async start() {
    void persistStorage();
    this.photos = ((await db.all<Photo>('photos')) ?? []).map((p) => ({ ...p, recipe: normalizeRecipe(p.recipe) }));
    window.addEventListener('popstate', () => this.route());
    this.route();
  }

  route() {
    const m = location.hash.match(/^#edit\/(.+)$/);
    if (m) { const p = this.photos.find((x) => x.id === m[1]); if (p) return this.showEditor(p); }
    this.showLibrary();
  }

  // ---------- Бібліотека ----------
  showLibrary() {
    this.root.innerHTML = '';
    const top = h('div', { class: 'top' }, h('h1', null, 'Проявка'), ib('more', 'Меню', () => this.libMenu()));
    this.libEl = h('div', { class: 'lib' });
    const fab = h('button', { class: 'fab', onclick: () => this.importPhotos(), 'data-testid': 'import' }, '+ Додати фото');
    this.root.append(top, this.libEl, fab);
    this.renderGrid();
  }

  sortedPhotos(): Photo[] { return [...this.photos].sort((a, b) => b.added - a.added); }

  renderGrid() {
    const el = this.libEl; if (!el) return;
    el.innerHTML = '';
    const list = this.sortedPhotos();
    if (!list.length) {
      el.append(h('div', { class: 'empty' }, h('b', null, 'Тут поки порожньо'), 'Додайте фото з галереї кнопкою «Додати фото». Оригінали зберігаються лише на цьому телефоні й не змінюються.'));
      return;
    }
    const g = h('div', { class: 'grid' });
    for (const p of list) {
      const img = h('img', { alt: p.name, loading: 'lazy' });
      void this.thumbUrl(p.id).then((u) => { if (u) img.src = u; });
      const cell = h('button', { class: 'cell', 'data-id': p.id, onclick: () => this.openPhoto(p) }, img);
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
    let ok = 0; const errs: string[] = [];
    for (const f of files) {
      try {
        toast(`Імпорт ${ok + 1} з ${files.length}…`, false, 60000);
        const id = uid();
        const d = await decodeProxy(f, f.name, 512);
        const meta = await readMeta(f);
        await db.put('files', id, f);
        const p: Photo = { id, name: f.name, type: f.type, size: f.size, added: Date.now(), w: d.fullW, h: d.fullH, rating: 0, flag: 0, albums: [], recipe: defaultRecipe(), versions: [], meta, edited: 0 };
        await db.put('photos', id, p);
        await this.saveThumbFromP3(id, d.pixels, d.pw, d.ph);
        this.photos.push(p);
        ok++;
      } catch (e) {
        console.error(e);
        errs.push(`${f.name}: ${(e as Error).message || 'не вдалося прочитати'}`);
      }
    }
    this.renderGrid();
    if (errs.length) toast(`Імпортовано ${ok}. Помилки: ${errs.join('; ')}`, true, 6000);
    else toast(`Імпортовано: ${ok}`);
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

  libMenu() {
    sheet('Меню', (b, close) => {
      b.append(h('button', { class: 'li', onclick: async () => { close(); if (await confirmSheet('Видалити всі фото?', 'Буде видалено всі фото з каталогу цього застосунку (оригінали у Фото iPhone не зачіпаються).', 'Видалити', true)) { await db.clear('photos'); await db.clear('files'); await db.clear('thumbs'); this.photos = []; this.renderGrid(); } } }, 'Очистити бібліотеку'));
    });
  }

  openPhoto(p: Photo) { history.pushState(null, '', '#edit/' + p.id); this.showEditor(p); }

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
  editorMenu(ed: Editor) {
    sheet('Дії', (b, close) => {
      b.append(h('button', { class: 'li', onclick: () => { close(); void ed.resetAll(); } }, 'Скинути всі налаштування'));
    });
  }
}
