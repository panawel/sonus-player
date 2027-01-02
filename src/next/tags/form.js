// The Tag Editor's form as plain data: what the file says, what was changed, and what a save sends
// (only what was changed). Pure.
import { parseLrc, withOffset, wordsOf } from '../../../electron/lyrics.mjs';
import { shiftLines, toLrc } from './lyricsLookup.js';

export const FIELDS = ['title', 'artist', 'album', 'albumArtist', 'year', 'genre', 'trackNumber', 'trackTotal', 'discNumber', 'discTotal', 'composer', 'comment', 'bpm'];
export const LABELS = {
  title: 'Title', artist: 'Artist', album: 'Album', albumArtist: 'Album artist', year: 'Year', genre: 'Genre', trackNumber: 'Track', trackTotal: 'Tracks',
  discNumber: 'Disc', discTotal: 'Discs', composer: 'Composer', comment: 'Comment', bpm: 'BPM', picture: 'Cover', lyrics: 'Lyrics',
};
const WRITABLE = ['mp3', 'flac', 'wav'];
const text = (v) => (v == null ? '' : String(v).trim());

export const extensionOf = (filePath) => /\.([^./\\]+)$/.exec(filePath ?? '')?.[1].toLowerCase() ?? '';
export const canWrite = (filePath) => WRITABLE.includes(extensionOf(filePath));
export const fileName = (filePath) => (filePath ?? '').split('/').pop().replace(/\.[^.]+$/, '');

// Lyrics here: { lines, shift } when they have times (`shift`: ms they were moved by hand; kept apart,
// so that moving them back gives the very same times), or { text }.
export const lyricsOf = (words, lines) => (lines ? { lines, shift: 0 } : { text: words ?? '' });
export const timedNow = (lyrics) => (lyrics.lines ? (lyrics.shift ? shiftLines(lyrics.lines, lyrics.shift) : lyrics.lines) : null);
export const wordsNow = (lyrics) => (lyrics.lines ? wordsOf(lyrics.lines) : lyrics.text);
// Typed or pasted words; with the times in them ("[00:12.50]…") they are timed ones.
export function typedLyrics(typed) {
  const lrc = parseLrc(typed);
  return lrc && new Set(lrc.lines.filter((l) => l.time !== null && l.text).map((l) => l.time)).size > 1
    ? { lines: withOffset(lrc).map(({ time, text: t }) => ({ time, text: t })), shift: 0 } : { text: typed };
}

// The form as the file has it. `read`: what main found in the file (tags:read), null when it couldn't
// be read; then the library's own copy stands in.
export function savedForm(track, read) {
  const from = read?.fields ?? track;
  const fields = Object.fromEntries(FIELDS.map((f) => [f, text(from[f])]));
  return { fields, picture: undefined, lyrics: lyricsOf(from.lyrics, read?.lines ?? null), words: from.lyrics ?? '' };
}

const sameLines = (a, b) => a.length === b.length && a.every((l, i) => l.time === b[i].time && l.text === b[i].text);
// What to send for the lyrics; undefined when they are as they were.
function lyricsChange(saved, now) {
  const was = timedNow(saved.lyrics), is = timedNow(now);
  if (!is) return text(now.text) === text(was ? wordsOf(was) : saved.lyrics.text) && !was ? undefined : now.text;
  if (was && sameLines(was, is)) return undefined;
  // Only words were corrected: the words alone are sent, and the writer gives each line its own times
  // back, those inside a line too. (Not if they now say what the file's plain copy
  // already says: the writer would see nothing to do.)
  const onlyWords = was && was.length === is.length && was.every((l, i) => l.time === is[i].time && !l.text === !is[i].text) && wordsOf(is) !== text(saved.words);
  return onlyWords ? wordsOf(is) : toLrc(is);
}

// { field: new value } for all that differs. `picture`: undefined untouched, null removed, or a data URL.
export function changesOf(saved, form) {
  const out = {};
  for (const f of FIELDS) if (text(form.fields[f]) !== text(saved.fields[f])) out[f] = text(form.fields[f]);
  if (form.picture !== undefined) out.picture = form.picture;
  const lyrics = lyricsChange(saved, form.lyrics);
  if (lyrics !== undefined) out.lyrics = lyrics;
  return out;
}

// "Year and genre changed". A number and its total are one thing here.
export function changesInWords(changes) {
  const names = [...new Set(Object.keys(changes).map((f) => ({ trackTotal: 'trackNumber', discTotal: 'discNumber' })[f] ?? f))].map((f) => LABELS[f]);
  if (!names.length) return '';
  if (names.length > 3) return `${names.length} details changed`;
  const list = names.map((n, i) => (i && n !== 'BPM' ? n.toLowerCase() : n));
  return `${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0]} changed`;
}

// An online result beside the form: [{ key, old, now }], what it would change. Nothing it leaves empty
// is offered. Track and disc go as pairs.
export function offeredBy(result, fields) {
  const out = [];
  for (const f of ['title', 'artist', 'album', 'albumArtist', 'year', 'genre']) {
    if (text(result[f]) && text(result[f]) !== text(fields[f])) out.push({ key: f, label: LABELS[f], old: text(fields[f]), now: text(result[f]), set: { [f]: text(result[f]) } });
  }
  const pair = (no, of) => (text(no) ? (text(of) ? `${text(no)} of ${text(of)}` : text(no)) : '');
  for (const [no, of] of [['trackNumber', 'trackTotal'], ['discNumber', 'discTotal']]) {
    if (!text(result[no])) continue;
    const set = { [no]: text(result[no]), ...(text(result[of]) ? { [of]: text(result[of]) } : {}) };
    const old = pair(fields[no], fields[of]), now = pair(set[no], set[of] ?? fields[of]);
    if (old !== now) out.push({ key: no, label: LABELS[no], old, now, set });
  }
  return out;
}
