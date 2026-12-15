export function getPath(o: unknown, path: string): unknown {
  let cur = o as Record<string, unknown>;
  for (const k of path.split('.')) { if (cur == null) return undefined; cur = cur[k] as Record<string, unknown>; }
  return cur;
}
export function setPath(o: unknown, path: string, v: unknown) {
  const ks = path.split('.');
  let cur = o as Record<string, unknown>;
  for (let i = 0; i < ks.length - 1; i++) cur = cur[ks[i]] as Record<string, unknown>;
  cur[ks[ks.length - 1]] = v;
}
