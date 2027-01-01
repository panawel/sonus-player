import { describe, it, expect } from 'vitest';
import { layoutKind, stageLayout } from './stageLayout.js';
import { strongestColor } from './coverImage.js';

describe('the new Now Playing layout', () => {
  it('goes beside, in front, then song only, as the window shrinks', () => {
    expect(layoutKind(1400, 900)).toBe('wide');
    expect(layoutKind(861, 700)).toBe('wide');
    expect(layoutKind(860, 700)).toBe('column');
    expect(layoutKind(1400, 420)).toBe('short');
  });
  it('wide: the cover fills the height, and steps aside for the words', () => {
    expect(stageLayout({ w: 1400, h: 900, panel: null, textTop: 600 })).toMatchObject({ ax: 700, ay: 450, as: 450, q3: 2 });
    expect(stageLayout({ w: 1400, h: 900, panel: 'songs', textTop: 600 })).toMatchObject({ ax: 450, as: 450 });
    expect(stageLayout({ w: 1400, h: 900, panel: 'songs', textTop: 600 }).q3).toBeLessThan(0.5);
  });
  it('the light is fully calm where the title starts, whatever its length', () => {
    for (const textTop of [300, 500, 800]) {
      for (const [w, h] of [[1400, 900], [500, 900]]) expect(stageLayout({ w, h, panel: null, textTop }).q1 * h).toBeLessThanOrEqual(textTop);
    }
  });
  it('narrow with a panel: calm everywhere', () => {
    expect(stageLayout({ w: 500, h: 900, panel: 'songs', textTop: 700 }).q1).toBeLessThan(0);
  });
  it('behind a page of text: no cover in focus, and calm from edge to edge', () => {
    const l = stageLayout({ w: 1400, h: 900, page: true });
    expect(l.focus).toBe(0);
    expect(l.q1).toBeLessThan(0);
    expect(l.q3 + 0.22).toBeLessThan(0); // (the calm side is complete before the left edge)
  });
  it('the cover always covers the width of a small window', () => {
    for (const [w, h] of [[380, 180], [1200, 300], [560, 700]]) {
      const l = stageLayout({ w, h, panel: null, textTop: h * 0.6 });
      expect(l.ax - l.as).toBeLessThanOrEqual(0);
      expect(l.ax + l.as).toBeGreaterThanOrEqual(w);
    }
  });
});

describe('strongestColor', () => {
  it('picks the vivid sample, not the average', () => {
    expect(strongestColor([128, 128, 128, 255, 250, 20, 20, 255, 60, 60, 70, 255]).map((x) => Math.round(x * 255))).toEqual([250, 20, 20]);
  });
});
