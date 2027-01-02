// Speed measurements, started by scripts/measure-speed.mjs (`--perf=launch`, `full`, `why`, `small` or `screens`, with
// `--perf-profile=<throwaway folder>`). Runs inside the main process on that throwaway profile, prints
// one PERF_RESULT:{...} line and exits. It measures and never judges: nothing here passes or fails on a
// number. Unlike --smoke it leaves background throttling as users have it, because what the app does
// while hidden is one of the things measured.
import { execFile } from 'child_process';
import { promisify } from 'util';
import os from 'os';
import fs from 'fs';
import { app, contentTracing, screen, powerMonitor } from 'electron';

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
  if (process.platform !== 'darwin') return { footprint: null, workingSet, byProcess: Object.fromEntries(procs.map((p) => [p.type, round(p.memory.workingSetSize / 1024, 0)])) };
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

// What holds it, in Chromium's own words (its memory-infra report), in MB, by process: the parts over
// 1 MB, two names deep. The same memory can be named twice (the page's pictures are also the GPU's),
// so compare a part with itself, before and after, and never add them up. Asking costs memory itself, in
// every process, and that stays: what is measured after it reads 100 MB and more too high.
async function memoryParts() {
  await contentTracing.startRecording({ recording_mode: 'record-until-full', included_categories: ['disabled-by-default-memory-infra'], excluded_categories: ['*'],
    memory_dump_config: { triggers: [{ mode: 'detailed', periodic_interval_ms: 2000, min_time_between_dumps_ms: 2000, type: 'periodic_interval' }] } });
  await sleep(5000);
  const file = await contentTracing.stopRecording();
  const trace = fs.readFileSync(file);
  fs.rmSync(file, { force: true });
  // (Perfetto's own format: each field is its number and its value. Packet 73 is a memory report, its 3 a
  // process, and there 1 is the pid, 2 a part: 2 its name, 4 its size)
  function* fields(b) {
    let p = 0;
    const number = () => { let r = 0n; for (let s = 0n; ; s += 7n) { const c = b[p++]; r |= BigInt(c & 127) << s; if (c < 128) return r; } };
    while (p < b.length) {
      const key = Number(number()), kind = key & 7;
      if (kind === 0) yield [key >> 3, number()];
      else if (kind === 2) { const l = Number(number()); yield [key >> 3, b.subarray(p, p += l)]; }
      else if (kind === 1 || kind === 5) yield [key >> 3, b.subarray(p, p += kind === 1 ? 8 : 4)];
      else return;
    }
  }
  const types = Object.fromEntries(app.getAppMetrics().map((p) => [p.pid, p.type]));
  const out = {};
  for (const [n, packet] of fields(trace)) if (n === 1) for (const [m, report] of fields(packet)) if (m === 73) for (const [k, proc] of fields(report)) if (k === 3) {
    let pid = 0;
    const sizes = {}, pictures = {};
    for (const [f, v] of fields(proc)) {
      if (f === 1) pid = Number(v);
      if (f !== 2) continue;
      let name = '', size = 0;
      const says = {}; // (what the program says of a picture: whose it is, its size in pixels)
      for (const [i, x] of fields(v)) {
        if (i === 2) name = x.toString().replace(/0x[\da-f]+/gi, '#');
        if (i === 4) size = Number(x) / 1048576;
        if (i === 5) { const e = Object.fromEntries(fields(x)); if (e[1] && e[4]) says[e[1]] = e[4].toString(); }
      }
      if (/shared_image/.test(name)) { const key = `picture ${Object.entries(says).filter(([k]) => /label|dimension|size|type/.test(k)).map(([, x]) => x.replace(/_Pid:\d+/, '')).join(' ') || name.split('/').slice(0, 3).join('/')} ${round(size, 1)} MB each, how many`; if (size >= 0.25) pictures[key] = (pictures[key] ?? 0) + 1; continue; }
      if (name.split('/').length <= 4 && !name.startsWith('global/')) sizes[name] = (sizes[name] ?? 0) + size;
    }
    const big = Object.entries(sizes).filter(([, s]) => s >= 1).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([name, s]) => [name, round(s, 0)]);
    if (big.length) out[types[pid] ?? pid] = { ...pictures, ...Object.fromEntries(big) }; // (the last report stands)
  }
  return out;
}

// The Mac's own account of one process, in MB: graphics memory goes by IOSurface and IOAccelerator there.
async function kindsOfMemory() {
  if (process.platform !== 'darwin') return null;
  const out = {};
  for (const p of app.getAppMetrics()) {
    try {
      const { stdout } = await run('/usr/bin/footprint', [String(p.pid)]);
      const unit = { B: 1 / 1048576, KB: 1 / 1024, MB: 1, GB: 1024 };
      const rows = [...stdout.matchAll(/^\s*([\d.]+) ([KMG]?B)\s+[\d.]+ [KMG]?B\s+[\d.]+ [KMG]?B\s+\d+\s+(.+)$/gm)].map(([, n, u, name]) => [name.trim(), round(n * unit[u], 1)]);
      out[p.type] = rows.length ? Object.fromEntries(rows.filter(([, n]) => n >= 1).slice(0, 14)) : stdout.slice(0, 400);
    } catch (err) { out[p.type] = String(err.message).slice(0, 200); }
  }
  return out;
}

// Every region of the graphics process, the same kind and size counted together: 'kind size [what macOS says of it]': how many.
async function surfaces() {
  if (process.platform !== 'darwin') return null;
  const pid = app.getAppMetrics().find((p) => p.type === 'GPU').pid;
  const { stdout } = await run('/usr/bin/vmmap', ['-wide', String(pid)], { maxBuffer: 1 << 28 });
  const out = {}, mb = (v) => { const [, n, u] = /([\d.]+)([KMGB]?)/.exec(v) ?? [0, 0, 'K']; return n * { '': 1 / 1048576, B: 1 / 1048576, K: 1 / 1024, M: 1, G: 1024 }[u]; };
  for (const line of stdout.split('\n')) {
    const m = /^(\S.*?)\s+[0-9a-f]+-[0-9a-f]+\s+\[\s*(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\]\s*(.*)$/.exec(line);
    if (!m) continue;
    const size = round(mb(m[4]) + mb(m[5]), 1); // (written to, and swapped out: what the footprint counts)
    if (size < 0.5) continue;
    const key = `${m[1].trim()} ${size} ${m[6].replace(/^\S+\s+SM=\S+\s*/, '').replace(/0x[0-9a-f]+/g, '').replace(/SurfaceID:?\s*\S*/i, '').trim().slice(0, 60)}`.trim();
    out[key] = (out[key] ?? 0) + 1;
  }
  const total = ([k, n]) => n * Number(/ ([\d.]+)(?: |$)/.exec(k)?.[1] ?? 0);
  return Object.keys(out).length ? Object.fromEntries(Object.entries(out).sort((a, b) => total(b) - total(a)).slice(0, 30)) : stdout.slice(0, 1500);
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
  const counters = `window.__sonusRenders = { app: 0 };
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
    }; 0`;
  await js(counters);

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

  // One thing changed at a time while it runs, in rounds (one reading swings by 50 MB): whose graphics memory is it?
  if (mode === 'peel') {
    app.focus({ steal: true });
    result.peel = {};
    const steps = { asIs: '', lineInPage: '.nx-seek { will-change: auto !important; }', noLine: '.nx-seek { display: none !important; }',
      noFades: '* { mask-image: none !important; }', noLineOrFades: '.nx-seek { display: none !important; } * { mask-image: none !important; }', noPicture: '.nx-stage { display: none !important; }' };
    const read = async () => { await sleep(4500); const all = []; for (let i = 0; i < 3; i++) { all.push(await memoryMb()); await sleep(400); } const g = (m) => m.byProcess?.GPU ?? 0; all.sort((x, y) => g(x) - g(y)); return [all[1].footprint ?? all[1].workingSet, g(all[1])]; };
    for (const page of ['library', 'now_playing']) {
      const out = result.peel[page] = Object.fromEntries([...Object.keys(steps), 'paused'].map((k) => [k, []]));
      await view(page);
      for (let round = 0; round < 3; round++) {
        await play(true);
        for (const [name, css] of Object.entries(steps)) { const key = css && await mainWindow.webContents.insertCSS(css); out[name].push(await read()); if (key) await mainWindow.webContents.removeInsertedCSS(key); }
        await play(false); out.paused.push(await read());
      }
    }
    print();
    return;
  }

  // What macOS gives the graphics process whenever anything at all is drawn: the real pages, then bare pages with
  // next to nothing on them (measure-speed.mjs --floor).
  if (mode === 'floor') {
    app.focus({ steal: true });
    const out = result.floor = { engine: app.getGPUFeatureStatus() };
    const read = async (name) => { await sleep(4000); const all = []; for (let i = 0; i < 5; i++) { await sleep(1000); all.push(await memoryMb()); } const g = (m) => m.byProcess?.GPU ?? 0; all.sort((x, y) => g(x) - g(y));
      out[name] = { all: all[2].footprint ?? all[2].workingSet, gpu: g(all[2]), kinds: (await kindsOfMemory())?.GPU }; };
    out.webgl = await js(`new Promise((done) => { const c = document.createElement('canvas'); c.addEventListener('webglcontextcreationerror', (e) => done('no: ' + e.statusMessage)); const g = c.getContext('webgl2'); if (g) done('yes: ' + g.getParameter(g.VERSION)); setTimeout(() => done('no answer'), 1000); })`);
    await play(true);
    for (const page of ['library', 'now_playing']) { await view(page); const n = await js('window.__perf.drawn()'); await read(page); out[page].drawn = await js('window.__perf.drawn()') - n; }
    const line = `<p id="t">0:00</p><script>let n = 0; setInterval(() => { t.textContent = '0:' + n++; }, 250)</scr` + `ipt>`;
    const light = (w, h) => `<canvas id="c" width="${w}" height="${h}" style="width:100vw;height:100vh;position:absolute;inset:0;z-index:-1"></canvas><script>const g = c.getContext('webgl2'); let k = 0; setInterval(() => requestAnimationFrame(() => { k += .01; g?.clearColor(.2 + .1 * Math.sin(k), .1, .2, 1); g?.clear(g.COLOR_BUFFER_BIT); }), 33)</scr` + `ipt>`;
    const bare = { still: '<p>0:00</p>', line, light: light(1000, 700), lightWhole: light(2000, 1400), lineAndLight: line + light(1000, 700) };
    for (const [name, html] of Object.entries(bare)) { await mainWindow.loadURL('data:text/html,' + encodeURIComponent(`<body style="margin:0;background:#123;color:#fff">${html}`)); await read(name); }
    print();
    return;
  }

  // What the graphics process holds, one by one, while a song plays and once it is paused (measure-speed.mjs --surfaces).
  if (mode === 'surfaces') {
    app.focus({ steal: true });
    result.surfaces = {};
    const note = async (name) => { await sleep(4000); const { footprint, byProcess } = await memoryMb(); result.surfaces[name] = { footprint, gpu: byProcess?.GPU, vmmap: await surfaces().catch((err) => String(err.message).slice(0, 300)), kinds: (await kindsOfMemory())?.GPU }; };
    await play(true);
    await view('library'); await note('songs');
    await view('now_playing'); await note('now playing');
    await play(false); await note('now playing, paused');
    await play(true); // (its own names for them, last: the recording takes memory itself)
    for (const page of ['library', 'now_playing']) { await view(page); result.surfaces[`names in ${page}`] = await memoryParts(); }
    await play(false); await sleep(3000); result.surfaces['names, paused'] = await memoryParts();
    print();
    return;
  }

  // What holds the memory, page by page (measure-speed.mjs --memory).
  if (mode === 'memory') {
    app.focus({ steal: true });
    result.memory = {};
    const mb = (n) => round(n / 1048576, 0);
    const only = process.argv.find((a) => a.startsWith('--perf-pages='))?.split('=')[1].split(',');
    const note = async (name) => {
      if (only && !only.includes(name)) return;
      const main = process.memoryUsage(), page = await js('({ used: performance.memory.usedJSHeapSize, kept: performance.memory.totalJSHeapSize })');
      result.memory[name] = { ...(await steadyMemoryMb()), picture: await js(`(({ width, height }) => width + 'x' + height)(document.querySelector('.nx-stage'))`),
        mainScript: { used: mb(main.heapUsed), kept: mb(main.heapTotal), outside: mb(main.external), all: mb(main.rss) }, pageScript: { used: mb(page.used), kept: mb(page.kept) },
        kinds: await kindsOfMemory(), ...(process.argv.includes('--perf-parts') ? { parts: await memoryParts() } : null) };
    };
    const scrolled = `(() => { const el = document.querySelector('.nx-list'); el.scrollTop = 0; return window.__perf.frames(5000, () => { el.scrollTop += 60; }); })()`;
    await play(true);
    await view('library'); await note('songs');
    await view('now_playing'); await note('now playing');
    await view('wall'); await sleep(2000); await note('wall');
    await view('albums'); await js(scrolled); await note('albums, scrolled');
    await view('genre:rock'); await js(scrolled); await note('a genre, scrolled');
    await view('now_playing'); await note('now playing again');
    print();
    return;
  }

  // The same two pages in an app that never had one of its things (`--perf-without=`): a launch of its own
  // for each, since the graphics process does not give everything back.
  if (mode === 'without') {
    const name = process.argv.find((a) => a.startsWith('--perf-without='))?.split('=')[1];
    const style = (css) => `addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.append(s); });`;
    const before = {
      nothing: '',
      picture: `{ const real = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...a) { return kind === 'webgl2' ? null : real.call(this, kind, ...a); }; }`,
      beat: 'delete HTMLMediaElement.prototype.captureStream;',
      covers: style('img { display: none !important; }'),
      blur: style('* { backdrop-filter: none !important; filter: none !important; }'),
    };
    app.focus({ steal: true });
    const short = async () => { const all = []; for (let i = 0; i < 5; i++) { await sleep(2000); all.push(await memoryMb()); } all.sort((a, b) => (a.footprint ?? a.workingSet) - (b.footprint ?? b.workingSet)); return all[2]; };
    if (name === 'page') { await mainWindow.loadURL('about:blank'); result.blank = await short(); print(); return; }
    const { debugger: dbg } = mainWindow.webContents;
    dbg.attach();
    await dbg.sendCommand('Page.enable');
    await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: before[name] });
    await new Promise((res) => { mainWindow.webContents.once('did-finish-load', res); mainWindow.webContents.reload(); });
    await js(`new Promise((res) => { const look = () => (window.__sonusTest?.getLibrary().length && document.querySelector('audio') ? res(0) : setTimeout(look, 50)); look(); })`);
    dbg.detach();
    await js(counters);
    await sleep(3000);
    await play(true);
    await view('library'); result.songs = await short();
    if (name === 'nothing') {
      result.songsGpu = (await watch()).gpu;
      result.scroll = await js(`window.__perf.frames(4000, () => { document.querySelector('.nx-list').scrollTop += 60; })`);
    }
    await view('now_playing'); result.nowPlaying = await short();
    if (result.scroll) result.nowPlayingGpu = (await watch()).gpu;
    result.drawn = await js('Number(document.querySelector(".nx-stage")?.dataset.frames ?? 0)'); // (0 without the picture)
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
