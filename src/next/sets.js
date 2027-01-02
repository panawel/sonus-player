// What the pages of a Set and of Favourites show, and what Keep as Set keeps. Pure.
import { upcoming } from '../playQueue.js';

/** The covers that stand for these songs, the first one in front: [{ title, artist, songs, thumb… }], as Cover.jsx and light.js want an album. */
export function stackOf(songs, most = 3) {
  const seen = new Set(), out = [];
  for (const t of songs) {
    if (!t.thumb || seen.has(t.thumb)) continue;
    seen.add(t.thumb);
    if (out.push(coverOf(t)) === most) return out;
  }
  return out.length || !songs.length ? out : [coverOf(songs[0])];
}
const coverOf = (t) => ({ id: t.filePath, title: t.album?.trim() || t.title, artist: t.artist || '', songs: [t], thumb: t.thumb ?? null, coverPath: t.filePath, light: `${t.title} ${t.artist}` });

/** A Set as its page shows it: only the songs the library has now, in its order. */
export function setPage(set, byPath) {
  const songs = set.songs.map((s) => byPath.get(s.path)).filter(Boolean);
  return { id: set.id, name: set.name, songs, stack: stackOf(songs) };
}

/** The songs with a heart, the newest heart first. `hearts`: path -> when. */
export const lovedSongs = (library, hearts) => library.filter((t) => hearts.has(t.filePath)).sort((a, b) => hearts.get(b.filePath) - hearts.get(a.filePath));

/** `wanted`, or the first of "wanted 2", "wanted 3"… that no Set is called. */
export function freeName(sets, wanted = 'Untitled') {
  const taken = new Set(sets.map((s) => s.name));
  let name = wanted;
  for (let n = 2; taken.has(name); n++) name = `${wanted} ${n}`;
  return name;
}

/** What Keep as Set keeps: the song playing and everything Up next shows after it, each once. */
export function toKeep({ queue, added }, current, playable) {
  return [...new Set([current, ...added.filter(playable), ...upcoming(queue, { playable })].filter(Boolean))];
}
