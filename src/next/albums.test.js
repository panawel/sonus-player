import { describe, it, expect } from 'vitest';
import { albumMatches, groupAlbums, pickWallSort, readWallSort, rulerMarks, sortAlbums } from './albums.js';
import { indexAt, keepIn, leanFor, leanToSee, pick, placeOf, project, spread, wallLayout } from './wallLayout.js';

const song = (filePath, more) => ({ filePath, title: filePath, artist: 'A', album: 'X', albumArtist: '', ...more });
const shape = (lib) => groupAlbums(lib).map((a) => [a.title, a.artist, a.songs.length]);

describe('songs as albums', () => {
  it('the same album name by two album artists is two albums', () => {
    expect(shape([song('/m/1', { album: 'Greatest Hits', albumArtist: 'One' }), song('/m/2', { album: 'greatest hits', albumArtist: 'Two' }), song('/n/3', { album: 'Greatest Hits', albumArtist: 'ONE' })]))
      .toEqual([['Greatest Hits', 'One', 2], ['greatest hits', 'Two', 1]]);
  });
  it('without an album artist: one folder is one album, a compilation has Various artists', () => {
    expect(shape([song('/m/1', { artist: 'P', trackNumber: '1' }), song('/m/2', { artist: 'Q', trackNumber: '2' }), song('/other/3', { artist: 'Q' })])).toEqual([['X', 'Various artists', 2], ['X', 'Q', 1]]);
    expect(shape([song('/m/1', { artist: 'P' }), song('/m/2', { artist: 'P feat. Q' })])).toEqual([['X', 'P', 2]]);
  });
  it('two artists with the same track number in one folder are two albums', () => {
    expect(shape([song('/m/1', { artist: 'P', trackNumber: '1' }), song('/m/2', { artist: 'Q', trackNumber: '1' })])).toEqual([['X', 'P', 1], ['X', 'Q', 1]]);
  });
  it('the discs of one album are together, and in order; songs without a number come last, by file name', () => {
    const [a, ...rest] = groupAlbums([song('/m/CD2/b', { discNumber: '2', trackNumber: '1' }), song('/m/CD1/10 z'), song('/m/CD1/2 y'), song('/m/CD1/a', { discNumber: '1', trackNumber: '2' })]);
    expect(rest).toEqual([]);
    expect(a.songs.map((t) => t.filePath)).toEqual(['/m/CD1/a', '/m/CD2/b', '/m/CD1/2 y', '/m/CD1/10 z']);
  });
  it('a song without an album stands alone, under its own name', () => {
    const [a, b] = groupAlbums([song('/m/1', { album: '', title: 'One' }), song('/m/2', { album: ' ', title: 'Two' })]);
    expect([a.title, a.single, b.title]).toEqual(['One', true, 'Two']);
  });
  it('takes a cover from whichever song has one, and is missing only when all its songs are', () => {
    const [a] = groupAlbums([song('/m/1', { missing: true, dateAdded: 5 }), song('/m/2', { thumb: 't', dateAdded: 9 })]);
    expect([a.thumb, a.coverPath, a.missing, a.dateAdded]).toEqual(['t', '/m/2', false, 9]);
  });
  it('is found by its own words or by one of its songs, not by words of different songs', () => {
    const [a] = groupAlbums([song('/m/1', { title: 'Golden Hour' }), song('/m/2', { title: 'Low Tide' })]);
    expect(['x', 'golden', 'low tide', 'golden tide'].map((q) => albumMatches(a, q.split(' ')))).toEqual([true, true, true, false]);
  });
  it('orders: the newest first, picked again the other way round, anything unknown is the newest', () => {
    const albums = groupAlbums([song('/a/1', { album: 'b', dateAdded: 1, year: 2000 }), song('/b/1', { album: 'a', dateAdded: 2 }), song('/c/1', { album: 'c', dateAdded: 3, year: 1990 })]);
    const by = (s) => sortAlbums(albums, s).map((a) => a.title).join('');
    const newest = readWallSort({ field: 'duration', dir: 'asc' });
    expect([by(newest), by(pickWallSort(newest, 'dateAdded')), by(pickWallSort(newest, 'album')), by(pickWallSort(newest, 'year'))]).toEqual(['cab', 'bac', 'abc', 'bca']);
  });
});

describe('where the covers stand', () => {
  const room = { w: 1440, h: 900, left: 238, top: 76, bottom: 108 };
  it('few albums: fewer rows, all of them in sight, none shown twice', () => {
    for (const count of [1, 3, 5, 15, 40, 4000]) {
      const g = wallLayout({ ...room, count });
      expect(g.rows).toBe(count <= 5 ? 1 : count <= 15 ? 3 : 5);
      const seen = new Set();
      for (let c = -2; c < g.columns + 2; c++) for (let r = 0; r < g.rows; r++) { const i = indexAt(g, c, r - (g.rows - 1) / 2); if (i >= 0) { expect(seen.has(i)).toBe(false); seen.add(i); } }
      expect(seen.size).toBe(count);
      if (g.rows < 5) expect(g.first).toBe(g.last);
    }
  });
  it('at each end the last column is whole, beside the sidebar and the window edge', () => {
    for (const size of [room, { ...room, w: 2560, h: 1400 }, { ...room, w: 861 }, { ...room, w: 700, left: 0 }, { ...room, w: 380, h: 640, left: 0 }]) {
      const g = wallLayout({ ...size, count: 900 });
      const a = project(g, 0, 0, g.first, 0), z = project(g, g.columns - 1, 0, g.last, 0);
      expect(a.x - a.s).toBeGreaterThanOrEqual(size.left);
      expect(z.x + z.s).toBeLessThanOrEqual(size.w);
      expect(a.x - a.s).toBeLessThan(size.left + 2.3 * a.s);
    }
  });
  it('the cover under the pointer is the one drawn there, everywhere on the wall', () => {
    const g = wallLayout({ ...room, count: 900 });
    for (const rot of [g.first, 40.3, g.last]) for (const lean of [-g.lean, 0, 0.5]) {
      for (let c = Math.round(rot) - spread(g); c <= Math.round(rot) + spread(g); c++) for (const r of [-2, -1, 0, 1, 2]) {
        const i = indexAt(g, c, r), p = project(g, c, r, rot, lean);
        if (i >= 0 && Math.abs(p.a) < 1) expect(pick(g, p.x, p.y, rot, lean)).toBe(i);
      }
    }
    expect(pick(g, project(g, 0, 0, g.first, 0).x, -500, g.first, 0)).toBe(-1);
  });
  it('every row can be seen whole between the bars, by pointer and by keys', () => {
    for (const size of [room, { ...room, w: 2560, h: 1400 }, { ...room, w: 380, h: 640, left: 0 }, { ...room, h: 430 }]) {
      const g = wallLayout({ ...size, count: 900 });
      for (const row of [-2, -1, 0, 1, 2]) for (const off of [0, g.reach]) {
        const lean = leanToSee(g, row, off), p = project(g, off, row, 0, lean, 1);
        expect(Math.abs(lean)).toBeLessThanOrEqual(g.lean + 1e-9);
        expect(p.y - p.s).toBeGreaterThan(size.top - 1);
        expect(p.y + p.s).toBeLessThan(size.h - size.bottom + 1);
      }
      expect([leanFor(g, 0), leanFor(g, g.cy), leanFor(g, g.h)]).toEqual([-g.lean, 0, g.lean]);
    }
  });
  it('places and indexes are each other’s opposite, and the wall stays between its ends', () => {
    const g = wallLayout({ ...room, count: 333 });
    for (const i of [0, 4, 5, 332]) { const p = placeOf(g, i); expect(indexAt(g, p.column, p.row)).toBe(i); }
    expect([indexAt(g, 66, 1), keepIn(g, -50), keepIn(g, 1e9)]).toEqual([-1, g.first, g.last]);
  });
});

describe('the line above the wall', () => {
  const now = new Date(2026, 5, 15, 12).getTime(), day = 86400000;
  const wall = wallLayout({ w: 1440, h: 900, left: 238, top: 76, bottom: 108, count: 300 });
  const line = (make, field) => rulerMarks(Array.from({ length: 300 }, (_, i) => ({ title: '', artist: '', ...make(i) })), { field }, wall, 700, now);
  it('names days, months, then years; letters; and never one on another', () => {
    const marks = line((i) => ({ dateAdded: now - i * 2 * day }), 'dateAdded');
    expect(marks[0]).toEqual({ text: 'Today', at: 0 });
    expect(marks.map((m) => m.text)).toContain('2025');
    for (let i = 1; i < marks.length; i++) expect((marks[i].at - marks[i - 1].at) * 700).toBeGreaterThan(marks[i - 1].text.length * 7);
    expect(line((i) => ({ artist: i < 100 ? '50 Cent' : i < 200 ? 'Émile' : 'שלום' }), 'artist').map((m) => m.text)).toEqual(['0-9', 'E', 'ש']);
  });
  it('nothing at all when every cover is already in sight', () => {
    expect(rulerMarks([{ title: 'a' }], { field: 'album' }, wallLayout({ w: 1440, h: 900, count: 1 }), 700)).toEqual([]);
  });
});
