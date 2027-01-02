import { describe, it, expect, vi } from 'vitest';
import { fileMenuTemplate, controlsMenuTemplate, viewMenuTemplate, searchEverythingItem, applyMenuState, MENU_COMMANDS } from './appMenu.mjs';

// A stand-in for Electron's Menu: items by id, mutable like real MenuItems.
const fakeMenu = (template) => {
  const items = new Map(template.filter((t) => t.id).map((t) => [t.id, { ...t }]));
  return { items, getMenuItemById: (id) => items.get(id) ?? null };
};

describe('fileMenuTemplate', () => {
  const send = vi.fn();
  const setWindowMode = vi.fn();
  const enterChill = vi.fn();
  const tpl = fileMenuTemplate({ send, setWindowMode, enterChill });
  const labels = tpl.filter((t) => t.label).map((t) => t.label);

  it('has exactly the agreed items, in order, ending with the Close Window role', () => {
    expect(labels).toEqual(['Add Music…', 'Filled Screen Mode', 'Narrow Mode', 'Mini Mode', 'Strip Mode', 'Chill Mode']);
    expect(tpl[tpl.length - 1]).toEqual({ role: 'close' });
  });

  it('Add Music is Cmd+O and asks the renderer to run its add flow', () => {
    const add = tpl.find((t) => t.id === 'file-add-music');
    expect(add.accelerator).toBe('CommandOrControl+O');
    add.click();
    expect(send).toHaveBeenCalledWith('add-music');
  });

  it('each size item resizes the window to its own mode', () => {
    tpl.find((t) => t.id === 'file-filled').click();
    tpl.find((t) => t.id === 'file-narrow').click();
    tpl.find((t) => t.id === 'file-mini').click();
    tpl.find((t) => t.id === 'file-strip').click();
    expect(setWindowMode.mock.calls.map((c) => c[0])).toEqual(['filled', 'narrow', 'mini', 'strip']);
  });

  it('each size item also tells the renderer to end Chill mode; Chill Mode itself does not', () => {
    for (const id of ['file-filled', 'file-narrow', 'file-mini', 'file-strip']) {
      send.mockClear();
      tpl.find((t) => t.id === id).click();
      expect(send).toHaveBeenCalledWith('exit-chill');
    }
    send.mockClear();
    tpl.find((t) => t.id === 'file-chill').click();
    expect(send).not.toHaveBeenCalledWith('exit-chill');
  });

  it('Chill Mode is Shift+Cmd+C and hands over to enterChill', () => {
    const chill = tpl.find((t) => t.id === 'file-chill');
    expect(chill.accelerator).toBe('Shift+CommandOrControl+C');
    enterChill.mockClear();
    chill.click();
    expect(enterChill).toHaveBeenCalledTimes(1);
  });

  it('no two items share an accelerator', () => {
    const accels = [...tpl, ...controlsMenuTemplate({ send })].map((t) => t.accelerator).filter(Boolean);
    expect(new Set(accels).size).toBe(accels.length);
  });
});

describe('controlsMenuTemplate', () => {
  it('every click sends a command the renderer knows', () => {
    const send = vi.fn();
    for (const it of controlsMenuTemplate({ send })) it.click?.();
    expect(send.mock.calls.map((c) => c[0]).sort()).toEqual([...MENU_COMMANDS].filter((c) => c !== 'undo' && c !== 'toggle-new-design' && c !== 'add-music' && c !== 'enter-chill' && c !== 'exit-chill' && c !== 'search-everything').sort());
  });

  it('keeps Space and the text-editing arrows free: Play/Pause has no accelerator, Next/Prev use Alt+Cmd', () => {
    const tpl = controlsMenuTemplate({ send: () => {} });
    expect(tpl.find((t) => t.id === 'controls-play-pause').accelerator).toBeUndefined();
    expect(tpl.find((t) => t.id === 'controls-next').accelerator).toBe('Alt+CommandOrControl+Right');
    expect(tpl.find((t) => t.id === 'controls-previous').accelerator).toBe('Alt+CommandOrControl+Left');
  });

  it('does not take Shift+Cmd+R (View > Force Reload) for Repeat', () => {
    const repeat = controlsMenuTemplate({ send: () => {} }).find((t) => t.id === 'controls-repeat');
    expect(repeat.accelerator).not.toBe('Shift+CommandOrControl+R');
  });
});

describe('viewMenuTemplate', () => {
  it('New Design asks the page to switch, and shows which look is on', () => {
    const send = vi.fn();
    const tpl = viewMenuTemplate({ send });
    tpl.find((t) => t.id === 'view-new-design').click();
    expect(send).toHaveBeenCalledWith('toggle-new-design');
    const m = fakeMenu(tpl);
    applyMenuState(m, { hasTrack: true, look: 'new' });
    expect(m.items.get('view-new-design').checked).toBe(true);
    applyMenuState(m, { hasTrack: true, look: 'classic' });
    expect(m.items.get('view-new-design').checked).toBe(false);
  });
  it('the small sizes have their new names in the new design, and the old ones in the old', () => {
    const m = fakeMenu(fileMenuTemplate({ send: () => {}, setWindowMode: () => {}, enterChill: () => {} }));
    applyMenuState(m, { look: 'new' });
    expect([m.items.get('file-mini').label, m.items.get('file-strip').label]).toEqual(['Small Player', 'Dock Player']);
    applyMenuState(m, { look: 'classic' });
    expect([m.items.get('file-mini').label, m.items.get('file-strip').label]).toEqual(['Mini Mode', 'Strip Mode']);
  });
  it('Search Everything is there in the new design only', () => {
    const send = vi.fn(), m = fakeMenu([searchEverythingItem({ send })]), item = m.items.get('edit-search-everything');
    expect([item.enabled, item.accelerator]).toEqual([false, 'CommandOrControl+K']);
    applyMenuState(m, { look: 'new' });
    expect(item.enabled).toBe(true);
    item.click();
    expect(send).toHaveBeenCalledWith('search-everything');
    applyMenuState(m, { look: 'classic' });
    expect(item.enabled).toBe(false);
  });
  it('Chill Mode can be picked in both designs, once a song is loaded', () => {
    const m = fakeMenu(fileMenuTemplate({ send: () => {}, setWindowMode: () => {}, enterChill: () => {} }));
    for (const look of ['new', 'classic']) {
      applyMenuState(m, { hasTrack: false, look });
      expect(m.items.get('file-chill').enabled).toBe(false);
      applyMenuState(m, { hasTrack: true, look });
      expect(m.items.get('file-chill').enabled).toBe(true);
    }
  });
});

describe('applyMenuState', () => {
  const make = () => fakeMenu(controlsMenuTemplate({ send: () => {} }));

  it('starts with nothing loaded: track-dependent items disabled', () => {
    const m = make();
    for (const id of ['controls-next', 'controls-previous', 'controls-favourite', 'controls-go-to-current']) {
      expect(m.items.get(id).enabled).toBe(false);
    }
  });

  it('a loaded, playing track enables the items and flips Play to Pause', () => {
    const m = make();
    applyMenuState(m, { hasTrack: true, isPlaying: true, isShuffle: false, repeatMode: 'off' });
    expect(m.items.get('controls-play-pause').label).toBe('Pause');
    for (const id of ['controls-next', 'controls-previous', 'controls-favourite', 'controls-go-to-current']) {
      expect(m.items.get(id).enabled).toBe(true);
    }
  });

  it('mirrors shuffle and repeat', () => {
    const m = make();
    applyMenuState(m, { hasTrack: true, isPlaying: false, isShuffle: true, repeatMode: 'all' });
    expect(m.items.get('controls-shuffle').checked).toBe(true);
    expect(m.items.get('controls-repeat').label).toBe('Repeat: All');
    applyMenuState(m, { hasTrack: true, isPlaying: false, isShuffle: false, repeatMode: 'one' });
    expect(m.items.get('controls-shuffle').checked).toBe(false);
    expect(m.items.get('controls-repeat').label).toBe('Repeat: One');
  });

  it('File > Chill Mode follows whether a song is loaded', () => {
    const m = fakeMenu(fileMenuTemplate({ send: () => {}, setWindowMode: () => {}, enterChill: () => {} }));
    expect(m.items.get('file-chill').enabled).toBe(false);
    applyMenuState(m, { hasTrack: true });
    expect(m.items.get('file-chill').enabled).toBe(true);
    applyMenuState(m, { hasTrack: false });
    expect(m.items.get('file-chill').enabled).toBe(false);
  });

  it('tolerates a missing menu and unknown items', () => {
    expect(() => applyMenuState(null, {})).not.toThrow();
    expect(() => applyMenuState({ getMenuItemById: () => null }, { hasTrack: true })).not.toThrow();
  });
});
