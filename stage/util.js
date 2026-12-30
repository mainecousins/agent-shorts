export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (x) => {
  x = clamp(x);
  return x * x * (3 - 2 * x);
};
/** fast out, long settle */
export const snap = (x) => 1 - Math.pow(1 - clamp(x), 4);
/** 0..1 window that eases in at a and out at b */
export const win = (t, a, b, i = 0.3, o = 0.3) => smooth((t - a) / i) * (1 - smooth((t - b) / o));
export function rng(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** smooth noise in -1..1 */
export function noise(t, seed = 0) {
  const h = (i) => {
    const x = Math.sin((i + seed * 57.3) * 127.1) * 43758.5453;
    return (x - Math.floor(x)) * 2 - 1;
  };
  const i = Math.floor(t);
  return lerp(h(i), h(i + 1), smooth(t - i));
}
