import { describe, it, expect } from 'vitest';
import { dockColor, luminance } from './dockColor.js';

describe('dockColor', () => {
  it('white words have a contrast of at least 7 to 1 on every cover', () => {
    for (const c of [[1, 1, 1], [1, 1, 0], [0, 1, 1], [1, 0.5, 0], [0, 0, 0], [0.4, 0.4, 0.45], [0, 0, 1]]) {
      const got = dockColor(c).match(/\d+/g).map((v) => v / 255);
      expect(1.05 / (luminance(got) + 0.05)).toBeGreaterThan(7);
    }
  });
  it('keeps the colour of the cover', () => {
    const [r, g, b] = dockColor([0.9, 0.3, 0.1]).match(/\d+/g).map(Number);
    expect(r).toBeGreaterThan(2 * g);
    expect(g).toBeGreaterThan(b);
  });
});
