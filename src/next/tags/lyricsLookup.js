// Finds a song's lyrics on LRCLIB (https://lrclib.net/docs.txt), with the time of each line where it
// has them. Only ever called by a click. Sends the title, the artist and the length, nothing else.
// Pure: `fetch` and the wait are passed in. What it finds is offered, never put in the form.
//
// A live version or a remix has other times, so the length decides: up to 2 seconds away the times
// are good, up to 5 they are offered to be checked, further away only the words are.
import { buildLrc, parseLrc, withOffset, wordsOf } from '../../../electron/lyrics.mjs';

const SAME_S = 2, NEAR_S = 5;
const GAP_MS = 300, TIMEOUT_MS = 10_000;
const MAX_CHARS = 256 * 1024, MAX_LINES = 2000, MAX_OFFERS = 5;
const API = 'https://lrclib.net/api';

// ── Names ─────────────────────────────────────────────────────────────────────

// Without case, accents, Hebrew vowel points or punctuation.
export const plainName = (s) => String(s ?? '').normalize('NFKD').replace(/[\p{M}'’‘`´"”“׳״]/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Words that mean another recording, with its own times.
const KINDS = {
  live: 'live', הופעה: 'live', בהופעה: 'live', מהופעה: 'live', לייב: 'live', concert: 'live', unplugged: 'live',
  remix: 'remix', mix: 'remix', רמיקס: 'remix', acoustic: 'acoustic', אקוסטי: 'acoustic', אקוסטית: 'acoustic',
  edit: 'edit', demo: 'demo', דמו: 'demo', karaoke: 'karaoke', קריוקי: 'karaoke', cover: 'cover', קאבר: 'cover',
  version: 'version', גרסה: 'version', גרסת: 'version', extended: 'extended', instrumental: 'instrumental',
};
const kindsIn = (s) => [...new Set(plainName(s).split(' ').map((w) => (Object.hasOwn(KINDS, w) ? KINDS[w] : null)).filter(Boolean))].sort();
const kindOf = (title, album) => [...new Set([...kindsIn(title), ...kindsIn(album).filter((k) => k === 'live')])].sort().join();

const EXTRA = /\b(feat|ft|featuring|remaster(ed)?|official|lyrics?|video|audio|hd|hq|4k)\b|רשמי|קליפ|עם מילים/iu;
// The name without what was added around it ("feat.", "Remastered", "Official Video"). What tells one
// recording from another stays.
export function cleanName(name) {
  const isExtra = (part) => EXTRA.test(part) && !kindsIn(part).length;
  const out = String(name ?? '')
    .replace(/\s*[([{]([^()[\]{}]*)[)\]}]/g, (all, inside) => (isExtra(inside) ? '' : all))
    .split(/\s+[-–—|]\s+(?![^([{]*[)\]}])/).filter((part, i) => i === 0 || !(isExtra(part) || /^topic$/i.test(part) || /הערוץ הרשמי/.test(part))).join(' - ')
    .replace(/\s+(feat|ft|featuring)\.?\s.*$/i, '').trim();
  return out || String(name ?? '').trim();
}

// 2 the same, 1 one inside the other ("Artist" and "Artist & Friend"), 0 different.
function likeName(a, b) {
  const [x, y] = [plainName(cleanName(a)), plainName(cleanName(b))];
  if (!x || !y) return 0;
  return x === y ? 2 : ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `) ? 1 : 0;
}

// ── What comes back ───────────────────────────────────────────────────────────

const cleanText = (s) => s.replace(/\r\n?/g, '\n').replace(/\p{Cc}/gu, (c) => (c === '\n' || c === '\t' ? c : ''));
const fits = (s) => typeof s === 'string' && !!s.trim() && s.length <= MAX_CHARS && s.split(/\r\n|\r|\n/).length <= MAX_LINES;

// Timed lines that can be trusted for a song this long (seconds), or null.
export function readTimes(synced, duration) {
  const lrc = fits(synced) ? parseLrc(cleanText(synced)) : null;
  if (!lrc) return null;
  let last = 0;
  const lines = withOffset(lrc).filter((l) => l.time !== null || l.text)
    .map(({ time, text }) => ({ time: (last = time ?? last), text }))
    .sort((a, b) => a.time - b.time);
  const sung = lines.filter((l) => l.text);
  if (lines.length > MAX_LINES || new Set(sung.map((l) => l.time)).size < 2) return null;
  return sung.at(-1).time > (duration + SAME_S) * 1000 ? null : lines;
}

// Every line earlier (below 0) or later. Always from the lines as they were found: a shift that
// stopped at the song's start would not come back whole.
export const shiftLines = (lines, ms) => lines.map((l) => ({ ...l, time: l.time === null ? null : Math.max(0, l.time + ms) }));
export const toLrc = (lines) => buildLrc({ lines });

// One answer of LRCLIB's, as something to offer; null when it is no use for this song.
// `check`: why it needs a look ('length', 'version', 'artist', 'title'), null when it doesn't.
function offerOf(record, song) {
  if (!record || typeof record !== 'object' || record.instrumental) return null;
  const title = likeName(song.title, record.trackName), artist = likeName(song.artist, record.artistName);
  if (!title || (!artist && title < 2)) return null;
  const diff = song.duration > 0 && record.duration > 0 ? Math.abs(song.duration - record.duration) : null;
  const about = { id: record.id, title: String(record.trackName ?? ''), artist: String(record.artistName ?? ''), album: String(record.albumName ?? ''), duration: record.duration ?? null, diff };
  const lines = diff !== null && diff <= NEAR_S ? readTimes(record.syncedLyrics, song.duration) : null;
  const check = diff > SAME_S ? 'length' : kindOf(song.title, song.album) !== kindOf(record.trackName, record.albumName) ? 'version' : !artist ? 'artist' : title < 2 ? 'title' : null;
  if (lines) return { ...about, kind: 'timed', lines, text: wordsOf(lines), check };
  // (another artist's song of the same name has other words)
  if (!artist) return null;
  const given = fits(record.plainLyrics) ? record.plainLyrics : fits(record.syncedLyrics) ? record.syncedLyrics : null;
  const text = given && wordsOf(parseLrc(cleanText(given))?.lines ?? [{ text: cleanText(given) }]);
  return text ? { ...about, kind: 'words', text, check: null } : null;
}

// The best first: times that need no look, then the closest in length. One offer with the words only.
function rank(offers) {
  const seen = new Set();
  const all = [...offers].sort((a, b) => !!a.check - !!b.check || (a.diff ?? 1e9) - (b.diff ?? 1e9))
    .filter((o) => { const key = o.kind === 'timed' ? toLrc(o.lines) : o.text; return !seen.has(key) && seen.add(key); });
  return [...all.filter((o) => o.kind === 'timed').slice(0, MAX_OFFERS - 1), ...all.filter((o) => o.kind === 'words').slice(0, 1)]
    .map((o, i) => ({ ...o, selected: i === 0 && o.kind === 'timed' && !o.check }));
}

// ── Asking ────────────────────────────────────────────────────────────────────

class Stop extends Error { constructor(result) { super(result.status); this.result = result; } }
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

// → { status, offers, retryAfter? }. status: 'found', 'instrumental', 'none', 'offline' (no answer),
// 'busy' (ask again after `retryAfter` seconds), 'failed' (an answer that makes no sense) or
// 'cancelled'. `song`: { title, artist, album, duration (seconds) }; the album is only compared here,
// never sent. `other`: the names of an online result the user chose, if any.
export async function findLyrics(song, { other = null, version, signal, fetch = globalThis.fetch, wait = pause } = {}) {
  let asked = 0;
  const get = async (url, headers, retried = false) => {
    if (asked++) await wait(GAP_MS);
    if (signal?.aborted) throw new Stop({ status: 'cancelled' });
    let res, body;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]) });
      body = res.ok ? await res.text() : null;
    } catch { throw new Stop({ status: signal?.aborted ? 'cancelled' : 'offline' }); }
    if (signal?.aborted) throw new Stop({ status: 'cancelled' });
    if (res.status === 404 || res.status === 400) return null;
    if (res.status === 503 || res.status === 429) {
      const after = Number(res.headers?.get('Retry-After')) || (res.status === 429 ? 60 : 2);
      if (res.status === 429 || retried || after > 5) throw new Stop({ status: 'busy', retryAfter: after });
      await wait(after * 1000);
      return get(url, headers, true);
    }
    try { if (res.ok) return JSON.parse(body); } catch { /* not what was asked for */ }
    throw new Stop({ status: 'failed' });
  };
  const lrclib = (path, params) => get(`${API}/${path}?${new URLSearchParams(params)}`, { 'Lrclib-Client': `Sonus/${version}` });

  const title = String(song.title ?? '').trim(), artist = String(song.artist ?? '').trim();
  if (!title) return { status: 'none', offers: [] };
  const offers = [];
  const take = (records, as = song) => { for (const r of Array.isArray(records) ? records : [records]) { const o = offerOf(r, as); if (o) offers.push(o); } };
  const timed = () => offers.some((o) => o.kind === 'timed');
  const found = () => ({ status: 'found', offers: rank(offers) });
  try {
    const seconds = Math.round(song.duration);
    if (artist && seconds >= 1 && seconds <= 3600) {
      const exact = await lrclib('get', { track_name: title, artist_name: artist, duration: seconds });
      if (exact?.instrumental) return { status: 'instrumental', offers: [] };
      take(exact);
      if (timed()) return found();
    }
    take(await lrclib('search', { track_name: title, ...(artist ? { artist_name: artist } : {}) }));
    if (timed()) return found();

    // Once more: by the names of the result that was chosen, or without what was added to them, or
    // by the title alone (many Hebrew songs have their artist in English letters, or the other way).
    const names = [other && { title: other.title, artist: other.artist }, { title: cleanName(title), artist: cleanName(artist) }]
      .find((n) => n?.title && (plainName(n.title) !== plainName(title) || plainName(n.artist) !== plainName(artist)));
    if (names) take(await lrclib('search', { track_name: names.title, ...(names.artist ? { artist_name: names.artist } : {}) }), { ...song, ...names });
    else if (artist) take(await lrclib('search', { track_name: title }));
    if (offers.length) return found();

    // lyrics.ovh has words only.
    if (artist) {
      const words = await get(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`).catch((err) => { if (err.result?.status === 'cancelled') throw err; }); // (LRCLIB did answer: it has none)
      if (fits(words?.lyrics)) return { status: 'found', offers: [{ kind: 'words', text: cleanText(words.lyrics).trim(), title, artist, album: '', duration: null, diff: null, check: null, selected: false }] };
    }
    return { status: 'none', offers: [] };
  } catch (err) {
    if (!(err instanceof Stop)) throw err;
    // (a later question failed: what was found before it still counts)
    return offers.length && err.result.status !== 'cancelled' ? found() : { offers: [], ...err.result };
  }
}
