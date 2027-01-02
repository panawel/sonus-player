// Where the Dock player goes in the new design: right beside the Mac's Dock, as high as it is. Pure, so
// it is unit-tested without Electron.
//
// Sure: the band under the work area, which macOS keeps free for the Dock, tells how high the Dock is.
// Not known without the Accessibility permission: where the Dock ends. That is worked out from what is
// in it (dockInfo.mjs): every part of the Dock grows with its height. If it is a little off, the user
// drags the player once, and what is kept is the distance from that worked out end.
import { stripBand } from './windowModes.mjs';

// Shares of the band's height, measured on a real Dock: in a band of 52 points the bar is 45 high and
// 5 above the screen's edge, an icon takes 33, the thin line 14, and the two ends 12 together.
export const DOCK = { below: 5 / 52, height: 45 / 52, tile: 33 / 52, gap: 14 / 52, ends: 12 / 52 };
export const DOCK_GAP = 8;        // between the Dock and the player
export const DOCK_SNAP = 28;      // dropped with its middle this close above the band: beside the Dock
const FREE_HEIGHT = 56;           // where there is no band (a hidden Dock, or one on a side)
const EDGE = 12;

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const fullWidth = (h) => Math.round(h + 330);
const shortWidth = (h) => Math.round(h + 140); // the cover and the play buttons

// What the Dock shows: { tiles, gaps (its thin lines) }. Minimised windows can't be known.
export function dockTiles({ kept = [], folders = 0, recent = [], showRecent = true, running = [] }) {
  const FINDER = 'com.apple.finder';
  const apps = new Set(kept.map((k) => k.id).filter(Boolean));
  const extra = new Set(running.filter((id) => id && id !== FINDER && !apps.has(id)));
  if (showRecent) for (const id of recent) if (id && !apps.has(id)) extra.add(id);
  const spacers = kept.filter((k) => !k.id && /spacer/.test(k.type ?? '')).length;
  return { tiles: 1 + kept.length - spacers + spacers * 0.5 + extra.size + folders + 1, gaps: (showRecent && extra.size ? 1 : 0) + 1 };
}

// The Dock's left and right end on its display, or null when that can't be worked out.
export function dockEnds(display, band, info) {
  if (!band || !info) return null;
  const { tiles, gaps } = dockTiles(info), { bounds: b } = display;
  const width = Math.min(b.width, band.height * (tiles * DOCK.tile + gaps * DOCK.gap + DOCK.ends));
  return { left: b.x + (b.width - width) / 2, right: b.x + (b.width + width) / 2 };
}

// saved: { side: 'left' | 'right', gap } beside the Dock, { x, y } anywhere else, or null.
export function dockPlayerBounds(display, info, saved = null) {
  const b = display.bounds, wa = display.workArea, band = stripBand(display);
  if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) return free(display, saved.x, saved.y);
  const corner = () => free(display, Infinity, wa.y + wa.height - FREE_HEIGHT - EDGE, EDGE);
  if (!band) return corner();
  const height = Math.round(band.height * DOCK.height);
  const y = Math.round(band.y + band.height * (1 - DOCK.below) - height);
  const ends = dockEnds(display, band, info);
  if (!ends) { const width = fullWidth(height); return { x: b.x + b.width - width - EDGE, y, width, height }; }
  const own = Number.isFinite(saved?.gap), gap = own ? saved.gap : DOCK_GAP, rest = own ? 0 : EDGE;
  const left = saved?.side === 'left';
  const room = left ? ends.left - gap - b.x - rest : b.x + b.width - rest - ends.right - gap;
  const width = [fullWidth(height), shortWidth(height)].find((w) => w <= Math.ceil(room));
  if (!width) return corner(); // (a Dock as wide as the screen)
  return { x: Math.round(left ? ends.left - gap - width : ends.right + gap), y, width, height };
}

function free(display, x, y, edge = 0) {
  const b = display.bounds, width = fullWidth(FREE_HEIGHT);
  return { ...inside(display, { x: Math.min(x, b.x + b.width - width - edge), y, width, height: FREE_HEIGHT }), width, height: FREE_HEIGHT };
}
// Anywhere on the display, whole, and never under the menu bar.
export function inside(display, { x, y, width, height }) {
  const b = display.bounds, top = display.workArea.y;
  return { x: clamp(Math.round(x), b.x, b.x + b.width - width), y: clamp(Math.round(y), top, b.y + b.height - height) };
}

// Let go of after a drag: what to remember. (Its bounds are then dockPlayerBounds'.)
export function dockPlayerDrop(display, info, at) {
  const band = stripBand(display), ends = dockEnds(display, band, info);
  if (!ends || at.y + at.height / 2 < band.y - DOCK_SNAP) return { x: at.x, y: Math.round(at.y + (at.height - FREE_HEIGHT) / 2) };
  const left = at.x + at.width / 2 < (ends.left + ends.right) / 2;
  return { side: left ? 'left' : 'right', gap: Math.round(left ? ends.left - at.x - at.width : at.x - ends.right) };
}
