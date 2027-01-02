// The new design's small player: a light window of its own (?small=1, src/next/small/SmallApp.jsx),
// while the main window is hidden and goes on playing. The player stays the only place that plays:
// it tells this window what is on ('small:tell': the song, the time, the beat) and carries out what
// is pressed here ('small:command'). The Dock player is not this window: only a frameless one with
// enableLargerThanScreen may stand beside the Dock (main.js, `strip`).
//
// Hidden (the red button, Cmd+W) is not closed: the music goes on, and a click on Sonus in the Dock
// shows it again. Closed is going back to the full window.
import fs from 'fs';
import { BrowserWindow, Menu, ipcMain, screen } from 'electron';
import { SMALL_SIZES, smallBounds, smallVisible } from './windowModes.mjs';
import { smallMenuTemplate } from './smallMenu.mjs';
import { createPointerTracker } from './pointerTracker.mjs';

const BACK = '#0b0c10'; // as .sm in src/next/small/small.css
// A see-through window, for rounder corners than macOS gives. Measured on an M3 Pro (--small): this
// small it costs the same as a solid one, unlike the big window (main.js, NEW_LOOK_BACK).
const GLASS = true;
const SHOW_LATEST_MS = 1500; // a page that never says it is ready is shown anyway
const isSize = (s) => Object.hasOwn(SMALL_SIZES, s);

// getMain: the main window. load(win, query): loads the app's page. webPreferences: as every window's.
// file(): where the size, the places and Keep on Top are kept. isQuitting(): the app is on its way out.
export function createSmallPlayer({ getMain, load, webPreferences, throttling = true, file, isQuitting = () => false }) {
  let small = null, glass = GLASS, size = 'card';
  let told = {}; // the last of each kind, for a page that has just loaded
  let tracker = null;
  let showNow = null;

  // ── What is remembered: { size, onTop, places: { [displayId]: { [size]: { x, y } } } } ──
  let kept = null;
  const keep = () => {
    if (kept) return kept;
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { /* the first time, or unreadable: as new */ }
    kept = { ...(raw && typeof raw === 'object' ? raw : {}), size: isSize(raw?.size) ? raw.size : 'card', onTop: raw?.onTop !== false, places: raw?.places && typeof raw.places === 'object' ? raw.places : {} };
    return kept;
  };
  const save = (patch) => { kept = { ...keep(), ...patch }; fs.promises.writeFile(file(), JSON.stringify(kept)).catch(() => {}); };

  const alive = () => !!small && !small.isDestroyed();
  const tell = (kind, value) => { if (alive()) small.webContents.send('small:tell', kind, value); };
  const toPlayer = (cmd, value) => { const main = getMain(); if (main && !main.isDestroyed()) main.webContents.send('strip:command', { cmd, value }); };
  const place = (display) => small.setBounds(smallBounds(size, display.workArea, keep().places[display.id]?.[size], glass), false);

  // Let go of after a drag: whole on its screen, and remembered there.
  const settle = () => {
    if (!alive()) return;
    const at = smallVisible(small.getBounds(), glass);
    const display = screen.getDisplayMatching(at);
    const places = keep().places;
    const put = smallVisible(smallBounds(size, display.workArea, at, glass), glass);
    save({ places: { ...places, [display.id]: { ...places[display.id], [size]: { x: put.x, y: put.y } } } });
    place(display);
  };
  // The displays or the Dock changed: back to its place on the screen it is on now.
  const refit = () => { if (alive()) place(screen.getDisplayMatching(small.getBounds())); };

  const hide = () => { if (alive()) small.hide(); };
  const reveal = () => {
    if (!alive()) return false;
    if (small.isMinimized()) small.restore();
    if (showNow) return true; // (still loading: it shows by itself)
    small.show();
    return true;
  };
  const setOnTop = (on) => { save({ onTop: on }); if (alive()) small.setAlwaysOnTop(on, 'floating'); };

  // Back to the full window, which was only hidden: it draws first, and then takes this one's place.
  let closing = null; // (a second ask waits for the same one)
  const close = () => (small ? (closing ??= goBack().finally(() => { closing = null; })) : Promise.resolve());
  const goBack = async () => {
    const win = small, main = getMain();
    const quitting = isQuitting();
    if (!quitting && main && !main.isDestroyed()) {
      main.webContents.send('small:open', false);
      await Promise.race([
        main.webContents.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))').catch(() => {}),
        new Promise((r) => setTimeout(r, 300)),
      ]);
    }
    tracker?.stop();
    tracker = null; small = null; told = {}; showNow = null;
    if (!quitting && main && !main.isDestroyed()) {
      main.webContents.setBackgroundThrottling(throttling);
      if (main.isMinimized()) main.restore();
      main.show();
      main.focus();
    }
    if (!win.isDestroyed()) win.destroy();
  };

  // Resolves once the small window is on screen. `glass`: see GLASS (the speed test asks for both).
  const open = ({ size: wanted, glass: see = GLASS, prefs } = {}) => new Promise((resolve) => {
    const main = getMain();
    if (!main || main.isDestroyed()) { resolve(null); return; }
    if (small) { reveal(); resolve(small); return; }
    if (main.isFullScreen()) {
      main.once('leave-full-screen', () => setTimeout(() => open({ size: wanted, glass: see, prefs }).then(resolve), 100));
      main.setFullScreen(false);
      return;
    }
    size = isSize(wanted) ? wanted : keep().size;
    glass = see;
    const display = screen.getDisplayMatching(main.getBounds());
    const win = new BrowserWindow({
      ...smallBounds(size, display.workArea, keep().places[display.id]?.[size], glass),
      enableLargerThanScreen: true, // or macOS moves it in by its shadow's width at the screen's edge
      frame: false, resizable: false, maximizable: false, fullscreenable: false, acceptFirstMouse: true, show: false, title: 'Sonus',
      transparent: glass, hasShadow: !glass, backgroundColor: glass ? '#00000000' : BACK,
      webPreferences: { ...webPreferences, ...prefs },
    });
    small = win;
    win.setAlwaysOnTop(keep().onTop, 'floating');
    load(win, { small: size, ...(glass ? { glass: '1' } : {}) });
    main.webContents.setBackgroundThrottling(false);
    main.webContents.send('small:open', true);
    // Shown when its page has the song and its cover ('small:ready'), never empty.
    const late = setTimeout(() => showNow?.(), SHOW_LATEST_MS);
    showNow = () => {
      clearTimeout(late);
      showNow = null;
      if (small !== win || win.isDestroyed()) { resolve(null); return; }
      win.show();
      if (!main.isDestroyed()) main.hide();
      // The three window buttons are drawn by the page, and show while the pointer is over it. Asked
      // here: a page isn't told of the pointer while another app is in front.
      tracker = createPointerTracker({
        getCursor: () => screen.getCursorScreenPoint(),
        getBounds: () => (win.isDestroyed() || !win.isVisible() ? { x: 0, y: 0, width: 0, height: 0 } : smallVisible(win.getBounds(), glass)),
        onChange: (inside) => tell('inside', inside), hideDelayMs: 200,
      });
      tracker.start();
      resolve(win);
    };
    win.on('close', (event) => { if (!isQuitting() && small === win) { event.preventDefault(); win.hide(); } });
    win.on('closed', () => { clearTimeout(late); if (small === win) close(); });
    // (its page died: the full window is there and plays)
    win.webContents.on('render-process-gone', () => { if (small === win) close(); });
  });

  const mine = (event) => alive() && event.sender === small.webContents;
  ipcMain.on('small:tell', (event, kind, value) => {
    const main = getMain();
    if (!main || main.isDestroyed() || event.sender !== main.webContents) return;
    if (kind !== 'level') told[kind] = value;
    tell(kind, value);
  });
  ipcMain.handle('small:told', () => told);
  ipcMain.handle('small:is-open', () => !!small);
  ipcMain.on('small:show', (event) => { if (event.sender === getMain()?.webContents) open(); });
  ipcMain.on('small:ready', (event) => { if (mine(event)) showNow?.(); });
  ipcMain.on('small:command', (event, cmd, value) => { if (mine(event)) toPlayer(cmd, value); });
  ipcMain.on('small:window', (event, what) => {
    if (!mine(event)) return;
    if (what === 'full') close();
    else if (what === 'hide') hide();
    else if (what === 'minimize') small.minimize();
  });
  const menu = () => Menu.buildFromTemplate(smallMenuTemplate({ song: told.song, onTop: keep().onTop, command: toPlayer, setOnTop, full: close, hide }));
  ipcMain.on('small:menu', (event) => { if (mine(event)) menu().popup({ window: small }); });

  return {
    open, close, hide, reveal, settle, refit, setOnTop, menu,
    window: () => small,
    isOpen: () => !!small,
    size: () => (small ? size : null), // for the session: what to open next time
  };
}
