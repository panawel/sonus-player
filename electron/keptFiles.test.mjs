import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createKeptFiles } from './keptFiles.mjs';

let dir, clock;
const file = (n) => path.join(dir, n);
const json = (n) => JSON.parse(fs.readFileSync(file(n), 'utf8'));
const open = () => { const k = createKeptFiles({ dir, now: () => clock }); return { k, ...k.load() }; };
const set = (id, songs, name = id) => ({ id, name, createdAt: 1, changedAt: 2, songs: songs.map((p) => ({ path: p, title: p, artist: '', album: '', duration: 3 })) });
const sets = (...list) => ({ version: 1, sets: list });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonus-kept-test-'));
  clock = Date.UTC(2027, 0, 1, 12);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('kept files', () => {
  it('a first run has nothing, and what is saved comes back', async () => {
    const a = open();
    expect(a.state).toEqual({ favourites: null, sets: null, 'up-next': null, 'lists-played': null });
    expect(a.problems).toEqual([]);
    const up = { version: 1, queue: { kind: 'list', paths: ['/a', '/b'], order: ['/b', '/a'], at: '/b' }, added: ['/c'] };
    const lists = { version: 1, lists: [{ at: 5, source: { label: 'Songs' }, paths: ['/a'] }] };
    expect(await a.k.save('favourites', { version: 1, songs: { '/a': 7 } })).toBe(true);
    expect(a.k.saveSync('sets', sets(set('s1', ['/a', '/b'])))).toBe(true);
    await a.k.save('up-next', up);
    await a.k.save('lists-played', lists);
    expect(open().state).toEqual({ favourites: { version: 1, songs: { '/a': 7 } }, sets: sets(set('s1', ['/a', '/b'])), 'up-next': up, 'lists-played': lists });
    expect(fs.readdirSync(dir).sort()).toEqual(['favourites.json', 'lists-played.json', 'sets.json', 'up-next.json']);
  });

  it('saves nothing before a load, once blocked, or under an unknown name', async () => {
    const k = createKeptFiles({ dir });
    expect(k.saveSync('sets', sets())).toBe(false);
    k.load();
    expect(await k.save('../evil', {})).toBe(false);
    k.block(['up-next']);
    expect(k.saveSync('up-next', { queue: null, added: [] })).toBe(false);
    expect(k.saveSync('sets', sets())).toBe(true);
  });

  it('damaged Sets come back from the backup, and the damaged file is kept', () => {
    const a = open();
    a.k.saveSync('sets', sets(set('s1', ['/a', '/b'])));
    a.k.saveSync('sets', sets(set('s1', ['/a', '/b', '/c']))); // (the day's first change: copies the one before)
    fs.writeFileSync(file('sets.json'), '{"version":1,"sets":[{"id"');
    const b = open();
    expect(b.problems).toEqual([{ name: 'sets', kind: 'recovered' }]);
    expect(b.state.sets.sets[0].songs.map((t) => t.path)).toEqual(['/a', '/b']);
    expect(fs.readdirSync(dir).some((n) => n.startsWith('sets-damaged-'))).toBe(true);
  });

  it('deleting a big Set keeps a copy first, adding a song does not', () => {
    const { k } = open();
    const backups = () => { try { return fs.readdirSync(file('sets-backups')).length; } catch { return 0; } };
    k.saveSync('sets', sets(set('s1', ['/a', '/b']), set('s2', ['/c'])));
    clock += 1000; k.saveSync('sets', sets(set('s1', ['/a', '/b', '/d']), set('s2', ['/c'])));
    expect(backups()).toBe(1);
    clock += 1000; k.saveSync('sets', sets(set('s1', ['/a', '/b', '/d', '/e']), set('s2', ['/c'])));
    expect(backups()).toBe(1);
    clock += 1000; k.saveSync('sets', sets(set('s2', ['/c'])));
    expect(backups()).toBe(2);
  });

  it('a half-written save leaves the file whole', async () => {
    const { k } = open();
    k.saveSync('favourites', { version: 1, songs: { '/a': 1 } });
    const rename = fs.renameSync;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => { if (to === file('favourites.json')) throw new Error('disk full'); rename(from, to); });
    expect(() => k.saveSync('favourites', { version: 1, songs: {} })).toThrow('disk full');
    expect(json('favourites.json').songs).toEqual({ '/a': 1 });
    expect(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('a file that cannot be read is never saved over', () => {
    fs.mkdirSync(file('sets.json'));
    const { k, state, problems } = open();
    expect(state.sets).toBe(null);
    expect(problems).toEqual([{ name: 'sets', kind: 'unreadable' }]);
    expect(k.saveSync('sets', sets())).toBe(false);
  });

  it('cleans what is odd inside, and damaged lists without a backup start empty', () => {
    fs.writeFileSync(file('sets.json'), JSON.stringify({ version: 2, later: 1, sets: [set('a', ['/a', '/a']), set('a', []), null, { id: 'b', songs: 'x', colour: 'red' }, { name: 'no id' }] }));
    fs.writeFileSync(file('favourites.json'), JSON.stringify({ songs: { '/a': 1, '/b': 'x' } }));
    fs.writeFileSync(file('up-next.json'), 'x');
    const { state, problems } = open();
    expect(state.sets.later).toBe(1);
    expect(state.sets.sets.map((s) => [s.id, s.songs.length, s.colour])).toEqual([['a', 1, undefined], ['b', 0, 'red']]);
    expect(state.favourites.songs).toEqual({ '/a': 1 });
    expect(state['up-next']).toBe(null);
    expect(problems).toEqual([{ name: 'up-next', kind: 'damaged' }]);
  });
});
