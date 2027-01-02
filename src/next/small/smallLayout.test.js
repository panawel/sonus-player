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
  it('a title that starts very high never puts the calm outside the picture', () => {
    expect(smallLayout({ w: 320, h: 320, textTop: -50 }).q1).toBeGreaterThan(0);
  });
});
