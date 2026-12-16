// Резервна копія каталогу одним файлом (.zip): фото, оригінали, мініатюри, альбоми, пресети, LUT.
import { Zip, ZipPassThrough, Unzip, UnzipInflate, strToU8, strFromU8 } from 'fflate';
import { db, type Photo, type Album } from './db';
import { h, sheet, toast, pickFiles, shareFile, confirmSheet, fmtBytes } from '../ui/dom';
import type { Preset, LutData } from '../core/presets';
import { f32ToB64, b64ToF32 } from '../io/cube';
import { invalidatePresetCache } from './presets';

interface AppLike { photos: Photo[]; reload(): Promise<void>; showLibrary(): void }
const FORMAT = 'proyavka-catalog';

export async function buildBackup(progress?: (f: number) => void): Promise<File> {
  const photos = (await db.all<Photo>('photos')) ?? [];
  const albums = (await db.all<Album>('albums')) ?? [];
  const presets = (await db.all<Preset>('presets')) ?? [];
  const kvKeys = ((await db.keys('kv')) ?? []).map(String);
  const luts: unknown[] = []; let fav: unknown = null;
  for (const k of kvKeys) {
    if (k.startsWith('lut:')) { const l = await db.get<LutData>('kv', k); if (l) luts.push({ id: l.id, name: l.name, n: l.n, data: f32ToB64(l.data instanceof Float32Array ? l.data : new Float32Array(l.data)) }); }
    if (k === 'favBuiltins') fav = await db.get('kv', k);
  }
  const chunks: Uint8Array[] = [];
  const done = new Promise<void>((res, rej) => {
    const zip = new Zip((err, dat, final) => { if (err) return rej(err); chunks.push(dat); if (final) res(); });
    (async () => {
      const add = (name: string, data: Uint8Array) => { const f = new ZipPassThrough(name); zip.add(f); f.push(data, true); };
      add('catalog.json', strToU8(JSON.stringify({ format: FORMAT, version: 1, created: new Date().toISOString(), photos, albums, presets, luts, favBuiltins: fav })));
      let i = 0;
      for (const p of photos) {
        const blob = await db.get<Blob>('files', p.id);
        if (blob) {
          const f = new ZipPassThrough('files/' + p.id); zip.add(f);
          const rd = blob.stream().getReader();
          for (;;) { const { value, done: d } = await rd.read(); if (d) break; f.push(value, false); }
          f.push(new Uint8Array(0), true);
        }
        const t = await db.get<Blob>('thumbs', p.id);
        if (t) add('thumbs/' + p.id, new Uint8Array(await t.arrayBuffer()));
        progress?.(++i / Math.max(1, photos.length));
      }
      zip.end();
    })().catch(rej);
  });
  await done;
  const d = new Date().toISOString().slice(0, 10);
  return new File(chunks as BlobPart[], `Проявка-резервна-копія-${d}.zip`, { type: 'application/zip' });
}

export async function backupCatalog(_app: AppLike) {
  sheet('Резервна копія', (b, close) => {
    const bar = h('div', { class: 'progress' }, h('div'));
    const st = h('div', { class: 'report' }, 'Готуємо файл…');
    b.append(h('p', { class: 'report' }, 'Один файл з усіма фото, правками, альбомами й пресетами. Збережіть його у «Файли» або на комп’ютер.'), bar, st);
    void buildBackup((f) => { (bar.firstChild as HTMLElement).style.width = f * 100 + '%'; }).then((file) => {
      st.textContent = `Готово: ${fmtBytes(file.size)}`;
      b.append(h('div', { class: 'acts' }, h('button', { class: 'txtbtn', onclick: close }, 'Закрити'),
        h('button', { class: 'txtbtn primary', 'data-testid': 'share-backup', onclick: async () => { const r = await shareFile(file); if (r !== 'cancelled') close(); } }, 'Зберегти файл')));
    }).catch((e) => { st.textContent = 'Помилка: ' + (e as Error | null)?.message; });
  });
}

export async function readBackup(file: Blob): Promise<{ catalog: any; files: Map<string, Blob>; thumbs: Map<string, Blob> }> {
  const files = new Map<string, Blob>(), thumbs = new Map<string, Blob>();
  let catalog: any = null;
  const uz = new Unzip(); uz.register(UnzipInflate);
  const pending: Promise<void>[] = [];
  uz.onfile = (f) => {
    const parts: Uint8Array[] = [];
    pending.push(new Promise((res, rej) => {
      f.ondata = (err, dat, final) => {
        if (err) return rej(err);
        parts.push(dat);
        if (final) {
          if (f.name === 'catalog.json') { const all = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; } catalog = JSON.parse(strFromU8(all)); }
          else if (f.name.startsWith('files/')) files.set(f.name.slice(6), new Blob(parts as BlobPart[]));
          else if (f.name.startsWith('thumbs/')) thumbs.set(f.name.slice(7), new Blob(parts as BlobPart[], { type: 'image/jpeg' }));
          res();
        }
      };
      f.start();
    }));
  };
  const rd = file.stream().getReader();
  for (;;) { const { value, done } = await rd.read(); if (done) { uz.push(new Uint8Array(0), true); break; } uz.push(value, false); }
  await Promise.all(pending);
  if (!catalog || catalog.format !== FORMAT) throw new Error('це не резервна копія Проявки');
  return { catalog, files, thumbs };
}

export async function restoreCatalog(app: AppLike) {
  const [file] = await pickFiles(null, false);
  if (!file) return;
  if (!(await confirmSheet('Відновити каталог?', 'Фото й пресети з копії буде додано до бібліотеки (однакові записи буде замінено).', 'Відновити'))) return;
  toast('Відновлення…', false, 120000);
  try {
    const { catalog, files, thumbs } = await readBackup(file);
    let n = 0;
    for (const p of catalog.photos as Photo[]) {
      const blob = files.get(p.id);
      if (!blob) continue;
      await db.put('files', p.id, new Blob([blob], { type: p.type || 'image/jpeg' }));
      await db.put('photos', p.id, p);
      const t = thumbs.get(p.id); if (t) await db.put('thumbs', p.id, t);
      n++;
    }
    for (const a of catalog.albums ?? []) await db.put('albums', a.id, a);
    for (const pr of catalog.presets ?? []) await db.put('presets', pr.id, pr);
    for (const l of catalog.luts ?? []) await db.put('kv', 'lut:' + l.id, { id: l.id, name: l.name, n: l.n, data: b64ToF32(l.data) });
    if (catalog.favBuiltins) await db.put('kv', 'favBuiltins', catalog.favBuiltins);
    invalidatePresetCache();
    await app.reload(); app.showLibrary();
    toast(`Відновлено фото: ${n}, пресетів: ${(catalog.presets ?? []).length}`);
  } catch (e) {
    console.error(e); toast('Не вдалося відновити: ' + (e as Error | null)?.message, true, 6000);
  }
}
