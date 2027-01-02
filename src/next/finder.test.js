import { describe, it, expect } from 'vitest';
import { browse, findAll, foundSongs } from './finder.js';
import { decadesOf, findOne, lackingOf, languagesOf, qualitiesOf, readPage, yearsOf } from './groups.js';

const song = (n, more) => ({ filePath: `/m/${n}.mp3`, title: `T${n}`, artist: 'Ann', album: '', albumArtist: '', genre: '', year: '', thumb: 't', lyrics: 'la', bitrate: 320, ...more });
const lib = [
  song(1, { title: 'Blue', artist: 'Joni', album: 'Blue', year: '1971', genre: 'Folk' }),
  song(2, { title: 'River', artist: 'Joni', album: 'Blue', year: '1971', genre: 'Folk', bitrate: 950 }),
  song(3, { title: 'Almost Blue', artist: 'Chet', album: 'Live', year: '1979', thumb: null }),
  song(4, { title: 'שיר', artist: 'Bluebell', year: 'x', lyrics: '', bitrate: 127 }),
];
const shape = (sections) => sections.map((s) => [s.title, s.items.map((i) => i.name)]);

describe('search everything', () => {
  it('has the best answers first, and each kind in its own section', () => {
    expect(shape(findAll(lib, 'blue'))).toEqual([['Artists', ['Bluebell']], ['Albums', ['Blue']], ['Songs', ['Blue', 'Almost Blue', 'River', 'שיר']]]);
  });
  it('a song found by its name comes before an album found by its artist', () => {
    expect(shape(findAll(lib, 'river'))[0]).toEqual(['Songs', ['River']]);
    expect(shape(findAll(lib, 'joni'))).toEqual([['Artists', ['Joni']], ['Albums', ['Blue']], ['Songs', ['Blue', 'River']]]);
  });
  it('words in any order, whatever the capitals and accents', () => {
    expect(shape(findAll([song(1, { title: 'Halo', artist: 'Beyoncé' })], 'halo BEYONCE'))).toEqual([['Songs', ['Halo']]]);
  });
  it('leads to a year, a decade, a language, a quality, what is missing, and a place', () => {
    const to = (q) => findAll(lib, q, [{ id: 'albums', label: 'Albums' }]).find((s) => s.title === 'Go to')?.items.map((i) => `${i.type}:${i.id}`);
    expect([to('1971'), to('197'), to('hebrew'), to('lossless'), to('cover'), to('alb')]).toEqual([['year:1971'], ['decade:1970', 'year:1979', 'year:1971'], ['language:Hebrew'], ['quality:Lossless'], ['missing:cover'], ['place:albums', 'missing:albumArtist']]);
  });
  it('says how many songs there are when not all are shown, and nothing for no words', () => {
    const many = Array.from({ length: 30 }, (_, i) => song(i, { title: `Same ${i}` }));
    const songs = findAll(many, 'same').find((s) => s.title === 'Songs');
    expect([songs.items.length, songs.all]).toEqual([7, 30]);
    expect(foundSongs(many, 'same').length).toBe(30);
    expect(findAll(many, '  ')).toEqual([]);
    expect(findAll(many, 'nope')).toEqual([]);
  });
});

describe('what songs share', () => {
  const ids = (list) => list.map((g) => [g.id, g.songs.length]);
  it('decades, years, quality, language, what is missing', () => {
    expect([ids(decadesOf(lib)), ids(yearsOf(lib)), ids(qualitiesOf(lib)), ids(languagesOf(lib)), ids(lackingOf(lib))]).toEqual([
      [['1970', 3]], [['1979', 1], ['1971', 2]], [['Lossless', 1], ['320', 2], ['128', 1]], [['English', 3], ['Hebrew', 1]], [['cover', 1], ['year', 1], ['genre', 2], ['albumArtist', 4], ['lyrics', 1]],
    ]);
  });
  it('lyrics are not missing from a file Sonus cannot read them in', () => {
    expect(lackingOf([song(1, { filePath: '/m/a.m4a', lyrics: null, year: '2001', genre: 'Pop', albumArtist: 'A' })])).toEqual([]);
  });
  it('each has a page, and a choice of one is not offered', () => {
    expect(findOne(lib, readPage('decade:1970')).name).toBe('1970s');
    expect(readPage('mix:/m/1.mp3')).toEqual({ type: 'mix', id: '/m/1.mp3' });
    expect(findOne(lib, readPage('mix:/m/1.mp3'))).toBe(null);
    expect(browse(lib).map((g) => g.type)).toEqual(['language', 'quality', 'missing']);
  });
});
