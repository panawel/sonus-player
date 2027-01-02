// The library by album, by artist and by genre: what those pages and every way to them use. Pure.
// Each is worked out once for a library and kept until the library changes.
import { foldText } from '../librarySearch.js';
import { compareBy } from '../trackUtils.js';
import { splitArtists } from '../audioUtils.js';
import { groupAlbums, sortAlbums } from './albums.js';

const fold = (s) => foldText(s).trim();
const once = (fn) => { let of, made; return (library) => { if (of !== library) { made = fn(library); of = library; } return made; }; };
const clean = (s) => String(s ?? '').trim();
const various = (s) => /^various( artists)?$|^va$/i.test(s);
const byName = compareBy('title');
// (A to Z; Hebrew names after them, as everywhere else)
const named = (entries) => entries.map((e) => ({ e, title: e.name })).sort(byName).map((k) => k.e);

export const albumsOf = once(groupAlbums);

// Who a song is by. "A feat. B" is two artists; "A & B" and "A, B" are two only if one of them is in
// the library alone as well ("Simon & Garfunkel" stays one name).
const FEATURING = /\s+[([]?(?:feat|ft|featuring)\b\.?\s*/i;
function artistReader(library) {
  const alone = new Set();
  for (const t of library) {
    const a = clean(t.artist), w = clean(t.albumArtist);
    if (a && splitArtists(a).length === 1) alone.add(fold(a));
    if (w && !various(w)) alone.add(fold(w));
  }
  const seen = new Map();
  const split = (artist) => artist.split(FEATURING).flatMap((part, i) => {
    const name = i ? part.replace(/[)\]]+$/, '').trim() : part.trim();
    if (!name || alone.has(fold(name))) return name ? [name] : [];
    const each = splitArtists(name);
    return each.some((n) => alone.has(fold(n))) ? each : [name];
  });
  return (t) => {
    const artist = clean(t.artist), owner = clean(t.albumArtist), key = `${artist}\n${owner}`;
    let names = seen.get(key);
    if (!names) {
      names = artist ? split(artist) : [];
      if (owner && !various(owner) && !names.some((n) => fold(n) === fold(owner))) names = [owner, ...names];
      seen.set(key, names);
    }
    return names;
  };
}
const genresOfSong = (t) => clean(t.genre).split(/\s*[;,]\s*/).filter(Boolean);

// One entry a name: { id, name, songs, albums }, the songs album by album.
function collect(albums, namesOf) {
  const by = new Map();
  for (const a of albums) for (const t of a.songs) {
    const mine = new Set();
    for (const name of namesOf(t)) {
      const id = fold(name);
      if (!id || mine.has(id)) continue;
      mine.add(id);
      let g = by.get(id);
      if (!g) by.set(id, g = { id, name, songs: [], albums: [] });
      g.songs.push(t);
      if (g.albums.at(-1) !== a) g.albums.push(a);
    }
  }
  return named([...by.values()]);
}

const artistIndex = once((library) => {
  const namesOf = artistReader(library);
  return { namesOf, list: collect(sortAlbums(albumsOf(library), { field: 'year', dir: 'desc' }), namesOf) };
});
/** Every artist, A to Z; an artist's newest album first. */
export const artistsOf = (library) => artistIndex(library).list;
/** Every genre, A to Z; inside one, artist by artist. */
export const genresOf = once((library) => collect(sortAlbums(albumsOf(library), { field: 'artist', dir: 'asc' }), genresOfSong));

/** The pages a song leads to: [{ type, id, name }], its album first. */
export function pagesOf(library, song) {
  const album = albumsOf(library).find((a) => a.songs.some((t) => t.filePath === song.filePath));
  if (!album) return []; // (a song opened from Finder is in no album of the library)
  return [{ type: 'album', id: album.id, name: album.title }, ...artistIndex(library).namesOf(song).map((name) => ({ type: 'artist', id: fold(name), name }))];
}
/** The page of a name as it is written on screen, or null. */
export const artistNamed = (library, name) => { const id = fold(name); return artistsOf(library).find((a) => a.id === id) ?? null; };

// ── pages of one thing: 'album:…', 'artist:…', 'genre:…', 'set:…' (sets.js) ─────────────────────
export const ONE = { album: albumsOf, artist: artistsOf, genre: genresOf };
export const pageKey = (type, id) => `${type}:${id}`;
/** { type, id } of a page's key; `id` is null for a page that is a place ('songs'). */
export function readPage(key) {
  const i = key.indexOf(':'), type = key.slice(0, i);
  return i > 0 && (ONE[type] || type === 'set') ? { type, id: key.slice(i + 1) } : { type: key, id: null };
}
/** What that page shows, or null. `was`: what it showed before: an album whose name was just corrected is still the same page. */
export function findOne(library, { type, id }, was = null) {
  const list = ONE[type](library), one = list.find((x) => x.id === id);
  if (one || !was) return one ?? null;
  const paths = new Set(was.songs.map((t) => t.filePath));
  return list.find((x) => x.songs.some((t) => paths.has(t.filePath))) ?? null;
}

/** Where a new disc starts in an album's songs: index -> "Disc 2". Empty for an album of one disc. */
export function discs(songs) {
  const of = (t) => parseInt(t.discNumber, 10) || 1, starts = new Map();
  songs.forEach((t, i) => { if (!i || of(t) !== of(songs[i - 1])) starts.set(i, `Disc ${of(t)}`); });
  return starts.size > 1 ? starts : new Map();
}

/** A grid of covers in `width` px: how many in a row, and how large. */
export function gridFor(width, least = 158, gap = 22) {
  const columns = Math.max(2, Math.floor((width + gap) / (least + gap)));
  return { columns, gap, size: Math.floor((width - gap * (columns - 1)) / columns) };
}
