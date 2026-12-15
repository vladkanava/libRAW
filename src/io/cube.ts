// Парсер .cube (3D і 1D LUT). Результат — 3D LUT n³, r змінюється найшвидше.
export interface Cube { title: string; n: number; data: Float32Array; notes: string[] }

export function parseCube(text: string): Cube {
  let title = ''; let n3 = 0; let n1 = 0; const dmin = [0, 0, 0], dmax = [1, 1, 1];
  const vals: number[] = []; const notes: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const up = line.toUpperCase();
    if (up.startsWith('TITLE')) { title = line.replace(/^TITLE\s*/i, '').replace(/^"|"$/g, ''); continue; }
    if (up.startsWith('LUT_3D_SIZE')) { n3 = parseInt(line.split(/\s+/)[1]); continue; }
    if (up.startsWith('LUT_1D_SIZE')) { n1 = parseInt(line.split(/\s+/)[1]); continue; }
    if (up.startsWith('DOMAIN_MIN')) { line.split(/\s+/).slice(1, 4).forEach((v, i) => (dmin[i] = +v)); continue; }
    if (up.startsWith('DOMAIN_MAX')) { line.split(/\s+/).slice(1, 4).forEach((v, i) => (dmax[i] = +v)); continue; }
    if (up.startsWith('LUT_3D_INPUT_RANGE') || up.startsWith('LUT_1D_INPUT_RANGE')) { const p = line.split(/\s+/); dmin.fill(+p[1]); dmax.fill(+p[2]); continue; }
    if (/^[A-Z_]+/.test(up) && !/^[-+.\d]/.test(line)) { notes.push(`Невідоме поле: ${line.split(/\s+/)[0]}`); continue; }
    const p = line.split(/\s+/).map(Number);
    if (p.length >= 3 && p.slice(0, 3).every(isFinite)) vals.push(p[0], p[1], p[2]);
  }
  const norm = (v: number, i: number) => (v - dmin[i]) / Math.max(1e-6, dmax[i] - dmin[i]);
  if (n3 > 1) {
    if (n3 > 129) throw new Error('Завеликий LUT');
    if (vals.length < n3 * n3 * n3 * 3) throw new Error(`LUT неповний: ${vals.length / 3} з ${n3 ** 3} точок`);
    const data = new Float32Array(n3 * n3 * n3 * 3);
    for (let i = 0; i < data.length; i++) data[i] = vals[i];
    if (dmin.some((v) => v !== 0) || dmax.some((v) => v !== 1)) notes.push('Діапазон DOMAIN враховано лише для вихідних значень');
    return { title, n: n3, data, notes };
  }
  if (n1 > 1) {
    if (vals.length < n1 * 3) throw new Error('1D LUT неповний');
    // 1D → 3D (33³)
    const n = 33; const data = new Float32Array(n * n * n * 3);
    const look = (x: number, ch: number) => { const f = Math.min(1, Math.max(0, norm(x, ch))) * (n1 - 1); const i = Math.min(n1 - 2, Math.floor(f)); const t = f - i; return vals[i * 3 + ch] * (1 - t) + vals[(i + 1) * 3 + ch] * t; };
    for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
      const o = ((b * n + g) * n + r) * 3;
      data[o] = look(r / (n - 1), 0); data[o + 1] = look(g / (n - 1), 1); data[o + 2] = look(b / (n - 1), 2);
    }
    notes.push('1D LUT перетворено на 3D');
    return { title, n, data, notes };
  }
  throw new Error('Не знайдено LUT_3D_SIZE чи LUT_1D_SIZE');
}

export function f32ToB64(a: Float32Array): string {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToF32(s: string): Float32Array {
  const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return new Float32Array(u.buffer);
}
