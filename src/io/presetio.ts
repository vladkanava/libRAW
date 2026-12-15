// Імпорт/експорт пресетів: .xmp, .dng, JPEG (crs:), .cube, .zip, власний формат.
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { parseXmp, findXmp, type ImportReport } from './xmp';
import { parseCube, f32ToB64, b64ToF32 } from './cube';
import type { Preset, LutData } from '../core/presets';
import { GROUPS, groupsIn, normalizeRecipe, uid, type Recipe } from '../core/recipe';

export interface ImportedItem { preset: Preset; lut?: LutData; report: ImportReport }
export interface ImportResult { items: ImportedItem[]; errors: { file: string; error: string }[] }

export const FORMAT = 'proyavka-presets';

function mkPreset(name: string, folder: string, data: Partial<Recipe>): Preset {
  const now = Date.now();
  // прибрати невідомі ключі, нормалізувати вкладені групи
  const full = normalizeRecipe(data as Recipe) as unknown as Record<string, unknown>;
  const clean: Record<string, unknown> = {};
  for (const k of Object.keys(data)) if (k in full) clean[k] = full[k];
  return { id: uid(), name, folder, favorite: false, created: now, updated: now, data: clean as Partial<Recipe>, groups: groupsIn(clean as Partial<Recipe>) };
}

const ext = (n: string) => (n.match(/\.([^.]+)$/)?.[1] ?? '').toLowerCase();
const base = (n: string) => n.replace(/^.*\//, '').replace(/\.[^.]+$/, '');

async function importOne(name: string, bytes: Uint8Array, out: ImportResult, folder: string) {
  const e = ext(name);
  try {
    if (e === 'zip') {
      const files = unzipSync(bytes);
      const entries = Object.entries(files).filter(([n]) => !n.startsWith('__MACOSX') && !n.endsWith('/') && !/(^|\/)\./.test(n));
      if (!entries.length) throw new Error('архів порожній');
      for (const [n, b] of entries) await importOne(n, b, out, folder === 'Імпорт' ? base(name) : folder);
      return;
    }
    if (e === 'cube') {
      const c = parseCube(new TextDecoder().decode(bytes));
      const id = 'lut-' + uid();
      const nm = c.title || base(name);
      const lut: LutData = { id, name: nm, n: c.n, data: c.data };
      const preset = mkPreset(nm, folder, { lut: { id, name: nm, amount: 100 } });
      out.items.push({ preset, lut, report: { name: nm, applied: [`LUT ${c.n}×${c.n}×${c.n}`, ...c.notes.filter((x) => x.includes('перетворено'))], unsupported: c.notes.filter((x) => !x.includes('перетворено')), ignored: [] } });
      return;
    }
    if (e === 'json' || e === 'prvk') {
      const j = JSON.parse(new TextDecoder().decode(bytes));
      if (j?.format !== FORMAT || !Array.isArray(j.presets)) throw new Error('це не файл пресетів Проявки');
      for (const p of j.presets) {
        const lut: LutData | undefined = p.lut ? { id: p.lut.id, name: p.lut.name, n: p.lut.n, data: b64ToF32(p.lut.data) } : undefined;
        const preset = mkPreset(String(p.name ?? 'Без назви'), String(p.folder ?? folder), p.data ?? {});
        preset.favorite = !!p.favorite;
        if (lut && preset.data.lut) preset.data.lut.id = lut.id;
        out.items.push({ preset, lut, report: { name: preset.name, applied: preset.groups.map((g) => 'Група: ' + (GROUPS.find((x) => x.id === g)?.label ?? g)), unsupported: [], ignored: [] } });
      }
      return;
    }
    // xmp / dng / jpeg / інше з XMP усередині
    const xml = e === 'xmp' || e === 'lrtemplate' ? new TextDecoder().decode(bytes) : findXmp(bytes);
    if (!xml) throw new Error(e === 'dng' ? 'у DNG немає XMP з налаштуваннями' : e === 'jpg' || e === 'jpeg' ? 'у JPEG немає налаштувань crs:' : 'не знайдено налаштувань');
    const r = parseXmp(xml, base(name));
    if (!Object.keys(r.data).length) throw new Error('у файлі немає підтримуваних налаштувань' + (r.report.unsupported.length ? ` (непідтримувані: ${r.report.unsupported.join(', ')})` : ''));
    const preset = mkPreset(r.name, folder, r.data);
    out.items.push({ preset, report: r.report });
  } catch (err) {
    out.errors.push({ file: name, error: (err as Error).message || String(err) });
  }
}

export async function importPresetFiles(files: { name: string; bytes: Uint8Array }[], folder = 'Імпорт'): Promise<ImportResult> {
  const out: ImportResult = { items: [], errors: [] };
  for (const f of files) await importOne(f.name, f.bytes, out, folder);
  return out;
}

export function exportPresetsJson(presets: Preset[], luts: Map<string, LutData>): string {
  return JSON.stringify({
    format: FORMAT, version: 1, exported: new Date().toISOString(),
    presets: presets.map((p) => {
      const l = p.data.lut ? luts.get(p.data.lut.id) : undefined;
      return { name: p.name, folder: p.folder, favorite: p.favorite, groups: p.groups, data: p.data, lut: l ? { id: l.id, name: l.name, n: l.n, data: f32ToB64(l.data) } : undefined };
    }),
  });
}

export function zipFiles(files: Record<string, string | Uint8Array>): Uint8Array {
  const o: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(files)) o[k] = typeof v === 'string' ? strToU8(v) : v;
  return zipSync(o);
}
