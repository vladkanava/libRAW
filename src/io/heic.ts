// Резервне декодування HEIC через libheif (WASM, LGPL-3.0) — коли браузер не вміє HEIC сам.
// На iPhone Safari декодує HEIC нативно, тож цей модуль завантажується лише за потреби.

interface HeifImage { get_width(): number; get_height(): number; display(d: { data: Uint8ClampedArray; width: number; height: number }, cb: (r: unknown) => void): void }

export async function decodeHeicWasm(blob: Blob): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const mod = await import('libheif-js/libheif-wasm/libheif-bundle.mjs');
  const factory = (mod as { default: () => unknown }).default;
  const lib = (typeof factory === 'function' ? await factory() : factory) as { HeifDecoder: new () => { decode(b: Uint8Array): HeifImage[] } };
  const dec = new lib.HeifDecoder();
  const imgs = dec.decode(new Uint8Array(await blob.arrayBuffer()));
  if (!imgs.length) throw new Error('HEIC: немає зображень');
  const im = imgs[0];
  const width = im.get_width(), height = im.get_height();
  const data = new Uint8ClampedArray(width * height * 4);
  await new Promise<void>((res, rej) => im.display({ data, width, height }, (r) => (r ? res() : rej(new Error('HEIC: помилка декодування')))));
  return { data, width, height };
}
