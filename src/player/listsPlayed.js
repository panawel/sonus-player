// The lists played lately (lists-played.json), newest first, for Listen (next/listen.js).
import { createStore } from './store.js';

export const LISTS_KEPT = 30;
export const LIST_SONGS = 500;

export const listsPlayedStore = createStore([]);

/** A list just started: { at, source, paths }, `start` being its first song. The same list again moves to the top. */
export function withList(lists, { at, source, paths, start }) {
  // of a very long one, what was played from the song picked
  const from = Math.max(0, Math.min(paths.indexOf(start), paths.length - LIST_SONGS));
  const key = (l) => JSON.stringify(l.source ? [l.source.label, l.source.item ?? null] : l.paths);
  const entry = { at, source: source ?? null, paths: paths.slice(from, from + LIST_SONGS) };
  return [entry, ...lists.filter((l) => key(l) !== key(entry))].slice(0, LISTS_KEPT);
}
