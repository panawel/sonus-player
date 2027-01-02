// Where the picture sits in a small player, in each size and look, and where its light stays calm for
// the words. Pure; the same shape as stageLayout.js.

export function smallLayout({ size = 'card', look = 'full', lyrics = false, w, h, textTop = h * 0.66 }) {
  const square = size === 'square';
  const y = Math.min(0.98, Math.max(0.02, textTop / h));
  const words = { q0: y - 0.2, q1: y - 0.01, q2: 1, q3: 2 }; // calm from the title down
  const all = { q0: -1, q1: -0.5, q2: 1, q3: 2 };
  const disc = look === 'vinyl' ? 1 : 0, half = square ? 58 : 114;
  // The cover's light fills the player, or (focus) the cover itself does. Where a frame or a record would
  // stand is always given, so that it appears in its place.
  const base = {
    id: size, ax: w / 2, ay: h * (square ? 0.47 : 0.44), as: Math.max(w, h) * (square ? 0.53 : 0.5), focus: 0,
    ox: w / 2, oy: (square ? 24 : 38) + half, os: half, disc, tone: 0.1,
  };
  if (size === 'compact') return { ...base, ...all, ox: 51, oy: 47, os: disc ? 31 : 28, oa: 1, deep: 0.94 };
  if (lyrics) return { ...base, ...all };
  if (look === 'half') return { ...base, ...words, focus: 1, ay: w / 2 - (square ? 40 : 0), as: w / 2 };
  if (look === 'minimal') return { ...base, ...all, deep: 0.9 };
  if (look === 'framed' || look === 'vinyl') return { ...base, ...words, oa: 1 };
  return { ...base, ...words, focus: 1 };
}
