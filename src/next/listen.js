// What Listen shows: where the music was left, and a shelf with a few choices. Pure, and the same all
// day: nothing is drawn by lot but with the date as the seed.
import { albumsOf, decadesOf } from './groups.js';
import { sortAlbums } from './albums.js';
import { stackOf } from './sets.js';

export const SHELF_MOST = 24;
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const songsIn = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'song' : 'songs'}`;

/** The day `now` is in, as its first moment: what "today" means here. */
export const dayOf = (now) => new Date(now).setHours(0, 0, 0, 0);
/** A number for this text on this day, the same each time. */
export function lot(day, text) {
  let h = (2166136261 ^ Math.floor(day / 60000)) >>> 0;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
}
const byLot = (list, day, textOf) => list.map((x) => [lot(day, textOf(x)), x]).sort((a, b) => a[0] - b[0]).map((k) => k[1]);

// One place on the shelf: as Cover.jsx, CoverRoom.jsx and light.js want an album.
const place = (cover, { id, title, artist, songs, of, said }) => ({ ...cover, id, title, artist, songs, of, said, missing: false });

/** Songs last played more than a year before `day`, one an album (drawn by lot). Never played is not in it: nobody knows. */
export function unheard(library, day) {
  const old = library.filter((t) => t.lastPlayed > 0 && t.lastPlayed < day - YEAR_MS && !t.missing);
  const seen = new Set(), out = [];
  for (const t of byLot(old, day, (x) => x.filePath)) {
    const record = t.album?.trim() ? `${t.album}\n${t.albumArtist || t.artist}` : t.filePath;
    if (seen.has(record)) continue;
    seen.add(record);
    if (out.push(t) === SHELF_MOST) break;
  }
  return out;
}

/** The shelf's choices that have something in them: [{ id, label, items }]. `sets`: as setPage gives them. */
export function shelvesOf(library, sets, day) {
  const choices = [
    { id: 'added', label: 'Added lately', items: sortAlbums(albumsOf(library), { field: 'dateAdded', dir: 'desc' }).slice(0, SHELF_MOST) },
    { id: 'unheard', label: 'Not heard in a year', items: unheard(library, day).map((t) => place(stackOf([t])[0], { id: t.filePath, title: t.title, artist: t.artist || 'Unknown artist', songs: [t], said: `${t.title}, ${t.artist || 'Unknown artist'}, song` })) },
    { id: 'sets', label: 'Your Sets', items: sets.filter((s) => s.songs.length).map((s) => place(s.stack[0], { id: s.id, title: s.name, artist: songsIn(s.songs.length), songs: s.songs, of: s, said: `${s.name}, Set, ${songsIn(s.songs.length)}` })) },
    { id: 'decades', label: 'Decades', items: decadesOf(library).map((d) => {
      const covered = d.songs.filter((t) => t.thumb), from = covered.length ? covered : d.songs;
      return place(stackOf([from[lot(day, d.id) % from.length]])[0], { id: d.id, title: d.name, artist: songsIn(d.songs.length), songs: d.songs, of: d, said: `${d.name}, ${songsIn(d.songs.length)}` });
    }) },
  ];
  return choices.filter((c) => c.items.length);
}

// A list is called by where it came from. (The Library's own pages are not names of music.)
const PAGE_NAMES = { songs: 'Your songs', wall: 'Your songs' };
export const nameOfList = (source, first) => (source?.label ? (source.item?.type === 'page' && PAGE_NAMES[source.item.key]) || source.label : first?.title ?? '');

/**
 * Where the music was left: { title, songs, source, live }. `live`: it is the song loaded now and what
 * comes after it (`coming`: paths), and Play goes on with it. Otherwise the last list played that still has
 * songs here, or null if nothing was ever played.
 */
export function pickUp({ current, source, coming, lists, byPath }) {
  const here = (paths) => paths.map((p) => byPath.get(p)).filter((t) => t && !t.missing);
  if (current) return { title: nameOfList(source, current), songs: [current, ...here(coming)], source, live: true };
  for (const l of lists) {
    const songs = here(l.paths);
    if (songs.length) return { title: nameOfList(l.source, songs[0]), songs, source: l.source, live: false };
  }
  return null;
}

/** How high things stand on the page, in css px. `tall`: the covers' room, `top`: where it begins. `low`: above it there is room for one line only. */
export function listenLayout({ w, h }) {
  const tall = Math.round(Math.max(96, Math.min(250, h * 0.235, w * 0.42))), names = 56, bar = 108;
  const top = h - bar - names - tall;
  return { tall, names, top, low: top < 270 };
}
