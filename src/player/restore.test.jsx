import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

// A launch as main answers it (library:load), down to what is up next.
const tracks = [...'abcd'].map((p) => ({ filePath: p, title: p }));
const session = { isShuffle: false, repeatMode: 'off', currentTrackPath: 'b', currentTime: 3, queueSource: null, place: null, playNext: [], playing: null, history: [], visitors: [] };
const noKept = { favourites: null, sets: null, 'up-next': null, 'lists-played': null };

async function launch(answer, look = 'new') {
  vi.resetModules(); // (the stores live as long as the page)
  const saved = [];
  window.electronAPI = {
    loadLibraryState: async () => ({ tracks, visitors: [], opened: null, currentTrackPath: 'b', currentTime: 3, failedOpenCount: 0, session, kept: noKept, keptProblems: [], ...answer }),
    saveKept: (name, state) => saved.push([name, state]),
    getAudioSrc: (p) => p,
  };
  const { usePlayerCore } = await import('./usePlayerCore.js');
  const { upNextStore } = await import('./upNextStore.js');
  const { upcoming } = await import('../playQueue.js');
  const { result } = renderHook(() => usePlayerCore({ look }));
  await waitFor(() => expect(result.current.library).toHaveLength(4));
  const show = () => { const { queue, added } = upNextStore.get(); return `${added.join('')}|${upcoming(queue).join('')}`; };
  return { result, saved, show, store: upNextStore };
}

describe('what was up next, after a launch', () => {
  beforeEach(() => { localStorage.clear(); });

  it('comes from up-next.json, at the place the session has', async () => {
    const { show } = await launch({ session: { ...session, place: 'c' }, kept: { ...noKept, 'up-next': { queue: { kind: 'list', paths: [...'bcad'], order: null, at: 'b' }, added: ['d', 'gone'] } } });
    await waitFor(() => expect(show()).toBe('d|ad'));
  });
  it('comes once from the session of a Sonus that kept it there, and is saved in its own file', async () => {
    const { show, saved } = await launch({ session: { ...session, playing: { kind: 'list', paths: [...'bcad'], order: null, at: 'b' }, playNext: ['d'] } });
    await waitFor(() => expect(show()).toBe('d|cad'));
    await waitFor(() => expect(saved.filter(([name]) => name === 'up-next')).toEqual([['up-next', { version: 1, queue: { kind: 'list', paths: [...'bcad'], order: null, at: 'b' }, added: ['d'] }]]));
  });
  it('a live Library list of the old design is a fixed one in the new, and stays live in the old', async () => {
    const old = { kept: { ...noKept, 'up-next': { queue: { kind: 'library', paths: null, order: null, at: 'b' }, added: [] } } };
    expect((await launch(old)).store.get().queue).toMatchObject({ kind: 'list', paths: [...'abcd'], at: 'b' });
    expect((await launch(old, 'classic')).store.get().queue).toMatchObject({ kind: 'library', paths: null });
  });
  it("keeps the Library's hand-made order as a Set, once, and only in the new design", async () => {
    const byHand = [...'bacd'].map((p) => ({ filePath: p, title: p, dateAdded: 1e12 + p.charCodeAt(0) * 1e6 }));
    const of = (saved) => saved.filter(([name]) => name === 'sets').at(-1)?.[1];
    const first = await launch({ tracks: byHand });
    await waitFor(() => expect(of(first.saved)?.sets).toMatchObject([{ name: 'My order', songs: [...'bacd'].map((path) => ({ path })) }]));
    const deleted = { ...of(first.saved), sets: [] };
    const settle = () => new Promise((r) => setTimeout(r, 600));
    const again = await launch({ tracks: byHand, kept: { ...noKept, sets: deleted } });
    const classic = await launch({ tracks: byHand }, 'classic');
    const unread = await launch({ tracks: byHand, keptProblems: [{ name: 'sets', kind: 'unreadable' }] });
    const inOrder = await launch({});
    await settle();
    expect([of(again.saved), of(classic.saved), of(unread.saved)]).toEqual([undefined, undefined, undefined]);
    expect(of(inOrder.saved)).toMatchObject({ sets: [], myOrder: expect.any(Number) });
  });
  it('says so when Sets or hearts could not be read, and when a song added is playing now', async () => {
    const { result } = await launch({ keptProblems: [{ name: 'sets', kind: 'recovered' }, { name: 'up-next', kind: 'damaged' }] });
    await waitFor(() => expect(result.current.toast?.msg).toBe('The file with your Sets was damaged, so Sonus restored its latest backup.'));
    let n;
    act(() => { n = result.current.addToUpNext(['b']); });
    expect(n).toBe(0);
  });
});
