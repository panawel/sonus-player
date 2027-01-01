import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createLibraryStore, BACKUPS_KEPT } from './libraryStore.mjs';

let dir, file, clock;
const DAY = 24 * 3600 * 1000;
const songs = (n, prefix = 'a') => Array.from({ length: n }, (_, i) => `/m/${prefix}${i}.mp3`);
const state = (trackPaths) => ({ trackPaths, currentTrackPath: trackPaths[0] ?? null, currentTime: 0 });
const onDisk = () => JSON.parse(fs.readFileSync(file, 'utf8')).trackPaths;
const backups = () => { try { return fs.readdirSync(path.join(dir, 'library-backups')).sort(); } catch { return []; } };
const readBackup = (n) => JSON.parse(fs.readFileSync(path.join(dir, 'library-backups', n), 'utf8')).trackPaths;
const make = () => createLibraryStore({ filePath: file, now: () => clock });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonus-library-test-'));
  file = path.join(dir, 'library.json');
  clock = Date.UTC(2027, 0, 1, 12);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('library store', () => {
  it('starts empty on a first run, then saves and loads, leaving no temp files', async () => {
    const s = make();
    expect(s.load()).toEqual({ state: null, recovered: false, damaged: false, unreadable: false });
    expect(await s.save(state(songs(3)))).toBe(true);
    expect(make().load().state.trackPaths).toEqual(songs(3));
    expect(fs.readdirSync(dir)).toEqual(['library.json']);
  });

  it('saves nothing before a load, or once blocked', async () => {
    fs.writeFileSync(file, JSON.stringify(state(songs(5))));
    const s = make();
    expect(await s.save(state([]))).toBe(false);
    expect(s.saveSync(state([]))).toBe(false);
    s.load();
    s.block();
    expect(s.saveSync(state([]))).toBe(false);
    expect(onDisk()).toHaveLength(5);
  });

  it('refuses to save over a file it could not read', async () => {
    fs.mkdirSync(file); // reading it fails with something other than "not there"
    const s = make();
    expect(s.load()).toMatchObject({ state: null, unreadable: true });
    expect(await s.save(state([]))).toBe(false);
  });

  it.each([['half a file', '{"trackPaths":["/m/a0.mp3","/m/a'], ['an empty file', ''], ['something else', '{"x":1}']])(
    'sets a damaged file aside (%s) and uses the newest good backup', async (_, bytes) => {
      const s = make();
      s.load();
      await s.save(state(songs(4)));
      await s.save(state(songs(5))); // backs up the 4
      fs.writeFileSync(path.join(dir, 'library-backups', 'library-2027-01-09.json'), '{bad');
      fs.writeFileSync(file, bytes);
      const s2 = make();
      const r = s2.load();
      expect(r).toMatchObject({ recovered: true, damaged: false, unreadable: false });
      expect(r.state.trackPaths).toHaveLength(4);
      const aside = fs.readdirSync(dir).filter((n) => n.startsWith('library-damaged-'));
      expect(aside).toHaveLength(1);
      expect(fs.readFileSync(path.join(dir, aside[0]), 'utf8')).toBe(bytes);
      expect(s2.canSave).toBe(true);
    });

  it('says so when a damaged file has no backup', () => {
    fs.writeFileSync(file, '{');
    expect(make().load()).toMatchObject({ state: null, recovered: false, damaged: true });
  });

  it('backs up once a day, and before a save that drops many songs', async () => {
    const s = make();
    s.load();
    await s.save(state(songs(10)));
    await s.save(state(songs(11)));
    expect(backups()).toHaveLength(1);
    clock += 1000;
    await s.save(state(songs(10))); // one song removed: no new backup
    expect(backups()).toHaveLength(1);
    clock += 1000;
    await s.save(state(['/other.mp3'])); // a Finder open replaced the list
    expect(backups()).toHaveLength(2);
    expect(readBackup(backups()[1])).toHaveLength(10);
    clock += DAY;
    await s.save(state(['/other.mp3']));
    expect(backups()).toHaveLength(3);
  });

  it('keeps a limited number of backups, but never drops the biggest', async () => {
    const s = make();
    s.load();
    await s.save(state(songs(200)));
    for (let i = 0; i < BACKUPS_KEPT + 8; i++) { clock += 1000; await s.save(state([`/one${i}.mp3`])); }
    expect(backups()).toHaveLength(BACKUPS_KEPT + 1);
    expect(Math.max(...backups().map((n) => readBackup(n).length))).toBe(200);
  });

  it('a slower, older save never lands over a newer one', async () => {
    const s = make();
    s.load();
    const slow = s.save(state(songs(1)));
    s.saveSync(state(songs(7)));
    await slow;
    expect(onDisk()).toHaveLength(7);
    expect(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('a failed write leaves the saved list whole', async () => {
    const s = make();
    s.load();
    await s.save(state(songs(6)));
    vi.spyOn(fs.promises, 'writeFile').mockRejectedValueOnce(new Error('disk full'));
    await expect(s.save(state(songs(9)))).rejects.toThrow('disk full');
    expect(onDisk()).toHaveLength(6);
  });
});
