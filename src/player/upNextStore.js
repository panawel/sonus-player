// Up next: the list that is playing (`queue`, see ../playQueue.js) and the songs the user added to
// play before it goes on (`added`, paths, no song twice). Only the player changes it; the page
// follows it with useUpNext(), and shows `added` and then upcoming(queue).
import { createStore, useStore } from './store.js';
import { putBefore, moveIn, removeFrom, startQueue, upcoming } from '../playQueue.js';

export const upNextStore = createStore({ queue: null, added: [] });
export const useUpNext = () => useStore(upNextStore);

// The two parts as refs, for code that only reads or replaces one.
const part = (name) => ({
  get current() { return upNextStore.get()[name]; },
  set current(value) { const s = upNextStore.get(); if (s[name] !== value) upNextStore.set({ ...s, [name]: value }); },
});
export const playQueueRef = part('queue');
export const addedRef = part('added');

// ── Changes, as pure functions on { queue, added } ──────────────────────────

const without = (list, paths) => { const going = new Set(paths); return list.some((p) => going.has(p)) ? list.filter((p) => !going.has(p)) : list; };

/** "Play next" (`first`) or "Add to Up next": before or after the other songs added. */
export function addSongs(s, paths, { first = false } = {}) {
  const coming = new Set(paths);
  return { ...s, added: putBefore(s.added, paths, first ? s.added.find((p) => !coming.has(p)) ?? null : null) };
}

/**
 * Songs put before `before` (null: last) in the part `to`, 'added' or 'list'. `from`: the part they are
 * taken out of, or null when they come from elsewhere. (A song can be in both parts: it plays twice.)
 * `current`: the song playing, which a list made for them starts from.
 */
export function moveSongs(s, { paths, from = null, to, before = null, current = null }) {
  let { queue, added } = s;
  if (to === 'added') {
    added = putBefore(added, paths, before);
    if (from === 'list') queue = removeFrom(queue, paths);
  } else {
    queue = moveIn(queue ?? startQueue({ paths: current ? [current] : [], start: current }), paths, before);
    // (the list can't have the song it is at once more: that one stays where it was)
    if (from === 'added') added = without(added, paths.filter((p) => p !== queue.at));
  }
  return { queue, added };
}

/** Songs taken out: of the added ones, of the list, or some of both. */
export const removeSongs = (s, { added = [], list = [] }) => ({ queue: removeFrom(s.queue, list), added: without(s.added, added) });

/** Nothing left to come: no song added, and the list ends where it is. */
export const clearSongs = (s) => ({ queue: removeFrom(s.queue, upcoming(s.queue)), added: s.added.length ? [] : s.added });
