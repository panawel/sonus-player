import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { createIndexStore, diffPaths, INDEX_VERSION } from './indexStore.mjs';

let dir;
const indexPath = () => path.join(dir, 'library-index.json');
const statsPath = () => path.join(dir, 'play-stats.json');

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sonus-index-test-'));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('diffPaths', () => {
  const entry = (mtimeMs) => ({ title: 'x', mtimeMs });

  it('partitions missing / changed / new / fresh correctly', () => {
    const paths = ['/a.mp3', '/b.mp3', '/c.mp3', '/d.mp3'];
    const stats = new Map([
      ['/a.mp3', { mtimeMs: 100 }],  // fresh (matches index)
      ['/b.mp3', { mtimeMs: 200 }],  // changed (index has 150)
      ['/c.mp3', null],              // missing on disk
      ['/d.mp3', { mtimeMs: 300 }],  // not indexed at all
    ]);
    const indexed = new Map([
      ['/a.mp3', entry(100)],
      ['/b.mp3', entry(150)],
      ['/c.mp3', entry(100)],
    ]);
    const { missing, toParse, fresh } = diffPaths(paths, stats, indexed);
    expect(missing).toEqual(['/c.mp3']);
    expect(toParse).toEqual(['/b.mp3', '/d.mp3']);
    expect(fresh).toEqual(['/a.mp3']);
  });

  it('reads once more the songs whose timed lyrics an older version missed', () => {
    const songs = { '/none.mp3': { lyrics: null }, '/codes.flac': { lyrics: '[00:01.00]la' }, '/words.mp3': { lyrics: 'la' }, '/other.m4a': { lyrics: null }, '/read.mp3': { lyrics: null, lyricsRead: 1 } };
    const paths = Object.keys(songs);
    const { toParse } = diffPaths(paths, new Map(paths.map((p) => [p, { mtimeMs: 1 }])), new Map(paths.map((p) => [p, { mtimeMs: 1, ...songs[p] }])));
    expect(toParse).toEqual(['/none.mp3', '/codes.flac']);
  });

  it('handles empty inputs', () => {
    expect(diffPaths([], new Map(), new Map())).toEqual({ missing: [], toParse: [], fresh: [] });
  });
});

describe('createIndexStore', () => {
  it('starts empty when no files exist', async () => {
    const store = createIndexStore({ indexPath: indexPath(), statsPath: statsPath() });
    await store.load();
    expect(store.size).toBe(0);
    expect(store.getEntry('/x.mp3')).toBeNull();
    expect(store.getStats('/x.mp3')).toEqual({ playCount: 0, lastPlayed: null });
  });

  it('persists entries across store instances via flush', async () => {
    const a = createIndexStore({ indexPath: indexPath(), statsPath: statsPath() });
    await a.load();
    a.setEntry('/song.mp3', { title: 'Song', mtimeMs: 42, dateAdded: 1000, thumb: null });
    await a.flush();

    const b = createIndexStore({ indexPath: indexPath(), statsPath: statsPath() });
    await b.load();
    expect(b.size).toBe(1);
    expect(b.getEntry('/song.mp3')).toEqual({ title: 'Song', mtimeMs: 42, dateAdded: 1000, thumb: null });
  });

  it('removeEntries deletes and persists', async () => {
    const a = createIndexStore({ indexPath: indexPath(), statsPath: statsPath() });
    await a.load();
    a.setEntry('/one.mp3', { mtimeMs: 1 });
    a.setEntry('/two.mp3', { mtimeMs: 2 });
    a.removeEntries(['/one.mp3', '/never-existed.mp3']);
    await a.flush();

    const b = createIndexStore({ indexPath: indexPath(), statsPath: statsPath() });
    await b.load();
    expect(b.hasEntry('/one.mp3')).toBe(false);
    expect(b.hasEntry('/two.mp3')).toBe(true);
  });

  it('recordPlay increments count, stamps lastPlayed, and persists separately', async () => {
    const a = createIndexStore({ indexPath: indexPath(), statsPath: statsPath() });
    await a.load();
    const first = a.recordPlay('/song.mp3', 5000);
    expect(first).toEqual({ playCount: 1, lastPlayed: 5000 });
    const second = a.recordPlay('/song.mp3', 9000);
    expect(second).toEqual({ playCount: 2, lastPlayed: 9000 });
    await a.flush();

    // stats survive a reload without an index entry existing
    const b = createIndexStore({ indexPath: indexPath(), statsPath: statsPath() });
    await b.load();
    expect(b.getStats('/song.mp3')).toEqual({ playCount: 2, lastPlayed: 9000 });
    expect(b.size).toBe(0); // stats never leak into the index file
  });

  it('discards an index written by a different version', async () => {
    await fs.writeFile(indexPath(), JSON.stringify({
      version: INDEX_VERSION + 1,
      tracks: { '/old.mp3': { title: 'Old', mtimeMs: 1 } },
    }));
    const store = createIndexStore({ indexPath: indexPath(), statsPath: statsPath() });
    await store.load();
    expect(store.size).toBe(0);
  });

  it('survives a corrupt index file', async () => {
    await fs.writeFile(indexPath(), 'not json {{{');
    const store = createIndexStore({ indexPath: indexPath(), statsPath: statsPath() });
    await store.load();
    expect(store.size).toBe(0);
  });

  it('debounced saves land on disk without an explicit flush', async () => {
    const a = createIndexStore({ indexPath: indexPath(), statsPath: statsPath() });
    await a.load();
    a.setEntry('/song.mp3', { mtimeMs: 7 });
    await new Promise(r => setTimeout(r, 1300)); // > INDEX_SAVE_DEBOUNCE_MS
    const raw = JSON.parse(await fs.readFile(indexPath(), 'utf-8'));
    expect(raw.tracks['/song.mp3']).toEqual({ mtimeMs: 7 });
  });
});

describe('damaged files', () => {
  it('a damaged play-stats file falls back to the copy from the run before, and is kept', async () => {
    const run = async (fn) => { const s = createIndexStore({ indexPath: indexPath(), statsPath: statsPath() }); await s.load(); await fn(s); await s.flush(); return s; };
    await run((s) => { s.recordPlay('/a.mp3', 1); s.setEntry('/a.mp3', { title: 'A', mtimeMs: 1, dateAdded: 7 }); });
    await run((s) => { s.recordPlay('/a.mp3', 2); s.setEntry('/b.mp3', { title: 'B', mtimeMs: 1 }); }); // copies the first run's files
    await fs.writeFile(statsPath(), '{"stats":{"/a.m');
    await fs.writeFile(indexPath(), '');
    await run((s) => {
      expect(s.getStats('/a.mp3')).toEqual({ playCount: 1, lastPlayed: 1 });
      expect(s.getEntry('/a.mp3')?.dateAdded).toBe(7);
    });
    expect(await fs.readFile(`${statsPath()}.damaged`, 'utf-8')).toBe('{"stats":{"/a.m');
  });
});

describe('favourites and play history', () => {
  const open = async () => {
    const s = createIndexStore({
      indexPath: indexPath(), statsPath: statsPath(),
      favouritesPath: path.join(path.dirname(statsPath()), 'favourites.json'),
      historyPath: path.join(path.dirname(statsPath()), 'play-history.jsonl'),
    });
    await s.load();
    return s;
  };

  it('hearts survive a restart, and can be taken back', async () => {
    const a = await open();
    a.setFavourite(['/a.mp3', '/b.mp3'], true, 5);
    a.setFavourite(['/b.mp3', '/never.mp3'], false);
    await a.flush();
    const b = await open();
    expect([b.isFavourite('/a.mp3'), b.isFavourite('/b.mp3')]).toEqual([true, false]);
  });

  it('every listen adds a line, in order, and older ones stay', async () => {
    const read = async () => (await fs.readFile(path.join(path.dirname(statsPath()), 'play-history.jsonl'), 'utf-8')).trim().split('\n').map((l) => JSON.parse(l));
    const a = await open();
    a.setEntry('/a.mp3', { title: 'A\nsong', artist: 'X', mtimeMs: 1 });
    a.recordPlay('/a.mp3', 1);
    a.recordPlay('/b.mp3', 2);
    await a.flush();
    const b = await open();
    b.recordPlay('/a.mp3', 3);
    await b.flush();
    expect(await read()).toEqual([
      { at: 1, path: '/a.mp3', title: 'A\nsong', artist: 'X' },
      { at: 2, path: '/b.mp3', title: '', artist: '' },
      { at: 3, path: '/a.mp3', title: 'A\nsong', artist: 'X' },
    ]);
  });
});
