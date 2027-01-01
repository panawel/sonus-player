// Where the picture sits in a small player, and where its light stays calm for the words. Pure; the
// same shape as stageLayout.js.
export function smallLayout({ w, h, textTop = h * 0.66 }) {
  const y = Math.min(0.98, Math.max(0.02, textTop / h));
  // the cover fills the player, a little above its middle: the words stand on what melts below it
  return { ax: w / 2, ay: h * (w === h ? 0.47 : 0.44), as: Math.max(w, h) * (w === h ? 0.53 : 0.5), focus: 1, q0: y - 0.2, q1: y - 0.01, q2: 1, q3: 2 };
}
