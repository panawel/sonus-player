// Speed measurements, started by scripts/measure-speed.mjs (`--perf=launch`, `full`, `why`, `small` or `screens`, with
// `--perf-profile=<throwaway folder>`). Runs inside the main process on that throwaway profile, prints
// one PERF_RESULT:{...} line and exits. It measures and never judges: nothing here passes or fails on a
// number. Unlike --smoke it leaves background throttling as users have it, because what the app does
// while hidden is one of the things measured.
import { execFile } from 'child_process';
import { promisify } from 'util';
import os from 'os';
import { app, screen, powerMonitor } from 'electron';

const run = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n, d = 1) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);
// Each state is watched for less than half the 20s fixture, from its start: at half a song the app
// records a play, which is a library change and not part of steady playback.
const SAMPLE_MS = 8000;

// Whole-GPU use (the number Activity Monitor shows), so other apps count too: compare it with `idle`.
async function gpuPercent() {
  if (process.platform !== 'darwin') return null;
  try {
    const { stdout } = await run('/usr/sbin/ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator']);
    const all = [...stdout.matchAll(/"Device Utilization %"=(\d+)/g)].map((m) => Number(m[1]));
    return all.length ? Math.max(...all) : null;
  } catch { return null; }
}

// Activity Monitor's "Memory" column for every process of the app, in MB.
async function memoryMb() {
  const procs = app.getAppMetrics();
  const workingSet = round(procs.reduce((s, p) => s + p.memory.workingSetSize, 0) / 1024, 0);
  if (process.platform !== 'darwin') return { footprint: null, workingSet };
  const unit = { B: 1 / 1048576, K: 1 / 1024, M: 1, G: 1024 };
  let footprint = 0;
  const byProcess = {}; // which part of the app holds it: the page (Tab), the GPU process, the main one
  for (const p of procs) {
    try {
      const { stdout } = await run('/usr/bin/top', ['-l', '1', '-pid', String(p.pid), '-stats', 'mem']);
      const m = stdout.trim().split('\n').pop().match(/([\d.]+)([BKMG])/);
      if (!m) return { footprint: null, workingSet };
      const mb = Number(m[1]) * unit[m[2]];
      footprint += mb;
      byProcess[p.type] = round((byProcess[p.type] ?? 0) + mb, 0);
    } catch { return { footprint: null, workingSet }; }
  }
  return { footprint: round(footprint, 0), workingSet, byProcess };
}

export async function runPerf({ mode, mainWindow, setWindowGlass, startedAt, enterStripMode, getStripWindow, smallPlayer }) {
  const result = { mode, app: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, arch: process.arch,
    platform: process.platform, os: process.getSystemVersion(), cpu: os.cpus()[0]?.model, displayHz: screen.getPrimaryDisplay().displayFrequency };
  // (a page nobody can see is given no frames, so what waits for one would wait for ever: stop and say why)
  const js = (code) => {
    let timer;
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('The test stopped: Sonus\'s window was covered, or the Mac was in use or asleep. Run it again with Sonus in front and nobody at the Mac.')), 45000); });
    return Promise.race([mainWindow.webContents.executeJavaScript(code, true), late]).finally(() => clearTimeout(timer));
  };
  const print = () => { console.log(`PERF_RESULT:${JSON.stringify(result)}`); app.exit(0); };

  // Launch: from the process starting to the first song row painted. The new design opens on Now Playing, which
  // has no rows: it is sent to the songs as soon as it is there.
  const rowAt = await js(`new Promise((res) => {
    const end = Date.now() + 30000;
    let sent = false;
    const look = () => {
      if (!sent && window.__sonusTest && document.querySelector('.nx')) { sent = true; window.__sonusTest.setView('library'); }
      if (document.querySelector('.track-row, .nx-row')) requestAnimationFrame(() => setTimeout(() => res(Date.now()), 0));
      else if (Date.now() > end) res(null);
      else setTimeout(look, 5);
    };
    look();
  })`);
  if (!rowAt) throw new Error('no song row appeared within 30s');
  result.launchMs = Math.round(rowAt - startedAt);
  if (mode === 'launch') { print(); return; }

  result.songs = await js('window.__sonusTest.getLibrary().length');
  await sleep(6000); // the background check of every file, and the launch's own work, are over

  // frames: the page's own requestAnimationFrame, counted only when asked (asking keeps it awake)
  await js(`window.__sonusRenders = { app: 0 };
    window.__perf = {
      frames: (ms, each) => new Promise((res) => {
        const d = []; let last = 0, first = 0;
        const tick = (now) => { if (!first) first = now; else d.push(now - last); last = now; each?.();
          if (now - first < ms) requestAnimationFrame(tick);
          else { const s = [...d].sort((a, b) => a - b); const at = (p) => Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))] * 10) / 10;
            res({ frames: d.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) }); } };
        requestAnimationFrame(tick);
      }),
      drawn: () => [...document.querySelectorAll('.liquid-cover-canvas, .nx-stage')].reduce((s, c) => s + Number(c.dataset.liquidFrames || c.dataset.frames || 0), 0),
    }; 0`);

  // One state, left alone for SAMPLE_MS: CPU (100 = one core), GPU, redraws of the app, drawing.
  // `win`: whose picture is counted (the music always plays in the main window).
  const watch = async (win = mainWindow) => {
    const drawnIn = () => win.webContents.executeJavaScript(`[...document.querySelectorAll('.liquid-cover-canvas, .nx-stage, .sm-stage')].reduce((s, c) => s + Number(c.dataset.liquidFrames || c.dataset.frames || 0), 0)`);
    await js(`(() => { const a = document.querySelector('audio'); if (a && !a.paused) a.currentTime = 0; window.__sonusRenders.app = 0; window.__perf.at = performance.now(); })()`);
    const from = await drawnIn();
    app.getAppMetrics(); // starts the CPU average
    const gpu = [];
    const end = Date.now() + SAMPLE_MS;
    while (Date.now() < end) { await sleep(1000); const g = await gpuPercent(); if (g !== null) gpu.push(g); }
    // (Electron divides by the number of cores; measured on a 12-core Mac)
    const cpu = app.getAppMetrics().map((p) => [p.type, p.cpu.percentCPUUsage * os.cpus().length]);
    const page = await js(`({ s: (performance.now() - window.__perf.at) / 1000, app: window.__sonusRenders.app, playing: !(document.querySelector('audio')?.paused ?? true) })`);
    const hidden = await win.webContents.executeJavaScript('document.hidden');
    const drawn = (await drawnIn()) - from;
    return {
      playing: page.playing,
      cpu: round(cpu.reduce((s, [, v]) => s + v, 0)),
      cpuByProcess: Object.fromEntries([...new Set(cpu.map(([t]) => t))].map((t) => [t, round(cpu.filter(([k]) => k === t).reduce((s, [, v]) => s + v, 0))])),
      gpu: gpu.length ? round(gpu.reduce((s, v) => s + v, 0) / gpu.length) : null,
      appRedrawsPerSec: round(page.app / page.s, 2),
      backgroundFramesPerSec: round(drawn / page.s),
      // what spoils a run: a hand on the Mac, or a window that covers this one
      ...(powerMonitor.getSystemIdleTime() * 1000 < SAMPLE_MS ? { macInUse: true } : null), ...(hidden ? { covered: true } : null),
    };
  };
  // One reading can be 70 MB off (the graphics process takes and gives back in steps): the middle of seven, over 18s.
  const steadyMemoryMb = async () => {
    const all = [];
    for (let i = 0; i < 7; i++) { if (i) await sleep(3000); all.push(await memoryMb()); }
    const size = (m) => m.footprint ?? m.workingSet;
    all.sort((a, b) => size(a) - size(b));
    return { ...all[3], lowest: size(all[0]), highest: size(all[6]) };
  };
  const view = async (name) => { await js(`window.__sonusTest.setView('${name}')`); await sleep(2500); };
  const play = async (on) => {
    await js(on ? `(async () => { const a = document.querySelector('audio'); a.muted = true; a.currentTime = 0; await a.play(); })()` : `document.querySelector('audio').pause()`);
    await sleep(1500);
  };

  // What the GPU is busy with while a song plays: the same page with one thing taken away at a time.
  // The plain page is measured first and last, so drift (heat, another app) shows.
  if (mode === 'why') {
    const css = {
      noBackdropBlur: '* { backdrop-filter: none !important; }',
      noBlurFilters: '* { filter: none !important; }',
      noColourBackground: '.liquid-cover-canvas, .nx-stage { display: none !important; }',
      noCssAnimations: '*, *::before, *::after { animation: none !important; transition: none !important; }',
      noneOfThose: '* { backdrop-filter: none !important; filter: none !important; } *, *::before, *::after { animation: none !important; transition: none !important; } .liquid-cover-canvas, .nx-stage { display: none !important; }',
    };
    const gpuNow = async () => {
      await sleep(1000);
      const all = [];
      for (let i = 0; i < 6; i++) { const g = await gpuPercent(); if (g !== null) all.push(g); await sleep(300); }
      return all.length ? round(all.reduce((s, v) => s + v, 0) / all.length) : null;
    };
    const without = async (name) => {
      const key = await mainWindow.webContents.insertCSS(css[name]);
      const g = await gpuNow();
      await mainWindow.webContents.removeInsertedCSS(key);
      return g;
    };
    result.why = {};
    app.focus({ steal: true });
    for (const page of ['library', 'now_playing']) {
      await view(page);
      await play(true);
      const out = { asIs: await gpuNow() };
      for (const name of Object.keys(css)) out[name] = await without(name);
      mainWindow.setHasShadow(false); out.noWindowShadow = await gpuNow();
      const newLook = await js(`!!document.querySelector('.nx')`); // (it has no window glass of its own)
      setWindowGlass(false); out.noShadowNoGlass = await gpuNow();
      mainWindow.setHasShadow(true); out.noWindowGlass = await gpuNow();
      setWindowGlass(true); out.withWindowGlass = await gpuNow();
      setWindowGlass(!newLook);
      out.asIsAgain = await gpuNow();
      await play(false);
      out.paused = await gpuNow();
      result.why[page] = out;
      // which CSS animations are running, by class and name (each one keeps the page drawing)
      await play(true);
      out.running = await js(`[...new Set(document.getAnimations().filter((a) => a.playState === 'running').map((a) => (a.effect?.target?.className || a.effect?.target?.tagName || '?') + ': ' + (a.animationName || a.transitionProperty || 'script')))].slice(0, 12)`);
      await play(false);
    }
    print();
    return;
  }

  // The small player in each size, with the looks that draw the most. The Card is measured first and last,
  // so drift shows. (Measured before: a solid window, and one never slowed down, cost the same.)
  if (mode === 'small') {
    const rounds = [['card', 'full'], ['card', 'vinyl'], ['square', 'framed'], ['compact', 'vinyl'], ['card', 'lyrics'], ['card', 'full']];
    // How promptly this page is woken, in ms: a run of display frames, a 26ms timer, and one frame asked
    // for after a rest. (The picture needs all three: stage.js.)
    const pace = `(async () => {
      const mid = (a) => Math.round(a.sort((x, y) => x - y)[Math.floor(a.length / 2)] * 10) / 10, raf = () => new Promise(requestAnimationFrame), wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const frames = [], timers = [], firsts = []; let t = await raf();
      for (let i = 0; i < 60; i++) { const n = await raf(); frames.push(n - t); t = n; }
      for (let i = 0; i < 25; i++) { let a = performance.now(); await wait(26); const b = performance.now(); timers.push(b - a); await raf(); firsts.push(performance.now() - b); }
      return { frame: mid(frames), timer26: mid(timers), firstFrame: mid(firsts), focused: document.hasFocus(), hidden: document.hidden };
    })()`;
    app.focus({ steal: true });
    mainWindow.hide(); await sleep(1500);
    result.idle = await watch();
    mainWindow.show(); mainWindow.focus();
    await view('now_playing');
    await play(true);
    result.bigWindow = { playing: await watch(), pace: await js(pace), memoryMb: await steadyMemoryMb() };
    result.small = {};
    for (const [i, [size, look]] of rounds.entries()) {
      const words = look === 'lyrics';
      const win = await smallPlayer.open({ size, lyrics: words });
      smallPlayer.setLook(words ? 'full' : look);
      await play(true);
      await sleep(2000);
      const out = { shown: win.isVisible() && !mainWindow.isVisible(), playing: await watch(win), pace: await win.webContents.executeJavaScript(pace, true) };
      if (size === 'card') {
        out.memoryMb = await steadyMemoryMb();
        await play(false);
        await sleep(2000);
        out.paused = await watch(win);
      }
      result.small[`${i + 1} ${size} ${look}`] = out;
      if (words) smallPlayer.toggleLyrics();
      await smallPlayer.close();
      await sleep(1500);
    }
    // the Dock player: no picture of its own to count
    await enterStripMode();
    await play(true);
    await sleep(3000);
    result.dock = { shown: getStripWindow()?.isVisible() && !mainWindow.isVisible(), playing: await watch() };
    await play(false);
    await sleep(2000);
    result.dock.paused = await watch();
    print();
    return;
  }

  // Now Playing in each of its looks, the cover alone and beside its lyrics.
  if (mode === 'looks') {
    app.focus({ steal: true });
    mainWindow.hide(); await sleep(1500);
    result.idle = await watch();
    mainWindow.show(); mainWindow.focus();
    await play(true);
    result.looks = {};
    const pick = (label) => js(`(async () => { document.querySelector('[data-look][aria-haspopup]').click(); await new Promise((r) => setTimeout(r, 300)); [...document.querySelectorAll('.nx-menu button')].find((b) => b.textContent === '${label}').click(); })()`);
    for (const look of ['Full Cover', 'Framed', 'Vinyl', 'Minimal']) for (const words of [false, true]) {
      await view('now_playing'); // (with its lyrics, when there are any)
      await pick(look);
      if (!words) await js(`document.querySelector('.nx-b--lyrics').click()`);
      await sleep(2500);
      const panel = await js(`document.querySelector('.nx').dataset.panel`);
      result.looks[`${look}, ${panel}`] = await watch();
    }
    await play(false); await sleep(2000);
    result.paused = await watch();
    print();
    return;
  }

  // The new design's other screens: Listen, Care and the three Chill scenes, then 20,000 songs added to an empty library.
  if (mode === 'screens' || mode === 'chill') { // (`chill`: only its scenes)
    const openMs = (name, ready) => js(`new Promise((done) => { const t = performance.now(); window.__sonusTest.setView('${name}'); const look = () => requestAnimationFrame(() => (document.querySelector('${ready}') ? setTimeout(() => done(Math.round(performance.now() - t))) : performance.now() - t > 8000 ? done(null) : look())); look(); })`);
    const until = async (code, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(code)) return true; await sleep(100); } return false; };
    app.focus({ steal: true });
    mainWindow.hide(); await sleep(1500);
    result.idle = await watch();
    mainWindow.show(); mainWindow.focus();
    mainWindow.setContentSize(1280, 800);
    await play(true);
    result.screens = {};
    for (const [name, ready] of mode === 'chill' ? [] : [['listen', '.nx-listen h2'], ['care', '.nx-care-gaps']]) {
      const out = { openMs: await openMs(name, ready) };
      await sleep(2500);
      out.playing = await watch();
      if (name === 'listen') out.moving = await js(`(() => { const el = document.querySelector('.nx-listen .nx-wall-room'); if (!el) return null; let n = 0; return window.__perf.frames(5000, () => { el.dispatchEvent(new WheelEvent('wheel', { deltaX: n++ < 300 ? 40 : -40 })); }); })()`);
      out.memoryMb = await steadyMemoryMb();
      await play(false);
      out.paused = await watch();
      await play(true);
      result.screens[name] = out;
      await view('library');
    }
    for (const scene of ['turntable', 'beach', 'room']) {
      await js(`localStorage.setItem('sonus.chillScene', '${scene}'); window.__sonusTest.setView('now'); 0`);
      await until(`!!document.querySelector('[data-chill]')`, 5000);
      await js(`document.querySelector('[data-chill]').click()`);
      const shown = await until(`!!document.querySelector('[data-chill-state="ready"]')`, 12000);
      await sleep(3000);
      const out = { shown, playing: await watch(), frames: await js('window.__perf.frames(3000)'), memoryMb: await steadyMemoryMb() };
      await play(false); await sleep(2000);
      out.paused = await watch();
      await play(true);
      result.screens[`chill ${scene}`] = out;
      await view('library');
    }
    if (mode === 'chill') { print(); return; }
    // (new names of the same small file: reading a real collection from a disk takes longer)
    await play(false);
    await js(`(() => { const t = window.__sonusTest; t.act('remove', t.getLibrary().map((x) => x.filePath)); return 0; })()`);
    await until(`window.__sonusTest.getLibrary().length === 0`, 10000);
    const folder = process.argv.find((a) => a.startsWith('--perf-add='))?.slice('--perf-add='.length);
    await js(`window.__slow = { on: true, worst: 0, over100: 0 }; (() => { let last = performance.now(); const tick = () => { const now = performance.now(), d = now - last; last = now; window.__slow.worst = Math.max(window.__slow.worst, Math.round(d)); if (d > 100) window.__slow.over100++; if (window.__slow.on) requestAnimationFrame(tick); }; requestAnimationFrame(tick); })(); window.__sonusTest.setView('listen'); window.electronAPI.addMusic([${JSON.stringify(folder)}]); 0`);
    const at = Date.now();
    let mainWorst = 0, was = Date.now();
    const beat = setInterval(() => { mainWorst = Math.max(mainWorst, Date.now() - was - 20); was = Date.now(); }, 20);
    const all = await until(`window.__sonusTest.getLibrary().length >= ${result.songs}`, 240000);
    result.adding = { all, songs: await js('window.__sonusTest.getLibrary().length'), seconds: round((Date.now() - at) / 1000) };
    await sleep(3000);
    clearInterval(beat);
    Object.assign(result.adding, { mainStoodStillMs: mainWorst, page: await js(`(window.__slow.on = false, window.__slow)`), memoryMb: await steadyMemoryMb() });
    print();
    return;
  }

  // Now Playing alone for half a minute, with the timed lyrics moving: does memory grow, and where.
  if (mode === 'lyrics') {
    app.focus({ steal: true });
    await view('now_playing');
    await play(true);
    result.lyrics = [];
    for (let i = 0; i < 5; i++) {
      const gpu = [];
      for (let k = 0; k < 10; k++) { await sleep(500); const g = await gpuPercent(); if (g !== null) gpu.push(g); }
      result.lyrics.push({ gpu: gpu.length ? round(gpu.reduce((s, v) => s + v, 0) / gpu.length) : null, ...(await memoryMb()) });
    }
    print();
    return;
  }

  const states = {};
  app.focus({ steal: true });
  mainWindow.hide(); await sleep(1500);
  states.idle = await watch();             // nothing on screen, nothing playing: the floor for `gpu`
  mainWindow.show(); mainWindow.focus();
  await view('library');
  states.libraryPaused = await watch();
  await play(true);
  states.libraryPlaying = await watch();
  const scroll = `(() => { const el = (document.querySelector('.nx-list') || document.querySelector('.scrollable')); let dir = 1; el.scrollTop = 0;
    return window.__perf.frames(5000, () => { el.scrollTop += 60 * dir; }); })()`;
  result.scroll = { ...(await js(scroll)), movedPx: await js(`(document.querySelector('.nx-list') || document.querySelector('.scrollable')).scrollTop`) };
  await view('now_playing');
  states.nowPlayingPlaying = await watch();
  result.nowPlayingFrames = await js('window.__perf.frames(3000)');
  // (the new design) with Up next beside the song, the whole library to come
  if (await js(`!!document.querySelector('.nx-b--upnext')`)) {
    const press = `document.querySelector('.nx-b--upnext').click()`;
    result.upNextOpenMs = await js(`new Promise((done) => { const t = performance.now(); ${press}; const look = () => requestAnimationFrame(() => (document.querySelector('.nx-up .nx-row') ? done(Math.round(performance.now() - t)) : performance.now() - t > 5000 ? done(null) : look())); look(); })`);
    await sleep(2500);
    states.upNextPlaying = await watch();
    // (the GPU's share jumps by itself within a run: several readings each way, not one)
    const readings = async () => { const all = []; for (let i = 0; i < 6; i++) { const m = await memoryMb(); all.push(m.footprint ?? m.workingSet); await sleep(4000); } return all; };
    result.memoryWithUpNext = await readings();
    await js(press); await sleep(1500);
    result.memoryWithoutUpNext = await readings();
  }
  result.memoryMb = {
    ...(await steadyMemoryMb()),
    pageHeap: round(await js('performance.memory.usedJSHeapSize') / 1048576, 0),
    mainHeap: round(process.memoryUsage().heapUsed / 1048576, 0),
  };
  // The new design's wall of covers: at rest, moving, and what it takes and gives back.
  if (await js(`!!document.querySelector('.nx')`)) {
    await view('wall');
    await sleep(2000); // (its covers are in)
    states.wallPlaying = await watch();
    result.wallMemoryMb = await steadyMemoryMb();
    // (the pointer on the covers, where it is for anyone who scrolls them)
    const [w, h] = mainWindow.getContentSize();
    mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(w * 0.6), y: Math.round(h * 0.45) });
    result.wallMoving = await js(`(() => { const el = document.querySelector('.nx-wall-room'); let n = 0; return window.__perf.frames(5000, () => { el.dispatchEvent(new WheelEvent('wheel', { deltaX: n++ < 300 ? 40 : -40 })); }); })()`);
    const drawn = await js('window.__perf.drawn()');
    await js(`(() => { const el = document.querySelector('.nx-wall-room'); window.__push = setInterval(() => el.dispatchEvent(new WheelEvent('wheel', { deltaX: 60 })), 16); })()`);
    await sleep(4000);
    await js('clearInterval(window.__push)');
    result.wallDrawsPerSec = round((await js('window.__perf.drawn()') - drawn) / 4);
    await play(false);
    states.wallPaused = await watch();
    await play(true);
    // Its pages: the grid of albums scrolled through the whole library, and a genre's, with its long row of covers.
    await view('albums');
    result.albumsScroll = await js(scroll);
    await view('genre:rock');
    states.genrePlaying = await watch();
    result.genreScroll = await js(scroll);
    // Search everything (⌘K): how soon it is there, each letter, and what its glass costs while it stays open.
    result.searchMs = await js(`(async () => { const drawn = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r))), out = {}; let t = performance.now();
      document.querySelector('.nx-place--find').click(); await drawn(); out.open = Math.round(performance.now() - t);
      const field = document.querySelector('.nx-finder input'), set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; out.letters = [];
      for (const v of ['s', 'so', 'son', 'song']) { t = performance.now(); set.call(field, v); field.dispatchEvent(new Event('input', { bubbles: true })); await drawn(); out.letters.push(Math.round(performance.now() - t)); } return out; })()`);
    states.searchPlaying = await watch();
    await js(`document.querySelector('.nx-dialog').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); 0`);
    await view('now_playing');
    await sleep(3000);
    result.memoryAfterWallMb = await steadyMemoryMb();
  }
  await play(false);
  states.nowPlayingPaused = await watch();
  await play(true);
  await enterStripMode();
  for (let i = 0; i < 50 && !(getStripWindow()?.isVisible() && !mainWindow.isVisible()); i++) await sleep(100);
  await sleep(1500);
  states.stripPlaying = { ...(await watch()), stripShown: !!getStripWindow()?.isVisible(), mainHidden: !mainWindow.isVisible() };
  result.states = states;
  print();
}
