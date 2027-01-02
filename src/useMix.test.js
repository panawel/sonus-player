import { afterEach, describe, it, expect, vi } from 'vitest';
import { makeMix } from './useMix.js';

const song = (n, artist) => ({ filePath: `/m/${n}.mp3`, title: `T${n}`, artist });
const lib = [song(1, 'Ann'), song(2, 'Bea'), song(3, 'Cleo')];
const json = (data) => ({ ok: true, json: async () => data });
afterEach(() => vi.unstubAllGlobals());

describe('makeMix', () => {
  it('no service answers: it fails, and the next try asks again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    await expect(makeMix(lib[0], lib)).rejects.toThrow('offline');
    vi.stubGlobal('fetch', vi.fn(async (url) => (url.includes('/related') ? json({ data: [{ name: 'Bea' }] }) : url.includes('deezer') ? json({ data: [{ id: 7 }] }) : json({}))));
    expect((await makeMix(lib[0], lib)).map((t) => t.artist)).toContain('Bea');
  });
  it('an answer with nothing in it is an empty mix or the song alone, and is not asked for twice', async () => {
    const fetch = vi.fn(async () => json({}));
    vi.stubGlobal('fetch', fetch);
    const first = await makeMix(lib[2], lib), asked = fetch.mock.calls.length;
    expect(first.filter((t) => t !== lib[2])).toEqual([]);
    expect(await makeMix(lib[2], lib)).toBe(first);
    expect(fetch.mock.calls.length).toBe(asked);
  });
});
