// The Dock player's one colour: the cover's own, dark enough for white words on it. Pure.
const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

const MOST = 0.085; // white stands at least 7.7 to 1 on it

export function dockColor(rgb) {
  const top = Math.max(...rgb, 0.01);
  let c = rgb.map((v) => (v / top) * 0.62);
  while (luminance(c) > MOST) c = c.map((v) => v * 0.94);
  return `rgb(${c.map((v) => Math.round(v * 255)).join(', ')})`;
}
