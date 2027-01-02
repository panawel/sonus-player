// The library as albums: what the wall, and later the album pages, show. Pure.
import { foldText, trackMatchesWords } from '../librarySearch.js';
import { sortSongs, onTheRecord } from './songs.js';

const folderOf = (path) => path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')));
// ("CD1" and "Disc 2" are halves of one album, not two)
const albumFolder = (path) => folderOf(path).replace(/[/\\](cd|dis[ck])\s*\d+$/i, '');
const fold = (s) => foldText(s).trim();
const mainArtist = (s) => String(s || '').split(/\s+[([]?(?:feat|ft|featuring)\b/i)[0].trim();
const fileName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// Songs of one album name in one folder, with no album artist to tell: a compilation has each track
// number once; the same number twice from two artists means two albums ("Greatest Hits" and another).
function oneRecord(songs) {
  const by = new Map();
  for (const t of songs) {
    const n = parseInt(t.trackNumber, 10);
    if (!(n > 0)) continue;
    const k = `${parseInt(t.discNumber, 10) || 1}/${n}`, who = fold(mainArtist(t.artist));
    if (by.has(k) && by.get(k) !== who) return false;
    by.set(k, who);
  }
  return true;
}

function makeAlbum(id, songs) {
  const list = [...songs].sort((a, b) => onTheRecord(a, b) || fileName.compare(a.filePath, b.filePath));
  const first = list[0];
  const artists = new Map(list.map((t) => [fold(mainArtist(t.artist)), mainArtist(t.artist)]));
  const covered = list.find((t) => t.thumb);
  return {
    id, songs: list,
    title: first.album?.trim() || first.title,
    artist: list.find((t) => t.albumArtist?.trim())?.albumArtist.trim() || (artists.size > 1 ? 'Various artists' : list.length > 1 ? mainArtist(first.artist) : first.artist) || 'Unknown artist',
    single: !first.album?.trim(),
    year: list.find((t) => parseInt(t.year, 10) > 0)?.year ?? '', genre: list.find((t) => t.genre)?.genre ?? '',
    dateAdded: list.reduce((n, t) => Math.max(n, t.dateAdded || 0), 0),
    thumb: covered?.thumb ?? null, coverPath: (covered ?? first).filePath,
    light: `${first.title} ${first.artist}`, // (a cover made from a name is made from this one, here and on Now Playing)
    missing: list.every((t) => t.missing),
  };
}

/** One entry for each album, and one for each song that names none. */
export function groupAlbums(library) {
  const groups = new Map();
  for (const t of library) {
    const name = fold(t.album), who = fold(t.albumArtist);
    const id = !name ? `song\n${t.filePath}` : who ? `album\n${name}\n${who}` : `folder\n${name}\n${albumFolder(t.filePath)}`;
    const g = groups.get(id);
    if (g) g.push(t); else groups.set(id, [t]);
  }
  const out = [];
  for (const [id, songs] of groups) {
    if (!id.startsWith('folder') || oneRecord(songs)) { out.push(makeAlbum(id, songs)); continue; }
    const byArtist = new Map();
    for (const t of songs) { const k = fold(mainArtist(t.artist)); if (byArtist.has(k)) byArtist.get(k).push(t); else byArtist.set(k, [t]); }
    for (const [k, list] of byArtist) out.push(makeAlbum(`${id}\n${k}`, list));
  }
  return out;
}

export const WALL_SORTS = [
  { id: 'dateAdded', label: 'Recently added', first: 'desc' },
  { id: 'artist', label: 'Artist', first: 'asc' },
  { id: 'album', label: 'Album', first: 'asc' },
  { id: 'year', label: 'Year', first: 'desc' },
];
export const readWallSort = (s) => (WALL_SORTS.some((x) => x.id === s?.field) && (s.dir === 'asc' || s.dir === 'desc') ? { field: s.field, dir: s.dir } : { field: 'dateAdded', dir: 'desc' });
export const pickWallSort = (sort, id) => ({ field: id, dir: sort.field === id ? (sort.dir === 'asc' ? 'desc' : 'asc') : WALL_SORTS.find((s) => s.id === id).first });

/** The albums in that order (songs without an album stand under their own names). */
export function sortAlbums(albums, { field, dir }) {
  const keyed = albums.map((a) => ({ a, album: a.title, title: a.title, artist: a.artist, year: a.year, dateAdded: a.dateAdded }));
  return sortSongs(keyed, { field, dir }).map((k) => k.a);
}

const letter = (s) => { const c = foldText(s).trim()[0]?.toUpperCase() ?? ''; return !c ? '' : /\d/.test(c) ? '0-9' : /\p{L}/u.test(c) ? c : '#'; };
function when(ms, now) {
  if (!ms) return '';
  const d = new Date(ms), n = new Date(now);
  if (d.toDateString() === n.toDateString()) return 'Today';
  const months = (n.getFullYear() - d.getFullYear()) * 12 + n.getMonth() - d.getMonth();
  if (months <= 0) return 'This month';
  return months < 12 ? d.toLocaleDateString('en-US', { month: 'long' }) : String(d.getFullYear());
}

/** By its own name, artist, year and genre, or by one of its songs. */
export const albumMatches = (album, words) => trackMatchesWords(album, words) || album.songs.some((t) => trackMatchesWords(t, words));

/** The names along the line above the wall, as many as fit in `width` px: { text, at }, `at` from 0 to 1.
    `wall`: its layout; each name stands where the line's handle is when its first column is in the middle. */
export function rulerMarks(albums, sort, wall, width, now = Date.now()) {
  const out = [], length = wall.last - wall.first;
  let was = null, free = -Infinity;
  for (let c = 0; c < wall.columns && length > 0; c++) {
    const a = albums[c * wall.rows];
    const text = sort.field === 'dateAdded' ? when(a.dateAdded, now) : sort.field === 'year' ? String(parseInt(a.year, 10) || '') : letter(sort.field === 'artist' ? a.artist : a.title);
    if (text === was) continue;
    was = text;
    const at = Math.max(0, Math.min(1, (c - wall.first) / length)), x = at * width, wide = text.length * 7.5;
    if (!text || x < free || x + wide > width + 12) continue;
    out.push({ text, at });
    free = x + wide + 18;
  }
  return out;
}
