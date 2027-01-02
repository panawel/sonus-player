// Sets: the lists the user makes and keeps (sets.json, whose shape electron/keptFiles.mjs has). A song
// is in a Set once. One that isn't in the library now stays in its Sets and is simply not shown, so it is
// there again when it is added back.
// `myOrder`: the library's hand-made order was looked at, and kept as a Set if there was one (once, ever).
import { createStore, useStore } from './store.js';
import { putBefore } from '../playQueue.js';

export const setsStore = createStore({ version: 1, sets: [] });
export const useSets = () => useStore(setsStore, (s) => s.sets);

// ── Changes, as pure functions on the list of Sets ──────────────────────────

const detailsOf = (t) => ({ path: t.filePath, title: t.title || '', artist: t.artist || '', album: t.album || '', duration: Number(t.duration) || 0 });
const edit = (sets, id, now, change) => sets.map((s) => {
  if (s.id !== id) return s;
  const next = change(s);
  return next === s ? s : { ...next, changedAt: now };
});

export const newSet = (sets, { id, name, tracks = [], now }) => [...sets, { id, name, createdAt: now, changedAt: now, songs: [...new Map(tracks.map((t) => [t.filePath, detailsOf(t)])).values()] }];

/**
 * Was this library put in order by hand? Songs come in at its end, so one that stands before a song
 * added clearly earlier was moved there. (Songs added together have times a moment apart, in any order.)
 */
export function isHandMade(library, slack = 60000) {
  let latest = 0;
  for (const t of library) {
    if (!(t.dateAdded > 0)) continue;
    if (t.dateAdded < latest - slack) return true;
    latest = Math.max(latest, t.dateAdded);
  }
  return false;
}

/** At its end. Songs already in it stay where they are. */
export const addToSet = (sets, id, tracks, now) => edit(sets, id, now, (s) => {
  const have = new Set(s.songs.map((t) => t.path));
  const fresh = [...new Map(tracks.filter((t) => !have.has(t.filePath)).map((t) => [t.filePath, detailsOf(t)])).values()];
  return fresh.length ? { ...s, songs: [...s.songs, ...fresh] } : s;
});

export const removeFromSet = (sets, id, paths, now) => edit(sets, id, now, (s) => {
  const going = new Set(paths);
  const songs = s.songs.filter((t) => !going.has(t.path));
  return songs.length === s.songs.length ? s : { ...s, songs };
});

/** Before the song `before` (null: last), in the order they have. Songs not shown keep their neighbours. */
export const moveInSet = (sets, id, paths, before, now) => edit(sets, id, now, (s) => {
  const order = s.songs.map((t) => t.path);
  const moving = new Set(paths);
  const next = putBefore(order, order.filter((p) => moving.has(p)), before);
  if (next === order) return s;
  const byPath = new Map(s.songs.map((t) => [t.path, t]));
  return { ...s, songs: next.map((p) => byPath.get(p)) };
});

export const renameSet = (sets, id, name, now) => edit(sets, id, now, (s) => (s.name === name ? s : { ...s, name }));
export const deleteSet = (sets, id) => (sets.some((s) => s.id === id) ? sets.filter((s) => s.id !== id) : sets);

/** One Set as it was in `before` (undoing an edit of it): back in its place, or gone if it wasn't there. */
export function putSetBack(sets, id, before) {
  const i = before.findIndex((s) => s.id === id);
  if (i < 0) return deleteSet(sets, id);
  if (sets.some((s) => s.id === id)) return sets.map((s) => (s.id === id ? before[i] : s));
  return [...sets.slice(0, i), before[i], ...sets.slice(i)];
}

/** New details (an edited tag) for songs that are in Sets. */
export function withDetails(sets, tracks) {
  const byPath = new Map(tracks.map((t) => [t.filePath, t]));
  let changed = false;
  const next = sets.map((s) => {
    if (!s.songs.some((t) => byPath.has(t.path))) return s;
    changed = true;
    return { ...s, songs: s.songs.map((t) => (byPath.has(t.path) ? { ...t, ...detailsOf(byPath.get(t.path)) } : t)) };
  });
  return changed ? next : sets;
}
