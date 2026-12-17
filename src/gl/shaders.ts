// GLSL-шейдери конвеєра. Робочий простір — лінійний Display P3, float16.

export const VS = `#version 300 es
in vec2 aPos;
out vec2 vUV;
void main(){ vUV = aPos*0.5+0.5; gl_Position = vec4(aPos,0.0,1.0); }`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler3D;
in vec2 vUV;
const vec3 LUMA = vec3(0.2289746, 0.6917385, 0.0792869);
float lum(vec3 c){ return dot(c, LUMA); }
float toG(float x){ return x <= 0.0031308 ? x*12.92 : 1.055*pow(x, 1.0/2.4) - 0.055; }
float toL(float v){ return v <= 0.04045 ? v/12.92 : pow((v+0.055)/1.055, 2.4); }
vec3 toG3(vec3 c){ return vec3(toG(c.r), toG(c.g), toG(c.b)); }
vec3 toL3(vec3 c){ return vec3(toL(c.r), toL(c.g), toL(c.b)); }
// розширена (для значень < 0) гамма
float toGx(float x){ return x < 0.0 ? -toG(-x) : toG(x); }
float toLx(float v){ return v < 0.0 ? -toL(-v) : toL(v); }
const mat3 P3_TO_LMS = mat3(0.48132729, 0.22883810, 0.08398602, 0.46206791, 0.65323440, 0.22427279, 0.05649560, 0.11795441, 0.69222084);
const mat3 LMS_TO_P3 = mat3(3.12811053, -1.09112816, -0.02601365, -2.25707502, 2.41326676, -0.50802765, 0.12930479, -0.32216817, 1.53331668);
const mat3 OKM2 = mat3(0.2104542553, 1.9779984951, 0.0259040371, 0.7936177850, -2.4285922050, 0.7827717662, -0.0040720468, 0.4505937099, -0.8086757660);
const mat3 OKM2I = mat3(1.0, 1.0, 1.0, 0.39633779, -0.10556134, -0.08948418, 0.21580376, -0.06385417, -1.29148554);
vec3 cbrt3(vec3 v){ return sign(v)*pow(abs(v), vec3(1.0/3.0)); }
vec3 toLab(vec3 c){ return OKM2 * cbrt3(P3_TO_LMS * c); }
vec3 fromLab(vec3 l){ vec3 m = OKM2I * l; return LMS_TO_P3 * (m*m*m); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
`;

// Спільне: відображення пікселя робочої текстури → uv повного вихідного кадру → q (кадр зображення).
const MAPPING = `
uniform vec4 uWork;   // x0,y0 (px у повному виході), w,h (px робочої текстури)
uniform vec2 uFull;   // W,H повного виходу (px)
uniform mat3 uUQ;     // uv виходу → q (нормовані координати зображення)
vec2 fullUV(){ return (uWork.xy + gl_FragCoord.xy) / uFull; }
vec2 qOf(vec2 uv){ return (uUQ * vec3(uv, 1.0)).xy; }
`;

// ---------- 1. Геометрія: кадр, поворот, перспектива, оптика, відновлення ----------
export const FS_GEOMETRY = HEAD + MAPPING + `
uniform sampler2D uSrc;
uniform vec4 uSrcWin;   // вікно текстури в нормованих координатах джерела
uniform mat3 uQO;       // q → o (гомографія, вертикаль/горизонталь)
uniform mat3 uOS;       // o → s (орієнтація)
uniform vec2 uSrcAsp;   // (sw, sh)/(0.5·діагональ)
uniform float uK1;      // дисторсія
uniform float uCA;      // хроматична аберація
uniform vec2 uOptVig;   // сила, середина
uniform vec2 uQAsp;     // аспект кадру q (ow, oh)/max
uniform int uSpotN;
uniform vec4 uSpBound[64]; // охопне коло плями: cx, cy (q), радіус (частки довгого боку)
// рядок i: 0 x,y,r,feather · 1 sx,sy,opacity,mode(0 heal,1 clone,2 remove) · 2–4 множник (сталий, ∂x, ∂y)
// · 5 кількість точок мазка · 6 рамка поля мазка (x0, y0, x1, y1) · 7 розмір сітки поля (nx, ny) · 8+j точка j (x, y)
uniform highp sampler2D uSpTex;
uniform sampler2D uSpGain; // атлас полів множника мазків: плитки 64×64, 8×8
uniform int uFullFrame; // 1 → q = uv (аналіз усього кадру)
out vec4 o;

vec2 srcOf(vec2 q, float caScale){
  vec3 h = uQO * vec3(q, 1.0);
  vec2 oo = h.xy / h.z;
  vec2 s = (uOS * vec3(oo, 1.0)).xy;
  vec2 d = (s - 0.5) * uSrcAsp;
  float r2 = dot(d, d);
  float k = 1.0 + uK1 * r2;
  s = 0.5 + (s - 0.5) * k * caScale;
  return s;
}
float inside(vec2 s){ vec2 a = step(vec2(0.0), s) * step(s, vec2(1.0)); return a.x * a.y; }
vec3 sampleQ(vec2 q){
  vec2 s = srcOf(q, 1.0);
  vec3 c;
  if (uCA != 0.0) {
    vec2 sr = srcOf(q, 1.0 + uCA);
    vec2 sb = srcOf(q, 1.0 - uCA);
    c.r = texture(uSrc, (sr - uSrcWin.xy) / uSrcWin.zw).r;
    c.g = texture(uSrc, (s - uSrcWin.xy) / uSrcWin.zw).g;
    c.b = texture(uSrc, (sb - uSrcWin.xy) / uSrcWin.zw).b;
  } else {
    c = texture(uSrc, (s - uSrcWin.xy) / uSrcWin.zw).rgb;
  }
  if (uOptVig.x != 0.0) {
    vec2 d = (s - 0.5) * uSrcAsp; float r = length(d) / 1.0;
    float m = clamp(uOptVig.y, 0.05, 0.95);
    float w = smoothstep(m * 0.6, 1.2, r);
    c *= exp2(uOptVig.x * 1.5 * w * w);
  }
  return c * inside(s);
}
void main(){
  vec2 uv = fullUV();
  vec2 q = uFullFrame == 1 ? uv : qOf(uv);
  vec3 c = sampleQ(q);
  for (int i = 0; i < 64; i++) {
    if (i >= uSpotN) break;
    vec4 Bd = uSpBound[i];
    if (length((q - Bd.xy) * uQAsp) > Bd.z) continue;
    vec4 A = texelFetch(uSpTex, ivec2(0, i), 0); vec4 B = texelFetch(uSpTex, ivec2(1, i), 0);
    int n = int(texelFetch(uSpTex, ivec2(5, i), 0).x + 0.5);
    float rr = max(A.z, 1e-5);
    float a; vec3 g;
    if (n <= 1) {
      // кругла пляма (старий формат): розтушування всередину кола, множник — площина
      float d = length((q - A.xy) * uQAsp) / rr;
      if (d >= 1.0) continue;
      a = 1.0 - smoothstep(1.0 - max(A.w, 0.02), 1.0, d);
      vec2 dd = (q - A.xy) * uQAsp / rr;
      g = texelFetch(uSpTex, ivec2(2, i), 0).rgb + texelFetch(uSpTex, ivec2(3, i), 0).rgb * dd.x + texelFetch(uSpTex, ivec2(4, i), 0).rgb * dd.y;
    } else {
      // мазок пензля: відстань до ламаної; розтушування по обидва боки краю мазка; множник інтерполюється вздовж мазка
      // мазок пензля: відстань до ламаної; розтушування по обидва боки краю; множник — з поля-мембрани (атлас)
      float dm = 1e9;
      vec2 p0 = texelFetch(uSpTex, ivec2(8, i), 0).xy;
      for (int j = 0; j < 15; j++) {
        if (j >= n - 1) break;
        vec2 p1 = texelFetch(uSpTex, ivec2(9 + j, i), 0).xy;
        vec2 av = (q - p0) * uQAsp, bv = (p1 - p0) * uQAsp;
        float t = clamp(dot(av, bv) / max(dot(bv, bv), 1e-12), 0.0, 1.0);
        dm = min(dm, length(av - bv * t));
        p0 = p1;
      }
      float d = dm / rr; float f = max(A.w, 0.02);
      if (d >= 1.0 + 0.4 * f) continue;
      a = 1.0 - smoothstep(1.0 - 0.6 * f, 1.0 + 0.4 * f, d);
      vec4 bb = texelFetch(uSpTex, ivec2(6, i), 0); vec2 nn = texelFetch(uSpTex, ivec2(7, i), 0).xy;
      vec2 cell = clamp((q - bb.xy) / (bb.zw - bb.xy) * nn, vec2(0.5), nn - 0.5);
      vec2 tile = vec2(float(i % 8), float(i / 8)) * 64.0;
      g = texture(uSpGain, (tile + cell) / 512.0).rgb;
    }
    a *= B.z;
    vec3 s = sampleQ(q + (B.xy - A.xy));
    if (B.w != 1.0) s = max(s * clamp(g, vec3(0.25), vec3(4.0)), vec3(0.0));
    c = mix(c, s, a);
  }
  o = vec4(c, 1.0);
}`;

// ---------- 2. Шумозаглушення ----------
export const FS_NR = HEAD + `
uniform sampler2D uA;
uniform vec2 uTexel;
uniform float uLuma, uLumaDetail, uLumaContrast, uColor, uColorDetail, uColorSmooth;
uniform float uRef; // масштаб px відносно еталону 4000 px
out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy * uTexel;
  vec3 c0 = max(texture(uA, uv).rgb, vec3(0.0));
  vec3 p0 = sqrt(c0);
  float y0 = dot(p0, LUMA);
  vec3 ch0 = p0 - y0;
  // яскравісний шум: двосторонній фільтр 5×5
  float ys = y0, yw = 1.0;
  if (uLuma > 0.0) {
    float sp = max(0.6, 1.2 * uRef) * (0.7 + uLuma * 0.6);
    float rs = (0.004 + uLuma * 0.07) * mix(1.4, 0.45, uLumaDetail);
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
      if (i == 0 && j == 0) continue;
      vec2 off = vec2(float(i), float(j)) * sp * 0.5;
      vec3 p = sqrt(max(texture(uA, uv + off * uTexel).rgb, vec3(0.0)));
      float y = dot(p, LUMA);
      float w = exp(-dot(off, off) / (2.0 * sp * sp)) * exp(-(y - y0) * (y - y0) / (2.0 * rs * rs));
      ys += y * w; yw += w;
    }
    ys /= yw;
    // контраст: повертаємо частину локального контрасту
    ys = mix(ys, y0, uLumaContrast * 0.35);
  }
  // кольоровий шум: ширше вікно 7×7 на хромі
  vec3 cs = ch0; float cw = 1.0;
  if (uColor > 0.0) {
    cs = vec3(0.0); cw = 0.0;
    float sp = max(0.8, 2.2 * uRef) * (0.6 + uColorSmooth * 1.6) * (0.6 + uColor * 0.6);
    float rs = mix(0.25, 0.03, uColorDetail);
    for (int j = -3; j <= 3; j++) for (int i = -3; i <= 3; i++) {
      vec2 off = vec2(float(i), float(j)) * sp * 0.45;
      vec3 p = sqrt(max(texture(uA, uv + off * uTexel).rgb, vec3(0.0)));
      float y = dot(p, LUMA);
      float w = exp(-dot(off, off) / (2.0 * sp * sp)) * exp(-(y - y0) * (y - y0) / (2.0 * rs * rs));
      cs += (p - y) * w; cw += w;
    }
    cs /= cw;
    cs = mix(ch0, cs, min(1.0, uColor * 1.2));
  }
  vec3 p = ys + cs;
  o = vec4(p * p, 1.0);
}`;

// ---------- 3. Розмиття яскравості (для текстури / різкості) ----------
export const FS_LUMA = HEAD + `
uniform sampler2D uA; uniform vec2 uTexel; uniform int uMode; // 0: Y лін, 1: гамма-Y
out vec4 o;
void main(){ vec3 c = texture(uA, gl_FragCoord.xy * uTexel).rgb; float y = max(lum(c), 0.0); o = vec4(uMode == 1 ? toG(y) : y, 0.0, 0.0, 1.0); }`;

export const FS_BLUR = HEAD + `
uniform sampler2D uA; uniform vec2 uTexel; uniform vec2 uDir; uniform float uSigma;
out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy * uTexel;
  float s = max(uSigma, 0.3);
  int n = int(min(ceil(s * 3.0), 40.0));
  float step = 1.0;
  vec4 acc = texture(uA, uv); float wsum = 1.0;
  for (int i = 1; i <= 40; i++) {
    if (i > n) break;
    float x = float(i) * step;
    float w = exp(-x * x / (2.0 * s * s));
    acc += (texture(uA, uv + uDir * x * uTexel) + texture(uA, uv - uDir * x * uTexel)) * w;
    wsum += 2.0 * w;
  }
  o = acc / wsum;
}`;

// ---------- Аналіз: підготовка, бокс-фільтр, коефіцієнти керованого фільтра ----------
export const FS_PREP = HEAD + `
uniform sampler2D uA; uniform vec2 uTexel;
out vec4 o;
void main(){
  vec3 c = max(texture(uA, gl_FragCoord.xy * uTexel).rgb, vec3(0.0));
  float L = log2(lum(c) + 1e-4);
  o = vec4(L, L * L, min(min(c.r, c.g), c.b), lum(c));
}`;

export const FS_BOX = HEAD + `
uniform sampler2D uA; uniform vec2 uTexel; uniform vec2 uDir; uniform float uR; uniform int uMin;
out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy * uTexel;
  float st = max(1.0, uR / 24.0);
  int n = int(ceil(uR / st));
  vec4 acc = texture(uA, uv); float cnt = 1.0;
  vec4 mn = acc;
  for (int i = 1; i <= 48; i++) {
    if (i > n) break;
    vec4 a = texture(uA, uv + uDir * float(i) * st * uTexel);
    vec4 b = texture(uA, uv - uDir * float(i) * st * uTexel);
    acc += a + b; cnt += 2.0; mn = min(mn, min(a, b));
  }
  o = uMin == 1 ? mn : acc / cnt;
}`;

// Коефіцієнти: вхід — середні (mean_I, mean_II) → (a, b) для самокерованого фільтра.
export const FS_GFCOEF = HEAD + `
uniform sampler2D uA; uniform vec2 uTexel; uniform float uEps;
out vec4 o;
void main(){
  vec4 m = texture(uA, gl_FragCoord.xy * uTexel);
  float v = max(m.y - m.x * m.x, 0.0);
  float a = v / (v + uEps);
  o = vec4(a, m.x - a * m.x, 0.0, 1.0);
}`;

// Керований фільтр для серпанку: вхід (Y, t, Y·t, Y²) середні → a,b.
export const FS_HAZEPREP = HEAD + `
uniform sampler2D uPrep; uniform sampler2D uDarkMin; uniform vec2 uTexel; uniform float uA;
out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy * uTexel;
  float Y = texture(uPrep, uv).w;
  float dk = texture(uDarkMin, uv).z;
  float t = clamp(1.0 - 0.95 * dk / max(uA, 1e-3), 0.0, 1.0);
  o = vec4(Y, t, Y * t, Y * Y);
}`;
export const FS_HAZECOEF = HEAD + `
uniform sampler2D uA; uniform vec2 uTexel; uniform float uEps;
out vec4 o;
void main(){
  vec4 m = texture(uA, gl_FragCoord.xy * uTexel);
  float cov = m.z - m.x * m.y; float v = max(m.w - m.x * m.x, 0.0);
  float a = cov / (v + uEps);
  o = vec4(a, m.y - a * m.x, 0.0, 1.0);
}`;
export const FS_PACK = HEAD + `
uniform sampler2D uA; uniform sampler2D uB; uniform vec2 uTexel;
out vec4 o;
void main(){ vec2 uv = gl_FragCoord.xy * uTexel; o = vec4(texture(uA, uv).xy, texture(uB, uv).xy); }`;

// ---------- 4. Проявлення (основні налаштування + маски) ----------
export const FS_DEVELOP = HEAD + MAPPING + `
uniform sampler2D uB;        // після NR
uniform sampler2D uT;        // розмита яскравість (текстура)
uniform sampler2D uCoef;     // тон a,b + чіткість a,b (кадр q)
uniform sampler2D uHaze;     // серпанок a,b
uniform sampler2D uCurves;   // LUT кривих: рядок 0 глобальний, далі маски
uniform sampler2D uMP;       // параметри масок
uniform sampler2DArray uMR;  // растри масок (пензель / AI / глибина)
uniform sampler3D uProfLut; uniform float uProfAmt; uniform float uProfN;
uniform sampler3D uLut; uniform float uLutAmt; uniform float uLutN;
uniform vec2 uTexel;
uniform vec2 uQAsp;
uniform mat3 uPre;           // калібрування + баланс білого
uniform float uShadowTint;
uniform float uExposure, uContrast, uHighlights, uShadows, uWhites, uBlacks;
uniform float uTexture, uClarity, uDehaze; uniform vec3 uHazeA;
uniform float uVibrance, uSaturation;
uniform int uCurveOn;
uniform float uHslC[8];      // центри відтінків (рад)
uniform float uHslH[8], uHslS[8], uHslL[8];
uniform int uHslOn;
uniform int uBW; uniform float uBWMix[8];
uniform vec4 uGrade[4];      // da, db, lum, 0 для тіней/середніх/світлих/загального
uniform vec2 uGradeBB;       // blending, balance
uniform int uGradeOn;
uniform int uPCn; uniform vec4 uPC[8]; uniform vec4 uPC2[8];
uniform vec2 uDefringe;      // пурпурова, зелена
uniform int uMaskN; uniform int uMaskShow; uniform int uMaskShowIdx;
uniform float uRef;
out vec4 o;

float lutLookup(float v, int ch, int row){
  float x = clamp(v, 0.0, 1.0) * 1023.0;
  int i = int(floor(x)); float f = x - float(i);
  int i1 = min(i + 1, 1023);
  float a = texelFetch(uCurves, ivec2(i, row), 0)[ch];
  float b = texelFetch(uCurves, ivec2(i1, row), 0)[ch];
  float y = mix(a, b, f);
  if (v > 1.0) { float d = texelFetch(uCurves, ivec2(1023, row), 0)[ch] - texelFetch(uCurves, ivec2(1022, row), 0)[ch]; y += (v - 1.0) * max(d * 1023.0, 0.0); }
  if (v < 0.0) y += v;
  return y;
}
vec3 lut3(sampler3D t, float n, vec3 c){
  vec3 u = clamp(c, 0.0, 1.0) * ((n - 1.0) / n) + 0.5 / n;
  return texture(t, u).rgb;
}
vec4 mp(int row, int col){ return texelFetch(uMP, ivec2(col, row), 0); }

float compVal(int mi, int ci, vec2 q, vec3 lab, float Yg){
  int base = 5 + ci * 4;
  vec4 h = mp(mi, base); vec4 p1 = mp(mi, base + 1); vec4 p2 = mp(mi, base + 2); vec4 p3 = mp(mi, base + 3);
  int type = int(h.x + 0.5);
  float v = 0.0;
  if (type == 1) { // лінійний
    vec2 a = p1.xy * uQAsp, b = p1.zw * uQAsp, p = q * uQAsp;
    vec2 ab = b - a; float t = dot(p - a, ab) / max(dot(ab, ab), 1e-8);
    v = 1.0 - smoothstep(0.0, 1.0, t);
  } else if (type == 2) { // радіальний
    vec2 d = (q - p1.xy) * uQAsp;
    float ca = cos(p2.x), sa = sin(p2.x);
    vec2 r = vec2(ca * d.x + sa * d.y, -sa * d.x + ca * d.y) / max(p1.zw, vec2(1e-4));
    float e = length(r);
    float f = clamp(p2.y, 0.0, 1.0);
    v = 1.0 - smoothstep(1.0 - f, 1.0 + 1e-3, e);
  } else if (type == 3) { // діапазон кольору: до 3 зразків у p1,p2,p3 (L,a,b,range)
    for (int k = 0; k < 3; k++) {
      vec4 s = k == 0 ? p1 : (k == 1 ? p2 : p3);
      if (s.w <= 0.0) continue;
      vec2 dab = lab.yz - s.yz;
      float dist = length(vec3((lab.x - s.x) * 0.5, dab));
      float sc = max(length(s.yz), 0.02);
      float r = s.w * (0.03 + sc * 0.9);
      v = max(v, 1.0 - smoothstep(r * 0.45, r, dist));
    }
  } else if (type == 4) { // діапазон яскравості (гамма-Y)
    float lo = p1.x, hi = p1.y, f = max(p1.z, 0.001);
    v = smoothstep(lo - f, lo, Yg) * (1.0 - smoothstep(hi, hi + f, Yg));
  } else if (type == 5) { // растр
    v = texture(uMR, vec3(q, h.w)).r;
  } else if (type == 6) { // глибина (растр + діапазон)
    float dd = texture(uMR, vec3(q, h.w)).r;
    float lo = p1.x, hi = p1.y, f = max(p1.z, 0.001);
    v = smoothstep(lo - f, lo, dd) * (1.0 - smoothstep(hi, hi + f, dd));
  } else if (type == 7) { v = 1.0; }
  if (h.z > 0.5) v = 1.0 - v;
  return clamp(v, 0.0, 1.0);
}

float maskVal(int mi, vec2 q, vec3 lab, float Yg){
  vec4 hd = mp(mi, 0);
  int n = int(hd.x + 0.5);
  float m = 0.0;
  for (int ci = 0; ci < 8; ci++) {
    if (ci >= n) break;
    int mode = int(mp(mi, 5 + ci * 4).y + 0.5);
    float c = compVal(mi, ci, q, lab, Yg);
    if (ci == 0 && mode != 1) m = c;
    else if (mode == 0) m = max(m, c);
    else if (mode == 1) m = m * (1.0 - c);
    else m = m * c;
  }
  if (hd.y > 0.5) m = 1.0 - m;
  return clamp(m, 0.0, 1.0) * hd.z;
}

float contrastCurve(float v, float c){
  if (abs(c) < 1e-4) return v;
  const float p = 0.46;
  float k = c * 1.9;
  if (v < 0.0) return v * (1.0 - k * p);
  if (v > 1.0) return 1.0 + (v - 1.0) * (1.0 - k * (1.0 - p));
  return v + k * (v - p) * v * (1.0 - v);
}
float bell(float x, float c, float s){ float d = (x - c) / s; return exp(-0.5 * d * d); }

void main(){
  vec2 uvw = gl_FragCoord.xy * uTexel;
  vec4 src = texture(uB, uvw);
  vec3 c = max(src.rgb, vec3(0.0));
  vec2 uv = fullUV();
  vec2 q = qOf(uv);

  // --- маски ---
  float Y0 = lum(c);
  vec3 lab0 = toLab(c);
  float Yg0 = toG(clamp(Y0, 0.0, 1.0));
  float lExp = 0.0, lCon = 0.0, lHi = 0.0, lSh = 0.0, lWh = 0.0, lBk = 0.0, lTemp = 0.0, lTint = 0.0;
  float lHue = 0.0, lSat = 0.0, lTex = 0.0, lCla = 0.0, lDeh = 0.0, lShp = 0.0, lNoise = 0.0;
  float mv[8];
  float showM = 0.0;
  for (int mi = 0; mi < 8; mi++) {
    mv[mi] = 0.0;
    if (mi >= uMaskN) break;
    float m = maskVal(mi, q, lab0, Yg0);
    mv[mi] = m;
    if (uMaskShow == 1 && (uMaskShowIdx < 0 || uMaskShowIdx == mi)) showM = max(showM, m);
    if (m <= 0.0) continue;
    vec4 a = mp(mi, 1), b = mp(mi, 2), d = mp(mi, 3), e = mp(mi, 4);
    lExp += m * a.x; lCon += m * a.y; lHi += m * a.z; lSh += m * a.w;
    lWh += m * b.x; lBk += m * b.y; lTemp += m * b.z; lTint += m * b.w;
    lHue += m * d.x; lSat += m * d.y; lTex += m * d.z; lCla += m * d.w;
    lDeh += m * e.x; lShp += m * e.y; lNoise += m * e.z;
  }

  // --- калібрування, баланс білого ---
  c = uPre * c;
  if (uShadowTint != 0.0) {
    float w = 1.0 - smoothstep(0.0, 0.35, toG(clamp(lum(c), 0.0, 1.0)));
    c *= mix(vec3(1.0), vec3(1.0 + uShadowTint * 0.25, 1.0 - uShadowTint * 0.3, 1.0 + uShadowTint * 0.25), w);
  }
  if (lTemp != 0.0 || lTint != 0.0) {
    vec3 g = vec3(1.0 + 0.35 * lTemp, 1.0 - 0.3 * lTint, 1.0 - 0.35 * lTemp) ;
    g = max(g, vec3(0.05));
    c *= g / dot(g, LUMA);
  }
  // --- профіль ---
  if (uProfAmt != 0.0) {
    vec3 g = toG3(clamp(c, 0.0, 1.0));
    vec3 l = lut3(uProfLut, uProfN, g);
    vec3 over = max(c - 1.0, 0.0);
    c = toL3(clamp(g + (l - g) * uProfAmt, 0.0, 1.0)) + over;
  }
  // --- серпанок ---
  float deh = clamp(uDehaze + lDeh, -1.0, 1.0);
  if (deh != 0.0) {
    vec2 hz = texture(uHaze, q).xy;
    float t = clamp(hz.x * Y0 + hz.y, 0.05, 1.0);
    if (deh > 0.0) {
      float te = mix(1.0, t, deh);
      c = max((c - uHazeA) / max(te, 0.12) + uHazeA, vec3(0.0));
    } else {
      float te = 1.0 + deh * 0.65 * (1.0 - t * 0.5);
      c = c * te + uHazeA * (1.0 - te);
    }
  }
  // --- експозиція та локальна адаптація тонів ---
  float expo = uExposure + lExp;
  float L0 = log2(Y0 + 1e-4);
  vec4 cf = texture(uCoef, q);
  float B = cf.x * L0 + cf.y + expo;
  c *= exp2(expo);
  float sh = clamp(uShadows + lSh, -1.5, 1.5), hi = clamp(uHighlights + lHi, -1.5, 1.5);
  float dl = 0.0;
  // «Тіні»: від середніх тіней і нижче — плато (глибокі тіні теж піднімаються), біля шумового дна — згасання
  if (sh != 0.0) dl += sh * (sh > 0.0 ? 1.55 * (B < -4.6 ? smoothstep(-10.5, -8.5, B) : bell(B, -4.6, 1.3)) : 1.24 * bell(B, -4.6, 1.55));
  // «Світлі»: помірно в межах 0…1 (біле не сіріє, середні майже не рухаються), сильно — понад 1 (відновлення RAW/після експозиції)
  if (hi != 0.0) dl += hi * (hi < 0.0 ? 0.6 * smoothstep(-3.6, 0.0, B) + 1.1 * smoothstep(0.0, 1.5, B) : 0.7 * bell(B, -1.2, 1.1));
  // --- чіткість (середні частоти, керований фільтр) ---
  float cla = uClarity + lCla;
  if (cla != 0.0) {
    float Bc = cf.z * L0 + cf.w;
    float det = clamp(L0 - Bc, -2.5, 2.5);
    float mid = bell(B, -2.6, 2.0);
    dl += cla * 0.75 * det * mid;
  }
  // --- текстура (дрібні деталі) ---
  float tex = uTexture + lTex - lNoise * 0.8;
  if (tex != 0.0) {
    float yb = texture(uT, uvw).r;
    float det = clamp(L0 - log2(yb + 1e-4), -1.5, 1.5);
    dl += tex * (tex > 0.0 ? 0.9 : 0.75) * det;
  }
  c *= exp2(dl);

  // --- точки білого/чорного, контраст, криві (гамма-простір) ---
  vec3 v = vec3(toGx(c.r), toGx(c.g), toGx(c.b));
  float wh = uWhites + lWh, bk = uBlacks + lBk, con = uContrast + lCon;
  if (wh != 0.0) v += wh * 0.22 * v * smoothstep(0.2, 1.0, clamp(v, 0.0, 1.2));
  if (bk != 0.0) v += bk * 0.11 * (1.0 - smoothstep(0.0, 0.5, clamp(v, 0.0, 1.0)));
  if (con != 0.0) v = vec3(contrastCurve(v.r, con), contrastCurve(v.g, con), contrastCurve(v.b, con));
  if (uCurveOn == 1) {
    v = vec3(lutLookup(v.r, 0, 0), lutLookup(v.g, 0, 0), lutLookup(v.b, 0, 0));
    v = vec3(lutLookup(v.r, 1, 0), lutLookup(v.g, 2, 0), lutLookup(v.b, 3, 0));
  }
  for (int mi = 0; mi < 8; mi++) {
    if (mi >= uMaskN) break;
    float row = mp(mi, 0).w;
    if (row > 0.5 && mv[mi] > 0.0) {
      int r = int(row + 0.5);
      vec3 cv = vec3(lutLookup(v.r, 0, r), lutLookup(v.g, 0, r), lutLookup(v.b, 0, r));
      v = mix(v, cv, mv[mi]);
    }
  }
  c = vec3(toLx(v.r), toLx(v.g), toLx(v.b));

  // --- колір в OkLCh ---
  vec3 lab = toLab(c);
  float C = length(lab.yz);
  float h = atan(lab.z, lab.y);
  float chromaW = smoothstep(0.0, 0.035, C);
  if (uHslOn == 1 || uBW == 1) {
    float dh = 0.0, sf = 0.0, lf = 0.0, bwf = 0.0;
    for (int i = 0; i < 8; i++) {
      float c0 = uHslC[i]; float c1 = uHslC[(i + 1) % 8];
      float span = mod(c1 - c0 + 6.2831853, 6.2831853);
      float t = mod(h - c0 + 6.2831853, 6.2831853);
      if (t <= span) {
        float u = t / span;
        float w0 = cos(u * 1.5707963); w0 *= w0; float w1 = 1.0 - w0;
        int j = (i + 1) % 8;
        dh = uHslH[i] * w0 + uHslH[j] * w1;
        sf = uHslS[i] * w0 + uHslS[j] * w1;
        lf = uHslL[i] * w0 + uHslL[j] * w1;
        bwf = uBWMix[i] * w0 + uBWMix[j] * w1;
        break;
      }
    }
    if (uHslOn == 1) {
      h += dh * chromaW;
      C *= max(0.0, 1.0 + sf * chromaW);
      lab.x *= exp2(lf * 0.9 * chromaW * smoothstep(0.0, 0.12, length(lab.yz)));
    }
    if (uBW == 1) {
      lab.x *= exp2(bwf * 1.2 * smoothstep(0.0, 0.1, length(lab.yz)));
      C = 0.0;
    }
  }
  // точковий колір
  for (int i = 0; i < 8; i++) {
    if (i >= uPCn) break;
    vec4 a = uPC[i]; vec4 b = uPC2[i];
    float dh2 = abs(mod(h - a.z + 3.14159265, 6.2831853) - 3.14159265);
    float r = max(a.w, 0.02);
    float w = exp(-0.5 * (pow(dh2 / (0.5 * r), 2.0) + pow((C - a.y) / (0.09 * r + 0.02), 2.0) + pow((lab.x - a.x) / (0.35 * r + 0.05), 2.0)));
    w *= smoothstep(0.0, 0.02, C);
    h += b.x * w; C *= max(0.0, 1.0 + b.y * w); lab.x *= exp2(b.z * 0.8 * w);
  }
  // вібрація / насиченість
  float vib = uVibrance; float sat = uSaturation + lSat;
  if (vib != 0.0) {
    float skin = exp(-0.5 * pow((mod(h - 0.95 + 3.14159265, 6.2831853) - 3.14159265) / 0.35, 2.0));
    float k = vib > 0.0 ? (1.0 - smoothstep(0.0, 0.22, C)) * (1.0 - 0.8 * skin) : 1.0;
    C *= max(0.0, 1.0 + vib * k * 1.1);
  }
  if (sat != 0.0) C *= max(0.0, 1.0 + sat);
  if (lHue != 0.0) h += lHue * 0.5;
  lab.yz = C * vec2(cos(h), sin(h));
  // колірна градація
  if (uGradeOn == 1) {
    float L = lab.x;
    float bal = uGradeBB.y; float bl = uGradeBB.x;
    float wdt = 0.06 + bl * 0.34;
    float p1 = 0.36 + bal * 0.22, p2 = 0.68 + bal * 0.22;
    float wS = 1.0 - smoothstep(p1 - wdt, p1 + wdt, L);
    float wH = smoothstep(p2 - wdt, p2 + wdt, L);
    float wM = clamp(1.0 - wS - wH, 0.0, 1.0);
    vec3 g = uGrade[0].xyz * wS + uGrade[1].xyz * wM + uGrade[2].xyz * wH + uGrade[3].xyz;
    float lw = smoothstep(0.0, 0.25, L);
    lab.yz += g.xy * lw;
    lab.x *= exp2(g.z);
  }
  // облямівка
  if (uDefringe.x + uDefringe.y > 0.0) {
    float yb = texture(uT, uvw).r;
    // межа: велика різниця яскравості серед сусідів (облямівка сама має проміжну яскравість)
    float mn = 1e9, mx = 0.0;
    for (int k = 0; k < 8; k++) {
      float a = float(k) * 0.7853982; float rr = k < 4 ? 1.5 : 3.0;
      float yy = max(lum(texture(uB, uvw + vec2(cos(a), sin(a)) * rr * uTexel).rgb), 1e-4);
      mn = min(mn, yy); mx = max(mx, yy);
    }
    float edge = max(smoothstep(0.15, 0.8, abs(L0 - log2(yb + 1e-4))), smoothstep(0.8, 2.0, log2(mx / mn)));
    float Cx = length(lab.yz); float hh = atan(lab.z, lab.y);
    float purple = exp(-0.5 * pow((mod(hh - 5.4 + 3.14159265, 6.2831853) - 3.14159265) / 0.45, 2.0));
    float green = exp(-0.5 * pow((mod(hh - 2.4 + 3.14159265, 6.2831853) - 3.14159265) / 0.4, 2.0));
    float k = 1.0 - edge * clamp(uDefringe.x * purple + uDefringe.y * green, 0.0, 1.0);
    lab.yz *= k;
  }
  c = fromLab(lab);
  // творчий LUT (.cube): у просторі sRGB
  if (uLutAmt != 0.0) {
    const mat3 P3_TO_SRGB = mat3(1.2249401, -0.0420569, -0.0196376, -0.2249404, 1.0420571, -0.0786361, 0.0, 0.0, 1.0982735);
    const mat3 SRGB_TO_P3 = mat3(0.8224621, 0.0331941, 0.0170827, 0.1775380, 0.9668058, 0.0723974, 0.0, 0.0, 0.9105199);
    vec3 s = P3_TO_SRGB * c;
    vec3 g = toG3(clamp(s, 0.0, 1.0));
    vec3 l = lut3(uLut, uLutN, g);
    vec3 r = toL3(clamp(g + (l - g) * uLutAmt, 0.0, 1.0));
    c = SRGB_TO_P3 * (r + (s - clamp(s, 0.0, 1.0)) * (1.0 - min(uLutAmt, 1.0)));
  }
  if (uMaskShow == 1) {
    vec3 g = vec3(lum(c));
    c = mix(g * 0.6, vec3(0.9, 0.12, 0.08), showM * 0.75);
  }
  o = vec4(c, lShp);
}`;

// ---------- 5. Фінал: різкість, віньєтка, зерно, вихідне кодування ----------
export const FS_FINAL = HEAD + MAPPING + `
uniform sampler2D uC; uniform sampler2D uS; // проявлене, розмита гамма-яскравість
uniform vec4 uOut;   // x0,y0 у робочій текстурі (px), масштаб читання (робочі px / вихідні px)
uniform vec2 uCTexel;
uniform float uSharp, uSharpDetail, uSharpMask;
uniform float uOutSharp; // різкість для виводу: на масштабі пікселя результату
uniform vec4 uVig;   // сила, середина, округлість, розтушування
uniform float uVigHi;
uniform vec3 uGrain; // сила, розмір, шорсткість
uniform float uWhiteMax;
uniform int uOutSRGB;
uniform int uClip;
uniform int uDither;
uniform float uRef;
uniform float uGrainSeed;
uniform vec4 uVP; uniform int uFlip; uniform int uNanCheck;
out vec4 o;
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i), b = hash12(i + vec2(1, 0)), c = hash12(i + vec2(0, 1)), d = hash12(i + vec2(1, 1));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
void main(){
  vec2 lc = gl_FragCoord.xy - uVP.xy;
  if (uFlip == 1) lc.y = uVP.w - lc.y;
  vec2 wp = uOut.xy + lc * uOut.z;
  vec2 uvw = wp * uCTexel;
  vec4 src = texture(uC, uvw);
  vec3 c = src.rgb;
  bool bad = any(isnan(src)) || any(isinf(src));
  vec2 uv = (uWork.xy + wp) / uFull;
  // різкість
  float amt = uSharp + src.a * 0.8;
  if (amt > 0.0) {
    float Y = max(lum(c), 0.0); float vY = toG(Y);
    float vb = texture(uS, uvw).r;
    float d = vY - vb;
    float lim = mix(0.035, 0.4, uSharpDetail);
    d = clamp(d, -lim, lim) * mix(1.0, 1.35, uSharpDetail);
    float m = 1.0;
    if (uSharpMask > 0.0) {
      vec2 tx = uCTexel * max(1.0, uRef);
      float gx = texture(uS, uvw + vec2(tx.x, 0)).r - texture(uS, uvw - vec2(tx.x, 0)).r;
      float gy = texture(uS, uvw + vec2(0, tx.y)).r - texture(uS, uvw - vec2(0, tx.y)).r;
      float gm = length(vec2(gx, gy));
      float th = uSharpMask * 0.06;
      m = smoothstep(th * 0.5, th * 1.5 + 1e-4, gm);
    }
    float nv = vY + amt * 1.6 * d * m;
    float nY = toL(max(nv, 0.0));
    c *= Y > 1e-5 ? nY / Y : 1.0;
  }
  if (uOutSharp > 0.0) {
    vec2 t = uCTexel * max(uOut.z, 1.0);
    float Y = max(lum(c), 0.0); float vY = toG(Y);
    float nb = toG(max(lum(texture(uC, uvw + vec2(t.x, 0.0)).rgb), 0.0)) + toG(max(lum(texture(uC, uvw - vec2(t.x, 0.0)).rgb), 0.0))
             + toG(max(lum(texture(uC, uvw + vec2(0.0, t.y)).rgb), 0.0)) + toG(max(lum(texture(uC, uvw - vec2(0.0, t.y)).rgb), 0.0));
    float d = clamp(vY - nb * 0.25, -0.1, 0.1);
    float nY = toL(max(vY + uOutSharp * 1.4 * d, 0.0));
    c *= Y > 1e-5 ? nY / Y : 1.0;
  }
  // віньєтка після кадрування
  if (uVig.x != 0.0) {
    vec2 p = (uv - 0.5) * 2.0;
    float asp = uFull.x / uFull.y;
    float rnd = uVig.z; // −1..1
    vec2 sc = mix(vec2(1.0), asp > 1.0 ? vec2(1.0, 1.0 / asp) : vec2(asp, 1.0), clamp(rnd, 0.0, 1.0));
    vec2 pp = p * sc;
    float ex = mix(2.0, rnd < 0.0 ? 2.0 + (-rnd) * 6.0 : 2.0, 1.0);
    float r = pow(pow(abs(pp.x), ex) + pow(abs(pp.y), ex), 1.0 / ex);
    float mid = mix(1.25, 0.15, uVig.y);
    float fe = max(uVig.w, 0.02);
    float w = smoothstep(mid - fe * 0.9, mid + fe * 0.9, r * 1.0);
    if (uVig.x < 0.0) {
      float hp = uVigHi * smoothstep(0.6, 1.0, toG(clamp(lum(c), 0.0, 1.0)));
      c *= exp2(uVig.x * 2.2 * w * (1.0 - hp));
    } else {
      vec3 g = toG3(clamp(c, 0.0, 1.0));
      g = mix(g, vec3(1.0), uVig.x * 0.85 * w);
      c = toL3(g);
    }
  }
  // м'яке стиснення світлих
  if (uWhiteMax > 1.0) {
    float k = 0.8; float M = (uWhiteMax - k) / (1.0 - k);
    vec3 d = max((c - k) / (1.0 - k), 0.0);
    vec3 g = d / (1.0 + d * (M - 1.0) / M);
    c = mix(c, k + (1.0 - k) * g, step(k, c));
  }
  // вихідний простір і гамут
  if (uOutSRGB == 1) c = mat3(1.2249401, -0.0420569, -0.0196376, -0.2249404, 1.0420571, -0.0786361, 0.0, 0.0, 1.0982735) * c;
  float Yl = lum(c);
  float mn = min(min(c.r, c.g), c.b);
  if (mn < 0.0 && Yl > 0.0) { float t = Yl / max(Yl - mn, 1e-6); c = Yl + (c - Yl) * t; }
  float mx = max(max(c.r, c.g), c.b);
  if (mx > 1.0) { float Yc = clamp(Yl, 0.0, 1.0); float t = (1.0 - Yc) / max(mx - Yc, 1e-6); c = Yc + (c - Yc) * clamp(t, 0.0, 1.0); }
  bool hiClip = mx >= 0.999; bool loClip = max(max(c.r, c.g), c.b) <= 0.0005;
  vec3 g = toG3(clamp(c, 0.0, 1.0));
  // зерно (у координатах кадру → однакове на будь-якій роздільності)
  if (uGrain.x > 0.0) {
    float sz = mix(1.0 / 1400.0, 1.0 / 300.0, uGrain.y);
    vec2 gp = uv * uFull / max(uFull.x, uFull.y) / sz;
    float n = vnoise(gp + uGrainSeed) - 0.5;
    float n2 = vnoise(gp * 2.7 + 17.0) - 0.5;
    n = mix(n, n * 0.6 + n2 * 0.8, uGrain.z);
    float lw = 4.0 * (dot(g, vec3(0.3333)) * (1.0 - dot(g, vec3(0.3333)))) * 0.8 + 0.2;
    g = clamp(g + n * uGrain.x * 0.22 * lw, 0.0, 1.0);
  }
  if (uClip == 1) {
    if (hiClip) g = vec3(1.0, 0.15, 0.15);
    else if (loClip) g = vec3(0.15, 0.35, 1.0);
  }
  if (uDither == 1) {
    float r1 = hash12(gl_FragCoord.xy + uWork.xy * 1.37), r2 = hash12(gl_FragCoord.yx * 1.71 + 3.1 + uWork.yx);
    g += (r1 + r2 - 1.0) / 255.0;
  }
  if (uNanCheck == 1 && (bad || any(isnan(g)) || any(isinf(g)))) g = vec3(1.0, 0.0, 1.0);
  o = vec4(g, 1.0);
}`;

// Простий показ текстури (до/після, кадрування з поворотом у режимі редагування)
export const FS_COPY = HEAD + `
uniform sampler2D uA; uniform vec4 uRect; out vec4 o;
void main(){ o = texture(uA, uRect.xy + vUV * uRect.zw); }`;

// Растеризація мазків пензля (інстансовані кола)
export const VS_DAB = `#version 300 es
in vec2 aPos;
in vec4 aDab;   // x, y (q), r (у частках висоти... нормовано до max), feather
in vec4 aDab2;  // flow, density, erase, auto
uniform vec2 uAsp;
out vec2 vP; out vec4 vD; out vec4 vD2;
void main(){
  vec2 r = vec2(aDab.z) / uAsp;
  vec2 p = aDab.xy + aPos * r;
  vP = aPos; vD = aDab; vD2 = aDab2;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
export const FS_DAB = `#version 300 es
precision highp float;
in vec2 vP; in vec4 vD; in vec4 vD2;
uniform sampler2D uGuide; uniform int uUseGuide; uniform vec3 uRefLab;
out vec4 o;
void main(){
  float d = length(vP);
  if (d > 1.0) discard;
  float f = clamp(vD.w, 0.0, 1.0);
  float a = 1.0 - smoothstep(1.0 - f, 1.0, d);
  a *= vD2.x;
  o = vec4(vD2.y, 0.0, 0.0, a);
}`;

// ---------- Розмиття за картою глибини (об'єктив) ----------
// Кружок нерезкості (CoC, px робочої текстури) з глибини: 0 — у зоні різкості, uLB.x — найбільший радіус.
const LB_COC = `
uniform sampler2DArray uMR; uniform float uDepthLayer;
uniform vec4 uLB; // R (px), фокус 0..1, глибина різкості 0..1, м'якість
float depthAt(vec2 uv){ return texture(uMR, vec3(qOf(uv), uDepthLayer)).r; }
float cocAt(vec2 uv){ float d = depthAt(uv); return uLB.x * smoothstep(0.0, uLB.w, abs(d - uLB.y) - uLB.z * 0.5); }
`;
// 1) зменшення у f разів: колір блоку без різких (ближчих до фокуса) пікселів + CoC центру
export const FS_LB_DOWN = HEAD + MAPPING + LB_COC + `
uniform sampler2D uA; uniform vec2 uTexel; uniform float uF;
out vec4 o;
void main(){
  vec2 base = (gl_FragCoord.xy - 0.5) * uF; // лівий нижній кут блоку (px робочої текстури)
  vec2 cuv = (uWork.xy + base + 0.5 * uF) / uFull;
  float cc = cocAt(cuv);
  vec3 acc = vec3(0.0); float ws = 0.0;
  int n = int(min(uF, 4.0));
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    if (i >= n || j >= n) continue;
    vec2 p = base + (vec2(i, j) + 0.5) * (uF / float(n));
    vec2 uv = (uWork.xy + p) / uFull;
    float c = cocAt(uv);
    float w = c >= cc * 0.5 ? 1.0 : 0.03; // різкий об'єкт не «розтікається» у фон
    acc += texture(uA, p * uTexel).rgb * w; ws += w;
  }
  o = vec4(acc / max(ws, 1e-5), cc);
}`;
// 2) збирання диска (золотий кут): точка входить, якщо її власний кружок досягає центру
export const FS_LB_GATHER = HEAD + `
uniform sampler2D uL; uniform vec2 uTexel; uniform float uF;
out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy * uTexel;
  vec4 c0 = texture(uL, uv);
  float rc = c0.a / uF;
  if (rc < 0.5) { o = c0; return; }
  vec3 acc = c0.rgb; float ws = 1.0;
  const int N = 72;
  float rot = hash12(gl_FragCoord.xy) * 6.2831853;
  for (int k = 0; k < N; k++) {
    float t = (float(k) + 0.5) / float(N);
    float r = rc * sqrt(t);
    float a = float(k) * 2.3999632 + rot;
    vec2 off = vec2(cos(a), sin(a)) * r;
    vec4 s = texture(uL, uv + off * uTexel);
    float w = smoothstep(r - 1.0, r, s.a / uF);
    acc += s.rgb * w; ws += w;
  }
  o = vec4(acc / ws, c0.a);
}`;
// 3) змішування: різкий оригінал ↔ розмитий шар за CoC пікселя
export const FS_LB_COMP = HEAD + MAPPING + LB_COC + `
uniform sampler2D uA; uniform sampler2D uL; uniform vec2 uTexel; uniform vec2 uLTexel; uniform float uF;
out vec4 o;
void main(){
  vec2 uvw = gl_FragCoord.xy * uTexel;
  vec4 a = texture(uA, uvw);
  vec2 uv = fullUV();
  float c = cocAt(uv);
  vec3 b = texture(uL, gl_FragCoord.xy / uF * uLTexel).rgb;
  float t = smoothstep(0.35, max(uF, 1.5), c);
  o = vec4(mix(a.rgb, b, t), a.a);
}`;
