import { describe, it, expect } from 'vitest';
import {
  shuffled, dealOrder, startQueue, neighbour, markPlayed, withShuffle, withAdded,
  queueToSaved, queueFromSaved, putBefore, fixedQueue, upcoming, moveIn, removeFrom, undoUpNext,
} from './playQueue.js';

// a repeatable "random": a simple LCG, so every test is deterministic
const seeded = (seed = 1) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const L = ['a', 'b', 'c', 'd', 'e', 'f'];

describe('shuffling', () => {
  it('a shuffle holds every song exactly once', () => {
    const s = shuffled(L, seeded(7));
    expect(s).toHaveLength(L.length);
    expect([...s].sort()).toEqual(L);
  });
  it('a dealt order starts with the picked song, then all the rest once', () => {
    const o = dealOrder(L, 'd', seeded(3));
    expect(o[0]).toBe('d');
    expect([...o].sort()).toEqual(L);
  });
  it('each deal is a new order', () => {
    const r = seeded(11);
    const orders = new Set(Array.from({ length: 8 }, () => dealOrder(L, 'a', r).join('')));
    expect(orders.size).toBeGreaterThan(4);
  });
});

describe('a list played in order', () => {
  const q = startQueue({ paths: L, start: 'c' });
  it('starts at the picked song and goes down the list', () => {
    expect(q.at).toBe('c');
    expect(neighbour(q, [], 'c', 1)).toBe('d');
    expect(neighbour(q, [], 'c', -1)).toBe('b');
  });
  it('stops at the end with Repeat off, and goes round with Repeat All', () => {
    expect(neighbour(q, [], 'f', 1)).toBe(null);
    expect(neighbour(q, [], 'f', 1, { wrap: true })).toBe('a');
    expect(neighbour(q, [], 'a', -1)).toBe(null);
    expect(neighbour(q, [], 'a', -1, { wrap: true })).toBe('f');
  });
  it('the songs above the picked one are part of the list too (they come round on Repeat All)', () => {
    const seen = [];
    let cur = 'c';
    for (let i = 0; i < 6; i++) { seen.push(cur); cur = neighbour(q, [], cur, 1, { wrap: true }); }
    expect(seen).toEqual(['c', 'd', 'e', 'f', 'a', 'b']);
  });
  it('a song that is no longer in the library is skipped', () => {
    expect(neighbour(q, [], 'c', 1, { playable: (p) => p !== 'd' })).toBe('e');
  });
});

describe('a list played shuffled', () => {
  const q = startQueue({ paths: L, start: 'c', shuffle: true, rand: seeded(5) });
  it('plays every song once, starting with the picked one, then stops', () => {
    const seen = [];
    let cur = 'c';
    while (cur) { seen.push(cur); cur = neighbour(q, [], cur, 1); }
    expect(seen[0]).toBe('c');
    expect([...seen].sort()).toEqual(L);
  });
  it('Previous goes back through the same order', () => {
    const second = neighbour(q, [], 'c', 1);
    expect(neighbour(q, [], second, -1)).toBe('c');
  });
  it('the page\'s own Shuffle (no song picked) starts anywhere', () => {
    const p = startQueue({ paths: L, shuffle: true, rand: seeded(9) });
    expect(p.order[0]).toBe(p.at);
    expect([...p.order].sort()).toEqual(L);
  });
});

describe('turning Shuffle on and off while a list plays', () => {
  it('on: a new order with the playing song first; off: the list order from the same song', () => {
    const q = startQueue({ paths: L, start: 'b' });
    const on = withShuffle(q, true, [], 'b', seeded(2));
    expect(on.order[0]).toBe('b');
    expect([...on.order].sort()).toEqual(L);
    const off = withShuffle(on, false, [], 'b');
    expect(off.order).toBe(null);
    expect(neighbour(off, [], 'b', 1)).toBe('c');
  });
  it('every time it is turned on, the order is dealt anew', () => {
    const r = seeded(13);
    const q = startQueue({ paths: L, start: 'a' });
    const orders = new Set(Array.from({ length: 6 }, () => withShuffle(q, true, [], 'a', r).order.join('')));
    expect(orders.size).toBeGreaterThan(3);
  });
});

describe('the Library: the list is what it shows', () => {
  const q = startQueue({ kind: 'library', paths: L, start: 'b' });
  it('in order, the next song follows the Library as it is sorted now', () => {
    expect(neighbour(q, L, 'b', 1)).toBe('c');
    const resorted = ['f', 'e', 'd', 'c', 'b', 'a'];
    expect(neighbour(q, resorted, 'b', 1)).toBe('a');
  });
  it('with a search on, only the results play', () => {
    expect(neighbour(q, ['b', 'e'], 'b', 1)).toBe('e');
    expect(neighbour(q, ['b', 'e'], 'e', 1)).toBe(null);
  });
  it('a song the search hides carries on from where the list was', () => {
    const at = markPlayed(q, 'd', L);
    expect(neighbour(at, L, 'x-play-next-song', 1)).toBe('e');
  });
  it('shuffled, the order holds whatever the sort', () => {
    const s = startQueue({ kind: 'library', paths: L, start: 'a', shuffle: true, rand: seeded(4) });
    const next = neighbour(s, L, 'a', 1);
    expect(neighbour(s, ['f', 'e', 'd', 'c', 'b', 'a'], 'a', 1)).toBe(next);
  });
});

describe('songs added while a list plays', () => {
  it('in order they join a list at its end', () => {
    const q = withAdded(startQueue({ paths: L, start: 'f' }), ['g', 'h'], 'f');
    expect(neighbour(q, [], 'f', 1)).toBe('g');
    expect(neighbour(q, [], 'g', 1)).toBe('h');
  });
  it('shuffled they land among the songs still to come, never before the playing one', () => {
    const q0 = startQueue({ paths: L, start: 'a', shuffle: true, rand: seeded(8) });
    const cur = q0.order[2];
    const q = withAdded(q0, ['g', 'h'], cur, seeded(6));
    const pos = q.order.indexOf(cur);
    expect(q.order.indexOf('g')).toBeGreaterThan(pos);
    expect(q.order.indexOf('h')).toBeGreaterThan(pos);
    expect(q.order).toHaveLength(8);
  });
  it('a song already in the list is not added twice', () => {
    const q = withAdded(startQueue({ paths: L, start: 'a' }), ['b'], 'a');
    expect(q.paths).toEqual(L);
  });
});

describe('saved in the session and put back', () => {
  it('a list and its shuffled order come back as they were', () => {
    const q = markPlayed(startQueue({ paths: L, start: 'c', shuffle: true, rand: seeded(12) }), null);
    const back = queueFromSaved(JSON.parse(JSON.stringify(queueToSaved(q))));
    expect(back.paths).toEqual(L);
    expect(back.order).toEqual(q.order);
    expect(back.at).toBe('c');
  });
  it('a 20,000-song list comes back whole, at the song that plays, shuffled or not', () => {
    const big = Array.from({ length: 20000 }, (_, i) => 'p' + i);
    for (const shuffle of [false, true]) {
      const q = markPlayed(startQueue({ paths: big, start: 'p0', shuffle, rand: seeded(21) }), 'p12000');
      const back = queueFromSaved(JSON.parse(JSON.stringify(queueToSaved(q))));
      expect(back).toEqual(q);
      expect(neighbour(back, [], 'p12000', 1)).toBe(neighbour(q, [], 'p12000', 1));
    }
  });
  it("takes the session's place, newer than the file's, when that song is in the list", () => {
    const saved = queueToSaved(startQueue({ paths: L, start: 'a' }));
    expect(queueFromSaved(saved, { places: ['d', 'b'] }).at).toBe('d');
    expect(queueFromSaved(saved, { places: [null, 'zz', 'b'] }).at).toBe('b');
    expect(queueFromSaved(saved, { places: ['zz'] }).at).toBe('a');
  });
  it('an order an older Sonus cut short gets the rest of its list after it', () => {
    const back = queueFromSaved({ kind: 'library', paths: null, order: ['c', 'a'], at: 'c' }, { livePaths: L, rand: seeded(22) });
    expect(back.order.slice(0, 2)).toEqual(['c', 'a']);
    expect([...back.order].sort()).toEqual([...L].sort());
  });
  it('songs no longer in the library are dropped, and a broken entry gives no queue', () => {
    const q = startQueue({ paths: L, start: 'a' });
    const back = queueFromSaved(queueToSaved(q), { exists: (p) => p !== 'b' });
    expect(back.paths).toEqual(['a', 'c', 'd', 'e', 'f']);
    expect(queueFromSaved({ kind: 'nonsense' })).toBe(null);
    expect(queueFromSaved({ kind: 'list', paths: [] })).toBe(null);
    expect(queueFromSaved(null)).toBe(null);
  });
});

describe('changing what is up next', () => {
  const at = (start, opts) => startQueue({ paths: L, start, ...opts });
  const next = (q) => upcoming(q).join('');
  it('shows what will really play', () => {
    for (const q of [at('c'), at('c', { shuffle: true, rand: seeded(3) })]) {
      const played = [];
      for (let p = neighbour(q, [], q.at, 1); p; p = neighbour(q, [], p, 1)) played.push(p);
      expect(upcoming(q)).toEqual(played);
    }
    expect(upcoming(at('a'), { limit: 2 })).toEqual(['b', 'c']);
    expect(upcoming(at('a'), { limit: 2, playable: (p) => p !== 'b' })).toEqual(['c', 'd']);
    expect(upcoming(null)).toEqual([]);
  });
  it('puts songs before another, one or many, without doubling any', () => {
    expect(putBefore([...'abcde'], ['d', 'b'], 'a').join('')).toBe('dbace');
    expect(putBefore([...'abcde'], ['b', 'c'], 'c').join('')).toBe('abcde');
    expect(putBefore([...'abc'], ['x', 'a']).join('')).toBe('bcxa');
    expect(putBefore([...'abc'], ['c'], 'c').join('')).toBe('abc');
  });
  it('moves songs among those to come, and never before the one playing', () => {
    expect(next(moveIn(at('b'), ['f'], 'c'))).toBe('fcde');
    expect(next(moveIn(at('b'), ['c', 'd']))).toBe('efcd');
    expect(next(moveIn(at('b'), ['e', 'c'], 'f'))).toBe('dcef'); // (they keep their own order)
    expect(next(moveIn(at('b'), ['f'], 'a'))).toBe('fcde');
    expect(next(moveIn(at('b'), ['a'], 'd'))).toBe('cadef'); // one that has played, again
    const q = at('b');
    expect(moveIn(q, ['b'], 'f')).toBe(q);
  });
  it('shuffled, it changes the shuffled order only; songs put in stay when Shuffle goes off', () => {
    const q = at('a', { shuffle: true, rand: seeded(5) });
    const last = q.order.at(-1);
    const moved = moveIn(q, [last], q.order[1]);
    expect(upcoming(moved)[0]).toBe(last);
    expect(withShuffle(moved, false).paths).toEqual(L);
    const more = moveIn(q, ['x'], q.order[1]);
    expect(upcoming(more)[0]).toBe('x');
    expect(withShuffle(more, false).paths).toEqual([...L, 'x']);
  });
  it('takes songs out of both orders, but not the one playing', () => {
    const q = removeFrom(at('b', { shuffle: true, rand: seeded(5) }), ['b', 'd', 'f']);
    expect([...q.order].sort().join('')).toBe('abce');
    expect(next(withShuffle(q, false))).toBe('ce');
    const same = at('b');
    expect(removeFrom(same, ['b', 'zz'])).toBe(same);
  });
  it('a live Library list becomes a fixed one', () => {
    const q = fixedQueue(startQueue({ kind: 'library', paths: L, start: 'b' }), L);
    expect(neighbour(q, [...L].reverse(), 'b', 1)).toBe('c');
    expect(fixedQueue(null, L)).toBe(null);
  });
});

describe('undoing a change to Up next', () => {
  const q = startQueue({ paths: L, start: 'a' });
  const state = (queue, added = '') => ({ queue, added: [...added] });
  it('puts back what was cleared, except what has played since', () => {
    const before = state(q, 'xyz'), after = state(removeFrom(q, ['d', 'e']), 'xy');
    const now = state(markPlayed(after.queue, 'b'), 'y');
    const back = undoUpNext(now, before, after);
    expect(back.added.join('')).toBe('yz');
    expect(upcoming(back.queue).join('')).toBe('cdef');
  });
  it('leaves another list alone', () => {
    const before = state(q, ''), after = state(removeFrom(q, ['d']), '');
    const other = startQueue({ paths: L, start: 'c' });
    expect(undoUpNext(state(other), before, after).queue).toBe(other);
  });
  it('after Shuffle was pressed, deals in what was taken out and drops what was put in', () => {
    const removed = state(removeFrom(q, ['d']));
    const on = state(withShuffle(removed.queue, true, [], 'a', seeded(4)));
    const back = undoUpNext(on, state(q), removed, seeded(5)).queue;
    expect([...back.order].sort()).toEqual([...L].sort());
    expect(back.order[0]).toBe('a');
    const put = state(moveIn(q, ['x'], 'b'));
    const on2 = state(withShuffle(put.queue, true, [], 'a', seeded(4)));
    const back2 = undoUpNext(on2, state(q), put).queue;
    expect([...back2.order].sort()).toEqual([...L].sort());
    expect(back2.paths).toEqual(L);
  });
  it('a shuffled order moved by hand comes back exactly', () => {
    const s = withShuffle(q, true, [], 'a', seeded(4));
    const moved = moveIn(s, [s.order.at(-1)], s.order[1]);
    expect(undoUpNext(state(moved), state(s), state(moved)).queue.order).toEqual(s.order);
  });
});
