// Динамічний шрифт iOS: Safari віддає системний розмір тексту (Налаштування → Екран → Розмір тексту) через
// `font: -apple-system-body` (типово 17 pt). Усі шрифти інтерфейсу — у rem, тож масштабуємо корінь.
// Межі 0.88–1.35: найбільші «спеціальні» розміри не розривають панелі (як вкладки в системних застосунках).
export const TS_MIN = 0.88, TS_MAX = 1.35;

export function applyTextScale() {
  let p = document.getElementById('fs-probe');
  if (!p) {
    p = document.createElement('div'); p.id = 'fs-probe'; p.setAttribute('aria-hidden', 'true');
    // font-size 17px — запасне значення там, де -apple-system-body не підтримується
    p.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;left:0;top:0;font-size:17px;font:-apple-system-body';
    p.textContent = 'A';
    document.documentElement.appendChild(p);
  }
  const px = parseFloat(getComputedStyle(p).fontSize) || 17;
  const s = Math.min(TS_MAX, Math.max(TS_MIN, px / 17));
  document.documentElement.style.fontSize = `${16 * s}px`;
  document.documentElement.style.setProperty('--ts', String(s));
  return s;
}

export function watchTextScale() {
  applyTextScale();
  // після зміни розміру тексту в налаштуваннях iOS повертає застосунок на передній план
  document.addEventListener('visibilitychange', () => { if (!document.hidden) applyTextScale(); });
  addEventListener('resize', () => applyTextScale());
}
