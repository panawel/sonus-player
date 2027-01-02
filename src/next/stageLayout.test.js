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

describe('its looks', () => {
  const words = { textTop: 560, textLeft: 56, textRight: 600 }, at = (look, more) => stageLayout({ w: 1280, h: 820, panel: null, look, ...words, ...more });
  it('a framed cover or a record stands beside the words, and above them when something else is beside', () => {
    for (const look of ['framed', 'vinyl']) {
      const l = at(look), p = at(look, { panel: 'lyrics' });
      expect(l).toMatchObject({ focus: 0, oa: 1, disc: look === 'vinyl' ? 1 : 0 });
      expect(l.ox - l.os).toBeGreaterThan(words.textRight);
      expect(l.ox + l.os).toBeLessThan(1280);
      expect(p.ox - p.os).toBeCloseTo(words.textLeft);
      expect(p.oy + p.os).toBeLessThan(words.textTop);
      expect(p.oy - p.os).toBeGreaterThanOrEqual(56);
      expect(p.q3).toBeLessThan(0.5);
    }
  });
  it('in a narrow window it stands above the title, and makes way for the lyrics', () => {
    const l = at('vinyl', { w: 480, h: 800, textLeft: 24, textRight: 456 });
    expect(l.oa).toBe(1);
    expect(l.oy + l.os).toBeLessThan(words.textTop);
    expect(l.ox - l.os).toBeGreaterThan(0);
    expect(at('vinyl', { w: 480, h: 800, panel: 'lyrics' }).oa).toBe(0);
  });
  it('with no room for it there is only its light', () => {
    expect(at('framed', { w: 880, h: 440, panel: 'lyrics', textTop: 190, textLeft: 56, textRight: 460 }).oa).toBe(0);
  });
  it('minimal is the one colour, calm everywhere; a page or a very short window has no look', () => {
    expect(at('minimal')).toMatchObject({ deep: 0.9, focus: 0 });
    expect(at('minimal').oa).toBeUndefined();
    expect(at('vinyl', { page: true })).toEqual(stageLayout({ w: 1280, h: 820, page: true }));
    expect(at('vinyl', { h: 300 })).toEqual(stageLayout({ w: 1280, h: 300, panel: null, ...words }));
  });
});

describe('strongestColor', () => {
  it('picks the vivid sample, not the average', () => {
    expect(strongestColor([128, 128, 128, 255, 250, 20, 20, 255, 60, 60, 70, 255]).map((x) => Math.round(x * 255))).toEqual([250, 20, 20]);
  });
});
