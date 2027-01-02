import { describe, it, expect, vi } from 'vitest';
import { smallMenuTemplate } from './smallMenu.mjs';

const make = (song, onTop = true) => {
  const on = { command: vi.fn(), setOnTop: vi.fn(), full: vi.fn(), hide: vi.fn() };
  const items = smallMenuTemplate({ song, onTop, ...on });
  return { on, item: (label) => items.find((i) => i.label === label) };
};

describe('smallMenuTemplate', () => {
  it('shows how things are', () => {
    const { item } = make({ track: { favourite: true }, isShuffle: true, repeatMode: 'one' }, false);
    expect(item('Shuffle').checked).toBe(true);
    expect(item('Repeat This Song').checked).toBe(true);
    expect(item('Remove from Favourites').enabled).toBe(true);
    expect(item('Keep on Top').checked).toBe(false);
  });
  it('with nothing playing, what needs a song is off', () => {
    const { item } = make(undefined);
    expect(item('Add to Favourites').enabled).toBe(false);
    expect(item('Edit Tags…').enabled).toBe(false);
    expect(item('Repeat').checked).toBe(false);
  });
  it('each item does its own thing', () => {
    const { on, item } = make({ track: {} });
    for (const l of ['Shuffle', 'Repeat', 'Add to Favourites', 'Edit Tags…', 'Keep on Top', 'Full Window', 'Hide Player']) item(l).click();
    expect(on.command.mock.calls.map((c) => c[0])).toEqual(['shuffle', 'repeat', 'favourite', 'edit-tags']);
    expect(on.setOnTop).toHaveBeenCalledWith(false);
    expect(on.full).toHaveBeenCalledTimes(1);
    expect(on.hide).toHaveBeenCalledTimes(1);
  });
});
