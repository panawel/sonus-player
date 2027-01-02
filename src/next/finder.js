// What "Search everything" (⌘K, Finder.jsx) finds. Pure.
import { foldText, searchWords, trackMatchesWords } from '../librarySearch.js';
import { albumsOf, artistsOf, decadesOf, genresOf, lackingOf, languagesOf, qualitiesOf, yearsOf } from './groups.js';

const many = (n, what) => `${n.toLocaleString('en-US')} ${what}${n === 1 ? '' : 's'}`;
const LIMITS = { artist: 4, album: 5, song: 7, more: 5 };

// How well a name answers: 0 it begins with what was typed, 1 each word begins one of its words,
// 2 the words are somewhere in it, null not at all.
function answer(name, text, words) {
  const n = foldText(name);
  if (!words.every((w) => n.includes(w))) return null;
  if (n.startsWith(text)) return 0;
  const parts = n.split(/[^\p{L}\p{N}]+/u);
  return words.every((w) => parts.some((p) => p.startsWith(w))) ? 1 : 2;
}
// The best `limit` of `list`, in the list's own order where they are equally good.
function best(list, limit, rate, make) {
  const by = [[], [], [], []];
  for (const x of list) { const r = rate(x); if (r !== null && by[r].length < limit) by[r].push(x); }
  const first = by.findIndex((b) => b.length);
  return { rank: first < 0 ? 9 : first, items: by.flat().slice(0, limit).map(make) };
}

/** Sections to show, the one with the best answer first: [{ title, items, all? }]. An item is a song
    ({ type: 'song', song }), a place ({ type: 'place', id }) or something with a page ({ type, id, album }),
    each with a `name` and words beside it (`sub`). `places`: [{ id, label }]. */
export function findAll(library, query, places = []) {
  const words = searchWords(query);
  if (!words.length) return [];
  const text = foldText(query).trim().replace(/\s+/g, ' ');
  const named = (x) => answer(x.name, text, words);
  const page = (type, sub) => (x) => ({ type, id: x.id, name: x.name, sub: sub ?? many(x.songs.length, 'song'), album: x.albums[0] });
  const artists = best(artistsOf(library), LIMITS.artist, named, page('artist'));
  const albums = best(albumsOf(library).filter((a) => !a.single), LIMITS.album,
    (a) => answer(a.title, text, words) ?? (answer(`${a.title} ${a.artist}`, text, words) === null ? null : 3),
    (a) => ({ type: 'album', id: a.id, name: a.title, sub: [a.artist, parseInt(a.year, 10) || null].filter(Boolean).join(', '), album: a }));
  const found = library.filter((t) => trackMatchesWords(t, words));
  const songs = best(found, LIMITS.song, (t) => answer(t.title, text, words) ?? 3, (t) => ({ type: 'song', id: t.filePath, name: t.title, sub: t.artist, song: t }));
  const rest = [['genre', genresOf], ['decade', decadesOf], ['year', yearsOf], ['language', languagesOf], ['quality', qualitiesOf], ['missing', lackingOf]]
    .map(([type, of]) => best(of(library), 3, (x) => { const r = named(x); return r === 2 ? null : r; }, page(type)));
  const spots = best(places, 4, (p) => { const r = answer(p.label, text, words); return r === 2 ? null : r; }, (p) => ({ type: 'place', id: p.id, name: p.label, sub: '' }));
  const more = { rank: Math.min(spots.rank, ...rest.map((r) => r.rank)) + 0.5, items: [...spots.items, ...rest.flatMap((r) => r.items)].slice(0, LIMITS.more) };
  return [{ title: 'Artists', ...artists }, { title: 'Albums', ...albums }, { title: 'Songs', ...songs, all: found.length }, { title: 'Go to', ...more }]
    .filter((s) => s.items.length).sort((a, b) => a.rank - b.rank).map(({ rank, ...s }) => s); // eslint-disable-line no-unused-vars
}

/** The songs a pick among the songs found plays: all that were found, the best answers first. */
export function foundSongs(library, query) {
  const words = searchWords(query), text = foldText(query).trim().replace(/\s+/g, ' ');
  return best(library.filter((t) => trackMatchesWords(t, words)), Infinity, (t) => answer(t.title, text, words) ?? 3, (t) => t).items;
}

/** What there is to look around in before anything is typed: [{ title, type, items }]. One choice is no choice. */
export const browse = (library) => [
  { title: 'Decades', type: 'decade', items: decadesOf(library), least: 2 },
  { title: 'Languages', type: 'language', items: languagesOf(library), least: 2 },
  { title: 'Sound quality', type: 'quality', items: qualitiesOf(library), least: 2 },
  { title: 'Something missing', type: 'missing', items: lackingOf(library), least: 1 },
].filter((g) => g.items.length >= g.least);
