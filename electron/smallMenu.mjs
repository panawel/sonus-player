// The small player's right-click menu: the Mac's own, because a menu drawn in the page would be cut
// off at the edge of such a small window. Electron-free: a plain template, so vitest covers it.
//
// size, look, looks (those this size has): what is chosen, and setSize / setLook to change it. lyrics: they
// show now. dock: to the Dock player. song: what the player last told the small window (useSmallFeed.js). command: to the player.
const SIZES = { card: 'Card', square: 'Square', compact: 'Compact' };
const LOOKS = { full: 'Full Cover', half: 'Half Cover', framed: 'Framed', vinyl: 'Vinyl', minimal: 'Minimal' };

export function smallMenuTemplate({ song, size, look, looks, setSize, setLook, lyrics, toggleLyrics, dock, onTop, command, setOnTop, full, hide }) {
  const has = !!song?.track;
  const repeat = song?.repeatMode ?? 'off';
  return [
    ...Object.entries(SIZES).map(([id, label]) => ({ label, type: 'checkbox', checked: id === size, click: () => setSize(id) })),
    { label: 'Dock', type: 'checkbox', checked: size === 'dock', click: dock },
    { type: 'separator' },
    ...looks.map((id) => ({ label: LOOKS[id], type: 'checkbox', checked: id === look, click: () => setLook(id) })),
    ...(looks.length ? [{ type: 'separator' }] : []),
    { label: 'Shuffle', type: 'checkbox', checked: !!song?.isShuffle, click: () => command('shuffle') },
    { label: repeat === 'one' ? 'Repeat This Song' : 'Repeat', type: 'checkbox', checked: repeat !== 'off', click: () => command('repeat') },
    { label: 'Lyrics', type: 'checkbox', checked: !!lyrics, enabled: !!song?.track?.lyrics?.trim(), click: toggleLyrics },
    { label: song?.track?.favourite ? 'Remove from Favourites' : 'Add to Favourites', enabled: has, click: () => command('favourite') },
    { label: 'Edit Tags…', enabled: has, click: () => command('edit-tags') },
    { type: 'separator' },
    ...(setOnTop ? [{ label: 'Keep on Top', type: 'checkbox', checked: onTop, click: () => setOnTop(!onTop) }, { type: 'separator' }] : []), // (the Dock player always is)
    { label: 'Full Window', click: full },
    { label: 'Hide Player', click: hide },
  ];
}
