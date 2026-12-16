// Декодування RAW у Worker: LibRaw (WebAssembly, без потоків) → лінійний XYZ 16 біт.
interface Req { id: number; base: string; buf: ArrayBuffer; half: boolean }
interface LibRawModule {
  HEAPU8: Uint8Array; _malloc(n: number): number; _free(p: number): void; UTF8ToString(p: number): string;
  _lr_open(p: number, n: number): number; _lr_process(h: number): number; _lr_close(): void;
  _lr_width(): number; _lr_height(): number; _lr_colors(): number; _lr_bits(): number; _lr_data(): number; _lr_info(): number; _lr_strerror(e: number): number;
}
let mod: Promise<LibRawModule> | null = null;

self.onmessage = async (e: MessageEvent<Req>) => {
  const { id, base, buf, half } = e.data;
  try {
    if (!mod) mod = import(/* @vite-ignore */ base + 'libraw/libraw.js').then((m) => m.default() as Promise<LibRawModule>);
    const M = await mod;
    const n = buf.byteLength; const p = M._malloc(n);
    if (!p) throw new Error('Недостатньо пам’яті для файлу');
    M.HEAPU8.set(new Uint8Array(buf), p);
    let r = M._lr_open(p, n);
    if (r === 0) r = M._lr_process(half ? 1 : 0);
    if (r !== 0) { const msg = M.UTF8ToString(M._lr_strerror(r)); M._lr_close(); M._free(p); throw new Error(msg || 'код ' + r); }
    const w = M._lr_width(), h = M._lr_height(), colors = M._lr_colors(), bits = M._lr_bits();
    if (colors !== 3 || bits !== 16) { M._lr_close(); M._free(p); throw new Error(`непідтримуваний вихід (${colors} канали, ${bits} біт)`); }
    const d = M._lr_data();
    const rgb = new Uint16Array(M.HEAPU8.slice(d, d + w * h * 6).buffer);
    const info = JSON.parse(M.UTF8ToString(M._lr_info()));
    M._lr_close(); M._free(p);
    (self as unknown as Worker).postMessage({ id, w, h, rgb, info }, [rgb.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String((err as Error)?.message ?? err) });
  }
};
