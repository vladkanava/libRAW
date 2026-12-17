// Неруйнівний рецепт правок. Усі розміри й координати — відносні до кадру,
// тож рецепт однаково працює на фото будь-якого розміру та орієнтації.

export type Pt = [number, number];

export interface HSL8 { h: number[]; s: number[]; l: number[] }
export interface Wheel { h: number; s: number; l: number }

export interface LocalAdj {
  exposure: number; contrast: number; highlights: number; shadows: number;
  whites: number; blacks: number; temp: number; tint: number; hue: number;
  saturation: number; texture: number; clarity: number; dehaze: number;
  sharpness: number; noise: number; curve: Pt[];
}

export type MaskMode = 'add' | 'sub' | 'int';
export interface BrushDab { x: number; y: number; r: number; f: number; flow: number; dens: number; erase: boolean; auto: boolean; c?: [number, number, number] }
export interface MaskCompBase { id: string; mode: MaskMode; invert: boolean }
export interface BrushComp extends MaskCompBase { type: 'brush'; dabs: BrushDab[] }
export interface LinearComp extends MaskCompBase { type: 'linear'; x0: number; y0: number; x1: number; y1: number }
export interface RadialComp extends MaskCompBase { type: 'radial'; cx: number; cy: number; rx: number; ry: number; angle: number; feather: number }
export interface ColorComp extends MaskCompBase { type: 'color'; samples: [number, number, number][]; range: number }
export interface LumaComp extends MaskCompBase { type: 'luma'; lo: number; hi: number; feather: number }
export interface AIComp extends MaskCompBase { type: 'ai'; target: AITarget }
export interface DepthComp extends MaskCompBase { type: 'depth'; lo: number; hi: number; feather: number }
export type AITarget = 'subject' | 'background' | 'sky' | 'person' | 'skin' | 'hair' | 'clothes';
export type MaskComp = BrushComp | LinearComp | RadialComp | ColorComp | LumaComp | AIComp | DepthComp;

export interface Mask { id: string; name: string; amount: number; invert: boolean; comps: MaskComp[]; adj: LocalAdj }

/** Пляма відновлення. Без pts — коло з центром (x, y) (старий формат); з pts — мазок пензля: ламана [x0,y0,x1,y1,…]
 *  у q-кадрі, r — радіус пензля. Джерело — той самий мазок, зсунутий на (sx − x, sy − y). */
export interface HealSpot { id: string; mode: 'heal' | 'clone' | 'remove'; x: number; y: number; sx: number; sy: number; r: number; feather: number; opacity: number; pts?: number[] }

export interface PointColorEntry { L: number; C: number; h: number; hueShift: number; satShift: number; lumShift: number; range: number }

export interface Recipe {
  v: 1;
  // Світло
  exposure: number; contrast: number; highlights: number; shadows: number; whites: number; blacks: number;
  // Криві
  curve: { rgb: Pt[]; r: Pt[]; g: Pt[]; b: Pt[] };
  pcurve: { highlights: number; lights: number; darks: number; shadows: number; s1: number; s2: number; s3: number };
  // Колір
  temp: number; tint: number; vibrance: number; saturation: number;
  bw: boolean; bwMix: number[];
  hsl: HSL8;
  grade: { shadows: Wheel; midtones: Wheel; highlights: Wheel; global: Wheel; blending: number; balance: number };
  pointColor: PointColorEntry[];
  // Ефекти
  texture: number; clarity: number; dehaze: number;
  vignette: { amount: number; midpoint: number; roundness: number; feather: number; highlights: number };
  grain: { amount: number; size: number; roughness: number };
  // Деталі
  sharpen: { amount: number; radius: number; detail: number; masking: number };
  nr: { luma: number; lumaDetail: number; lumaContrast: number; color: number; colorDetail: number; colorSmooth: number };
  // Кадрування / геометрія
  crop: { cx: number; cy: number; cw: number; ch: number; angle: number; aspect: string };
  orient: { rot: number; flipH: boolean; flipV: boolean };
  geometry: { vertical: number; horizontal: number; rotate: number; aspect: number; scale: number; offsetX: number; offsetY: number };
  optics: { distortion: number; vignette: number; vignetteMid: number; ca: number; defringePurple: number; defringeGreen: number };
  // Калібрування / профіль / LUT
  calibration: { shadowTint: number; redHue: number; redSat: number; greenHue: number; greenSat: number; blueHue: number; blueSat: number };
  profile: { id: string; amount: number };
  lut: { id: string; name: string; amount: number } | null;
  // Локальні
  masks: Mask[];
  heal: HealSpot[];
  // Карта глибини: сила 0–100, фокус і глибина різкості 0–100 (0 — найближче)
  lensBlur: { amount: number; focus: number; range: number };
  /** Режим автовирівнювання й напрямні (x0,y0,x1,y1 у частках кадру до виправлення). */
  upright: { mode: string; guides: number[][] };
  // Вихідна різкість (застосовується лише при експорті)
}

export const HSL_NAMES = ['Червоний', 'Помаранчевий', 'Жовтий', 'Зелений', 'Бірюзовий', 'Синій', 'Фіолетовий', 'Пурпуровий'];
export const HSL_COLORS = ['#d33', '#e83', '#dc3', '#4b4', '#3bb', '#36d', '#84d', '#d4b'];

export const identityCurve = (): Pt[] => [[0, 0], [1, 1]];

export function defaultLocal(): LocalAdj {
  return { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temp: 0, tint: 0, hue: 0,
    saturation: 0, texture: 0, clarity: 0, dehaze: 0, sharpness: 0, noise: 0, curve: identityCurve() };
}

const wheel = (): Wheel => ({ h: 0, s: 0, l: 0 });

export function defaultRecipe(): Recipe {
  return {
    v: 1,
    exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
    curve: { rgb: identityCurve(), r: identityCurve(), g: identityCurve(), b: identityCurve() },
    pcurve: { highlights: 0, lights: 0, darks: 0, shadows: 0, s1: 0.25, s2: 0.5, s3: 0.75 },
    temp: 0, tint: 0, vibrance: 0, saturation: 0,
    bw: false, bwMix: [0, 0, 0, 0, 0, 0, 0, 0],
    hsl: { h: [0, 0, 0, 0, 0, 0, 0, 0], s: [0, 0, 0, 0, 0, 0, 0, 0], l: [0, 0, 0, 0, 0, 0, 0, 0] },
    grade: { shadows: wheel(), midtones: wheel(), highlights: wheel(), global: wheel(), blending: 50, balance: 0 },
    pointColor: [],
    texture: 0, clarity: 0, dehaze: 0,
    vignette: { amount: 0, midpoint: 50, roundness: 0, feather: 50, highlights: 0 },
    grain: { amount: 0, size: 25, roughness: 50 },
    sharpen: { amount: 0, radius: 1, detail: 25, masking: 0 },
    nr: { luma: 0, lumaDetail: 50, lumaContrast: 0, color: 0, colorDetail: 50, colorSmooth: 50 },
    crop: { cx: 0.5, cy: 0.5, cw: 1, ch: 1, angle: 0, aspect: 'free' },
    orient: { rot: 0, flipH: false, flipV: false },
    geometry: { vertical: 0, horizontal: 0, rotate: 0, aspect: 0, scale: 100, offsetX: 0, offsetY: 0 },
    optics: { distortion: 0, vignette: 0, vignetteMid: 50, ca: 0, defringePurple: 0, defringeGreen: 0 },
    calibration: { shadowTint: 0, redHue: 0, redSat: 0, greenHue: 0, greenSat: 0, blueHue: 0, blueSat: 0 },
    profile: { id: 'standard', amount: 100 },
    lut: null,
    masks: [],
    heal: [],
    lensBlur: { amount: 0, focus: 20, range: 20 },
    upright: { mode: 'off', guides: [] },
  };
}

export function cloneRecipe(r: Recipe): Recipe {
  return JSON.parse(JSON.stringify(r));
}

/** Доповнює рецепт відсутніми полями (сумісність зі старими версіями / імпортом). */
export function normalizeRecipe(r: Partial<Recipe> | null | undefined): Recipe {
  const d = defaultRecipe() as unknown as Record<string, unknown>;
  const src = (r ?? {}) as Record<string, unknown>;
  const merge = (def: unknown, val: unknown): unknown => {
    if (val === undefined || val === null) return def === null ? null : clone(def);
    if (Array.isArray(def)) return Array.isArray(val) ? clone(val) : clone(def);
    if (def && typeof def === 'object') {
      if (typeof val !== 'object') return clone(def);
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(def as object)) o[k] = merge((def as Record<string, unknown>)[k], (val as Record<string, unknown>)[k]);
      return o;
    }
    if (def === null) return clone(val);
    if (typeof def === 'number') return typeof val === 'number' && isFinite(val) ? val : def;
    if (typeof def === typeof val) return val;
    return def;
  };
  const out = merge(d, src) as Recipe;
  if (out.lensBlur.focus === 0.2 && out.lensBlur.range === 0.2) { out.lensBlur.focus = 20; out.lensBlur.range = 20; } // старий формат 0..1
  // плями відновлення: відкинути пошкоджені, мазки — парна кількість чисел, не більше 16 точок
  out.heal = (Array.isArray(out.heal) ? out.heal : []).filter((h) => h && [h.x, h.y, h.sx, h.sy, h.r].every((v) => typeof v === 'number' && isFinite(v)) && h.r > 0).map((h) => {
    const sp: HealSpot = { id: String(h.id ?? Math.random().toString(36).slice(2)), mode: h.mode === 'clone' || h.mode === 'heal' ? h.mode : 'remove', x: h.x, y: h.y, sx: h.sx, sy: h.sy, r: h.r,
      feather: typeof h.feather === 'number' ? h.feather : 40, opacity: typeof h.opacity === 'number' ? h.opacity : 100 };
    if (Array.isArray(h.pts)) { const p = h.pts.filter((v) => typeof v === 'number' && isFinite(v)).slice(0, 32); if (p.length >= 4 && p.length % 2 === 0) sp.pts = p; }
    return sp;
  });
  out.v = 1;
  return out;
}

function clone<T>(x: T): T { return x === undefined ? x : JSON.parse(JSON.stringify(x)); }

export function isDefault(r: Recipe): boolean {
  return JSON.stringify(r) === JSON.stringify(defaultRecipe());
}

// ---- Групи налаштувань (для пресетів і копіювання) ----
export type GroupId = 'light' | 'curves' | 'wb' | 'color' | 'mixer' | 'bw' | 'grading' | 'pointColor' | 'effects'
  | 'vignette' | 'grain' | 'sharpen' | 'nr' | 'calibration' | 'profile' | 'lut' | 'masks' | 'optics' | 'crop' | 'geometry' | 'heal' | 'lensBlur';

export const GROUPS: { id: GroupId; label: string; keys: string[]; defaultOn: boolean }[] = [
  { id: 'light', label: 'Світло', keys: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'], defaultOn: true },
  { id: 'curves', label: 'Криві', keys: ['curve', 'pcurve'], defaultOn: true },
  { id: 'wb', label: 'Баланс білого', keys: ['temp', 'tint'], defaultOn: true },
  { id: 'color', label: 'Вібрація й насиченість', keys: ['vibrance', 'saturation'], defaultOn: true },
  { id: 'mixer', label: 'Мікшер кольорів', keys: ['hsl'], defaultOn: true },
  { id: 'bw', label: 'Ч/б і міксер', keys: ['bw', 'bwMix'], defaultOn: true },
  { id: 'grading', label: 'Колірна градація', keys: ['grade'], defaultOn: true },
  { id: 'pointColor', label: 'Точковий колір', keys: ['pointColor'], defaultOn: true },
  { id: 'effects', label: 'Текстура, чіткість, серпанок', keys: ['texture', 'clarity', 'dehaze'], defaultOn: true },
  { id: 'vignette', label: 'Віньєтка', keys: ['vignette'], defaultOn: true },
  { id: 'grain', label: 'Зерно', keys: ['grain'], defaultOn: true },
  { id: 'sharpen', label: 'Різкість', keys: ['sharpen'], defaultOn: true },
  { id: 'nr', label: 'Шумозаглушення', keys: ['nr'], defaultOn: true },
  { id: 'calibration', label: 'Калібрування', keys: ['calibration'], defaultOn: true },
  { id: 'profile', label: 'Профіль', keys: ['profile'], defaultOn: true },
  { id: 'lut', label: 'LUT', keys: ['lut'], defaultOn: true },
  { id: 'masks', label: 'Маски', keys: ['masks'], defaultOn: true },
  { id: 'optics', label: 'Оптика', keys: ['optics'], defaultOn: true },
  { id: 'lensBlur', label: 'Розмиття за глибиною', keys: ['lensBlur'], defaultOn: true },
  { id: 'crop', label: 'Кадрування й поворот', keys: ['crop', 'orient'], defaultOn: false },
  { id: 'geometry', label: 'Геометрія', keys: ['geometry', 'upright'], defaultOn: false },
  { id: 'heal', label: 'Відновлення ділянок', keys: ['heal'], defaultOn: false },
];

export function defaultGroupSelection(): Record<GroupId, boolean> {
  const o = {} as Record<GroupId, boolean>;
  for (const g of GROUPS) o[g.id] = g.defaultOn;
  return o;
}

/** Частковий рецепт лише з вибраних груп. */
export function pickGroups(r: Recipe, sel: Partial<Record<GroupId, boolean>>): Partial<Recipe> {
  const out: Record<string, unknown> = {};
  for (const g of GROUPS) {
    if (!sel[g.id]) continue;
    for (const k of g.keys) out[k] = clone((r as unknown as Record<string, unknown>)[k]);
  }
  return out as Partial<Recipe>;
}

/** Групи, присутні у частковому рецепті. */
export function groupsIn(p: Partial<Recipe>): GroupId[] {
  return GROUPS.filter((g) => g.keys.some((k) => k in p)).map((g) => g.id);
}

let idc = 0;
export const uid = () => Date.now().toString(36) + (idc++).toString(36) + Math.random().toString(36).slice(2, 6);

// ---- Змішування пресета з силою 0..2 ----

/** Ресемплінг кривої у N точок (для інтерполяції сили). */
export function resampleCurve(pts: Pt[], n = 9, evalFn?: (x: number) => number): Pt[] {
  const f = evalFn ?? ((x: number) => linearEval(pts, x));
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) { const x = i / (n - 1); out.push([x, f(x)]); }
  return out;
}

function linearEval(pts: Pt[], x: number): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1]; const [x1, y1] = pts[i];
      return x1 === x0 ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}

function isCurve(v: unknown): v is Pt[] {
  return Array.isArray(v) && v.length >= 2 && v.every((p) => Array.isArray(p) && p.length === 2 && typeof p[0] === 'number');
}

/**
 * Застосовує частковий рецепт (пресет) до базового із силою amount (0..2).
 * Числа: base + amount·(preset − base). Криві: інтерполяція значень у вузлах.
 * Булеві/рядки/маски: беруться з пресета при amount > 0.
 */
export function applyPartial(base: Recipe, partial: Partial<Recipe>, amount = 1, curveEval?: (pts: Pt[], x: number) => number): Recipe {
  const out = cloneRecipe(base) as unknown as Record<string, unknown>;
  const blend = (b: unknown, p: unknown, key: string): unknown => {
    if (typeof p === 'number' && typeof b === 'number') {
      const v = b + amount * (p - b);
      return clampKey(key, v);
    }
    if (isCurve(p) && isCurve(b)) {
      if (amount === 1) return clone(p);
      const ev = (pts: Pt[], x: number) => (curveEval ? curveEval(pts, x) : linearEval(pts, x));
      const n = 17; const res: Pt[] = [];
      for (let i = 0; i < n; i++) {
        const x = i / (n - 1);
        const y = ev(b, x) + amount * (ev(p, x) - ev(b, x));
        res.push([x, Math.min(1, Math.max(0, y))]);
      }
      return res;
    }
    if (Array.isArray(p) && Array.isArray(b) && p.length === b.length && p.every((x) => typeof x === 'number')) {
      return p.map((x, i) => blend(b[i], x, key));
    }
    if (p && typeof p === 'object' && !Array.isArray(p) && b && typeof b === 'object' && !Array.isArray(b)) {
      const o: Record<string, unknown> = { ...(b as Record<string, unknown>) };
      for (const k of Object.keys(p as object)) o[k] = blend((b as Record<string, unknown>)[k], (p as Record<string, unknown>)[k], k);
      return o;
    }
    if (key === 'masks' && Array.isArray(p)) {
      // маски масштабуються за силою через amount маски
      return (p as Mask[]).map((m) => ({ ...clone(m), id: uid(), amount: Math.min(200, Math.max(0, m.amount * amount)) }));
    }
    return amount > 0 ? clone(p) : clone(b);
  };
  for (const k of Object.keys(partial)) {
    out[k] = blend(out[k], (partial as Record<string, unknown>)[k], k);
  }
  return normalizeRecipe(out as unknown as Recipe);
}

// Межі параметрів для обмеження під час екстраполяції (сила > 100 %).
const LIMITS: Record<string, [number, number]> = {
  exposure: [-5, 5], scale: [50, 150], radius: [0.5, 3], s1: [0.05, 0.95], s2: [0.1, 0.9], s3: [0.15, 0.95],
  amount: [-100, 200], midpoint: [0, 100], feather: [0, 100], size: [0, 100], roughness: [0, 100], detail: [0, 100], masking: [0, 100],
  luma: [0, 100], lumaDetail: [0, 100], lumaContrast: [0, 100], color: [0, 100], colorDetail: [0, 100], colorSmooth: [0, 100],
  blending: [0, 100], h: [0, 360], s: [-100, 100], cx: [0, 1], cy: [0, 1], cw: [0.02, 1], ch: [0.02, 1], angle: [-45, 45],
};
function clampKey(key: string, v: number): number {
  const l = LIMITS[key] ?? [-100, 100];
  return Math.min(l[1], Math.max(l[0], v));
}
