import { describe, expect, it } from 'vitest';
import { changesInWords, changesOf, lyricsOf, offeredBy, savedForm, typedLyrics, wordsNow } from './form.js';

const LINES = [{ time: 1000, text: 'one' }, { time: 2000, text: '' }, { time: 3000, text: 'two' }];
const read = (fields = {}, lines = null) => ({ fields: { title: 'T', artist: 'A', year: 1999, lyrics: null, ...fields }, lines });
const saved = savedForm({ title: 'file name' }, read({ lyrics: 'one\n\ntwo' }, LINES));
const withLyrics = (lyrics) => changesOf(saved, { ...saved, lyrics });
const words = (texts) => ({ shift: 0, lines: LINES.map((l, i) => ({ ...l, text: texts[i] })) });

describe('what a save sends', () => {
  it('is nothing for a form nobody touched, and only what differs otherwise', () => {
    expect(changesOf(saved, saved)).toEqual({});
    expect(changesOf(saved, { ...saved, fields: { ...saved.fields, year: ' 1999 ', genre: 'Pop' } })).toEqual({ genre: 'Pop' });
    expect(changesOf(saved, { ...saved, picture: null })).toEqual({ picture: null });
  });
  it('never has the file name as a title: what the file says counts, not the library', () => {
    expect(savedForm({ title: 'file name' }, read({ title: '' })).fields.title).toBe('');
    expect(savedForm({ title: 'file name' }, null).fields.title).toBe('file name'); // (can't be read, so can't be saved)
  });
  it('sends the words alone when only words were corrected, so that every time stays the file\'s own', () => {
    expect(withLyrics(words(['ONE', '', 'two'])).lyrics).toBe('ONE\n\ntwo');
  });
  it('sends the times when they moved, or lines came or went', () => {
    expect(withLyrics({ ...saved.lyrics, shift: 300 }).lyrics).toBe('[00:01.30]one\n[00:02.30]\n[00:03.30]two');
    expect(withLyrics({ ...saved.lyrics, lines: LINES.slice(0, 2) }).lyrics).toContain('[00:01.00]one');
    expect(withLyrics({ ...saved.lyrics, shift: 0 })).toEqual({});
  });
  it('sends the times too when the new words are the file\'s plain copy already', () => {
    const two = savedForm({}, read({ lyrics: 'ONE\n\ntwo' }, LINES));
    expect(changesOf(two, { ...two, lyrics: words(['ONE', '', 'two']) }).lyrics).toContain('[00:01.00]ONE');
  });
  it('can take the lyrics away', () => {
    expect(withLyrics({ text: '' })).toEqual({ lyrics: '' });
    const plain = savedForm({}, read({ lyrics: 'x' }));
    expect(changesOf(plain, { ...plain, lyrics: { text: '' } })).toEqual({ lyrics: '' });
  });
});

it('pasted words with times become timed lines, others stay words', () => {
  expect(typedLyrics('[00:01.00]a\n[00:02.00]b').lines.map((l) => l.time)).toEqual([1000, 2000]);
  expect(typedLyrics('[offset:500]\n[00:01.00]a\n[00:02.00]b').lines.map((l) => l.time)).toEqual([500, 1500]);
  expect(typedLyrics('[00:01.00]only one')).toEqual({ text: '[00:01.00]only one' });
  expect(wordsNow(lyricsOf('a', null))).toBe('a');
});

it('says what was changed', () => {
  expect(changesInWords({})).toBe('');
  expect(changesInWords({ year: '1', genre: 'x' })).toBe('Year and genre changed');
  expect(changesInWords({ trackNumber: '1', trackTotal: '2', bpm: '9' })).toBe('Track and BPM changed');
  expect(changesInWords({ year: '', genre: '', title: '', album: '' })).toBe('4 details changed');
});

describe('an online result', () => {
  const fields = { title: 'T', artist: 'A', album: '', year: '1999', trackNumber: '4', trackTotal: '' };
  it('offers what differs, never an empty value', () => {
    expect(offeredBy({ title: 'T', artist: 'B', album: 'C', year: '' }, fields).map((o) => [o.key, o.old, o.now])).toEqual([['artist', 'A', 'B'], ['album', '', 'C']]);
  });
  it('takes a number and its total together', () => {
    expect(offeredBy({ trackNumber: '4', trackTotal: '12' }, fields)).toEqual([{ key: 'trackNumber', label: 'Track', old: '4', now: '4 of 12', set: { trackNumber: '4', trackTotal: '12' } }]);
    expect(offeredBy({ trackNumber: '', trackTotal: '12' }, fields)).toEqual([]);
  });
});
