// Сегменти, що не вміщаються (великий шрифт, вузький екран): згасання краю там, де є продовження,
// і вибраний варіант завжди в полі зору.
const seen = new WeakSet<Element>();
const ro = new ResizeObserver((es) => { for (const e of es) update(e.target as HTMLElement); });

function update(s: HTMLElement) {
  // ширина самих варіантів (не пігулки, що може тимчасово виходити за край)
  const bs = [...s.children].filter((e) => e.tagName === 'BUTTON') as HTMLElement[];
  const over = bs.length > 0 && bs[bs.length - 1].offsetLeft + bs[bs.length - 1].offsetWidth - bs[0].offsetLeft > s.clientWidth - 4;
  s.classList.toggle('scroll', over);
  s.classList.toggle('ovf-r', over && s.scrollLeft + s.clientWidth < s.scrollWidth - 2);
  s.classList.toggle('ovf-l', over && s.scrollLeft > 2);
}
function reveal(s: HTMLElement) {
  const on = s.querySelector<HTMLElement>('button.on'); if (!on || !s.classList.contains('scroll')) return;
  const l = on.offsetLeft - s.offsetLeft, r = l + on.offsetWidth;
  if (l < s.scrollLeft || r > s.scrollLeft + s.clientWidth) s.scrollLeft = Math.max(0, l - (s.clientWidth - on.offsetWidth) / 2);
}
function attach(s: HTMLElement) {
  if (seen.has(s)) return; seen.add(s);
  ro.observe(s);
  s.addEventListener('scroll', () => update(s), { passive: true });
  update(s); requestAnimationFrame(() => { update(s); reveal(s); });
}

export function watchSegs() {
  const scan = (n: ParentNode) => n.querySelectorAll<HTMLElement>('.seg').forEach(attach);
  scan(document);
  new MutationObserver((ms) => {
    for (const m of ms) for (const n of m.addedNodes) if (n instanceof HTMLElement) { if (n.classList.contains('seg')) attach(n); scan(n); }
    for (const m of ms) if (m.type === 'attributes' && (m.target as Element).matches?.('.seg > button.on')) reveal((m.target as Element).parentElement as HTMLElement);
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
}
