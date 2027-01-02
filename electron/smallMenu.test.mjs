import { describe, it, expect, vi } from 'vitest';
import { smallMenuTemplate } from './smallMenu.mjs';

const make = (song, onTop = true) => {
  const on = { setSize: vi.fn(), setLook: vi.fn(), toggleLyrics: vi.fn(), dock: vi.fn(), command: vi.fn(), setOnTop: vi.fn(), full: vi.fn(), hide: vi.fn() };
  const items = smallMenuTemplate({ song, size: 'compact', look: 'vinyl', looks: ['full', 'vinyl'], onTop, ...on });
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
  it('offers every size and only the looks this size has, with the ones chosen ticked', () => {
    const { on, item } = make({ track: {} });
    expect(['Card', 'Square', 'Compact', 'Full Cover', 'Vinyl'].map((l) => item(l).checked)).toEqual([false, false, true, false, true]);
    expect(item('Framed')).toBeUndefined();
    item('Card').click(); item('Full Cover').click(); item('Dock').click();
    expect(on.setSize).toHaveBeenCalledWith('card');
    expect(on.setLook).toHaveBeenCalledWith('full');
    expect(on.dock).toHaveBeenCalledTimes(1);
  });
  it('Lyrics is there for a song that has some', () => {
    const { on, item } = make({ track: { lyrics: 'la la' } });
    expect(item('Lyrics').enabled).toBe(true);
    item('Lyrics').click();
    expect(on.toggleLyrics).toHaveBeenCalledTimes(1);
    expect(make({ track: { lyrics: ' ' } }).item('Lyrics').enabled).toBe(false);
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
