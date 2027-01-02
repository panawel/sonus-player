// The small player's right-click menu: the Mac's own, because a menu drawn in the page would be cut
// off at the edge of such a small window. Electron-free: a plain template, so vitest covers it.
//
// song: what the player last told the small window (useSmallFeed.js). command: to the player.
export function smallMenuTemplate({ song, onTop, command, setOnTop, full, hide }) {
  const has = !!song?.track;
  const repeat = song?.repeatMode ?? 'off';
  return [
    { label: 'Shuffle', type: 'checkbox', checked: !!song?.isShuffle, click: () => command('shuffle') },
    { label: repeat === 'one' ? 'Repeat This Song' : 'Repeat', type: 'checkbox', checked: repeat !== 'off', click: () => command('repeat') },
    { label: song?.track?.favourite ? 'Remove from Favourites' : 'Add to Favourites', enabled: has, click: () => command('favourite') },
    { label: 'Edit Tags…', enabled: has, click: () => command('edit-tags') },
    { type: 'separator' },
    { label: 'Keep on Top', type: 'checkbox', checked: onTop, click: () => setOnTop(!onTop) },
    { type: 'separator' },
    { label: 'Full Window', click: full },
    { label: 'Hide Player', click: hide },
  ];
}
