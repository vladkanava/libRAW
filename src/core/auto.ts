// Автоматичні налаштування світла та балансу білого за статистикою кадру.
import { toGamma, toLinear, solveWB, p3ToOklab, type Vec3 } from './color';

function pct(sorted: Float32Array, p: number) { return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))]; }

export interface AutoLight { exposure: number; contrast: number; highlights: number; shadows: number; whites: number; blacks: number }

export function autoLight(lum: Float32Array): AutoLight {
  const s = Float32Array.from(lum).sort();
  const med = Math.max(1e-4, pct(s, 0.5));
  // цільова медіана ≈ 0.42 у гамма-просторі
  const target = toLinear(0.42);
  let ev = Math.log2(target / med);
  ev = Math.max(-2, Math.min(2.5, ev * 0.75));
  // світлий кадр зі справжнім темним об'єктом (контрове світло): не «топимо» об'єкт експозицією,
  // світле тло тримаємо повзунком «Світлі ділянки», а об'єкт піднімаємо «Тінями»
  const backlit = ev < -0.3 && toGamma(pct(s, 0.1)) < 0.3;
  if (backlit) ev = Math.max(ev, -0.25);
  const k = Math.pow(2, ev);
  const g = (p: number) => toGamma(Math.min(1, pct(s, p) * k));
  const hiFrac = (() => { let n = 0; const th = 0.95 / k; for (let i = s.length - 1; i >= 0 && s[i] > th; i--) n++; return n / s.length; })();
  let highlights = -Math.round(Math.min(70, hiFrac * 900 + Math.max(0, (g(0.98) - 0.9) * 300)));
  const p10 = g(0.1);
  let shadows = Math.round(Math.max(0, Math.min(55, (0.22 - p10) * 220)));
  if (backlit) { highlights = Math.min(highlights, -60); shadows = Math.max(shadows, 65); }
  const pHi = g(0.997), pLo = g(0.003);
  const whites = Math.round(Math.max(-40, Math.min(40, (0.97 - pHi) * 150)));
  let blacks = Math.round(Math.max(-40, Math.min(30, (pLo - 0.025) * -260)));
  const iqr = g(0.75) - g(0.25);
  let contrast = Math.round(Math.max(-20, Math.min(25, (0.32 - iqr) * 80)));
  if (backlit) contrast = Math.min(contrast, 0);
  if (backlit) blacks = Math.max(blacks, 0);
  return { exposure: Math.round(ev * 100) / 100, contrast, highlights, shadows, whites, blacks };
}

/** Авто-баланс білого: середній колір нейтральних середніх тонів (сіра гіпотеза з вагами). */
export function autoWB(rgb: Float32Array): { temp: number; tint: number } {
  let r = 0, g = 0, b = 0, w = 0;
  for (let i = 0; i < rgb.length; i += 16) {
    const c: Vec3 = [rgb[i], rgb[i + 1], rgb[i + 2]];
    const Y = 0.229 * c[0] + 0.692 * c[1] + 0.079 * c[2];
    if (Y < 0.02 || Y > 0.9) continue;
    const lab = p3ToOklab([Math.max(c[0], 1e-5), Math.max(c[1], 1e-5), Math.max(c[2], 1e-5)]);
    const C = Math.hypot(lab[1], lab[2]);
    const wt = Math.exp(-C * 25) * Math.sqrt(Y);
    r += c[0] * wt; g += c[1] * wt; b += c[2] * wt; w += wt;
  }
  if (w <= 0) return { temp: 0, tint: 0 };
  const res = solveWB([r / w, g / w, b / w]);
  // часткова корекція, щоб зберегти атмосферу
  return { temp: Math.round(res.temp * 0.8), tint: Math.round(res.tint * 0.8) };
}
