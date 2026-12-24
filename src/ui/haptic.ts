// Легка вібрація. iOS Safari (18+) не має navigator.vibrate, але дає системний «тік», коли перемикається
// <input type="checkbox" switch> — перемикаємо прихований через його <label>. Android — navigator.vibrate.
let lab: HTMLLabelElement | null = null; let lastT = 0;

export function haptic(selection = false) {
  const now = performance.now(); if (selection && now - lastT < 45) return; lastT = now;
  document.dispatchEvent(new CustomEvent('proyavka:haptic', { detail: { selection } }));
  try { (navigator as Navigator & { vibrate?: (p: number) => boolean }).vibrate?.(selection ? 4 : 8); } catch { /* немає */ }
  if (!lab) {
    lab = document.createElement('label'); lab.setAttribute('aria-hidden', 'true');
    lab.style.cssText = 'position:fixed;left:-100px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
    const inp = document.createElement('input'); inp.type = 'checkbox'; inp.setAttribute('switch', ''); inp.tabIndex = -1;
    lab.append(inp); document.body.append(lab);
  }
  lab.click();
}
