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
import { SMALL_SIZES, SMALL_LOOKS, smallBounds, smallResized, smallVisible } from './windowModes.mjs';
import { smallMenuTemplate } from './smallMenu.mjs';
import { createPointerTracker } from './pointerTracker.mjs';

const BACK = '#0b0c10'; // as .sm in src/next/small/small.css
// A see-through window, for rounder corners than macOS gives. Measured on an M3 Pro (--small): this
// small it costs the same as a solid one, unlike the big window (main.js, NEW_LOOK_BACK).
const GLASS = true;
const FADE_MS = 90;
const SHOW_LATEST_MS = 1500; // a page that never says it is ready is shown anyway
const isSize = (s) => Object.hasOwn(SMALL_SIZES, s);

// getMain: the main window. load(win, query): loads the app's page. webPreferences: as every window's.
// file(): where the size, its look, the places and Keep on Top are kept. toDock(): goes to the Dock
// player. isQuitting(): the app is on its way out.
export function createSmallPlayer({ getMain, load, webPreferences, throttling = true, file, toDock, isQuitting = () => false }) {
  let small = null, glass = GLASS, size = 'card';
  let told = {}; // the last of each kind, for a page that has just loaded
  let tracker = null;
  let showNow = null;

  // ── What is remembered: { size, looks: { [size] }, lyrics, onTop, places: { [displayId]: { [size]: { x, y } } } } ──
  let kept = null;
  const keep = () => {
    if (kept) return kept;
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { /* the first time, or unreadable: as new */ }
    kept = { ...(raw && typeof raw === 'object' ? raw : {}), size: isSize(raw?.size) ? raw.size : 'card', onTop: raw?.onTop !== false, lyrics: raw?.lyrics === true, looks: raw?.looks && typeof raw.looks === 'object' ? raw.looks : {}, places: raw?.places && typeof raw.places === 'object' ? raw.places : {} };
    return kept;
  };
  const save = (patch) => { kept = { ...keep(), ...patch }; fs.promises.writeFile(file(), JSON.stringify(kept)).catch(() => {}); };

  const look = () => (SMALL_LOOKS[size].includes(keep().looks[size]) ? keep().looks[size] : 'full'); // (each size has its own)
  const alive = () => !!small && !small.isDestroyed();
  const tell = (kind, value) => { if (alive()) small.webContents.send('small:tell', kind, value); };
  const toPlayer = (cmd, value) => { const main = getMain(); if (main && !main.isDestroyed()) main.webContents.send('strip:command', { cmd, value }); };
  const place = (display) => small.setBounds(smallBounds(size, display.workArea, keep().places[display.id]?.[size], glass), false);

  const remember = (display, { x, y }) => { const { places } = keep(); save({ places: { ...places, [display.id]: { ...places[display.id], [size]: { x, y } } } }); };

  // Let go of after a drag: whole on its screen, and remembered there.
  const settle = () => {
    if (!alive()) return;
    const at = smallVisible(small.getBounds(), glass);
    const display = screen.getDisplayMatching(at);
    remember(display, smallVisible(smallBounds(size, display.workArea, at, glass), glass));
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

  const tellShape = () => { const [w, h] = SMALL_SIZES[size]; tell('shape', { size, look: look(), lyrics: keep().lyrics, w, h }); };
  const setLook = (id) => {
    if (!alive() || !SMALL_LOOKS[size].includes(id)) return;
    save({ looks: { ...keep().looks, [size]: id } });
    tellShape();
  };

  // Another size: it fades out, changes while nothing of it shows, and comes back once its page has
  // drawn the new one. (Animating the window's own size would draw every step of it.)
  let fade = null, drawnAgain = null;
  const fadeTo = (to) => new Promise((resolve) => {
    clearInterval(fade);
    const win = small, from = win.getOpacity(), t0 = Date.now();
    fade = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / FADE_MS);
      if (win.isDestroyed()) { clearInterval(fade); resolve(); return; }
      win.setOpacity(from + (to - from) * k);
      if (k === 1) { clearInterval(fade); resolve(); }
    }, 16);
  });
  let sizing = Promise.resolve();
  const setSize = (id) => (sizing = sizing.then(async () => {
    const win = small;
    if (!alive() || !isSize(id) || id === size) return;
    const seen = win.isVisible();
    if (seen) await fadeTo(0);
    if (!alive() || small !== win) return;
    const shows = smallVisible(win.getBounds(), glass), display = screen.getDisplayMatching(shows);
    size = id;
    save({ size });
    remember(display, smallResized(shows, size, display.workArea));
    place(display);
    const drawn = new Promise((r) => { drawnAgain = r; setTimeout(r, 400); });
    tellShape();
    await drawn;
    if (seen && alive() && small === win) await fadeTo(1);
  }).catch(() => {}));

  // The lyrics stand in the Card and the Square. Compact has no room for them: there they open the Card.
  const lyricsOn = () => keep().lyrics && size !== 'compact';
  const toggleLyrics = () => {
    if (!alive()) return;
    save({ lyrics: !lyricsOn() });
    if (size === 'compact') setSize('card'); else tellShape();
  };

  // Back to the full window, which was only hidden: it draws first, and then takes this one's place.
  let closing = null; // (a second ask waits for the same one)
  const close = () => (small ? (closing ??= goBack().finally(() => { closing = null; })) : Promise.resolve());
  // (`quietly`: another window takes over, and the big one stays hidden)
  const leave = () => { if (small) goBack(true); };
  const goBack = async (quietly = false) => {
    const win = small, main = getMain();
    const quitting = isQuitting() || quietly;
    if (quietly && main && !main.isDestroyed()) main.webContents.send('small:open', false);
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
  // `at`: the big window was made this small (its bounds): the player takes its place there, and the
  // big one gets its bounds `before` back, out of sight.
  const open = ({ size: wanted, glass: see = GLASS, prefs, at, before, display: on, lyrics } = {}) => new Promise((resolve) => {
    const main = getMain();
    if (!main || main.isDestroyed()) { resolve(null); return; }
    if (small) { reveal(); resolve(small); return; }
    if (main.isFullScreen()) {
      main.once('leave-full-screen', () => setTimeout(() => open({ size: wanted, glass: see, prefs }).then(resolve), 100));
      main.setFullScreen(false);
      return;
    }
    size = isSize(wanted) ? wanted : keep().size;
    if (size !== keep().size) save({ size });
    if (lyrics) save({ lyrics: true });
    glass = see;
    const display = on ?? screen.getDisplayMatching(main.getBounds());
    if (at) remember(display, smallResized(at, size, display.workArea));
    const win = new BrowserWindow({
      ...smallBounds(size, display.workArea, keep().places[display.id]?.[size], glass),
      enableLargerThanScreen: true, // or macOS moves it in by its shadow's width at the screen's edge
      frame: false, resizable: false, maximizable: false, fullscreenable: false, acceptFirstMouse: true, show: false, title: 'Sonus',
      transparent: glass, hasShadow: !glass, backgroundColor: glass ? '#00000000' : BACK,
      webPreferences: { ...webPreferences, ...prefs },
    });
    small = win;
    win.setAlwaysOnTop(keep().onTop, 'floating');
    load(win, { small: size, look: look(), ...(keep().lyrics ? { lyrics: '1' } : {}), ...(glass ? { glass: '1' } : {}) });
    main.webContents.setBackgroundThrottling(false);
    main.webContents.send('small:open', true);
    // Shown when its page has the song and its cover ('small:ready'), never empty.
    const late = setTimeout(() => showNow?.(), SHOW_LATEST_MS);
    showNow = () => {
      clearTimeout(late);
      showNow = null;
      if (small !== win || win.isDestroyed()) { resolve(null); return; }
      win.show();
      if (!main.isDestroyed()) { main.hide(); if (before) main.setBounds(before, false); }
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
  ipcMain.on('small:ready', (event) => { if (mine(event)) { showNow?.(); drawnAgain?.(); } });
  ipcMain.on('small:command', (event, cmd, value) => { if (mine(event)) toPlayer(cmd, value); });
  ipcMain.on('small:window', (event, what) => {
    if (!mine(event)) return;
    if (what === 'full') close();
    else if (what === 'hide') hide();
    else if (what === 'minimize') small.minimize();
    else if (what === 'lyrics') toggleLyrics();
  });
  const menu = () => Menu.buildFromTemplate(smallMenuTemplate({
    size, look: look(), looks: SMALL_LOOKS[size], setSize, setLook, lyrics: lyricsOn(), toggleLyrics, dock: toDock, song: told.song, onTop: keep().onTop, command: toPlayer, setOnTop, full: close, hide,
  }));
  ipcMain.on('small:menu', (event) => { if (mine(event)) menu().popup({ window: small }); });

  return {
    open, close, leave, hide, reveal, settle, refit, setOnTop, setSize, setLook, toggleLyrics, menu,
    window: () => small,
    isOpen: () => !!small,
    size: () => (small ? size : null), // for the session: what to open next time
  };
}
