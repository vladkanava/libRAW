// Аркуш експорту: спершу готуємо файл, потім кнопка «Зберегти у Фото» викликає share одразу.
import { h, sheet, shareFile, toast, fmtBytes } from './dom';
import type { Editor } from './editor';
import { exportImage, exportDims, type ExportOpts } from '../io/export';
import { prepareAI } from './ai';

const KEY = 'proyavka.export';
export function loadExportOpts(): ExportOpts {
  const d: ExportOpts = { format: 'jpeg', quality: 92, longEdge: null, meta: 'all', space: 'p3', outputSharpen: 0, watermark: null };
  try { return { ...d, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return d; }
}
function saveExportOpts(o: ExportOpts) { localStorage.setItem(KEY, JSON.stringify(o)); }

export function exportOptionsForm(o: ExportOpts, dims: (le: number | null) => [number, number], onChange: () => void): HTMLElement {
  const wrap = h('div');
  const seg = <T extends string | number | null>(label: string, items: [T, string][], get: () => T, set: (v: T) => void) => {
    const s = h('div', { class: 'seg' });
    const draw = () => { s.innerHTML = ''; for (const [v, l] of items) s.append(h('button', { class: get() === v ? 'on' : '', onclick: () => { set(v); draw(); onChange(); render(); } }, l)); };
    draw();
    return h('div', { class: 'row' }, h('span', { style: 'min-width:92px;color:var(--tx2)' }, label), s);
  };
  const q = h('input', { type: 'range', min: 40, max: 100, value: o.quality, style: 'flex:1', 'aria-label': 'Якість' }) as HTMLInputElement;
  const qv = h('span', { style: 'min-width:36px;text-align:right' }, String(o.quality));
  q.addEventListener('input', () => { o.quality = +q.value; qv.textContent = q.value; onChange(); });
  const qRow = h('div', { class: 'row' }, h('span', { style: 'min-width:92px;color:var(--tx2)' }, 'Якість'), q, qv);
  const sizeInfo = h('div', { class: 'report' });
  const wmText = h('input', { value: o.watermark?.text ?? '', placeholder: 'Текст водяного знака', style: 'flex:1' }) as HTMLInputElement;
  wmText.addEventListener('input', () => { o.watermark = wmText.value ? { text: wmText.value, size: o.watermark?.size ?? 30, opacity: o.watermark?.opacity ?? 70, pos: o.watermark?.pos ?? 'br' } : null; onChange(); render(); });
  const wm = () => o.watermark ?? { text: '', size: 30, opacity: 70, pos: 'br' };
  const wmOpts = h('div', null,
    seg('Позиція', [['tl', '↖'], ['tr', '↗'], ['c', 'Центр'], ['bl', '↙'], ['br', '↘']], () => wm().pos, (v) => { if (o.watermark) o.watermark.pos = v; }),
    seg('Розмір знака', [[15, 'Малий'], [30, 'Середній'], [60, 'Великий']], () => wm().size, (v) => { if (o.watermark) o.watermark.size = v; }),
    seg('Прозорість', [[40, '40 %'], [70, '70 %'], [100, '100 %']], () => wm().opacity, (v) => { if (o.watermark) o.watermark.opacity = v; }));
  const render = () => { wmOpts.classList.toggle('hidden', !o.watermark); qRow.classList.toggle('hidden', o.format !== 'jpeg'); const [w, hh] = dims(o.longEdge); sizeInfo.textContent = `Розмір: ${w} × ${hh} px (${((w * hh) / 1e6).toFixed(1)} Мп)`; };
  wrap.append(
    seg('Формат', [['jpeg', 'JPEG'], ['png', 'PNG'], ['tiff', 'TIFF']], () => o.format, (v) => (o.format = v)),
    qRow,
    seg('Розмір', [[null, 'Оригінал'], [4096, '4096'], [2048, '2048'], [1080, '1080']], () => o.longEdge, (v) => (o.longEdge = v)),
    seg('Метадані', [['all', 'Усі'], ['nogps', 'Без геоданих'], ['none', 'Немає']], () => o.meta, (v) => (o.meta = v)),
    seg('Колір', [['p3', 'Display P3'], ['srgb', 'sRGB']], () => o.space, (v) => (o.space = v)),
    seg('Різкість виводу', [[0, 'Немає'], [0.25, 'Слабка'], [0.5, 'Середня'], [0.9, 'Сильна']], () => o.outputSharpen, (v) => (o.outputSharpen = v)),
    h('div', { class: 'row' }, h('span', { style: 'min-width:92px;color:var(--tx2)' }, 'Водяний знак'), wmText),
    wmOpts,
    sizeInfo,
  );
  render();
  return wrap;
}

export function openExportSheet(ed: Editor) {
  const o = loadExportOpts();
  sheet('Експорт', (b, close) => {
    const form = exportOptionsForm(o, (le) => exportDims(ed.recipe, ed.ren!, le), () => saveExportOpts(o));
    const bar = h('div', { class: 'progress hidden' }, h('div'));
    const status = h('div', { class: 'report' });
    const prep = h('button', { class: 'txtbtn primary' }, 'Підготувати файл');
    const acts = h('div', { class: 'acts' }, h('button', { class: 'txtbtn', onclick: close }, 'Закрити'), prep);
    prep.addEventListener('click', async () => {
      prep.disabled = true; bar.classList.remove('hidden'); form.style.pointerEvents = 'none'; form.style.opacity = '.5';
      try {
        ed.flushSave();
        await prepareAI(ed.ren!, ed.recipe); // AI-маски й карта глибини мають бути готові
        const file = await exportImage(ed.ren!, ed.recipe, ed.blob, ed.photo.name, ed.photo.meta, o, (f, st) => { (bar.firstChild as HTMLElement).style.width = f * 100 + '%'; status.textContent = st + '…'; });
        status.textContent = `Готово: ${file.name}, ${fmtBytes(file.size)}`;
        const save = h('button', { class: 'txtbtn primary', 'data-testid': 'save-photos' }, 'Зберегти у Фото');
        save.addEventListener('click', async () => {
          const r = await shareFile(file); // викликається одразу в межах дотику
          if (r === 'shared') { toast('Готово'); close(); }
          else if (r === 'downloaded') { toast('Файл завантажено'); }
        });
        prep.replaceWith(save);
        ed.requestRender();
      } catch (e) {
        console.error(e);
        status.textContent = 'Не вдалося експортувати: ' + ((e as Error | null)?.message || e) + '. Спробуйте менший розмір.';
        prep.disabled = false; form.style.pointerEvents = ''; form.style.opacity = '';
        ed.requestRender();
      }
    });
    b.append(form, bar, status, acts);
  });
}
