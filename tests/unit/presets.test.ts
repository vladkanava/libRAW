import { describe, it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { parseXmp } from '../../src/io/xmp';
import { importPresetFiles, exportPresetsJson } from '../../src/io/presetio';
import { parseCube } from '../../src/io/cube';
import { BUILTIN_PRESETS } from '../../src/core/presets';
import { defaultRecipe, normalizeRecipe, applyPartial, pickGroups, defaultGroupSelection, GROUPS } from '../../src/core/recipe';
import { ALL_FIELDS, makeXmp, makeDng, makeJpegWithXmp, makeCube } from './fixtures';

const enc = (s: string) => new TextEncoder().encode(s);

function checkAll(d: any) {
  expect(d.exposure).toBeCloseTo(0.75);
  expect(d.contrast).toBe(20); expect(d.highlights).toBe(-40); expect(d.shadows).toBe(35); expect(d.whites).toBe(10); expect(d.blacks).toBe(-15);
  expect(d.texture).toBe(12); expect(d.clarity).toBe(18); expect(d.dehaze).toBe(9); expect(d.vibrance).toBe(22); expect(d.saturation).toBe(-8);
  expect(d.temp).toBe(14); expect(d.tint).toBe(-6);
  expect(d.pcurve).toMatchObject({ shadows: 10, darks: -5, lights: 7, highlights: -12 });
  expect(d.pcurve.s1).toBeCloseTo(0.2); expect(d.pcurve.s3).toBeCloseTo(0.8);
  expect(d.bw).toBe(false);
  expect(d.vignette).toEqual({ amount: -25, midpoint: 40, roundness: 10, feather: 70, highlights: 15 });
  expect(d.grain).toEqual({ amount: 20, size: 30, roughness: 60 });
  expect(d.sharpen).toEqual({ amount: 45, radius: 1.2, detail: 30, masking: 25 });
  expect(d.nr).toEqual({ luma: 15, lumaDetail: 55, lumaContrast: 5, color: 30, colorDetail: 45, colorSmooth: 65 });
  expect(d.calibration).toEqual({ shadowTint: 5, redHue: 8, redSat: -6, greenHue: -4, greenSat: 3, blueHue: 2, blueSat: 12 });
  expect(d.optics.distortion).toBe(-6); expect(d.optics.vignette).toBe(20); expect(d.optics.defringePurple).toBe(20);
  expect(d.geometry).toEqual({ vertical: -10, horizontal: 5, rotate: 1.5, aspect: 3, scale: 105, offsetX: 2, offsetY: -1 });
  expect(d.grade.shadows).toEqual({ h: 210, s: 20, l: -5 });
  expect(d.grade.highlights).toEqual({ h: 45, s: 18, l: 4 });
  expect(d.grade.global).toEqual({ h: 30, s: 5, l: 0 });
  expect(d.grade.blending).toBe(60); expect(d.grade.balance).toBe(-10);
  expect(d.hsl.h).toEqual([-10, -7, -4, -1, 2, 5, 8, 11]);
  expect(d.hsl.s[7]).toBe(16); expect(d.hsl.l[0]).toBe(10);
  expect(d.bwMix).toEqual([-15, -10, -5, 0, 5, 10, 15, 20]);
  expect(d.curve.rgb.length).toBe(4); expect(d.curve.rgb[0][1]).toBeCloseTo(10 / 255);
  expect(d.curve.r[1][1]).toBeCloseTo(140 / 255); expect(d.curve.b.length).toBe(2);
}

describe('XMP', () => {
  it('усі підтримувані поля переносяться', () => {
    const r = parseXmp(makeXmp());
    expect(r.name).toBe('Тестовий пресет');
    checkAll(r.data);
    // маска з Exposure +3 не повинна перебити глобальну експозицію
    expect(r.report.unsupported.some((s) => s.includes('Маски'))).toBe(true);
    expect(r.report.unsupported.some((s) => s.includes('Adobe Color'))).toBe(true);
    expect(r.report.applied.length).toBeGreaterThan(Object.keys(ALL_FIELDS).length - 2);
    expect(r.report.ignored).toContain('PresetType');
  });
  it('невідомі поля потрапляють у «не підтримується»', () => {
    const r = parseXmp(makeXmp('X', '', { Exposure2012: '+1', FancyNewSlider: '12' }));
    expect(r.report.unsupported).toContain('FancyNewSlider = 12');
  });
  it('Kelvin перетворюється на відносну температуру', () => {
    const r = parseXmp(makeXmp('K', '', { Temperature: '7500', Tint: '+10' }));
    expect(r.data.temp).toBeGreaterThan(0);
  });
});

describe('імпорт файлів', () => {
  it('.xmp, .dng, .jpg, .cube, .json, .zip', async () => {
    const xmp = makeXmp();
    const zip = zipSync({ 'a/one.xmp': enc(makeXmp('Один')), 'a/two.xmp': enc(makeXmp('Два')), '__MACOSX/._x': new Uint8Array(3) });
    const res = await importPresetFiles([
      { name: 'p.xmp', bytes: enc(xmp) },
      { name: 'mobile.dng', bytes: makeDng(xmp) },
      { name: 'photo.jpg', bytes: makeJpegWithXmp(xmp) },
      { name: 'warm.cube', bytes: enc(makeCube()) },
      { name: 'set.zip', bytes: zip },
      { name: 'bad.dng', bytes: makeDng('<nothing/>') },
    ]);
    expect(res.errors.map((e) => e.file)).toEqual(['bad.dng']);
    expect(res.items.length).toBe(6);
    for (const it of res.items.slice(0, 3)) checkAll(it.preset.data);
    const cube = res.items[3];
    expect(cube.lut?.n).toBe(5);
    expect(cube.preset.data.lut?.amount).toBe(100);
    expect(res.items[4].preset.folder).toBe('set');
    // власний формат: round-trip
    const json = exportPresetsJson([res.items[0].preset, cube.preset], new Map([[cube.lut!.id, cube.lut!]]));
    const back = await importPresetFiles([{ name: 'x.proyavka.json', bytes: enc(json) }]);
    expect(back.items.length).toBe(2);
    expect(back.items[0].preset.data).toEqual(res.items[0].preset.data);
    expect(back.items[1].lut!.data).toEqual(cube.lut!.data);
    expect(back.items[1].preset.data.lut!.id).toBe(back.items[1].lut!.id);
  });
  it('.cube парсинг і 1D', () => {
    const c = parseCube(makeCube(3, 0));
    expect(c.data[3]).toBeCloseTo(0.5);
    const one = parseCube('LUT_1D_SIZE 2\n0 0 0\n1 1 1\n');
    expect(one.n).toBe(33);
  });
});

describe('пресети', () => {
  it('≥20 вбудованих, валідні', () => {
    expect(BUILTIN_PRESETS.length).toBeGreaterThanOrEqual(20);
    for (const p of BUILTIN_PRESETS) {
      const r = applyPartial(defaultRecipe(), p.data, 1);
      expect(normalizeRecipe(r)).toEqual(r);
      expect(p.groups.length).toBeGreaterThan(0);
      expect(JSON.stringify(r)).not.toMatch(/NaN/);
    }
  });
  it('збереження всіх груп і застосування до іншого фото дає ті самі значення', () => {
    const a = defaultRecipe();
    a.exposure = 0.7; a.contrast = 15; a.temp = -12; a.hsl.s[3] = 30; a.grade.shadows = { h: 200, s: 30, l: 0 }; a.texture = 20; a.sharpen.amount = 60;
    a.calibration.redHue = 10; a.profile = { id: 'vivid', amount: 80 };
    a.masks = [{ id: 'm', name: 'Небо', amount: 100, invert: false, comps: [{ id: 'c', type: 'ai', mode: 'add', invert: false, target: 'sky' }], adj: { ...defaultRecipe().masks[0] ?? {}, exposure: -0.5 } as any }];
    a.crop.cw = 0.5; a.heal = [{ id: 'h', mode: 'heal', x: 0.5, y: 0.5, sx: 0.6, sy: 0.5, r: 0.02, feather: 50, opacity: 100 }];
    const data = JSON.parse(JSON.stringify(pickGroups(a, defaultGroupSelection())));
    const b = defaultRecipe(); b.crop.cw = 0.8;
    const res = applyPartial(b, data, 1);
    for (const k of ['exposure', 'contrast', 'temp', 'hsl', 'grade', 'texture', 'sharpen', 'calibration', 'profile'] as const) expect(res[k]).toEqual(a[k]);
    expect(res.masks[0].comps[0]).toMatchObject({ type: 'ai', target: 'sky' });
    expect(res.crop.cw).toBe(0.8); // кадрування не перенесено
    expect(res.heal).toEqual([]);
    expect(GROUPS.filter((g) => !g.defaultOn).map((g) => g.id)).toEqual(['crop', 'geometry', 'heal']);
  });
  it('кожне поле рецепта входить у групу пресета/копіювання (новий параметр не випаде з пресетів)', () => {
    const grouped = new Set(GROUPS.flatMap((g) => g.keys));
    const missing = Object.keys(defaultRecipe()).filter((k) => k !== 'v' && !grouped.has(k));
    expect(missing).toEqual([]);
    // і кожен ключ групи — справжнє поле рецепта
    expect([...grouped].filter((k) => !(k in defaultRecipe()))).toEqual([]);
  });
});
