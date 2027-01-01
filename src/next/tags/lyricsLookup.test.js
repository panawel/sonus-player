import { describe, expect, it, vi } from 'vitest';
import { parseLrc } from '../../../electron/lyrics.mjs';
import { cleanName, findLyrics, plainName, readTimes, shiftLines, toLrc } from './lyricsLookup.js';

const LRC = '[00:01.00] first\n[00:02.50] \n[00:04.00] second';
const song = { title: 'A Song', artist: 'Someone', album: '', duration: 200.4 };
const rec = (more) => ({ id: 1, trackName: 'A Song', artistName: 'Someone', albumName: 'Album', duration: 200, instrumental: false, plainLyrics: 'first\n\nsecond', syncedLyrics: LRC, ...more });
const answer = (status, body, headers = {}) => ({ status, ok: status < 300, headers: { get: (k) => headers[k] ?? null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
// Answers in turn, the last one again and again; remembers what was asked.
function site(...answers) {
  const urls = [], sent = [];
  const fetch = vi.fn(async (url, init) => {
    urls.push(decodeURIComponent(url.replaceAll('+', ' '))); sent.push(init);
    const a = answers[Math.min(urls.length, answers.length) - 1];
    if (a instanceof Error) throw a;
    return a;
  });
  const wait = vi.fn(async () => {});
  return { urls, sent, wait, find: (s = song, more) => findLyrics(s, { fetch, wait, version: '9.9', ...more }) };
}
const none = answer(404, {});

describe('names', () => {
  it('compares without case, accents, vowel points and punctuation', () => {
    expect(plainName('Beyoncé – Don’t!')).toBe('beyonce dont');
    expect(plainName('שָׁלוֹם')).toBe(plainName('שלום'));
  });
  it('drops what was added, and never what makes it another recording', () => {
    expect(cleanName('Song (feat. Other) [Official Video]')).toBe('Song');
    expect(cleanName('Song - Remastered 2011')).toBe('Song');
    expect(cleanName('Song - 2011 Remaster')).toBe('Song');
    expect(cleanName('שיר (קליפ רשמי)')).toBe('שיר');
    expect(cleanName('Someone - Topic')).toBe('Someone');
    for (const t of ['Song (Live)', 'Song (Live - Remastered)', 'Song - Radio Edit', 'Song (Acoustic)', 'Song (X Remix)', 'Video Games', '(Official)']) expect(cleanName(t)).toBe(t);
  });
});

describe('times', () => {
  it('keeps the pauses, applies the offset once, and drops headers and word times', () => {
    expect(readTimes('[ar:Who]\n[offset:+500]\n[00:01.00]<00:01.00>one <00:01.40>two\n[00:02.00]\n[00:03.00]three', 10)).toEqual([{ time: 500, text: 'one two' }, { time: 1500, text: '' }, { time: 2500, text: 'three' }]);
  });
  it('sorts lines, and writes a repeated one out', () => {
    expect(readTimes('[00:05.00]b\n[00:01.00][00:09.00]a', 10).map((l) => l.text)).toEqual(['a', 'b', 'a']);
  });
  it('refuses times that mean nothing, run past the song, or never end', () => {
    expect(readTimes('[00:00.00]a\n[00:00.00]b', 10)).toBeNull();
    expect(readTimes('[00:01.00]a\n[00:13.00]b', 10)).toBeNull();
    expect(readTimes('[00:01.00]a\n[00:09.00]b\n[00:13.00]', 10)).not.toBeNull();
    expect(readTimes('[00:01.00]a\n'.repeat(2001), 10)).toBeNull();
    expect(readTimes(`[00:01.00]${'a'.repeat(300_000)}\n[00:02.00]b`, 10)).toBeNull();
    expect(readTimes(null, 10)).toBeNull();
  });
  it('shifts every line, and back whole', () => {
    const lines = readTimes(LRC, 10);
    expect(shiftLines(lines, -1500).map((l) => l.time)).toEqual([0, 1000, 2500]);
    expect(parseLrc(toLrc(shiftLines(lines, 100))).lines.map((l) => l.time)).toEqual([1100, 2600, 4100]);
  });
});

describe('asking LRCLIB', () => {
  it('sends the title, the artist and the length of the song, and who asks', async () => {
    const s = site(answer(200, rec()));
    const r = await s.find({ ...song, album: 'Secret' });
    expect(s.urls).toEqual(['https://lrclib.net/api/get?track_name=A Song&artist_name=Someone&duration=200']);
    expect(s.sent[0].headers).toEqual({ 'Lrclib-Client': 'Sonus/9.9' });
    expect(r.status).toBe('found');
    expect(r.offers).toMatchObject([{ kind: 'timed', selected: true, check: null, text: 'first\n\nsecond' }]);
  });
  it.each([[202.4, true, null], [204.9, false, 'length'], [197.9, false, 'length']])('offers times by how close the length is (%s seconds)', async (duration, selected, check) => {
    const r = await site(none, answer(200, [rec({ duration })])).find();
    expect(r.offers).toMatchObject([{ kind: 'timed', selected, check }]);
  });
  it('offers only the words of a version with another length, or for a song of unknown length', async () => {
    expect((await site(none, answer(200, [rec({ duration: 210 })]), answer(200, [])).find()).offers).toMatchObject([{ kind: 'words', text: 'first\n\nsecond', selected: false }]);
    const s = site(answer(200, [rec()]));
    expect((await s.find({ ...song, duration: null })).offers).toMatchObject([{ kind: 'words' }]);
    expect(s.urls[0]).toContain('/search?');
  });
  it('puts the closest first, once each', async () => {
    const other = '[00:01.10] first\n[00:04.10] second';
    const r = await site(none, answer(200, [rec({ id: 3, duration: 203.5, syncedLyrics: other }), rec({ id: 1, duration: 202 }), rec({ id: 2, duration: 200 }), rec({ id: 4, duration: 260, plainLyrics: 'x' })])).find();
    expect(r.offers.map((o) => [o.id, o.kind, o.selected])).toEqual([[2, 'timed', true], [3, 'timed', false], [4, 'words', false]]);
  });
  it('never chooses by itself when only one of the two is live or a remix', async () => {
    for (const more of [{ trackName: 'A Song (Live)' }, { albumName: 'Live 2003' }, { trackName: 'A Song - X Remix' }]) {
      expect((await site(answer(200, rec(more))).find()).offers).toMatchObject([{ kind: 'timed', selected: false, check: 'version' }]);
    }
    expect((await site(answer(200, rec({ trackName: 'A Song [Live]' }))).find({ ...song, title: 'A Song (Live)' })).offers[0].selected).toBe(true);
  });
  it('leaves out songs of another name', async () => {
    expect((await site(none, answer(200, [rec({ trackName: 'Something Else' })]), answer(200, []), none).find()).status).toBe('none');
  });
  it('says when it is instrumental', async () => {
    expect(await site(answer(200, rec({ instrumental: true, syncedLyrics: null }))).find()).toEqual({ status: 'instrumental', offers: [] });
  });
  it('asks a third time with the added words taken off, three at most', async () => {
    const s = site(none, answer(200, []), answer(200, [rec()]));
    expect((await s.find({ ...song, title: 'A Song (Official Video)' })).offers[0].selected).toBe(true);
    expect(s.urls[2]).toBe('https://lrclib.net/api/search?track_name=A Song&artist_name=Someone');
    expect(s.urls).toHaveLength(3);
    expect(s.wait).toHaveBeenCalledWith(300);
  });
  it('or with the names of the online result that was chosen', async () => {
    const s = site(none, answer(200, []), answer(200, [rec({ trackName: 'Real', artistName: 'Name' })]));
    expect((await s.find(song, { other: { title: 'Real', artist: 'Name' } })).offers[0]).toMatchObject({ selected: true, title: 'Real' });
  });
  it('or by the title alone: an artist written in other letters is offered, not chosen', async () => {
    const he = { title: 'שיר', artist: 'Plony Almony', duration: 200 };
    const s = site(none, answer(200, []), answer(200, [rec({ trackName: 'שִׁיר', artistName: 'פלוני אלמוני' }), rec({ trackName: 'שיר', artistName: 'אחר', duration: 300, plainLyrics: 'other words' }), rec({ trackName: 'לב שיר', artistName: 'אחר', syncedLyrics: '[00:01.00]x\n[00:02.00]y' })]));
    const r = await s.find(he);
    expect(s.urls[2]).toBe('https://lrclib.net/api/search?track_name=שיר');
    expect(r.offers).toMatchObject([{ kind: 'timed', selected: false, check: 'artist' }]);
    expect(r.offers).toHaveLength(1);
  });
  it('falls back on lyrics.ovh, for the words', async () => {
    const s = site(none, answer(200, []), answer(200, []), answer(200, { lyrics: 'only words' }));
    expect((await s.find()).offers).toMatchObject([{ kind: 'words', text: 'only words', selected: false }]);
    expect(s.urls[3]).toBe('https://api.lyrics.ovh/v1/Someone/A Song');
    expect(s.sent[3].headers).toBeUndefined();
  });
});

describe('when it goes wrong', () => {
  it('has none when only lyrics.ovh could not be reached', async () => {
    expect((await site(none, answer(200, []), answer(200, []), new TypeError('gone')).find()).status).toBe('none');
  });
  it('tells no connection, busy and nonsense apart', async () => {
    expect((await site(new TypeError('Failed to fetch')).find()).status).toBe('offline');
    expect(await site(answer(429, '', { 'Retry-After': '30' })).find()).toEqual({ status: 'busy', retryAfter: 30, offers: [] });
    expect((await site(answer(200, '<html>')).find()).status).toBe('failed');
    expect((await site(answer(500, '')).find()).status).toBe('failed');
  });
  it('tries once more when the site is overloaded, and only once', async () => {
    const s = site(answer(503, ''), answer(200, rec()));
    expect((await s.find()).status).toBe('found');
    const t = site(answer(503, ''));
    expect((await t.find()).status).toBe('busy');
    expect(t.urls).toHaveLength(2);
  });
  it('keeps what an earlier question found', async () => {
    expect((await site(none, answer(200, [rec({ duration: 260 })]), new TypeError('gone')).find()).offers).toMatchObject([{ kind: 'words' }]);
  });
  it('stops when the song is left', async () => {
    const stop = new AbortController();
    const s = site(none);
    s.wait.mockImplementation(async () => stop.abort());
    expect(await s.find(song, { signal: stop.signal })).toEqual({ status: 'cancelled', offers: [] });
    expect(s.urls).toHaveLength(1);
  });
});
