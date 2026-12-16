// Математика конвеєра WebGL2: для кожного параметра — нуль не змінює фото, правильний напрям,
// крайні значення без NaN/Inf. Працює на синтетичному джерелі з відомими ділянками.
import { test, expect, type Page } from '@playwright/test';

type Stats = Record<string, number>;

async function setup(page: Page) {
  await page.goto('./');
  await page.evaluate(() => {
    const { Renderer } = (window as any).__px;
    const W = 384, H = 256;
    const px = new Uint8Array(W * H * 4);
    let seed = 12345; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const hsv = (h: number, s: number, v: number) => {
      const f = (n: number) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
      return [f(5), f(3), f(1)].map((x) => Math.round(x * 255));
    };
    const HUES = [0, 30, 60, 120, 180, 240, 275, 310];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let c: number[];
      if (y < 64) { const g = Math.round((x / (W - 1)) * 255); c = [g, g, g]; } // сіра шкала
      else if (y < 128) c = hsv(HUES[Math.min(7, Math.floor(x / 48))], 0.7, 0.8); // 8 кольорів
      else if (y < 192) {
        if (x < 96) c = [0, 0, 0].map(() => Math.round(128 + (rnd() - 0.5) * 40)); // кольоровий шум
        else if (x < 224) c = Math.floor(x / 4) % 2 ? [160, 160, 160] : [100, 100, 100]; // смуги
        else if (x < 288) c = [150, 170, 200]; // пастельний синій
        else c = [224, 172, 140]; // шкіра
      } else c = x < 192 ? [30, 30, 30] : [230, 230, 230]; // темна й світла ділянки
      px.set([c[0], c[1], c[2], 255], (y * W + x) * 4);
    }
    const cv = document.createElement('canvas'); cv.width = 8; cv.height = 8;
    const ren = new Renderer(cv);
    const tex = ren.makeSourceTex(px, W, H);
    ren.setSource(tex, W, H, { w: W, h: H });
    (window as any).__m = { ren, W, H, src: px };
  });
}

/** Рендер із латкою рецепта ('a.b.c' → значення) і статистика ділянок. */
async function run(page: Page, patch: Record<string, unknown>, size?: [number, number]): Promise<Stats> {
  return page.evaluate(({ patch, size }) => {
    const { ren, W, H, src } = (window as any).__m;
    const { R } = (window as any).__px;
    const r = R.defaultRecipe();
    for (const [k, v] of Object.entries(patch)) {
      const ks = k.split('.'); let o: any = r;
      for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
      o[ks[ks.length - 1]] = JSON.parse(JSON.stringify(v));
    }
    const [w, h] = size ?? [W, H];
    const out: Uint8Array = ren.renderRegion(r, w, h, { x: 0, y: 0, w, h }, null, { outSRGB: false, dither: false, nanCheck: true }, 'x');
    const sx = w / W, sy = h / H;
    const P = (x: number, y: number) => { const i = (Math.min(h - 1, Math.floor(y * sy)) * w + Math.min(w - 1, Math.floor(x * sx))) * 4; return [out[i], out[i + 1], out[i + 2]]; };
    const reg = (x0: number, y0: number, x1: number, y1: number) => {
      let n = 0, sr = 0, sg = 0, sb = 0, sl = 0, sl2 = 0, sat = 0, sc2 = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const [a, b, c] = P(x, y); const l = 0.23 * a + 0.69 * b + 0.08 * c;
        n++; sr += a; sg += b; sb += c; sl += l; sl2 += l * l; sat += Math.max(a, b, c) - Math.min(a, b, c);
        sc2 += (a - l) ** 2 + (c - l) ** 2;
      }
      const m = sl / n;
      return { r: sr / n, g: sg / n, b: sb / n, l: m, sd: Math.sqrt(Math.max(0, sl2 / n - m * m)), sat: sat / n, chroma: Math.sqrt(sc2 / n) };
    };
    let magenta = 0, maxd = 0;
    for (let i = 0; i < w * h; i++) {
      if (out[i * 4] === 255 && out[i * 4 + 1] === 0 && out[i * 4 + 2] === 255) magenta++;
    }
    if (w === W && h === H) for (let i = 0; i < W * H * 4; i++) if (i % 4 !== 3) maxd = Math.max(maxd, Math.abs(out[i] - src[i]));
    const s: Record<string, number> = { magenta, maxd };
    const add = (name: string, o: Record<string, number>) => { for (const [k, v] of Object.entries(o)) s[name + '.' + k] = v; };
    add('ramp', reg(0, 4, 384, 60));
    add('rampLo', reg(20, 4, 80, 60)); add('rampHi', reg(320, 4, 380, 60)); add('rampMid', reg(150, 4, 230, 60));
    for (let i = 0; i < 8; i++) add('c' + i, reg(i * 48 + 6, 70, i * 48 + 42, 122));
    add('noise', reg(8, 134, 88, 186)); add('stripes', reg(104, 134, 216, 186)); add('pastel', reg(232, 134, 280, 186)); add('skin', reg(296, 134, 376, 186));
    add('dark', reg(40, 200, 150, 250)); add('bright', reg(232, 200, 344, 250));
    add('cornerTR', reg(370, 0, 384, 12)); add('centerHi', reg(300, 40, 320, 60));
    // монотонність шкали (смуги/постеризація)
    let maxStep = 0, nonMono = 0, prev = -1;
    for (let x = 0; x < 384; x++) {
      let v = 0; for (let y = 8; y < 56; y++) { const p = P(x, y); v += 0.23 * p[0] + 0.69 * p[1] + 0.08 * p[2]; } v /= 48;
      if (prev >= 0) { maxStep = Math.max(maxStep, Math.abs(v - prev)); if (v < prev - 0.75) nonMono++; }
      prev = v;
    }
    s.maxStep = maxStep; s.nonMono = nonMono;
    return s;
  }, { patch, size });
}

test('нуль = без змін; напрям кожного параметра; крайні значення без NaN', async ({ page }) => {
  test.setTimeout(240000);
  await setup(page);
  const base = await run(page, {});
  console.log('тотожність: max |Δ| =', base.maxd);
  expect(base.magenta).toBe(0);
  expect(base.maxd).toBeLessThanOrEqual(1);

  const res: string[] = [];
  const check = async (name: string, patch: Record<string, unknown>, cond: (s: Stats, b: Stats) => boolean, info: (s: Stats, b: Stats) => string) => {
    const s = await run(page, patch);
    const ok = cond(s, base) && s.magenta === 0;
    res.push(`${ok ? 'OK ' : 'FAIL'} ${name}: ${info(s, base)}${s.magenta ? ' NaN-пікселів: ' + s.magenta : ''}`);
    expect.soft(ok, name + ' — ' + info(s, base)).toBe(true);
  };
  const d = (k: string) => (s: Stats, b: Stats) => `${b[k].toFixed(1)} → ${s[k].toFixed(1)}`;

  await check('експозиція +1 світлішає', { exposure: 1 }, (s, b) => s['rampMid.l'] > b['rampMid.l'] + 20, d('rampMid.l'));
  await check('експозиція −1 темнішає', { exposure: -1 }, (s, b) => s['rampMid.l'] < b['rampMid.l'] - 20, d('rampMid.l'));
  await check('контраст +60 розтягує', { contrast: 60 }, (s, b) => s['ramp.sd'] > b['ramp.sd'] + 3 && s['rampLo.l'] < b['rampLo.l'], d('ramp.sd'));
  await check('контраст −60 стискає', { contrast: -60 }, (s, b) => s['ramp.sd'] < b['ramp.sd'] - 3, d('ramp.sd'));
  await check('світлі −70 темнішають, темні майже без змін', { highlights: -70 }, (s, b) => s['bright.l'] < b['bright.l'] - 8 && Math.abs(s['dark.l'] - b['dark.l']) < 4, (s, b) => `світла ${d('bright.l')(s, b)}, темна ${d('dark.l')(s, b)}`);
  await check('світлі +70 світлішають', { highlights: 70 }, (s, b) => s['rampMid.l'] >= b['rampMid.l'] && s['bright.l'] >= b['bright.l'] - 1, d('bright.l'));
  await check('тіні +70 світлішають темні, світлі майже без змін', { shadows: 70 }, (s, b) => s['dark.l'] >= b['dark.l'] + 7.5 && Math.abs(s['bright.l'] - b['bright.l']) < 4 /* +8…+9: різниця округлення 8 біт між GPU Chromium і WebKit */, (s, b) => `темна ${d('dark.l')(s, b)}, світла ${d('bright.l')(s, b)}`);
  await check('тіні −70 темнішають', { shadows: -70 }, (s, b) => s['dark.l'] < b['dark.l'] - 3, d('dark.l'));
  await check('точка білого +70', { whites: 70 }, (s, b) => s['rampHi.l'] > b['rampHi.l'] + 3, d('rampHi.l'));
  await check('точка білого −70', { whites: -70 }, (s, b) => s['rampHi.l'] < b['rampHi.l'] - 3, d('rampHi.l'));
  await check('точка чорного −70', { blacks: -70 }, (s, b) => s['rampLo.l'] < b['rampLo.l'] - 3, d('rampLo.l'));
  await check('точка чорного +70', { blacks: 70 }, (s, b) => s['rampLo.l'] > b['rampLo.l'] + 3, d('rampLo.l'));
  await check('температура +50 теплішає', { temp: 50 }, (s, b) => s['rampMid.r'] - s['rampMid.b'] > b['rampMid.r'] - b['rampMid.b'] + 10, (s) => `R−B ${(s['rampMid.r'] - s['rampMid.b']).toFixed(1)}`);
  await check('температура −50 холоднішає', { temp: -50 }, (s, b) => s['rampMid.b'] - s['rampMid.r'] > b['rampMid.b'] - b['rampMid.r'] + 10, (s) => `B−R ${(s['rampMid.b'] - s['rampMid.r']).toFixed(1)}`);
  await check('відтінок +50 пурпуровіший', { tint: 50 }, (s, b) => (s['rampMid.r'] + s['rampMid.b']) / 2 - s['rampMid.g'] > 8, (s) => `(R+B)/2−G ${((s['rampMid.r'] + s['rampMid.b']) / 2 - s['rampMid.g']).toFixed(1)}`);
  await check('відтінок −50 зеленіший', { tint: -50 }, (s) => s['rampMid.g'] - (s['rampMid.r'] + s['rampMid.b']) / 2 > 8, (s) => `G−(R+B)/2 ${(s['rampMid.g'] - (s['rampMid.r'] + s['rampMid.b']) / 2).toFixed(1)}`);
  await check('вібрація +70: пастельні насиченіші', { vibrance: 70 }, (s, b) => s['pastel.sat'] > b['pastel.sat'] * 1.25, d('pastel.sat'));
  await check('вібрація береже шкіру (відносно менше за пастельні)', { vibrance: 70 }, (s, b) => s['skin.sat'] / b['skin.sat'] < s['pastel.sat'] / b['pastel.sat'] - 0.1, (s, b) => `шкіра ×${(s['skin.sat'] / b['skin.sat']).toFixed(2)}, пастельні ×${(s['pastel.sat'] / b['pastel.sat']).toFixed(2)}`);
  await check('вібрація −70 менш насичено', { vibrance: -70 }, (s, b) => s['c5.sat'] < b['c5.sat'] - 10, d('c5.sat'));
  await check('насиченість −100 = сірий', { saturation: -100 }, (s) => [0, 1, 2, 3, 4, 5, 6, 7].every((i) => s['c' + i + '.sat'] < 3), (s) => `макс. насиченість ${Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => s['c' + i + '.sat'])).toFixed(1)}`);
  await check('насиченість +50', { saturation: 50 }, (s, b) => s['c0.sat'] > b['c0.sat'] + 5 && s['c3.sat'] > b['c3.sat'] + 5, d('c3.sat'));
  await check('текстура +100 підсилює дрібні деталі', { texture: 100 }, (s, b) => s['noise.sd'] > b['noise.sd'] * 1.05, d('noise.sd'));
  await check('текстура −100 згладжує', { texture: -100 }, (s, b) => s['noise.sd'] < b['noise.sd'] * 0.95, d('noise.sd'));
  await check('чіткість +100 підсилює локальний контраст', { clarity: 100 }, (s, b) => s['stripes.sd'] > b['stripes.sd'] * 1.03, d('stripes.sd'));
  await check('чіткість −100 зменшує', { clarity: -100 }, (s, b) => s['stripes.sd'] < b['stripes.sd'] * 0.97, d('stripes.sd'));
  await check('серпанок +80: контрастніше в середніх тонах', { dehaze: 80 }, (s, b) => s['stripes.sd'] > b['stripes.sd'] * 1.05 && s['pastel.sat'] > b['pastel.sat'], (s, b) => `смуги ${d('stripes.sd')(s, b)}, пастель ${d('pastel.sat')(s, b)}`);
  await check('серпанок −80 димніше', { dehaze: -80 }, (s, b) => s['ramp.sd'] < b['ramp.sd'] && s['stripes.sd'] < b['stripes.sd'], d('stripes.sd'));
  await check('віньєтка −80 темні кути', { 'vignette.amount': -80 }, (s, b) => s['cornerTR.l'] < b['cornerTR.l'] - 10, d('cornerTR.l'));
  await check('віньєтка +80 світлі кути', { 'vignette.amount': 80, 'exposure': -1 }, (s) => s['cornerTR.l'] > 200, d('cornerTR.l'));
  await check('зерно +80 додає шум', { 'grain.amount': 80 }, (s, b) => s['skin.sd'] > b['skin.sd'] + 1.5, d('skin.sd'));
  await check('шумозаглушення яскравості 100', { 'nr.luma': 100 }, (s, b) => s['noise.sd'] < b['noise.sd'] * 0.8, d('noise.sd'));
  await check('шумозаглушення кольору 100', { 'nr.color': 100 }, (s, b) => s['noise.chroma'] < b['noise.chroma'] * 0.8, d('noise.chroma'));
  await check('крива RGB вгору', { 'curve.rgb': [[0, 0], [0.5, 0.7], [1, 1]] }, (s, b) => s['rampMid.l'] > b['rampMid.l'] + 15, d('rampMid.l'));
  await check('крива R вгору → червоніше', { 'curve.r': [[0, 0], [0.5, 0.7], [1, 1]] }, (s, b) => s['rampMid.r'] > b['rampMid.r'] + 15 && Math.abs(s['rampMid.g'] - b['rampMid.g']) < 2, d('rampMid.r'));
  await check('параметрична: світлі +80', { 'pcurve.lights': 80 }, (s, b) => s['rampMid.l'] > b['rampMid.l'] + 3, d('rampMid.l'));
  await check('параметрична: тіні −80', { 'pcurve.shadows': -80 }, (s, b) => s['rampLo.l'] < b['rampLo.l'] - 2, d('rampLo.l'));
  await check('мікшер: відтінок червоного +80 → до помаранчевого', { 'hsl.h': [80, 0, 0, 0, 0, 0, 0, 0] }, (s, b) => s['c0.g'] > b['c0.g'] + 8 && Math.abs(s['c5.g'] - b['c5.g']) < 2, d('c0.g'));
  await check('мікшер: насиченість синього −100, зелений без змін', { 'hsl.s': [0, 0, 0, 0, 0, -100, 0, 0] }, (s, b) => s['c5.sat'] < b['c5.sat'] * 0.4 && Math.abs(s['c3.sat'] - b['c3.sat']) < 2, (s, b) => `синій ${d('c5.sat')(s, b)}, зелений ${d('c3.sat')(s, b)}`);
  await check('мікшер: яскравість зеленого −80', { 'hsl.l': [0, 0, 0, -80, 0, 0, 0, 0] }, (s, b) => s['c3.l'] < b['c3.l'] - 8 && Math.abs(s['c0.l'] - b['c0.l']) < 2, d('c3.l'));
  await check('Ч/б: нейтрально', { bw: true }, (s) => [0, 1, 2, 3, 4, 5, 6, 7].every((i) => s['c' + i + '.sat'] < 2), (s) => `макс. насиченість ${Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => s['c' + i + '.sat'])).toFixed(1)}`);
  const bw = await run(page, { bw: true });
  await check('Ч/б мікшер: червоний +80 світлішає', { bw: true, bwMix: [80, 0, 0, 0, 0, 0, 0, 0] }, (s) => s['c0.l'] > bw['c0.l'] + 8 && Math.abs(s['c5.l'] - bw['c5.l']) < 2, (s) => `${bw['c0.l'].toFixed(1)} → ${s['c0.l'].toFixed(1)}`);
  await check('градація: тіні сині', { 'grade.shadows': { h: 240, s: 80, l: 0 } }, (s) => s['dark.b'] > s['dark.r'] + 3, (s) => `B−R ${(s['dark.b'] - s['dark.r']).toFixed(1)}`);
  await check('градація: світлі теплі', { 'grade.highlights': { h: 40, s: 80, l: 0 } }, (s) => s['bright.r'] > s['bright.b'] + 3, (s) => `R−B ${(s['bright.r'] - s['bright.b']).toFixed(1)}`);
  await check('градація: загальне зелене', { 'grade.global': { h: 120, s: 80, l: 0 } }, (s) => s['rampMid.g'] > s['rampMid.r'] + 2, (s) => `G−R ${(s['rampMid.g'] - s['rampMid.r']).toFixed(1)}`);
  await check('градація: яскравість середніх +80', { 'grade.midtones': { h: 0, s: 0, l: 80 } }, (s, b) => s['rampMid.l'] > b['rampMid.l'] + 3, d('rampMid.l'));
  await check('калібрування: відтінок червоного', { 'calibration.redHue': 60 }, (s, b) => Math.abs(s['c0.g'] - b['c0.g']) + Math.abs(s['c0.b'] - b['c0.b']) > 4, d('c0.g'));
  await check('калібрування: насиченість синього +80', { 'calibration.blueSat': 80 }, (s, b) => s['c5.sat'] > b['c5.sat'] + 4, d('c5.sat'));
  await check('калібрування: відтінок тіней +100 → пурпурні тіні', { 'calibration.shadowTint': 100 }, (s, b) => (s['dark.r'] + s['dark.b']) / 2 - s['dark.g'] > (b['dark.r'] + b['dark.b']) / 2 - b['dark.g'] + 2, d('dark.g'));
  await check('профіль «Яскравий» насиченіший', { profile: { id: 'vivid', amount: 100 } }, (s, b) => s['c3.sat'] > b['c3.sat'] + 4 && s['pastel.sat'] > b['pastel.sat'], d('c3.sat'));
  const v200 = await run(page, { profile: { id: 'vivid', amount: 200 } });
  await check('профіль: сила 200 % сильніша за 100 %', { profile: { id: 'vivid', amount: 100 } }, (s) => v200['c3.sat'] > s['c3.sat'] + 2, (s) => `${s['c3.sat'].toFixed(1)} → ${v200['c3.sat'].toFixed(1)}`);
  await check('профіль: сила 0 % = без змін', { profile: { id: 'vivid', amount: 0 } }, (s) => s.maxd <= 1, (s) => `max |Δ| ${s.maxd}`);
  await check('профіль «Монохром» — сірий', { profile: { id: 'mono', amount: 100 } }, (s) => [0, 1, 2, 3, 4, 5, 6, 7].every((i) => s['c' + i + '.sat'] < 3), (s) => `макс. ${Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => s['c' + i + '.sat'])).toFixed(1)}`);
  await check('профіль «Нейтральний» м’якший', { profile: { id: 'neutral', amount: 100 } }, (s, b) => s['ramp.sd'] < b['ramp.sd'] && s['c3.sat'] < b['c3.sat'], d('ramp.sd'));
  await check('профіль «Портрет» береже шкіру', { profile: { id: 'portrait', amount: 100 } }, (s, b) => s['skin.sat'] <= b['skin.sat'] + 0.5, d('skin.sat'));
  await check('профіль «Пейзаж»: зелене насиченіше', { profile: { id: 'landscape', amount: 100 } }, (s, b) => s['c3.sat'] > b['c3.sat'] + 3, d('c3.sat'));
  await check('без смуг: контраст +80 на шкалі', { contrast: 80 }, (s) => s.maxStep < 3.5 && s.nonMono === 0, (s) => `макс. крок ${s.maxStep.toFixed(2)}, немонотонних ${s.nonMono}`);
  console.log(res.join('\n'));

  // крайні значення кожного числового параметра — без NaN/Inf
  const ext: [string, number, number][] = [
    ['exposure', -5, 5], ['contrast', -100, 100], ['highlights', -100, 100], ['shadows', -100, 100], ['whites', -100, 100], ['blacks', -100, 100],
    ['temp', -100, 100], ['tint', -100, 100], ['vibrance', -100, 100], ['saturation', -100, 100],
    ['texture', -100, 100], ['clarity', -100, 100], ['dehaze', -100, 100],
    ['vignette.amount', -100, 100], ['vignette.midpoint', 0, 100], ['vignette.roundness', -100, 100], ['vignette.feather', 0, 100], ['vignette.highlights', 0, 100],
    ['grain.amount', 0, 100], ['grain.size', 0, 100], ['grain.roughness', 0, 100],
    ['sharpen.amount', 0, 150], ['sharpen.radius', 0.5, 3], ['sharpen.detail', 0, 100], ['sharpen.masking', 0, 100],
    ['nr.luma', 0, 100], ['nr.lumaDetail', 0, 100], ['nr.lumaContrast', 0, 100], ['nr.color', 0, 100], ['nr.colorDetail', 0, 100], ['nr.colorSmooth', 0, 100],
    ['pcurve.highlights', -100, 100], ['pcurve.lights', -100, 100], ['pcurve.darks', -100, 100], ['pcurve.shadows', -100, 100],
    ['grade.blending', 0, 100], ['grade.balance', -100, 100],
    ['calibration.shadowTint', -100, 100], ['calibration.redHue', -100, 100], ['calibration.redSat', -100, 100], ['calibration.greenHue', -100, 100], ['calibration.greenSat', -100, 100], ['calibration.blueHue', -100, 100], ['calibration.blueSat', -100, 100],
    ['optics.distortion', -100, 100], ['optics.vignette', -100, 100], ['optics.ca', -100, 100], ['optics.defringePurple', 0, 100], ['optics.defringeGreen', 0, 100],
    ['crop.angle', -45, 45], ['profile.amount', 0, 200],
  ];
  const bad: string[] = [];
  for (const [k, lo, hi] of ext) for (const v of [lo, hi]) {
    const s = await run(page, { [k]: v });
    if (s.magenta) bad.push(`${k}=${v}: ${s.magenta}`);
  }
  for (const k of ['hsl.h', 'hsl.s', 'hsl.l', 'bwMix']) for (const v of [-100, 100]) {
    const s = await run(page, { [k]: [v, v, v, v, v, v, v, v], bw: k === 'bwMix' });
    if (s.magenta) bad.push(`${k}=${v}: ${s.magenta}`);
  }
  for (const z of ['shadows', 'midtones', 'highlights', 'global']) {
    const s = await run(page, { ['grade.' + z]: { h: 300, s: 100, l: 100 } });
    if (s.magenta) bad.push(`grade.${z}: ${s.magenta}`);
    const s2 = await run(page, { ['grade.' + z]: { h: 30, s: 100, l: -100 } });
    if (s2.magenta) bad.push(`grade.${z} l−: ${s2.magenta}`);
  }
  // усе разом на максимумі
  const all = await run(page, { exposure: 5, contrast: 100, highlights: -100, shadows: 100, whites: 100, blacks: -100, clarity: 100, texture: 100, dehaze: 100, vibrance: 100, saturation: 100, 'sharpen.amount': 150, 'nr.luma': 100, 'nr.color': 100, 'grain.amount': 100, 'vignette.amount': -100 });
  if (all.magenta) bad.push('усе разом: ' + all.magenta);
  console.log('крайні значення з NaN/Inf:', bad.length ? bad.join('; ') : 'немає');
  expect(bad).toEqual([]);
});

test('незалежність від розміру: ефект однаковий на 1× і 0.5×', async ({ page }) => {
  await setup(page);
  for (const patch of [{ clarity: 80 }, { 'vignette.amount': -70 }, { dehaze: 60 }, { highlights: -70, shadows: 70 }]) {
    const b1 = await run(page, {}), e1 = await run(page, patch);
    const b2 = await run(page, {}, [192, 128]), e2 = await run(page, patch, [192, 128]);
    for (const k of ['rampMid.l', 'cornerTR.l', 'dark.l', 'bright.l', 'ramp.sd']) {
      const d1 = e1[k] - b1[k], d2 = e2[k] - b2[k];
      expect.soft(Math.abs(d1 - d2), `${JSON.stringify(patch)} ${k}: ${d1.toFixed(2)} vs ${d2.toFixed(2)}`).toBeLessThan(Math.max(2, Math.abs(d1) * 0.25));
    }
  }
});

test('різкість і маска різкості на 1:1 (джерело 4000 px)', async ({ page }) => {
  await page.goto('./');
  const r = await page.evaluate(() => {
    const { Renderer, R } = (window as any).__px;
    const W = 4000, H = 300;
    const px = new Uint8Array(W * H * 4);
    let seed = 99; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      // ліва половина: різкі смуги 4 px; права: рівна сіра з дрібним шумом
      const v = x < 2000 ? (Math.floor(x / 4) % 2 ? 150 : 110) : Math.round(128 + (rnd() - 0.5) * 6);
      px.set([v, v, v, 255], (y * W + x) * 4);
    }
    const cv = document.createElement('canvas'); cv.width = 8; cv.height = 8;
    const ren = new Renderer(cv);
    ren.setSource(ren.makeSourceTex(px, W, H), W, H, { w: W, h: H });
    const meas = (sh: Record<string, number>, x0: number) => {
      const rc = R.defaultRecipe(); Object.assign(rc.sharpen, sh);
      const roi = { x: x0, y: 100, w: 400, h: 100 };
      const out: Uint8Array = ren.renderRegion(rc, W, H, roi, null, { outSRGB: false, dither: false, nanCheck: true }, 'x');
      let g = 0, n = 0, mg = 0;
      for (let y = 0; y < roi.h; y++) for (let x = 1; x < roi.w; x++) { const i = (y * roi.w + x) * 4; g += Math.abs(out[i + 1] - out[i - 3]); n++; if (out[i] === 255 && out[i + 1] === 0) mg++; }
      return { g: g / n, mg };
    };
    return {
      e0: meas({}, 800), e1: meas({ amount: 120 }, 800), eMax: meas({ amount: 150, radius: 3, detail: 100, masking: 0 }, 800),
      f0: meas({}, 2800), f1: meas({ amount: 120 }, 2800), fMask: meas({ amount: 120, masking: 100 }, 2800),
    };
  });
  console.log('різкість: краї', r.e0.g.toFixed(2), '→', r.e1.g.toFixed(2), '(макс.', r.eMax.g.toFixed(2) + ')', '; рівна ділянка', r.f0.g.toFixed(2), '→', r.f1.g.toFixed(2), 'з маскою', r.fMask.g.toFixed(2));
  expect(r.e1.g).toBeGreaterThan(r.e0.g * 1.15); // краї різкіші
  expect(r.fMask.g).toBeLessThan(r.f1.g); // маска захищає рівні ділянки
  expect(r.eMax.mg + r.e1.mg + r.fMask.mg).toBe(0);
});
