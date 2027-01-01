import { describe, it, expect } from 'vitest';
import { buildLrc, linesFromSylt, parseLrc, retime, syltFromLines, wordsOf } from './lyrics.mjs';

const L = (...rows) => rows.map(([time, text]) => ({ time, text }));
const rows = (lines) => lines.map((l) => [l.time, l.text]);

describe('LRC', () => {
  it('reads and writes back the same text', () => {
    const lrc = '[ar:A]\n[offset:+250]\n[00:01.50]one\n\n[00:59.123]two\n[01:02.00]\n[100:00.00]late';
    const read = parseLrc(lrc);
    expect(rows(read.lines)).toEqual([[1500, 'one'], [null, ''], [59123, 'two'], [62000, ''], [6000000, 'late']]);
    expect(read.offset).toBe(250);
    expect(buildLrc(read)).toBe(lrc);
  });
  it('gives a line with several times one line for each, in order', () => {
    expect(rows(parseLrc('[00:01.00][00:03.00]chorus\n[00:02.00]verse').lines)).toEqual([[1000, 'chorus'], [2000, 'verse'], [3000, 'chorus']]);
  });
  it('keeps the times of words inside a line', () => {
    const { lines } = parseLrc('[00:01.00] <00:01.00> Hello <00:01.50> big world <00:02.00>');
    expect(lines[0].text).toBe('Hello big world');
    expect(buildLrc({ lines })).toBe('[00:01.00]<00:01.00>Hello <00:01.50>big world <00:02.00>');
  });
  it('is not fooled by plain words', () => {
    expect(parseLrc('[Chorus]\nat 12:30 [x2]')).toBeNull();
    expect(parseLrc(null)).toBeNull();
  });
});

describe('SYLT', () => {
  const E = (...list) => list.map(([timestamp, text]) => ({ timestamp, text }));
  const back = (lines, breaks) => syltFromLines(lines, breaks).map((e) => [e.timeStamp, e.text]);

  it('takes each entry as a line when there are no line breaks', () => {
    const lines = linesFromSylt(E([1, 'one'], [2, ''], [3, 'two']));
    expect(rows(lines)).toEqual([[1, 'one'], [2, ''], [3, 'two']]);
    expect(back(lines)).toEqual([[1, 'one'], [2, ''], [3, 'two']]);
  });
  it('joins syllables into lines, and writes them back with their own times', () => {
    const entries = [[1, 'Strang'], [2, 'ers'], [3, '\nin '], [4, 'the'], [5, '\nnight']];
    const lines = linesFromSylt(E(...entries));
    expect(rows(lines)).toEqual([[1, 'Strangers'], [3, 'in the'], [5, 'night']]);
    expect(back(lines, 'between')).toEqual(entries);
  });
  it('reads line breaks at the start or the end of every line', () => {
    expect(rows(linesFromSylt(E([1, '\none'], [2, '\ntwo'])))).toEqual([[1, 'one'], [2, 'two']]);
    expect(rows(linesFromSylt(E([1, 'one\n'], [2, 'two\n'])))).toEqual([[1, 'one'], [2, 'two']]);
    expect(back(L([1, 'one'], [2, 'two']), 'all')).toEqual([[1, '\none'], [2, '\ntwo']]);
  });
});

describe('retime', () => {
  const old = L([1000, 'I walk alone'], [2000, 'down the road'], [3000, 'every night'], [4000, 'until the dawn']);

  it('keeps the time of a corrected line, even one that changed completely', () => {
    expect(rows(retime(old, 'I walk alone\ndown that road\nXYZ\nuntil the dawn')))
      .toEqual([[1000, 'I walk alone'], [2000, 'down that road'], [3000, 'XYZ'], [4000, 'until the dawn']]);
  });
  it('moves no other line when one is removed or added', () => {
    expect(rows(retime(old, 'I walk alone\nevery nite\nuntil the dawn'))).toEqual([[1000, 'I walk alone'], [3000, 'every nite'], [4000, 'until the dawn']]);
    expect(rows(retime(old, 'I walk alone\ndown the road\n\nsomething quite new\nevery night\nuntil the dawn\nthe end')))
      .toEqual([[1000, 'I walk alone'], [2000, 'down the road'], [null, ''], [2500, 'something quite new'], [3000, 'every night'], [4000, 'until the dawn'], [5000, 'the end']]);
  });
  it('keeps every time when all the lines are corrected one for one', () => {
    expect(retime(old, 'א\nב\nג\nד').map((l) => l.time)).toEqual([1000, 2000, 3000, 4000]);
  });
  it('gives up when the lyrics are different ones', () => {
    expect(retime(old, 'Zzyx\nQwv kjj')).toBeNull();
  });
  it('keeps timed pauses the user was not shown', () => {
    const paused = [...old.slice(0, 2), { time: 2500, text: '' }, ...old.slice(2)];
    const text = wordsOf(old).replace('road', 'street');
    expect(rows(retime(paused, text, { keepPauses: true }))[2]).toEqual([2500, '']);
    expect(retime(paused, text)).toHaveLength(4);
  });
  it('is quick on very long lyrics', () => {
    const long = Array.from({ length: 1200 }, (_, i) => ({ time: i * 1000, text: `line number ${i} of many` }));
    const t = performance.now();
    expect(retime(long, long.map((l) => `${l.text}!`).join('\n'))).toHaveLength(1200);
    expect(performance.now() - t).toBeLessThan(5000);
  });
});
