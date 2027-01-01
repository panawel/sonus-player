import { describe, it, expect } from 'vitest';
import { missingPathsOf, presentTracks, diffMissing, markMissing, lostMessage, backMessage } from './missingTracks';

const t = (filePath, over = {}) => ({ filePath, title: filePath, dateAdded: 5, ...over });

describe('missing songs', () => {
  it('marks the lost, clears the found, and leaves every other song its own object', () => {
    const lib = [t('/a'), t('/b', { missing: true }), t('/c')];
    const out = markMissing(lib, ['/a'], ['/b']);
    expect(out.map((x) => !!x.missing)).toEqual([true, false, false]);
    expect(out[1]).toEqual(t('/b'));
    expect(out[2]).toBe(lib[2]);
    expect(out[0].dateAdded).toBe(5);
    expect(markMissing(lib, [], [])).toBe(lib);
  });
  it('only reports what changed', () => {
    expect(diffMissing(['/a', '/b', '/c', '/d'], [false, false, true, true], new Set(['/b', '/c'])))
      .toEqual({ lost: ['/a'], back: ['/c'] });
  });
  it('lists the missing and the present', () => {
    const lib = [t('/a'), t('/b', { missing: true })];
    expect([...missingPathsOf(lib)]).toEqual(['/b']);
    expect(presentTracks(lib)).toEqual([lib[0]]);
    const all = [t('/a')];
    expect(presentTracks(all)).toBe(all);
  });
  it('says it plainly', () => {
    expect(lostMessage(1)).toBe("1 song can't be found. It stays in your library, in grey.");
    expect(lostMessage(2000)).toMatch(/^2,000 songs/);
    expect(backMessage(1)).toBe('1 song is back');
  });
});
