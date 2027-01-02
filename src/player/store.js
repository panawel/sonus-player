import { useSyncExternalStore } from 'react';

// A value the page can follow without it being React state of the whole app (like playbackClock.js):
// only what reads it with useStore draws again when it changes. Values are never changed in place.
export function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    get: () => state,
    set: (next) => {
      if (next === state) return;
      state = next;
      listeners.forEach((fn) => fn());
    },
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

/** `select` must give the same thing for the same state (a part of it, or a plain value). */
export const useStore = (store, select = (s) => s) => useSyncExternalStore(store.subscribe, () => select(store.get()));
