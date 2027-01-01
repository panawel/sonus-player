import { describe, it, expect, vi } from 'vitest';
import { createPlaybackClock } from './playbackClock.js';

describe('playbackClock', () => {
  it('follows the audio, and tells listeners only when something changed', () => {
    const clock = createPlaybackClock();
    const heard = vi.fn();
    const stop = clock.subscribe(heard);
    clock.report(1);
    clock.report(1);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(clock.get()).toEqual({ time: 1, seeking: false, shown: 1 });
    stop();
    clock.report(2);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('shows the dragged-to time and ignores the audio until the bar is let go', () => {
    const clock = createPlaybackClock();
    clock.report(10);
    clock.startSeek();
    expect(clock.get().shown).toBe(10);
    clock.dragTo(50);
    clock.report(11);
    expect(clock.get()).toEqual({ time: 10, seeking: true, shown: 50 });
    clock.endSeek(50);
    expect(clock.get()).toEqual({ time: 50, seeking: false, shown: 50 });
  });

  it('a jump (arrow key, restored session) moves the time but not a bar being dragged', () => {
    const clock = createPlaybackClock();
    clock.jump(5);
    expect(clock.get().shown).toBe(5);
    clock.startSeek();
    clock.dragTo(30);
    clock.jump(8);
    expect(clock.get()).toEqual({ time: 8, seeking: true, shown: 30 });
  });

  it('a value change with no drag (a range input moved by key) does nothing', () => {
    const clock = createPlaybackClock();
    clock.report(3);
    clock.dragTo(9);
    expect(clock.get().shown).toBe(3);
  });
});
