// Сховище пресетів і LUT.
import { db } from './db';
import { BUILTIN_PRESETS, type Preset, type LutData } from '../core/presets';
import type { Recipe } from '../core/recipe';
import type { Renderer } from '../gl/renderer';

const lutCache = new Map<string, LutData>();
let userCache: Preset[] | null = null;
let favBuiltins: Set<string> | null = null;

export async function userPresets(): Promise<Preset[]> {
  if (!userCache) userCache = (await db.all<Preset>('presets')) ?? [];
  return userCache;
}
export async function allPresets(): Promise<Preset[]> {
  if (!favBuiltins) favBuiltins = new Set(((await db.get<string[]>('kv', 'favBuiltins')) ?? []));
  const b = BUILTIN_PRESETS.map((p) => ({ ...p, favorite: favBuiltins!.has(p.id) }));
  return [...(await userPresets()).slice().sort((a, b) => a.name.localeCompare(b.name, 'uk')), ...b];
}
export async function savePreset(p: Preset) {
  if (p.builtin) {
    favBuiltins = favBuiltins ?? new Set();
    if (p.favorite) favBuiltins.add(p.id); else favBuiltins.delete(p.id);
    await db.put('kv', 'favBuiltins', [...favBuiltins]);
    return;
  }
  p.updated = Date.now();
  await db.put('presets', p.id, JSON.parse(JSON.stringify(p)));
  const l = await userPresets(); const i = l.findIndex((x) => x.id === p.id);
  if (i >= 0) l[i] = p; else l.push(p);
}
export async function deletePreset(p: Preset) {
  await db.del('presets', p.id);
  const l = await userPresets(); const i = l.findIndex((x) => x.id === p.id); if (i >= 0) l.splice(i, 1);
}
export async function saveLut(l: LutData) { lutCache.set(l.id, l); await db.put('kv', 'lut:' + l.id, { id: l.id, name: l.name, n: l.n, data: l.data }); }
export async function getLut(id: string): Promise<LutData | null> {
  const c = lutCache.get(id); if (c) return c;
  const l = await db.get<LutData>('kv', 'lut:' + id);
  if (l) { const d = { ...l, data: l.data instanceof Float32Array ? l.data : new Float32Array(l.data as unknown as ArrayBuffer) }; lutCache.set(id, d); return d; }
  return null;
}
export async function lutsFor(presets: Preset[]): Promise<Map<string, LutData>> {
  const m = new Map<string, LutData>();
  for (const p of presets) if (p.data.lut) { const l = await getLut(p.data.lut.id); if (l) m.set(l.id, l); }
  return m;
}
/** Завантажити LUT рецепта в рендерер (якщо потрібно). Повертає true, якщо щось змінилось. */
export async function ensureLut(ren: Renderer, r: Recipe): Promise<boolean> {
  if (!r.lut) return false;
  if (ren.lutKey === r.lut.id) return false;
  const l = await getLut(r.lut.id);
  if (!l) return false;
  ren.setLut3D('lut', l.id, l.n, l.data);
  return true;
}
/** Синхронна версія з кешу (для мініатюр). */
export function ensureLutSync(ren: Renderer, r: Recipe) {
  if (!r.lut || ren.lutKey === r.lut.id) return;
  const l = lutCache.get(r.lut.id);
  if (l) ren.setLut3D('lut', l.id, l.n, l.data);
}
export function invalidatePresetCache() { userCache = null; }
