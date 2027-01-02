import { describe, it, expect } from 'vitest';
import { albumsOf, artistNamed, artistsOf, discs, findOne, genresOf, gridFor, pageKey, pagesOf, readPage } from './groups.js';

const song = (filePath, more) => ({ filePath, title: filePath, artist: 'A', album: 'X', albumArtist: '', genre: '', year: '', ...more });
const shape = (list) => list.map((g) => [g.name, g.songs.length, g.albums.length]);

describe('artists and genres', () => {
  it('a guest counts for both; "A & B" is two only when one of them is there alone', () => {
    const lib = [song('/1', { artist: 'Ann', album: 'P' }), song('/2', { artist: 'Ann & Bo', album: 'P' }), song('/3', { artist: 'Simon & Garfunkel', album: 'Q' }), song('/4', { artist: 'Cy (feat. Bo)', album: 'R' })];
    expect(shape(artistsOf(lib))).toEqual([['Ann', 2, 1], ['Bo', 2, 2], ['Cy', 1, 1], ['Simon & Garfunkel', 1, 1]]);
  });
  it('an album artist is an artist too, but "Various Artists" is nobody', () => {
    const lib = [song('/1', { artist: 'Ann', albumArtist: 'The Band' }), song('/2', { artist: 'Bo', album: 'Y', albumArtist: 'Various Artists' })];
    expect(artistsOf(lib).map((a) => a.name)).toEqual(['Ann', 'Bo', 'The Band']);
  });
  it('one name in two spellings is one artist, and no name is no artist', () => {
    expect(shape(artistsOf([song('/1', { artist: 'Beyoncé' }), song('/2', { artist: 'beyonce ' }), song('/3', { artist: '', album: '' })]))).toEqual([['Beyoncé', 2, 1]]);
  });
  it('an artist\'s songs go album by album, the newest first, each in the record\'s order', () => {
    const lib = [song('/1', { album: 'Old', year: 1990 }), song('/2', { album: 'New', year: 2020, trackNumber: '2' }), song('/3', { album: 'New', year: 2020, trackNumber: '1' })];
    expect(artistsOf(lib)[0].songs.map((t) => t.filePath)).toEqual(['/3', '/2', '/1']);
  });
  it('a song of two genres is in both', () => {
    expect(shape(genresOf([song('/1', { genre: 'Rock, Jazz' }), song('/2', { genre: 'jazz; Rock' }), song('/3')]))).toEqual([['Jazz', 2, 1], ['Rock', 2, 1]]);
  });
  it('is worked out once for a library', () => {
    const lib = [song('/1')];
    expect(artistsOf(lib)).toBe(artistsOf(lib));
    expect(artistsOf([...lib])).not.toBe(artistsOf(lib));
  });
});

describe('the page of one thing', () => {
  it('its key is read back, whatever is in the name', () => {
    expect(readPage(pageKey('album', 'album\na: b\nc'))).toEqual({ type: 'album', id: 'album\na: b\nc' });
    expect([readPage('songs').id, readPage('nothing:x').id]).toEqual([null, null]);
  });
  it('an album whose name was just corrected is still the page on show', () => {
    const before = [song('/1', { album: 'Nmae' }), song('/2', { album: 'Other' })], was = albumsOf(before)[0];
    const at = { type: 'album', id: was.id }, after = [song('/1', { album: 'Name' }), before[1]];
    expect(findOne(after, at, was).title).toBe('Name');
    expect(findOne(after, at)).toBe(null);
    expect(findOne([before[1]], at, was)).toBe(null);
  });
  it('a song leads to its album and its artists; one that is not in the library leads nowhere', () => {
    const lib = [song('/1', { artist: 'Ann feat. Bo' })];
    expect(pagesOf(lib, lib[0]).map((p) => [p.type, p.name])).toEqual([['album', 'X'], ['artist', 'Ann'], ['artist', 'Bo']]);
    expect(pagesOf(lib, song('/9'))).toEqual([]);
    expect([artistNamed(lib, 'ANN')?.name, artistNamed(lib, 'Various artists')]).toEqual(['Ann', null]);
  });
  it('discs are named only when there are two or more', () => {
    expect([...discs([song('/1', { discNumber: '1' }), song('/2', { discNumber: '1' }), song('/3', { discNumber: '2' })])]).toEqual([[0, 'Disc 1'], [2, 'Disc 2']]);
    expect(discs([song('/1'), song('/2', { discNumber: '1' })]).size).toBe(0);
  });
});

it('a grid fills its width with covers no smaller than asked, two at least', () => {
  const g = gridFor(810);
  expect([g.columns, g.size >= 158, g.columns * g.size + (g.columns - 1) * g.gap <= 810]).toEqual([4, true, true]);
  expect(gridFor(200, 130, 16).columns).toBe(2);
});
