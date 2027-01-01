import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, fireEvent } from '@testing-library/react';
import NowPlayingSeek from './NowPlayingSeek.jsx';
import { playbackClock } from './playbackClock.js';

const formatTime = (s) => `${Math.floor(s)}s`;
const renderBar = (props) => render(
  <NowPlayingSeek duration={100} formatTime={formatTime} onSeekChange={() => {}} onSeekMouseDown={() => {}} onSeekMouseUp={() => {}} onSeekBarClick={() => {}} {...props} />,
);

describe('NowPlayingSeek', () => {
  beforeEach(() => playbackClock.endSeek(0));

  it.each([true, false])('follows the clock by itself (narrow: %s)', (narrow) => {
    const { container, getByText } = renderBar({ narrow });
    act(() => playbackClock.report(25));
    expect(container.querySelector('input').value).toBe('25');
    expect(container.querySelector('input').style.getPropertyValue('--progress')).toBe('25%');
    expect(getByText('25s')).toBeTruthy();
  });

  it('a click on the bar asks for that time, and hovering names it', () => {
    const onSeekBarClick = vi.fn();
    const { container, getByText, queryByText } = renderBar({ onSeekBarClick });
    const bar = container.firstChild;
    bar.getBoundingClientRect = () => ({ left: 0, width: 200 });
    fireEvent.mouseEnter(bar);
    fireEvent.mouseMove(bar, { clientX: 80 });
    expect(getByText('40s')).toBeTruthy();
    fireEvent.click(bar, { clientX: 150 });
    expect(onSeekBarClick).toHaveBeenCalledWith(75);
    fireEvent.mouseLeave(bar);
    expect(queryByText('40s')).toBeNull();
  });
});
