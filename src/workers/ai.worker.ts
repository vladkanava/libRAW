// AI-сегментація у Web Worker (див. core/segment.ts).
import { segmentTargets, webglAvailable, type SegTarget } from '../core/segment';

interface Req { id: number; base: string; w: number; h: number; rgba: Uint8ClampedArray; targets: SegTarget[] }

// Завантажувач MediaPipe очікує importScripts, а модульний воркер його не має: виконуємо скрипт у глобальній області.
const g = self as unknown as { importScripts: (...u: string[]) => void };
g.importScripts = (...urls: string[]) => {
  for (const u of urls) {
    const x = new XMLHttpRequest(); x.open('GET', u, false); x.send();
    if (x.status !== 200 && x.status !== 0) throw new Error('Не вдалося завантажити ' + u);
    (0, eval)(x.responseText);
  }
};

self.onmessage = async (e: MessageEvent<Req>) => {
  const { id, base, w, h, rgba, targets } = e.data;
  try {
    // MediaPipe потребує WebGL для постобробки масок навіть із CPU-делегатом
    if (!webglAvailable()) { (self as unknown as Worker).postMessage({ id, w, h, error: 'no-webgl-in-worker' }); return; }
    const { masks, stats } = await segmentTargets(base, w, h, rgba, targets);
    (self as unknown as Worker).postMessage({ id, w, h, masks, stats }, Object.values(masks).map((u) => u.buffer));
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, w, h, error: String((err as Error)?.message ?? err) });
  }
};
