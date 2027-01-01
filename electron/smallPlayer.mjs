// The new design's small player: a light window of its own (?small=1, src/next/small/SmallApp.jsx),
// while the main window is hidden and goes on playing. The player stays the only place that plays:
// it tells this window what is on ('small:tell': the song, the time, the beat) and carries out what
// is pressed here ('small:command'). The Dock player is not this window: only a frameless one with
// enableLargerThanScreen may stand beside the Dock (main.js, `strip`).
import { BrowserWindow, ipcMain, screen } from 'electron';
import { smallDefaultBounds } from './windowModes.mjs';

const BACK = '#0b0c10'; // as .sm in src/next/small/small.css

// getMain: the main window. load(win, query): loads the app's page. webPreferences: as every window's.
export function createSmallPlayer({ getMain, load, webPreferences, throttling = true }) {
  let small = null;
  let told = {}; // the last of each kind, for a page that has just loaded

  ipcMain.on('small:tell', (event, kind, value) => {
    const main = getMain();
    if (!main || event.sender !== main.webContents) return;
    if (kind !== 'level') told[kind] = value;
    if (small && !small.isDestroyed()) small.webContents.send('small:tell', kind, value);
  });
  ipcMain.handle('small:told', () => told);
  ipcMain.handle('small:is-open', () => !!small);
  ipcMain.on('small:command', (event, cmd, value) => {
    const main = getMain();
    if (!small || event.sender !== small.webContents || !main || main.isDestroyed()) return;
    main.webContents.send('strip:command', { cmd, value });
  });

  const close = () => {
    const win = small, main = getMain();
    if (!win) return;
    small = null;
    told = {};
    if (!win.isDestroyed()) win.destroy();
    if (!main || main.isDestroyed()) return;
    main.webContents.setBackgroundThrottling(throttling);
    main.webContents.send('small:open', false);
    main.show();
  };

  // glass: a see-through window, whose page draws rounder corners and its own shadow; otherwise a
  // solid one with macOS's corners and shadow. Resolves once the small window is on screen.
  const open = ({ size = 'card', glass = false, query = {} } = {}) => new Promise((resolve) => {
    const main = getMain();
    if (!main || main.isDestroyed() || small) { resolve(small); return; }
    const win = new BrowserWindow({
      ...smallDefaultBounds(size, screen.getDisplayMatching(main.getBounds()).workArea, glass),
      frame: false, resizable: false, maximizable: false, fullscreenable: false, acceptFirstMouse: true, show: false, title: 'Sonus',
      transparent: glass, hasShadow: !glass, backgroundColor: glass ? '#00000000' : BACK,
      webPreferences,
    });
    small = win;
    win.setAlwaysOnTop(true, 'floating');
    load(win, { small: size, ...(glass ? { glass: '1' } : {}), ...query });
    main.webContents.setBackgroundThrottling(false);
    main.webContents.send('small:open', true);
    win.once('ready-to-show', () => {
      if (small !== win || win.isDestroyed()) { resolve(null); return; }
      win.show();
      if (!main.isDestroyed()) main.hide();
      resolve(win);
    });
    win.on('closed', () => { if (small === win) close(); });
  });

  return { open, close, window: () => small };
}
