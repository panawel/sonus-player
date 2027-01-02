// A song's cover made ready for the stage: a square bitmap, and the strongest colour in it.
export const COVER_PX = 1600;

// The most colourful of 144 samples, favouring bright ones; grey covers give a quiet grey.
export function strongestColor(px) {
  let best = -1, out = [0.4, 0.4, 0.45];
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
    const max = Math.max(r, g, b), v = (max - Math.min(r, g, b)) * (0.35 + max);
    if (v > best) { best = v; out = [r, g, b]; }
  }
  return out;
}

const colorOf = (source) => {
  const c = document.createElement('canvas');
  c.width = c.height = 12;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(source, 0, 0, 12, 12);
  return strongestColor(x.getImageData(0, 0, 12, 12).data);
};

export async function coverFromUrl(url, px = COVER_PX) {
  const blob = await (await fetch(url)).blob();
  const whole = await createImageBitmap(blob);
  const side = Math.min(whole.width, whole.height);
  const size = Math.min(side, px);
  const source = await createImageBitmap(whole, Math.round((whole.width - side) / 2), Math.round((whole.height - side) / 2), side, side,
    { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' });
  whole.close();
  return { source, size, color: colorOf(source) };
}

// A song without a cover gets its own light: two or three soft pools of colour, always the same
// for the same song.
const numberOf = (name) => { let n = 7; for (const ch of name) n = (n * 31 + ch.codePointAt(0)) >>> 0; return n; };
const POOLS = (hue) => [[0.24, 0.2, 0.75, hue, 62, 46], [0.86, 0.42, 0.55, hue + 38, 70, 52], [0.4, 0.98, 0.6, hue - 46, 50, 30]];
const shift = (n, i) => ((n >> (i * 4)) & 15) / 15 * 0.16 - 0.08;
export function coverFromName(name) {
  const n = numberOf(name);
  const size = 512, c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const hue = n % 360;
  x.fillStyle = `hsl(${hue} 42% 11%)`;
  x.fillRect(0, 0, size, size);
  POOLS(hue).forEach(([cx, cy, r, h, s, l], i) => {
    const k = shift(n, i);
    const g = x.createRadialGradient((cx + k) * size, (cy - k) * size, 0, (cx + k) * size, (cy - k) * size, r * size);
    g.addColorStop(0, `hsl(${h} ${s}% ${l}%)`);
    g.addColorStop(1, `hsl(${h} ${s}% ${l}% / 0)`);
    x.fillStyle = g;
    x.fillRect(0, 0, size, size);
  });
  return { source: c, size, color: colorOf(c) };
}

/** The same colours as a css background, for a cover in the page. */
export function colorsFromName(name) {
  const n = numberOf(name), hue = n % 360, pc = (v) => `${Math.round(v * 100)}%`;
  return [...POOLS(hue).map(([cx, cy, r, h, s, l], i) => `radial-gradient(ellipse ${pc(r)} ${pc(r)} at ${pc(cx + shift(n, i))} ${pc(cy - shift(n, i))}, hsl(${h} ${s}% ${l}%), hsl(${h} ${s}% ${l}% / 0))`).reverse(), `hsl(${hue} 42% 11%)`].join(', ');
}
