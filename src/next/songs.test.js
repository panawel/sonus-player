import { describe, it, expect, vi } from 'vitest';
import { clickHeading, pickSort, readSort, sortSongs, moveSongs, stepBefore, columnsFor, MY_ORDER } from './songs.js';
import { songMenu } from './songMenu.js';

const s = (filePath, more) => ({ filePath, title: filePath, ...more });
const names = (list) => list.map((t) => t.filePath).join('');
const lib = ['a', 'b', 'c', 'd', 'e'].map((x) => s(x));

describe('the orders of the song list', () => {
  it('a heading: up, down, then My order again; another heading starts afresh', () => {
    let sort = clickHeading(MY_ORDER, 'title');
    expect(sort).toEqual({ field: 'title', dir: 'asc' });
    expect(clickHeading(sort, 'album')).toEqual({ field: 'album', dir: 'asc' });
    sort = clickHeading(sort, 'title');
    expect(sort.dir).toBe('desc');
    expect(clickHeading(sort, 'title')).toEqual(MY_ORDER);
  });
  it('the menu: newest and most played first, and turned round when picked again', () => {
    const sort = pickSort(MY_ORDER, 'dateAdded');
    expect(sort.dir).toBe('desc');
    expect(pickSort(sort, 'dateAdded').dir).toBe('asc');
    expect(pickSort(sort, 'manual')).toEqual(MY_ORDER);
  });
  it('only a known saved order comes back', () => {
    expect(readSort({ field: 'playCount', dir: 'desc' })).toEqual({ field: 'playCount', dir: 'desc' });
    for (const bad of [null, {}, { field: 'x', dir: 'asc' }, { field: 'title' }]) expect(readSort(bad)).toBe(null);
  });
  it('songs never played come last, both ways', () => {
    const list = [s('a', { playCount: 0 }), s('b', { playCount: 2 }), s('c', { playCount: 9 })];
    expect(names(sortSongs(list, { field: 'playCount', dir: 'desc' }))).toBe('cba');
    expect(names(sortSongs(list, { field: 'playCount', dir: 'asc' }))).toBe('bca');
  });
  it('by artist: their albums, each as the record has it, even turned round', () => {
    const list = [
      s('d', { artist: 'B', album: 'X', trackNumber: '1' }), s('b', { artist: 'A', album: 'X', trackNumber: '10' }),
      s('a', { artist: 'A', album: 'X', trackNumber: '2' }), s('c', { artist: 'A', album: 'Y', trackNumber: '1' }), s('e', { artist: 'B', album: 'X' }),
    ];
    expect(names(sortSongs(list, { field: 'artist', dir: 'asc' }))).toBe('abcde');
    expect(names(sortSongs(list, { field: 'artist', dir: 'desc' }))).toBe('deabc');
  });
  it('My order is the library itself', () => { expect(sortSongs(lib, MY_ORDER)).toBe(lib); });
});

describe('moving songs by hand', () => {
  it('puts them, in their own order, before the song they are dropped on, or last', () => {
    expect(names(moveSongs(lib, ['d', 'b'], 'a'))).toBe('bdace');
    expect(names(moveSongs(lib, ['a'], null))).toBe('bcdea');
  });
  it('dropped on one of themselves, they gather there', () => {
    expect(names(moveSongs(lib, ['a', 'c'], 'c'))).toBe('bacde');
    expect(names(moveSongs(lib, ['a', 'e'], 'e'))).toBe('bcdae');
  });
  it('changes nothing when nothing moves', () => {
    expect(moveSongs(lib, ['b'], 'c')).toBe(lib);
    expect(moveSongs(lib, ['b'], 'gone')).toBe(lib);
  });
  it('one row up or down, and no further than the ends', () => {
    const move = (paths, step) => { const b = stepBefore(lib, paths, step); return b === undefined ? null : names(moveSongs(lib, paths, b)); };
    expect(move(['c'], -1)).toBe('acbde');
    expect(move(['c'], 1)).toBe('abdce');
    expect(move(['d'], 1)).toBe('abced');
    expect(move(['a'], -1)).toBe(null);
    expect(move(['e'], 1)).toBe(null);
    expect(move([], 1)).toBe(null);
  });
});

it('columns come one at a time as the list gets wider', () => {
  expect([400, 700, 800, 1200].map((w) => columnsFor(w).length)).toEqual([0, 1, 2, 3]);
});

describe('the song menu', () => {
  const on = Object.fromEntries(['playNext', 'addToLibrary', 'favourite', 'show', 'editTags', 'reveal', 'youtube', 'remove'].map((k) => [k, vi.fn()]));
  const labels = (o) => songMenu({ on, ...o }).filter((x) => x !== '-').map((x) => x.label);
  it('one song in a list has everything', () => {
    expect(labels({ songs: [s('a.mp3')], inList: true })).toEqual(['Play next', 'Add to Up next', 'Add to Set…', 'Add to Favourites', 'Edit tags…', 'Show in Finder', 'Search in YouTube', 'Remove from library']);
  });
  it('many songs: what makes sense for many', () => {
    expect(labels({ songs: lib, inList: true })).toEqual(['Play 5 songs next', 'Add 5 songs to Up next', 'Add to Set…', 'Add to Favourites', 'Remove 5 songs from library']);
  });
  it('tags can be edited only where Sonus can write them', () => {
    const edit = (f) => songMenu({ on, songs: [s(f)], inList: true }).find((x) => x.label === 'Edit tags…').disabled;
    expect([edit('a.FLAC'), edit('a.m4a')]).toEqual([false, true]);
  });
  it('a song only visiting can join the library, and another part can add its own items', () => {
    const v = s('v.mp3');
    expect(labels({ songs: [v], visitors: [v], more: [{ label: 'Another' }] }).slice(0, 4)).toEqual(['Add to Set…', 'Add to library', 'Add to Favourites', 'Another']);
  });
});
