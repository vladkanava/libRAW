// Кодування у Web Worker (WASM: MozJPEG / PNG).
import encodeJpeg from '@jsquash/jpeg/encode';
import encodePng from '@jsquash/png/encode';

interface Job { id: number; format: 'jpeg' | 'png' | 'png16'; w: number; h: number; data: ArrayBuffer; quality: number }

self.onmessage = async (e: MessageEvent<Job>) => {
  const { id, format, w, h, data, quality } = e.data;
  try {
    let out: ArrayBuffer;
    if (format === 'jpeg') {
      const img = { data: new Uint8ClampedArray(data), width: w, height: h, colorSpace: 'srgb' } as unknown as ImageData;
      out = await encodeJpeg(img, { quality, progressive: true, optimize_coding: true, chroma_subsample: quality >= 90 ? 1 : 2, auto_subsample: false });
    } else if (format === 'png16') {
      out = await encodePng({ data: new Uint16Array(data), width: w, height: h }, { bitDepth: 16 });
    } else {
      const img = { data: new Uint8ClampedArray(data), width: w, height: h, colorSpace: 'srgb' } as unknown as ImageData;
      out = await encodePng(img);
    }
    (self as unknown as Worker).postMessage({ id, ok: true, data: out }, [out]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String((err as Error)?.message ?? err) });
  }
};
