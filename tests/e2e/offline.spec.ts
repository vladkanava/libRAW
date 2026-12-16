import { test, expect } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

// Справжній офлайн: окремий статичний сервер dist/, який зупиняється після першого відкриття
// (у WebKit емуляція setOffline блокує й відповіді service worker, тож перевіряємо так — однаково для обох рушіїв).
const PORT = 4181;
const URL = `http://localhost:${PORT}/libRAW/`;
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
function startServer(): Promise<http.Server> {
  const root = path.resolve('dist');
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (!u.startsWith('/libRAW/')) { res.writeHead(404); res.end(); return; }
    let f = path.join(root, u.slice('/libRAW/'.length));
    if (!f.startsWith(root)) { res.writeHead(403); res.end(); return; }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((r) => srv.listen(PORT, () => r(srv)));
}
function stop(s: http.Server) { s.closeAllConnections?.(); s.close(); }

test('офлайн без сервера: відкриття, правка, AI-маска й карта глибини з кешу', async ({ page }) => {
  test.setTimeout(240000);
  const srv = await startServer();
  try {
    await page.goto(URL);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
    // дочекатися, доки весь precache (моделі, WASM) буде в кеші
    await page.waitForFunction(async () => { const ks = await caches.keys(); if (!ks.length) return false; const c = await caches.open(ks[0]); const k = await c.keys(); return k.some((r) => r.url.includes('depth_anything')) && k.some((r) => r.url.includes('ort-wasm')); }, null, { timeout: 120000, polling: 1000 });
  } finally { stop(srv); }
  await new Promise((r) => setTimeout(r, 800));
  expect(await fetch(URL).then(() => 'up', () => 'down')).toBe('down');
  await page.reload();
  await expect(page.locator('.top')).toBeVisible();
  const fc = page.waitForEvent('filechooser');
  await page.getByTestId('import').click();
  (await fc).setFiles(path.resolve('tests/fixtures/pd-portrait.jpg'));
  await page.locator('.cell').first().click({ timeout: 60000 });
  await expect(page.locator('.msg')).toBeHidden({ timeout: 60000 });
  await page.evaluate(() => { const ed = (window as any).app.editor; ed.setRecipe({ ...ed.recipe, exposure: 0.4 }, 'test'); });
  await page.locator('.tab[data-tool="masks"]').scrollIntoViewIfNeeded();
  await page.locator('.tab[data-tool="masks"]').click();
  await page.getByTestId('mask-ai-person').click();
  await page.waitForFunction(() => { const ed = (window as any).app.editor; const m = ed.recipe.masks[0]; return m && ed.ren.layerOf.has(m.comps[0].id); }, null, { timeout: 120000 });
  await page.getByLabel('Нова маска').click();
  await page.getByTestId('mask-depth').last().click();
  await page.waitForFunction(() => { const ed = (window as any).app.editor; const m = ed.recipe.masks[1]; return m && ed.ren.layerOf.has(m.comps[0].id); }, null, { timeout: 120000 });
  await page.screenshot({ path: 'tests/out/offline.png' });
});
