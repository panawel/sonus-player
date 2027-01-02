import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlaybackClock } from '../playbackClock.js';
import { followSong, stopAt, stopsOf, versesOf } from './timedLyrics.js';

const L = (time, text) => ({ time, text });
const LINES = [L(1000, 'one'), L(3000, 'two'), L(5000, ''), L(9000, 'three'), L(null, 'no time')];

describe('stops', () => {
  it('has one for each line and each pause, in the order they are sung', () => {
    expect(stopsOf(LINES)).toEqual([{ time: 1000, lines: [0] }, { time: 3000, lines: [1] }, { time: 5000, lines: [] }, { time: 9000, lines: [3] }]);
    expect(stopsOf([L(4000, 'b'), L(2000, 'a')]).map((s) => s.lines)).toEqual([[1], [0]]);
  });
  it('lights lines that share a time together', () => {
    expect(stopsOf([L(1000, 'שלום'), L(1000, 'hello'), L(1000, '')])).toEqual([{ time: 1000, lines: [0, 1] }]);
  });
  it('passes over a pause too short to see, but not the one at the end', () => {
    expect(stopsOf([L(1000, 'a'), L(3000, ''), L(3400, 'b'), L(6000, '')]).map((s) => s.time)).toEqual([1000, 3400, 6000]);
  });
  it('finds the one for a moment', () => {
    const stops = stopsOf(LINES);
    expect([0, 999, 1000, 2999, 3000, 8999, 9000, 99999].map((t) => stopAt(stops, t))).toEqual([-1, -1, 0, 0, 1, 2, 3, 3]);
    expect(stopAt([], 5)).toBe(-1);
  });
});

it('parts the verses at empty lines, and keeps each line\'s place', () => {
  expect(versesOf([L(0, ''), ...LINES]).map((v) => v.map((l) => l.i))).toEqual([[1, 2], [4, 5]]);
});

describe('following the song', () => {
  let clock, seen, follow;
  beforeEach(() => {
    vi.useFakeTimers();
    clock = createPlaybackClock(); seen = [];
    follow = followSong({ stops: stopsOf(LINES), clock, lead: 100, onStop: (i) => seen.push(i) });
  });
  afterEach(() => { follow.stop(); vi.useRealTimers(); });

  it('reaches the next line on its time, between two reports', () => {
    follow.set({ on: true, playing: true });
    clock.report(0.75);
    expect(seen).toEqual([-1]);
    vi.advanceTimersByTime(149); expect(seen).toEqual([-1]);
    vi.advanceTimersByTime(1); expect(seen).toEqual([-1, 0]);
    clock.report(1.0);
    expect(seen).toEqual([-1, 0]);
  });
  it('has no timer while paused, hidden or seeking', () => {
    follow.set({ on: true, playing: false });
    clock.jump(0.8);
    expect(vi.getTimerCount()).toBe(0);
    follow.set({ on: true, playing: true });
    expect(vi.getTimerCount()).toBe(1);
    clock.startSeek();
    expect(vi.getTimerCount()).toBe(0);
    clock.endSeek(0.5);
    expect(vi.getTimerCount()).toBe(1);
    follow.set({ on: false, playing: true });
    expect(vi.getTimerCount()).toBe(0);
    clock.report(3); // (out of sight: nothing at all)
    expect(seen).toEqual([-1]);
    follow.set({ on: true, playing: true });
    expect(seen).toEqual([-1, 1]);
  });
  it('goes along with a seek, back too, and while the line is dragged', () => {
    follow.set({ on: true, playing: false });
    clock.jump(9.5); clock.startSeek(); clock.dragTo(3.2); clock.endSeek(0);
    expect(seen).toEqual([-1, 3, 1, -1]);
  });
});
