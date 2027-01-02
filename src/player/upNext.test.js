import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { startQueue, upcoming } from '../playQueue.js';
import { upNextStore, addSongs, moveSongs, removeSongs, clearSongs } from './upNextStore.js';
import { favouritesStore, withHearts } from './favourites.js';
import { setsStore, newSet, addToSet, removeFromSet, moveInSet, renameSet, deleteSet, putSetBack, withDetails, isHandMade } from './setsStore.js';
import { withList, LISTS_KEPT, LIST_SONGS } from './listsPlayed.js';
import { createUndoSteps } from './undoSteps.js';
import { createKeptSaver, restoreKept } from './keptData.js';

const track = (p, more) => ({ filePath: p, title: p.toUpperCase(), artist: 'X', album: 'Y', duration: 3, ...more });
const tracks = (names) => [...names].map((p) => track(p));

describe('Up next', () => {
  const s = (added = '') => ({ queue: startQueue({ paths: [...'abcdef'], start: 'b' }), added: [...added] });
  const show = (x) => `${x.added.join('')}|${upcoming(x.queue).join('')}`;
  it('Play next goes first, Add to Up next last, and no added song is there twice', () => {
    expect(show(addSongs(s('xy'), ['m', 'n'], { first: true }))).toBe('mnxy|cdef');
    expect(show(addSongs(s('xy'), ['m', 'x']))).toBe('ymx|cdef');
    expect(show(addSongs(s('xy'), ['x', 'y'], { first: true }))).toBe('xy|cdef');
    expect(show(addSongs(s(), ['c'], { first: true }))).toBe('c|cdef');
  });
  it('moving between its two parts takes the song along; from elsewhere it is added', () => {
    expect(show(moveSongs(s('xy'), { paths: ['d'], from: 'list', to: 'added', before: 'y' }))).toBe('xdy|cef');
    expect(show(moveSongs(s('xy'), { paths: ['x'], from: 'added', to: 'list', before: 'e' }))).toBe('y|cdxef');
    expect(show(moveSongs(s('xy'), { paths: ['d'], to: 'added' }))).toBe('xyd|cdef');
    expect(show(moveSongs(s('xd'), { paths: ['d'], from: 'added', to: 'added', before: 'x' }))).toBe('dx|cdef');
    expect(show(moveSongs(s('xb'), { paths: ['b'], from: 'added', to: 'list' }))).toBe('xb|cdef'); // (the song the list is at: never lost)
    expect(show(moveSongs({ queue: null, added: [] }, { paths: ['z'], to: 'list', current: 'a' }))).toBe('|z');
  });
  it('removes and clears', () => {
    expect(show(removeSongs(s('xd'), { list: ['d'] }))).toBe('xd|cef');
    expect(show(clearSongs(s('xy')))).toBe('|');
    const empty = clearSongs(s());
    expect(clearSongs(empty)).toEqual(empty);
  });
});

describe('Sets', () => {
  it('a library put in order by hand is told from one in the order it was added', () => {
    const lib = (...at) => at.map((dateAdded, i) => track(`${i}`, { dateAdded }));
    expect(isHandMade(lib(1e12, 1e12 + 40, 1e12 + 20, 1e12 + 9e6))).toBe(false); // (added together: a moment apart, in any order)
    expect(isHandMade(lib(1e12, 1e12 + 9e6, 1e12 + 20))).toBe(true);
    expect(isHandMade(lib(1e12, null, undefined, 1e12 + 5))).toBe(false);
    expect(isHandMade([])).toBe(false);
  });
  const one = newSet([], { id: '1', name: 'One', tracks: tracks('abca'), now: 1 });
  const songs = (sets, id = '1') => sets.find((x) => x.id === id).songs.map((t) => t.path).join('');
  it('a song is in a Set once, with the details that recognise it', () => {
    expect(songs(one)).toBe('abc');
    expect(one[0].songs[0]).toEqual({ path: 'a', title: 'A', artist: 'X', album: 'Y', duration: 3 });
    const more = addToSet(one, '1', tracks('bdd'), 2);
    expect(songs(more)).toBe('abcd');
    expect(more[0].changedAt).toBe(2);
    expect(addToSet(one, '1', tracks('ab'), 2)[0]).toBe(one[0]);
  });
  it('moves, removes, renames', () => {
    expect(songs(moveInSet(one, '1', ['c', 'b'], 'a', 2))).toBe('bca');
    expect(songs(moveInSet(one, '1', ['a'], null, 2))).toBe('bca');
    expect(moveInSet(one, '1', ['a'], 'b', 2)[0]).toBe(one[0]);
    expect(songs(removeFromSet(one, '1', ['b'], 2))).toBe('ac');
    expect(renameSet(one, '1', 'שקט', 2)[0].name).toBe('שקט');
  });
  it('an undone edit puts that Set back, and no other', () => {
    const two = newSet(one, { id: '2', name: 'Two', tracks: tracks('x'), now: 1 });
    const gone = deleteSet(two, '1');
    const later = addToSet(gone, '2', tracks('y'), 5);
    const back = putSetBack(later, '1', two);
    expect(back.map((x) => x.name)).toEqual(['One', 'Two']);
    expect(songs(back, '2')).toBe('xy');
    expect(putSetBack(two, '2', one)).toEqual(one);
  });
  it('follow an edited tag', () => {
    expect(withDetails(one, [track('b', { title: 'New' })])[0].songs[1].title).toBe('New');
    expect(withDetails(one, [track('z')])).toBe(one);
  });
});

describe('hearts, lists played, undo', () => {
  it('a heart keeps its time, and is the same map when nothing changes', () => {
    const m = withHearts(new Map(), [['a', 5], ['b', null]]);
    expect([...m]).toEqual([['a', 5]]);
    expect(withHearts(m, [['a', 5], ['c', null]])).toBe(m);
    expect(withHearts(m, [['a', null]]).size).toBe(0);
  });
  it('keeps the last lists, each once, and a part of a very long one', () => {
    const source = { label: 'Songs', item: { type: 'page', key: 'songs' } };
    const long = Array.from({ length: 2000 }, (_, i) => `p${i}`);
    let l = withList([], { at: 1, source, paths: long, start: 'p900' });
    expect([l[0].paths.length, l[0].paths[0]]).toEqual([LIST_SONGS, 'p900']);
    l = withList(withList(l, { at: 2, source: null, paths: ['a', 'b'], start: 'a' }), { at: 3, source, paths: long, start: 'p1999' });
    expect(l.map((x) => x.at)).toEqual([3, 2]);
    expect(l[0].paths).toHaveLength(LIST_SONGS);
    for (let i = 0; i < 50; i++) l = withList(l, { at: i, source: null, paths: [`${i}`], start: `${i}` });
    expect(l).toHaveLength(LISTS_KEPT);
  });
  it('undoes the last step first, each one once', () => {
    const said = [], steps = createUndoSteps(2);
    const [, b, c] = ['a', 'b', 'c'].map((n) => steps.add({ undo: () => said.push(n), said: n }));
    expect(steps.undo(b)).toBe(b);
    expect(steps.undo(b)).toBe(null);
    expect(steps.undo()).toBe(c);
    expect(steps.undo()).toBe(null);
    expect(said).toEqual(['b', 'c']);
  });
});

describe('saving them', () => {
  const sent = [];
  let saver;
  const api = { saveKept: (n, s) => sent.push([n, s]), saveKeptSync: (n, s) => sent.push([`${n} now`, s]) };
  beforeEach(() => {
    saver = createKeptSaver(api);
    vi.useFakeTimers(); sent.length = 0;
    favouritesStore.set(new Map()); setsStore.set({ version: 1, sets: [] }); upNextStore.set({ queue: null, added: [] });
  });
  afterEach(() => { saver.stop(); vi.useRealTimers(); });
  const kept = { favourites: { version: 1, songs: { a: 5 } }, sets: null, 'up-next': { queue: null, added: [] }, 'lists-played': null };

  it('nothing is saved before the start, nor what was just read', () => {
    favouritesStore.set(new Map([['x', 1]]));
    saver.saveNow();
    vi.runAllTimers();
    expect(sent).toEqual([]);
    restoreKept(kept);
    saver.start(kept);
    vi.runAllTimers();
    saver.saveNow();
    expect(sent).toEqual([]);
    expect([...favouritesStore.get()]).toEqual([['a', 5]]);
  });
  it('a change is saved a moment later, or at once when closing, and the place alone never', () => {
    saver.start(kept);
    const queue = startQueue({ paths: ['a', 'b'], start: 'a' });
    upNextStore.set({ queue, added: [] });
    upNextStore.set({ queue, added: ['c'] });
    vi.runAllTimers();
    expect(sent).toEqual([['up-next', { version: 1, queue: { kind: 'list', paths: ['a', 'b'], order: null, at: 'a' }, added: ['c'] }]]);
    upNextStore.set({ queue: { ...queue, at: 'b' }, added: upNextStore.get().added });
    vi.runAllTimers();
    saver.saveNow();
    expect(sent).toHaveLength(1);
    favouritesStore.set(new Map([['z', 9]]));
    saver.saveNow();
    vi.runAllTimers();
    expect(sent.slice(1)).toEqual([['favourites now', { version: 1, songs: { z: 9 } }]]);
  });
  it("what an older Sonus kept in its session is saved in its own file at once", () => {
    upNextStore.set({ queue: null, added: ['c'] });
    saver.start({ ...kept, 'up-next': null });
    vi.runAllTimers();
    expect(sent.map(([n]) => n)).toEqual(['up-next']);
  });
});
