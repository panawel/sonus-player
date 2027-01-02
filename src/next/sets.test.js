import { describe, it, expect } from 'vitest';
import { freeName, lovedSongs, setPage, stackOf, toKeep } from './sets.js';
import { startQueue } from '../playQueue.js';

const song = (p, thumb = p) => ({ filePath: p, title: p, artist: '', album: '', thumb });
const ids = (list) => list.map((x) => x.filePath ?? x.id).join('');

describe('what a Set shows', () => {
  it('only the songs the library has, in the order of the Set', () => {
    const byPath = new Map([...'abc'].map((p) => [p, song(p)]));
    expect(ids(setPage({ id: '1', name: 'x', songs: [...'cza'].map((path) => ({ path })) }, byPath).songs)).toBe('ca');
  });
  it('its first covers, each once; without any, the first song stands for it', () => {
    expect(ids(stackOf([song('a', null), song('b', 1), song('c', 1), song('d', 2), song('e', 3), song('f', 4)]))).toBe('bde');
    expect(ids(stackOf([song('a', null), song('b', null)]))).toBe('a');
    expect(stackOf([])).toEqual([]);
  });
  it('Favourites: the newest heart first', () => {
    expect(ids(lovedSongs([...'abcd'].map((p) => song(p)), new Map([['a', 5], ['c', 9], ['d', 1], ['gone', 99]])))).toBe('cad');
  });
});

it('a new Set gets a name no other has', () => {
  const sets = [{ name: 'Untitled' }, { name: 'Untitled 2' }, { name: 'Night' }];
  expect([freeName(sets), freeName(sets, 'Night'), freeName(sets, 'Day')]).toEqual(['Untitled 3', 'Night 2', 'Day']);
});

it('Keep as Set keeps the song playing, the songs added and the rest, each once, none that is missing', () => {
  const queue = startQueue({ paths: [...'abcdef'], start: 'b' });
  expect(toKeep({ queue, added: ['x', 'd', 'gone'] }, 'b', (p) => p !== 'gone' && p !== 'e').join('')).toBe('bxdcf');
  expect(toKeep({ queue: null, added: [] }, undefined, () => true)).toEqual([]);
});
