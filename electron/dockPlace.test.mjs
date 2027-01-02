import { describe, it, expect } from 'vitest';
import { DOCK, DOCK_GAP, dockEnds, dockPlayerBounds, dockPlayerDrop, dockTiles, inside } from './dockPlace.mjs';
import { stripBand } from './windowModes.mjs';

const display = (band, width = 1728) => ({ bounds: { x: 0, y: 0, width, height: 1117 }, workArea: { x: 0, y: 33, width, height: 1117 - 33 - band } });
const dock = (n) => ({ kept: Array.from({ length: n }, (_, i) => ({ id: `app${i}`, type: 'file-tile' })), folders: 1, recent: [], showRecent: false, running: ['com.apple.finder', 'app0'] });
const ends = (d, info) => dockEnds(d, stripBand(d), info);

describe('dockTiles', () => {
  it('counts Finder, the kept apps, a folder and the Trash; open apps only when they are not kept', () => {
    expect(dockTiles(dock(5))).toEqual({ tiles: 8, gaps: 1 });
    expect(dockTiles({ ...dock(5), running: ['app1', 'other'] })).toEqual({ tiles: 9, gaps: 1 });
  });
  it('recent apps stand behind a line of their own, each once', () => {
    expect(dockTiles({ ...dock(5), showRecent: true, recent: ['other', 'app2', 'third'], running: ['other'] })).toEqual({ tiles: 10, gaps: 2 });
  });
});

describe('dockPlayerBounds', () => {
  it('matches the Dock it was measured on: 16 kept apps, two folders, no recent ones', () => {
    const d = display(51), info = { ...dock(16), folders: 2 };
    expect(ends(d, info)).toEqual({ left: 521, right: 1207 });
    expect(dockPlayerBounds(d, info)).toMatchObject({ x: 1207 + DOCK_GAP, y: 1067, height: 45 });
  });
  it('stands right beside the Dock, as high as it, and follows its height and its end', () => {
    for (const band of [50, 75, 100]) for (const n of [4, 8]) {
      const d = display(band), b = dockPlayerBounds(d, dock(n));
      expect(Math.abs(b.x - ends(d, dock(n)).right - DOCK_GAP)).toBeLessThanOrEqual(0.5);
      expect(b.height).toBe(Math.round(band * DOCK.height));
      expect(b.y).toBeGreaterThan(1117 - band);
      expect(b.y + b.height).toBeLessThan(1117);
      expect(b.x + b.width).toBeLessThanOrEqual(1728);
    }
  });
  it('with little room it is only the cover and the buttons, and with none it floats over the corner', () => {
    const full = dockPlayerBounds(display(80), dock(4)).width, d = display(80, 1440);
    const short = dockPlayerBounds(d, dock(14));
    expect(short.width).toBeLessThan(full);
    expect(short.x + short.width).toBeLessThanOrEqual(1440);
    const none = dockPlayerBounds(d, dock(22));
    expect(none.y + none.height).toBeLessThan(1117 - 80);
  });
  it('floats in the bottom right corner where there is no band', () => {
    const b = dockPlayerBounds(display(0), dock(5));
    expect([b.x + b.width, b.y + b.height]).toEqual([1728 - 12, 1117 - 12]);
  });
  it('without knowing what is in the Dock it stands at the right end of the band', () => {
    const b = dockPlayerBounds(display(80), null);
    expect(b.x + b.width).toBe(1728 - 12);
    expect(b.y).toBeGreaterThan(1117 - 80);
  });
});

describe('dockPlayerDrop', () => {
  const d = display(80);
  it('dropped beside the Dock, either side, it stays there and keeps its distance when the Dock changes', () => {
    for (const side of ['left', 'right']) {
      const from = dockPlayerBounds(d, dock(5), { side, gap: 30 });
      const saved = dockPlayerDrop(d, dock(5), from);
      expect(saved).toEqual({ side, gap: expect.any(Number) });
      expect(dockPlayerBounds(d, dock(5), saved)).toEqual(from);
      const wider = dockPlayerBounds(d, dock(6), saved), e = ends(d, dock(6));
      expect(Math.round(side === 'left' ? e.left - wider.x - wider.width : wider.x - e.right)).toBeCloseTo(saved.gap, -1);
    }
  });
  it('dragged to the very end of the screen it keeps its width', () => {
    const w = dockPlayerBounds(d, dock(4)).width, at = { ...dockPlayerBounds(d, dock(4)), x: 1728 - w };
    expect(dockPlayerBounds(d, dock(4), dockPlayerDrop(d, dock(4), at))).toEqual(at);
  });
  it('dropped anywhere else it stays there', () => {
    const saved = dockPlayerDrop(d, dock(5), { x: 300, y: 400, width: 386, height: 56 });
    expect(dockPlayerBounds(d, dock(5), saved)).toEqual({ x: 300, y: 400, width: 386, height: 56 });
  });
  it('is never off its screen', () => {
    expect(inside(d, { x: -50, y: 5, width: 400, height: 70 })).toEqual({ x: 0, y: 33 });
    expect(dockPlayerBounds(d, null, { x: 9000, y: 9000 })).toMatchObject({ x: 1728 - 386, y: 1117 - 56 });
  });
});
