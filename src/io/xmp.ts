// Імпорт налаштувань у форматі crs: (XMP-пресети, DNG-пресети, JPEG з метаданими).
import { defaultRecipe, type Recipe, type Pt } from '../core/recipe';
import { kelvinToRelative } from '../core/color';

export interface ImportReport { name: string; applied: string[]; unsupported: string[]; ignored: string[] }
export interface XmpResult { name: string; data: Partial<Recipe>; report: ImportReport }

const HSL = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
const HSL_UA = ['червоний', 'помаранчевий', 'жовтий', 'зелений', 'бірюзовий', 'синій', 'фіолетовий', 'пурпуровий'];

/** Службові поля, що не впливають на зображення. */
const META = new Set(['Version', 'ProcessVersion', 'PresetType', 'UUID', 'SupportsAmount', 'SupportsAmount2', 'SupportsColor', 'SupportsMonochrome', 'SupportsHighDynamicRange', 'SupportsNormalDynamicRange', 'SupportsSceneReferred', 'SupportsOutputReferred', 'Copyright', 'Group', 'Name', 'ShortName', 'SortName', 'Description', 'HasSettings', 'AlreadyApplied', 'CameraModelRestriction', 'Cluster', 'ContactInfo', 'RequiresRGBTables', 'PresetSubType', 'Amount', 'HasCrop', 'RawFileName', 'OverrideLookVignette', 'ToneCurveName2012', 'ToneCurveName', 'CompatibleVersion', 'ToneMapStrength', 'ConvertToGrayscale_', 'CropConstrainToWarp', 'CropUnit', 'CropWidth', 'CropHeight', 'Look', 'LookTable', 'MaskGroupBasedCorrections']);

type Setter = (d: Record<string, any>, v: number, raw: string) => void;
interface Map_ { label: string; set: Setter }

function num(s: string) { return parseFloat(s.replace('+', '')); }
const setK = (k: string, scale = 1): Setter => (d, v) => { d[k] = v * scale; };
const setN = (o: string, k: string, scale = 1): Setter => (d, v) => { d[o] = d[o] ?? JSON.parse(JSON.stringify((defaultRecipe() as any)[o])); d[o][k] = v * scale; };

const MAP: Record<string, Map_> = {
  Exposure2012: { label: 'Експозиція', set: setK('exposure') },
  Exposure: { label: 'Експозиція', set: setK('exposure') },
  Contrast2012: { label: 'Контраст', set: setK('contrast') },
  Highlights2012: { label: 'Світлі ділянки', set: setK('highlights') },
  Shadows2012: { label: 'Тіні', set: setK('shadows') },
  Whites2012: { label: 'Точка білого', set: setK('whites') },
  Blacks2012: { label: 'Точка чорного', set: setK('blacks') },
  Texture: { label: 'Текстура', set: setK('texture') },
  Clarity2012: { label: 'Чіткість', set: setK('clarity') },
  Clarity: { label: 'Чіткість', set: setK('clarity') },
  Dehaze: { label: 'Видалення серпанку', set: setK('dehaze') },
  Vibrance: { label: 'Вібрація', set: setK('vibrance') },
  Saturation: { label: 'Насиченість', set: setK('saturation') },
  IncrementalTemperature: { label: 'Температура', set: setK('temp') },
  IncrementalTint: { label: 'Відтінок', set: setK('tint') },
  Temperature: { label: 'Температура (Kelvin → відносна)', set: (d, v) => { d.temp = Math.round(kelvinToRelative(v)); } },
  Tint: { label: 'Відтінок', set: (d, v) => { d.tint = Math.max(-100, Math.min(100, v * 0.66)); } },
  ParametricShadows: { label: 'Параметрична крива: тіні', set: setN('pcurve', 'shadows') },
  ParametricDarks: { label: 'Параметрична крива: темні', set: setN('pcurve', 'darks') },
  ParametricLights: { label: 'Параметрична крива: світлі', set: setN('pcurve', 'lights') },
  ParametricHighlights: { label: 'Параметрична крива: найсвітліші', set: setN('pcurve', 'highlights') },
  ParametricShadowSplit: { label: 'Параметрична крива: межа 1', set: setN('pcurve', 's1', 0.01) },
  ParametricMidtoneSplit: { label: 'Параметрична крива: межа 2', set: setN('pcurve', 's2', 0.01) },
  ParametricHighlightSplit: { label: 'Параметрична крива: межа 3', set: setN('pcurve', 's3', 0.01) },
  ConvertToGrayscale: { label: 'Ч/б', set: () => {} },
  PostCropVignetteAmount: { label: 'Віньєтка: сила', set: setN('vignette', 'amount') },
  PostCropVignetteMidpoint: { label: 'Віньєтка: середина', set: setN('vignette', 'midpoint') },
  PostCropVignetteRoundness: { label: 'Віньєтка: округлість', set: setN('vignette', 'roundness') },
  PostCropVignetteFeather: { label: 'Віньєтка: розтушування', set: setN('vignette', 'feather') },
  PostCropVignetteHighlightContrast: { label: 'Віньєтка: світлі', set: setN('vignette', 'highlights') },
  GrainAmount: { label: 'Зерно: сила', set: setN('grain', 'amount') },
  GrainSize: { label: 'Зерно: розмір', set: setN('grain', 'size') },
  GrainFrequency: { label: 'Зерно: шорсткість', set: setN('grain', 'roughness') },
  Sharpness: { label: 'Різкість: сила', set: setN('sharpen', 'amount') },
  SharpenRadius: { label: 'Різкість: радіус', set: setN('sharpen', 'radius') },
  SharpenDetail: { label: 'Різкість: деталі', set: setN('sharpen', 'detail') },
  SharpenEdgeMasking: { label: 'Різкість: маска', set: setN('sharpen', 'masking') },
  LuminanceSmoothing: { label: 'Шум яскравості', set: setN('nr', 'luma') },
  LuminanceNoiseReductionDetail: { label: 'Шум яскравості: деталі', set: setN('nr', 'lumaDetail') },
  LuminanceNoiseReductionContrast: { label: 'Шум яскравості: контраст', set: setN('nr', 'lumaContrast') },
  ColorNoiseReduction: { label: 'Шум кольору', set: setN('nr', 'color') },
  ColorNoiseReductionDetail: { label: 'Шум кольору: деталі', set: setN('nr', 'colorDetail') },
  ColorNoiseReductionSmoothness: { label: 'Шум кольору: плавність', set: setN('nr', 'colorSmooth') },
  ShadowTint: { label: 'Калібрування: тіні', set: setN('calibration', 'shadowTint') },
  RedHue: { label: 'Калібрування: червоний відтінок', set: setN('calibration', 'redHue') },
  RedSaturation: { label: 'Калібрування: червона насиченість', set: setN('calibration', 'redSat') },
  GreenHue: { label: 'Калібрування: зелений відтінок', set: setN('calibration', 'greenHue') },
  GreenSaturation: { label: 'Калібрування: зелена насиченість', set: setN('calibration', 'greenSat') },
  BlueHue: { label: 'Калібрування: синій відтінок', set: setN('calibration', 'blueHue') },
  BlueSaturation: { label: 'Калібрування: синя насиченість', set: setN('calibration', 'blueSat') },
  LensManualDistortionAmount: { label: 'Дисторсія', set: setN('optics', 'distortion', -1) },
  VignetteAmount: { label: 'Оптичне віньєтування', set: setN('optics', 'vignette') },
  VignetteMidpoint: { label: 'Оптичне віньєтування: середина', set: setN('optics', 'vignetteMid') },
  DefringePurpleAmount: { label: 'Облямівка: пурпурова', set: setN('optics', 'defringePurple', 5) },
  DefringeGreenAmount: { label: 'Облямівка: зелена', set: setN('optics', 'defringeGreen', 5) },
  PerspectiveVertical: { label: 'Геометрія: вертикаль', set: setN('geometry', 'vertical') },
  PerspectiveHorizontal: { label: 'Геометрія: горизонталь', set: setN('geometry', 'horizontal') },
  PerspectiveRotate: { label: 'Геометрія: поворот', set: setN('geometry', 'rotate') },
  PerspectiveScale: { label: 'Геометрія: масштаб', set: setN('geometry', 'scale') },
  PerspectiveAspect: { label: 'Геометрія: пропорції', set: setN('geometry', 'aspect') },
  PerspectiveX: { label: 'Геометрія: зсув X', set: setN('geometry', 'offsetX') },
  PerspectiveY: { label: 'Геометрія: зсув Y', set: setN('geometry', 'offsetY') },
  ColorGradeBlending: { label: 'Градація: змішування', set: (d, v) => { grade(d).blending = v; } },
  ColorGradeBalance: { label: 'Градація: баланс', set: (d, v) => { grade(d).balance = v; } },
  SplitToningBalance: { label: 'Розділене тонування: баланс', set: (d, v) => { grade(d).balance = v; } },
  SplitToningShadowHue: { label: 'Розділене тонування: тіні (відтінок)', set: (d, v) => { grade(d).shadows.h = v; } },
  SplitToningShadowSaturation: { label: 'Розділене тонування: тіні (насиченість)', set: (d, v) => { grade(d).shadows.s = v; } },
  SplitToningHighlightHue: { label: 'Розділене тонування: світлі (відтінок)', set: (d, v) => { grade(d).highlights.h = v; } },
  SplitToningHighlightSaturation: { label: 'Розділене тонування: світлі (насиченість)', set: (d, v) => { grade(d).highlights.s = v; } },
  CropTop: { label: 'Кадр: верх', set: (d, v) => { crop(d).t = v; } },
  CropLeft: { label: 'Кадр: ліво', set: (d, v) => { crop(d).l = v; } },
  CropBottom: { label: 'Кадр: низ', set: (d, v) => { crop(d).b = v; } },
  CropRight: { label: 'Кадр: право', set: (d, v) => { crop(d).r = v; } },
  CropAngle: { label: 'Кадр: кут', set: (d, v) => { crop(d).a = v; } },
};
for (const [reg, key] of [['Shadow', 'shadows'], ['Midtone', 'midtones'], ['Highlight', 'highlights'], ['Global', 'global']] as const) {
  MAP[`ColorGrade${reg}Hue`] = { label: `Градація (${key}): відтінок`, set: (d, v) => { grade(d)[key].h = v; } };
  MAP[`ColorGrade${reg}Sat`] = { label: `Градація (${key}): насиченість`, set: (d, v) => { grade(d)[key].s = v; } };
  MAP[`ColorGrade${reg}Lum`] = { label: `Градація (${key}): яскравість`, set: (d, v) => { grade(d)[key].l = v; } };
}
MAP.ColorGradeMidtoneHue.label = 'Градація (середні): відтінок';
HSL.forEach((c, i) => {
  MAP[`HueAdjustment${c}`] = { label: `Мікшер: відтінок (${HSL_UA[i]})`, set: (d, v) => { hslo(d).h[i] = v; } };
  MAP[`SaturationAdjustment${c}`] = { label: `Мікшер: насиченість (${HSL_UA[i]})`, set: (d, v) => { hslo(d).s[i] = v; } };
  MAP[`LuminanceAdjustment${c}`] = { label: `Мікшер: яскравість (${HSL_UA[i]})`, set: (d, v) => { hslo(d).l[i] = v; } };
  MAP[`GrayMixer${c}`] = { label: `Ч/б міксер (${HSL_UA[i]})`, set: (d, v) => { d.bwMix = d.bwMix ?? [0, 0, 0, 0, 0, 0, 0, 0]; d.bwMix[i] = v; } };
});
function grade(d: Record<string, any>) { return (d.grade = d.grade ?? JSON.parse(JSON.stringify(defaultRecipe().grade))); }
function hslo(d: Record<string, any>) { return (d.hsl = d.hsl ?? JSON.parse(JSON.stringify(defaultRecipe().hsl))); }
function crop(d: Record<string, any>) { return (d.__crop = d.__crop ?? { t: 0, l: 0, b: 1, r: 1, a: 0 }); }

const CURVES: Record<string, ['rgb' | 'r' | 'g' | 'b', string]> = {
  ToneCurvePV2012: ['rgb', 'Точкова крива RGB'], ToneCurvePV2012Red: ['r', 'Точкова крива R'],
  ToneCurvePV2012Green: ['g', 'Точкова крива G'], ToneCurvePV2012Blue: ['b', 'Точкова крива B'],
};

const LOCAL_BLOCKS = ['MaskGroupBasedCorrections', 'PaintBasedCorrections', 'GradientBasedCorrections', 'CircularGradientBasedCorrections', 'RetouchAreas', 'RetouchInfo', 'Look', 'PointColors', 'LensBlur', 'RedEyeInfo', 'UprightGuidedDependentDigest'];
const BLOCK_UA: Record<string, string> = {
  MaskGroupBasedCorrections: 'Маски (MaskGroupBasedCorrections)', PaintBasedCorrections: 'Локальні мазки пензля', GradientBasedCorrections: 'Лінійні градієнти',
  CircularGradientBasedCorrections: 'Радіальні градієнти', RetouchAreas: 'Відновлення ділянок', RetouchInfo: 'Відновлення ділянок', Look: 'Профіль (Look)',
  PointColors: 'Точковий колір', LensBlur: 'Розмиття об’єктива', RedEyeInfo: 'Червоні очі', UprightGuidedDependentDigest: 'Напрямні Upright',
};

/** Знайти XMP-пакет у байтах (DNG, JPEG, XMP). */
export function findXmp(bytes: Uint8Array): string | null {
  const s = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const a = s.indexOf('<x:xmpmeta');
  if (a >= 0) { const b = s.indexOf('</x:xmpmeta>', a); if (b > 0) return s.slice(a, b + 12); }
  const r = s.indexOf('<rdf:RDF');
  if (r >= 0) { const b = s.indexOf('</rdf:RDF>', r); if (b > 0) return s.slice(r, b + 10); }
  return null;
}

function decodeEntities(s: string) { return s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)); }

export function parseXmp(xml: string, fallbackName = 'Імпортований'): XmpResult {
  const report: ImportReport = { name: fallbackName, applied: [], unsupported: [], ignored: [] };
  let body = xml;
  // вирізати вкладені локальні блоки (інакше їхні поля сплутаються з глобальними)
  let lookName = '';
  for (const blk of LOCAL_BLOCKS) {
    const re = new RegExp(`<crs:${blk}(\\s[^>]*)?>([\\s\\S]*?)</crs:${blk}>`, 'g');
    body = body.replace(re, (m) => {
      if (blk === 'Look') { const n = m.match(/crs:Name="([^"]*)"/) ?? m.match(/<crs:Name>[\s\S]*?<rdf:li[^>]*>([^<]*)</); lookName = n ? decodeEntities(n[1]) : ''; }
      report.unsupported.push(BLOCK_UA[blk] + (blk === 'Look' && lookName ? `: «${lookName}»` : ''));
      return '';
    });
    const self = new RegExp(`<crs:${blk}(\\s[^>]*)?/>`, 'g');
    body = body.replace(self, () => { report.unsupported.push(BLOCK_UA[blk]); return ''; });
  }
  const vals = new Map<string, string>();
  // атрибути crs:Key="value"
  for (const m of body.matchAll(/crs:([A-Za-z0-9_]+)\s*=\s*"([^"]*)"/g)) vals.set(m[1], decodeEntities(m[2]));
  // елементи <crs:Key>...</crs:Key>
  const seqs = new Map<string, string[]>();
  for (const m of body.matchAll(/<crs:([A-Za-z0-9_]+)(?:\s[^>]*)?>([\s\S]*?)<\/crs:\1>/g)) {
    const inner = m[2];
    const lis = [...inner.matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/g)].map((x) => decodeEntities(x[1].trim()));
    if (/<rdf:Seq/.test(inner)) seqs.set(m[1], lis);
    else if (lis.length) vals.set(m[1], lis[0]);
    else vals.set(m[1], decodeEntities(inner.trim()));
  }
  const name = vals.get('Name') || fallbackName;
  report.name = name;
  const d: Record<string, any> = {};
  let wbAsShot = false;
  const wb = vals.get('WhiteBalance');
  if (wb) { vals.delete('WhiteBalance'); if (/as shot/i.test(wb)) { wbAsShot = true; report.applied.push('Баланс білого: як знято'); d.temp = 0; d.tint = 0; } else if (/custom/i.test(wb)) report.applied.push('Баланс білого: власний'); else report.unsupported.push(`Баланс білого «${wb}» (застосовано лише числові значення)`); }
  const incr = vals.has('IncrementalTemperature') || vals.has('IncrementalTint');
  for (const [k, raw] of vals) {
    if (META.has(k)) { report.ignored.push(k); continue; }
    if ((k === 'Temperature' || k === 'Tint') && (incr || wbAsShot)) { report.ignored.push(k + ' (замінено відносним значенням)'); continue; }
    if (k === 'ConvertToGrayscale') { d.bw = /true/i.test(raw); report.applied.push(d.bw ? 'Ч/б' : 'Колір (не ч/б)'); continue; }
    if (k === 'CameraProfile') { report.unsupported.push(`Профіль камери «${raw}»`); continue; }
    if (k === 'AutoLateralCA' || k === 'LensProfileEnable' || k === 'AutoTone' || k === 'AutoWhiteVersion' || k === 'UprightVersion' || k === 'UprightCenterMode' || k === 'UprightFocalMode' || k === 'UprightTransformCount' || k === 'UprightPreview' || k === 'PerspectiveUpright' || k === 'LensProfileSetup' || k === 'EnableCircularGradientBasedCorrections' || k === 'EnableGradientBasedCorrections' || k === 'EnablePaintBasedCorrections' || k === 'EnableMaskGroupBasedCorrections' || k === 'EnableRetouch' || k === 'EnableRedEye' || k === 'EnableCalibration' || k === 'EnableColorAdjustments' || k === 'EnableDetail' || k === 'EnableEffects' || k === 'EnableGrayscaleMix' || k === 'EnableLensCorrections' || k === 'EnableSplitToning' || k === 'EnableToneCurve' || k === 'EnableTransform' || k === 'EnableColorGrading') {
      if (/^Enable/.test(k)) report.ignored.push(k); else if (num(raw) !== 0 && !/false/i.test(raw)) report.unsupported.push(k === 'AutoLateralCA' ? 'Авто-хроматична аберація (є ручний повзунок)' : k === 'LensProfileEnable' ? 'Профіль об’єктива' : k === 'AutoTone' ? 'Авто-тон (натисніть «Авто» в застосунку)' : k); else report.ignored.push(k);
      continue;
    }
    const m = MAP[k];
    if (!m) { if (/^(Lens|Upright|Crop|Camera|Raw|Sharpen|Perspective)/.test(k) && raw === '') { report.ignored.push(k); continue; } report.unsupported.push(`${k} = ${raw}`); continue; }
    const v = num(raw);
    if (!isFinite(v)) { report.unsupported.push(`${k} = ${raw}`); continue; }
    m.set(d, v, raw);
    report.applied.push(`${m.label}: ${raw}`);
  }
  for (const [k, lis] of seqs) {
    const cv = CURVES[k];
    if (cv) {
      const pts: Pt[] = lis.map((s) => s.split(/[ ,]+/).map(Number)).filter((p) => p.length >= 2 && p.every(isFinite)).map(([x, y]) => [x / 255, y / 255] as Pt);
      if (pts.length >= 2) {
        d.curve = d.curve ?? JSON.parse(JSON.stringify(defaultRecipe().curve));
        d.curve[cv[0]] = pts;
        report.applied.push(cv[1] + ` (${pts.length} точок)`);
      }
    } else if (k === 'ToneCurve' || k === 'ToneCurveRed' || k === 'ToneCurveGreen' || k === 'ToneCurveBlue') {
      report.ignored.push(k + ' (стара версія процесу)');
    } else if (!META.has(k)) report.unsupported.push(`${k} (список)`);
  }
  if (d.__crop) {
    const c = d.__crop; delete d.__crop;
    if (vals.get('HasCrop') !== 'False') {
      d.crop = { cx: (c.l + c.r) / 2, cy: (c.t + c.b) / 2, cw: Math.max(0.02, c.r - c.l), ch: Math.max(0.02, c.b - c.t), angle: c.a, aspect: 'free' };
    }
  }
  // параметрична крива: межі з % у частки
  return { name, data: d as Partial<Recipe>, report };
}
