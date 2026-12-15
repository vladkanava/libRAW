// Генератори тестових файлів пресетів (XMP з усіма підтримуваними полями, DNG, JPEG, .cube).
export const ALL_FIELDS: Record<string, string> = {
  Exposure2012: '+0.75', Contrast2012: '+20', Highlights2012: '-40', Shadows2012: '+35', Whites2012: '+10', Blacks2012: '-15',
  Texture: '+12', Clarity2012: '+18', Dehaze: '+9', Vibrance: '+22', Saturation: '-8',
  IncrementalTemperature: '+14', IncrementalTint: '-6',
  ParametricShadows: '+10', ParametricDarks: '-5', ParametricLights: '+7', ParametricHighlights: '-12',
  ParametricShadowSplit: '20', ParametricMidtoneSplit: '50', ParametricHighlightSplit: '80',
  ConvertToGrayscale: 'False',
  PostCropVignetteAmount: '-25', PostCropVignetteMidpoint: '40', PostCropVignetteRoundness: '10', PostCropVignetteFeather: '70', PostCropVignetteHighlightContrast: '15',
  GrainAmount: '20', GrainSize: '30', GrainFrequency: '60',
  Sharpness: '45', SharpenRadius: '+1.2', SharpenDetail: '30', SharpenEdgeMasking: '25',
  LuminanceSmoothing: '15', LuminanceNoiseReductionDetail: '55', LuminanceNoiseReductionContrast: '5',
  ColorNoiseReduction: '30', ColorNoiseReductionDetail: '45', ColorNoiseReductionSmoothness: '65',
  ShadowTint: '+5', RedHue: '+8', RedSaturation: '-6', GreenHue: '-4', GreenSaturation: '+3', BlueHue: '+2', BlueSaturation: '+12',
  LensManualDistortionAmount: '+6', VignetteAmount: '+20', VignetteMidpoint: '60', DefringePurpleAmount: '4', DefringeGreenAmount: '3',
  PerspectiveVertical: '-10', PerspectiveHorizontal: '+5', PerspectiveRotate: '+1.5', PerspectiveScale: '105', PerspectiveAspect: '+3', PerspectiveX: '+2', PerspectiveY: '-1',
  ColorGradeShadowHue: '210', ColorGradeShadowSat: '20', ColorGradeShadowLum: '-5',
  ColorGradeMidtoneHue: '40', ColorGradeMidtoneSat: '8', ColorGradeMidtoneLum: '3',
  ColorGradeHighlightHue: '45', ColorGradeHighlightSat: '18', ColorGradeHighlightLum: '4',
  ColorGradeGlobalHue: '30', ColorGradeGlobalSat: '5', ColorGradeGlobalLum: '0',
  ColorGradeBlending: '60', ColorGradeBalance: '-10',
};
const HSL = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
HSL.forEach((c, i) => {
  ALL_FIELDS[`HueAdjustment${c}`] = String(i * 3 - 10);
  ALL_FIELDS[`SaturationAdjustment${c}`] = String(i * 4 - 12);
  ALL_FIELDS[`LuminanceAdjustment${c}`] = String(10 - i * 2);
  ALL_FIELDS[`GrayMixer${c}`] = String(i * 5 - 15);
});

export function makeXmp(name = 'Тестовий пресет', extra = '', fields = ALL_FIELDS): string {
  const attrs = Object.entries(fields).map(([k, v]) => `   crs:${k}="${v}"`).join('\n');
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Test">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
   xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:PresetType="Normal" crs:Version="15.0" crs:ProcessVersion="11.0" crs:UUID="ABC" crs:SupportsAmount="True" crs:HasSettings="True"
   crs:WhiteBalance="Custom"
${attrs}>
   <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">${name}</rdf:li></rdf:Alt></crs:Name>
   <crs:Group><rdf:Alt><rdf:li xml:lang="x-default">Тест</rdf:li></rdf:Alt></crs:Group>
   <crs:ToneCurvePV2012><rdf:Seq><rdf:li>0, 10</rdf:li><rdf:li>64, 60</rdf:li><rdf:li>192, 200</rdf:li><rdf:li>255, 250</rdf:li></rdf:Seq></crs:ToneCurvePV2012>
   <crs:ToneCurvePV2012Red><rdf:Seq><rdf:li>0, 0</rdf:li><rdf:li>128, 140</rdf:li><rdf:li>255, 255</rdf:li></rdf:Seq></crs:ToneCurvePV2012Red>
   <crs:ToneCurvePV2012Green><rdf:Seq><rdf:li>0, 0</rdf:li><rdf:li>128, 120</rdf:li><rdf:li>255, 255</rdf:li></rdf:Seq></crs:ToneCurvePV2012Green>
   <crs:ToneCurvePV2012Blue><rdf:Seq><rdf:li>0, 5</rdf:li><rdf:li>255, 245</rdf:li></rdf:Seq></crs:ToneCurvePV2012Blue>
   <crs:MaskGroupBasedCorrections><rdf:Seq><rdf:li><rdf:Description crs:Exposure2012="+3" crs:What="Correction"/></rdf:li></rdf:Seq></crs:MaskGroupBasedCorrections>
   <crs:Look><rdf:Description crs:Name="Adobe Color" crs:Amount="1"/></crs:Look>
   ${extra}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>`;
}

/** Мінімальний DNG (TIFF) з XMP у тегу 700. */
export function makeDng(xmp: string): Uint8Array {
  const x = new TextEncoder().encode(xmp);
  const n = 4;
  const ifdOff = 8, ifdSize = 2 + n * 12 + 4, dataOff = ifdOff + ifdSize;
  const out = new Uint8Array(dataOff + x.length + 4);
  const dv = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]); dv.setUint32(4, ifdOff, true);
  dv.setUint16(ifdOff, n, true);
  const ent = (i: number, tag: number, type: number, count: number, val: number) => { const o = ifdOff + 2 + i * 12; dv.setUint16(o, tag, true); dv.setUint16(o + 2, type, true); dv.setUint32(o + 4, count, true); dv.setUint32(o + 8, val, true); };
  ent(0, 254, 4, 1, 0); ent(1, 256, 4, 1, 1); ent(2, 257, 4, 1, 1); ent(3, 700, 1, x.length, dataOff);
  out.set(x, dataOff);
  return out;
}

/** JPEG-оболонка з APP1 XMP (зображення 1×1 не обов'язкове для парсера). */
export function makeJpegWithXmp(xmp: string): Uint8Array {
  const hdr = new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0');
  const x = new TextEncoder().encode(xmp);
  const len = 2 + hdr.length + x.length;
  const out = new Uint8Array(2 + 2 + len + 2);
  out.set([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255]); out.set(hdr, 6); out.set(x, 6 + hdr.length);
  out.set([0xff, 0xd9], out.length - 2);
  return out;
}

export function makeCube(n = 5, warm = 0.1): string {
  let s = `TITLE "Теплий тест"\nLUT_3D_SIZE ${n}\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n`;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const R = r / (n - 1), G = g / (n - 1), B = b / (n - 1);
    s += `${Math.min(1, R + warm * (1 - R)).toFixed(5)} ${G.toFixed(5)} ${Math.max(0, B - warm * B).toFixed(5)}\n`;
  }
  return s;
}
