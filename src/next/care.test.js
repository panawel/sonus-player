import { describe, it, expect } from 'vitest';
import { careOf, cardWords, changeOf, fixWords, nowSays, oneByOne } from './care.js';
import { findOne } from './groups.js';

const song = (i, more = {}) => ({ filePath: `/m/${i}.mp3`, title: `T${i}`, artist: 'A', album: 'B', albumArtist: 'A', genre: 'Jazz', year: '2001', bitrate: 320, thumb: 'x', lyrics: 'la', ...more });

describe('what Care counts', () => {
  it('counts each thing missing once a song, and the whole songs', () => {
    const care = careOf([song(1), song(2, { genre: ' ', thumb: null }), song(3, { albumArtist: '' }), song(4, { filePath: '/m/4.m4a', lyrics: null })]);
    expect(care.gaps.map((g) => [g.id, g.count])).toEqual([['cover', 1], ['year', 0], ['genre', 1], ['albumArtist', 1], ['lyrics', 0]]); // (an M4A's lyrics aren't read)
    expect([care.songs, care.complete]).toEqual([4, 2]);
  });
  it('gives every year a column, the newest 80 of them', () => {
    const care = careOf([song(1, { year: '1999' }), song(2, { year: '2002' }), song(3, { year: '2002' }), song(4, { year: '1900' })]);
    expect(care.years).toHaveLength(80);
    expect(care.years.at(-1)).toEqual({ year: 2002, count: 2 });
    expect(care.older).toBe(1);
    expect(careOf([song(1, { year: '' })]).years).toEqual([]);
  });
  it('a page of what is missing is over when nothing is, not another one', () => {
    const was = findOne([song(1, { genre: '', year: '' })], { type: 'missing', id: 'genre' });
    expect(was.songs).toHaveLength(1);
    expect(findOne([song(1, { year: '' })], { type: 'missing', id: 'genre' }, was)).toBe(null);
  });
});

describe('the panel', () => {
  it('sends only what was typed', () => {
    expect(changeOf({ genre: ' Folk ', album: '  ' }, null)).toEqual({ genre: 'Folk' });
    expect(changeOf({}, 'data:image/png;base64,AA')).toEqual({ picture: 'data:image/png;base64,AA' });
  });
  it('says what the songs have now', () => {
    expect(nowSays([song(1), song(2)], 'genre')).toBe('Jazz, kept');
    expect(nowSays([song(1), song(2, { genre: '' })], 'genre')).toBe('Different, kept');
    expect(nowSays([song(1, { genre: '' })], 'genre')).toBe('Empty, kept');
  });
  it('leaves out the songs that cannot be changed, and says so', () => {
    const songs = [song(1), song(2, { filePath: '/m/2.ogg' }), song(3, { missing: true })];
    const said = fixWords(songs, { genre: 'Folk', year: '1999' });
    expect(said.able).toEqual([songs[0]]);
    expect(said.button).toBe('Change 1 song');
    expect(said.text).toMatch(/^Only the genre and year will change.*2 songs of these can't/);
    expect(fixWords(songs.slice(1), { genre: 'x' }).ready).toBeUndefined();
    expect(fixWords(songs, {}).ready).toBeUndefined();
    expect(oneByOne(songs)).toEqual([{ ...songs[0], lyrics: undefined }]);
  });
});

it('the card says what came of it', () => {
  const at = { done: 3, total: 5, finished: true, stopped: false, changed: 3, failed: [] };
  expect(cardWords({ ...at, finished: false })).toMatchObject({ title: 'Changing 3 of 5 songs' });
  expect(cardWords({ ...at, stopped: true, failed: ['a'] })).toEqual({ title: '3 songs changed', text: 'Stopped after 3 of 5, 1 could not be changed' });
  expect(cardWords({ ...at, undoing: true, changed: 1 }).title).toBe('1 song is as before');
  expect(cardWords({ ...at, changed: 0, failed: ['a', 'b'] }).title).toBe('2 songs could not be changed');
  expect(cardWords({ ...at, changed: 0 }).title).toBe('Nothing was changed');
});
