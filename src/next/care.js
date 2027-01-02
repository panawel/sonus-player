// What Care counts, and what its panel sends. Pure.
import { BY_LACK, decadesOf, lackingOf, languagesOf, qualitiesOf, yearsOf } from './groups.js';
import { canWrite } from './tags/form.js';

/** What can be changed for many songs at once (the cover besides), in the panel's order. */
export const FIX_FIELDS = ['genre', 'artist', 'albumArtist', 'album', 'year'];
/** The columns the years are drawn in, at most. */
export const YEARS_SHOWN = 80;

const many = (n, one, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
export const songsOf = (n) => many(n, 'song');

let of = null, made = null;
/** All of it for one library: kept until the library changes. */
export function careOf(library) {
  if (of === library) return made;
  const lacking = new Map(lackingOf(library).map((g) => [g.id, g.songs.length]));
  const incomplete = new Set(lackingOf(library).flatMap((g) => g.songs.map((t) => t.filePath))).size;
  const years = yearsOf(library).map((g) => ({ year: Number(g.id), count: g.songs.length }));
  const last = Math.max(...years.map((y) => y.year)), first = Math.max(Math.min(...years.map((y) => y.year)), last - YEARS_SHOWN + 1);
  const byYear = new Map(years.map((y) => [y.year, y.count]));
  const counted = (groups) => groups.map((g) => ({ id: g.id, name: g.name, count: g.songs.length }));
  of = library;
  made = {
    songs: library.length, complete: library.length - incomplete,
    gaps: BY_LACK.map(([id, words]) => ({ id, words, count: lacking.get(id) ?? 0 })),
    years: years.length ? Array.from({ length: last - first + 1 }, (_, i) => ({ year: first + i, count: byYear.get(first + i) ?? 0 })) : [],
    older: years.reduce((n, y) => n + (y.year < first ? y.count : 0), 0),
    decades: decadesOf(library).length,
    qualities: counted(qualitiesOf(library)), languages: counted(languagesOf(library)),
  };
  return made;
}

/** What these songs say in a field, for its empty line: all the same, nothing anywhere, or not the same. */
export function nowSays(songs, field) {
  const says = new Set(songs.map((t) => String(t[field] ?? '').trim()));
  if (says.size > 1) return 'Different, kept';
  const [only] = says;
  return only ? `${only}, kept` : 'Empty, kept';
}

const LABELS = { genre: 'genre', artist: 'artist', albumArtist: 'album artist', album: 'album', year: 'year', picture: 'cover' };
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);

/** What was typed, as the change to send: {} for nothing. `picture`: a data URL, or null for none. */
export function changeOf(fields, picture) {
  const out = {};
  for (const f of FIX_FIELDS) if (fields[f]?.trim()) out[f] = fields[f].trim();
  if (picture) out.picture = picture;
  return out;
}

/** The panel's sentence and button. `songs`: the chosen ones. */
export function fixWords(songs, change) {
  const able = songs.filter((t) => canWrite(t.filePath) && !t.missing), not = songs.length - able.length;
  const names = ['picture', ...FIX_FIELDS].filter((f) => f in change).map((f) => LABELS[f]);
  const cannot = !not ? '' : able.length ? ` ${songsOf(not)} of these can't be changed: the file is missing, or not an MP3, FLAC or WAV.` : '';
  if (!songs.length) return { able, text: 'Choose songs in the list, then type what should change.', button: 'No songs chosen' };
  if (!able.length) return { able, text: 'These songs can\'t be changed: the files are missing, or not MP3, FLAC or WAV.', button: 'Nothing to change' };
  if (!names.length) return { able, text: `Type only what should change.${cannot}`, button: 'Nothing to change yet' };
  return { able, text: `Only the ${list(names)} will change. Everything else in the files stays. ⌘Z puts it back.${cannot}`, button: `Change ${songsOf(able.length)}`, ready: true };
}

/** What the card says of a change that runs, or has run. */
export function cardWords({ undoing, done, total, finished, stopped, changed, failed }) {
  const of_ = `${done.toLocaleString('en-US')} of ${songsOf(total)}`;
  if (!finished) return { title: undoing ? `Putting back ${of_}` : `Changing ${of_}`, text: 'You can keep using Sonus' };
  const text = [stopped && `Stopped after ${done.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}`, failed.length > 0 && `${failed.length.toLocaleString('en-US')} could not be ${undoing ? 'put back' : 'changed'}`].filter(Boolean).join(', ');
  if (changed) return { title: undoing ? `${songsOf(changed)} ${changed === 1 ? 'is' : 'are'} as before` : `${songsOf(changed)} changed`, text: text || (undoing ? 'The old details are back' : 'Everything else in the files stayed') };
  if (failed.length) return { title: `${songsOf(failed.length)} could not be ${undoing ? 'put back' : 'changed'}`, text: failed.length === 1 ? 'The file may be missing or locked' : 'The files may be missing or locked' };
  return { title: 'Nothing was changed', text: stopped ? 'Stopped' : 'The songs say so already' };
}

/** The songs to look at one by one: those the editor can change, without what it reads itself. */
export const oneByOne = (songs, most = 500) => songs.filter((t) => canWrite(t.filePath) && !t.missing).slice(0, most).map(({ lyrics, ...t }) => t); // eslint-disable-line no-unused-vars
