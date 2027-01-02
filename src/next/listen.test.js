import { describe, it, expect } from 'vitest';
import { dayOf, listenLayout, nameOfList, pickUp, shelvesOf, unheard, SHELF_MOST } from './listen.js';
import { setPage } from './sets.js';

const DAY = 24 * 60 * 60 * 1000, now = new Date(2027, 0, 2, 15).getTime(), day = dayOf(now);
const song = (i, more = {}) => ({ filePath: `/m/${i}.mp3`, title: `T${i}`, artist: `A${i}`, album: `B${i}`, year: '1994', duration: 60, thumb: `x${i}`, dateAdded: i, ...more });
const many = Array.from({ length: 60 }, (_, i) => song(i, { lastPlayed: now - 500 * DAY }));
const mapOf = (songs) => new Map(songs.map((t) => [t.filePath, t]));

describe('the shelf', () => {
  it('not heard in a year: only songs known to be played longer ago', () => {
    const lib = [song(1, { lastPlayed: now - 367 * DAY }), song(2, { lastPlayed: now - 300 * DAY }), song(3, { lastPlayed: null }), song(4), song(5, { lastPlayed: now - 900 * DAY, missing: true })];
    expect(unheard(lib, day).map((t) => t.title)).toEqual(['T1']);
  });
  it('is the same all day whatever the order of the library, and another the next day', () => {
    const today = unheard(many, day).map((t) => t.title);
    expect(today).toHaveLength(SHELF_MOST);
    expect(unheard([...many].reverse(), dayOf(now + 8 * 60 * 60 * 1000)).map((t) => t.title)).toEqual(today);
    expect(unheard(many, dayOf(now + DAY)).map((t) => t.title)).not.toEqual(today);
  });
  it('has one song of an album', () => {
    expect(unheard(many.map((t) => ({ ...t, album: 'Same', albumArtist: 'Same' })), day)).toHaveLength(1);
  });
  it('a choice with nothing in it is not offered', () => {
    const lib = [song(1), song(2, { year: '2003' })];
    const empty = setPage({ id: 'e', name: 'Empty', songs: [] }, mapOf(lib)), full = setPage({ id: 's', name: 'Mine', songs: [{ path: '/m/2.mp3' }] }, mapOf(lib));
    expect(shelvesOf(lib, [empty], day).map((s) => s.id)).toEqual(['added', 'decades']);
    const shelves = shelvesOf(lib, [empty, full], day);
    expect(shelves.map((s) => s.id)).toEqual(['added', 'sets', 'decades']);
    expect(shelves[0].items.map((a) => a.title)).toEqual(['B2', 'B1']);
    expect(shelves[1].items.map((s) => [s.id, s.title, s.artist, s.thumb])).toEqual([['s', 'Mine', '1 song', 'x2']]);
    expect(shelves[2].items.map((d) => [d.id, d.title])).toEqual([['2000', '2000s'], ['1990', '1990s']]);
  });
});

describe('where the music was left', () => {
  const lib = [song(1), song(2), song(3)], byPath = mapOf(lib), from = { label: 'Mine', item: { type: 'set', key: 's' } };
  const lists = [{ at: 2, source: from, paths: ['/gone.mp3'] }, { at: 1, source: { label: 'B2', item: { type: 'album', key: 'b' } }, paths: ['/m/2.mp3', '/gone.mp3', '/m/3.mp3'] }];
  it('the song loaded and what comes after it', () => {
    const at = pickUp({ current: lib[0], source: from, coming: ['/m/3.mp3', '/gone.mp3'], lists, byPath });
    expect([at.title, at.songs.map((t) => t.title), at.live]).toEqual(['Mine', ['T1', 'T3'], true]);
  });
  it('without one, the last list that still has songs here', () => {
    const at = pickUp({ current: null, source: null, coming: [], lists, byPath });
    expect([at.title, at.songs.length, at.live]).toEqual(['B2', 2, false]);
    expect(pickUp({ current: null, source: null, coming: [], lists: [], byPath })).toBe(null);
  });
  it('a list from the whole Library is "Your songs", and one from nowhere is called by its song', () => {
    expect(nameOfList({ label: 'Songs', item: { type: 'page', key: 'songs' } }, lib[0])).toBe('Your songs');
    expect(nameOfList({ label: 'Favourites', item: { type: 'page', key: 'favourites' } }, lib[0])).toBe('Favourites');
    expect(nameOfList(null, lib[0])).toBe('T1');
  });
});

it('the shelf and its names stand above the player bar', () => {
  for (const [w, h] of [[1280, 800], [861, 600], [480, 700], [380, 460], [2200, 1300]]) { const l = listenLayout({ w, h }); expect(l.top + l.tall + l.names).toBeLessThanOrEqual(h - 108); expect(l.top).toBeGreaterThan(160); }
});
