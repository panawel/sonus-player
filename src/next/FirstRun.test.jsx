import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import FirstRun from './FirstRun.jsx';

const count = { done: 1204, total: 3412, added: 1204, finished: false };
describe('the first launch', () => {
  it('is one sentence and one button', () => {
    const onChoose = vi.fn();
    render(<FirstRun onChoose={onChoose} />);
    expect(screen.getByRole('heading').textContent).toBe('Bring your music');
    screen.getByRole('button', { name: 'Choose a folder' }).click();
    expect(onChoose).toHaveBeenCalledTimes(1);
  });
  it('counts the songs, and can be stopped', () => {
    const { rerender } = render(<FirstRun adding={count} busy />);
    expect(screen.getByRole('heading').textContent).toBe('1,204');
    expect(screen.getByText(/of 3,412 songs/)).toBeTruthy();
    expect(screen.getByRole('button').textContent).toBe('Stop');
    rerender(<FirstRun adding={{ ...count, added: 3400, finished: true }} busy />);
    expect(screen.getByRole('heading').textContent).toBe('3,400');
    expect(screen.queryByRole('button')).toBe(null);
  });
  it('never welcomes someone whose library could not be read', () => {
    const { rerender } = render(<FirstRun trouble="unreadable" />);
    expect(screen.queryByText('Bring your music')).toBe(null);
    expect(screen.queryByRole('button')).toBe(null); // (nothing added now would be kept)
    rerender(<FirstRun trouble="damaged" />);
    expect(screen.getByRole('heading').textContent).toBe('Your songs are not here');
    expect(screen.getByRole('button').textContent).toBe('Choose a folder');
  });
});
