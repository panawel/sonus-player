// Reading and saving what the player keeps beside the library (electron/keptFiles.mjs): hearts, Sets,
// Up next, the lists played. Each is saved whole, a moment after it changed, and at once as the
// window closes. Nothing is saved before start(): that would be this launch's empty start.
import { favouritesStore } from './favourites.js';
import { setsStore } from './setsStore.js';
import { upNextStore } from './upNextStore.js';
import { listsPlayedStore } from './listsPlayed.js';
import { queueToSaved } from '../playQueue.js';

const SAVE_AFTER_MS = 400;

// `parts`: what of it is saved. Up next's place moves with every song, and is in the session.
const KEPT = {
  favourites: { store: favouritesStore, parts: (m) => [m], toFile: (m) => ({ version: 1, songs: Object.fromEntries(m) }) },
  sets: { store: setsStore, parts: (s) => [s], toFile: (s) => s },
  'up-next': { store: upNextStore, parts: ({ queue, added }) => [queue?.kind, queue?.paths, queue?.order, added], toFile: ({ queue, added }) => ({ version: 1, queue: queueToSaved(queue), added }) },
  'lists-played': { store: listsPlayedStore, parts: (l) => [l], toFile: (lists) => ({ version: 1, lists }) },
};

/** What was on disk, into the stores. Up next is put back with the session (usePlayerCore.js). */
export function restoreKept(kept) {
  if (kept?.favourites) favouritesStore.set(new Map(Object.entries(kept.favourites.songs)));
  if (kept?.sets) setsStore.set(kept.sets);
  if (kept?.['lists-played']) listsPlayedStore.set(kept['lists-played'].lists);
}

export function createKeptSaver(api = window.electronAPI) {
  const names = Object.keys(KEPT);
  const saved = {}; // name -> its parts as last saved
  const timers = {};
  const changed = (name) => { const now = KEPT[name].parts(KEPT[name].store.get()); return !saved[name] || now.some((v, i) => v !== saved[name][i]); };
  const save = (name, how) => {
    clearTimeout(timers[name]);
    timers[name] = null;
    if (!changed(name)) return;
    const state = KEPT[name].store.get();
    saved[name] = KEPT[name].parts(state);
    api?.[how]?.(name, KEPT[name].toFile(state));
  };
  let off = null;
  return {
    /** From now on. `kept`: what the files had. One without a file yet is saved once it has something in it. */
    start(kept) {
      if (off) return;
      const isNew = (name) => name === 'up-next' && !kept?.[name] && (upNextStore.get().queue || upNextStore.get().added.length);
      for (const name of names) if (!isNew(name)) saved[name] = KEPT[name].parts(KEPT[name].store.get());
      const offs = names.map((name) => {
        const later = () => { if (!timers[name] && changed(name)) timers[name] = setTimeout(() => save(name, 'saveKept'), SAVE_AFTER_MS); };
        later();
        return KEPT[name].store.subscribe(later);
      });
      off = () => offs.forEach((fn) => fn());
    },
    stop() { off?.(); off = null; for (const name of names) clearTimeout(timers[name]); },
    saveNow() { if (off) for (const name of names) save(name, 'saveKeptSync'); },
  };
}
