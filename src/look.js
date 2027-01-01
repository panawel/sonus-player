// Which look the app wears: the one it has always had ('classic'), or the new design being built
// beside it ('new', View > New Design). Kept on its own, so neither look's saved state is touched.
const KEY = 'sonus.look';

// `?look=` (the speed measurements and the smoke suite) wins for that launch and is never saved.
const forced = () => { const l = new URLSearchParams(window.location.search).get('look'); return l === 'new' || l === 'classic' ? l : null; };

export function readLook() {
  try { return forced() ?? (localStorage.getItem(KEY) === 'new' ? 'new' : 'classic'); } catch { return 'classic'; }
}
export function saveLook(look) {
  if (forced()) return;
  try { localStorage.setItem(KEY, look); } catch { /* it just won't be remembered */ }
}
// Only the look in use is loaded. Two whole `await import()`s on purpose: with both in one `?:`, Vite 8
// forgot the new design's stylesheet in the built app.
export async function loadShell(look) {
  if (look === 'new') {
    const next = await import('./next/NextShell.jsx');
    return next.default;
  }
  const classic = await import('./App.jsx');
  return classic.default;
}
