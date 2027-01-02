import { describe, it, expect } from 'vitest';
import { layoutOf, placeAt, topOf, stepMove, ROW, HEAD, NOTE, PAD } from './upNextRows.js';

describe('where a song dropped on Up next goes', () => {
  const l = layoutOf({ added: 2, list: 3 });
  it('between the songs of either part', () => {
    expect(placeAt(l, topOf(l, 1) + 5)).toMatchObject({ to: 'added', i: 1, line: topOf(l, 1) });
    expect(placeAt(l, topOf(l, 1) + ROW - 5)).toMatchObject({ to: 'added', i: 2 });
    expect(placeAt(l, topOf(l, 3) + 5)).toMatchObject({ to: 'list', i: 1, line: topOf(l, 3) });
  });
  it('the heading between them: its upper half ends the first part, its lower half starts the second', () => {
    expect(placeAt(l, l.listHead + 2)).toMatchObject({ to: 'added', i: 2 });
    expect(placeAt(l, l.listHead + HEAD - 2)).toMatchObject({ to: 'list', i: 0 });
  });
  it('past either end: first, or last', () => {
    expect(placeAt(l, -50)).toMatchObject({ to: 'added', i: 0 });
    expect(placeAt(l, 9999)).toMatchObject({ to: 'list', i: 3 });
  });
  it('anywhere, when nothing is to come', () => {
    expect(placeAt(layoutOf({ added: 0, list: 0 }), 500)).toMatchObject({ to: 'added', i: 0 });
  });
  it('a note above moves it all down', () => {
    expect(topOf(layoutOf({ added: 0, list: 1, note: true }), 0)).toBe(PAD + NOTE + HEAD);
  });
});

describe('moving a song by keyboard', () => {
  const rows = [['added', 'a'], ['added', 'b'], ['list', 'c'], ['list', 'd'], ['list', 'e']].map(([part, path]) => ({ part, path }));
  it('inside its part', () => {
    expect(stepMove(rows, 1, -1)).toEqual({ paths: ['b'], from: 'added', to: 'added', before: 'a' });
    expect(stepMove(rows, 2, 1)).toEqual({ paths: ['c'], from: 'list', to: 'list', before: 'e' });
    expect(stepMove(rows, 3, 1)).toEqual({ paths: ['d'], from: 'list', to: 'list', before: null });
    expect(stepMove(rows, 0, 1)).toEqual({ paths: ['a'], from: 'added', to: 'added', before: null });
  });
  it('over into the other part, and no further than the ends', () => {
    expect(stepMove(rows, 1, 1)).toEqual({ paths: ['b'], from: 'added', to: 'list', before: 'c' });
    expect(stepMove(rows, 2, -1)).toEqual({ paths: ['c'], from: 'list', to: 'added', before: null });
    expect(stepMove(rows, 0, -1)).toBeNull();
    expect(stepMove(rows, 4, 1)).toBeNull();
  });
});
