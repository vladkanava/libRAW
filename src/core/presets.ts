// Пресети: тип, вбудовані (власні, ≥20), утиліти.
import type { Recipe, GroupId, Pt } from './recipe';
import { groupsIn } from './recipe';

export interface Preset {
  id: string; name: string; folder: string; favorite: boolean;
  created: number; updated: number; builtin?: boolean;
  data: Partial<Recipe>; // лише вибрані групи
  groups: GroupId[];
}

export interface LutData { id: string; name: string; n: number; data: Float32Array }

const c = (pts: [number, number][]): Pt[] => pts.map(([x, y]) => [x / 255, y / 255]);
const flat = (): Pt[] => [[0, 0], [1, 1]];
const curves = (rgb: Pt[], r: Pt[] = flat(), g: Pt[] = flat(), b: Pt[] = flat()) => ({ rgb, r, g, b });
const w = (h: number, s: number, l = 0) => ({ h, s, l });
const z = () => w(0, 0, 0);
const grade = (sh = z(), mid = z(), hi = z(), gl = z(), blending = 50, balance = 0) => ({ shadows: sh, midtones: mid, highlights: hi, global: gl, blending, balance });
const hsl = (h: number[], s: number[], l: number[]) => ({ h, s, l });
const Z8 = [0, 0, 0, 0, 0, 0, 0, 0];

type B = Omit<Preset, 'id' | 'created' | 'updated' | 'favorite' | 'groups' | 'builtin'>;
const RAW: B[] = [
  // Базові
  { name: 'Чистий', folder: 'Базові', data: { contrast: 8, highlights: -20, shadows: 15, whites: 8, blacks: -6, vibrance: 12, clarity: 6 } },
  { name: 'Яскравий', folder: 'Базові', data: { contrast: 22, highlights: -25, shadows: 18, whites: 12, blacks: -10, vibrance: 30, saturation: 6, clarity: 12 } },
  { name: 'М’який', folder: 'Базові', data: { contrast: -18, highlights: -30, shadows: 25, whites: -8, blacks: 12, clarity: -10, texture: -8, vibrance: -5 } },
  { name: 'Глибокий', folder: 'Базові', data: { exposure: -0.2, contrast: 30, highlights: -35, shadows: -5, blacks: -18, clarity: 18, dehaze: 8, saturation: -6 } },
  { name: 'Світлий і повітряний', folder: 'Базові', data: { exposure: 0.45, contrast: -15, highlights: -40, shadows: 30, whites: 10, blacks: 15, vibrance: 8, saturation: -12, temp: 4, curve: curves(c([[0, 18], [64, 70], [192, 200], [255, 250]])) } },
  // Портрет
  { name: 'Портрет теплий', folder: 'Портрет', data: { temp: 10, tint: 3, contrast: 6, highlights: -25, shadows: 18, clarity: -8, texture: -12, vibrance: 8, hsl: hsl([4, 6, 0, 0, 0, 0, 0, 0], [-6, -10, 0, 0, 0, 0, 0, 0], [6, 10, 0, 0, 0, 0, 0, 0]) } },
  { name: 'Портрет ніжний', folder: 'Портрет', data: { exposure: 0.15, contrast: -10, highlights: -30, shadows: 20, texture: -25, clarity: -15, saturation: -8, hsl: hsl(Z8, [0, -12, 0, 0, 0, 0, 0, 0], [0, 12, 0, 0, 0, 0, 0, 0]), grade: grade(w(30, 8), z(), w(40, 10)) } },
  { name: 'Портрет контрастний', folder: 'Портрет', data: { contrast: 28, highlights: -20, shadows: -8, blacks: -12, clarity: 10, texture: 8, vibrance: -10, vignette: { amount: -18, midpoint: 45, roundness: 0, feather: 60, highlights: 0 } } },
  { name: 'Шкіра природна', folder: 'Портрет', data: { hsl: hsl([3, 4, -3, 0, 0, 0, 0, 0], [-8, -14, -6, 0, 0, 0, 0, 0], [4, 8, 4, 0, 0, 0, 0, 0]), texture: -10 } },
  // Пейзаж
  { name: 'Пейзаж ясний', folder: 'Пейзаж', data: { contrast: 15, highlights: -45, shadows: 30, whites: 10, blacks: -8, dehaze: 12, clarity: 15, vibrance: 25, hsl: hsl([0, 0, 0, 0, 0, -4, 0, 0], [0, 0, 6, 8, 6, 14, 0, 0], [0, 0, 0, 0, 0, -14, 0, 0]) } },
  { name: 'Драматичне небо', folder: 'Пейзаж', data: { exposure: -0.15, contrast: 20, highlights: -70, shadows: 25, blacks: -15, dehaze: 22, clarity: 22, hsl: hsl(Z8, [0, 0, 0, 0, 0, 10, 0, 0], [0, 0, 0, 0, -10, -28, 0, 0]), vignette: { amount: -20, midpoint: 40, roundness: 0, feather: 70, highlights: 20 } } },
  { name: 'Зелень', folder: 'Пейзаж', data: { vibrance: 15, hsl: hsl([0, 0, 10, 15, 0, 0, 0, 0], [0, 0, -8, -10, 0, 0, 0, 0], [0, 0, 6, 8, 0, 0, 0, 0]), temp: 3 } },
  { name: 'Захід сонця', folder: 'Пейзаж', data: { temp: 18, tint: 6, contrast: 12, highlights: -35, shadows: 15, vibrance: 20, grade: grade(w(250, 12), z(), w(35, 22)), dehaze: 6 } },
  // Плівка
  { name: 'Плівка тепла', folder: 'Плівка', data: { contrast: -8, blacks: 10, temp: 8, saturation: -10, curve: curves(c([[0, 22], [70, 72], [190, 196], [255, 245]])), grade: grade(w(200, 10), z(), w(45, 14)), grain: { amount: 22, size: 30, roughness: 55 } } },
  { name: 'Плівка холодна', folder: 'Плівка', data: { contrast: -5, blacks: 12, temp: -8, tint: 4, saturation: -15, curve: curves(c([[0, 25], [128, 126], [255, 240]])), grade: grade(w(210, 14), z(), w(60, 8)), grain: { amount: 18, size: 25, roughness: 50 } } },
  { name: 'Вицвілий', folder: 'Плівка', data: { contrast: -20, blacks: 25, saturation: -25, curve: curves(c([[0, 40], [128, 128], [255, 235]])), grade: grade(z(), w(40, 6)), grain: { amount: 12, size: 20, roughness: 40 } } },
  { name: 'Кросс-процес', folder: 'Плівка', data: { contrast: 15, saturation: 8, curve: curves(flat(), c([[0, 0], [64, 52], [192, 210], [255, 255]]), c([[0, 0], [64, 70], [192, 200], [255, 255]]), c([[0, 30], [128, 120], [255, 220]])) } },
  { name: 'Бірюза й помаранч', folder: 'Плівка', data: { contrast: 12, vibrance: 10, grade: grade(w(190, 28), z(), w(35, 24), z(), 60, 0), hsl: hsl([0, 0, -10, 40, 0, -10, 0, 0], [0, 10, -20, -30, 10, 0, -20, -20], Z8) } },
  // Ч/б
  { name: 'Ч/б класичний', folder: 'Ч/б', data: { bw: true, contrast: 18, highlights: -15, shadows: 10, clarity: 10, bwMix: [10, 5, 0, -10, -15, -20, 0, 5] } },
  { name: 'Ч/б контрастний', folder: 'Ч/б', data: { bw: true, contrast: 45, highlights: -10, shadows: -15, blacks: -20, whites: 15, clarity: 25, bwMix: [20, 10, 0, -20, -30, -40, 0, 10], grain: { amount: 15, size: 25, roughness: 50 } } },
  { name: 'Ч/б м’який', folder: 'Ч/б', data: { bw: true, contrast: -15, blacks: 18, clarity: -10, bwMix: [15, 15, 5, 0, -5, -10, 0, 0], curve: curves(c([[0, 25], [128, 132], [255, 245]])) } },
  { name: 'Сепія', folder: 'Ч/б', data: { bw: true, contrast: 8, blacks: 8, grade: grade(w(35, 25), w(40, 18), w(48, 12)) } },
  // Ніч
  { name: 'Нічне місто', folder: 'Ніч', data: { exposure: 0.3, highlights: -55, shadows: 35, blacks: -10, temp: -10, clarity: 10, dehaze: 10, nr: { luma: 25, lumaDetail: 50, lumaContrast: 0, color: 40, colorDetail: 50, colorSmooth: 60 } } },
  { name: 'Ніч без шуму', folder: 'Ніч', data: { shadows: 20, nr: { luma: 45, lumaDetail: 40, lumaContrast: 10, color: 60, colorDetail: 40, colorSmooth: 70 }, texture: -10 } },
  // Деталі / ефекти
  { name: 'Деталізація', folder: 'Базові', data: { texture: 25, clarity: 15, sharpen: { amount: 50, radius: 1, detail: 30, masking: 20 } } },
  { name: 'Віньєтка м’яка', folder: 'Базові', data: { vignette: { amount: -25, midpoint: 40, roundness: 10, feather: 75, highlights: 10 } } },
];

export const BUILTIN_PRESETS: Preset[] = RAW.map((p, i) => ({
  ...p, id: 'b' + i, created: 0, updated: 0, favorite: false, builtin: true, groups: groupsIn(p.data),
}));

export function presetFolders(list: Preset[]): string[] {
  const set = new Set<string>();
  for (const p of list) set.add(p.folder || 'Мої');
  return [...set];
}
