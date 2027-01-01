import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playbackClock } from '../playbackClock.js';
import TimedLyrics from './TimedLyrics.jsx';
import { useTimedLyrics } from './useTimedLyrics.js';

const lines = [{ time: 1000, text: 'one' }, { time: 3000, text: 'two' }, { time: 5000, text: '' }, { time: 9000, text: 'three' }];
const lit = () => [...document.querySelectorAll('[data-spot=lit]')].map((e) => e.textContent);
const scrollTo = vi.fn();

beforeEach(() => {
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };
  Element.prototype.scrollTo = scrollTo; scrollTo.mockClear();
  act(() => playbackClock.jump(0));
});

describe('TimedLyrics', () => {
  const show = (props) => <TimedLyrics lines={lines} isPlaying={false} active onSeek={() => {}} {...props} />;

  it('lights the line being sung and no other, and none in a pause', () => {
    render(show());
    expect(lit()).toEqual([]);
    for (const [t, want] of [[1, ['one']], [3.5, ['two']], [6, []], [9, ['three']], [1, ['one']]]) {
      playbackClock.jump(t);
      expect(lit()).toEqual(want);
    }
    expect(screen.getByText('one').getAttribute('aria-current')).toBe('true');
  });
  it('is right from the first moment when opened in the middle of a song', () => {
    playbackClock.jump(3.5);
    render(show());
    expect(lit()).toEqual(['two']);
    expect(scrollTo.mock.calls[0][0].behavior).toBe('instant');
  });
  it('goes to a line that is clicked', () => {
    const onSeek = vi.fn();
    render(show({ onSeek }));
    fireEvent.click(screen.getByText('three'));
    expect(onSeek).toHaveBeenCalledWith(9);
  });

  describe('scrolled by hand', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    it('stays put for four seconds, still lighting, then follows again', () => {
      const { container } = render(show({ isPlaying: true }));
      fireEvent.wheel(container.querySelector('.lyrics-spot-scroll'));
      scrollTo.mockClear();
      playbackClock.jump(3);
      expect(lit()).toEqual(['two']);
      vi.advanceTimersByTime(3900); expect(scrollTo).not.toHaveBeenCalled();
      vi.advanceTimersByTime(200); expect(scrollTo).toHaveBeenCalled();
    });
    it('leaves a paused song where it was put', () => {
      const { container, rerender } = render(show());
      fireEvent.wheel(container.querySelector('.lyrics-spot-scroll'));
      scrollTo.mockClear();
      vi.advanceTimersByTime(9000); expect(scrollTo).not.toHaveBeenCalled();
      rerender(show({ isPlaying: true })); expect(scrollTo).toHaveBeenCalled();
    });
  });
});

describe('useTimedLyrics', () => {
  let saved, answers;
  const Probe = ({ path }) => { const t = useTimedLyrics(path); return <p>{t.waiting ? 'waiting' : t.lines ? t.lines[0].text : 'none'}</p>; };
  beforeEach(() => {
    answers = {};
    window.electronAPI = { readTimedLyrics: (p) => new Promise((ok) => { answers[p] = (text) => ok(text && [{ time: 0, text }]); }), onTagSaved: (fn) => { saved = fn; return () => {}; } };
  });
  afterEach(() => { delete window.electronAPI; });

  it('never gives one song another\'s lines, and reads again after a save', async () => {
    const { rerender } = render(<Probe path="/a" />);
    const late = answers['/a'];
    rerender(<Probe path="/b" />);
    await act(async () => late('from a'));
    expect(screen.getByText('waiting')).toBeTruthy();
    await act(async () => answers['/b']('from b'));
    expect(screen.getByText('from b')).toBeTruthy();
    act(() => saved({ filePath: '/b' }));
    expect(screen.getByText('from b')).toBeTruthy(); // (the old ones until then)
    await act(async () => answers['/b'](null));
    expect(screen.getByText('none')).toBeTruthy();
  });
  it('lets the plain words show when the file is slow', async () => {
    render(<Probe path="/slow" />);
    await waitFor(() => expect(screen.getByText('none')).toBeTruthy());
    await act(async () => answers['/slow']('late'));
    expect(screen.getByText('late')).toBeTruthy();
  });
});
