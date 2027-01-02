import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { __setMixCacheForTest } from '../useMix.js';
import { useMixes } from './useMixes.js';

const song = (n, more) => ({ filePath: `/m/${n}.mp3`, title: `T${n}`, artist: `A${n}`, album: '', genre: '', year: '', ...more });
const lib = [song(1), song(2), song(3), song(4)];
beforeEach(() => { localStorage.clear(); vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); })); });
afterEach(() => vi.unstubAllGlobals());

describe('useMixes', () => {
  it('a mix has its own order, and comes back after a relaunch without asking the internet', async () => {
    __setMixCacheForTest(lib[0], [lib[3], lib[1]]);
    const first = renderHook(() => useMixes(lib));
    expect(first.result.current.mixOf('/m/1.mp3')).toBe(null); // (nobody started it)
    await act(async () => first.result.current.start(lib[0]));
    const mix = first.result.current.mixOf('/m/1.mp3');
    expect([mix.name, mix.status, mix.songs.map((t) => t.title)]).toEqual(['T1 mix', 'ready', ['T4', 'T2']]);
    first.unmount();
    const again = renderHook(({ library }) => useMixes(library), { initialProps: { library: lib } });
    expect(again.result.current.mixOf('/m/1.mp3').songs.map((t) => t.title)).toEqual(['T4', 'T2']);
    again.rerender({ library: [lib[0], lib[1], { ...lib[3], title: 'New' }].slice(0, 3) });
    expect(again.result.current.mixOf('/m/1.mp3').songs.map((t) => t.title)).toEqual(['New', 'T2']); // (edited)
    expect(fetch).not.toHaveBeenCalled();
  });
  it('says when the services cannot be reached, and keeps nothing', async () => {
    const { result } = renderHook(() => useMixes(lib));
    await act(async () => { result.current.start(lib[2]); await new Promise((r) => setTimeout(r)); });
    expect(result.current.mixOf('/m/3.mp3').status).toBe('error');
    expect(JSON.parse(localStorage.getItem('sonus.next') || '{}').mix).toBeFalsy();
  });
});
