// The song list's own rules: its orders, its columns, moving songs by hand. Pure.
import { compareBy, getSortValue } from '../trackUtils.js';

// Every order the list has. `first`: the direction a first click gives. Those without a column
// heading are in the sort menu only.
export const SORTS = [
  { id: 'manual', label: 'My order', first: 'asc' },
  { id: 'dateAdded', label: 'Recently added', first: 'desc' },
  { id: 'title', label: 'Title', first: 'asc' },
  { id: 'artist', label: 'Artist', first: 'asc' },
  { id: 'album', label: 'Album', first: 'asc' },
  { id: 'year', label: 'Year', first: 'asc' },
  { id: 'genre', label: 'Genre', first: 'asc' },
  { id: 'duration', label: 'Time', first: 'asc' },
  { id: 'playCount', label: 'Most played', first: 'desc' },
  { id: 'lastPlayed', label: 'Last played', first: 'desc' },
];
const byId = new Map(SORTS.map((s) => [s.id, s]));
export const MY_ORDER = { field: 'manual', dir: 'asc' };
export const sortLabel = (sort) => (byId.get(sort.field) ?? SORTS[0]).label;

/** A saved order, or null if it is none of ours. */
export const readSort = (s) => (byId.has(s?.field) && (s.dir === 'asc' || s.dir === 'desc') ? { field: s.field, dir: s.dir } : null);

/** Picked in the menu: that order; picked again, the other way round. */
export function pickSort(sort, field) {
  if (field === 'manual') return MY_ORDER;
  const first = byId.get(field).first;
  return { field, dir: sort.field !== field ? first : sort.dir === 'asc' ? 'desc' : 'asc' };
}
/** A heading clicked: that order, then the other way round, then back to My order. */
export function clickHeading(sort, field) {
  return sort.field === field && sort.dir !== byId.get(field).first ? MY_ORDER : pickSort(sort, field);
}

const NUMBERS = new Set(['dateAdded', 'playCount', 'lastPlayed']);
const number = (v) => { const n = parseInt(v, 10); return n > 0 ? n : Infinity; };
// Inside one album: as the record has them.
export const onTheRecord = (a, b) => (number(a.discNumber) - number(b.discNumber) || 0) || (number(a.trackNumber) - number(b.trackNumber) || 0);

/** The songs in that order (the same array for My order). Songs without the value come last. */
export function sortSongs(songs, { field, dir }) {
  if (field === 'manual' || !byId.has(field)) return songs;
  if (NUMBERS.has(field)) {
    const up = dir === 'asc' ? 1 : -1;
    return [...songs].sort((a, b) => {
      const x = a[field] || 0, y = b[field] || 0;
      return !x || !y ? (x ? -1 : y ? 1 : 0) : up * (x - y);
    });
  }
  const main = compareBy(field, dir);
  if (field !== 'artist' && field !== 'album') return [...songs].sort(main);
  const album = compareBy('album');
  return [...songs].sort((a, b) => main(a, b) || (field === 'artist' ? album(a, b) : 0) || (getSortValue(a, 'album') ? onTheRecord(a, b) : 0));
}

/** The library with `paths` taken out and put, in the order they had, before `before` (null: last). */
export function moveSongs(library, paths, before) {
  const moving = new Set(paths);
  if (before !== null && moving.has(before)) { // dropped on one of themselves: before the next that stays
    const from = library.findIndex((t) => t.filePath === before);
    before = library.slice(from).find((t) => !moving.has(t.filePath))?.filePath ?? null;
  }
  const rest = library.filter((t) => !moving.has(t.filePath));
  const at = before === null ? rest.length : rest.findIndex((t) => t.filePath === before);
  if (at < 0) return library;
  const next = [...rest.slice(0, at), ...library.filter((t) => moving.has(t.filePath)), ...rest.slice(at)];
  return next.every((t, i) => t === library[i]) ? library : next;
}

/** Where to put songs one row up (-1) or down (1) in the list shown: the `before` of moveSongs, or undefined at an end. */
export function stepBefore(shown, paths, step) {
  const moving = new Set(paths);
  const spots = shown.map((t, i) => (moving.has(t.filePath) ? i : -1)).filter((i) => i >= 0);
  if (!spots.length) return undefined;
  if (step < 0) return spots[0] > 0 ? shown[spots[0] - 1].filePath : undefined;
  const last = spots.at(-1);
  return last < shown.length - 1 ? shown[last + 2]?.filePath ?? null : undefined;
}

/** The columns between the name and the heart, for a list this wide. */
export const COLUMNS = [
  { id: 'album', label: 'Album', from: 700, size: 'minmax(0, 1fr)' },
  { id: 'year', label: 'Year', from: 790, size: '46px' },
  { id: 'genre', label: 'Genre', from: 1080, size: 'minmax(0, .6fr)' },
];
export const columnsFor = (width) => COLUMNS.filter((c) => width >= c.from);
export const gridOf = (columns) => ['44px', 'minmax(0, 1.35fr)', ...columns.map((c) => c.size), '30px', '46px'].join(' ');
export const NUMBERED = '26px minmax(0, 1fr) 30px 46px'; // (an album's songs)
export const ROWS = { large: 60, small: 44 };
export const DISC = 42; // the space a new disc's name takes above its first song
