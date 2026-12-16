import './styles.css';
import { App } from './ui/app';
import { Renderer } from './gl/renderer';
import * as R from './core/recipe';
import * as G from './core/geometry';
import { openFull } from './io/decode';
(window as unknown as { __px: unknown }).__px = { Renderer, R, G, openFull };

function fatal(msg: string) {
  document.getElementById('app')!.innerHTML = `<div class="empty"><b>Не вдалося запустити</b>${msg}</div>`;
}

(async () => {
  try {
    const app = new App();
    (window as unknown as { app: App }).app = app;
    await app.start();
  } catch (e) {
    console.error(e);
    fatal(String((e as Error | null)?.message || e));
  }
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    const { registerSW } = await import('virtual:pwa-register');
    registerSW({ immediate: true });
  }
})();
