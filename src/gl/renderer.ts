import * as SH from './shaders';

/** Найбільше плям відновлення на фото. */
export const MAX_HEAL = 64;
/** Поле множника мазка: клітинок на бік плитки; плиток на бік атласу (8×8 = 64 плями). */
const HEAL_TILE = 64, HEAL_ATLAS = 8;
import { buildProfile, PROFILE_N } from '../core/profiles';
import type { Recipe, Mask } from '../core/recipe';
import { buildCurveRow, buildMaskCurveRow, isIdentityCurve, LUT_SIZE } from '../core/curves';
import { cropMatrix, orientMatrix, uprightMatrix, orientedDims, outputDims, k1Of, uToS, qToS } from '../core/geometry';
import { strokePts, resample, distToPolyline, bounds as strokeBounds, MAX_STROKE_PTS } from '../core/healStroke';
import { wbMatrix, mul, type Mat3, type Vec3, p3ToOklab, oklabToP3, SRGB_TO_P3, apply, inv, toLinear, IDENT } from '../core/color';

type Tex = { t: WebGLTexture; w: number; h: number; fmt: number; fb?: WebGLFramebuffer };

export interface SrcInfo { w: number; h: number } // повний розмір (орієнтований EXIF)
export interface SourceTile { tex: WebGLTexture; win: [number, number, number, number] }

export interface RenderOpts {
  lowRes?: boolean; showClip?: boolean; before?: boolean; maskShow?: number | null; outSRGB?: boolean; dither?: boolean;
  noSharpen?: boolean; outputSharpen?: number;
  /** Тести: NaN/Inf у будь-якому каналі → пурпуровий піксель. */
  nanCheck?: boolean;
}

export interface View { zoom: number; panX: number; panY: number } // pan у px канви відносно центрування

class Prog {
  p: WebGLProgram; u = new Map<string, WebGLUniformLocation | null>();
  constructor(private gl: WebGL2RenderingContext, vs: string, fs: string) {
    const mk = (type: number, src: string) => {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        const log = gl.getShaderInfoLog(s);
        const lines = src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n');
        console.error(lines);
        throw new Error('Shader: ' + log);
      }
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('Link: ' + gl.getProgramInfoLog(p));
    this.p = p;
  }
  loc(n: string) { if (!this.u.has(n)) this.u.set(n, this.gl.getUniformLocation(this.p, n)); return this.u.get(n)!; }
  f(n: string, ...v: number[]) {
    const l = this.loc(n); if (!l) return; const g = this.gl;
    if (v.length === 1) g.uniform1f(l, v[0]); else if (v.length === 2) g.uniform2f(l, v[0], v[1]);
    else if (v.length === 3) g.uniform3f(l, v[0], v[1], v[2]); else g.uniform4f(l, v[0], v[1], v[2], v[3]);
  }
  i(n: string, v: number) { const l = this.loc(n); if (l) this.gl.uniform1i(l, v); }
  fv(n: string, v: Float32Array | number[]) { const l = this.loc(n); if (l) this.gl.uniform1fv(l, v); }
  f4v(n: string, v: Float32Array | number[]) { const l = this.loc(n); if (l) this.gl.uniform4fv(l, v); }
  m3(n: string, m: Mat3) { const l = this.loc(n); if (l) this.gl.uniformMatrix3fv(l, true, m); }
}

const HSV_HUES = [0, 30, 60, 120, 180, 240, 275, 310];

function hsvHueLab(hDeg: number): [number, number] {
  const h = ((hDeg % 360) + 360) % 360 / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  const [r, g, b] = h < 1 ? [1, x, 0] : h < 2 ? [x, 1, 0] : h < 3 ? [0, 1, x] : h < 4 ? [0, x, 1] : h < 5 ? [x, 0, 1] : [1, 0, x];
  const lin = apply(SRGB_TO_P3, [toLinear(r), toLinear(g), toLinear(b)]);
  const lab = p3ToOklab(lin);
  const n = Math.hypot(lab[1], lab[2]);
  return [lab[1] / n, lab[2] / n];
}
const HSL_CENTERS = HSV_HUES.map((h) => { const [a, b] = hsvHueLab(h); return Math.atan2(b, a); });

/** Ваги 8 кольорів мікшера для лінійного P3-кольору (як у шейдері): сума = 1. */
export function hueWeights(rgb: Vec3): { w: number[]; chroma: number } {
  const lab = p3ToOklab(rgb);
  const C = Math.hypot(lab[1], lab[2]);
  const h = Math.atan2(lab[2], lab[1]);
  const w = new Array(8).fill(0);
  const TAU = Math.PI * 2;
  for (let i = 0; i < 8; i++) {
    const c0 = HSL_CENTERS[i], c1 = HSL_CENTERS[(i + 1) % 8];
    const span = (((c1 - c0) % TAU) + TAU) % TAU, t = (((h - c0) % TAU) + TAU) % TAU;
    if (t <= span) { const w0 = Math.cos((t / span) * Math.PI / 2) ** 2; w[i] = w0; w[(i + 1) % 8] += 1 - w0; break; }
  }
  return { w, chroma: C };
}

export function calibrationMatrix(c: Recipe['calibration']): Mat3 {
  if (!c.redHue && !c.redSat && !c.greenHue && !c.greenSat && !c.blueHue && !c.blueSat) return IDENT;
  const prim: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const hs = [[c.redHue, c.redSat], [c.greenHue, c.greenSat], [c.blueHue, c.blueSat]];
  const cols = prim.map((p, i) => {
    const lab = p3ToOklab(p);
    const C = Math.hypot(lab[1], lab[2]) * (1 + hs[i][1] / 100 * 0.6);
    const h = Math.atan2(lab[2], lab[1]) + (hs[i][0] / 100) * 0.45;
    return oklabToP3([lab[0], C * Math.cos(h), C * Math.sin(h)]);
  });
  const M: Mat3 = [cols[0][0], cols[1][0], cols[2][0], cols[0][1], cols[1][1], cols[2][1], cols[0][2], cols[1][2], cols[2][2]];
  const s = apply(inv(M), [1, 1, 1]);
  return [M[0] * s[0], M[1] * s[1], M[2] * s[2], M[3] * s[0], M[4] * s[1], M[5] * s[2], M[6] * s[0], M[7] * s[1], M[8] * s[2]];
}

export function whiteMax(r: Recipe): number {
  let e = r.exposure;
  for (const m of r.masks) e = Math.max(e, r.exposure + m.adj.exposure * (m.amount / 100));
  let m = Math.pow(2, Math.max(0, e));
  m *= 1 + 0.35 * Math.max(0, r.whites / 100);
  m *= 1 + 0.4 * Math.max(0, r.dehaze / 100);
  m *= 1 + 0.25 * Math.max(0, r.highlights / 100);
  m *= 1 + 0.15 * Math.max(0, r.clarity / 100);
  return Math.max(1, m);
}

export class Renderer {
  gl: WebGL2RenderingContext;
  private progs!: Record<string, Prog>;
  private vao!: WebGLVertexArrayObject;
  private pool = new Map<string, Tex>();
  src: { tex: WebGLTexture; w: number; h: number } | null = null; // проксі
  full: SrcInfo = { w: 1, h: 1 };
  private curveTex!: WebGLTexture; private curveKey = '';
  private mpTex!: WebGLTexture; private mpKey = '';
  private mrTex!: WebGLTexture; mrLayers = 1; mrSize: [number, number] = [1, 1];
  private profTex!: WebGLTexture; private profN = 2; profKey = '';
  private lutTex!: WebGLTexture; private lutN = 2; lutKey = '';
  private analysisKey = '';
  hazeA: Vec3 = [1, 1, 1];
  analysisStats: { lum: Float32Array; w: number; h: number; rgb: Float32Array } | null = null;
  maxTex = 4096;
  p3Canvas = false;
  lost = false;
  /** Ідентифікатор поточного джерела (фото) — для кешу AI-масок. */
  sourceId = '';
  onRestored: (() => void) | null = null;
  rasterFor: ((r: Recipe) => { layers: (Uint8Array | null)[]; w: number; h: number; key: string } | null) | null = null;
  private rasterKey = '';

  constructor(public canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 недоступний');
    this.gl = gl;
    if ('addEventListener' in canvas) {
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; }, false);
      canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.init(); this.onRestored?.(); }, false);
    }
    this.init();
  }

  private init() {
    const gl = this.gl;
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('Немає EXT_color_buffer_float');
    gl.getExtension('EXT_color_buffer_half_float');
    gl.getExtension('OES_texture_float_linear');
    try { (gl as unknown as { drawingBufferColorSpace: string }).drawingBufferColorSpace = 'display-p3'; this.p3Canvas = (gl as unknown as { drawingBufferColorSpace: string }).drawingBufferColorSpace === 'display-p3'; } catch { this.p3Canvas = false; }
    this.maxTex = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const P = (fs: string, vs = SH.VS) => new Prog(gl, vs, fs);
    this.progs = {
      geometry: P(SH.FS_GEOMETRY), nr: P(SH.FS_NR), luma: P(SH.FS_LUMA), blur: P(SH.FS_BLUR), prep: P(SH.FS_PREP), box: P(SH.FS_BOX),
      gfcoef: P(SH.FS_GFCOEF), hazeprep: P(SH.FS_HAZEPREP), hazecoef: P(SH.FS_HAZECOEF), pack: P(SH.FS_PACK),
      develop: P(SH.FS_DEVELOP), final: P(SH.FS_FINAL), copy: P(SH.FS_COPY),
      lbDown: P(SH.FS_LB_DOWN), lbGather: P(SH.FS_LB_GATHER), lbComp: P(SH.FS_LB_COMP),
    };
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.pool.clear();
    this.curveTex = this.dataTex(LUT_SIZE, 9); this.curveKey = '';
    this.mpTex = this.dataTex(40, 8); this.mpKey = '';
    this.mrTex = gl.createTexture()!; this.uploadRasters([null], 1, 1); this.rasterKey = '';
    this.profTex = this.identity3D(); this.profN = 2; this.profKey = '';
    this.lutTex = this.identity3D(); this.lutN = 2; this.lutKey = '';
    this.analysisKey = '';
    this.src = null;
  }

  private dataTex(w: number, h: number) {
    const gl = this.gl; const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
    this.params(gl.TEXTURE_2D, gl.NEAREST);
    return t;
  }
  private params(target: number, filter: number, minFilter = filter) {
    const gl = this.gl;
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, minFilter); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (target === gl.TEXTURE_3D || target === gl.TEXTURE_2D_ARRAY) gl.texParameteri(target, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
  }
  private identity3D() {
    const gl = this.gl; const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, t);
    const d = new Float32Array(2 * 2 * 2 * 4);
    for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) { const i = (b * 4 + g * 2 + r) * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 1; }
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, 2, 2, 2, 0, gl.RGBA, gl.FLOAT, d);
    this.params(gl.TEXTURE_3D, gl.LINEAR);
    return t;
  }

  /** Завантажити 3D LUT (дані RGB float, розмір n³, r — найшвидший індекс). */
  ensureProfile(r: Recipe) {
    if (r.profile.id === 'standard' || this.profKey === r.profile.id) return;
    const d = buildProfile(r.profile.id);
    if (d) this.setLut3D('profile', r.profile.id, PROFILE_N, d);
  }
  setLut3D(kind: 'profile' | 'lut', key: string, n: number, rgb: Float32Array | null) {
    const gl = this.gl;
    if (kind === 'profile' ? this.profKey === key : this.lutKey === key) return;
    const t = kind === 'profile' ? this.profTex : this.lutTex;
    gl.bindTexture(gl.TEXTURE_3D, t);
    if (!rgb) { n = 2; rgb = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1]); }
    const d = new Float32Array(n * n * n * 4);
    for (let i = 0; i < n * n * n; i++) { d[i * 4] = rgb[i * 3]; d[i * 4 + 1] = rgb[i * 3 + 1]; d[i * 4 + 2] = rgb[i * 3 + 2]; d[i * 4 + 3] = 1; }
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, n, n, n, 0, gl.RGBA, gl.FLOAT, d);
    this.params(gl.TEXTURE_3D, gl.LINEAR);
    if (kind === 'profile') { this.profN = n; this.profKey = key; } else { this.lutN = n; this.lutKey = key; }
  }

  uploadRasters(layers: (Uint8Array | null)[], w: number, h: number) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.mrTex);
    const n = Math.max(1, layers.length);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R8, w, h, n, 0, gl.RED, gl.UNSIGNED_BYTE, null);
    layers.forEach((l, i) => { if (l) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w, h, 1, gl.RED, gl.UNSIGNED_BYTE, l); });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    this.params(gl.TEXTURE_2D_ARRAY, gl.LINEAR);
    this.mrLayers = n; this.mrSize = [w, h];
  }

  /** Створити текстуру-джерело з P3-байтів (sRGB-крива → лінійне при вибірці). */
  makeSourceTex(px: Uint8Array | Uint8ClampedArray, w: number, h: number, mip = true): WebGLTexture {
    const gl = this.gl; const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    this.params(gl.TEXTURE_2D, gl.LINEAR, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    return t;
  }
  /** Джерело з лінійних float-даних (RAW, 16-біт). */
  makeSourceTexLinear(px: Uint16Array, w: number, h: number): WebGLTexture {
    const gl = this.gl; const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, px);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.params(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR_MIPMAP_LINEAR);
    return t;
  }

  setSource(tex: WebGLTexture, pw: number, ph: number, full: SrcInfo) {
    if (this.src) this.gl.deleteTexture(this.src.tex);
    this.src = { tex, w: pw, h: ph };
    this.full = full;
    this.analysisKey = '';
  }

  deleteTex(t: WebGLTexture) { this.gl.deleteTexture(t); }

  private tex(key: string, w: number, h: number, fmt: number): Tex {
    const gl = this.gl;
    let t = this.pool.get(key);
    if (t && t.w === w && t.h === h && t.fmt === fmt) return t;
    if (t) { gl.deleteTexture(t.t); if (t.fb) gl.deleteFramebuffer(t.fb); }
    const tx = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tx);
    const [ifmt, f, ty] = fmt === 1 ? [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT] : fmt === 2 ? [gl.R16F, gl.RED, gl.HALF_FLOAT] : [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE];
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, f, ty, null);
    this.params(gl.TEXTURE_2D, gl.LINEAR);
    t = { t: tx, w, h, fmt };
    this.pool.set(key, t);
    return t;
  }
  freePrefix(prefix: string) {
    for (const [k, t] of this.pool) if (k.startsWith(prefix)) { this.gl.deleteTexture(t.t); if (t.fb) this.gl.deleteFramebuffer(t.fb); this.pool.delete(k); }
  }
  private fbo(t: Tex) {
    const gl = this.gl;
    if (!t.fb) {
      t.fb = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.t, 0);
    }
    return t.fb;
  }
  private bindTex(p: Prog, name: string, unit: number, t: WebGLTexture, target?: number) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target ?? gl.TEXTURE_2D, t);
    p.i(name, unit);
  }
  private draw(p: Prog, target: Tex | null, setup: (p: Prog) => void, vp?: [number, number, number, number]) {
    const gl = this.gl;
    gl.useProgram(p.p);
    if (target) { gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo(target)); gl.viewport(0, 0, target.w, target.h); }
    else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(...vp!); }
    // скидання прив'язок, щоб уникнути циклів зворотного зв'язку
    for (let i = 0; i < 8; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); }
    setup(p);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // ---------- Аналіз усього кадру (q) ----------
  analysisSize(): [number, number] {
    const [ow, oh] = this.qDims(null);
    const L = 1024; const s = Math.min(1, L / Math.max(ow, oh));
    return [Math.max(8, Math.round(ow * s)), Math.max(8, Math.round(oh * s))];
  }
  qDims(r: Recipe | null): [number, number] {
    return r ? orientedDims(r, this.full.w, this.full.h) : [this.full.w, this.full.h];
  }

  analyze(r: Recipe, force = false) {
    if (!this.src) return;
    const key = JSON.stringify([r.orient, r.geometry, r.optics.distortion, r.optics.ca, r.optics.vignette, r.optics.vignetteMid, r.heal, this.full, this.src.w]);
    if (!force && key === this.analysisKey) return;
    this.analysisKey = key;
    const gl = this.gl;
    const [ow, oh] = orientedDims(r, this.full.w, this.full.h);
    const L = 1024; const sc = Math.min(1, L / Math.max(ow, oh));
    const aw = Math.max(8, Math.round(ow * sc)), ah = Math.max(8, Math.round(oh * sc));
    const A = this.tex('aA', aw, ah, 1);
    // статистика до відновлення (для тонового узгодження й пошуку джерела)
    const preKey = JSON.stringify([r.orient, r.geometry, r.optics.distortion, r.optics.ca, r.optics.vignette, r.optics.vignetteMid, this.full, this.src.w]);
    if (preKey !== this.preHealKey) {
      this.preHealKey = preKey; this.healGains.clear();
      this.geometryPass({ ...r, heal: [] }, A, { x0: 0, y0: 0, w: aw, h: ah, fullW: aw, fullH: ah }, { tex: this.src.tex, win: [0, 0, 1, 1] }, true);
      const pre = new Float32Array(aw * ah * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo(A));
      gl.readPixels(0, 0, aw, ah, gl.RGBA, gl.FLOAT, pre);
      this.preHealStats = { rgb: pre, w: aw, h: ah };
    }
    this.geometryPass(r, A, { x0: 0, y0: 0, w: aw, h: ah, fullW: aw, fullH: ah }, { tex: this.src.tex, win: [0, 0, 1, 1] }, true);
    const P = this.tex('aP', aw, ah, 1);
    const texel = [1 / aw, 1 / ah];
    this.draw(this.progs.prep, P, (p) => { this.bindTex(p, 'uA', 0, A.t); p.f('uTexel', texel[0], texel[1]); });
    const T1 = this.tex('aT1', aw, ah, 1), T2 = this.tex('aT2', aw, ah, 1);
    const box = (src: Tex, dst: Tex, r: number, min = false) => {
      this.draw(this.progs.box, T1, (p) => { this.bindTex(p, 'uA', 0, src.t); p.f('uTexel', texel[0], texel[1]); p.f('uDir', 1, 0); p.f('uR', r); p.i('uMin', min ? 1 : 0); });
      this.draw(this.progs.box, dst, (p) => { this.bindTex(p, 'uA', 0, T1.t); p.f('uTexel', texel[0], texel[1]); p.f('uDir', 0, 1); p.f('uR', r); p.i('uMin', min ? 1 : 0); });
    };
    const La = Math.max(aw, ah);
    const guided = (rad: number, eps: number, out: Tex) => {
      box(P, T2, rad);
      this.draw(this.progs.gfcoef, out, (p) => { this.bindTex(p, 'uA', 0, T2.t); p.f('uTexel', texel[0], texel[1]); p.f('uEps', eps); });
      box(out, out === T2 ? T2 : out, rad); // згладжуємо a,b (через T1)
    };
    const Ct = this.tex('aCt', aw, ah, 1), Cc = this.tex('aCc', aw, ah, 1);
    guided(Math.max(2, La * 0.055), 0.12, Ct);
    guided(Math.max(1, La * 0.014), 0.06, Cc);
    const coef = this.tex('aCoef', aw, ah, 1);
    this.draw(this.progs.pack, coef, (p) => { this.bindTex(p, 'uA', 0, Ct.t); this.bindTex(p, 'uB', 1, Cc.t); p.f('uTexel', texel[0], texel[1]); });
    // серпанок: мінімум-фільтр темного каналу
    const D = this.tex('aD', aw, ah, 1);
    box(P, D, Math.max(1, La * 0.01), true);
    // статистика для атмосферного світла й авто
    const buf = new Float32Array(aw * ah * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo(D));
    gl.readPixels(0, 0, aw, ah, gl.RGBA, gl.FLOAT, buf);
    const rgb = new Float32Array(aw * ah * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo(A));
    gl.readPixels(0, 0, aw, ah, gl.RGBA, gl.FLOAT, rgb);
    const n = aw * ah;
    const dk: number[] = []; for (let i = 0; i < n; i++) dk.push(buf[i * 4 + 2]);
    const sorted = Float32Array.from(dk).sort();
    const th = sorted[Math.floor(n * 0.999)] ?? 1;
    let ar = 0, ag = 0, ab = 0, cnt = 0;
    for (let i = 0; i < n; i++) if (dk[i] >= th) { ar += rgb[i * 4]; ag += rgb[i * 4 + 1]; ab += rgb[i * 4 + 2]; cnt++; }
    this.hazeA = cnt ? [Math.max(0.2, ar / cnt), Math.max(0.2, ag / cnt), Math.max(0.2, ab / cnt)] : [1, 1, 1];
    const Alum = 0.229 * this.hazeA[0] + 0.692 * this.hazeA[1] + 0.079 * this.hazeA[2];
    const lumArr = new Float32Array(n);
    for (let i = 0; i < n; i++) lumArr[i] = 0.2289746 * rgb[i * 4] + 0.6917385 * rgb[i * 4 + 1] + 0.0792869 * rgb[i * 4 + 2];
    this.analysisStats = { lum: lumArr, w: aw, h: ah, rgb };
    const H0 = this.tex('aH0', aw, ah, 1), Hz = this.tex('aHz', aw, ah, 1);
    this.draw(this.progs.hazeprep, H0, (p) => { this.bindTex(p, 'uPrep', 0, P.t); this.bindTex(p, 'uDarkMin', 1, D.t); p.f('uTexel', texel[0], texel[1]); p.f('uA', Alum); });
    box(H0, T2, Math.max(2, La * 0.03));
    this.draw(this.progs.hazecoef, Hz, (p) => { this.bindTex(p, 'uA', 0, T2.t); p.f('uTexel', texel[0], texel[1]); p.f('uEps', 0.002); });
    box(Hz, Hz, Math.max(2, La * 0.03));
    this.freeAnalysisTemps();
  }
  private freeAnalysisTemps() { for (const k of ['aP', 'aT1', 'aT2', 'aCt', 'aCc', 'aD', 'aH0']) { const t = this.pool.get(k); if (t) { this.gl.deleteTexture(t.t); if (t.fb) this.gl.deleteFramebuffer(t.fb); this.pool.delete(k); } } }

  // ---------- Проходи ----------
  private geometryPass(r: Recipe, out: Tex, reg: { x0: number; y0: number; w: number; h: number; fullW: number; fullH: number }, src: SourceTile, fullFrame = false) {
    const [ow, oh] = orientedDims(r, this.full.w, this.full.h);
    const sw = this.full.w, sh = this.full.h; const hd = 0.5 * Math.hypot(sw, sh);
    const mx = Math.max(ow, oh);
    this.draw(this.progs.geometry, out, (p) => {
      this.bindTex(p, 'uSrc', 0, src.tex);
      p.f('uSrcWin', ...src.win);
      p.f('uWork', reg.x0, reg.y0, reg.w, reg.h); p.f('uFull', reg.fullW, reg.fullH);
      p.m3('uUQ', cropMatrix(r, ow, oh)); p.m3('uQO', uprightMatrix(r, ow, oh)); p.m3('uOS', orientMatrix(r));
      p.f('uSrcAsp', sw / hd, sh / hd); p.f('uK1', k1Of(r)); p.f('uCA', r.optics.ca / 100 * 0.004);
      p.f('uOptVig', r.optics.vignette / 100, r.optics.vignetteMid / 100);
      p.f('uQAsp', ow / mx, oh / mx);
      p.i('uFullFrame', fullFrame ? 1 : 0);
      const spots = r.heal.slice(0, MAX_HEAL);
      p.i('uSpotN', spots.length);
      if (spots.length) {
        const { tex, gain, bound } = this.spotTexture(spots, ow / mx, oh / mx);
        p.f4v('uSpBound', bound);
        this.bindTex(p, 'uSpTex', 7, tex);
        this.bindTex(p, 'uSpGain', 8, gain);
      }
    });
  }

  /** Текстура даних плям (RGBA32F, рядок на пляму) і охопні кола; кешується за вмістом плям. */
  private spotTex: { key: string; tex: WebGLTexture; gain: WebGLTexture; bound: Float32Array } | null = null;
  private spotTexture(spots: Recipe['heal'], ax: number, ay: number): { tex: WebGLTexture; gain: WebGLTexture; bound: Float32Array } {
    const key = JSON.stringify([spots, ax, ay, this.preHealKey]);
    if (this.spotTex && this.spotTex.key === key) return this.spotTex;
    const gl = this.gl; const W = 8 + MAX_STROKE_PTS, H = MAX_HEAL, G = HEAL_TILE, A = HEAL_ATLAS;
    const data = new Float32Array(W * H * 4); const bound = new Float32Array(H * 4);
    let gain = this.spotTex?.gain;
    if (!gain) {
      gain = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, gain);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, A * G, A * G, 0, gl.RGBA, gl.FLOAT, null);
      this.params(gl.TEXTURE_2D, gl.LINEAR);
    }
    gl.bindTexture(gl.TEXTURE_2D, gain);
    spots.forEach((s, i) => {
      const o = i * W * 4; const P = strokePts(s);
      data.set([s.x, s.y, s.r, s.feather / 100], o);
      data.set([s.sx, s.sy, s.opacity / 100, s.mode === 'clone' ? 1 : s.mode === 'heal' ? 0 : 2], o + 4);
      const g = this.healGain(s);
      data.set([...g[0], 0, ...g[1], 0, ...g[2], 0], o + 8);
      data.set([P.length, 0, 0, 0], o + 20);
      if (P.length > 1) {
        const f = this.strokeField(s, P, ax, ay);
        data.set([...f.bb, f.nx, f.ny, 0, 0], o + 24);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, (i % A) * G, Math.floor(i / A) * G, G, G, gl.RGBA, gl.FLOAT, f.data);
      }
      P.forEach(([x, y], j) => data.set([x, y, 0, 0], o + (8 + j) * 4));
      const [cx, cy, R] = P.length > 1 ? strokeBounds(P, s.r * 1.45, ax, ay) : [s.x, s.y, s.r];
      bound.set([cx, cy, R, 0], i * 4);
    });
    let tex = this.spotTex?.tex;
    if (!tex) {
      tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, W, H, 0, gl.RGBA, gl.FLOAT, data);
      this.params(gl.TEXTURE_2D, gl.NEAREST);
    } else { gl.bindTexture(gl.TEXTURE_2D, tex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.FLOAT, data); }
    this.spotTex = { key, tex, gain, bound };
    return this.spotTex;
  }

  /** Поле множника кольору для мазка — «мембрана»: за межею мазка множник виміряний (ціль / джерело, згладжено),
   *  усередині — гармонічна інтерполяція (рівняння Лапласа, SOR). Так тон і колір заплатки плавно сходяться з
   *  оточенням по всьому краю, навіть біля різких переходів (комір, лінія волосся), без швів. Сітка ≤ 64×64,
   *  кешується за геометрією плями (розтушування й непрозорість на поле не впливають). */
  private fieldCache = new Map<string, { nx: number; ny: number; bb: [number, number, number, number]; data: Float32Array }>();
  private strokeField(s: Recipe['heal'][number], P: [number, number][], ax: number, ay: number) {
    const key = `${this.preHealKey}|${s.mode === 'clone'}|${s.x},${s.y},${s.sx},${s.sy},${s.r}|${s.pts?.join(',')}`;
    const hit = this.fieldCache.get(key); if (hit) return hit;
    const G = HEAL_TILE;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const m = 1.7 * s.r; x0 -= m / ax; x1 += m / ax; y0 -= m / ay; y1 += m / ay;
    const Wl = (x1 - x0) * ax, Hl = (y1 - y0) * ay; const cs = Math.max(Wl, Hl) / G;
    const nx = Math.max(2, Math.min(G, Math.ceil(Wl / cs))), ny = Math.max(2, Math.min(G, Math.ceil(Hl / cs)));
    x1 = x0 + nx * cs / ax; y1 = y0 + ny * cs / ay;
    const data = new Float32Array(G * G * 4).fill(1);
    const st = this.preHealStats;
    const res = { nx, ny, bb: [x0, y0, x1, y1] as [number, number, number, number], data };
    if (s.mode === 'clone' || !st) { this.fieldCache.set(key, res); return res; }
    const { w, h } = st; const mx = Math.max(w, h);
    const dx = s.sx - s.x, dy = s.sy - s.y;
    const fp = Math.max(1, Math.round(cs * mx / 2)); // півширина ділянки усереднення, пікс. аналізу
    const box = (x: number, y: number, out: number[]) => {
      out[0] = out[1] = out[2] = 0; let n = 0; const xi0 = Math.round(x * w), yi0 = Math.round(y * h);
      const st2 = Math.max(1, Math.round(fp / 2));
      for (let oy = -fp; oy <= fp; oy += st2) for (let ox = -fp; ox <= fp; ox += st2) {
        const xi = Math.min(w - 1, Math.max(0, xi0 + ox)), yi = Math.min(h - 1, Math.max(0, yi0 + oy)); const i = (yi * w + xi) * 4;
        out[0] += st.rgb[i]; out[1] += st.rgb[i + 1]; out[2] += st.rgb[i + 2]; n++;
      }
      out[0] /= n; out[1] /= n; out[2] /= n;
    };
    const N = nx * ny; const fixed = new Uint8Array(N); const g = new Float32Array(N * 3); const band: number[][] = [[], [], []];
    const T = [0, 0, 0], S = [0, 0, 0];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + (i + 0.5) * cs / ax, y = y0 + (j + 0.5) * cs / ay; const k = j * nx + i;
      const d = distToPolyline(x, y, P, ax, ay);
      if (d < s.r * 1.2) continue;
      fixed[k] = 1; box(x, y, T); box(x + dx, y + dy, S);
      for (let c = 0; c < 3; c++) { const v = (T[c] + 2e-3) / (S[c] + 2e-3); g[k * 3 + c] = v; if (d < s.r * 1.7) band[c].push(v); }
    }
    // стійкість: межові значення обмежені довкола медіани кільця (різкий край не роздуває заплатку)
    const med = band.map((b) => { if (!b.length) return 1; b.sort((p, q) => p - q); return Math.min(2.2, Math.max(0.45, b[b.length >> 1])); });
    for (let k = 0; k < N; k++) for (let c = 0; c < 3; c++) {
      if (fixed[k]) g[k * 3 + c] = Math.min(med[c] * 1.5, Math.max(med[c] / 1.5, g[k * 3 + c]));
      else g[k * 3 + c] = med[c];
    }
    // SOR для рівняння Лапласа всередині мазка (межа — сусідні виміряні клітинки)
    const om = 1.85;
    for (let it = 0; it < 500; it++) {
      let ch = 0;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const k = j * nx + i; if (fixed[k]) continue;
        for (let c = 0; c < 3; c++) {
          let sum = 0, n = 0;
          if (i > 0) { sum += g[(k - 1) * 3 + c]; n++; } if (i < nx - 1) { sum += g[(k + 1) * 3 + c]; n++; }
          if (j > 0) { sum += g[(k - nx) * 3 + c]; n++; } if (j < ny - 1) { sum += g[(k + nx) * 3 + c]; n++; }
          const v = g[k * 3 + c] + om * (sum / n - g[k * 3 + c]); ch = Math.max(ch, Math.abs(v - g[k * 3 + c])); g[k * 3 + c] = v;
        }
      }
      if (ch < 2e-4) break;
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; data.set([g[k * 3], g[k * 3 + 1], g[k * 3 + 2], 1], (j * G + i) * 4); }
    if (this.fieldCache.size > 256) this.fieldCache.clear();
    this.fieldCache.set(key, res);
    return res;
  }

  /** Розмір плями для торкання: радіус цятки (темнішої чи світлішої за оточення) у точці q за радіальним профілем
   *  яскравості; повертає радіус із запасом, не більший за rMax. Якщо цятки не видно — rMax. */
  fitTapRadius(q: [number, number], rMax: number): number {
    const st = this.preHealStats; if (!st) return rMax;
    const { w, h } = st; const mx = Math.max(w, h); const ax = w / mx, ay = h / mx;
    const L = (x: number, y: number) => {
      const xi = Math.min(w - 1, Math.max(0, Math.round(x * w))), yi = Math.min(h - 1, Math.max(0, Math.round(y * h)));
      const i = (yi * w + xi) * 4; return Math.sqrt(Math.max(0, 0.23 * st.rgb[i] + 0.69 * st.rgb[i + 1] + 0.08 * st.rgb[i + 2]));
    };
    const Rpx = Math.max(3, rMax * mx * 1.6); const steps = Math.min(60, Math.ceil(Rpx));
    const prof: number[] = []; const col: number[][] = [];
    for (let k = 0; k <= steps; k++) {
      const rr = (k / steps) * Rpx / mx; let v = 0; const A = k ? 24 : 1; const cc = [0, 0, 0];
      for (let j = 0; j < A; j++) {
        const an = (j / A) * Math.PI * 2; const x = q[0] + Math.cos(an) * rr / ax, y = q[1] + Math.sin(an) * rr / ay; v += L(x, y);
        const xi = Math.min(w - 1, Math.max(0, Math.round(x * w))), yi = Math.min(h - 1, Math.max(0, Math.round(y * h))); const i = (yi * w + xi) * 4;
        for (let c = 0; c < 3; c++) cc[c] += st.rgb[i + c];
      }
      prof.push(v / A); col.push(cc.map((z) => z / A));
    }
    // центр: найсильніше відхилення в межах перших 40 % профілю (торкання могло бути трохи поруч)
    const bg = (prof.slice(Math.floor(steps * 0.75)).reduce((a, b) => a + b, 0)) / Math.max(1, steps - Math.floor(steps * 0.75) + 1);
    const bgc = col[steps]; const dev = (k: number) => Math.abs(prof[k] - bg) + 0.5 * Math.hypot(...[0, 1, 2].map((c) => Math.sqrt(col[k][c]) - Math.sqrt(bgc[c])));
    let k0 = 0; for (let k = 0; k <= Math.floor(steps * 0.4); k++) if (dev(k) > dev(k0)) k0 = k;
    const c0 = dev(k0);
    if (c0 < 0.03) return rMax; // цятки не видно — розмір пензля
    let k1 = k0; while (k1 < steps && dev(k1) > c0 * 0.25) k1++;
    const rb = (k1 / steps) * Rpx / mx;
    return Math.min(rMax, Math.max(2.5 / mx, rb * 1.35 + 1.5 / mx));
  }

  /** Автоматичне джерело для мазка (або точки): зсув, за якого мазок-джерело не перекриває ціль, лежить у кадрі,
   *  оточення збігається за структурою й тоном, а всередині джерела немає зайвих деталей (чужих плям, країв).
   *  Детерміновано: однаковий мазок → однакове джерело. */
  findStrokeSource(Pin: [number, number][], r: number, exclude: [number, number][] = []): [number, number] {
    const st = this.preHealStats;
    const { w, h } = st ?? { w: 1, h: 1 }; const mx = Math.max(w, h); const ax = w / mx, ay = h / mx;
    const P = Pin.length ? Pin : [[0.5, 0.5] as [number, number]];
    const [, , bR] = P.length > 1 ? strokeBounds(P, r, ax, ay) : [P[0][0], P[0][1], r];
    const fallback: [number, number] = [Math.min(1, P[0][0] + 2.5 * r / ax), P[0][1]];
    if (!st) return fallback;
    const lum = (x: number, y: number) => {
      const xi = Math.min(w - 1, Math.max(0, Math.round(x * w))), yi = Math.min(h - 1, Math.max(0, Math.round(y * h)));
      const i = (yi * w + xi) * 4; return Math.sqrt(Math.max(0, 0.23 * st.rgb[i] + 0.69 * st.rgb[i + 1] + 0.08 * st.rgb[i + 2]));
    };
    // щільна сітка: середина (разом із зоною розтушування) і кільце-оточення довкола мазка
    const D = resample(P, Math.max(r * 0.5, 1.5 / mx), ax, ay);
    const ring: [number, number][] = []; const inner: [number, number][] = [];
    {
      const g = Math.max(r / 3.5, 1 / mx); const [cx, cy, R] = P.length > 1 ? strokeBounds(P, r * 2.3, ax, ay) : [P[0][0], P[0][1], r * 2.3];
      for (let yy = -R; yy <= R; yy += g) for (let xx = -R; xx <= R; xx += g) {
        const x = cx + xx / ax, y = cy + yy / ay; const d = distToPolyline(x, y, P, ax, ay);
        if (d < r * 1.5) inner.push([x, y]); else if (d < r * 2.3) ring.push([x, y]);
      }
    }
    // вибірка: √яскравості і колір (логарифми відношень R/G, B/G — щоб не брати фон чи одяг для шкіри)
    const smp = (x: number, y: number): [number, number, number] => {
      const xi = Math.min(w - 1, Math.max(0, Math.round(x * w))), yi = Math.min(h - 1, Math.max(0, Math.round(y * h)));
      const i = (yi * w + xi) * 4; const R = st.rgb[i] + 0.01, G = st.rgb[i + 1] + 0.01, B = st.rgb[i + 2] + 0.01;
      return [Math.sqrt(Math.max(0, 0.23 * R + 0.69 * G + 0.08 * B)), Math.log(R / G), Math.log(B / G)];
    };
    const stats = (A: [number, number, number][]) => {
      const n = Math.max(1, A.length); let l = 0, ca = 0, cb = 0; for (const v of A) { l += v[0]; ca += v[1]; cb += v[2]; }
      l /= n; ca /= n; cb /= n; let lv = 0, cv = 0; for (const v of A) { lv += (v[0] - l) ** 2; cv += (v[1] - ca) ** 2 + (v[2] - cb) ** 2; }
      return { l, ca, cb, lv: lv / n, cv: cv / n };
    };
    const T = ring.map(([x, y]) => smp(x, y)); const t = stats(T);
    const tm = t.l, tv = t.lv;
    const tol = 2 * Math.sqrt(tv) + 0.015, ctol = 2 * Math.sqrt(t.cv) + 0.04;
    const minOff = P.length > 1 ? 2.15 * r : 2.1 * r; // мазок-джерело не торкається цілі
    let best = Infinity; let bp = fallback;
    const dists = [2.3, 3, 4, 5.5, 7.5, 10].map((k) => k * r).concat(P.length > 1 ? [bR * 1.2, bR * 1.6, bR * 2.2] : []);
    for (const d of dists) for (let k = 0; k < 32; k++) {
      const an = (k / 32) * Math.PI * 2; const ox = Math.cos(an) * d / ax, oy = Math.sin(an) * d / ay;
      // у кадрі
      let ok = true;
      for (const [x, y] of D) { const sx = x + ox, sy = y + oy; if (sx < r * 1.9 / ax || sy < r * 1.9 / ay || sx > 1 - r * 1.9 / ax || sy > 1 - r * 1.9 / ay) { ok = false; break; } }
      if (!ok) continue;
      // не перекриває ціль
      if (P.length > 1) { for (const [x, y] of D) if (distToPolyline(x + ox, y + oy, P, ax, ay) < minOff) { ok = false; break; } }
      else if (Math.hypot(ox * ax, oy * ay) < minOff) ok = false;
      if (!ok) continue;
      if (exclude.some(([ex, ey]) => Math.hypot((ex - (P[0][0] + ox)) * ax, (ey - (P[0][1] + oy)) * ay) < r * 0.5)) continue;
      const S = ring.map(([x, y]) => smp(x + ox, y + oy)); const sr = stats(S);
      // структура оточення (без середнього)
      let e = 0; for (let i = 0; i < S.length; i++) { const dd = (T[i][0] - tm) - (S[i][0] - sr.l); e += dd * dd; }
      e /= Math.max(1, S.length);
      const I = inner.map(([x, y]) => smp(x + ox, y + oy)); const si = stats(I);
      // після узгодження середина джерела масштабується до тону цілі; опора — кільце й середина джерела разом
      const ref = 0.5 * (sr.l + si.l), ra = 0.5 * (sr.ca + si.ca), rb = 0.5 * (sr.cb + si.cb);
      const gk = tm / Math.max(0.02, ref); const pred = si.l * gk;
      // поодинокі деталі всередині джерела (пасма волосся, краї, інші плями): за яскравістю й за кольором
      let outl = 0;
      for (const v of I) outl += Math.max(0, Math.abs(v[0] * gk - tm) - tol) ** 2 + 0.5 * Math.max(0, Math.hypot(v[1] - ra, v[2] - rb) - ctol) ** 2;
      outl /= Math.max(1, I.length);
      const cd = (a: number, b: number) => (a - t.ca) ** 2 + (b - t.cb) ** 2;
      // сильне підсилення чи послаблення тону (джерело в тіні чи на світлі) робить заплатку крихкою — штраф за |ln множника|
      const lg = Math.log(Math.max(0.02, tm) / Math.max(0.02, ref)) * 2;
      e += 0.004 * lg * lg + 0.3 * (tm - sr.l) ** 2 + 3.0 * (pred - tm) ** 2 + 0.3 * (si.l - tm) ** 2 + 30.0 * outl + 2.0 * Math.max(0, si.lv - tv - 2e-4)
        + 0.3 * (cd(sr.ca, sr.cb) + cd(si.ca, si.cb)) + 0.00004 * (d / r) ** 2;
      if (e < best - 1e-9) { best = e; bp = [P[0][0] + ox, P[0][1] + oy]; }
    }
    return bp;
  }

  /** Тонове узгодження для відновлення: множник кольору як лінійна функція зсуву від центру плями
   *  (g = a + b·dx + c·dy, dx,dy у радіусах), підігнаний за відношенням кілець цілі й джерела. */
  healGains = new Map<string, [Vec3, Vec3, Vec3]>();
  private preHealKey = '';
  private healGain(s: Recipe['heal'][number]): [Vec3, Vec3, Vec3] {
    const one: [Vec3, Vec3, Vec3] = [[1, 1, 1], [0, 0, 0], [0, 0, 0]];
    if (s.mode === 'clone') return one;
    const k = `${s.x},${s.y},${s.sx},${s.sy},${s.r},${s.pts ? s.pts.join(',') : ''}`;
    const g = this.healGains.get(k);
    if (g) return g;
    const st = this.preHealStats;
    if (!st) return one;
    const { w, h } = st; const mx = Math.max(w, h); const rad = s.r * mx;
    const px = (x: number, y: number, c: number) => {
      const xi = Math.min(w - 1, Math.max(0, Math.round(x))), yi = Math.min(h - 1, Math.max(0, Math.round(y)));
      return st.rgb[(yi * w + xi) * 4 + c];
    };
    const a: Vec3 = [0, 0, 0], b: Vec3 = [0, 0, 0], c: Vec3 = [0, 0, 0]; let n = 0, sxx = 0;
    const N = 40;
    for (let i = 0; i < N; i++) {
      const an = (i / N) * Math.PI * 2; const dx = Math.cos(an), dy = Math.sin(an);
      for (const f of [1.0, 1.2]) {
        const tx = s.x * w + dx * rad * f, ty = s.y * h + dy * rad * f, sx = s.sx * w + dx * rad * f, sy = s.sy * h + dy * rad * f;
        if (tx < 0 || ty < 0 || tx >= w || ty >= h || sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
        for (let ch = 0; ch < 3; ch++) {
          // середнє 3×3 зменшує шум
          let tv = 0, sv = 0; for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) { tv += px(tx + ox, ty + oy, ch); sv += px(sx + ox, sy + oy, ch); }
          const ratio = Math.min(4, Math.max(0.25, (tv / 9 + 2e-3) / (sv / 9 + 2e-3)));
          a[ch] += ratio; b[ch] += ratio * dx * f; c[ch] += ratio * dy * f;
        }
        n++; sxx += (dx * f) ** 2;
      }
    }
    if (!n) return one;
    const res: [Vec3, Vec3, Vec3] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let ch = 0; ch < 3; ch++) { res[0][ch] = a[ch] / n; res[1][ch] = b[ch] / sxx; res[2][ch] = c[ch] / sxx; }
    this.healGains.set(k, res);
    return res;
  }

  /** Автоматичний вибір джерела: місце поруч, де кільце навколо найкраще збігається з кільцем навколо цілі
   *  (структура яскравості + тон), джерело не перекриває ціль і лежить у кадрі. */
  findHealSource(x: number, y: number, r: number, exclude: [number, number][] = []): [number, number] { return this.findStrokeSource([[x, y]], r, exclude); }
  preHealStats: { rgb: Float32Array; w: number; h: number } | null = null;

  private updateCurves(r: Recipe) {
    const masks = r.masks.slice(0, 8);
    const key = JSON.stringify([r.curve, r.pcurve, masks.map((m) => m.adj.curve)]);
    if (key === this.curveKey) return;
    this.curveKey = key;
    const gl = this.gl;
    const data = new Float32Array(LUT_SIZE * 4 * 9);
    data.set(buildCurveRow(r), 0);
    masks.forEach((m, i) => { if (!isIdentityCurve(m.adj.curve)) data.set(buildMaskCurveRow(m.adj.curve), LUT_SIZE * 4 * (i + 1)); });
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LUT_SIZE, 9, gl.RGBA, gl.FLOAT, data);
  }

  private curvesActive(r: Recipe) {
    const p = r.pcurve;
    return !(isIdentityCurve(r.curve.rgb) && isIdentityCurve(r.curve.r) && isIdentityCurve(r.curve.g) && isIdentityCurve(r.curve.b) && !p.highlights && !p.lights && !p.darks && !p.shadows);
  }

  /** Растрові шари масок: пензель/AI/глибина → індекс шару. */
  layerOf = new Map<string, number>();
  private updateMasks(r: Recipe) {
    const gl = this.gl;
    const rs = this.rasterFor?.(r) ?? null;
    if (rs && rs.key !== this.rasterKey) { this.rasterKey = rs.key; this.uploadRasters(rs.layers, rs.w, rs.h); }
    const masks = r.masks.slice(0, 8);
    const key = JSON.stringify(masks) + '|' + (rs?.key ?? '');
    if (key === this.mpKey) return;
    this.mpKey = key;
    const d = new Float32Array(40 * 8 * 4);
    masks.forEach((m: Mask, mi) => {
      const row = mi * 40 * 4;
      const set = (col: number, v: number[]) => d.set(v, row + col * 4);
      const comps = m.comps.slice(0, 8);
      set(0, [comps.length, m.invert ? 1 : 0, m.amount / 100, isIdentityCurve(m.adj.curve) ? 0 : mi + 1]);
      const a = m.adj;
      set(1, [a.exposure, a.contrast / 100, a.highlights / 100, a.shadows / 100]);
      set(2, [a.whites / 100, a.blacks / 100, a.temp / 100, a.tint / 100]);
      set(3, [a.hue / 100, a.saturation / 100, a.texture / 100, a.clarity / 100]);
      set(4, [a.dehaze / 100, a.sharpness / 100, a.noise / 100, 0]);
      comps.forEach((c, ci) => {
        const b = 5 + ci * 4;
        const mode = c.mode === 'add' ? 0 : c.mode === 'sub' ? 1 : 2;
        const inv = c.invert ? 1 : 0;
        const layer = this.layerOf.get(c.id) ?? 0;
        switch (c.type) {
          case 'linear': set(b, [1, mode, inv, 0]); set(b + 1, [c.x0, c.y0, c.x1, c.y1]); break;
          case 'radial': set(b, [2, mode, inv, 0]); set(b + 1, [c.cx, c.cy, c.rx, c.ry]); set(b + 2, [(c.angle * Math.PI) / 180, c.feather / 100, 0, 0]); break;
          case 'color': {
            set(b, [3, mode, inv, 0]);
            c.samples.slice(0, 3).forEach((s, k) => { const lab = p3ToOklab(s); set(b + 1 + k, [lab[0], lab[1], lab[2], c.range / 100 + 0.05]); });
            break;
          }
          case 'luma': set(b, [4, mode, inv, 0]); set(b + 1, [c.lo / 100, c.hi / 100, c.feather / 100 + 0.001, 0]); break;
          case 'brush': case 'ai': set(b, [this.layerOf.has(c.id) ? 5 : 7, mode, this.layerOf.has(c.id) ? inv : 1 - inv, layer]); if (!this.layerOf.has(c.id)) set(b, [7, mode, 1, 0]); break;
          case 'depth': set(b, [this.layerOf.has(c.id) ? 6 : 7, mode, this.layerOf.has(c.id) ? inv : 1, layer]); set(b + 1, [c.lo / 100, c.hi / 100, c.feather / 100 + 0.001, 0]); break;
        }
      });
    });
    gl.bindTexture(gl.TEXTURE_2D, this.mpTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 40, 8, gl.RGBA, gl.FLOAT, d);
  }

  /** Повний ланцюжок для області виходу. Повертає Tex із результатом develop (C) і S. */
  private chain(r: Recipe, reg: { x0: number; y0: number; w: number; h: number; fullW: number; fullH: number }, src: SourceTile, pfx: string, opts: RenderOpts) {
    const [ow, oh] = orientedDims(r, this.full.w, this.full.h);
    const mx = Math.max(ow, oh);
    const ref = (reg.fullW / Math.max(1e-6, r.crop.cw * ow)) * mx / 4000;
    const A = this.tex(pfx + 'A', reg.w, reg.h, 1);
    this.geometryPass(r, A, reg, src);
    const texel: [number, number] = [1 / reg.w, 1 / reg.h];
    let Bt = A;
    this.updateMasks(r); // растри (зокрема карта глибини) потрібні вже тут
    const dl = this.layerOf.get('__depth');
    if (r.lensBlur.amount > 0 && dl != null) Bt = this.lensBlurPass(r, A, reg, texel, ref, dl, pfx);
    const nr = r.nr;
    if (nr.luma > 0 || nr.color > 0) {
      const src0 = Bt;
      Bt = this.tex(pfx + (src0 === A ? 'B' : 'A'), reg.w, reg.h, 1);
      this.draw(this.progs.nr, Bt, (p) => {
        this.bindTex(p, 'uA', 0, src0.t); p.f('uTexel', ...texel);
        p.f('uLuma', nr.luma / 100); p.f('uLumaDetail', nr.lumaDetail / 100); p.f('uLumaContrast', nr.lumaContrast / 100);
        p.f('uColor', nr.color / 100); p.f('uColorDetail', nr.colorDetail / 100); p.f('uColorSmooth', nr.colorSmooth / 100); p.f('uRef', ref);
      });
    }
    // розмита яскравість для текстури/облямівки
    const T = this.tex(pfx + 'T', reg.w, reg.h, 2), T2 = this.tex(pfx + 'T2', reg.w, reg.h, 2);
    const needT = r.texture !== 0 || r.optics.defringePurple > 0 || r.optics.defringeGreen > 0 || r.masks.some((m) => m.adj.texture || m.adj.noise);
    if (needT) {
      this.draw(this.progs.luma, T, (p) => { this.bindTex(p, 'uA', 0, Bt.t); p.f('uTexel', ...texel); p.i('uMode', 0); });
      this.blur(T, T2, Math.max(0.5, 2.2 * ref), texel);
    }
    const C = this.tex(pfx + (Bt.t === this.pool.get(pfx + 'B')?.t ? 'A' : 'B'), reg.w, reg.h, 1);
    this.developPass(r, C, Bt, T, reg, texel, ref, opts);
    // різкість: розмита гамма-яскравість
    const S = this.tex(pfx + 'S', reg.w, reg.h, 2), S2 = this.tex(pfx + 'S2', reg.w, reg.h, 2);
    const sharpOn = !opts.noSharpen && (r.sharpen.amount > 0 || r.masks.some((m) => m.adj.sharpness > 0));
    if (sharpOn) {
      this.draw(this.progs.luma, S, (p) => { this.bindTex(p, 'uA', 0, C.t); p.f('uTexel', ...texel); p.i('uMode', 1); });
      this.blur(S, S2, Math.max(0.35, r.sharpen.radius * 0.85 * ref * 1.6), texel);
    }
    return { C, S, ref, sharpOn };
  }

  /** Розмиття за глибиною: зменшення → збирання диска → змішування з різким. Повертає нову текстуру (pfx+'B'). */
  private lensBlurPass(r: Recipe, A: Tex, reg: { x0: number; y0: number; w: number; h: number; fullW: number; fullH: number }, texel: [number, number], ref: number, layer: number, pfx: string): Tex {
    const [ow, oh] = orientedDims(r, this.full.w, this.full.h);
    const lb = r.lensBlur;
    const R = (lb.amount / 100) * 120 * ref; // до 3% довгої сторони
    const f = Math.max(1, Math.ceil(R / 12));
    const lw = Math.max(1, Math.ceil(reg.w / f)), lh = Math.max(1, Math.ceil(reg.h / f));
    const L1 = this.tex(pfx + 'L1', lw, lh, 1), L2 = this.tex(pfx + 'L2', lw, lh, 1);
    const map = (p: Prog) => {
      p.f('uWork', reg.x0, reg.y0, reg.w, reg.h); p.f('uFull', reg.fullW, reg.fullH);
      p.m3('uUQ', cropMatrix(r, ow, oh));
      this.bindTex(p, 'uMR', 5, this.mrTex, this.gl.TEXTURE_2D_ARRAY); p.f('uDepthLayer', layer);
      p.f('uLB', R, lb.focus / 100, lb.range / 100, 0.12); p.f('uF', f);
    };
    this.draw(this.progs.lbDown, L1, (p) => { map(p); this.bindTex(p, 'uA', 0, A.t); p.f('uTexel', ...texel); });
    this.draw(this.progs.lbGather, L2, (p) => { this.bindTex(p, 'uL', 0, L1.t); p.f('uTexel', 1 / lw, 1 / lh); p.f('uF', f); });
    const out = this.tex(pfx + 'B', reg.w, reg.h, 1);
    this.draw(this.progs.lbComp, out, (p) => { map(p); this.bindTex(p, 'uA', 0, A.t); this.bindTex(p, 'uL', 1, L2.t); p.f('uTexel', ...texel); p.f('uLTexel', 1 / lw, 1 / lh); });
    return out;
  }

  /** Гаусове розмиття: результат у src (tmp — проміжна). */
  private blur(src: Tex, tmp: Tex, sigma: number, texel: [number, number]) {
    this.draw(this.progs.blur, tmp, (p) => { this.bindTex(p, 'uA', 0, src.t); p.f('uTexel', ...texel); p.f('uDir', 1, 0); p.f('uSigma', sigma); });
    this.draw(this.progs.blur, src, (p) => { this.bindTex(p, 'uA', 0, tmp.t); p.f('uTexel', ...texel); p.f('uDir', 0, 1); p.f('uSigma', sigma); });
  }

  private developPass(r: Recipe, out: Tex, B: Tex, T: Tex, reg: { x0: number; y0: number; w: number; h: number; fullW: number; fullH: number }, texel: [number, number], ref: number, opts: RenderOpts) {
    const [ow, oh] = orientedDims(r, this.full.w, this.full.h);
    const mx = Math.max(ow, oh);
    this.updateCurves(r);
    this.updateMasks(r);
    this.ensureProfile(r);
    const coef = this.pool.get('aCoef'), haze = this.pool.get('aHz');
    this.draw(this.progs.develop, out, (p) => {
      this.bindTex(p, 'uB', 0, B.t); this.bindTex(p, 'uT', 1, T.t);
      this.bindTex(p, 'uCoef', 2, coef!.t); this.bindTex(p, 'uHaze', 3, haze!.t);
      this.bindTex(p, 'uCurves', 4, this.curveTex); this.bindTex(p, 'uMP', 5, this.mpTex);
      this.bindTex(p, 'uMR', 6, this.mrTex, this.gl.TEXTURE_2D_ARRAY);
      this.bindTex(p, 'uProfLut', 7, this.profTex, this.gl.TEXTURE_3D);
      this.bindTex(p, 'uLut', 8, this.lutTex, this.gl.TEXTURE_3D);
      p.f('uProfN', this.profN); p.f('uLutN', this.lutN);
      p.f('uTexel', ...texel);
      p.f('uWork', reg.x0, reg.y0, reg.w, reg.h); p.f('uFull', reg.fullW, reg.fullH);
      p.m3('uUQ', cropMatrix(r, ow, oh));
      p.f('uQAsp', ow / mx, oh / mx);
      p.f('uRef', ref);
      p.f('uHazeA', ...this.hazeA);
      setDevelopUniforms(p, r, this.profKey, this.lutKey);
      p.i('uMaskShow', opts.maskShow != null ? 1 : 0); p.i('uMaskShowIdx', opts.maskShow ?? -1);
    });
  }

  private finalPass(r: Recipe, C: Tex, S: Tex, reg: { x0: number; y0: number; w: number; h: number; fullW: number; fullH: number }, outOff: [number, number, number], target: Tex | null, vp: [number, number, number, number] | undefined, ref: number, sharpOn: boolean, opts: RenderOpts) {
    this.draw(this.progs.final, target, (p) => {
      this.bindTex(p, 'uC', 0, C.t); this.bindTex(p, 'uS', 1, S.t);
      p.f('uOut', ...outOff, 0);
      p.f('uCTexel', 1 / reg.w, 1 / reg.h);
      p.f('uWork', reg.x0, reg.y0, reg.w, reg.h); p.f('uFull', reg.fullW, reg.fullH);
      const sa = sharpOn ? r.sharpen.amount / 100 : 0;
      p.f('uSharp', sa); p.f('uOutSharp', opts.noSharpen ? 0 : opts.outputSharpen ?? 0); p.f('uSharpDetail', r.sharpen.detail / 100); p.f('uSharpMask', r.sharpen.masking / 100);
      const v = r.vignette;
      p.f('uVig', v.amount / 100, v.midpoint / 100, v.roundness / 100, v.feather / 100); p.f('uVigHi', v.highlights / 100);
      p.f('uGrain', r.grain.amount / 100, r.grain.size / 100, r.grain.roughness / 100);
      p.f('uGrainSeed', 0);
      p.f('uWhiteMax', whiteMax(r));
      p.i('uOutSRGB', opts.outSRGB ? 1 : 0);
      p.i('uClip', opts.showClip ? 1 : 0);
      p.i('uDither', opts.dither === false ? 0 : 1);
      p.f('uRef', ref);
      p.i('uFlip', target ? 0 : 1);
      p.i('uNanCheck', opts.nanCheck ? 1 : 0);
      if (vp) p.f('uVP', ...vp); else p.f('uVP', 0, 0, target!.w, target!.h);
    }, vp);
  }

  /** Відступ для плиток (px), що покриває радіуси всіх локальних фільтрів. */
  margin(r: Recipe, ref: number): number {
    let m = 4;
    if (r.nr.luma > 0 || r.nr.color > 0) m += Math.ceil(2.2 * ref * 2.2 * 1.2 * 1.4 + 2);
    m += Math.ceil(Math.max(3 * 2.2 * ref, 3 * r.sharpen.radius * 0.85 * ref * 1.6 + ref + 1));
    if (r.lensBlur.amount > 0) m += Math.ceil((r.lensBlur.amount / 100) * 120 * ref * 1.1 + 8);
    return Math.min(m, 400);
  }

  // ---------- Перегляд ----------
  lastPreview: { fullW: number; fullH: number; ox: number; oy: number; fit: number } | null = null;

  /** Розміри виходу (px джерела) */
  outDims(r: Recipe): [number, number] { return outputDims(r, this.full.w, this.full.h); }

  renderPreview(r: Recipe, view: View, opts: RenderOpts = {}) {
    if (!this.src || this.lost) return;
    const gl = this.gl;
    const cw = gl.drawingBufferWidth, ch = gl.drawingBufferHeight;
    const [W0, H0] = this.outDims(r);
    const fit = Math.min(cw / W0, ch / H0);
    const fullW = Math.max(1, Math.round(W0 * fit * view.zoom)), fullH = Math.max(1, Math.round(H0 * fit * view.zoom));
    const ox = Math.round((cw - fullW) / 2 + view.panX), oy = Math.round((ch - fullH) / 2 + view.panY);
    this.lastPreview = { fullW, fullH, ox, oy, fit };
    // видима ROI
    const rx0 = Math.max(0, -ox), ry0 = Math.max(0, -oy);
    const rx1 = Math.min(fullW, cw - ox), ry1 = Math.min(fullH, ch - oy);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cw, ch);
    gl.clearColor(0.13, 0.13, 0.13, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    if (rx1 <= rx0 || ry1 <= ry0) return;
    this.analyze(r);
    const s = opts.lowRes ? 0.5 : 1;
    const fW = Math.max(1, Math.round(fullW * s)), fH = Math.max(1, Math.round(fullH * s));
    const [ow, oh] = orientedDims(r, this.full.w, this.full.h);
    const ref = (fW / Math.max(1e-6, r.crop.cw * ow)) * Math.max(ow, oh) / 4000;
    const m = Math.ceil(this.margin(r, ref));
    const x0 = Math.max(0, Math.floor(rx0 * s) - m), y0 = Math.max(0, Math.floor(ry0 * s) - m);
    const x1 = Math.min(fW, Math.ceil(rx1 * s) + m), y1 = Math.min(fH, Math.ceil(ry1 * s) + m);
    const reg = { x0, y0, w: x1 - x0, h: y1 - y0, fullW: fW, fullH: fH };
    const rr = opts.before ? beforeRecipe(r) : r;
    const { C, S, ref: rf, sharpOn } = this.chain(rr, reg, { tex: this.src.tex, win: [0, 0, 1, 1] }, 'p', opts);
    // вікно на канві (y знизу)
    const vx = ox + rx0, vyTop = oy + ry0, vw = rx1 - rx0, vh = ry1 - ry0;
    const vp: [number, number, number, number] = [vx, ch - (vyTop + vh), vw, vh];
    this.finalPass(rr, C, S, reg, [rx0 * s - x0, ry0 * s - y0, s], null, vp, rf, sharpOn, { ...opts, outSRGB: !this.p3Canvas });
  }

  /** Рендер області повного виходу у RGBA8 (для експорту, гістограми, мініатюр). */
  renderRegion(r: Recipe, fullW: number, fullH: number, roi: { x: number; y: number; w: number; h: number }, src: SourceTile | null, opts: RenderOpts = {}, pfx = 'x'): Uint8Array {
    if (!this.src) throw new Error('Немає джерела');
    const gl = this.gl;
    this.analyze(r);
    const [ow, oh] = orientedDims(r, this.full.w, this.full.h);
    const ref = (fullW / Math.max(1e-6, r.crop.cw * ow)) * Math.max(ow, oh) / 4000;
    const m = Math.ceil(this.margin(r, ref));
    const x0 = Math.max(0, roi.x - m), y0 = Math.max(0, roi.y - m);
    const x1 = Math.min(fullW, roi.x + roi.w + m), y1 = Math.min(fullH, roi.y + roi.h + m);
    const reg = { x0, y0, w: x1 - x0, h: y1 - y0, fullW, fullH };
    const { C, S, ref: rf, sharpOn } = this.chain(r, reg, src ?? { tex: this.src.tex, win: [0, 0, 1, 1] }, pfx, opts);
    const out = this.tex(pfx + 'O', roi.w, roi.h, 0);
    this.finalPass(r, C, S, reg, [roi.x - x0, roi.y - y0, 1], out, undefined, rf, sharpOn, opts);
    const px = new Uint8Array(roi.w * roi.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo(out));
    gl.readPixels(0, 0, roi.w, roi.h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  }

  /** Межі джерела (нормовані), потрібні для області виходу (для декодування плитки). */
  sourceBounds(r: Recipe, fullW: number, fullH: number, roi: { x: number; y: number; w: number; h: number }, margin: number): [number, number, number, number] {
    let minx = 1, miny = 1, maxx = 0, maxy = 0;
    const x0 = (roi.x - margin) / fullW, y0 = (roi.y - margin) / fullH, x1 = (roi.x + roi.w + margin) / fullW, y1 = (roi.y + roi.h + margin) / fullH;
    const N = 8;
    const add = (u: [number, number]) => {
      const s = uToS(r, this.full.w, this.full.h, u);
      minx = Math.min(minx, s[0]); miny = Math.min(miny, s[1]); maxx = Math.max(maxx, s[0]); maxy = Math.max(maxy, s[1]);
    };
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) add([x0 + (x1 - x0) * i / N, y0 + (y1 - y0) * j / N]);
    // плями відновлення можуть брати пікселі з інших місць
    const [ow, oh] = orientedDims(r, this.full.w, this.full.h); const qm = Math.max(ow, oh);
    const sBox = (cx: number, cy: number, rr: number) => {
      const dx = rr * qm / ow * 1.3, dy = rr * qm / oh * 1.3; let a = 1, b = 1, c = 0, d = 0;
      for (const [x, y] of [[cx - dx, cy - dy], [cx + dx, cy - dy], [cx - dx, cy + dy], [cx + dx, cy + dy], [cx, cy]] as [number, number][]) {
        const p = qToS(r, this.full.w, this.full.h, [x, y]); a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]);
      }
      return [a, b, c, d];
    };
    const uni = (A: number[], B: number[]) => [Math.min(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[2], B[2]), Math.max(A[3], B[3])];
    for (const s of r.heal) {
      const P = strokePts(s); const ddx = s.sx - s.x, ddy = s.sy - s.y; const rr = s.r * (P.length > 1 ? 1.45 : 1);
      const t = P.map(([x, y]) => sBox(x, y, rr)).reduce(uni);
      if (t[2] < minx || t[0] > maxx || t[3] < miny || t[1] > maxy) continue; // пляма не торкається плитки
      const so = P.map(([x, y]) => sBox(x + ddx, y + ddy, rr)).reduce(uni);
      minx = Math.min(minx, so[0]); miny = Math.min(miny, so[1]); maxx = Math.max(maxx, so[2]); maxy = Math.max(maxy, so[3]);
    }
    const pad = 4 / Math.max(this.full.w, this.full.h);
    return [Math.max(0, minx - pad), Math.max(0, miny - pad), Math.min(1, maxx + pad), Math.min(1, maxy + pad)];
  }

  readCanvasPixel(x: number, y: number): Uint8Array {
    const gl = this.gl; const px = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(x, gl.drawingBufferHeight - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  }

  /** Лінійний колір у точці q (з аналізу, до правок). */
  sampleAnalysis(q: [number, number]): Vec3 | null {
    const st = this.analysisStats; if (!st) return null;
    const x = Math.min(st.w - 1, Math.max(0, Math.round(q[0] * (st.w - 1)))), y = Math.min(st.h - 1, Math.max(0, Math.round(q[1] * (st.h - 1))));
    let r = 0, g = 0, b = 0, n = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = Math.min(st.w - 1, Math.max(0, x + dx)), yy = Math.min(st.h - 1, Math.max(0, y + dy));
      const i = (yy * st.w + xx) * 4; r += st.rgb[i]; g += st.rgb[i + 1]; b += st.rgb[i + 2]; n++;
    }
    return [r / n, g / n, b / n];
  }

  /** Колір у точці u (частки кадру) на етапі точкового кольору: рендер без точкового кольору й пізніших колірних правок → OkLCh. */
  samplePointColor(r: Recipe, u: [number, number]): { L: number; C: number; h: number } | null {
    if (!this.src) return null;
    const b = structuredClone(r);
    b.pointColor = []; b.vibrance = 0; b.saturation = 0;
    for (const k of ['shadows', 'midtones', 'highlights', 'global'] as const) b.grade[k].s = 0;
    const [W0, H0] = this.outDims(b); const sc = 512 / Math.max(W0, H0); const W = Math.max(8, Math.round(W0 * sc)), H = Math.max(8, Math.round(H0 * sc));
    const x = Math.min(W - 5, Math.max(0, Math.round(u[0] * W) - 2)), y = Math.min(H - 5, Math.max(0, Math.round(u[1] * H) - 2));
    const px = this.renderRegion(b, W, H, { x, y, w: 5, h: 5 }, null, { dither: false }, 'pc');
    const lin: Vec3 = [0, 0, 0];
    for (let i = 0; i < 25; i++) for (let c = 0; c < 3; c++) lin[c] += toLinear(px[i * 4 + c] / 255) / 25;
    const lab = p3ToOklab([Math.max(lin[0], 1e-6), Math.max(lin[1], 1e-6), Math.max(lin[2], 1e-6)]);
    return { L: lab[0], C: Math.hypot(lab[1], lab[2]), h: Math.atan2(lab[2], lab[1]) };
  }

  dispose() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}

export function beforeRecipe(r: Recipe): Recipe {
  const b = JSON.parse(JSON.stringify(r)) as Recipe;
  const d = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temp: 0, tint: 0, vibrance: 0, saturation: 0, texture: 0, clarity: 0, dehaze: 0 };
  Object.assign(b, d);
  b.curve = { rgb: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] };
  b.pcurve = { highlights: 0, lights: 0, darks: 0, shadows: 0, s1: 0.25, s2: 0.5, s3: 0.75 };
  b.bw = false; b.bwMix = b.bwMix.map(() => 0);
  b.hsl = { h: b.hsl.h.map(() => 0), s: b.hsl.s.map(() => 0), l: b.hsl.l.map(() => 0) };
  b.grade = { shadows: { h: 0, s: 0, l: 0 }, midtones: { h: 0, s: 0, l: 0 }, highlights: { h: 0, s: 0, l: 0 }, global: { h: 0, s: 0, l: 0 }, blending: 50, balance: 0 };
  b.pointColor = []; b.masks = []; b.lut = null; b.profile = { id: 'standard', amount: 100 };
  b.vignette.amount = 0; b.grain.amount = 0; b.sharpen.amount = 0; b.nr.luma = 0; b.nr.color = 0;
  b.calibration = { shadowTint: 0, redHue: 0, redSat: 0, greenHue: 0, greenSat: 0, blueHue: 0, blueSat: 0 };
  b.optics.defringeGreen = 0; b.optics.defringePurple = 0;
  b.lensBlur = { ...b.lensBlur, amount: 0 };
  return b;
}

/** Уніформи develop, спільні для перегляду й експорту. */
function setDevelopUniforms(p: Prog, r: Recipe, profKey: string, lutKey: string) {
  p.m3('uPre', mul(wbMatrix(r.temp, r.tint), calibrationMatrix(r.calibration)));
  p.f('uShadowTint', r.calibration.shadowTint / 100);
  p.f('uExposure', r.exposure); p.f('uContrast', r.contrast / 100); p.f('uHighlights', r.highlights / 100); p.f('uShadows', r.shadows / 100);
  p.f('uWhites', r.whites / 100); p.f('uBlacks', r.blacks / 100);
  p.f('uTexture', r.texture / 100); p.f('uClarity', r.clarity / 100); p.f('uDehaze', r.dehaze / 100);
  p.f('uVibrance', r.vibrance / 100); p.f('uSaturation', r.saturation / 100);
  const curveOn = !(isIdentityCurve(r.curve.rgb) && isIdentityCurve(r.curve.r) && isIdentityCurve(r.curve.g) && isIdentityCurve(r.curve.b) && !r.pcurve.highlights && !r.pcurve.lights && !r.pcurve.darks && !r.pcurve.shadows);
  p.i('uCurveOn', curveOn ? 1 : 0);
  p.fv('uHslC', HSL_CENTERS);
  const hShift = r.hsl.h.map((v, i) => {
    const c = HSL_CENTERS[i];
    const next = HSL_CENTERS[(i + 1) % 8], prev = HSL_CENTERS[(i + 7) % 8];
    const gapN = ((next - c + Math.PI * 4) % (Math.PI * 2)), gapP = ((c - prev + Math.PI * 4) % (Math.PI * 2));
    return (v / 100) * (v > 0 ? gapN : gapP) * 0.85;
  });
  p.fv('uHslH', hShift); p.fv('uHslS', r.hsl.s.map((v) => v / 100)); p.fv('uHslL', r.hsl.l.map((v) => v / 100));
  p.i('uHslOn', r.hsl.h.some((v) => v) || r.hsl.s.some((v) => v) || r.hsl.l.some((v) => v) ? 1 : 0);
  p.i('uBW', r.bw ? 1 : 0); p.fv('uBWMix', r.bwMix.map((v) => v / 100));
  const g = r.grade;
  const gv = (w: { h: number; s: number; l: number }, K: number) => { const [a, b] = hsvHueLab(w.h); return [a * w.s / 100 * K, b * w.s / 100 * K, w.l / 100 * 0.6, 0]; };
  p.f4v('uGrade', [...gv(g.shadows, 0.08), ...gv(g.midtones, 0.07), ...gv(g.highlights, 0.07), ...gv(g.global, 0.05)]);
  p.f('uGradeBB', g.blending / 100, g.balance / 100);
  p.i('uGradeOn', [g.shadows, g.midtones, g.highlights, g.global].some((w) => w.s || w.l) ? 1 : 0);
  const pcs = r.pointColor.slice(0, 8);
  p.i('uPCn', pcs.length);
  if (pcs.length) {
    const a = new Float32Array(32), b = new Float32Array(32);
    pcs.forEach((pc, i) => { a.set([pc.L, pc.C, pc.h, pc.range / 100 + 0.05], i * 4); b.set([pc.hueShift / 100 * 0.6, pc.satShift / 100, pc.lumShift / 100, 0], i * 4); });
    p.f4v('uPC', a); p.f4v('uPC2', b);
  }
  p.f('uDefringe', r.optics.defringePurple / 100, r.optics.defringeGreen / 100);
  p.i('uMaskN', Math.min(8, r.masks.length));
  p.f('uProfAmt', r.profile.id !== 'standard' && profKey === r.profile.id ? r.profile.amount / 100 : 0);
  p.f('uLutAmt', r.lut && lutKey === r.lut.id ? r.lut.amount / 100 : 0);
}
