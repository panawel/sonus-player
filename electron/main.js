import v8 from 'v8';
import vm from 'vm';
import { app, BrowserWindow, ipcMain, dialog, Menu, shell, nativeTheme, clipboard, ClipboardItem, nativeImage, protocol, screen } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs/promises';
import fsSync from 'fs';
import { sanitizeSession, launchPlan } from './session.mjs';
import crypto from 'crypto';
import * as mm from 'music-metadata';
import windowStateKeeper from 'electron-window-state';
import { normalizePicture, pictureToDataUrl } from './artwork.mjs';
import { createTagWriter, readTagFields } from './tagWriter.mjs';
import { plainWords, readLyrics } from './lyrics.mjs';
import { createIndexStore, diffPaths, LYRICS_READ } from './indexStore.mjs';
import { createLibraryStore } from './libraryStore.mjs';
import { createKeptFiles } from './keptFiles.mjs';
import { sortByFileName, expandOpenedPaths } from './launchFiles.mjs';
import { execFile } from 'child_process';
import { installFinderServices } from './finderServices.mjs';
import { readClipboardImage, writeClipboardImage } from './clipboardImage.mjs';
import { expandToFiles } from './folderScan.mjs';
import { createAddMusic } from './addMusic.mjs';
import { createTagBatch } from './tagBatch.mjs';
import { createPointerTracker } from './pointerTracker.mjs';
import { createMotionTracker } from './pointerMotion.mjs';
import { fileMenuTemplate, controlsMenuTemplate, viewMenuTemplate, searchEverythingItem, applyMenuState } from './appMenu.mjs';
import { createSmallPlayer } from './smallPlayer.mjs';
import { createDockPlayer } from './dockPlayer.mjs';
import { inside } from './dockPlace.mjs';
import { smallMenuTemplate } from './smallMenu.mjs';
import { modeBounds, stripBounds, stripDropBounds, stripBoundsAt, clampStripPosition, shrunkTo, SHRINK_HEIGHT, MINI_MIN_HEIGHT, STRIP_RESIZE_MIN_HEIGHT } from './windowModes.mjs';
import { createEditorLink, EDITOR_WINDOW } from './tagEditorLink.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Smoke-test mode (used by scripts/smoke.mjs): isolated userData so automated
// runs never touch the real library/index, and the built renderer is loaded
// instead of the dev server.
const SMOKE = process.argv.includes('--smoke');
if (SMOKE) {
  // A smoke window that is covered or the display idle gets throttled by
  // Chromium/macOS (timers and requestAnimationFrame slow to a crawl), which
  // looked like random failures and 10+ minute stalls on an idle Mac. The suite
  // measures the app, not the OS's power management, so smoke windows opt out;
  // normal runs are untouched.
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.setPath('userData', path.join(app.getPath('temp'), `sonus-smoke-${process.pid}`));
}

// Lets tidyMemory (below) ask for a cleaning, here and in the pages.
app.commandLine.appendSwitch('js-flags', '--expose-gc');
v8.setFlagsFromString('--expose-gc');
const cleanHere = vm.runInNewContext('gc');

// Measuring mode (scripts/measure-speed.mjs starts it, electron/perfTest.mjs measures): a throwaway
// profile with a made-up library, and otherwise the app as users have it (throttling included).
const PERF = process.argv.find((a) => a.startsWith('--perf='))?.slice('--perf='.length) ?? null;
// --look=new: measure or smoke-test the new design (src/look.js), whatever the saved choice is.
const LOOK = process.argv.find((a) => a.startsWith('--look='))?.slice('--look='.length);
// Chromium lets the graphics process keep up to 256 MB of old drawing (on any machine with 4 GB or more),
// three times over, for as long as something moves. Its setting for small machines makes that 48 MB. Only the
// graphics process is started with it (taken back in whenReady): in a page it would also lower the quality.
const SMALL_CACHE = !process.argv.includes('--perf-without=smallCache');
if (SMALL_CACHE) app.commandLine.appendSwitch('enable-low-end-device-mode');
if (process.argv.includes('--perf-without=thirdBuffer')) app.commandLine.appendSwitch('double-buffer-compositing');
// The window behind the page. The old design is see-through glass. The new one covers all of it with
// its own picture, so it gets a plain, solid window: under a see-through one macOS works out the
// shadow and the blur again for every frame, which was half of the graphics use (25% against 14% on
// an M3 Pro). Only a new window can be made solid, so the look is kept in a file of its own for the
// next launch (the page's own copy, src/look.js, can't be read this early). Switching looks while
// running takes the glass away or gives it back, which is right to look at and costs a little more.
const NEW_LOOK_BACK = '#0b0c10'; // as .nx in src/next/next.css: shows at the edge while resizing
// Where its close, minimize and zoom buttons stand: as far in from the corner of the sidebar as that corner is
// round, so they are inside the panel, not across its edge. --nx-lights in tokens.css keeps the rest clear of them.
const NEW_LOOK_BUTTONS = { x: 27, y: 27 };
const lookPath = () => path.join(app.getPath('userData'), 'look.txt');
const savedLook = () => { if (LOOK) return LOOK; try { return fsSync.readFileSync(lookPath(), 'utf8').trim(); } catch { return 'classic'; } };
let windowGlass = true;
function setWindowGlass(on) {
  if (windowGlass === on || !mainWindow) return;
  windowGlass = on;
  mainWindow.setVibrancy(on ? 'under-window' : null);
  mainWindow.setBackgroundColor(on ? '#00000000' : NEW_LOOK_BACK);
}
let lookNow = null;
const isNewLook = () => (lookNow ?? savedLook()) === 'new';
function windowLook(look) { // what the page is wearing (menu:set-state)
  setWindowGlass(look !== 'new');
  if (look === lookNow) return;
  lookNow = look;
  mainWindow?.setWindowButtonPosition?.(look === 'new' ? NEW_LOOK_BUTTONS : null);
  fs.writeFile(lookPath(), look).catch(() => {});
}
if (PERF) {
  const profile = process.argv.find((a) => a.startsWith('--perf-profile='))?.slice('--perf-profile='.length);
  if (!profile) { console.error('--perf needs --perf-profile=<a throwaway folder>'); process.exit(2); }
  app.setPath('userData', profile);
}
let perfStarted = false;

// The dev app (npm run dev) keeps its own data, in "Sonus Dev": it used to share the built app's
// folder, so whichever of the two quit last decided the other's window size and session. Its first
// launch starts from a copy of the built app's library, index, covers and session, so it isn't
// empty. A --user-data-dir on the command line (the throwaway e2e profile) still wins.
const DEV_DATA_FILES = ['library.json', 'library-index.json', 'play-stats.json', 'favourites.json', 'sets.json', 'up-next.json', 'lists-played.json', 'play-history.jsonl', 'session.json', 'strip-state.json', 'small-player.json', 'window-state.json', 'thumbs', 'Local Storage'];
if (!app.isPackaged && !SMOKE && !PERF && !app.commandLine.hasSwitch('user-data-dir')) {
  const realDir = path.join(app.getPath('appData'), 'Sonus');
  const devDir = path.join(app.getPath('appData'), 'Sonus Dev');
  if (!fsSync.existsSync(devDir) && fsSync.existsSync(realDir)) {
    try {
      fsSync.mkdirSync(devDir, { recursive: true });
      for (const name of DEV_DATA_FILES) {
        const from = path.join(realDir, name);
        if (fsSync.existsSync(from)) fsSync.cpSync(from, path.join(devDir, name), { recursive: true });
      }
    } catch (err) { console.error('Could not copy the app data for the dev app:', err); }
  }
  app.setPath('userData', devDir);
}

// Saves, loads and backs up library.json (libraryStore.mjs: why it is careful). Created on first
// use, once userData is final.
let libraryStore = null;
const getLibraryStore = () => (libraryStore ??= createLibraryStore({ filePath: path.join(app.getPath('userData'), 'library.json') }));

// Favourites, Sets, Up next and the lists played lately (keptFiles.mjs). The page owns them, like the
// library: read with it, and sent back whole when they change ('kept:save', and 'kept:save-sync' as
// the window closes).
let keptFiles = null;
const getKeptFiles = () => (keptFiles ??= createKeptFiles({ dir: app.getPath('userData') }));
ipcMain.on('kept:save', (event, name, state) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return;
  getKeptFiles().save(name, state).catch(err => console.error(`Failed to save ${name}:`, err));
});
ipcMain.on('kept:save-sync', (event, name, state) => {
  if (mainWindow && event.sender === mainWindow.webContents) {
    try { getKeptFiles().saveSync(name, state); } catch (err) { console.error(`Failed to save ${name}:`, err); }
  }
  event.returnValue = true;
});

// The session (session.mjs): how the app was when it quit, beyond the library list. The renderer
// sends its part ('session:save', and 'session:save-sync' as the window closes); main adds whether
// the strip was open, and writes the two together. Read synchronously: it's small, and launch
// needs it before the main window exists (to keep it hidden when the strip comes back instead).
const sessionPath = () => path.join(app.getPath('userData'), 'session.json');
function readSessionSync() {
  try { return sanitizeSession(JSON.parse(fsSync.readFileSync(sessionPath(), 'utf8'))); } catch { return sanitizeSession(null); }
}
let rendererSession = null; // the renderer's last report (until then, what was on disk)
let sessionStripOpen = false;
let sessionSmall = null; // the small player's size, if it was open
const sessionToWrite = () => JSON.stringify({ ...(rendererSession || {}), stripOpen: sessionStripOpen, smallPlayer: sessionSmall });
function writeSessionSync() {
  try { fsSync.writeFileSync(sessionPath(), sessionToWrite()); } catch (err) { console.error('Failed to save the session:', err); }
}
ipcMain.on('session:save', (event, state) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || !state || typeof state !== 'object') return;
  rendererSession = state;
  fs.writeFile(sessionPath(), sessionToWrite()).catch(err => console.error('Failed to save the session:', err));
});
// The window is closing (quit): written before this returns, so nothing is lost to the exit.
ipcMain.on('session:save-sync', (event, state) => {
  if (mainWindow && event.sender === mainWindow.webContents && state && typeof state === 'object') {
    rendererSession = state;
    writeSessionSync();
  }
  event.returnValue = true;
});
const thumbsDir = () => path.join(app.getPath('userData'), 'thumbs');

// Metadata index (parsed tags per file, keyed by path+mtime) + play stats.
// Created lazily so app.getPath('userData') reflects any smoke-mode override.
let store = null;
let storeLoadPromise = null;
function getStore() {
  if (!store) {
    store = createIndexStore({
      indexPath: path.join(app.getPath('userData'), 'library-index.json'),
      statsPath: path.join(app.getPath('userData'), 'play-stats.json'),
      historyPath: path.join(app.getPath('userData'), 'play-history.jsonl'),
    });
  }
  return store;
}

// The index load is kicked off at startup but deliberately *not* awaited before
// the window is created — nothing on screen depends on it, so reading and
// parsing library-index.json overlaps with window creation and renderer load
// instead of delaying them.
//
// Every code path that actually reads the store must await this first. Skipping
// one is not a subtle bug: an unloaded store reports every path as unknown, so
// library:load would serve placeholders for the entire library and kick off a
// full background reindex of files that were already indexed.
function ensureStoreLoaded() {
  // First, any song whose tags were being saved when the app last died is put right: everything
  // that reads songs waits for this.
  if (!storeLoadPromise) {
    getTagBatch().clear().catch(() => {});
    storeLoadPromise = getTagWriter().recover()
      .catch((err) => console.error('Could not check for cut-off saves:', err))
      .then(() => getStore().load());
  }
  return storeLoadPromise;
}

let tagWriter = null;
function getTagWriter() {
  tagWriter ??= createTagWriter({ safetyDir: path.join(app.getPath('userData'), 'song-safety-copies') });
  return tagWriter;
}

// One change for many songs (Care); what its undo needs is kept until the next launch.
let tagBatch = null;
function getTagBatch() {
  tagBatch ??= createTagBatch({
    writer: getTagWriter(), saved: syncIndexAfterTagWrite, dir: path.join(app.getPath('userData'), 'tag-undo'),
    send: (message) => sendToRenderer('tags:batch', message),
  });
  return tagBatch;
}

let mainWindow = null;
let forceQuit = false;
let storeFlushed = false;

// ── File-open batching ───────────────────────────────────────────────────────
// macOS fires a separate 'open-file' event per file for a multi-file Finder
// selection (both at cold launch and while already running). A "batch" opens on
// the first event and settles OPEN_FILE_SETTLE_MS after the last one, so both
// consumers - library:load on a cold launch, flushOpenFiles on a warm one -
// always see the whole selection instead of a partial one.
const OPEN_FILE_SETTLE_MS = 100;
let pendingOpenFilePaths = [];
let openFileFlushTimer = null;
let batchSettled = null;         // resolves once the current batch stops growing
let resolveBatchSettled = null;
let batchActionPromise = null;   // Services flag, read (and deleted) once per batch
// A pending batch belongs to library:load until the renderer has been served
// its starting library - a file-open launch plays its files over that library, so
// flushing them first would put the saved song on the player in between.
// Without this the did-finish-load flush below steals the batch while
// library:load is still waiting for it to settle.
let libraryLoadServed = false;
// mainWindow exists as soon as createWindow() runs, well before the page
// (and the renderer's IPC listener) has actually loaded - webContents.send()
// does not queue/retry, so sending before did-finish-load silently drops the
// message. Gate flushing on the page truly being ready, not just the window
// object existing.
let rendererReady = false;

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed() && rendererReady) {
    mainWindow.webContents.send(channel, payload);
  }
}

// The Finder Services (see ensureFinderServicesInstalled below) write this flag
// file immediately before calling `open -a Sonus`, naming the action they want.
// It exists because `open -a` can only carry file paths through the open-file
// Apple Event — there's no channel for "and queue these rather than replacing
// the library". Consumed (deleted) on every check so a stale flag can never
// leak into a later, unrelated double-click/Open With, and age-limited for the
// same reason.
const SERVICE_ACTION_FLAG = 'service-action.flag';
// Written by the pre-2.0 "Add to Queue" bundle. Still honoured because the
// installer can only update that bundle at launch: a user who triggers the old
// Service *before* ever launching the new build would otherwise fall through to
// the file-open path and have the files play at once. Safe to delete once every
// install has launched at least once.
const LEGACY_ADD_TO_QUEUE_FLAG = 'service-add-to-queue.flag';
const SERVICE_ACTIONS = new Set(['add-to-queue', 'play-next']);
const SERVICE_FLAG_MAX_AGE_MS = 5000; // generous for launch/wake, tight enough to not leak

async function readServiceActionFlag(fileName, forcedAction = null) {
  const flagPath = path.join(app.getPath('userData'), fileName);
  try {
    const [stat, raw] = await Promise.all([fs.stat(flagPath), fs.readFile(flagPath, 'utf-8')]);
    await fs.unlink(flagPath);
    if (Date.now() - stat.mtimeMs >= SERVICE_FLAG_MAX_AGE_MS) return null;
    const action = forcedAction ?? raw.trim();
    return SERVICE_ACTIONS.has(action) ? action : null;
  } catch {
    return null;
  }
}

// Both flags are always consumed, so a stale legacy file can't survive to fire
// on some later open; the modern one wins if somehow both are present.
async function consumeServiceAction() {
  const [modern, legacy] = await Promise.all([
    readServiceActionFlag(SERVICE_ACTION_FLAG),
    readServiceActionFlag(LEGACY_ADD_TO_QUEUE_FLAG, 'add-to-queue'),
  ]);
  return modern ?? legacy;
}

// Opened lazily on first await rather than when the batch opens: 'open-file'
// can fire before app.whenReady(), and this touches app.getPath('userData').
function getBatchAction() {
  if (!batchActionPromise) batchActionPromise = consumeServiceAction();
  return batchActionPromise;
}

function beginOpenFileBatch() {
  if (pendingOpenFilePaths.length > 0) return; // a batch is already collecting
  batchActionPromise = null;                   // fresh flag read for this batch
  batchSettled = new Promise(resolve => { resolveBatchSettled = resolve; });
}

function queueOpenFilePath(filePath) {
  beginOpenFileBatch();
  pendingOpenFilePaths.push(filePath);
  clearTimeout(openFileFlushTimer);
  openFileFlushTimer = setTimeout(() => {
    resolveBatchSettled?.();
    flushOpenFiles();
  }, OPEN_FILE_SETTLE_MS);
}

// Capped, because a batch that somehow never settles must not hang the launch.
async function waitForBatchSettle() {
  if (!batchSettled) return;
  await Promise.race([batchSettled, new Promise(resolve => setTimeout(resolve, 500))]);
}

// Bring the window back for an OS-initiated open. `activate` covers the
// dock-click case but is not guaranteed to fire here, and a file opened into a
// hidden window with nothing shown would look like nothing happened.
function revealWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (smallPlayer.reveal()) return; // (as with the strip, below: it is the player now)
  // Strip mode: the strip IS the player (the hidden main window only plays the music), so an
  // opened song shows there. Showing the main window too put two players on screen at once.
  if (stripWindow && !stripWindow.isDestroyed()) {
    if (!stripWindow.isVisible()) stripWindow.showInactive();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

// Diagnostics only: --smoke asserts a cold launch never reaches the flush,
// i.e. that library:load really does win the batch before the renderer is ready.
let openFileFlushCount = 0;

function flushOpenFiles() {
  if (!mainWindow || !rendererReady || pendingOpenFilePaths.length === 0) return;
  if (!libraryLoadServed) return; // library:load gets first claim - see above
  openFileFlushCount++;
  const batch = sortByFileName(pendingOpenFilePaths);
  pendingOpenFilePaths = [];
  // A Finder Service can hand us folders (right-click a folder > Sonus - ...):
  // they become the songs inside, in order, before anything is parsed.
  (async () => {
    const paths = await expandOpenedPaths(batch);
    const [tracks, action] = await Promise.all([parseFilePaths(paths), getBatchAction()]);
    return { paths, tracks, action };
  })().then(({ paths, tracks, action }) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    revealWindow();
    if (action) {
      // Services queue silently — the renderer never changes what's playing.
      mainWindow.webContents.send('service-action', { action, tracks });
    } else {
      // Double-click / Open With: the renderer plays them, and its library stays as it is.
      // failedCount lets it tell "nothing to do" apart from "every file we were handed was
      // unreadable", which it says.
      mainWindow.webContents.send('open-external-file', {
        tracks,
        failedCount: tracks.length > 0 ? 0 : paths.length,
      });
    }
  });
}

// Consume the pending batch when this launch was triggered by a file open.
// Returns the settled, sorted paths, or null when this isn't a file-open launch
// — a Services invocation deliberately falls through to the saved session and
// leaves its batch for flushOpenFiles.
async function takeFileOpenLaunch() {
  if (pendingOpenFilePaths.length === 0) return null;
  await waitForBatchSettle();
  if (pendingOpenFilePaths.length === 0) return null; // flushed while we waited
  if (await getBatchAction()) return null;
  const paths = sortByFileName(pendingOpenFilePaths);
  pendingOpenFilePaths = [];
  clearTimeout(openFileFlushTimer);
  return paths;
}

// Test seam: seeds a batch exactly as a pre-ready cold launch would - already
// settled, and with no flush scheduled (a real cold launch's flush no-ops
// because the renderer isn't ready yet). Force-restarts the batch rather than
// joining an open one, so a case that deliberately leaves its batch unconsumed
// (a Services launch) can't leak into the next. Only reachable from --smoke.
function seedOpenFileBatch(paths) {
  clearTimeout(openFileFlushTimer);
  pendingOpenFilePaths = [];
  batchActionPromise = null;
  batchSettled = new Promise(resolve => { resolveBatchSettled = resolve; });
  pendingOpenFilePaths.push(...paths);
  resolveBatchSettled();
}

app.setName('Sonus');
nativeTheme.themeSource = 'dark';

// The sonus-thumb:// scheme serves cached album-art thumbnails from userData.
// Must be registered before app ready.
protocol.registerSchemesAsPrivileged([
  // corsEnabled puts the scheme in Chromium's fetchable set — without it,
  // renderer fetch()/XHR of thumbnails is refused outright ("Cross origin
  // requests are only supported for protocol schemes: …") regardless of the
  // ACAO header the handler sends. <img> would work either way, but
  // fast-average-color and cache priming go through fetch.
  { scheme: 'sonus-thumb', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

app.on('before-quit', (event) => {
  // Remembered first, while the strip still exists: quitting closes it before the main window,
  // so by the time the main window's close handler runs it would always read "no strip".
  if (!forceQuit && (stripWindow || smallPlayer.isOpen())) {
    sessionStripOpen = !!stripWindow;
    sessionSmall = smallPlayer.size();
    writeSessionSync();
  }
  forceQuit = true;
  // Let a tag save finish, and flush any debounced index/stats writes, before the process dies.
  if (!storeFlushed && store) {
    event.preventDefault();
    storeFlushed = true;
    tagBatch?.stop();
    getTagWriter().idle().then(() => store.flush()).finally(() => app.quit());
  }
});

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  queueOpenFilePath(filePath);
});

let smokeStarted = false;
function createWindow() {
  rendererReady = false;
  libraryLoadServed = false;
  const savedSession = readSessionSync();
  rendererSession = { ...savedSession };
  delete rendererSession.stripOpen;
  delete rendererSession.smallPlayer;
  // Quit from the strip: it comes back, and the main window stays hidden behind it (it still
  // loads and plays: the strip is only a remote for it).
  const plan = launchPlan(savedSession, { smoke: SMOKE, look: savedLook() });
  let reopenStrip = plan.openStrip;
  let reopenSmall = plan.openSmall; // (the same for the new design's small player)
  const mainWindowState = windowStateKeeper({
    defaultWidth: 1000,
    defaultHeight: 700
  });

  windowGlass = savedLook() !== 'new';
  mainWindow = new BrowserWindow({
    x: mainWindowState.x,
    y: mainWindowState.y,
    width: mainWindowState.width,
    // Never open shorter than the mini player's own minimum: a window saved shorter than that
    // (it was being shrunk into the strip) would open as a lifeless strip preview.
    height: Math.max(mainWindowState.height, MINI_MIN_HEIGHT),
    minWidth: 380,
    // 180 (MINI_MIN_HEIGHT) is the shortest the mini player (MiniPlayer.jsx, shown below
    // MINI_LAYOUT_HEIGHT_BREAKPOINT in trackUtils.js) fits its content in. The window may go
    // shorter, to STRIP_RESIZE_MIN_HEIGHT: below 180 the page previews the strip, and letting go
    // there turns it into Strip mode (the 'resized' handler below).
    // Everything between that and the old 600 floor is mini or a layout that
    // used to be unreachable — see docs/ARCHITECTURE.md's "Mini player".
    minHeight: STRIP_RESIZE_MIN_HEIGHT,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false, // allow file:// access for audio tags
      backgroundThrottling: !SMOKE // see the SMOKE switches at the top
    },
    vibrancy: windowGlass ? 'under-window' : undefined,
    visualEffectState: 'active',
    titleBarStyle: 'hiddenInset',
    ...(windowGlass ? null : { trafficLightPosition: NEW_LOOK_BUTTONS }),
    transparent: windowGlass,
    backgroundColor: windowGlass ? '#00000000' : NEW_LOOK_BACK,
    show: !reopenStrip && !reopenSmall,
  });

  if (app.isPackaged || SMOKE || PERF) {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'), { query: { ...(SMOKE || PERF ? { test: '1' } : {}), ...(LOOK ? { look: LOOK } : {}) } });
  } else {
    mainWindow.loadURL('http://localhost:5173');
  }

  // A reload (View > Reload) is a new page that will ask for its library again: files opened meanwhile
  // wait for that. (Its screens load after did-finish-load: a batch sent then reached nobody.)
  mainWindow.webContents.on('did-navigate', () => { rendererReady = false; libraryLoadServed = false; });
  mainWindow.webContents.on('did-finish-load', () => {
    rendererReady = true;
    // A reload forgets everything: tell the page again whether the strip is up.
    mainWindow.webContents.send('window:strip-mode', !!stripWindow);
    if (reopenStrip) {
      reopenStrip = false;
      enterStripMode();
    }
    if (reopenSmall) {
      smallPlayer.open({ size: reopenSmall });
      reopenSmall = null;
    }
    // No longer clears the settle timer: that timer is what resolves the batch
    // for library:load, and flushOpenFiles is idempotent on an empty batch.
    flushOpenFiles();
    // Safety net - if the renderer never asks for its library (broken preload,
    // load failure), a pending batch must not be stranded forever.
    setTimeout(() => { libraryLoadServed = true; flushOpenFiles(); }, 3000);
    // (once: the session section reloads the page to restore from what it saved)
    if (PERF && !perfStarted) {
      perfStarted = true;
      const startedAt = Number(process.argv.find((a) => a.startsWith('--perf-started='))?.split('=')[1]) || Date.now();
      import('./perfTest.mjs')
        .then(m => m.runPerf({ mode: PERF, mainWindow, setWindowGlass, startedAt, enterStripMode, getStripWindow: () => stripWindow, smallPlayer }))
        .catch(err => { console.log('PERF_RESULT:' + JSON.stringify({ error: String(err) })); app.exit(1); });
    }
    if (SMOKE && !smokeStarted) {
      smokeStarted = true;
      import('./smokeTest.mjs')
        .then(m => m.runSmoke({
          mainWindow, parseFilePaths, getStore, loadLibraryState, seedOpenFileBatch,
          getOpenFileFlushCount: () => openFileFlushCount,
          openTagEditor: createTagEditorWindow,
          getTagEditorWindow: () => tagEditorWindow,
          getStripWindow: () => stripWindow,
          smallPlayer, dockMenu,
          prepareMainForQuit: () => prepareMainForQuit(mainWindowState),
          readSession: () => readSessionSync(),
        }))
        .catch(err => { console.log('SMOKE_RESULT:' + JSON.stringify({ ok: false, failures: [String(err)] })); app.exit(1); });
    }
  });

  mainWindowState.manage(mainWindow);

  // Shrinking the mini player below its minimum turns it into the strip, where the window was
  // ('resized' comes once, when the user lets go; a window dragged back up before that stays).
  // The new design's window turns into its small player instead (shrunkTo), and is given back the size
  // it had before.
  let before = null;
  mainWindow.on('will-resize', () => { before ??= mainWindow.getBounds(); });
  mainWindow.on('resized', () => {
    const was = before ?? mainWindow.getBounds();
    before = null;
    if (stripWindow || smallPlayer.isOpen() || mainWindow.isFullScreen()) return;
    if (isNewLook()) {
      const size = shrunkTo(...mainWindow.getContentSize());
      if (size) smallPlayer.open({ size, at: mainWindow.getBounds(), before: was.height > SHRINK_HEIGHT ? was : { ...was, height: 700 } });
      return;
    }
    if (mainWindow.getContentSize()[1] < MINI_MIN_HEIGHT) enterStripMode({ at: mainWindow.getBounds() });
  });

  mainWindow.on('close', (event) => {
    // Quitting from Strip mode: the main window is hidden at whatever size it had, which after
    // shrinking the mini player into the strip is below the mini player's minimum. Put it back
    // first, so that is what is remembered and reopened.
    if (forceQuit || process.platform !== 'darwin') prepareMainForQuit(mainWindowState);
    if (process.platform === 'darwin' && !forceQuit) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

// Tag Editor: a singleton, independent window (not tied to mainWindow's
// hide/show lifecycle, and not intercepted on close — closing it just
// discards any unsaved edits, matching the old inline behavior). Reusing the
// same Vite bundle via a ?editor=1 query flag (see main.jsx), same pattern as
// the ?test=1 smoke-test gate above.
let tagEditorWindow = null;
let tagEditorReady = false;
let pendingTagEditorTrack = null;
let tagEditorLook = null; // the look it was opened in: each has its own page and kind of window
// The new design's editor: unsaved changes, and the song it checks lyrics with (tagEditorLink.mjs).
const editorLink = createEditorLink({
  ipcMain,
  editor: () => (tagEditorWindow?.isDestroyed() ? null : tagEditorWindow),
  main: () => (mainWindow?.isDestroyed() ? null : mainWindow),
  isQuitting: () => forceQuit,
  onReady: () => {
    tagEditorReady = true;
    if (pendingTagEditorTrack) { sendToTagEditor(pendingTagEditorTrack); pendingTagEditorTrack = null; }
  },
  show: (win) => { if (!win.isVisible()) { centerInWorkArea(win); win.show(); } },
});

function sendToTagEditor(track) {
  if (tagEditorWindow && !tagEditorWindow.isDestroyed() && tagEditorReady) {
    tagEditorWindow.webContents.send('tag-editor:load', track);
  } else {
    pendingTagEditorTrack = track;
  }
}

function createTagEditorWindow(track) {
  const look = isNewLook() ? 'new' : 'classic';
  if (tagEditorWindow && !tagEditorWindow.isDestroyed() && tagEditorLook === look) {
    tagEditorWindow.focus();
    sendToTagEditor(track);
    return;
  }
  tagEditorWindow?.destroy(); // (left open from the other look)

  tagEditorReady = false;
  tagEditorLook = look;
  tagEditorWindow = new BrowserWindow({
    width: 960,
    height: 720, // fallback only, until the renderer's first resizeTagEditor message fits it to content
    resizable: false,
    show: false, // stays hidden until sized to content, so it never flashes at the fallback height
    title: 'Edit Tags',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false // Search Online does cross-origin fetch(), same rationale as mainWindow
    },
    titleBarStyle: 'hiddenInset',
    ...(look === 'new'
      ? { ...EDITOR_WINDOW, backgroundColor: NEW_LOOK_BACK, trafficLightPosition: NEW_LOOK_BUTTONS }
      : { vibrancy: 'under-window', visualEffectState: 'active', transparent: true, backgroundColor: '#00000000' }),
  });
  const opened = tagEditorWindow;
  editorLink.opened(opened);

  pendingTagEditorTrack = track;

  // `|| SMOKE` mirrors mainWindow's branch above. Without it, smoke mode would
  // point this window at a dev server that isn't running and load nothing.
  if (app.isPackaged || SMOKE) {
    // `test: '1'` exposes window.__sonusTagEditorTest so the smoke suite can
    // drive the Search Online popup without calling iTunes/MusicBrainz.
    tagEditorWindow.loadFile(path.join(__dirname, '../dist/index.html'), {
      query: { editor: '1', look, ...(SMOKE ? { test: '1' } : {}) },
    });
  } else {
    tagEditorWindow.loadURL(`http://localhost:5173?editor=1&look=${look}`);
  }

  // (the new one's page is loaded after this moment: it says itself when it can take a song)
  tagEditorWindow.webContents.on('did-finish-load', () => {
    if (look === 'new') { setTimeout(() => { if (!opened.isDestroyed() && !opened.isVisible()) opened.show(); }, 3000); return; }
    tagEditorReady = true;
    if (pendingTagEditorTrack) {
      sendToTagEditor(pendingTagEditorTrack);
      pendingTagEditorTrack = null;
    }
    // Safety net: if resizeTagEditor never arrives (shouldn't happen), don't
    // leave the window hidden forever.
    setTimeout(() => {
      if (tagEditorWindow && !tagEditorWindow.isDestroyed() && !tagEditorWindow.isVisible()) {
        tagEditorWindow.show();
      }
    }, 1500);
  });

  tagEditorWindow.on('closed', () => {
    if (tagEditorWindow !== opened) return; // (another has taken its place)
    tagEditorWindow = null;
    tagEditorReady = false;
    // Next open is a fresh window and must centre again.
    tagEditorCenteredHeight = null;
  });
}

const TAG_EDITOR_WIDTH = 960;
const TAG_EDITOR_STRIP_HEIGHT = 42; // must match the drag strip in TagEditorWindow.jsx's root
// Re-centre only when the fitted height moves by more than this, so a window
// the user has deliberately dragged somewhere isn't yanked back to the middle
// every time another track is loaded into it.
const TAG_EDITOR_RECENTER_DELTA = 100;
// Height at which the window was last centred (null = not centred yet).
let tagEditorCenteredHeight = null;

// Deliberately NOT BrowserWindow.center(): measured against a 1728x1020 work
// area it placed a 857px-tall window at y=74 rather than the work-area centre
// of y=114, i.e. ~40px high. Centring on the work area explicitly is
// deterministic and is what the smoke suite asserts.
function centerInWorkArea(win) {
  const b = win.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  win.setPosition(
    Math.round(wa.x + (wa.width - b.width) / 2),
    Math.round(wa.y + (wa.height - b.height) / 2)
  );
}

// A resize pins the top-left corner, so growth can push the bottom off-screen.
// Nudge the window back inside its display's work area without re-centring it.
function keepWindowOnScreen(win) {
  const b = win.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  const x = Math.max(wa.x, Math.min(b.x, wa.x + wa.width - b.width));
  const y = Math.max(wa.y, Math.min(b.y, wa.y + wa.height - b.height));
  if (x !== b.x || y !== b.y) win.setPosition(Math.round(x), Math.round(y));
}

ipcMain.on('tag-editor:resize', (event, contentHeight) => {
  if (!tagEditorWindow || tagEditorWindow.isDestroyed() || event.sender !== tagEditorWindow.webContents) return;
  const display = screen.getDisplayMatching(tagEditorWindow.getBounds());
  const maxHeight = display.workAreaSize.height - 80; // leave room for menu bar/dock
  const targetHeight = Math.max(500, Math.min(Math.round(contentHeight) + TAG_EDITOR_STRIP_HEIGHT, maxHeight));

  // setContentSize keeps the top-left corner fixed, so the window only ever
  // grows downward (or shrinks upward) - its centre drifts by half the height
  // change. Left alone, a tall form lands visibly low and a short one high.
  const firstShow = !tagEditorWindow.isVisible();
  const recenter = firstShow
    || tagEditorCenteredHeight === null
    || Math.abs(targetHeight - tagEditorCenteredHeight) > TAG_EDITOR_RECENTER_DELTA;

  // Don't animate a resize we're about to reposition - the two would fight.
  tagEditorWindow.setContentSize(TAG_EDITOR_WIDTH, targetHeight, !recenter);

  if (recenter) {
    centerInWorkArea(tagEditorWindow);
    tagEditorCenteredHeight = targetHeight;
  } else {
    keepWindowOnScreen(tagEditorWindow);
  }
  if (!tagEditorWindow.isVisible()) tagEditorWindow.show();
});

// File > Add Music / Controls items are messages to the renderer (preload's
// onMenuCommand): the player's own handlers run them. They always address the
// main window, even when the Tag Editor window is the one with focus.
function sendMenuCommand(command) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  // In strip mode, or with the small player, the controls work there; only what needs the app comes back.
  const needsApp = ['add-music', 'go-to-current', 'search-everything', 'toggle-new-design'].includes(command);
  if ((stripWindow || smallPlayer.isOpen()) && !needsApp) {
    mainWindow.webContents.send('menu-command', command);
    return;
  }
  if (stripWindow) exitStripMode();
  if (smallPlayer.isOpen()) { smallPlayer.close().then(() => sendMenuCommand(command)); return; }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('menu-command', command);
}

// File > Filled Screen / Narrow / Mini Mode: just a resize. The renderer
// derives narrow and mini from the window's size (see windowModes.mjs), so
// nothing else needs telling. Native full screen is left first; resizing
// inside it does nothing.
function applyWindowMode(mode) {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  // The new design's small player is a window of its own; the old one's is this window made small.
  if (mode === 'mini' && isNewLook()) { if (stripWindow) dockToSmall(); else smallPlayer.open(); return; }
  if (mode === 'strip') { enterStripMode(); return; }
  if (smallPlayer.isOpen()) { smallPlayer.close().then(() => applyWindowMode(mode)); return; }
  if (stripWindow) exitStripMode(); // back to the normal window first, then resize it
  const apply = () => {
    if (win.isDestroyed()) return;
    const cur = win.getBounds();
    const workArea = screen.getDisplayMatching(cur).workArea;
    win.setBounds(modeBounds(mode, cur, workArea, win.getMinimumSize()), true);
  };
  if (win.isFullScreen()) {
    win.once('leave-full-screen', () => setTimeout(apply, 100));
    win.setFullScreen(false);
    return;
  }
  apply();
}

// File > Strip Mode: an ultra-slim player in the free band beside the macOS Dock.
// It is its OWN small window (StripApp.jsx, ?strip=1), not the main window made small: macOS
// keeps every window with a title bar out of the Dock's band (even 'hiddenInset': its title
// zone must stay in the visible frame, and show() pushes the whole window above the Dock), and
// only a frameless window with enableLargerThanScreen is left where it is put (measured on this
// Mac: y 1066 in a 51px band, through show, hide+show, setPosition and focus).
// Meanwhile the main window is hidden but keeps playing (the <audio> lives there), with
// background throttling off so its reports stay steady: it sends 'strip:state', which goes on to
// the strip, and the strip's 'strip:command's go back to it. Leaving closes the strip and shows
// the main window again exactly as it was (it was only hidden).
let stripWindow = null;
let stripLastState = null; // the main window's last report, for a strip window that just loaded
const stripStatePath = () => path.join(app.getPath('userData'), 'strip-state.json');
let stripPositions = null; // { [displayId]: { x, y, inBand } } — where the user last left the strip
async function loadStripPositions() {
  if (stripPositions) return stripPositions;
  try { stripPositions = JSON.parse(await fs.readFile(stripStatePath(), 'utf8')) || {}; } catch { stripPositions = {}; }
  return stripPositions;
}
function saveStripPosition(key, saved) {
  stripPositions = { ...(stripPositions || {}), [key]: saved };
  fs.writeFile(stripStatePath(), JSON.stringify(stripPositions)).catch(() => {});
}
// In the new design this window is the Dock player (src/next/small/DockApp.jsx), with a place of its own.
const dockPlayer = createDockPlayer({ getWindow: () => stripWindow, places: () => stripPositions, remember: saveStripPosition });
let stripEntering = false;
// at: entered by shrinking the window — the strip goes where the window was, and leaving it
// brings back the mini player at its minimum size there.
let stripRestoreBounds = null;
async function enterStripMode({ at = null } = {}) {
  const win = mainWindow;
  if (stripWindow && !stripWindow.isDestroyed() && !stripWindow.isVisible()) stripWindow.showInactive(); // (hidden: it only has to show)
  if (!win || win.isDestroyed() || stripWindow || stripEntering) return;
  if (win.isFullScreen()) {
    win.once('leave-full-screen', () => setTimeout(() => enterStripMode({ at }), 100));
    win.setFullScreen(false);
    return;
  }
  stripEntering = true;
  const positions = await loadStripPositions();
  const isDock = isNewLook();
  if (isDock) await dockPlayer.start();
  stripEntering = false;
  if (stripWindow || win.isDestroyed()) return;
  const display = screen.getDisplayMatching((smallPlayer.window() ?? win).getBounds());
  let bounds = isDock ? dockPlayer.bounds(display) : stripBounds(display, positions[display.id] ?? null);
  stripRestoreBounds = null;
  if (at) {
    const placed = stripBoundsAt(display, at);
    bounds = placed.bounds;
    saveStripPosition(display.id, placed.saved);
    const frameExtra = at.height - win.getContentSize()[1]; // 0 with hiddenInset, kept honest anyway
    stripRestoreBounds = { ...at, height: MINI_MIN_HEIGHT + frameExtra };
  }
  const strip = new BrowserWindow({
    ...bounds,
    frame: false,
    enableLargerThanScreen: true, // without it macOS moves the window out of the Dock's band
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false, // the capsule draws its own, following its shape
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    acceptFirstMouse: true, // a click on the strip acts at once, even when another app is in front
    show: false,
    title: 'Sonus',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false, // the cover is a sonus-thumb:// or file:// image, like the main window's
      backgroundThrottling: !SMOKE,
    },
  });
  stripWindow = strip;
  strip.setAlwaysOnTop(true, 'floating');
  if (app.isPackaged || SMOKE || PERF) {
    strip.loadFile(path.join(__dirname, '../dist/index.html'), { query: { strip: '1', ...(SMOKE ? { test: '1' } : {}), ...(isDock ? { dock: '1' } : {}) } });
  } else {
    strip.loadURL(`http://localhost:5173?strip=1${isDock ? '&dock=1' : ''}`);
  }
  const show = () => {
    if (strip.isDestroyed() || stripWindow !== strip) return;
    strip.show();
    if (!win.isDestroyed()) win.hide();
    smallPlayer.leave(); // (opened from the small player: it goes once this one is there)
  };
  if (isDock) { // (its page says when it has the song and its colour)
    const late = setTimeout(show, 1500);
    strip.webContents.ipc.once('dock:ready', () => { clearTimeout(late); show(); });
    strip.on('close', (event) => { if (!forceQuit && stripWindow === strip) { event.preventDefault(); strip.hide(); } }); // (as the small player)
  } else strip.once('ready-to-show', show);
  // Cmd+W on the strip, or anything else that closes it, is leaving strip mode.
  strip.on('closed', () => {
    if (stripWindow !== strip) return;
    stripWindow = null;
    dockPlayer.stop();
    restoreMainFromStrip();
  });
  win.webContents.setBackgroundThrottling(false);
  win.webContents.send('window:strip-mode', true);
}
function restoreMainFromStrip() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  win.webContents.setBackgroundThrottling(!SMOKE);
  win.webContents.send('window:strip-mode', false);
  const restore = stripRestoreBounds;
  stripRestoreBounds = null;
  if (restore) win.setBounds(restore, false); // shrunk into the strip: back to the mini player
  if (forceQuit) return; // quitting: nothing to show
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
// Before the main window's size is saved on quit: leave Strip mode (which restores the mini
// player's size), and never save a window shorter than the mini player's minimum.
function prepareMainForQuit(windowState) {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  // Remembered for the next launch, which reopens the strip if it was open now. (Quitting has
  // usually closed the strip already by now: before-quit records it first. Never reset it here.)
  if (stripWindow) sessionStripOpen = true;
  writeSessionSync();
  if (stripWindow) exitStripMode();
  const [w, h] = win.getContentSize();
  if (h < MINI_MIN_HEIGHT) win.setContentSize(w, MINI_MIN_HEIGHT, false);
  windowState?.saveState(win);
}
function exitStripMode({ toSmall = false } = {}) {
  const strip = stripWindow;
  if (!strip) return;
  stripWindow = null;
  dockPlayer.stop();
  if (!strip.isDestroyed()) strip.destroy();
  if (toSmall) mainWindow.webContents.send('window:strip-mode', false); // (the big window stays hidden)
  else restoreMainFromStrip();
}
// From the Dock player to another small one: that one shows first.
async function dockToSmall(size, { lyrics = false } = {}) {
  const at = screen.getDisplayMatching(stripWindow.getBounds());
  await smallPlayer.open({ size, lyrics, display: at });
  exitStripMode({ toSmall: smallPlayer.isOpen() });
}
// The Dock moved or resized, autohide changed, a display went away: put the strip back on the
// spot remembered for the display it's on now (kept whole on screen; the default spot if none).
function refitStripWindow() {
  if (!stripWindow || stripWindow.isDestroyed()) return;
  if (dockPlayer.isOn()) { dockPlayer.refit(); return; }
  const display = screen.getDisplayMatching(stripWindow.getBounds());
  stripWindow.setBounds(stripBounds(display, stripPositions?.[display.id] ?? null), false);
}
// The new design's small player: a window of its own, like the strip (smallPlayer.mjs).
const smallPlayer = createSmallPlayer({
  getMain: () => mainWindow,
  load: (win, query) => {
    if (app.isPackaged || SMOKE || PERF) win.loadFile(path.join(__dirname, '../dist/index.html'), { query: SMOKE || PERF ? { ...query, test: '1' } : query });
    else win.loadURL(`http://localhost:5173?${new URLSearchParams(query)}`);
  },
  webPreferences: {
    preload: path.join(__dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    webSecurity: false, // as the main window's: covers are sonus-thumb:// or data images
    backgroundThrottling: !SMOKE,
  },
  throttling: !SMOKE,
  file: () => path.join(app.getPath('userData'), 'small-player.json'),
  toDock: () => enterStripMode(),
  isQuitting: () => forceQuit,
});
ipcMain.on('window:strip-exit', () => exitStripMode());
const toPlayer = (cmd) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('strip:command', { cmd }); };
const dockMenu = () => Menu.buildFromTemplate(smallMenuTemplate({
  song: stripLastState, size: 'dock', looks: [], setSize: (size) => dockToSmall(size), toggleLyrics: () => dockToSmall('card', { lyrics: true }),
  command: toPlayer, full: () => exitStripMode(), hide: () => stripWindow?.hide(),
}));
ipcMain.on('dock:menu', (event) => { if (stripWindow && event.sender === stripWindow.webContents) dockMenu().popup({ window: stripWindow }); });
// The top bar's Chill tab, tapped in a narrow window (Chill mode needs a wide one): the same as
// File > Chill Mode — fill the screen, then the page opens Now Playing in Chill mode.
ipcMain.on('window:enter-chill', () => enterChillMode());
ipcMain.handle('window:get-strip-mode', () => !!stripWindow);
ipcMain.on('strip:state', (event, state) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return;
  stripLastState = state;
  if (stripWindow && !stripWindow.isDestroyed()) stripWindow.webContents.send('strip:state', state);
});
ipcMain.handle('strip:get-state', () => stripLastState);
ipcMain.on('strip:command', (event, command) => {
  if (!stripWindow || event.sender !== stripWindow.webContents) return;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('strip:command', command);
});

// File > Chill Mode: fill the screen, then ask the renderer to open Now Playing
// in Chill mode. Already in native full screen (View > Enter Full Screen), the
// window is left as it is rather than being pulled out of it. Leaving Chill
// mode later does not undo the resize (by design: it stays full).
function enterChillMode() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isFullScreen()) applyWindowMode('filled');
  sendMenuCommand('enter-chill');
}

function buildAppMenu() {
  const template = [
    {
      label: app.name,
      role: 'appMenu'
    },
    {
      label: 'File',
      submenu: fileMenuTemplate({ send: sendMenuCommand, setWindowMode: applyWindowMode, enterChill: enterChillMode })
    },
    {
      label: 'Edit',
      submenu: [
        {
          // The main window decides: text being typed, else the songs removed last (usePlayerCore.js).
          // Every other window only has text.
          label: 'Undo',
          accelerator: 'CommandOrControl+Z',
          click: (menuItem, window) => {
            if (window && window === mainWindow) window.webContents.send('menu-command', 'undo');
            else window?.webContents.undo();
          }
        },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        {
          label: 'Select All',
          accelerator: 'CommandOrControl+A',
          click: (menuItem, window) => {
            window?.webContents.send('menu-select-all');
          }
        },
        { type: 'separator' },
        {
          // Opens the search field for whichever page is showing (App.jsx).
          // An IPC round-trip, like Select All, because a menu accelerator
          // never reaches the page as a DOM keydown.
          label: 'Find',
          accelerator: 'CommandOrControl+F',
          click: (menuItem, window) => {
            window?.webContents.send('menu-find');
          }
        },
        searchEverythingItem({ send: sendMenuCommand }),
        { type: 'separator' },
        {
          label: 'Substitutions',
          submenu: [
            { role: 'showSubstitutions' },
            { type: 'separator' },
            { role: 'toggleSmartQuotes' },
            { role: 'toggleSmartDashes' },
            { role: 'toggleTextReplacement' }
          ]
        },
        {
          label: 'Speech',
          submenu: [
            { role: 'startSpeaking' },
            { role: 'stopSpeaking' }
          ]
        }
      ]
    },
    {
      label: 'View',
      submenu: viewMenuTemplate({ send: sendMenuCommand })
    },
    {
      label: 'Controls',
      submenu: controlsMenuTemplate({ send: sendMenuCommand })
    },
    {
      label: 'Window',
      role: 'windowMenu'
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Installs the Finder Service bundles (Automator .workflow packages, not native
// code) into ~/Library/Services/. Dev mode has no installed .app for their
// `open -a Sonus` to target, so this only ever runs when app.isPackaged. The
// install/skip policy - including never resurrecting a bundle the user deleted,
// and updating one whose shipped contents changed - lives in finderServices.mjs.
async function ensureFinderServicesInstalled() {
  if (!app.isPackaged) return;
  const installed = await installFinderServices({
    srcDir: path.join(process.resourcesPath, 'services'),
    destDir: path.join(app.getPath('home'), 'Library', 'Services'),
    markerPath: path.join(app.getPath('userData'), 'services-installed.json'),
  });
  // macOS builds its Services menu from a cache and does not always notice a
  // bundle that was added or renamed under ~/Library/Services until the next
  // login. Asking it to rescan is what makes new titles appear without that.
  // Best effort: the menu catches up eventually either way.
  if (installed.length > 0) execFile('/System/Library/CoreServices/pbs', ['-update'], () => {});
}

app.whenReady().then(async () => {
  if (SMALL_CACHE) app.commandLine.removeSwitch('enable-low-end-device-mode');
  // (not while measuring: the built app has no such picture in its own memory)
  if (!app.isPackaged && !PERF && process.platform === 'darwin') {
    app.dock.setIcon(path.join(__dirname, '../build/icon.png'));
  }

  // Strip mode: keep the strip in the Dock's band when the Dock or the displays change.
  for (const change of ['display-metrics-changed', 'display-removed']) {
    screen.on(change, refitStripWindow);
    screen.on(change, () => smallPlayer.refit());
  }

  // Thumbnail protocol: sonus-thumb://art/<sha1(filePath)>.<ext>?v=<contentHash>
  // The ?v= query busts the renderer's HTTP cache when artwork changes; the
  // handler itself only looks at the file name.
  protocol.handle('sonus-thumb', async (request) => {
    try {
      const name = new URL(request.url).pathname.replace(/^\//, '');
      if (!/^[0-9a-f]{40}\.(jpg|png|gif|webp)$/.test(name)) {
        return new Response('bad request', { status: 400 });
      }
      const data = await fs.readFile(path.join(thumbsDir(), name.slice(0, 2), name));
      const mime = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' }[name.split('.').pop()];
      return new Response(data, {
        headers: {
          'content-type': mime,
          'cache-control': 'public, max-age=31536000, immutable',
          'access-control-allow-origin': '*'
        }
      });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });

  // Kicked off, not awaited — see ensureStoreLoaded. The window starts creating
  // and loading its renderer while the index is still being read from disk.
  ensureStoreLoaded();

  buildAppMenu();

  // Dev seam: macOS only delivers 'open-file' to an app it has registered, so
  // double-click behaviour is otherwise impossible to exercise under
  // `npm run dev`. `electron . --open-file=/path/a.mp3 [--open-file=…]` seeds
  // the same batch the real Apple Event would. Never honoured when packaged.
  if (!app.isPackaged) {
    for (const arg of process.argv) {
      if (arg.startsWith('--open-file=')) {
        const p = arg.slice('--open-file='.length);
        if (p) queueOpenFilePath(p);
      }
    }
  }

  createWindow();

  // Nothing on this launch depends on it — an install only affects the Finder
  // menu from the *next* launch onward — so it must not sit in front of the
  // window. On a first run it copies whole bundles into ~/Library/Services.
  if (!PERF) ensureFinderServicesInstalled().catch(err => console.error('Finder services install failed:', err));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else if (smallPlayer.reveal()) {
      // (the small player, hidden or not, is what comes to the front)
    } else if (stripWindow) {
      // Clicking Sonus in the Dock while the strip is up leaves it as it is: the full window
      // comes back only from the strip's cover or Escape (or the File menu).
      if (!stripWindow.isDestroyed() && !stripWindow.isVisible()) stripWindow.showInactive();
    } else if (mainWindow && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  } else if (forceQuit) {
    // Quitting with the main window hidden (always so in Strip mode; also after closing it with
    // the red button or Cmd+W): Electron closes every window and then reports "all closed"
    // instead of quitting, and the app stayed running with no window until a second Quit.
    // The user asked to quit, and every close handler (saving included) has run: finish it.
    app.quit();
  }
});

const SUPPORTED_EXTS = ['.mp3', '.flac', '.wav', '.ogg', '.m4a', '.aac'];
const THUMB_SIZE = 300;

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const i = nextIndex++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// ── Thumbnails ────────────────────────────────────────────────────────────────

const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');

// Writes a ≤300px JPEG thumbnail for the given normalized picture and returns
// its sonus-thumb:// URL (or null). If Chromium can't decode the buffer
// (e.g. WebP/GIF embeds — nativeImage only decodes JPEG/PNG), the original
// bytes are stored untouched so the renderer can still display them without
// any base64 living in the JS heap.
async function writeThumb(filePath, norm) {
  if (!norm) return null;
  const id = sha1(filePath);
  let buf, ext;
  try {
    const img = nativeImage.createFromBuffer(norm.buffer);
    if (!img.isEmpty()) {
      const { width } = img.getSize();
      buf = (width > THUMB_SIZE ? img.resize({ width: THUMB_SIZE }) : img).toJPEG(70);
      ext = 'jpg';
    } else {
      buf = norm.buffer;
      ext = { 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' }[norm.mime] || 'jpg';
    }
  } catch {
    buf = norm.buffer;
    ext = 'jpg';
  }
  const dir = path.join(thumbsDir(), id.slice(0, 2));
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${id}.${ext}`), buf);
  const v = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 8);
  return `sonus-thumb://art/${id}.${ext}?v=${v}`;
}

// ── Parsing + index ───────────────────────────────────────────────────────────

// Merge an index entry + play stats into the track shape the renderer uses.
function buildTrack(filePath, entry) {
  const s = getStore().getStats(filePath);
  // eslint-disable-next-line no-unused-vars
  const { mtimeMs, lyricsRead, ...meta } = entry;
  return { ...meta, filePath, playCount: s.playCount, lastPlayed: s.lastPlayed };
}

// Minimal renderable track for a path whose metadata isn't indexed yet —
// lets library:load return instantly during a first-run migration while the
// real parse happens in the background.
function buildPlaceholder(filePath) {
  return {
    title: path.basename(filePath, path.extname(filePath)),
    artist: '', album: '', albumArtist: '', year: '',
    duration: null, genre: '', thumb: null, lyrics: null,
    trackNumber: '', trackTotal: '', discNumber: '', discTotal: '',
    composer: '', comment: '', bpm: '', bitrate: null, codecProfile: null,
    dateAdded: null, playCount: 0, lastPlayed: null,
    filePath, pending: true,
  };
}

// Parse audio files into track objects. Index-aware: files whose mtime matches
// the cached entry are served from the index without touching music-metadata.
// dateAddedMode: 'now' (user-initiated adds) | 'birthtime' (migration/reindex).
async function parseFilePaths(files, { useIndex = true, dateAddedMode = 'now' } = {}) {
  await ensureStoreLoaded();
  const supportedFiles = files.filter(file => SUPPORTED_EXTS.includes(path.extname(file).toLowerCase()));
  const st8 = getStore();

  const results = await mapWithConcurrency(supportedFiles, 8, async (file) => {
    try {
      const stat = await fs.stat(file);
      const existing = st8.getEntry(file);
      if (useIndex && existing && existing.mtimeMs === stat.mtimeMs) {
        return buildTrack(file, existing);
      }

      const metadata = await mm.parseFile(file, { duration: true });
      const norm = metadata.common.picture?.length ? normalizePicture(metadata.common.picture[0]) : null;
      const thumb = norm ? await writeThumb(file, norm) : null;

      const fields = readTagFields(metadata);
      const bitrateRaw = metadata.format.bitrate;

      const entry = {
        ...fields,
        title: fields.title || path.basename(file, path.extname(file)),
        duration: metadata.format.duration || null,
        thumb,
        lyrics: ['.mp3', '.flac', '.wav'].includes(path.extname(file).toLowerCase()) ? fields.lyrics : null,
        bitrate: bitrateRaw ? Math.round(bitrateRaw / 1000) : null,
        codecProfile: metadata.format.codecProfile || null,
        mtimeMs: stat.mtimeMs,
        lyricsRead: LYRICS_READ,
        // Preserve the original dateAdded across re-parses (tag edits etc.);
        // birthtime approximates "added" for pre-existing files on migration.
        dateAdded: existing?.dateAdded
          ?? (dateAddedMode === 'birthtime' ? Math.round(stat.birthtimeMs || stat.mtimeMs) : Date.now()),
      };
      st8.setEntry(file, entry);
      return buildTrack(file, entry);
    } catch (err) {
      console.error(`Error parsing ${file}:`, err);
      return null;
    }
  });

  return results.filter(Boolean);
}

// ── Background library verification (after instant cached load) ──────────────

const chunked = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

// Starting up with a large library leaves far more rubbish in memory than the library itself takes
// (20,000 songs: 27 MB in use, 166 MB held), and an app that then sits playing may not clear it for
// minutes. So it is cleared once, when the launch's work is over.
const ALL_OF_IT = { type: 'major', flavor: 'last-resort' }; // (a plain one clears it, but keeps hold of the room)
async function tidyMemory() {
  await new Promise((r) => setTimeout(r, 2000));
  try {
    cleanHere(ALL_OF_IT);
    if (mainWindow && !mainWindow.isDestroyed()) await mainWindow.webContents.executeJavaScript(`globalThis.gc?.(${JSON.stringify(ALL_OF_IT)}); 0`);
  } catch { /* only tidying: it happens by itself later */ }
}

async function verifyLibraryInBackground(trackPaths) {
  await ensureStoreLoaded();
  const st8 = getStore();
  const statResults = new Map();
  await mapWithConcurrency(trackPaths, 16, async (p) => {
    try {
      const st = await fs.stat(p);
      statResults.set(p, { mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs });
    } catch {
      statResults.set(p, null);
    }
  });

  const { missing, toParse } = diffPaths(trackPaths, statResults, st8.entriesMap());

  // Missing is not deleted: the drive may just be unplugged. The index keeps what it knows about
  // them (dateAdded above all), and the renderer shows them grey.
  if (missing.length > 0) sendToRenderer('library:updated', { updated: [], missing });
  if (toParse.length === 0) return;

  const total = toParse.length;
  const showProgress = total > 20; // only surface a toast for real (re)index work
  if (showProgress) sendToRenderer('reindex:progress', { done: 0, total });

  let done = 0;
  for (const chunk of chunked(toParse, 24)) {
    const parsed = await parseFilePaths(chunk, { useIndex: false, dateAddedMode: 'birthtime' });
    done += chunk.length;
    if (parsed.length > 0) sendToRenderer('library:updated', { updated: parsed, missing: [] });
    if (showProgress) sendToRenderer('reindex:progress', { done, total });
  }
}

// ── IPC surface ───────────────────────────────────────────────────────────────

// Where Add Music opens: the folder it was last used in. Since Electron 43 a dialog
// without a defaultPath always opens in Downloads instead of remembering.
const addMusicFolderPath = () => path.join(app.getPath('userData'), 'add-music-folder.txt');

// The files and folders picked, or none. `first`: where it opens the first time ever.
async function askForMusic(first) {
  const lastFolder = await fs.readFile(addMusicFolderPath(), 'utf8').catch(() => '') || first;
  const result = await dialog.showOpenDialog({
    ...(lastFolder && { defaultPath: lastFolder }),
    properties: ['openFile', 'openDirectory', 'multiSelections'],
    filters: [{ name: 'Audio Files', extensions: ['mp3', 'flac', 'wav', 'ogg', 'm4a', 'aac'] }]
  });
  if (result.canceled) return [];
  if (result.filePaths.length > 0) {
    fs.writeFile(addMusicFolderPath(), path.dirname(result.filePaths[0])).catch(() => {});
  }
  return result.filePaths;
}

// The new design: songs arrive in groups on 'add:songs' while the rest is read (addMusic.mjs).
const addMusic = createAddMusic({
  expand: expandToFiles,
  isSong: (file) => SUPPORTED_EXTS.includes(path.extname(file).toLowerCase()),
  parse: parseFilePaths,
  send: (message) => sendToRenderer('add:songs', message),
});
ipcMain.handle('add:choose', async () => addMusic.add(await askForMusic(app.getPath('music'))));
ipcMain.on('add:paths', (event, paths) => addMusic.add(paths));
ipcMain.on('add:stop', () => addMusic.stop());

ipcMain.handle('fs:readFiles', async () => {
  try {
    const allFiles = await expandToFiles(await askForMusic());
    return await parseFilePaths(allFiles);
  } catch (err) {
    console.error('Error reading files:', err);
    return [];
  }
});

// Also handles a directory among filePaths — dropping a folder onto the
// window (see App.jsx's handleDrop) resolves to its real path via
// webUtils.getPathForFile the same way a dropped file does, so it arrives
// here indistinguishable from any other path; expandToFiles is what turns it
// into the tracks inside it (recursively — see folderScan.mjs).
ipcMain.handle('fs:parseFiles', async (event, filePaths) => {
  try {
    const allFiles = await expandToFiles(filePaths);
    return await parseFilePaths(allFiles);
  } catch (err) {
    console.error('Error parsing dragged files:', err);
    return [];
  }
});

ipcMain.handle('fs:revealInFolder', (event, filePath) => {
  shell.showItemInFolder(filePath);
});

ipcMain.handle('fs:checkPaths', async (event, paths) => {
  // a few at a time: a library is tens of thousands of files
  return mapWithConcurrency(paths, 16, async p => {
    try { await fs.access(p); return true; } catch { return false; }
  });
});

// The caller (mainWindow) already has the full track object in its own
// `library` state, so it's passed through as-is — main.js never needs to
// look it up itself.
ipcMain.handle('open-tag-editor', (event, track) => {
  createTagEditorWindow(track);
});

// Full-resolution artwork, on demand (Now Playing + Tag Editor only — the
// library index deliberately carries no base64). The last two, keyed
// path+mtime, for another window asking for the same one: the page keeps its own (coverCache.js),
// and a large cover is several MB.
const artworkCache = new Map(); // key -> dataUrl|null
const ARTWORK_CACHE_MAX = 2;

ipcMain.handle('fs:readArtwork', async (event, filePath) => {
  try {
    const stat = await fs.stat(filePath);
    const key = `${filePath}::${stat.mtimeMs}`;
    if (artworkCache.has(key)) {
      const val = artworkCache.get(key);
      artworkCache.delete(key);
      artworkCache.set(key, val); // refresh LRU position
      return val;
    }
    const metadata = await mm.parseFile(filePath, { duration: false });
    const dataUrl = metadata.common.picture?.length ? pictureToDataUrl(metadata.common.picture[0]) : null;
    artworkCache.set(key, dataUrl);
    while (artworkCache.size > ARTWORK_CACHE_MAX) {
      artworkCache.delete(artworkCache.keys().next().value);
    }
    return dataUrl;
  } catch {
    return null;
  }
});

// A song's lyrics with the time of each line, or null. Read from the file when it plays, not kept in
// the index: that would grow with every song's times, and songs already in it are not read again.
const timedLyricsCache = new Map(); // path -> { mtimeMs, lines }, the last few
ipcMain.handle('lyrics:read', async (event, filePath) => {
  try {
    const { mtimeMs } = await fs.stat(filePath);
    const known = timedLyricsCache.get(filePath);
    if (known?.mtimeMs === mtimeMs) return known.lines;
    const { lines } = readLyrics(await mm.parseFile(filePath, { duration: false, skipCovers: true }));
    const timed = lines?.some((l) => l.time !== null && l.text) ? lines.map(({ time, text }) => ({ time, text })) : null;
    timedLyricsCache.delete(filePath);
    timedLyricsCache.set(filePath, { mtimeMs, lines: timed });
    if (timedLyricsCache.size > 8) timedLyricsCache.delete(timedLyricsCache.keys().next().value);
    return timed;
  } catch {
    return null;
  }
});

// What the Tag Editor's form starts from: the file itself, as it is now. A song without a title has
// none here, where the index shows its file name.
ipcMain.handle('tags:read', async (event, filePath) => {
  try {
    const metadata = await mm.parseFile(filePath, { duration: true, skipCovers: true });
    const { lines } = readLyrics(metadata);
    const timed = lines?.some((l) => l.time !== null && l.text) ? lines.map(({ time, text }) => ({ time, text })) : null;
    return { fields: readTagFields(metadata), lines: timed, duration: metadata.format.duration ?? null };
  } catch {
    return null;
  }
});

ipcMain.handle('stats:recordPlay', async (event, filePath) => {
  await ensureStoreLoaded();
  return getStore().recordPlay(filePath);
});

// Single arbitration point for what the renderer starts with: the saved library, always, and the
// songs this launch was opened with (`opened`), if any. Both in one answer, so the saved song is
// never put back and then pushed aside by an open-external-file arriving a moment later.
async function loadLibraryState() {
  try {
    return await resolveInitialLibrary();
  } catch (err) {
    getLibraryStore().block(); // the renderer gets nothing: that must not become the saved library
    getKeptFiles().block();
    throw err;
  } finally {
    // Hand the claim back: a Services batch (or a file-open that arrived too
    // late to be claimed) still needs delivering, now that the renderer has a
    // library to apply it to.
    libraryLoadServed = true;
    queueMicrotask(flushOpenFiles);
  }
}

async function resolveInitialLibrary() {
  // First, and whatever is opened: nothing may be saved until we know what is on disk.
  const libraryFile = getLibraryStore().load();
  const kept = getKeptFiles().load();
  // Without the library no song of it is known: what was up next would come back empty, and be saved so.
  if (libraryFile.unreadable) getKeptFiles().block(['up-next']);
  const notices = { libraryRecovered: libraryFile.recovered, libraryDamaged: libraryFile.damaged, libraryUnreadable: libraryFile.unreadable, kept: kept.state, keptProblems: kept.problems };
  await ensureStoreLoaded();
  let failedOpenCount = 0;
  let openedTracks = null;

  const openedPaths = await takeFileOpenLaunch();
  if (openedPaths) {
    const expandedPaths = await expandOpenedPaths(openedPaths);
    const opened = await parseFilePaths(expandedPaths);
    if (opened.length > 0) {
      openedTracks = opened;
    } else {
      failedOpenCount = expandedPaths.length; // all unreadable: the saved session comes back as usual
    }
  }

  try {
    const saved = libraryFile.state;
    const trackPaths = saved?.trackPaths ?? [];
    const st8 = getStore();

    // Instant load: serve every path from the index (placeholders for unknown
    // ones), then reconcile against disk in the background — stale entries are
    // re-parsed, missing files marked, and the renderer patched via
    // 'library:updated' / 'reindex:progress' pushes.
    const fromIndex = (p) => {
      const entry = st8.getEntry(p);
      return entry ? buildTrack(p, entry) : buildPlaceholder(p);
    };
    const tracks = trackPaths.map(fromIndex);
    // Songs that were playing without being in the library (opened from Finder) when it quit.
    const session = readSessionSync();
    const inLibrary = new Set(trackPaths);
    const visitorPaths = openedTracks ? [] : session.visitors.filter(p => !inLibrary.has(p));
    const visitors = visitorPaths.map(fromIndex);

    if (trackPaths.length + visitorPaths.length > 0) {
      setTimeout(() => {
        verifyLibraryInBackground([...trackPaths, ...visitorPaths]).catch(err => console.error('Library verify failed:', err)).then(tidyMemory);
      }, 250);
    }

    // The session knows where in the song it was (library.json only saves when the song
    // changes, so its own time is the start of the song).
    const currentTrackPath = saved?.currentTrackPath ?? null;
    const libraryTime = typeof saved?.currentTime === 'number' ? saved.currentTime : 0;
    return {
      tracks,
      visitors,
      opened: openedTracks,
      currentTrackPath,
      currentTime: session.currentTrackPath && session.currentTrackPath === currentTrackPath ? session.currentTime : libraryTime,
      failedOpenCount,
      session,
      ...notices,
    };
  } catch (err) {
    // The list on screen will be empty while the one on disk isn't: never save the one over the other.
    console.error('Could not put the library back:', err);
    getLibraryStore().block();
    getKeptFiles().block(['up-next']);
    return { tracks: [], visitors: [], opened: openedTracks, currentTrackPath: null, currentTime: 0, failedOpenCount, session: readSessionSync(), ...notices, libraryUnreadable: true };
  }
}

ipcMain.handle('library:load', loadLibraryState);

// The window is closing (quit or reload): the debounced save above may not have run yet.
ipcMain.on('library:save-sync', (event, state) => {
  try { getLibraryStore().saveSync(state); } catch (err) { console.error('Failed to save library state:', err); }
  event.returnValue = true;
});
ipcMain.on('library:save', (event, state) => {
  getLibraryStore().save(state).catch(err => {
    console.error('Failed to save library state:', err);
  });
});


// Mini player chrome (MiniPlayer.jsx). In mini mode the traffic lights are
// hidden and the card's expand button is shown only while the pointer is over
// the window — both driven by this one signal so they always appear and
// disappear together. The pointer is tracked HERE, from the OS cursor position
// (see pointerTracker.mjs), because the card is a window-drag area and the
// page never receives mouse events over it. The renderer just says when mini
// mode starts/stops and receives `window:pointer-inside`.
//
// The ONE place the traffic lights are shown or hidden, so the last requested
// state is recorded on the window (`__sonusButtonsVisible`): macOS has no getter,
// and the smoke suite needs to assert it.
function setWindowButtons(win, visible) {
  if (win.isDestroyed()) return;
  win.__sonusButtonsVisible = visible;
  win.setWindowButtonVisibility?.(visible);
}
const miniChromeTrackers = new Map();
function stopMiniChromeTracking(win) {
  const entry = miniChromeTrackers.get(win);
  if (!entry) return;
  entry.tracker.stop();
  win.removeListener('closed', entry.onClosed);
  miniChromeTrackers.delete(win);
  setWindowButtons(win, true);
}
ipcMain.on('window:mini-chrome-tracking', (event, enabled) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  stopMiniChromeTracking(win);
  if (!enabled) return;
  const tracker = createPointerTracker({
    getCursor: () => screen.getCursorScreenPoint(),
    getBounds: () => win.getBounds(),
    onChange: (inside) => {
      if (win.isDestroyed()) return;
      setWindowButtons(win, inside);
      win.webContents.send('window:pointer-inside', inside);
    },
  });
  const onClosed = () => { tracker.stop(); miniChromeTrackers.delete(win); };
  miniChromeTrackers.set(win, { tracker, onClosed });
  win.once('closed', onClosed);
  tracker.start();
});


// Chill mode's chrome (ChillScene.jsx + the title bar in App.jsx) fades away
// after a quiet spell and returns when the pointer moves. Two things only this
// process can do: report cursor movement over the window's drag areas (the
// title strip — see pointerMotion.mjs) and hide/show the traffic lights. The
// renderer owns WHEN (its idle clock) and tells us through
// `window:set-buttons-visible`. Whenever tracking stops — chill exits, leaves
// Now Playing, goes narrow/mini, the window closes or the page reloads — the
// lights are put back, so a window can never be left without them. (Unless the
// mini player is tracking the same window: it owns the lights then.)
const chillChromeTrackers = new Map();
function stopChillChromeTracking(win) {
  const entry = chillChromeTrackers.get(win);
  if (!entry) return;
  entry.tracker.stop();
  win.removeListener('closed', entry.onGone);
  if (!win.isDestroyed()) win.webContents.removeListener('did-start-loading', entry.onGone);
  chillChromeTrackers.delete(win);
  if (!miniChromeTrackers.has(win)) setWindowButtons(win, true);
}
ipcMain.on('window:chill-chrome-tracking', (event, enabled) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  stopChillChromeTracking(win);
  if (!enabled) return;
  const tracker = createMotionTracker({
    getCursor: () => screen.getCursorScreenPoint(),
    getBounds: () => win.getBounds(),
    onMove: () => { if (!win.isDestroyed()) win.webContents.send('window:pointer-moved'); },
  });
  const onGone = () => stopChillChromeTracking(win);
  chillChromeTrackers.set(win, { tracker, onGone });
  win.once('closed', onGone);
  win.webContents.once('did-start-loading', onGone);
  tracker.start();
});
// Page-driven window drag, used where a `-webkit-app-region: drag` area can't
// be had: the add-songs dialog (AddTracksDialog.jsx) sits over a window-wide
// no-drag backdrop that must keep taking clicks. The renderer sends 'start' on
// mouse-down, 'move' on every mouse-move while the button is held, 'end' on
// release. The position comes from the OS cursor (not from the renderer's mouse
// event coordinates): it is the same truth a native drag uses, it needs no
// DIP/screen conversion, and synthetic input events carry no screen
// coordinates, which would make the smoke suite unable to see the drag at all.
// The smoke suite moves the real cursor to exercise it.
const windowDrags = new Map();
ipcMain.on('window:drag', (event, phase) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  if (phase === 'start') {
    windowDrags.set(win.id, { origin: win.getPosition(), cursor: screen.getCursorScreenPoint() });
  } else if (phase === 'move') {
    const drag = windowDrags.get(win.id);
    if (!drag) return;
    const cursor = screen.getCursorScreenPoint();
    if (win === stripWindow) {
      // The strip moves like any window, kept whole on the display under the pointer.
      const display = screen.getDisplayNearestPoint(cursor);
      if (dockPlayer.isOn()) {
        const p = inside(display, { ...win.getBounds(), x: drag.origin[0] + cursor.x - drag.cursor.x, y: drag.origin[1] + cursor.y - drag.cursor.y });
        win.setPosition(p.x, p.y, false);
        return;
      }
      const p = clampStripPosition(display, drag.origin[0] + cursor.x - drag.cursor.x, drag.origin[1] + cursor.y - drag.cursor.y, win.getBounds().height);
      win.setPosition(p.x, p.y, false);
      return;
    }
    win.setPosition(drag.origin[0] + cursor.x - drag.cursor.x, drag.origin[1] + cursor.y - drag.cursor.y, false);
  } else {
    if (windowDrags.has(win.id) && win === stripWindow && dockPlayer.isOn()) dockPlayer.drop();
    else if (windowDrags.has(win.id) && win === stripWindow) {
      // Let go: it settles (snapping into the Dock band when dropped near it) and is remembered.
      const display = screen.getDisplayMatching(win.getBounds());
      const drop = stripDropBounds(display, win.getBounds());
      win.setBounds(drop.bounds, false);
      saveStripPosition(display.id, drop.saved);
    }
    if (windowDrags.has(win.id) && win === smallPlayer.window()) smallPlayer.settle();
    windowDrags.delete(win.id);
  }
});

ipcMain.on('window:set-buttons-visible', (event, visible) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || !chillChromeTrackers.has(win)) return; // only while chill tracking is on
  setWindowButtons(win, !!visible);
});

// Mini player's expand button / Escape (MiniPlayer.jsx): grow the window back
// to a normal size. The renderer owns the "last normal size" (it knows the
// mini breakpoint; this process deliberately doesn't import renderer code),
// so it sends it along; with none (the app launched already in mini mode)
// this falls back to a 1000px-wide, MIN_RESTORED_HEIGHT-tall window. Position is
// kept, only nudged as far as needed to keep the window on its own display.
ipcMain.on('window:restore-from-mini', (event, size) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const cur = win.getBounds();
  const wa = screen.getDisplayMatching(cur).workArea;
  const width = Math.min(wa.width, Math.max(win.getMinimumSize()[0], Math.round(size?.width) || 1000));
  // Never shorter than MIN_RESTORED_HEIGHT, even if the remembered size was:
  // windows between the mini breakpoint and the old 600px minimum are legal
  // now, but cramped, and "expand" should land somewhere nothing is cut off.
  const MIN_RESTORED_HEIGHT = 760;
  const height = Math.min(wa.height, Math.max(MIN_RESTORED_HEIGHT, Math.round(size?.height) || 0));
  const x = Math.min(Math.max(cur.x, wa.x), wa.x + wa.width - width);
  const y = Math.min(Math.max(cur.y, wa.y), wa.y + wa.height - height);
  win.setBounds({ x, y, width, height }, true);
});

// The renderer reports what the Controls menu needs to show (Play vs Pause,
// shuffle tick, repeat mode, which items are usable); see applyMenuState.
ipcMain.on('menu:set-state', (event, state) => {
  if (['classic', 'new'].includes(state?.look) && event.sender === mainWindow?.webContents) windowLook(state.look);
  if (state && typeof state === 'object') applyMenuState(Menu.getApplicationMenu(), state);
});

ipcMain.on('open-external-url', (event, url) => {
  if (typeof url !== 'string' || !url.startsWith('https://www.youtube.com/')) return;
  shell.openExternal(url);
});

// After a successful tag write: keep the index entry in sync (so the next
// launch serves the new values without a re-parse) and regenerate/remove the
// thumbnail if artwork changed. Returns the track's new thumb URL.
async function syncIndexAfterTagWrite(filePath, tags) {
  await ensureStoreLoaded();
  const st8 = getStore();
  const entry = st8.getEntry(filePath);
  if (!entry) return null;

  let thumb = entry.thumb ?? null;
  const removePicture = 'picture' in tags && tags.picture === null;
  if (typeof tags.picture === 'string' && tags.picture.startsWith('data:')) {
    const m = tags.picture.match(/^data:([A-Za-z-+/]+);base64,(.+)$/);
    if (m) thumb = await writeThumb(filePath, { mime: m[1], buffer: Buffer.from(m[2], 'base64') });
  } else if (removePicture) {
    thumb = null;
  }

  let mtimeMs = entry.mtimeMs;
  try { mtimeMs = (await fs.stat(filePath)).mtimeMs; } catch { /* keep old */ }

  const TEXT_FIELDS = ['title', 'artist', 'album', 'albumArtist', 'year', 'genre',
    'trackNumber', 'trackTotal', 'discNumber', 'discTotal', 'composer', 'comment', 'bpm', 'lyrics'];
  const updated = { ...entry, thumb, mtimeMs };
  for (const f of TEXT_FIELDS) {
    if (f in tags) updated[f] = tags[f] ?? (f === 'lyrics' ? null : '');
  }
  st8.setEntry(filePath, updated);

  // The file changed on disk — any cached full-res artwork for it is stale.
  for (const key of [...artworkCache.keys()]) {
    if (key.startsWith(`${filePath}::`)) artworkCache.delete(key);
  }

  return thumb;
}

ipcMain.handle('fs:writeTag', async (event, filePath, tags) => {
  try {
    const ok = await getTagWriter().writeTags(filePath, tags);
    if (!ok) return { success: false, thumb: null };
    // Lyrics pasted with their times are shown without them, as they will be read from the file.
    if (tags.lyrics) tags = { ...tags, lyrics: plainWords(tags.lyrics) };
    const thumb = await syncIndexAfterTagWrite(filePath, tags);
    // Tell mainWindow a save happened, regardless of which window called
    // writeTag — after the Tag Editor moved to its own window, this is the
    // only place mainWindow's library/currentTrack learn about the change.
    // eslint-disable-next-line no-unused-vars
    const { picture, ...savedFields } = tags;
    sendToRenderer('tag-editor:saved', { filePath, ...savedFields, thumb });
    smallPlayer.window()?.webContents.send('tag-editor:saved', { filePath }); // (it reads the song's lyrics again)
    return { success: true, thumb };
  } catch (err) {
    console.error('Error writing tags:', err.message, err.stack);
    event.sender.executeJavaScript(`console.error('[writeTag]', ${JSON.stringify(err.message)})`).catch(() => {});
    return { success: false, thumb: null };
  }
});

ipcMain.handle('tags:change-many', (event, filePaths, tags) => getTagBatch().start(filePaths, tags));
ipcMain.handle('tags:undo-many', (event, id) => getTagBatch().undo(id));
ipcMain.on('tags:stop-many', () => getTagBatch().stop());

ipcMain.handle('clipboard:readImage', async () => {
  try {
    return await readClipboardImage({ clipboard, nativeImage });
  } catch (err) {
    console.error('Failed to read the clipboard:', err.message);
    return null;
  }
});

ipcMain.handle('clipboard:writeImage', async (event, dataUrl) => {
  try {
    return await writeClipboardImage(dataUrl, { clipboard, ClipboardItem, nativeImage });
  } catch {
    return false;
  }
});
