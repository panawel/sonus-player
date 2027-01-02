import { describe, it, expect } from 'vitest';
import { smallLayout } from './smallLayout.js';

describe('smallLayout', () => {
  it('the cover fills the whole width, and the light is calm from the title down', () => {
    const l = smallLayout({ w: 304, h: 486, textTop: 340 });
    expect(l.ax - l.as).toBeLessThanOrEqual(0);
    expect(l.ax + l.as).toBeGreaterThanOrEqual(304);
    expect(l.q1 * 486).toBeLessThan(340);
    expect(l.q0).toBeLessThan(l.q1);
    expect(l.q2).toBe(1);
  });
  it('a frame, a record and a small cover stand whole inside their player, clear of the words', () => {
    const at = { card: [304, 486, 320], square: [320, 320, 160], compact: [400, 156, 156] };
    for (const [size, [w, h, textTop]] of Object.entries(at)) for (const look of size === 'compact' ? ['full', 'vinyl'] : ['framed', 'vinyl']) {
      const l = smallLayout({ size, look, w, h, textTop });
      expect(l.oa).toBe(1);
      expect(l.disc).toBe(look === 'vinyl' ? 1 : 0);
      expect(Math.min(l.ox, l.oy) - l.os).toBeGreaterThanOrEqual(14);
      expect(l.oy + l.os).toBeLessThan(size === 'compact' ? 156 - 65 : textTop);
    }
  });
  it('only the cover itself is in focus in the two looks it fills, and Minimal is one colour', () => {
    const l = (look) => smallLayout({ size: 'square', look, w: 320, h: 320, textTop: 170 });
    expect(['full', 'half', 'framed', 'vinyl', 'minimal'].map((x) => l(x).focus)).toEqual([1, 1, 0, 0, 0]);
    expect(l('minimal').deep).toBeGreaterThan(0.5);
    expect(l('minimal').oa).toBeUndefined();
  });
  it('a title that starts very high never puts the calm outside the picture', () => {
    expect(smallLayout({ w: 320, h: 320, textTop: -50 }).q1).toBeGreaterThan(0);
  });
  it('behind the lyrics there is only calm light, and no frame', () => {
    for (const size of ['card', 'square']) for (const look of ['full', 'half', 'framed', 'vinyl', 'minimal']) {
      const l = smallLayout({ size, look, lyrics: true, w: 304, h: 486, textTop: 20 });
      expect([l.focus, l.oa ?? 0]).toEqual([0, 0]);
      expect(l.q1).toBeLessThan(0);
    }
  });
});
