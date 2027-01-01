import { describe, it, expect } from 'vitest';
import { removalStep, putBack } from './undoRemove.js';

const lib = (names) => [...names].map((n) => ({ filePath: n }));
const names = (tracks) => tracks.map((t) => t.filePath).join('');
const without = (library, gone) => library.filter((t) => !gone.includes(t.filePath));
const undo = (before, gone, now = without(lib(before), gone)) => names(putBack(now, removalStep(lib(before), new Set(gone))));

describe('undoing a removal', () => {
  it('puts songs back where they were', () => {
    expect(undo('abcdef', 'c')).toBe('abcdef');
    expect(undo('abcdef', 'ab')).toBe('abcdef');
    expect(undo('abcdef', 'bcf')).toBe('abcdef');
    expect(undo('abc', 'abc')).toBe('abc');
  });
  it('keeps songs added since', () => {
    expect(undo('abcd', 'b', lib('acdxy'))).toBe('abcdxy');
  });
  it('follows its neighbour when the list was reordered since', () => {
    expect(undo('abcd', 'bc', lib('da'))).toBe('dabc');
  });
  it('never doubles a song that was added again', () => {
    expect(undo('abc', 'bc', lib('ac'))).toBe('abc');
    expect(undo('abc', 'b', lib('acb'))).toBe('acb');
  });
  it('loses nothing when its neighbour was removed too, later', () => {
    expect(undo('abcd', 'c', lib('ad'))).toBe('adc');
  });
  it('undoes several removals, last first', () => {
    const start = lib('abcd');
    const one = removalStep(start, new Set('c'));
    const afterOne = without(start, 'c');
    const two = removalStep(afterOne, new Set('b'));
    const back = putBack(without(afterOne, 'b'), two);
    expect(names(putBack(back, one))).toBe('abcd');
  });
});
