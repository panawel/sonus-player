// Automated smoke test, driven by `electron . --smoke` (see scripts/smoke.mjs).
// Runs inside the main process against an isolated temp userData dir, exercises
// the real parse → thumbnail → protocol pipeline plus renderer assertions via
// executeJavaScript, prints one JSON line prefixed SMOKE_RESULT:, then exits.

import path from 'path';
import fs from 'fs/promises';
import fsSync from 'fs';
import os from 'os';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import { app, screen, Menu, dialog } from 'electron';
import * as mm from 'music-metadata';
import { readLyrics } from './lyrics.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function runSmoke({ mainWindow, parseFilePaths, getStore, loadLibraryState, seedOpenFileBatch, getOpenFileFlushCount, openTagEditor, getTagEditorWindow, getStripWindow, smallPlayer, dockMenu, prepareMainForQuit, readSession }) {
  const failures = [];
  const consoleErrors = [];
  // Numbers the suite measures but deliberately does not turn into pass/fail.
  // Hardware this app must run on spans an M-series Mac and a 2017 Intel iMac;
  // a threshold strict enough to be meaningful on one is a false failure on the
  // other, and a red build that everyone learns to ignore hides real
  // regressions. These are reported for a human to judge.
  const metrics = {};
  const check = (cond, label) => { if (!cond) failures.push(label); };

  // Fixed-duration sleeps are the suite's synchronisation primitive, and they
  // encode the speed of the machine they were written on (Apple Silicon).
  // Running the x86_64 slice under Rosetta (~1.8x slower) made four different
  // assertions fail across four runs - never the same two twice, which is the
  // signature of a harness race rather than a real defect. A 2017 Intel iMac,
  // which is the whole point of the universal build, is slower again.
  //
  // Two mitigations, in order of preference:
  //   1. waitFor() below - poll for the state an assertion depends on, so
  //      machine speed stops mattering entirely. Used at every point where a
  //      sleep gates a check().
  //   2. SLOW - a blunt multiplier for the remaining "let things settle"
  //      sleeps. Auto-detects Rosetta; override with SONUS_SMOKE_SLOW=<n>
  //      on genuinely slow native hardware.
  let SLOW = Number(process.env.SONUS_SMOKE_SLOW) || 0;
  if (!SLOW) {
    try {
      SLOW = execSync('sysctl -in sysctl.proc_translated 2>/dev/null').toString().trim() === '1' ? 2.5 : 1;
    } catch { SLOW = 1; }
  }
  const sleep = (ms) => new Promise(r => setTimeout(r, Math.round(ms * SLOW)));

  // Run just some sections while developing: `npx electron . --smoke --only=menus,mini`
  // (or SONUS_SMOKE_ONLY=menus,mini). Every check inside a chosen section runs
  // exactly as in the full suite - nothing is weakened - the others are simply
  // not run, so a filtered pass proves nothing about them. The result is marked
  // `partial: true` and a notice is printed: only a run with no filter is the
  // gate before a build or release. A mistyped name is a failure, never a silent
  // skip (a filter that matches nothing would otherwise report success).
  const SECTIONS = ['tracklist', 'header', 'mini', 'menus', 'adddialog', 'split', 'strip', 'listrows', 'chillend', 'chillswitch', 'tagwrite', 'folder', 'writers', 'reindex',
    'fileopen', 'save-playing', 'reopen', 'tageditor', 'tags', 'bench', 'frames', 'mix', 'queue', 'missing', 'shell', 'next', 'lyrics', 'library', 'pages', 'find', 'wall', 'small', 'upnext', 'sets', 'chill', 'addmusic', 'care', 'listen', 'session'];
  const only = (process.argv.find(a => a.startsWith('--only='))?.slice('--only='.length) ?? process.env.SONUS_SMOKE_ONLY ?? '')
    .split(',').map(s => s.trim()).filter(Boolean);
  for (const name of only.filter(s => !SECTIONS.includes(s))) {
    failures.push(`unknown smoke section "${name}" (known: ${SECTIONS.join(', ')})`);
  }
  const wants = (name) => only.length === 0 || only.includes(name);

  // Poll a renderer-side expression until it satisfies `predicate`, or give up.
  // Returns the last value either way, so the caller's check() still runs and
  // still fails on timeout - this changes WHEN an assertion is evaluated, never
  // WHAT it asserts.
  // Stamped onto every SMOKE_RESULT line. A universal build produces one binary
  // that can execute as either architecture, so a bare pass/fail cannot tell you
  // WHICH slice was exercised - and the same JSON coming back from another Mac
  // is unattributable without this. `translated` distinguishes a real Intel Mac
  // from the x86_64 slice running under Rosetta on Apple Silicon.
  const envInfo = () => {
    let translated = false;
    try {
      translated = execSync('sysctl -in sysctl.proc_translated 2>/dev/null').toString().trim() === '1';
    } catch { /* not macOS, or sysctl unavailable */ }
    return {
      arch: process.arch,
      platform: process.platform,
      osRelease: os.release(),
      translated,
      slowFactor: SLOW,
      electron: process.versions.electron,
    };
  };

  const waitFor = async (expression, predicate, { timeout = 10000, interval = 100 } = {}) => {
    const deadline = Date.now() + timeout * SLOW;
    let last;
    for (;;) {
      try {
        last = await mainWindow.webContents.executeJavaScript(expression, true);
        if (predicate(last)) return last;
      } catch (err) {
        last = { __error: String(err) };
      }
      if (Date.now() >= deadline) return last;
      await new Promise(r => setTimeout(r, interval));
    }
  };

  mainWindow.webContents.on('console-message', (event) => {
    if (event.level === 'error') consoleErrors.push(event.message);
  });

  // ── Cold-launch ordering (npx electron . --smoke --open-file=<path> …) ────
  // The seeded arbitration cases further down inject an already-settled batch,
  // which deliberately sidesteps the one timing assumption this refactor rests
  // on: that a real cold launch calls library:load *before* the renderer is
  // ready, so the batch is consumed there rather than flushed. This mode
  // exercises that real sequence end to end - open-file queued before the
  // window exists, real settle timer, real renderer mount - and then exits.
  const cliOpened = process.argv.filter(a => a.startsWith('--open-file=')).map(a => a.slice('--open-file='.length));
  if (cliOpened.length > 0) {
    try {
      await sleep(800); // let the launch settle: parse + first paint
      const expected = [...cliOpened].sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, { numeric: true }));
      const state = await mainWindow.webContents.executeJavaScript(`
        (() => {
          if (!window.__sonusTest) return { noHook: true };
          return {
            lib: window.__sonusTest.getLibrary().map(t => t.filePath),
            view: window.__sonusTest.getView(),
            visitors: window.__sonusTest.getSession().visitors,
            src: document.querySelector('audio')?.src ?? '',
          };
        })()
      `, true);
      if (state.noHook) {
        failures.push('test hook (?test=1) not present in renderer');
      } else {
        check(state.lib.length === 0 && state.visitors.join('|') === expected.join('|'), `cold launch plays the opened batch and adds nothing to the library (${JSON.stringify(state)})`);
        check(state.src.endsWith(encodeURIComponent(path.basename(expected[0]))), `cold launch starts the first one (${state.src})`);
        check(state.view === 'now_playing', `cold launch shows the song (${state.view})`);
        // The whole point: the batch was resolved inside library:load, so the
        // renderer never rendered a session it was about to throw away.
        check(getOpenFileFlushCount() === 0, `cold launch consumed the batch in library:load, not the flush (flushes: ${getOpenFileFlushCount()})`);
      }
    } catch (err) {
      failures.push(`cold-launch ordering error: ${err.stack || err}`);
    }
    const realErrors = consoleErrors.filter(m => !/Autoplay|play\(\) failed|user didn't interact/i.test(m));
    if (realErrors.length > 0) failures.push(`renderer console errors: ${realErrors.join(' | ')}`);
    console.log('SMOKE_RESULT:' + JSON.stringify({ ok: failures.length === 0, failures, ...envInfo() }));
    app.exit(failures.length === 0 ? 0 : 1);
    return;
  }

  try {
    // 1. Parse the repo's fixture file through the real pipeline.
    const fixture = path.join(__dirname, '..', 'test-fixture.mp3');
    const tracks = await parseFilePaths([fixture]);
    check(tracks.length === 1, `fixture parsed (got ${tracks.length} tracks)`);
    const track = tracks[0];

    if (track) {
      check(typeof track.title === 'string' && track.title.length > 0, 'track has title');
      check(typeof track.duration === 'number' && track.duration > 0, 'track has duration');
      check(!('picture' in track), 'track carries no picture field');
      check(JSON.stringify(track).indexOf('data:image') === -1, 'no base64 image in track object');
      check(/^sonus-thumb:\/\/art\/[0-9a-f]{40}\.(jpg|png|gif|webp)\?v=[0-9a-f]{8}$/.test(track.thumb || ''), `thumb URL well-formed (${track.thumb})`);
      check(typeof track.dateAdded === 'number' && track.dateAdded > 0, 'dateAdded populated');
      check(track.playCount === 0 && track.lastPlayed === null, 'fresh play stats');

      // 2. Thumbnail file exists on disk and is a real JPEG under the size cap.
      if (track.thumb) {
        const name = new URL(track.thumb).pathname.replace(/^\//, '');
        const thumbFile = path.join(app.getPath('userData'), 'thumbs', name.slice(0, 2), name);
        try {
          const buf = await fs.readFile(thumbFile);
          check(buf[0] === 0xFF && buf[1] === 0xD8, 'thumb file is JPEG');
          check(buf.length < 200 * 1024, `thumb file small enough (${buf.length}B)`);
        } catch {
          failures.push('thumb file exists on disk');
        }
      }

      // 3. Index entry recorded; second parse served from cache (identical mtime path).
      const entry = getStore().getEntry(fixture);
      check(!!entry && entry.mtimeMs > 0, 'index entry recorded with mtime');
      const again = await parseFilePaths([fixture]);
      check(again[0]?.thumb === track.thumb, 'second parse served from index');

      // 4. Play stats round-trip.
      const s1 = getStore().recordPlay(fixture, 123456);
      check(s1.playCount === 1 && s1.lastPlayed === 123456, 'recordPlay increments');

      // 5. Renderer-side: protocol resolves, mounted DOM stays sane.
      const rendererResult = await mainWindow.webContents.executeJavaScript(`
        (async () => {
          const out = {};
          try {
            const res = await fetch(${JSON.stringify(track.thumb)});
            out.thumbStatus = res.status;
            out.thumbType = res.headers.get('content-type');
            const blob = await res.blob();
            out.thumbSize = blob.size;
          } catch (e) { out.thumbError = String(e); }
          out.hasRoot = !!document.getElementById('root');
          out.appMounted = document.querySelectorAll('.glass-panel').length > 0;
          return out;
        })()
      `, true);
      check(rendererResult.thumbStatus === 200, `renderer fetched thumb over sonus-thumb:// (status ${rendererResult.thumbStatus}, err ${rendererResult.thumbError || 'none'})`);
      check(rendererResult.thumbType === 'image/jpeg', `thumb content-type (${rendererResult.thumbType})`);
      check(rendererResult.thumbSize > 500, 'thumb has real bytes');
      check(rendererResult.appMounted, 'renderer app mounted');
    }
  } catch (err) {
    failures.push(`unexpected error: ${err.stack || err}`);
  }

  // ── Tracklist UI: inject a synthetic library and drive the DOM ────────────
  if (wants('tracklist')) try {
    const uiResult = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const out = {};
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        if (!window.__sonusTest) { out.noHook = true; return out; }

        // 2,000 synthetic tracks injected in REVERSE title order, so manual
        // order and title-ascending order are distinguishable.
        const tracks = [];
        for (let i = 1999; i >= 0; i--) {
          tracks.push({
            title: 'Song ' + String(i).padStart(4, '0'),
            artist: 'Artist ' + (i % 40), album: 'Album ' + (i % 120), albumArtist: '',
            year: 1980 + (i % 45), duration: 120 + (i % 300), genre: '',
            thumb: null, lyrics: i % 3 === 0 ? 'la la' : null,
            trackNumber: '', trackTotal: '', discNumber: '', discTotal: '',
            composer: '', comment: '', bpm: '', bitrate: 320, codecProfile: null,
            dateAdded: 1700000000000 + i * 1000, playCount: i % 7, lastPlayed: i % 2 ? 1700000000000 : null,
            filePath: '/fake/song-' + i + '.mp3',
          });
        }
        window.__sonusTest.setLibrary(tracks);
        await sleep(400);

        out.rowCount = document.querySelectorAll('.track-row').length;
        out.hasHeader = !!document.querySelector('.track-list-header');
        // 2k tracks, manual order → drag is allowed → grip handles visible.
        // (Also validates the selector the 20k bench uses to assert their absence.)
        out.hasGripAt2k = !!document.querySelector('.track-row svg.lucide-grip-vertical');
        const firstTitle = () => document.querySelector('.track-row')?.children[2]?.children[0]?.textContent;
        out.manualFirst = firstTitle();

        // The Title column cycles title↑ → title↓ → artist↑ → artist↓ → manual.
        const clickTitle = async () => {
          document.querySelectorAll('.track-header-label')[0]?.click();
          await sleep(320);
        };
        await clickTitle(); out.ascFirst = firstTitle();
        await clickTitle(); out.descFirst = firstTitle();
        await clickTitle(); await clickTitle();   // through the two artist steps
        await clickTitle(); out.backToManualFirst = firstTitle();

        // Keyboard: focus list, ArrowDown selects row 0
        const list = document.querySelector('.track-list');
        list?.focus();
        list?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        await sleep(150);
        out.selectedCount = document.querySelectorAll('.track-row.selected').length;

        // Details view runs on the same engine (no drag, per-open sort).
        // Poll for the view swap instead of assuming a fixed delay: 400ms was
        // enough on Apple Silicon and not under Rosetta, which read 0 rows and
        // failed an assertion that had nothing wrong with it.
        //
        // The condition must be FALSE before the transition. Waiting on
        // '.track-row' alone is not: the Library's own rows are still mounted,
        // so the loop exits on the first iteration and samples the DOM before
        // HomeDetailView has rendered. '.detail-play-button' (the hero's white
        // Play pill, see HomeDetailView.jsx) exists only in the detail view,
        // so it is the honest marker for "the swap actually happened" — a
        // class selector, not text, since HomeView has its own unrelated
        // "Play"/"Shuffle" buttons that plain text-matching would collide with.
        window.__sonusTest.openDetail({ type: 'artist', key: 'Artist 1' });
        const detailReady = () =>
          !!document.querySelector('.detail-play-button')
          && document.querySelectorAll('.track-row').length > 0;
        for (let i = 0; i < 120 && !detailReady(); i++) await sleep(50);
        out.detailRows = document.querySelectorAll('.track-row').length;
        out.detailHeader = !!document.querySelector('.track-list-header');
        out.detailHasPlayAll = !!document.querySelector('.detail-play-button');
        window.__sonusTest.closeDetail();
        window.__sonusTest.setView('library');
        await sleep(150);

        window.__sonusTest.setLibrary([]);
        await sleep(100);
        return out;
      })()
    `, true);

    if (uiResult.noHook) {
      failures.push('test hook (?test=1) not present in renderer');
    } else {
      check(uiResult.hasHeader, 'tracklist header rendered');
      check(uiResult.hasGripAt2k, 'drag handles present at 2k manual order (selector sanity)');
      check(uiResult.rowCount > 0 && uiResult.rowCount < 80, `mounted rows bounded under virtualization (${uiResult.rowCount} of 2000)`);
      check(uiResult.manualFirst === 'Song 1999', `manual order preserved (first: ${uiResult.manualFirst})`);
      check(uiResult.ascFirst === 'Song 0000', `title sort ascending (first: ${uiResult.ascFirst})`);
      check(uiResult.descFirst === 'Song 1999', `title sort descending (first: ${uiResult.descFirst})`);
      check(uiResult.backToManualFirst === 'Song 1999', `fifth click returns to manual (first: ${uiResult.backToManualFirst})`);
      check(uiResult.selectedCount === 1, `ArrowDown selects one row (${uiResult.selectedCount})`);
      check(uiResult.detailRows > 0 && uiResult.detailRows <= 60, `detail view renders bounded rows (${uiResult.detailRows})`);
      check(uiResult.detailHeader, 'detail view has sortable header');
      check(uiResult.detailHasPlayAll, 'detail view hero intact (Play button present)');
    }
  } catch (err) {
    failures.push(`tracklist UI test error: ${err.stack || err}`);
  }

  // ── Library column header: geometry, alignment, and isolation from scroll ──
  // Asserted numerically rather than by eye. The design rests on three
  // measurable claims: it reclaims vertical space, its labels stay over the
  // columns they sort, and — the whole point of moving it out of the scroll
  // container — no row can ever overlap it and it does not move when the list
  // scrolls. If a row can reach it, the header needs an opaque fill again and
  // the darkening problem is back.
  if (wants('header')) try {
    const barResult = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const out = {};
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        if (!window.__sonusTest) { out.noHook = true; return out; }
        window.__sonusTest.setView('library');

        const tracks = [];
        for (let i = 0; i < 300; i++) {
          tracks.push({
            title: 'Bar Song ' + String(i).padStart(3, '0'), artist: 'Artist ' + (i % 10),
            album: 'Album ' + (i % 20), albumArtist: '', year: 1990 + (i % 30),
            duration: 200 + (i % 100), genre: '', thumb: null, lyrics: null,
            trackNumber: '', trackTotal: '', discNumber: '', discTotal: '',
            composer: '', comment: '', bpm: '', bitrate: 320, codecProfile: null,
            dateAdded: 1700000000000 + i, playCount: 0, lastPlayed: null,
            filePath: '/bar/t' + i + '.mp3',
          });
        }
        window.__sonusTest.setLibrary(tracks);
        await sleep(500);

        const scroller = () => document.querySelector('.scrollable');
        const bar = () => document.querySelector('.track-list-header');
        const rows = () => [...document.querySelectorAll('.track-row')];

        scroller().scrollTop = 0;
        await sleep(300);

        out.barHeightRest = bar().offsetHeight;
        // The Library screen carries no title, song count or total duration
        // anywhere — guards against the identity line creeping back in and
        // against its CSS being left behind as dead rules.
        out.identityGone = !document.querySelector('.library-identity, .library-identity-title, .library-identity-meta');

        // Reclaimed space, measured from the panel's top edge — the header is no
        // longer inside the scroller, so a scroller-relative number is meaningless.
        const panel = document.querySelector('.glass-panel');
        const firstRow = rows()[0];
        out.panelTopToFirstRow = Math.round(
          firstRow.getBoundingClientRect().top - panel.getBoundingClientRect().top
        );
        out.panelTopToBar = Math.round(bar().getBoundingClientRect().top - panel.getBoundingClientRect().top);

        // Column alignment — the whole point of the two-tier structure.
        const labels = () => [...document.querySelectorAll('.track-header-label')];
        out.titleLabelX = Math.round(labels()[0].getBoundingClientRect().left);
        out.rowTitleX   = Math.round(firstRow.children[2].getBoundingClientRect().left);
        // Selected by label/class rather than position: Library's Duration
        // column no longer sits last now that ⋮ is a standalone trailing
        // slot and Album/Bitrate/Year/Genre can follow it.
        const timeLabel = labels().find(l => l.textContent.trim() === 'Time');
        out.timeLabelRight = Math.round(timeLabel.getBoundingClientRect().right);
        out.rowTimeRight   = Math.round(
          firstRow.querySelector('.track-row-duration').getBoundingClientRect().right
        );

        // Rows must be evenly pitched — a constant-offset scrollMargin error
        // would not show up here, but a broken virtualizer would.
        const tops = rows().slice(0, 6).map(r => Math.round(r.getBoundingClientRect().top));
        out.rowPitches = tops.slice(1).map((t, i) => t - tops[i]);

        // The Title column's five-step cycle, label text included — the label is
        // the only thing telling the user which state they're in.
        const titleLabel = () => labels()[0];
        out.cycle = [];
        for (let i = 0; i < 6; i++) {
          titleLabel().click();
          await sleep(320);
          // primary is the row's bold line. StackedCell promotes whichever of
          // title/artist is being sorted, so reading it also proves the flip.
          out.cycle.push({
            label: titleLabel().textContent.trim(),
            active: titleLabel().classList.contains('active'),
            primary: rows()[0].children[2].children[0].textContent,
            secondary: rows()[0].children[2].children[1]?.textContent ?? null,
          });
        }
        // Land back on manual for the remaining checks.
        titleLabel().click();
        await sleep(320);
        titleLabel().click();
        await sleep(320);
        titleLabel().click();
        await sleep(320);
        titleLabel().click();
        await sleep(350);
        out.settledManual = !titleLabel().classList.contains('active');

        // The header must be visually inert — no fill at ANY scroll position, so
        // it can never "turn dark" the way the sticky version did.
        const backdrop = (el) => {
          const s = getComputedStyle(el);
          const plain = s.getPropertyValue('backdrop-filter');
          const webkit = s.getPropertyValue('-webkit-backdrop-filter');
          return (plain && plain !== 'none' ? plain : webkit) || 'none';
        };
        out.bgAtRest = getComputedStyle(bar()).backgroundColor;
        out.barTopAtRest = Math.round(bar().getBoundingClientRect().top);

        scroller().scrollTop = 1500;
        await sleep(400);
        out.bgAfter = getComputedStyle(bar()).backgroundColor;
        out.blurAfter = backdrop(bar());
        out.barTopAfter = Math.round(bar().getBoundingClientRect().top);
        // Glassmorphism regression guard, and the reason it lives in the smoke
        // suite rather than a unit test: the bug only exists in the BUILT css.
        // Writing -webkit-backdrop-filter alongside the plain property makes
        // Vite's minifier keep only the -webkit- one, which Electron's Chromium
        // no longer supports — so every glass surface silently loses its blur in
        // the packaged app while still looking correct under the dev server.
        out.glassBlur = getComputedStyle(document.querySelector('.glass-panel')).getPropertyValue('backdrop-filter');
        out.barHeightScrolled = bar().offsetHeight;

        // Inter is bundled rather than fetched from Google. Same class of
        // silent failure as the blur above: if the woff2 assets don't resolve
        // under file:// in the packaged app, nothing errors — the UI just
        // quietly renders in -apple-system and looks subtly wrong. Load the
        // faces explicitly, then confirm they are genuinely usable.
        // NOT document.fonts.check(): it returns true for a family that does not
        // exist at all, because the text is still renderable via the fallback
        // chain. Verified — it answered true for '__SonusNoSuchFont__', which
        // would have made a "font loaded" assertion pass unconditionally.
        //
        // FontFace.status is the honest signal: it is 'loaded' only once the
        // woff2 actually resolved and parsed, and goes to 'error' when the URL
        // does not resolve, which is precisely the packaged-app failure mode
        // this guards against.
        await document.fonts.ready;
        await document.fonts.load('400 16px Inter');
        await document.fonts.load('700 16px Inter');
        const interFaces = [...document.fonts].filter(f => f.family === 'Inter');
        out.interFaces = interFaces.length;                                    // CSS shipped
        out.interLoadedFaces = interFaces.filter(f => f.status === 'loaded').length; // bytes resolved
        out.interErrorFaces = interFaces.filter(f => f.status === 'error').length;
        // Control: an absent family must enumerate to zero faces. If this ever
        // becomes non-zero the enumeration is not discriminating and the
        // assertions above are meaningless.
        out.bogusFaces = [...document.fonts].filter(f => f.family === '__SonusNoSuchFont__').length;
        out.bodyFont = getComputedStyle(document.body).fontFamily.split(',')[0].replace(/['"]/g, '').trim();
        // THE assertion for this design: nothing may be PAINTED over the header.
        // Deliberately a hit-test, not a rect comparison — getBoundingClientRect
        // still reports geometry for rows scrolled out of view and clipped by the
        // scroller, so a rect test flags invisible rows and proves nothing.
        const hitNames = () => {
          const br = bar().getBoundingClientRect();
          const y = br.top + br.height / 2;
          return [br.left + 40, br.left + br.width / 2, br.right - 40].map(x => {
            const el = document.elementFromPoint(x, y);
            if (!el) return 'null';
            if (el.closest('.track-row')) return 'ROW';
            return el.closest('.track-list-header') ? 'header' : 'other';
          });
        };
        out.headerHitTest = hitNames();
        // The scroll container itself must begin at or below the header's bottom.
        out.scrollerStartsBelowBar =
          scroller().getBoundingClientRect().top >= bar().getBoundingClientRect().bottom - 1;

        scroller().scrollTop = 0;
        await sleep(300);

        // Density's only entry point. Alignment must survive the switch, since
        // artSize 30 → 40 changes the leading spacer the labels are placed from.
        out.hasDensityToggle = !!document.querySelector('.track-header-density');
        document.querySelector('.track-header-density')?.click();
        await sleep(450);
        const cRow = rows()[0];
        out.comfortableBarHeight = bar().offsetHeight;
        out.comfortableTitleLabelX = Math.round(labels()[0].getBoundingClientRect().left);
        out.comfortableRowTitleX = Math.round(cRow.children[2].getBoundingClientRect().left);
        out.comfortableRowHeight = Math.round(cRow.getBoundingClientRect().height);
        document.querySelector('.track-header-density')?.click(); // restore compact
        await sleep(400);
        out.restoredRowHeight = Math.round(rows()[0].getBoundingClientRect().height);

        // The Sort dropdown is gone for good.
        out.sortChipGone = !document.querySelector('.track-header-sort-chip');

        // A search matching nothing must KEEP the bar (count + sort controls).
        // The search is the Library's own field: open it from the column header's 🔍.
        document.querySelector('.track-header-search')?.click();
        await sleep(300);
        const input = document.querySelector('[data-list-search] input');
        const nativeSet = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        nativeSet.call(input, 'zzz-no-such-track-zzz');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(400);
        out.barSurvivesEmptySearch = !!bar();
        out.emptySearchMessage = document.body.textContent.includes('No songs match');
        out.emptySearchRowCount = rows().length;
        nativeSet.call(input, '');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('.list-search-clear')?.click();   // (empty: closes the field)
        await sleep(400);

        // Detail views render the same hairline header, above their own scroller.
        window.__sonusTest.openDetail({ type: 'artist', key: 'Artist 1' });
        await sleep(500);
        out.detailBarHeight = document.querySelector('.track-list-header')?.offsetHeight ?? null;
        // Details has its own inner scroller, so it has its own scrollbar-gutter
        // question — measure it rather than assume Library's answer carries over.
        const dRow = document.querySelector('.track-row');
        const dLabels = [...document.querySelectorAll('.track-header-label')];
        if (dRow && dLabels.length) {
          out.detailTitleLabelX = Math.round(dLabels[0].getBoundingClientRect().left);
          out.detailRowTitleX = Math.round(dRow.children[2].getBoundingClientRect().left);
          // Selected by label/class rather than position: an artist detail
          // page now gets the same extra columns as Library, so Duration is
          // no longer necessarily the last header label or row child.
          const dTimeLabel = dLabels.find(l => l.textContent.trim() === 'Time');
          const dDurationCell = dRow.querySelector('.track-row-duration');
          out.detailTimeLabelRight = dTimeLabel ? Math.round(dTimeLabel.getBoundingClientRect().right) : null;
          out.detailRowTimeRight = dDurationCell ? Math.round(dDurationCell.getBoundingClientRect().right) : null;
        }
        window.__sonusTest.closeDetail();
        window.__sonusTest.setView('library');
        await sleep(300);

        // Empty library: no bar at all.
        window.__sonusTest.setLibrary([]);
        await sleep(350);
        out.emptyLibraryHasBar = !!document.querySelector('.track-list-header');
        out.emptyLibraryPrompt = document.body.textContent.includes('Drag and drop files here');
        return out;
      })()
    `, true);

    if (barResult.noHook) {
      failures.push('test hook (?test=1) not present in renderer');
    } else {
      const alpha = (rgb) => { const m = /rgba?\([^)]*?,\s*([\d.]+)\)$/.exec(rgb || ''); return m ? parseFloat(m[1]) : 1; };

      check(barResult.barHeightRest === 26, `header is a 26px hairline (${barResult.barHeightRest})`);
      check(barResult.identityGone, 'no Library title / song count / duration anywhere on the screen');

      // The card runs to the window top and reserves the 42px title strip itself:
      // 42 strip + 16 top padding + 26 header + 6 gap = 90.
      check(Math.abs(barResult.panelTopToFirstRow - 90) <= 3,
        `panel top → first row is ~90px (42px strip + 48), was 135px (${barResult.panelTopToFirstRow})`);

      // The five-step Title cycle, verified by what the user actually sees.
      const cyc = barResult.cycle || [];
      const step = (i) => cyc[i] || {};
      check(step(0).label === 'Title' && step(0).primary === 'Bar Song 000' && step(0).active,
        `click 1 → Title a–z (${step(0).label} / ${step(0).primary})`);
      check(step(1).label === 'Title' && step(1).primary === 'Bar Song 299' && step(1).active,
        `click 2 → Title z–a (${step(1).label} / ${step(1).primary})`);
      // Sorting by artist also promotes artist to the row's bold line.
      check(step(2).label === 'Artist' && step(2).primary === 'Artist 0' && step(2).active,
        `click 3 → label renames to Artist, a–z, row flips (${step(2).label} / ${step(2).primary})`);
      check(step(3).label === 'Artist' && step(3).primary === 'Artist 9' && step(3).active,
        `click 4 → Artist z–a (${step(3).label} / ${step(3).primary})`);
      check(step(4).label === 'Title' && step(4).primary === 'Bar Song 000' && !step(4).active,
        `click 5 → manual, label reverts with no arrow (${step(4).label}, active ${step(4).active})`);
      check(step(5).label === 'Title' && step(5).primary === 'Bar Song 000' && step(5).active,
        `click 6 → cycle loops back to Title a–z (${step(5).label})`);
      check(barResult.settledManual === true, 'cycle settles back on manual');

      check(barResult.titleLabelX === barResult.rowTitleX,
        `TITLE label sits over the row title column (label ${barResult.titleLabelX} vs row ${barResult.rowTitleX})`);
      check(barResult.timeLabelRight === barResult.rowTimeRight,
        `TIME label sits over the row duration column (label ${barResult.timeLabelRight} vs row ${barResult.rowTimeRight})`);
      check(barResult.rowPitches.every(p => p === 44),
        `compact rows evenly pitched at 44px (${barResult.rowPitches.join(',')})`);

      // The three that define this design: nothing behind it, it never moves,
      // and it never paints a fill (so it can never visibly darken).
      check(!(barResult.headerHitTest || []).includes('ROW'),
        `no row is painted over the header while scrolled (${(barResult.headerHitTest || []).join(',')})`);
      check(barResult.scrollerStartsBelowBar, 'the scroll container begins below the header');
      check(barResult.barTopAtRest === barResult.barTopAfter,
        `header does not move when the list scrolls (${barResult.barTopAtRest} → ${barResult.barTopAfter})`);
      check(alpha(barResult.bgAtRest) === 0 && alpha(barResult.bgAfter) === 0,
        `header stays fully transparent at every scroll position (${barResult.bgAtRest} → ${barResult.bgAfter})`);
      check(barResult.blurAfter === 'none',
        `header needs no backdrop blur, having nothing behind it (${barResult.blurAfter})`);
      check(/^blur\(/.test(barResult.glassBlur || ''),
        `.glass-panel has a real blur in the BUILT css — glassmorphism intact (${barResult.glassBlur})`);
      check(barResult.interFaces > 0,
        `Inter @font-face rules present in the built CSS (${barResult.interFaces} faces)`);
      check(barResult.interLoadedFaces > 0,
        `bundled Inter woff2 actually resolved under file:// — not silently falling back to a system font (${barResult.interLoadedFaces} loaded, ${barResult.interErrorFaces} errored)`);
      check(barResult.interErrorFaces === 0,
        `no Inter face failed to load (${barResult.interErrorFaces} errored)`);
      check(barResult.bogusFaces === 0,
        `font enumeration is discriminating — an absent family yields no faces (${barResult.bogusFaces})`);
      check(barResult.bodyFont === 'Inter', `body renders in Inter (${barResult.bodyFont})`);
      check(barResult.barHeightRest === barResult.barHeightScrolled,
        `header height constant while scrolling (${barResult.barHeightRest} → ${barResult.barHeightScrolled})`);

      check(barResult.sortChipGone, 'the Sort chip and its dropdown are gone');
      check(barResult.hasDensityToggle, 'density has an entry point in the header');
      check(barResult.comfortableRowHeight === 56, `density toggle took effect (row ${barResult.comfortableRowHeight}px)`);
      check(barResult.restoredRowHeight === 44, `density toggle switches back (row ${barResult.restoredRowHeight}px)`);
      check(barResult.comfortableBarHeight === 26, `header stays 26px in comfortable density (${barResult.comfortableBarHeight})`);
      check(barResult.comfortableTitleLabelX === barResult.comfortableRowTitleX,
        `alignment survives the density switch (label ${barResult.comfortableTitleLabelX} vs row ${barResult.comfortableRowTitleX})`);

      check(barResult.barSurvivesEmptySearch, 'bar survives a search that matches nothing');
      check(barResult.emptySearchMessage, 'empty search still shows its message');
      check(barResult.emptySearchRowCount === 0, `empty search renders no rows (${barResult.emptySearchRowCount})`);

      check(barResult.detailBarHeight === 26, `detail view renders the same 26px hairline (${barResult.detailBarHeight})`);
      check(barResult.detailTitleLabelX === barResult.detailRowTitleX,
        `detail Title label sits over its column (label ${barResult.detailTitleLabelX} vs row ${barResult.detailRowTitleX})`);
      check(barResult.detailTimeLabelRight === barResult.detailRowTimeRight,
        `detail Time label sits over its column (label ${barResult.detailTimeLabelRight} vs row ${barResult.detailRowTimeRight})`);

      check(barResult.emptyLibraryHasBar === false, 'empty library renders no bar');
      check(barResult.emptyLibraryPrompt, 'empty library still shows its prompt');
    }

    // The header has to survive the window's 700px minWidth
    // (electron/main.js). Driven from the main process because only it can
    // resize the window.
    const originalBounds = mainWindow.getBounds();
    mainWindow.setContentSize(700, 600);
    await sleep(600);
    const narrow = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        window.__sonusTest.setLibrary([{
          title: 'A Really Quite Long Track Title For Overflow', artist: 'Some Artist',
          album: 'Album', albumArtist: '', year: 2001, duration: 245, genre: '',
          thumb: null, lyrics: null, trackNumber: '', trackTotal: '', discNumber: '',
          discTotal: '', composer: '', comment: '', bpm: '', bitrate: 320,
          codecProfile: null, dateAdded: 1, playCount: 0, lastPlayed: null,
          filePath: '/narrow/a.mp3',
        }]);
        await sleep(500);
        const bar = document.querySelector('.track-list-header');
        const row = document.querySelector('.track-row');
        const label = document.querySelectorAll('.track-header-label')[0];
        return {
          height: bar.offsetHeight,
          // No internal overflow: the meta must ellipsize, not push layout wider.
          overflowX: bar.scrollWidth - bar.clientWidth,
          bodyOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          labelX: Math.round(label.getBoundingClientRect().left),
          rowTitleX: Math.round(row.children[2].getBoundingClientRect().left),
        };
      })()
    `, true);
    mainWindow.setBounds(originalBounds);
    await sleep(500);
    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.setLibrary([])`, true);
    await sleep(200);

    check(narrow.height === 26, `header stays 26px at the 700px minWidth (${narrow.height})`);
    check(narrow.overflowX <= 1, `bar does not overflow horizontally when narrow (${narrow.overflowX}px)`);
    check(narrow.bodyOverflow <= 1, `page does not scroll horizontally when narrow (${narrow.bodyOverflow}px)`);
    check(narrow.labelX === narrow.rowTitleX,
      `alignment holds at minWidth (label ${narrow.labelX} vs row ${narrow.rowTitleX})`);
  } catch (err) {
    failures.push(`library command bar error: ${err.stack || err}`);
  }

  // ── Mini player (window height <= MINI_LAYOUT_HEIGHT_BREAKPOINT, 420) ─────
  // Replaces the whole shell, which stays mounted underneath (hidden + inert)
  // so leaving mini mode returns to the same page. Driven from the main
  // process because only it can resize the window; plays a real file so the
  // transport controls act on a real <audio>.
  if (wants('mini')) try {
    const miniFile = path.join(app.getPath('userData'), 'smoke-mini.mp3');
    await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), miniFile);
    const miniOriginalBounds = mainWindow.getBounds();
    mainWindow.setContentSize(1000, 700);
    await sleep(500);
    await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const cv = document.createElement('canvas'); cv.width = 40; cv.height = 40;
        const cx = cv.getContext('2d'); cx.fillStyle = '#d03a8a'; cx.fillRect(0, 0, 40, 40);
        window.__sonusTest.setLibrary([{
          title: 'Mini Smoke Track', artist: 'Mini Artist', album: 'Album', albumArtist: '',
          year: 2001, duration: 20, genre: '', thumb: cv.toDataURL(), lyrics: null, trackNumber: '',
          trackTotal: '', discNumber: '', discTotal: '', composer: '', comment: '', bpm: '',
          bitrate: 320, codecProfile: null, dateAdded: 1, playCount: 0, lastPlayed: null,
          filePath: ${JSON.stringify(miniFile)},
        }]);
        window.__sonusTest.setView('library');
        await sleep(500);
        document.querySelector('.track-row').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      })()
    `, true);
    // The fixture is only 20s long; everything from here to the Chill blocks
    // runs longer than that under Rosetta (SLOW 2.5x), and an ended track left
    // the Chill turntable block with paused audio - a cascade of unrelated
    // failures that only showed on the Intel slice. Loop it from the start.
    await waitFor(`(() => { const a = document.querySelector('audio'); if (a) a.loop = true; return !!a && !a.paused; })()`, v => v === true);

    const miniMeasure = `(() => {
      const mp = document.querySelector('.mini-player');
      const panel = document.querySelector('.glass-panel');
      const base = { mini: !!mp, panelOpacity: getComputedStyle(panel).opacity, panelInert: panel.inert,
        pills: document.querySelectorAll('.player-pill, .player-pill-wrapper').length };
      if (!mp) return base;
      const inner = mp.querySelector('.mini-content').getBoundingClientRect();
      const hittable = (el) => { const b = el.getBoundingClientRect(); const h = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return h === el || el.contains(h); };
      // The expand button is also a <button>; the five transport controls are the rest.
      const buttons = Array.from(mp.querySelectorAll('button:not(.mini-restore-btn)'));
      return { ...base, buttonCount: buttons.length, buttonsHittable: buttons.every(hittable),
        seekHittable: hittable(mp.querySelector('input[type=range]')),
        // The seek line is 4px thick but must be grabbable from a ~24px box
        // (an earlier version shrank the input to its drawn height).
        seekHitBox: (() => { const r = mp.querySelector('input[type=range]'); const b = r.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2; return b.height >= 20 && document.elementFromPoint(x, y - 9) === r && document.elementFromPoint(x, y + 9) === r; })(),
        text: mp.textContent, fits: inner.top >= 0 && inner.bottom <= innerHeight && mp.scrollHeight <= mp.clientHeight,
        eqPlaying: !!mp.querySelector('.mini-eq--playing'),
        liquid: mp.querySelector('.liquid-cover')?.dataset.liquid ?? null,
        artGlow: (() => { const a = mp.querySelector('.np-artwork'); return !!a && a.style.boxShadow.includes('rgba('); })() };
    })()`;
    // Regression guard (unrelated to mini mode itself, but this block already
    // has the playing track that makes the floating pill appear): at ~1000px
    // wide the full-width pill reaches left under the detail hero's 35%-wide
    // column, and used to sit on top of its Play button. The hero's text block
    // now clears the pill by the same bottomClearance the track list uses.
    mainWindow.setContentSize(1000, 700);
    await sleep(400);
    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.openDetail({ type: 'artist', key: 'Mini Artist' })`, true);
    const heroPill = await waitFor(`(() => {
      const pill = document.querySelector('.player-pill');
      const play = document.querySelector('.detail-play-button');
      if (!pill || !play) return null;
      const a = pill.getBoundingClientRect(), b = play.getBoundingClientRect();
      return { gap: Math.round(a.top - b.bottom), overlap: a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top };
    })()`, v => v && typeof v.gap === 'number');
    check(heroPill && heroPill.overlap === false && heroPill.gap >= 8,
      `detail hero's Play button clears the floating pill at 1000px wide (gap ${heroPill?.gap}px, overlap ${heroPill?.overlap})`);
    // Every player has the same look: white seek lines glowing in the artwork's colour, a white
    // play disc with a dark icon (no more cyan-to-blue). The slider pseudo-elements' computed style
    // reads "none" in Chromium, so their rules are read out of the built stylesheet.
    const look = await mainWindow.webContents.executeJavaScript(`(() => {
      const rules = [];
      const walk = (list) => { for (const r of list) { if (r.cssRules && !r.selectorText) walk(r.cssRules); else if (r.selectorText) rules.push(r); } };
      for (const sheet of document.styleSheets) { try { walk(sheet.cssRules); } catch {} }
      const find = (sel) => rules.filter(r => r.selectorText.includes(sel)).map(r => r.cssText).join(' ');
      const tracks = ['.mini-seek-bar::-webkit-slider-runnable-track', '.wow-slider::-webkit-slider-runnable-track'].map(find);
      const pill = document.querySelector('.player-pill--bar .chill-seek-bar');
      const play = document.querySelector('.player-pill .play-pause-btn');
      const root = getComputedStyle(document.documentElement);
      return {
        tracks, cyan: tracks.some(t => /00f2fe|4facfe|rgb\\(0, ?242|rgb\\(79, ?172/i.test(t)),
        seekFill: root.getPropertyValue('--seek-fill'), artRgb: root.getPropertyValue('--art-rgb').trim(),
        pillFilter: pill ? getComputedStyle(pill).filter : null,
        playBg: play ? getComputedStyle(play).backgroundColor : null, playColor: play ? getComputedStyle(play).color : null,
      };
    })()`, true);
    // (the built CSS writes the whites as hex: #fff, #ffffffbf)
    check(look.tracks.every(t => /--seek-fill/.test(t)) && !look.cyan && /#fff\b|#ffffff|255, ?255, ?255/i.test(look.seekFill),
      `every seek line is white (no cyan-to-blue left): ${JSON.stringify(look.tracks.map(t => t.slice(0, 60)))}`);
    check(/drop-shadow/.test(look.pillFilter || '') && look.artRgb && (look.pillFilter || '').includes(look.artRgb.split(',')[0].trim()),
      `and glows in the artwork's colour (--art-rgb ${look.artRgb}; filter ${look.pillFilter})`);
    check(/rgba?\(255, 255, 255/.test(look.playBg || '') && !/rgba?\(255, 255, 255/.test(look.playColor || ''),
      `the play button is a white disc with a dark icon (${look.playBg}, icon ${look.playColor})`);
    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.closeDetail(); window.__sonusTest.setView('library')`, true);
    await sleep(300);

    // An empty Library must not scroll: its empty state used to carry a
    // marginTop that collapsed through a height:100% parent and overflowed the
    // scroller by exactly that margin (100px).
    {
      const execE = (c) => mainWindow.webContents.executeJavaScript(c, true);
      await execE(`window.__emptyLibBackup = window.__sonusTest.getLibrary(); window.__sonusTest.setView('library'); window.__sonusTest.setLibrary([])`);
      const emptyLib = await waitFor(`(() => { const s = document.querySelector('.scrollable'); return s && document.body.textContent.includes('Drag and drop files here') ? { sh: s.scrollHeight, ch: s.clientHeight } : null; })()`, v => !!v);
      check(emptyLib && emptyLib.sh <= emptyLib.ch, `an empty Library has nothing to scroll (scrollHeight ${emptyLib?.sh}, clientHeight ${emptyLib?.ch})`);
      await execE(`window.__sonusTest.setLibrary(window.__emptyLibBackup); delete window.__emptyLibBackup`);
      await waitFor(`window.__sonusTest.getLibrary().length`, v => v > 0);
    }

    // ── Search: the Library's own field, in its column header ───────────────
    // Opened by its 🔍, ⌘F (from any page: to the Library first) or by typing a letter; the list
    // itself filters (words in any order, accents ignored), the matched words light up, the count
    // shows, the other columns still sort; Esc clears then closes; leaving the Library clears it.
    // No search button in the title bar and no floating panel any more.
    const exec = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const searchFiles = ['coming', 'halo', 'pieces'].map((n) => path.join(app.getPath('userData'), `smoke-search-${n}.mp3`));
    for (const f of searchFiles) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    await exec(`(() => { window.__searchLibBackup = window.__sonusTest.getLibrary(); const base = window.__searchLibBackup[0];
      const mk = (title, artist, album, year, filePath) => ({ ...base, title, artist, album, year, filePath, dateAdded: base.dateAdded + 1 });
      window.__sonusTest.setLibrary([...window.__searchLibBackup,
        mk("I'm Coming for You", 'The Rasmus', 'Weirdo', 2024, ${JSON.stringify(searchFiles[0])}),
        mk('Halo Drive', 'Beyoncé', 'Midnight Rodeo', 2024, ${JSON.stringify(searchFiles[1])}),
        mk('Rest in Pieces', 'The Rasmus', 'Creatures of Chaos', 2025, ${JSON.stringify(searchFiles[2])})]);
      window.__sonusTest.setView('library'); return true; })()`);
    const total = await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v >= 4);
    const sField = `(() => { const f = document.querySelector('[data-list-search]'); if (!f) return null; const i = f.querySelector('input'); const lbl = document.querySelector('.track-header-title-zone .track-header-label');
      return { open: f.dataset.listSearch === 'open', value: i.value, focused: document.activeElement === i, count: f.querySelector('.list-search-count')?.textContent || '', titleShown: !!lbl && getComputedStyle(lbl).opacity === '1',
        rows: [...document.querySelectorAll('.track-list .track-row')].map(r => r.querySelector('div[style*="flex: 1.6"] div')?.textContent || r.textContent.slice(0, 30)), marks: [...document.querySelectorAll('.track-list mark.search-hit')].map(m => m.textContent), empty: !!document.querySelector('[data-list-search-empty]') }; })()`;
    const setQuery = (v) => exec(`(() => { const i = document.querySelector('[data-list-search] input'); const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(v)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const press = async (keyCode, char) => { mainWindow.webContents.sendInputEvent({ type: 'keyDown', keyCode }); if (char) mainWindow.webContents.sendInputEvent({ type: 'char', keyCode: char }); mainWindow.webContents.sendInputEvent({ type: 'keyUp', keyCode }); await sleep(120); };
    const clickAt = async (sel) => { const p = await exec(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      mainWindow.webContents.sendInputEvent({ type: 'mouseMove', ...p }); mainWindow.webContents.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 }); mainWindow.webContents.sendInputEvent({ type: 'mouseUp', ...p, button: 'left', clickCount: 1 }); await sleep(150); };

    check(await exec(`!document.querySelector('.nav-search-btn') && !document.querySelector('.search-panel')`), 'the title bar has no search button and there is no floating search panel');
    await clickAt('.track-header-search');
    // (wait for the settled state: the Title label fades out, and on a slow machine (Rosetta) it is
    // still fading when the field already has focus)
    let sf = await waitFor(sField, v => v && v.open && v.focused && !v.titleShown);
    check(sf && sf.open && sf.focused && !sf.titleShown, `the column header's 🔍 opens the search field over the Title column, focused (${JSON.stringify(sf && { open: sf.open, focused: sf.focused, titleShown: sf.titleShown })})`);
    await setQuery('rasmus coming');
    sf = await waitFor(sField, v => v && v.rows.length === 1);
    check(sf.rows.length === 1 && /Coming for You/.test(sf.rows[0]) && sf.count === `1 of ${total}` && sf.marks.includes('Coming') && sf.marks.includes('Rasmus'),
      `the list itself shows only the matches — words in any order across title and artist — with the words lit and the count (${JSON.stringify({ rows: sf.rows, count: sf.count, marks: sf.marks })})`);
    await setQuery('BEYONCE');
    sf = await waitFor(sField, v => v && v.rows.length === 1 && /Halo/.test(v.rows[0]));
    check(sf && /Halo Drive/.test(sf.rows[0]) && sf.marks.includes('Beyoncé'), `capitals and accents don't matter: "BEYONCE" finds Beyoncé (${JSON.stringify(sf && { rows: sf.rows, marks: sf.marks })})`);
    // the other columns still sort the results
    await setQuery('rasmus');
    await waitFor(sField, v => v && v.rows.length === 2);
    const albumHeader = await exec(`(() => { const b = [...document.querySelectorAll('.track-list-header .track-header-label')].find(x => /album/i.test(x.textContent)); if (!b) return null; b.setAttribute('data-test-album', '1'); return true; })()`);
    let sorted = null;
    if (albumHeader) {
      await clickAt('[data-test-album]');
      const asc = await waitFor(sField, v => v && v.rows.length === 2 && /Pieces/.test(v.rows[0]));
      await clickAt('[data-test-album]');
      const desc = await waitFor(sField, v => v && v.rows.length === 2 && /Coming/.test(v.rows[0]));
      sorted = { asc: asc?.rows, desc: desc?.rows };
      await clickAt('[data-test-album]');   // back to the original order
    }
    check(albumHeader && sorted && /Pieces/.test(sorted.asc?.[0]) && /Coming/.test(sorted.desc?.[0]), `results can still be sorted by the other columns (${JSON.stringify(sorted)})`);
    // nothing matches: a calm message, and Clear brings the whole list back
    await setQuery('zzz-no-such-song');
    sf = await waitFor(sField, v => v && v.empty);
    check(sf && sf.empty && sf.rows.length === 0, 'with no match the list says so (and offers Clear)');
    await clickAt('[data-list-search-empty] button');
    sf = await waitFor(sField, v => v && v.rows.length === total);
    check(sf && sf.rows.length === total && sf.open && sf.value === '', `Clear empties the field and the whole list is back (${sf && sf.rows.length} rows, field ${sf && sf.open ? 'open' : 'closed'})`);
    // Esc clears the text, a second Esc closes the field
    await setQuery('halo');
    await waitFor(sField, v => v && v.rows.length === 1);
    await press('Escape');
    sf = await waitFor(sField, v => v && v.value === '');
    check(sf && sf.value === '' && sf.open && sf.rows.length === total, 'Escape clears the text first (the field stays open)');
    await press('Escape');
    sf = await waitFor(sField, v => v && !v.open && v.titleShown);   // (the label fades back in)
    check(sf && !sf.open && sf.titleShown, 'a second Escape closes it and the Title label is back');
    // typing a letter on the Library opens the search with it; Space stays play/pause
    await exec(`document.activeElement?.blur?.()`);
    await press('H', 'h');
    sf = await waitFor(sField, v => v && v.open && v.value.toLowerCase() === 'h');
    check(sf && sf.open && sf.value.toLowerCase() === 'h' && sf.focused, `typing a letter on the Library opens the search with it (${JSON.stringify(sf && { open: sf.open, value: sf.value })})`);
    await press('Escape'); await press('Escape');
    await waitFor(sField, v => v && !v.open);
    await exec(`document.activeElement?.blur?.()`);
    const wasPaused = await exec(`document.querySelector('audio').paused`);
    await press('Space', ' ');
    const spaced = await waitFor(`({ paused: document.querySelector('audio').paused, open: document.querySelector('[data-list-search]').dataset.listSearch })`, v => v && v.paused !== wasPaused);
    check(spaced && spaced.paused !== wasPaused && spaced.open === 'closed', `Space still plays/pauses and never opens the search (${JSON.stringify(spaced)})`);
    await press('Space', ' ');
    await waitFor(`document.querySelector('audio').paused`, v => v === wasPaused);
    // ⌘F from another page: to the Library, with the field open
    await exec(`window.__sonusTest.setView('home')`);
    await waitFor(`window.__sonusTest.getView()`, v => v === 'home');
    mainWindow.webContents.send('menu-find');
    sf = await waitFor(`(() => { const f = (${sField}); return f && { ...f, view: window.__sonusTest.getView() }; })()`, v => v && v.view === 'library' && v.open && v.focused);
    check(sf && sf.view === 'library' && sf.open && sf.focused, `⌘F on Home goes to the Library with the search open (${JSON.stringify(sf && { view: sf.view, open: sf.open, focused: sf.focused })})`);
    // leaving the Library clears it
    await setQuery('rasmus');
    await waitFor(sField, v => v && v.rows.length === 2);
    await exec(`window.__sonusTest.setView('home')`);
    await sleep(300);
    await exec(`window.__sonusTest.setView('library')`);
    sf = await waitFor(sField, v => v && v.rows.length === total);
    check(sf && !sf.open && sf.value === '' && sf.rows.length === total, `leaving the Library clears the search; back on it, the whole list (${sf && sf.rows.length} rows)`);
    // a details page has the same search, for its own songs
    await exec(`window.__sonusTest.openDetail({ type: 'artist', key: 'The Rasmus' })`);
    await waitFor(`!!document.querySelector('.detail-play-button')`, v => v === true);
    const onPage = `(() => { const f = (${sField}); return f && { ...f, view: window.__sonusTest.getView(), detail: !!document.querySelector('.detail-play-button') }; })()`;
    await clickAt('.track-header-search');
    sf = await waitFor(onPage, v => v && v.open && v.focused && !v.titleShown);
    check(sf && sf.open && sf.focused && sf.detail && sf.rows.length === 2, `an artist page has the search too: its 🔍 opens the field over the Title column (${JSON.stringify(sf && { open: sf.open, focused: sf.focused, rows: sf.rows.length })})`);
    await setQuery('pieces');
    sf = await waitFor(onPage, v => v && v.rows.length === 1);
    check(sf && /Rest in Pieces/.test(sf.rows[0]) && sf.count === '1 of 2' && sf.marks.includes('Pieces'), `it filters that page's songs, lit, with the page's count (${JSON.stringify(sf && { rows: sf.rows, count: sf.count, marks: sf.marks })})`);
    // (playing from the results is checked in the queue section: it would change the song here)
    await exec(`document.querySelector('[data-list-search] input').focus(); 0`);
    await press('Escape');
    sf = await waitFor(onPage, v => v && v.value === '');
    check(sf && sf.open && sf.value === '' && sf.rows.length === 2 && sf.detail, 'on the page, Escape clears the text first (the field stays open, the page stays)');
    await press('Escape');
    sf = await waitFor(onPage, v => v && !v.open);
    check(sf && !sf.open && sf.detail && sf.view === 'home', 'and a second Escape closes it, still on the page');
    await exec(`document.activeElement?.blur?.()`);
    await press('H', 'h');
    sf = await waitFor(onPage, v => v && v.open && v.value.toLowerCase() === 'h');
    check(sf && sf.open && sf.detail && sf.value.toLowerCase() === 'h', `typing a letter on the page opens its search (${JSON.stringify(sf && { open: sf.open, value: sf.value, detail: sf.detail })})`);
    await press('Escape'); await press('Escape');
    await waitFor(onPage, v => v && !v.open);
    mainWindow.webContents.send('menu-find');
    sf = await waitFor(onPage, v => v && v.open && v.focused);
    check(sf && sf.open && sf.focused && sf.detail && sf.view === 'home', `⌘F on a details page searches that page, staying on it (${JSON.stringify(sf && { open: sf.open, detail: sf.detail, view: sf.view })})`);
    await setQuery('pieces');
    await waitFor(onPage, v => v && v.rows.length === 1);
    await exec(`window.__sonusTest.closeDetail(); 0`);
    await waitFor(`!document.querySelector('.detail-play-button')`, v => v === true);
    await exec(`window.__sonusTest.openDetail({ type: 'artist', key: 'The Rasmus' })`);
    sf = await waitFor(onPage, v => v && v.detail && v.rows.length > 0);
    check(sf && !sf.open && sf.value === '' && sf.rows.length === 2, `leaving the page clears its search (${JSON.stringify(sf && { open: sf.open, value: sf.value })})`);
    await exec(`window.__sonusTest.closeDetail(); window.__sonusTest.setLibrary(window.__searchLibBackup); delete window.__searchLibBackup; window.__sonusTest.setView('library')`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === total - 3);
    for (const f of searchFiles) await fs.rm(f, { force: true });

    // ── Home's filter row: one row, All + the decades (no genre row) ──
    {
      const decFiles = [1995, 2003, 2024].map((y) => path.join(app.getPath('userData'), `smoke-decade-${y}.mp3`));
      for (const f of decFiles) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
      await exec(`(() => { window.__decLibBackup = window.__sonusTest.getLibrary(); const base = window.__decLibBackup[0];
        const mk = (title, year, i, filePath) => ({ ...base, title, artist: 'Decade Artist ' + i, album: 'Decade Album ' + i, year, genre: 'Genre ' + i, filePath, dateAdded: base.dateAdded + 1 + i });
        window.__sonusTest.setLibrary([...window.__decLibBackup.map((t) => ({ ...t, year: 2021 })),
          mk('Decade Ninety Song', 1995, 1, ${JSON.stringify(decFiles[0])}), mk('Decade Aughts Song', 2003, 2, ${JSON.stringify(decFiles[1])}), mk('Decade Twenties Song', 2024, 3, ${JSON.stringify(decFiles[2])})]);
        window.__sonusTest.setView('home'); return true; })()`);
      const homeState = `(() => { const row = document.querySelector('[data-home-decades]'); if (!row) return null; const chips = [...row.querySelectorAll('.home-genre-chip')];
        const root = document.querySelector('[data-home-stats]').parentElement.parentElement;
        return { rows: document.querySelectorAll('.home-genre-chips').length, chips: chips.map((c) => c.textContent), active: chips.filter((c) => c.classList.contains('active')).map((c) => c.textContent),
          stats: document.querySelector('[data-home-stats]').textContent, hasNinety: root.textContent.includes('Decade Ninety Song'), hasTwenties: root.textContent.includes('Decade Twenties Song') }; })()`;
      let hs = await waitFor(homeState, (v) => v && v.chips.length >= 4);
      check(hs && hs.rows === 1 && hs.chips[0] === 'All' && JSON.stringify(hs.active) === '["All"]' && JSON.stringify(hs.chips.slice(1)) === '["2020s","2000s","1990s"]' && !hs.stats.includes('from the'),
        `Home has one filter row: All (chosen), then the decades with four digits, newest first — no genre row (${JSON.stringify(hs)})`);
      await exec(`[...document.querySelectorAll('[data-home-decades] .home-genre-chip')].find((c) => c.textContent === '1990s').click()`);
      hs = await waitFor(homeState, (v) => v && v.stats.includes('from the'));
      check(hs && JSON.stringify(hs.active) === '["1990s"]' && /^1 song from the 1990s · 1 artist · 1 album/.test(hs.stats) && hs.hasNinety && !hs.hasTwenties,
        `choosing the 1990s filters Home and its totals line follows ("${hs && hs.stats}"; 1995 song shown ${hs && hs.hasNinety}, 2024 song shown ${hs && hs.hasTwenties})`);
      await exec(`[...document.querySelectorAll('[data-home-decades] .home-genre-chip')].find((c) => c.textContent === 'All').click()`);
      hs = await waitFor(homeState, (v) => v && !v.stats.includes('from the'));
      check(hs && JSON.stringify(hs.active) === '["All"]' && hs.hasTwenties, `All clears the filter (${hs && hs.stats})`);
      await exec(`window.__sonusTest.setLibrary(window.__decLibBackup); delete window.__decLibBackup; window.__sonusTest.setView('library')`);
      await waitFor(`window.__sonusTest.getView()`, (v) => v === 'library');
      for (const f of decFiles) await fs.rm(f, { force: true });
    }

    // ── Title-strip navigation: one centred pill, a right pill, bubbles ──
    // [back arrow] | Home | Library | Search | + share ONE pill (the arrow exists only where there
    // is somewhere to go back to: Now Playing, a detail page, and replaces every in-page back
    // button); Lyrics and Chill mode sit in a pill at the right on every page; the track's 3-dot
    // is the LAST button of each player (pill, Now Playing), not in the strip. Everything that
    // comes and goes in the strip is a <Bubble>: a spring, not a plain transition.
    {
      const strip = `(() => { const q = (s) => document.querySelector(s); const box = (s) => { const e = q(s); if (!e) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom) }; };
        const hit = (s) => { const e = q(s); if (!e) return false; const b = e.getBoundingClientRect(); const t = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!t && (t === e || e.contains(t)); };
        const label = (e) => e.classList.contains('bubble-slot') ? (e.querySelector('button')?.getAttribute('aria-label') ?? '?') : (e.getAttribute('aria-label') || (e.className.includes('divider') ? '|' : '?'));
        const kids = (s) => [...document.querySelectorAll(s + ' > *')].filter(e => e.dataset.bubble !== 'out').map(label).join(',');
        return { view: window.__sonusTest.getView(), back: q('.nav-back-btn')?.getAttribute('aria-label') ?? null, old: !!q('.np-back-button') || !!q('.nav-menu-btn') || !!q('.lyrics-open-btn'),
          pill: kids('.nav-pill'), right: q('.nav-right-pill') && q('.nav-right-pill').dataset.bubble !== 'out' ? kids('.nav-right-pill') : null,
          pb: box('.nav-pill'), rb: box('.nav-right-pill'),
          hits: Object.fromEntries(['.nav-back-btn', '.nav-pill-btn[aria-label="Home"]', '.nav-pill-btn[aria-label="Library"]', '.nav-add-btn', '.nav-np-tab', '[data-np-tool="chill"]'].filter(s => q(s)).map(s => [s, hit(s)])) }; })()`;
      // Now Playing's own pill at the top right (NowPlayingPill.jsx): the buttons that are there
      // (not leaving), its box and the top bar's, which one is lit and where the lit thumb sits.
      const npPill = `(() => { const p = document.querySelector('[data-np-pill]'); if (!p || p.dataset.bubble === 'out') return null;
        const box = (e) => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), cx: Math.round(b.left + b.width / 2) }; };
        const hit = (e) => { const b = e.getBoundingClientRect(); const t = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!t && e.contains(t); };
        const tools = [...p.querySelectorAll('[data-np-tool]')].filter(e => !e.closest('[data-bubble="out"]'));
        const th = p.querySelector('.np-pill-thumb'); const lit = tools.find(e => e.getAttribute('aria-pressed') === 'true'); const tab = document.querySelector('.nav-np-tab');
        return { tools: tools.map(e => e.dataset.npTool).join(','), box: box(p), nav: box(document.querySelector('.nav-pill')), w: innerWidth, hits: tools.every(hit),
          on: p.querySelector('[data-np-toggle]').dataset.npToggle, lit: lit ? lit.dataset.npTool : null, thumbOp: +getComputedStyle(th).opacity, thumbOff: lit ? box(th).cx - box(lit).cx : null,
          tabLit: !!tab && tab.classList.contains('active'), orbs: document.querySelectorAll('[data-side-orb], .side-orb').length,
          lyricsOpen: window.__sonusTest.getSession().isLyricsOpen, layer: document.querySelector('[data-np-layer]')?.dataset.npLayer ?? null }; })()`;
      // ...judged once it has stopped moving (two identical samples): its buttons and thumb spring
      const settledPill = async (pred, timeout = 4000) => {
        let prev = null; const t0 = Date.now(); let last = null;
        while (Date.now() - t0 < timeout) {
          const v = await exec(npPill); last = v;
          if (v && pred(v)) {
            const key = JSON.stringify([v.tools, v.box, v.nav, v.thumbOp, v.thumbOff]);
            if (prev === key) return v;
            prev = key;
          } else prev = null;
          await sleep(90);
        }
        return last;
      };
      mainWindow.setContentSize(1000, 700);
      await sleep(400);
      await exec(`window.__sonusTest.setView('library')`);
      let st = await waitFor(strip, v => v && v.view === 'library' && v.pill.includes('Now Playing') && v.back === null); // (a back arrow may still be leaving)
      check(st.back === null && st.pill === 'Home,Now Playing,Library,|,Add music' && st.right === null && !st.old,
        `Library: no back arrow; one pill holds Home, Now Playing, Library and Add (Now Playing before Library, as the split shows them); nothing at the right (the song's pill is only on the song); no 3-dot in the strip (${JSON.stringify(st)})`);
      check(Object.values(st.hits).every(Boolean), `every title-strip control is topmost at its own position (${JSON.stringify(st.hits)})`);
      // One surface: the glass card runs to the window's top edge (no band, no
      // top border) and reserves the strip's 42px, so content starts below it.
      const cardTop = await exec(`(() => { const c = document.querySelector('.glass-panel'); const b = c.getBoundingClientRect(); const sc = document.querySelector('.scrollable').getBoundingClientRect(); return { top: b.top, borderTop: getComputedStyle(c).borderTopWidth, contentTop: Math.round(sc.top) }; })()`);
      check(cardTop.top === 0 && cardTop.borderTop === '0px' && cardTop.contentTop >= 42, `the glass card starts at the window top, with no top border, and its content starts below the 42px strip (${JSON.stringify(cardTop)})`);
      // The title strip must stay a window-drag area between the pills. Electron builds
      // drag regions in DOCUMENT ORDER (the last element covering a point that sets
      // drag/no-drag wins; none = the body's drag). A full-card layer marked no-drag
      // (the Now Playing overlay once the card reached the window top) made the whole
      // strip immovable, and nothing else caught it: clicks and input events bypass the
      // OS drag layer. Sampled left, between the pills and right, on Library AND Now Playing.
      const stripDraggable = `(() => { const all = [...document.querySelectorAll('body *')];
        return [[250, 20], [700, 20], [250, 40], [820, 30]].map(([x, y]) => {
          const hits = all.filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && x >= b.left && x < b.right && y >= b.top && y < b.bottom; })
            .map(e => ({ e, r: getComputedStyle(e).getPropertyValue('-webkit-app-region').trim() })).filter(o => o.r === 'drag' || o.r === 'no-drag');
          const last = hits[hits.length - 1];
          return { x, y, draggable: !last || last.r === 'drag', by: last ? String(last.e.className || last.e.tagName).slice(0, 40) : 'body' }; }); })()`;
      let drag = await exec(stripDraggable);
      check(drag.every(d => d.draggable), `Library: the title strip stays draggable between the pills (${JSON.stringify(drag.filter(d => !d.draggable))})`);
      // No system focus ring (the user saw the macOS accent-coloured one, rgb(229, 151, 0), on the
      // Library tab and on the strip's buttons): the Tab key shows the subtle glass ring instead.
      // (A focused tab plus another key showed no ring even before the fix: not a test of it.)
      {
        // (the window must have the Mac's focus: without it the browser treats nothing as keyboard-
        // focused and draws no ring, correctly — an earlier section can leave another window focused)
        mainWindow.focus();
        const winFocused = await waitFor(`document.hasFocus()`, v => v === true, { timeout: 3000 });
        if (winFocused !== true) failures.push('Tab ring check: the test window could not get the focus (another window or app holds it)');
        let tabbed = null;
        for (let i = 0; i < 12 && !tabbed; i++) {
          mainWindow.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' }); mainWindow.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
          tabbed = await exec(`(() => { const e = document.activeElement; if (!e || !e.matches('button, [role="button"]')) return null; /* (buttons: a slider or field keeps its own look) */ const cs = getComputedStyle(e); return { el: (e.getAttribute('aria-label') || e.className || e.tagName).slice(0, 40), outline: cs.outlineStyle, colour: cs.outlineColor }; })()`);
        }
        // (settled: some buttons have `transition: all`, so the ring fades in over 0.2s)
        if (tabbed) tabbed = await waitFor(`(() => { const e = document.activeElement; const cs = getComputedStyle(e); return { el: (e.getAttribute('aria-label') || e.className || e.tagName).slice(0, 40), outline: cs.outlineStyle, colour: cs.outlineColor, kbdNav: document.documentElement.dataset.kbdNav ?? null, fv: e.matches(':focus-visible'), transition: cs.transition.slice(0, 60), winFocus: document.hasFocus() }; })()`, v => v && v.outline === 'solid' && v.colour === 'rgba(255, 255, 255, 0.6)', { timeout: 2000 });
        check(tabbed && tabbed.outline === 'solid' && /255, 255, 255/.test(tabbed.colour), `moving with the Tab key shows the subtle glass ring, not the system one (${JSON.stringify(tabbed)})`);
        await exec(`document.activeElement?.blur?.(); 0`);
      }
      await exec(`window.__sonusTest.setView('now_playing')`);
      await waitFor(`window.__sonusTest.getView()`, v => v === 'now_playing');
      await sleep(400);
      drag = await exec(stripDraggable);
      check(drag.every(d => d.draggable), `Now Playing: the title strip stays draggable between the pills (${JSON.stringify(drag.filter(d => !d.draggable))})`);
      await exec(`window.__sonusTest.setView('library')`);
      // (wait for Now Playing's back arrow to have left and unmounted: started while it is still
      // leaving, the entrance below springs from its live size, not from small)
      await waitFor(`!document.querySelector('.nav-pill .bubble-slot:has(.nav-back-btn)')`, v => v === true, { timeout: 3000 });

      // ── the bubble motion itself ──
      // A rAF sampler records the back arrow's scale/width/opacity and the pill's centre while it
      // springs in. A spring OVERSHOOTS (scale and width pass their final value, then settle exactly);
      // a plain ease cannot. The pill inflates around the arrow without moving its centre.
      const startSampler = `(() => { window.__bm = { s: [], run: true }; const tick = () => { const sl = document.querySelector('.nav-pill .bubble-slot:has(.nav-back-btn)'); const body = sl && sl.firstElementChild;
        if (body) { const m = /matrix\\(([^)]+)\\)/.exec(getComputedStyle(body).transform); const p = m ? m[1].split(',').map(Number) : [1, 0, 0, 1, 0, 0]; const pr = document.querySelector('.nav-pill').getBoundingClientRect();
          window.__bm.s.push({ t: performance.now(), sp: body.getAnimations().some(a => /linear\\(/.test(a.effect.getTiming().easing)), scale: Math.hypot(p[0], p[1]), op: +getComputedStyle(body).opacity, w: sl.getBoundingClientRect().width, cx: (pr.left + pr.right) / 2, phase: sl.dataset.bubble }); }
        if (window.__bm.run) requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; })()`;
      await exec(startSampler);
      await exec(`window.__sonusTest.openDetail({ type: 'artist', key: 'Mini Artist' })`);
      await sleep(1300);
      let bm = await exec(`(() => { window.__bm.run = false; const s = window.__bm.s; return { n: s.length, scaleMin: Math.min(...s.map(x => x.scale)), scalePeak: Math.max(...s.map(x => x.scale)), scaleEnd: s[s.length - 1].scale, wPeak: Math.max(...s.map(x => x.w)), wEnd: s[s.length - 1].w, drift: Math.max(...s.map(x => x.cx)) - Math.min(...s.map(x => x.cx)), opEnd: s[s.length - 1].op, gap: Math.round(Math.max(...s.slice(1).map((x, i) => x.t - s[i].t))), spring: s.some(x => x.sp) }; })()`);
      // Opening a page can stall the main thread (this sampler with it) right through the overshoot on
      // a slow machine, while the spring plays on: then the spring easing itself is the evidence.
      const overshot = bm.scalePeak > 1.03 && bm.scalePeak < 1.15 && bm.wPeak > bm.wEnd + 0.5;
      check(bm.n > 20 && bm.scaleMin < 0.7 && (overshot || (bm.gap > 100 && bm.spring)) && Math.abs(bm.scaleEnd - 1) < 0.001 && Math.abs(bm.wEnd - 35) < 0.5 && bm.drift < 1 && bm.opEnd === 1,
        `the back arrow springs in: small to full, past 1 and settling exactly, the pill inflating around it without moving its centre (${JSON.stringify(bm)})`);
      // Exit: quiet (no overshoot), then the element unmounts; while leaving it cannot be clicked.
      await exec(startSampler);
      await exec(`document.querySelector('.nav-back-btn').click()`);
      await sleep(60);
      const leaving = await exec(`(() => { const sl = document.querySelector('.nav-pill .bubble-slot:has(.nav-back-btn)'); return sl ? { phase: sl.dataset.bubble, inert: sl.inert } : null; })()`);
      check(leaving && leaving.phase === 'out' && leaving.inert === true, `while the arrow is leaving it stays in the page but is inert (${JSON.stringify(leaving)})`);
      check(await waitFor(`!document.querySelector('.nav-pill .bubble-slot:has(.nav-back-btn)')`, v => v === true, 2500) === true, 'then it unmounts when the exit finishes');
      bm = await exec(`(() => { window.__bm.run = false; const s = window.__bm.s.filter(x => x.phase === 'out'); const w = s.map(x => x.w); return { peak: Math.max(...s.map(x => x.scale)), n: s.length, scaleEnd: s[s.length - 1].scale, mid: w.filter(x => x > 2 && x < 34).length, wFirst: w[0], monotone: w.every((x, i) => i === 0 || x <= w[i - 1] + 0.5), minOp: Math.min(...s.map(x => x.op)), tail: s.filter((x, i) => i % 8 === 0).map(x => [x.scale.toFixed(2), x.op.toFixed(2), x.w.toFixed(0)].join('/')).join(' ') }; })()`);
      check(bm.n > (SLOW > 1 ? 2 : 5) && bm.peak <= 1.001, `the exit never overshoots (peak scale ${bm.peak}, ${bm.n} frames)`); // (a slow machine samples few frames of the ~275ms exit)
      // The leaving animation must really close: the slot's width passes through values between
      // full and zero (a bug measured its width after React had already set it to 0, so the pill
      // snapped narrower in one cut while the arrow shrank inside empty space), and the arrow
      // shrinks and fades while it does.
      check(bm.wFirst > 30 && bm.mid >= 1 && bm.monotone && bm.scaleEnd < 0.6 && bm.minOp < 0.3,
        `the leaving arrow closes gradually: the slot narrows through ${bm.mid} intermediate widths from ${bm.wFirst}px, shrinking and fading (${JSON.stringify(bm)})`);
      // Reduced motion: no scale at all, only a quick fade.
      await mainWindow.webContents.debugger.attach('1.3');
      await mainWindow.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await exec(startSampler);
      await exec(`window.__sonusTest.openDetail({ type: 'artist', key: 'Mini Artist' })`);
      await sleep(700);
      bm = await exec(`(() => { window.__bm.run = false; const s = window.__bm.s; return { n: s.length, min: Math.min(...s.map(x => x.scale)), peak: Math.max(...s.map(x => x.scale)) }; })()`);
      await mainWindow.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      mainWindow.webContents.debugger.detach();
      check(bm.n > 5 && bm.min > 0.999 && bm.peak < 1.001, `with Reduce Motion on, the arrow only fades (scale stays 1: ${JSON.stringify(bm)})`);
      await exec(`document.querySelector('.nav-back-btn').click()`);
      await waitFor(`!document.querySelector('.nav-pill .bubble-slot:has(.nav-back-btn)')`, v => v === true, 2500);

      await exec(`window.__sonusTest.openDetail({ type: 'artist', key: 'Mini Artist' })`);
      st = await waitFor(strip, v => v && v.back && v.pill.startsWith('Back to Home,Home'));
      check(st.back === 'Back to Home' && st.pill === 'Back to Home,Home,Now Playing,Library,|,Add music' && !st.old && st.right === null, `a detail page has the back arrow as the pill's first slot (to Home), and its own in-page back button is gone (${JSON.stringify({ back: st.back, pill: st.pill, old: st.old })})`);
      // The hero photo runs behind the strip: the card's top padding is dropped while a
      // detail page is open, and the strip needs its OWN drag band (the page scroller is
      // no-drag), with the pills carving their area back out because they come later in
      // the document (a later no-drag beats an earlier drag).
      const detailStrip = await exec(`(() => { const band = document.querySelector('[data-detail-drag-strip]'); const card = document.querySelector('.glass-panel');
        const regionAt = (x, y) => { const all = [...document.querySelectorAll('body *')]; const hits = all.filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && x >= b.left && x < b.right && y >= b.top && y < b.bottom; })
          .map(e => getComputedStyle(e).getPropertyValue('-webkit-app-region').trim()).filter(r => r === 'drag' || r === 'no-drag'); return hits[hits.length - 1] || 'body-drag'; };
        const mid = (sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return regionAt(b.left + b.width / 2, b.top + b.height / 2); };
        const hero = document.querySelector('.detail-play-button') && true;
        return { bandTop: band ? Math.round(band.getBoundingClientRect().top) : null, bandH: band ? Math.round(band.getBoundingClientRect().height) : null, cardPad: getComputedStyle(card).paddingTop,
          between: [regionAt(250, 20), regionAt(820, 30)], pill: mid('.nav-pill-btn[aria-label="Home"]'), search: mid('.nav-add-btn'), back: mid('.nav-back-btn'), npTab: mid('.nav-np-tab'), hero }; })()`);
      check(detailStrip.bandTop === 0 && detailStrip.bandH === 42 && detailStrip.cardPad === '0px', `a detail page lets its hero run to the window top (card padding ${detailStrip.cardPad}, drag band at ${detailStrip.bandTop}, ${detailStrip.bandH}px)`);
      check(detailStrip.between.every(r => r === 'drag') && [detailStrip.pill, detailStrip.search, detailStrip.back, detailStrip.npTab].every(r => r === 'no-drag'),
        `on a detail page the strip is draggable between the controls, and every control stays clickable (${JSON.stringify(detailStrip)})`);
      const firstRow = await exec(`(() => { const h = document.querySelector('.track-list-header, [class*="track-list-header"]'); const r = document.querySelector('.track-row'); return { header: h ? Math.round(h.getBoundingClientRect().top) : null, row: r ? Math.round(r.getBoundingClientRect().top) : null }; })()`);
      check(firstRow.header === null || firstRow.header >= 42, `the detail track list still starts below the strip (${JSON.stringify(firstRow)})`);
      await exec(`document.querySelector('.nav-back-btn').click()`);
      st = await waitFor(strip, v => v && v.back === null && !v.pill.includes('Back'));
      check(st.view === 'home' && await exec(`!document.querySelector('.detail-play-button')`), 'the back arrow closes the detail page and then disappears');
      await exec(`window.__sonusTest.setView('library')`);
      // (Now Playing alone, opened from the Library: the floating player there opens it beside the Library)
      await exec(`window.__sonusTest.openNowPlaying(false)`);
      st = await waitFor(strip, v => v && v.view === 'now_playing' && v.back);
      check(st.back === 'Back to Library' && !st.old && st.pill.includes('Now Playing'), `Now Playing: back arrow to where you came from; the old in-page back, lyrics and 3-dot buttons are gone (${JSON.stringify({ back: st.back, pill: st.pill })})`);
      const npFirst = await settledPill(v => v.tools.includes('chill'));
      check(npFirst && npFirst.tabLit && npFirst.tools.endsWith('chill') && await exec(`!document.querySelector('.nav-pill .chill-enter-btn, .nav-chill-tab')`),
        `on the song the Now Playing tab is lit and Chill is the last button of the song's own pill, not a top-bar tab (${JSON.stringify(npFirst)})`);
      await exec(`document.querySelector('.nav-back-btn').click()`);
      st = await waitFor(strip, v => v && v.view === 'library' && v.back === null);
      check(st.back === null, 'the back arrow returns from Now Playing to the Library');

      // ── the track menu: the LAST button of each player ──
      // A REAL pointer click (sendInputEvent), not .click(): the first version of the strip's
      // 3-dot opened the menu and the same click, reaching the document's close-on-any-click
      // listener, shut it again; a scripted .click() didn't show it.
      const realClick = async (sel) => {
        // Aim at a button that has stopped moving: a bubble that is still springing into place
        // would be clicked where it WAS (wait for two identical rects, per the geometry rule).
        let prev = '';
        for (let i = 0; i < 40; i++) {
          const cur = await exec(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return ''; const b = e.getBoundingClientRect(); return [b.left, b.top, b.width].map(n => n.toFixed(1)).join(','); })()`);
          if (cur && cur === prev) break;
          prev = cur; await sleep(60);
        }
        const pt = await exec(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; })()`);
        mainWindow.webContents.sendInputEvent({ type: 'mouseMove', ...pt });
        mainWindow.webContents.sendInputEvent({ type: 'mouseDown', ...pt, button: 'left', clickCount: 1 });
        mainWindow.webContents.sendInputEvent({ type: 'mouseUp', ...pt, button: 'left', clickCount: 1 });
        // Do not leave the pointer resting on the strip: a pointer on Chill's chrome holds
        // it up (correctly), which would fail the idle-fade checks later by accident.
        mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: 500, y: 400 });
      };
      const menuOpen = `(() => { const m = document.querySelector('.track-dropdown'); return m ? { items: m.querySelectorAll('.track-dropdown-item').length, inView: m.getBoundingClientRect().right <= innerWidth && m.getBoundingClientRect().left >= 0 } : null; })()`;
      await waitFor(`!!document.querySelector('.player-pill [data-pill-menu-btn]')`, v => v === true);
      const lastInRow = await exec(`(() => { const b = document.querySelector('.player-pill [data-pill-menu-btn]'); return !!b && b === [...b.parentElement.querySelectorAll('button')].pop(); })()`);
      check(lastInRow, 'the player pill\'s 3-dot is its last button');
      await realClick('.player-pill [data-pill-menu-btn]');
      let menu = await waitFor(menuOpen, v => v && v.items > 0);
      check(menu && menu.items >= 3 && menu.inView, `the pill's 3-dot opens the track menu on the Library (${JSON.stringify(menu)})`);
      await realClick('.player-pill [data-pill-menu-btn]');
      check(await waitFor(`!document.querySelector('.track-dropdown')`, v => v === true) === true, 'clicking the pill\'s 3-dot again closes the menu (a toggle)');
      // (Now Playing alone, opened from the Library: the floating player there opens it beside the Library)
      await exec(`window.__sonusTest.openNowPlaying(false)`);
      await waitFor(`window.__sonusTest.getView()`, v => v === 'now_playing');
      await sleep(400);
      const npLast = await exec(`(() => { const b = document.querySelector('[data-np-menu-btn]'); if (!b) return null; const row = b.parentElement; const btns = [...row.querySelectorAll('button')]; return { last: btns[btns.length - 1] === b, count: btns.length }; })()`);
      check(npLast && npLast.last && npLast.count === 6, `Now Playing's transport row ends with the 3-dot (${JSON.stringify(npLast)})`);
      await realClick('[data-np-menu-btn]');
      menu = await waitFor(menuOpen, v => v && v.items > 0);
      check(menu && menu.items >= 3 && menu.inView, `Now Playing's 3-dot opens the track menu (${JSON.stringify(menu)})`);
      await exec(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await waitFor(`!document.querySelector('.track-dropdown')`, v => v === true);

      // ── Now Playing's own pill at the top right: Lyrics · Chill ──
      // Only on the song, never in Chill. Lyrics has a lit thumb while the lyrics show; the lit one
      // turns it off. The Library beside the song is the top bar's Library tab now (split section).
      await exec(`window.__sonusTest.setCurrentLyrics('La la la\\nla la')`);
      let np = await settledPill(v => v.tools === 'lyrics,chill');
      check(np && np.tools === 'lyrics,chill' && np.hits && np.box.r <= np.w - 12 && np.box.r >= np.w - 20 && np.box.t <= 8 && np.nav.r + 8 <= np.box.l
        && np.orbs === 0 && np.tabLit && np.on === 'none' && np.lit === null && np.thumbOp === 0,
        `on the song a pill at the top right holds Lyrics and Chill (no Library button: that is the top bar's), clickable and clear of the top bar; nothing beside the cover; nothing lit (${JSON.stringify(np)})`);
      await realClick('[data-np-tool="lyrics"]');
      np = await settledPill(v => v.lyricsOpen && v.on === 'lyrics' && v.thumbOp === 1);
      check(np && np.lyricsOpen && np.lit === 'lyrics' && np.thumbOp === 1 && Math.abs(np.thumbOff) <= 1,
        `Lyrics shows the lyrics beside the song, and the lit thumb sits behind it (${JSON.stringify(np)})`);
      await realClick('[data-np-tool="lyrics"]');
      np = await settledPill(v => v.on === 'none' && !v.lyricsOpen && v.thumbOp === 0); // (two samples can land before a slow machine's fade starts)
      check(np && np.layer === 'open' && !np.lyricsOpen && np.lit === null && np.thumbOp === 0, `pressing the lit Lyrics again hides them, leaving the song alone, and the thumb goes (${JSON.stringify(np)})`);
      await exec(`window.__sonusTest.setCurrentLyrics(null)`);
      np = await settledPill(v => v.tools === 'chill');
      check(np && np.tools === 'chill', `without lyrics there is no Lyrics button; Chill stays (${np && np.tools})`);
      // at the narrowest full width (561px: 560 is already phone width) the whole top bar, the full
      // "Now Playing" label and the pill all fit
      await exec(`window.__sonusTest.setCurrentLyrics('La la la')`);
      mainWindow.setContentSize(561, 700);
      np = await settledPill(v => v.w === 561 && v.tools === 'lyrics,chill');
      const tabFit = await exec(`(() => { const t = document.querySelector('.nav-np-tab'); return { label: t.textContent.trim(), sw: t.scrollWidth, cw: t.clientWidth }; })()`);
      check(np && np.tools === 'lyrics,chill' && np.nav.r + 8 <= np.box.l && np.box.r <= 561 - 12 && np.hits && tabFit.label === 'Now Playing' && tabFit.sw <= tabFit.cw,
        `at 561px the top bar (with the whole "Now Playing" label) clears the pill (${JSON.stringify({ np, tabFit })})`);
      mainWindow.setContentSize(1000, 700);
      await waitFor(`innerWidth`, v => v === 1000);
      // the Library has no such pill: it belongs to the song
      await exec(`window.__sonusTest.setView('library')`);
      await waitFor(`window.__sonusTest.getView()`, v => v === 'library');
      check(await waitFor(`!document.querySelector('[data-np-pill]')`, v => v === true, 3000) === true, 'the Library has no Now Playing pill: it belongs to the song');
      // from Home, the Now Playing tab opens the song alone, keeping its lyrics if they were showing
      await realClick('.nav-np-tab');
      await settledPill(v => v.tools === 'lyrics,chill');
      await realClick('[data-np-tool="lyrics"]');
      await settledPill(v => v.lyricsOpen);
      await realClick('.nav-pill-btn[aria-label="Home"]');
      await waitFor(`window.__sonusTest.getView()`, v => v === 'home');
      await waitFor(`!document.querySelector('[data-np-pill]')`, v => v === true, 3000);
      await realClick('.nav-np-tab');
      const viaTab = await settledPill(v => v.lyricsOpen && v.on === 'lyrics');
      check(viaTab && viaTab.lyricsOpen && viaTab.tabLit && viaTab.on === 'lyrics' && viaTab.layer === 'open', `from Home the Now Playing tab opens the song with its lyrics, as they were left (${JSON.stringify(viaTab)})`);
      await realClick('[data-np-tool="lyrics"]');
      await settledPill(v => !v.lyricsOpen);
      await exec(`window.__sonusTest.setCurrentLyrics(null)`);

      // Chill: the song's pill opens it. In Chill the pill goes (Chill has its own buttons at the
      // right) and the Now Playing tab stays lit; clicking it there does nothing.
      const enterChillUi = async () => {
        if (await exec(`window.__sonusTest.getView()`) !== 'now_playing') {
          await realClick('.nav-np-tab');
          await waitFor(`window.__sonusTest.getView()`, v => v === 'now_playing', 3000);
        }
        await settledPill(v => v.tools.includes('chill'));
        await realClick('[data-np-tool="chill"]');
        await waitFor(`!!document.querySelector('.chill-scene[data-chill-state="ready"]')`, v => v === true, 6000);
      };
      await realClick('[data-np-tool="chill"]');
      const chillFromSong = await waitFor(`({ view: window.__sonusTest.getView(), scene: !!document.querySelector('.chill-scene'), back: !!document.querySelector('.nav-back-btn'), lit: !!document.querySelector('.nav-np-tab.active'), exit: !!document.querySelector('.chill-exit-btn'), pill: !!document.querySelector('[data-np-pill]') })`, v => v && v.scene && !v.back && v.lit && !v.pill, 4000);
      check(chillFromSong && chillFromSong.view === 'now_playing' && !chillFromSong.back && chillFromSong.lit && chillFromSong.exit && !chillFromSong.pill,
        `the pill's Chill button opens Chill mode: the Now Playing tab stays lit, the back arrow and the song's pill go, Chill's own buttons at the right (${JSON.stringify(chillFromSong)})`);
      await exec(`document.querySelector('.nav-np-tab').click()`);
      await sleep(400);
      const stillChill = await exec(`({ scene: !!document.querySelector('.chill-scene'), lit: !!document.querySelector('.nav-np-tab.active'), view: window.__sonusTest.getView() })`);
      check(stillChill.scene && stillChill.lit && stillChill.view === 'now_playing', `clicking the lit Now Playing tab in Chill mode does nothing (${JSON.stringify(stillChill)})`);
      // leaving Chill's page for another is leaving Chill (like Exit): the floating player then
      // opens the normal Now Playing, not Chill again
      const npState = `({ view: window.__sonusTest.getView(), chill: !!document.querySelector('.chill-scene'), pref: window.__sonusTest.getSession().isChillMode })`;
      // Home leaves Chill like Exit: the floating player then opens the normal Now Playing
      if (!(await exec(`!!document.querySelector('.chill-scene')`))) await enterChillUi();
      await realClick('.nav-pill-btn[aria-label="Home"]');
      const left = await waitFor(npState, v => v && v.view === 'home' && !v.chill, 4000);
      await waitFor(`!!document.querySelector('.player-pill--bar')`, v => v === true, 4000);   // (the floating player bubbles back in)
      await realClick('.player-pill--bar .chill-meta > div:first-child');
      const settled = await waitFor(npState, v => v && v.view === 'now_playing' && !v.chill, 4000);
      check(left && left.view === 'home' && left.pref === false && settled && settled.view === 'now_playing' && !settled.chill && settled.pref === false,
        `in Chill mode, Home leaves Chill like Exit, and the floating player then opens the normal Now Playing (${JSON.stringify({ left, reopened: settled })})`);
      // the Library tab leaves Chill to the split (the song with the Library beside it)
      await enterChillUi();
      await realClick('.nav-pill-btn[aria-label="Library"]');
      const toSplit = await waitFor(`({ ...${npState}, layer: document.querySelector('[data-np-layer]')?.dataset.npLayer })`, v => v && !v.chill && v.layer === 'split', 4000);
      check(toSplit && toSplit.view === 'now_playing' && !toSplit.chill && toSplit.pref === false && toSplit.layer === 'split', `in Chill mode, the Library tab leaves Chill to the split (${JSON.stringify(toSplit)})`);
      // Escape still leaves Chill and keeps you on the song
      await enterChillUi();
      mainWindow.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); mainWindow.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      const afterEscChill = await waitFor(npState, v => v && !v.chill, 4000);
      check(afterEscChill && afterEscChill.view === 'now_playing' && afterEscChill.pref === false, `Escape still leaves Chill and stays on the song (${JSON.stringify(afterEscChill)})`);
      await exec(`window.__sonusTest.setView('library')`);
      await waitFor(npState, v => v && v.view === 'library', 4000);
      await enterChillUi();
      await exec(`window.__sonusTest.setChillMode(false)`);
      await waitFor(`!document.querySelector('.chill-scene') && !document.querySelector('.chill-exit-btn')`, v => v === true, 4000);
      await exec(`window.__sonusTest.setView('library')`);
      // 380px, the narrowest window: icon-only tabs and nothing overlapping. The pill (with the
      // arrow inside it) must clear the traffic lights (~70px) and the right pill.
      await exec(`window.__sonusTest.setCurrentLyrics('La la la')`);
      mainWindow.setContentSize(380, 700);
      await sleep(500);
      await exec(`window.__sonusTest.setView('now_playing')`);
      st = await waitFor(strip, v => v && v.view === 'now_playing' && v.back && v.pb);
      st = await waitFor(strip, v => v && v.pb && v.pb.r - v.pb.l > 150 && v.pb.r - v.pb.l < 300);
      np = await settledPill(v => v.w === 380 && v.tools === 'lyrics,chill');
      const tabLabels = await exec(`[...document.querySelectorAll('.nav-pill-btn')].map(b => b.textContent.trim()).join('')`);
      check(tabLabels === '' && np && np.tools === 'lyrics,chill' && st.pill.includes('Now Playing') && np.nav.l >= 76 && np.nav.r + 4 <= np.box.l && np.box.r <= 380 && np.hits && np.tabLit,
        `at 380px the tabs are icon-only (Now Playing too), the song's pill at the top right holds only Lyrics and Chill, and the centred pill (arrow inside) clears the traffic lights and it (${JSON.stringify({ np, pill: st.pill, tabLabels })})`);
      // Narrow Now Playing has no Song | Lyrics tabs and no side buttons: Lyrics is the small pill at the
      // top right (and the top bar's Library is the Library here)
      const narrowTop = await exec(`(() => { const txt = [...document.querySelectorAll('span.clickable')].map(e => e.textContent.trim()).filter(t => t === 'Song' || t === 'Lyrics');
        const b = document.querySelector('.nav-right-pill .nav-lyrics-btn'); const r = b && b.getBoundingClientRect(); const t = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { tabs: txt.length, orbs: document.querySelectorAll('[data-side-orb]').length, pressed: b?.getAttribute('aria-pressed') ?? null, hit: !!t && !!b && b.contains(t) }; })()`);
      check(narrowTop.tabs === 0 && narrowTop.orbs === 0 && narrowTop.pressed === 'false' && narrowTop.hit, `narrow Now Playing has no tabs or side buttons; Lyrics is in the pill at the top right, clickable, not lit on the song (${JSON.stringify(narrowTop)})`);
      const narrowMenu = await exec(`!!document.querySelector('[data-np-menu-btn]')`);
      check(narrowMenu, 'narrow Now Playing\'s transport row ends with the 3-dot too');
      // Narrow lyrics: centred whatever the script (it used to be only right-to-left text), and the
      // scrollbar behaves like macOS's: invisible at rest, there while scrolling, gone again after.
      // A custom ::-webkit-scrollbar otherwise stays on screen whenever the content overflows.
      // Measured in pixels: the bar's strip against the strip beside it, in the real rendered window.
      await exec(`window.__sonusTest.setCurrentLyrics(Array.from({ length: 90 }, (_, i) => 'A lyric line number ' + i).join('\\n'))`);
      await realClick('.nav-lyrics-btn');
      const lyr380 = await waitFor(`(() => { const s = document.querySelector('.np-narrow-lyrics'); if (!s) return null; const t = s.firstElementChild; return { align: getComputedStyle(t).textAlign, overflows: s.scrollHeight > s.clientHeight + 50, dir: getComputedStyle(t).direction }; })()`, v => v && v.overflows);
      check(lyr380 && lyr380.align === 'center' && lyr380.dir === 'ltr', `narrow lyrics are centred for left-to-right text too (${JSON.stringify(lyr380)})`);
      await sleep(1300);
      const barContrast = async () => {
        const r = await exec(`(() => { const b = document.querySelector('.np-narrow-lyrics').getBoundingClientRect(); return { x: Math.round(b.right) - 16, y: Math.round(b.top) + 72, width: 16, height: 60 }; })()`); // below the Lyrics button at the top right, and the lyrics' 64px top fade
        const img = await mainWindow.webContents.capturePage(r);
        const { width, height } = img.getSize(); const bmp = img.toBitmap();
        const lumAt = (x0, x1) => { let sum = 0, n = 0; for (let y = 0; y < height; y++) for (let x = Math.floor(x0 * width); x < Math.floor(x1 * width); x++) { const i = (y * width + x) * 4; sum += bmp[i] * 0.114 + bmp[i + 1] * 0.587 + bmp[i + 2] * 0.299; n++; } return sum / n; };
        return +(Math.max(lumAt(0.70, 0.84), lumAt(0.84, 1)) - lumAt(0.20, 0.45)).toFixed(1);
      };
      const atRest = await barContrast();
      await exec(`(() => { const s = document.querySelector('.np-narrow-lyrics'); s.scrollTop = 4; })()`);
      await sleep(120);
      await exec(`(() => { const s = document.querySelector('.np-narrow-lyrics'); s.scrollTop = 8; })()`);
      await sleep(150);
      const whileScrolling = await barContrast();
      await sleep(1500);
      const afterIdle = await barContrast();
      check(Math.abs(atRest) < 4 && whileScrolling > atRest + 6 && Math.abs(afterIdle) < 4,
        `the narrow scrollbar is invisible at rest (${atRest}), shows while scrolling (${whileScrolling}) and fades away after (${afterIdle})`);
      // the Lyrics pill is lit while the lyrics show, and there is no orb over them
      const lit380 = await exec(`({ on: document.querySelector('.nav-lyrics-btn')?.getAttribute('aria-pressed'), orbs: document.querySelectorAll('[data-side-orb]').length })`);
      check(lit380.on === 'true' && lit380.orbs === 0, `on the narrow lyrics the Lyrics button is lit and nothing sits over the text (${JSON.stringify(lit380)})`);
      // the reading spotlight: big bold lines; the lit ones sit in the reading band and follow the scroll
      const spotState = `(() => { const s = document.querySelector('.np-narrow-lyrics'); const st = s.getBoundingClientRect().top; const band = st + (+s.dataset.band || 0); const ls = [...s.querySelectorAll('.lyrics-spot-line')];
        const lit = ls.map((l, i) => [l, i]).filter(([l]) => l.dataset.spot === 'lit'); const cs = getComputedStyle(ls[0]);
        return { n: ls.length, litIdx: lit.map(([, i]) => i), off: lit.map(([l]) => { const b = l.getBoundingClientRect(); return Math.round(b.top + b.height / 2 - band); }), row: parseFloat(cs.lineHeight) + parseFloat(cs.marginBottom), fs: parseFloat(cs.fontSize), fw: +cs.fontWeight,
          dim: ls.filter(l => l.dataset.spot === 'dim').length, firstTop: Math.round(ls[0].getBoundingClientRect().top - st), bandAt: Math.round((+s.dataset.band || 0) / s.clientHeight * 100) }; })()`;
      const sp0 = await exec(spotState);
      await exec(`(() => { const s = document.querySelector('.np-narrow-lyrics'); s.scrollTop = 900; })()`);
      const sp1 = await waitFor(spotState, v => v && v.litIdx.length && v.litIdx[0] > 10, 2000);
      const inBand = (sp) => sp.off.length > 0 && sp.off.every((o) => Math.abs(o) <= sp.row * 2.6);
      check(sp0.fs >= 19 && sp0.fw >= 700 && sp0.firstTop < 160 && sp0.litIdx.length >= 2 && sp0.litIdx[0] === 0 && inBand(sp0) && sp0.dim > 40,
        `narrow lyrics are a reading spotlight: big bold lines starting at the top, the light on the first ones, the rest dim (${JSON.stringify({ fs: sp0.fs, fw: sp0.fw, firstTop: sp0.firstTop, lit: sp0.litIdx, off: sp0.off, dim: sp0.dim })})`);
      check(sp1 && sp1.litIdx[0] > 10 && inBand(sp1) && sp1.bandAt >= 38 && sp1.bandAt <= 46, `scrolling moves the light, which settles a little above the middle (${JSON.stringify(sp1 && { lit: sp1.litIdx, off: sp1.off, bandAt: sp1.bandAt })})`);
      await exec(`(() => { const s = document.querySelector('.np-narrow-lyrics'); s.scrollTop = 0; })()`);
      await realClick('.nav-lyrics-btn');
      const backToSong = await waitFor(`({ lyrics: !!document.querySelector('.np-narrow-lyrics'), on: document.querySelector('.nav-lyrics-btn')?.getAttribute('aria-pressed') })`, v => v && !v.lyrics, 3000);
      check(backToSong && !backToSong.lyrics && backToSong.on === 'false', `tapping the lit Lyrics button goes back to the song (${JSON.stringify(backToSong)})`);
      // a song without lyrics: only Chill in the pill
      await exec(`window.__sonusTest.setCurrentLyrics(null)`);
      np = await settledPill(v => v.tools === 'chill');
      check(np && np.tools === 'chill', `at phone width a song without lyrics leaves only Chill in its pill (${np && np.tools})`);
      // the pill is only on the song: none on the Library
      await exec(`window.__sonusTest.setView('library')`);
      await waitFor(`window.__sonusTest.getView()`, v => v === 'library');
      check(await waitFor(`!document.querySelector('[data-np-pill]')`, v => v === true, 3000) === true, 'at phone width the song\'s pill is only on the song: none on the Library');
      await exec(`window.__sonusTest.setCurrentLyrics(Array.from({ length: 90 }, (_, i) => 'A lyric line number ' + i).join('\\n'))`);
      const narrowPill = await waitFor(`!!document.querySelector('[data-pill-menu-btn]')`, v => v === true);
      check(narrowPill === true, 'the narrow player pill has the 3-dot as its last button');
      // Chill at phone width: Chill mode needs a wide window, so it fills the screen and opens it
      await realClick('.nav-np-tab');
      await settledPill(v => v.tools === 'lyrics,chill');
      const before = mainWindow.getBounds();
      await realClick('[data-np-tool="chill"]');
      const grew = await waitFor(`({ chill: !!document.querySelector('.chill-scene'), w: innerWidth, lit: !!document.querySelector('.nav-np-tab.active') })`, v => v && v.chill && v.w > 900, 6000);
      check(grew && grew.chill && grew.w > 900 && grew.lit && mainWindow.getBounds().width > before.width, `tapping Chill in a narrow window fills the screen and opens Chill mode (${JSON.stringify({ ...grew, before: before.width, after: mainWindow.getBounds().width })})`);
      await exec(`window.__sonusTest.setChillMode(false); window.__sonusTest.setView('library')`);
      await waitFor(`!document.querySelector('.chill-scene')`, v => v === true, 4000);
      check(await waitFor(`!document.querySelector('[data-np-pill]') && innerWidth > 900`, v => v === true, 3000) === true, 'back at full width, the Library has no song pill either');
      await exec(`window.__sonusTest.setCurrentLyrics(null)`);
      mainWindow.setContentSize(1000, 700);
      await sleep(400);
    }

    // ── Skipping songs on Now Playing: sharp covers, no blank, colours that crossfade ──
    // A recorded flicker while skipping: patchwork frames (rectangles of background in a different
    // colour) during the 1s colour ease, and a soft 300px thumbnail shown before the sharp cover.
    // The colour eased by repainting huge blurred layers every frame (measured: ~200 large repaints
    // per skip); now each colour is its own static layer and they crossfade by opacity
    // (useCrossfadeStack). And a skip keeps the previous cover up until the new song's SHARP cover
    // is decoded (coverCache.js), so the thumbnail never shows when the cover loads in time.
    {
      const miniFile3 = path.join(app.getPath('userData'), 'smoke-mini-3.mp3');
      await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), miniFile3);
      const origPath3 = await exec(`window.__sonusTest.getLibrary()[0].filePath`);
      const origThumb = await exec(`window.__sonusTest.getLibrary()[0].thumb`);
      await exec(`(() => { const a = document.querySelector('audio'); a.loop = true; if (a.paused) a.play().catch(() => {}); })()`);
      await exec(`window.__sonusTest.setView('now_playing')`);
      await waitFor(`window.__sonusTest.getView()`, v => v === 'now_playing');
      // the sharp cover replaces the stand-in on opening
      const opened = await waitFor(`(() => { const ims = [...document.querySelectorAll('.np-artwork img')]; const top = ims[ims.length - 1]; return top ? top.dataset.sharp : null; })()`, v => v === 'true', 3000);
      check(opened === 'true', `opening Now Playing ends on the file's own sharp cover, not the thumbnail (${opened})`);
      await waitFor(`!!document.querySelector('audio') && !document.querySelector('audio').paused`, v => v === true);
      await sleep(1300);
      const flare = `(() => { const c = document.querySelector('[data-np-layer] .liquid-cover'); return c ? c.dataset.liquidPalette : null; })()`;
      const before = await exec(flare);
      // count large layer repaints during the change (DevTools' own paint events)
      const dbgP = mainWindow.webContents.debugger;
      dbgP.attach('1.3');
      const bigPaints = []; const onMsg = (e, m, p) => { if (m === 'LayerTree.layerPainted' && p.clip.width * p.clip.height > 1e6) bigPaints.push(p.layerId); };
      dbgP.on('message', onMsg);
      await dbgP.sendCommand('LayerTree.enable');
      // Liquid colour redraws its canvas every frame while the music plays (a WebGL texture, not a
      // blur being repainted), which DevTools also reports as a large paint: count 1.3s of steady
      // playback first, and judge the song change by what it ADDS to that.
      await sleep(300); bigPaints.length = 0;
      const byLayer = (xs) => xs.reduce((m, id) => (m[id] = (m[id] || 0) + 1, m), {});
      await sleep(1300); const steadyPaints = byLayer(bigPaints); bigPaints.length = 0;
      await exec(`(() => { window.__art = []; window.__artRun = true; const tick = () => { const ims = [...document.querySelectorAll('.np-artwork img')];
        window.__art.push({ t: performance.now() - (window.__artT0 ?? performance.now()), sum: [...document.querySelectorAll('.np-artwork [data-art-layer]')].reduce((a, l) => a + parseFloat(getComputedStyle(l).opacity), 0),
          thumbShown: ims.some(i => i.dataset.sharp === 'false' && parseFloat(getComputedStyle(i).opacity) > 0.05 && parseFloat(getComputedStyle(i.parentElement).opacity) > 0.05) });
        if (window.__artRun) requestAnimationFrame(tick); }; requestAnimationFrame(tick); })()`);
      const newThumb = await exec(`(() => { const cv = document.createElement('canvas'); cv.width = 40; cv.height = 40; const c = cv.getContext('2d'); c.fillStyle = '#1a7fd0'; c.fillRect(0, 0, 40, 40); return cv.toDataURL(); })()`);
      await exec(`window.__artT0 = performance.now(); window.__sonusTest.patchCurrentTrack({ filePath: ${JSON.stringify(miniFile3)}, thumb: ${JSON.stringify(newThumb)} })`);
      const early = await waitFor(flare, v => v && v !== before, 300);
      await sleep(1300);
      const later = await exec(flare);
      const changePaints = byLayer(bigPaints);
      // a crossfade adds new layers, each painted once or twice; a colour TRANSITION repaints one layer every frame
      // (the liquid canvas redraws every frame by design: layers already painting continuously in steady playback are left out)
      const busiest = Object.entries(changePaints).filter(([id]) => (steadyPaints[id] || 0) < 10).map(([id, n]) => [id, n - (steadyPaints[id] || 0)]).sort((a, b) => b[1] - a[1])[0] || ['-', 0];
      dbgP.off('message', onMsg);
      dbgP.detach();
      const art = await exec(`(() => { window.__artRun = false; const a = window.__art; const th = a.filter(x => x.thumbShown); return { frames: a.length, minSum: Math.min(...a.map(x => x.sum)), thumbFrames: th.length, firstThumbMs: th.length ? Math.round(th[0].t) : null }; })()`);
      // The thumbnail may stand in only once the sharp cover has missed COVER_WAIT_MS (250ms): a slow
      // machine legitimately gets there; showing it earlier is the bug.
      check(art.frames > 30 && art.minSum > 0.8 && (art.thumbFrames === 0 || art.firstThumbMs >= 220),
        `a skip goes straight from one sharp cover to the next: never an empty cover area (lowest total opacity ${art.minSum?.toFixed?.(2)}), no soft thumbnail before the wait is up (${art.thumbFrames} frames, first at ${art.firstThumbMs}ms)`);
      check(early && early !== before && later === early, `the background changes AT ONCE with the song (no wait), to the new cover (${before} -> ${early} -> ${later})`);
      check(busiest[1] <= 6, `a song change keeps no layer repainting (crossfades, never colour transitions): the busiest layer repainted ${busiest[1]} more times than in steady playback (${Object.keys(changePaints).length} layers painted in 1.3s; the old lights' colour transition repainted one every frame)`);
      // skipping back to a song whose sharp cover is cached is instant (no stand-in at all)
      await exec(`window.__art = []; window.__artRun = true; (function tick(){ const ims = [...document.querySelectorAll('.np-artwork img')]; window.__art.push({ thumbShown: ims.some(i => i.dataset.sharp === 'false' && parseFloat(getComputedStyle(i).opacity) > 0.05) }); if (window.__artRun) requestAnimationFrame(tick); })()`);
      await exec(`window.__sonusTest.patchCurrentTrack({ filePath: ${JSON.stringify(origPath3)}, thumb: ${JSON.stringify(origThumb)} })`);
      await sleep(600);
      const back = await exec(`(() => { window.__artRun = false; return window.__art.filter(x => x.thumbShown).length; })()`);
      check(back === 0, `back to a song whose cover is cached: the sharp cover, at once (${back} thumbnail frames)`);
      // liquid colour is drawn only while Now Playing is open: closed (it stays mounted), it stops
      const npFrames = (ms) => exec(`new Promise((res) => { const c = () => +(document.querySelector('[data-np-layer] .liquid-cover-canvas')?.dataset.liquidFrames || 0); const a = c(); setTimeout(() => res(c() - a), ${ms}); })`);
      const openDrawn = await npFrames(500);
      await exec(`window.__sonusTest.setView('library')`);
      await sleep(500);
      const closedDrawn = await npFrames(600);
      check(openDrawn > 10 && closedDrawn === 0, `liquid colour draws while Now Playing is open and the song plays (${openDrawn} frames in 0.5s), and not at all once it is closed (${closedDrawn})`);
      await exec(`document.querySelector('audio').loop = false`);
      await sleep(300);
    }

    // ── Chill mode: Now Playing as a turntable (ChillScene.jsx) ─────────────
    // The photo fills Now Playing, the artwork is the spinning record, and the
    // framing must keep the record in view and clear of the bar at every
    // window shape. Playing track from the mini block above.
    {
      const execC = (c) => mainWindow.webContents.executeJavaScript(c, true);
      // macOS has no getter for the traffic lights; main.js records the last
      // requested state on the window (setWindowButtons).
      const lights = async (want) => {
        for (let i = 0; i < 40; i++) { if (mainWindow.__sonusButtonsVisible === want) return true; await sleep(150); }
        return mainWindow.__sonusButtonsVisible;
      };
      const chrome = `(() => { const q = (s) => document.querySelector(s); const op = (s) => (q(s) ? getComputedStyle(q(s)).opacity : null);
        return { idle: !!q('.chill-scene--idle'), bar: op('.chill-bar'), tabs: op('.nav-pill'), exit: op('.chill-exit-btn'), scene: op('.chill-scene-btn'),
          tabsInert: !!q('.nav-pill')?.inert, exitInert: !!q('.chill-exit-btn')?.inert }; })()`;
      const allOpacity = (v, o) => v && [v.bar, v.tabs, v.exit, v.scene].every(x => x === o);
      mainWindow.setContentSize(1000, 700);
      await sleep(400);
      // The fixture is only 20s long and this block runs longer than that from
      // the moment playback started — loop it so it can't end underneath us.
      await execC(`(() => { const a = document.querySelector('audio'); a.loop = true; if (a.paused) a.play().catch(() => {}); })()`);
      await execC(`window.__sonusTest.setView('library')`);
      // (Now Playing alone, opened from the Library: the floating player there opens it beside the Library)
      await execC(`window.__sonusTest.openNowPlaying(false)`);
      await waitFor(`window.__sonusTest.getView()`, v => v === 'now_playing');
      check(await waitFor(`!!document.querySelector('.chill-enter-btn')`, v => v === true) === true, 'full-width Now Playing offers a Chill mode button');
      await execC(`document.querySelector('.chill-enter-btn').click()`);
      const sceneUp = await waitFor(`(() => { const s = document.querySelector('.chill-scene'); const p = document.querySelector('.chill-photo'); return !!s && s.dataset.chillState === 'ready' && !!p && p.complete && p.naturalWidth === 2752; })()`, v => v === true);
      check(sceneUp === true, 'Chill mode shows the turntable photo (loaded at full size)');
      const bleed = await execC(`(() => { const r = document.querySelector('.chill-scene').getBoundingClientRect(); const d = document.querySelector('.chill-drag-strip').getBoundingClientRect();
        return { l: r.left, t: r.top, w: r.width, h: r.height, iw: innerWidth, ih: innerHeight, stripTop: d.top, stripH: d.height, region: getComputedStyle(document.querySelector('.chill-drag-strip')).getPropertyValue('-webkit-app-region') }; })()`);
      check(bleed.l === 0 && bleed.t === 0 && Math.abs(bleed.w - bleed.iw) < 1 && Math.abs(bleed.h - bleed.ih) < 1,
        `the photo fills the whole window, title strip included (${JSON.stringify(bleed)})`);
      check(bleed.stripTop === 0 && bleed.stripH === 42 && bleed.region === 'drag', `a 42px drag band keeps the window movable from the top edge (${bleed.stripH}px, ${bleed.region})`);
      check(await execC(`!!document.querySelector('.chill-exit-btn')`), 'the exit button joins the title strip');
      // Electron's draggable area is built in DOCUMENT ORDER (a later drag region
      // is unioned over earlier ones, a later no-drag subtracted), not z-index.
      // The drag band must therefore precede every title-strip button, or it
      // re-claims their area as draggable and none of them can be clicked (this
      // shipped broken once: JS .click() in tests bypasses the OS drag layer).
      const regionOrder = await execC(`(() => { const strip = document.querySelector('.chill-drag-strip');
        return ['.nav-pill', '.chill-exit-btn', '.chill-scene-btn'].map(sel => { const el = document.querySelector(sel);
          return { sel, region: getComputedStyle(el).getPropertyValue('-webkit-app-region'), after: !!(strip.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) }; }); })()`);
      check(regionOrder.every(o => o.region === 'no-drag' && o.after),
        `every title-strip button is no-drag AND comes after the drag band in document order, so it stays clickable (${JSON.stringify(regionOrder)})`);
      // Every strip button must be the TOPMOST thing at its own position — a
      // layer over it would swallow the click just as surely as a drag region.
      const hitTest = await execC(`(() => { const out = {}; const sels = { home: '.nav-pill-btn[aria-label="Home"]', library: '.nav-pill-btn[aria-label="Library"]', add: '.nav-add-btn', exit: '.chill-exit-btn', scene: '.chill-scene-btn', menu: '[data-chill-menu-btn]', transport: '.chill-transport button' };
        for (const [k, s] of Object.entries(sels)) { const el = document.querySelector(s); if (!el) { out[k] = false; continue; } const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); out[k] = !!top && (top === el || el.contains(top)); }
        return out; })()`);
      check(Object.values(hitTest).every(Boolean), `every title-strip button and the transport controls are topmost at their own position (${JSON.stringify(hitTest)})`);
      // ── the ⋮ track menu in the Chill bar (the same menu the pill and Now Playing open) ──
      const menuBtn = await execC(`(() => { const b = document.querySelector('[data-chill-menu-btn]'); const bar = document.querySelector('.chill-bar').getBoundingClientRect(); if (!b) return null; const r = b.getBoundingClientRect(); return { inBar: r.left >= bar.left && r.right <= bar.right && r.top >= bar.top && r.bottom <= bar.bottom, label: b.getAttribute('aria-label') }; })()`);
      check(menuBtn && menuBtn.inBar && menuBtn.label === 'More', `the Chill bar has a ⋮ button inside it (${JSON.stringify(menuBtn)})`);
      await execC(`document.querySelector('[data-chill-menu-btn]').click()`);
      const menuOpen = await waitFor(`(() => { const m = document.querySelector('.track-dropdown'); if (!m) return null; const r = m.getBoundingClientRect(); const b = document.querySelector('[data-chill-menu-btn]').getBoundingClientRect(); const it = m.querySelector('.track-dropdown-item'); const ir = it.getBoundingClientRect(); const top = document.elementFromPoint(ir.left + 20, ir.top + ir.height / 2);
        return { items: [...m.querySelectorAll('.track-dropdown-item')].map(i => i.textContent.trim()), inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, above: r.bottom <= b.top + 8, hit: !!top && !!top.closest('.track-dropdown') }; })()`, v => v && v.items.length > 0);
      check(menuOpen && menuOpen.items.join('|') === 'Add to Favourites|Start Mix|Edit Tags…|Reveal in Finder|Search in YouTube' && menuOpen.inView && menuOpen.above && menuOpen.hit,
        `the ⋮ opens the track menu over the photo: all five items, inside the window, above the bar, on top (${JSON.stringify(menuOpen)})`);
      // the chrome is held up while the menu is open, even past the idle time
      await sleep(4800);
      check(await execC(`getComputedStyle(document.querySelector('.chill-bar')).opacity`) === '1' && await execC(`!document.querySelector('.chill-scene--idle')`), 'the bar stays up while the menu is open (it does not fade out from under it)');
      // Escape closes the menu first and stays in Chill mode
      await execC(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      const afterMenuEsc = await waitFor(`({ menu: !!document.querySelector('.track-dropdown'), scene: !!document.querySelector('.chill-scene') })`, v => v && v.menu === false);
      check(afterMenuEsc && afterMenuEsc.menu === false && afterMenuEsc.scene === true, `Escape closes the menu first and stays in Chill mode (${JSON.stringify(afterMenuEsc)})`);
      // the button toggles it, and a click anywhere else closes it
      await execC(`document.querySelector('[data-chill-menu-btn]').click()`);
      check(await waitFor(`!!document.querySelector('.track-dropdown')`, v => v === true) === true, 'the ⋮ opens it again');
      await execC(`document.querySelector('[data-chill-menu-btn]').click()`);
      check(await waitFor(`!document.querySelector('.track-dropdown')`, v => v === true) === true, 'clicking the ⋮ again closes it (a toggle)');
      await execC(`document.querySelector('[data-chill-menu-btn]').click()`);
      await waitFor(`!!document.querySelector('.track-dropdown')`, v => v === true);
      await execC(`document.querySelector('.chill-photo').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
      check(await waitFor(`!document.querySelector('.track-dropdown')`, v => v === true) === true, 'a click elsewhere closes it');
      check(await lights(true) === true, 'the traffic lights are shown while the chrome is up');
      check(await execC(`document.querySelectorAll('[data-np-layer] .liquid-cover').length`) === 0, "Chill mode doesn't also run Now Playing's liquid colour under its photo");
      check(await execC(`!document.querySelector('.np-artwork')`), "Chill mode replaces Now Playing's own artwork card");

      // the spin: runs at full speed while playing, and the art really rotates
      const spinning = await waitFor(`(() => { const a = document.querySelector('.chill-spin')?.getAnimations()[0]; return a ? { s: a.playState, r: a.playbackRate } : null; })()`, v => v && v.s === 'running' && v.r > 0.95);
      check(spinning && spinning.s === 'running' && spinning.r > 0.95, `the record spins at full speed while playing (${JSON.stringify(spinning)})`);
      const angle = `(() => { const m = new DOMMatrix(getComputedStyle(document.querySelector('.chill-spin')).transform); return Math.atan2(m.b, m.a) * 180 / Math.PI; })()`;
      const a1 = await execC(angle); await sleep(250); const a2 = await execC(angle);
      check(Math.abs(a2 - a1) > 5 && a2 !== a1, `the artwork's angle actually changes (${a1.toFixed(1)}° -> ${a2.toFixed(1)}°)`);
      const css = await execC(`(() => ({ mask: getComputedStyle(document.querySelector('.chill-grooves')).maskImage, blur: getComputedStyle(document.querySelector('.chill-bar')).backdropFilter }))()`);
      check(css.mask !== 'none' && String(css.blur).includes('blur'), `built CSS keeps the groove mask and the bar's blur (${JSON.stringify(css)})`);

      // framing at several window shapes: covered, record in view, clear of the bar
      const framing = `(() => {
        const s = document.querySelector('.chill-scene').getBoundingClientRect();
        const st = document.querySelector('.chill-stage').getBoundingClientRect();
        const d = document.querySelector('.chill-disc').getBoundingClientRect();
        const b = document.querySelector('.chill-bar').getBoundingClientRect();
        return { w: s.width, h: s.height, covered: st.left <= s.left + 1 && st.top <= s.top + 1 && st.right >= s.right - 1 && st.bottom >= s.bottom - 1,
          inView: d.left >= s.left - 1 && d.right <= s.right + 1 && d.top >= s.top - 1 && d.bottom <= s.bottom + 1,
          clearOfBar: d.bottom <= b.top + 1, frac: d.width / s.width };
      })()`;
      for (const [w, h] of [[1000, 700], [1600, 900], [700, 900], [1400, 500], [2200, 700]]) {
        mainWindow.setContentSize(w, h);
        // The size changes first and the stage's transform follows a frame later
        // (ResizeObserver -> state), so wait for the framing to be consistent —
        // "covered" is false before it settles, true after (and a real failure
        // still returns the last value, so the check below still fails).
        let f = await waitFor(framing, v => v && Math.abs(v.w - w) < 4 && v.covered);
        // ...and a stale stage can also look "covered" (a bigger one covers a
        // smaller box), so require two identical samples before judging.
        for (let i = 0; i < 20; i++) {
          await sleep(200);
          const f2 = await execC(framing);
          const same = JSON.stringify(f2) === JSON.stringify(f);
          f = f2;
          if (same && f.covered) break;
        }
        check(f && f.covered && f.inView && f.clearOfBar && f.frac > 0.3 && f.frac < 0.8,
          `framing at ${w}x${h}: photo covers, record in view and clear of the bar, ~${Math.round((f?.frac || 0) * 100)}% wide (${JSON.stringify(f)})`);
      }
      mainWindow.setContentSize(1000, 700);
      await sleep(300);

      // the whole chrome melts away together after a quiet few seconds while
      // playing: the bar, the title strip's buttons, and the traffic lights
      // If this fails, say what held the chrome up: something waking it, or a pointer resting on it.
      await execC(`(() => { const w = window.__wakes = { n: 0, last: [] }; for (const t of ['mousemove', 'mousedown', 'keydown', 'wheel']) window.addEventListener(t, (e) => { w.n++; w.last = [t, e.isTrusted, e.clientX, e.clientY, String(e.target.className || e.target.tagName).slice(0, 40)]; }, true); })()`);
      const gone = await waitFor(chrome, v => allOpacity(v, '0'), 9000);
      const whyUp = allOpacity(gone, '0') ? '' : await execC(`JSON.stringify({ wakes: window.__wakes, hover: [...document.querySelectorAll('[data-chill-chrome]:hover')].map(e => String(e.className).slice(0, 40)), menu: !!document.querySelector('.track-dropdown'), search: !!document.querySelector('.search-panel'), picker: !!document.querySelector('.chill-picker'), dialog: !!document.querySelector('.confirm-modal-panel'), paused: document.querySelector('audio')?.paused })`);
      check(allOpacity(gone, '0') && gone.idle && gone.tabsInert && gone.exitInert,
        `bar, tabs, search, add and exit all fade out together and stop taking clicks (${JSON.stringify(gone)} ${whyUp})`);
      check(await lights(false) === true, 'the traffic lights hide once the fade has finished');
      // ...and come back when the pointer moves (reported by main, since the
      // title strip is a drag area the page never sees the pointer over)
      mainWindow.webContents.send('window:pointer-moved');
      // wait for the SETTLED state: the opacities reach 1 a beat before the idle flag and inert clear
      const back = await waitFor(chrome, v => allOpacity(v, '1') && !v.idle && !v.tabsInert && !v.exitInert);
      check(allOpacity(back, '1') && !back.idle && !back.tabsInert, `a pointer move from main brings all of it back (${JSON.stringify(back)})`);
      check(await lights(true) === true, 'the traffic lights return at once with the chrome');
      // resting the pointer on a chrome element keeps it up. A synthetic DOM event
      // would not do: what counts is the browser's own :hover (a remembered flag from
      // an earlier move went stale whenever the pointer left without an event, and held
      // the chrome up forever), so use genuine input — sendInputEvent reaches the
      // renderer's widget and updates hover state, unlike a dispatched event.
      const barCentre = await execC(`(() => { const r = document.querySelector('.chill-bar').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: barCentre.x, y: barCentre.y });
      const hoverTook = await waitFor(`!!document.querySelector('[data-chill-chrome]:hover')`, v => v === true);
      check(hoverTook === true, 'a genuine pointer over the bar registers as :hover');
      await sleep(4600);
      check(allOpacity(await execC(chrome), '1'), 'the chrome stays up while the pointer rests on it');
      mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: 12, y: 300 }); // off the chrome (open photo)
      await waitFor(chrome, v => allOpacity(v, '0'), 9000);
      await execC(`document.querySelector('audio').pause()`);
      const stopped = await waitFor(`(() => { const sc = document.querySelector('.chill-scene'); const a = document.querySelector('.chill-spin')?.getAnimations()[0]; return { idle: sc.classList.contains('chill-scene--idle'), s: a?.playState }; })()`, v => v && v.s === 'paused', 9000);
      check(stopped && stopped.s === 'paused' && stopped.idle === false, `pausing eases the record to a stop and brings the controls back (${JSON.stringify(stopped)})`);
      check(allOpacity(await waitFor(chrome, v => allOpacity(v, '1')), '1') && await lights(true) === true, 'while paused the whole chrome (and the traffic lights) stays up');
      await execC(`document.querySelector('audio').play()`);
      const again = await waitFor(`(() => { const a = document.querySelector('.chill-spin')?.getAnimations()[0]; return a ? { s: a.playState, r: a.playbackRate } : null; })()`, v => v && v.s === 'running' && v.r > 0.95, 9000);
      check(again && again.s === 'running', 'playing again spins it back up');

      // the exit button in the title strip leaves Chill mode and restores everything
      mainWindow.webContents.send('window:pointer-moved');
      await waitFor(chrome, v => allOpacity(v, '1'));
      await execC(`document.querySelector('.chill-exit-btn').click()`);
      const exited = await waitFor(`({ scene: !!document.querySelector('.chill-scene'), exit: !!document.querySelector('.chill-exit-btn'), tabs: getComputedStyle(document.querySelector('.nav-pill')).opacity, view: window.__sonusTest.getView() })`, v => v && v.scene === false && v.exit === false);
      check(exited && !exited.scene && !exited.exit && exited.view === 'now_playing' && exited.tabs === '1', `the exit button leaves Chill mode (${JSON.stringify(exited)})`);
      check(await lights(true) === true, 'leaving Chill mode keeps the traffic lights visible');
      await execC(`window.__sonusTest.setChillMode(true)`);
      await waitFor(`!!document.querySelector('.chill-scene')`, v => v === true);
      await waitFor(chrome, v => allOpacity(v, '0'), 9000);
      check(await lights(false) === true, 'back in Chill mode the lights hide again after the idle fade');

      // the preference survives a narrow excursion but only renders where it can
      mainWindow.setContentSize(500, 700);
      await waitFor(`!document.querySelector('.chill-scene')`, v => v === true);
      check(await waitFor(`!document.querySelector('.chill-scene') && !!document.querySelector('.nav-np-tab.icon-only') && !!document.querySelector('[data-np-tool="chill"]')`, v => v === true, 3000) === true, 'narrow windows show no Chill scene, only the Chill button in the song\'s pill (which fills the screen first)');
      check(await lights(true) === true, 'going narrow while the lights were hidden puts them back');
      check(await execC(`getComputedStyle(document.querySelector('.nav-pill')).opacity`) === '1', 'and the title strip is back too');
      mainWindow.setContentSize(1000, 700);
      check(await waitFor(`!!document.querySelector('.chill-scene')`, v => v === true) === true, 'growing back to full width restores Chill mode');

      // Escape leaves Chill mode but not Now Playing
      await execC(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
      const left = await waitFor(`({ scene: !!document.querySelector('.chill-scene'), view: window.__sonusTest.getView(), back: !!document.querySelector('.nav-back-btn') })`, v => v && v.scene === false);
      check(left && left.scene === false && left.view === 'now_playing' && left.back, `Escape exits Chill mode and stays on Now Playing (${JSON.stringify(left)})`);
      await execC(`(() => { const a = document.querySelector('audio'); a.loop = false; a.currentTime = 0; })()`);
      await execC(`window.__sonusTest.setView('library')`);
      await sleep(300);
    }

    // ── Chill scenes: the picker, the hammock scene, its live phone screen, and
    // the animated photo (ChillBeach.jsx, ChillLivingPhoto.jsx) ───────────────
    {
      const execS = (c) => mainWindow.webContents.executeJavaScript(c, true);
      mainWindow.setContentSize(1000, 700);
      await sleep(400);
      await execS(`(() => { const a = document.querySelector('audio'); a.loop = true; if (a.paused) a.play().catch(() => {}); })()`);
      await execS(`window.__sonusTest.setView('library')`);
      // (Now Playing alone, opened from the Library: the floating player there opens it beside the Library)
      await execS(`window.__sonusTest.openNowPlaying(false)`);
      await waitFor(`window.__sonusTest.getView()`, v => v === 'now_playing');
      await execS(`window.__sonusTest.setChillScene('turntable'); window.__sonusTest.setChillMode(true)`);
      await waitFor(`!!document.querySelector('.chill-scene[data-scene="turntable"]')`, v => v === true);
      const wakeChrome = async () => {
        mainWindow.webContents.send('window:pointer-moved');
        await waitFor(`getComputedStyle(document.querySelector('.chill-scene-btn')).opacity`, v => v === '1');
      };
      await wakeChrome();

      // the picker
      await execS(`document.querySelector('.chill-scene-btn').click()`);
      const picker = await waitFor(`(() => { const p = document.querySelector('.chill-picker'); if (!p) return null; const r = p.getBoundingClientRect(); const top = document.elementFromPoint(r.left + 30, r.top + 30);
        return { items: [...p.querySelectorAll('.chill-picker-item')].map(b => b.dataset.sceneId + (b.classList.contains('active') ? '*' : '')), onTop: !!top && !!top.closest('.chill-picker') }; })()`, v => v && v.items.length > 0);
      check(picker && picker.items.join() === 'turntable*,beach,room' && picker.onTop, `the scene picker lists all three scenes, marks the current one, and sits on top (${JSON.stringify(picker)})`);
      await execS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
      const escPicker = await waitFor(`({ picker: !!document.querySelector('.chill-picker'), scene: !!document.querySelector('.chill-scene') })`, v => v && v.picker === false);
      check(escPicker && escPicker.picker === false && escPicker.scene === true, `Escape closes the picker first and stays in Chill mode (${JSON.stringify(escPicker)})`);
      await execS(`document.querySelector('.chill-scene-btn').click()`);
      await waitFor(`!!document.querySelector('.chill-picker')`, v => v === true);
      await execS(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))`);
      check(await waitFor(`!document.querySelector('.chill-picker')`, v => v === true) === true, 'a click outside the picker closes it');

      // choosing the hammock
      await execS(`document.querySelector('.chill-scene-btn').click()`);
      await waitFor(`!!document.querySelector('.chill-picker')`, v => v === true);
      await execS(`document.querySelector('.chill-picker-item[data-scene-id="beach"]').click()`);
      const chose = await waitFor(`({ scene: document.querySelector('.chill-scene')?.dataset.scene, picker: !!document.querySelector('.chill-picker'), saved: window.localStorage.getItem('sonus.chillScene'), hook: window.__sonusTest.getChillScene() })`, v => v && v.scene === 'beach');
      check(chose && chose.scene === 'beach' && !chose.picker && chose.saved === 'beach' && chose.hook === 'beach', `choosing the hammock switches scene, closes the picker and remembers the choice (${JSON.stringify(chose)})`);
      const photoUp = await waitFor(`(() => { const p = document.querySelector('.chill-scene[data-scene="beach"] .chill-photo'); return !!p && p.complete && p.naturalWidth === 2752; })()`, v => v === true);
      check(photoUp === true, 'the hammock photo loads at full size');

      // the animated photo: WebGL running, and really drawing frames
      const live = await waitFor(`(() => { const c = document.querySelector('.chill-living'); return c ? { gl: c.dataset.gl, live: c.dataset.live, frames: Number(c.dataset.frames || 0) } : null; })()`, v => v && v.gl !== 'pending' && (v.gl === 'fallback' || v.frames >= 10), 9000);
      check(live && live.gl === 'ok' && live.live === 'true', `the photo is drawn by WebGL with its palm and sea masks (${JSON.stringify(live)})`);
      await sleep(1200);
      const live2 = await execS(`Number(document.querySelector('.chill-living').dataset.frames || 0)`);
      check(live && live2 > live.frames + 10, `the animation keeps drawing frames (${live?.frames} -> ${live2})`);

      // the hammock swings, and the phone's overlay swings with it, on BOTH axes (an
      // ellipse): its wrapper's transform is rewritten every frame by the same sway
      // the shader uses
      const swayOf = `(() => { const m = /translate\\(([-0-9.]+)px, ([-0-9.]+)px\\)/.exec(document.querySelector('.chill-phone-sway')?.style.transform || ''); return m ? [parseFloat(m[1]), parseFloat(m[2])] : null; })()`;
      const swaySamples = [];
      for (let i = 0; i < 10; i++) { swaySamples.push(await execS(swayOf)); await sleep(450); }
      const okSamples = swaySamples.every(v => Array.isArray(v));
      const xs = swaySamples.filter(Array.isArray).map(v => v[0]), ys = swaySamples.filter(Array.isArray).map(v => v[1]);
      const rng = (a) => (a.length ? Math.max(...a) - Math.min(...a) : 0);
      check(okSamples && rng(xs) > 0.5 && rng(ys) > 0.5 && Math.max(...xs.map(Math.abs)) < 12 && Math.max(...ys.map(Math.abs)) < 12,
        `the phone overlay swings gently with the hammock on both axes (x range ${rng(xs).toFixed(2)}px, y range ${rng(ys).toFixed(2)}px over ${swaySamples.length} samples)`);

      // the phone screen is live: real title and artist, a moving progress bar,
      // and a play/pause icon that follows the real state
      const phone = await waitFor(`(() => { const p = document.querySelector('[data-chill-phone]'); if (!p) return null; return { text: p.textContent, state: p.querySelector('[data-chill-phone-state]')?.dataset.chillPhoneState, bar: parseFloat(p.querySelector('.chill-phone-progress > div').style.width) || 0 }; })()`, v => v && v.bar > 0);
      check(phone && phone.text.includes('Mini Smoke Track') && phone.text.includes('Mini Artist') && phone.state === 'playing', `the phone shows the real title and artist and a pause icon while playing (${JSON.stringify(phone)})`);
      const bar1 = phone ? phone.bar : 0;
      await sleep(1500);
      const bar2 = await execS(`parseFloat(document.querySelector('.chill-phone-progress > div').style.width) || 0`);
      // The fixture loops at 20s, so the bar may have wrapped from ~100% to the start between the two
      // samples: that is movement too (a frozen bar is the failure this guards).
      check(bar2 > bar1 || (bar1 > 60 && bar2 < 40), `the phone's progress bar moves with playback (${bar1.toFixed(2)}% -> ${bar2.toFixed(2)}%)`);
      await execS(`document.querySelector('audio').pause()`);
      const paused = await waitFor(`document.querySelector('[data-chill-phone-state]')?.dataset.chillPhoneState`, v => v === 'paused');
      check(paused === 'paused', 'the phone shows a play icon once paused');
      await execS(`document.querySelector('audio').play()`);
      check(await waitFor(`document.querySelector('[data-chill-phone-state]')?.dataset.chillPhoneState`, v => v === 'playing') === 'playing', 'and a pause icon again when playing resumes');
      check(await execS(`getComputedStyle(document.querySelector('[data-chill-phone]')).pointerEvents`) === 'none', 'the phone is a picture, not a control (pointer-events none)');

      // framing at several window shapes: covered, phone in view and clear of the bar
      const beachFraming = `(() => {
        const s = document.querySelector('.chill-scene').getBoundingClientRect();
        const st = document.querySelector('.chill-stage').getBoundingClientRect();
        const ph = document.querySelector('[data-chill-phone]').getBoundingClientRect();
        const b = document.querySelector('.chill-bar').getBoundingClientRect();
        return { w: s.width, h: s.height, covered: st.left <= s.left + 1 && st.top <= s.top + 1 && st.right >= s.right - 1 && st.bottom >= s.bottom - 1,
          phoneInView: ph.left >= s.left && ph.right <= s.right && ph.top >= s.top && ph.bottom <= s.bottom,
          clearOfBar: ph.bottom <= b.top + 1, frac: ph.height / s.height };
      })()`;
      for (const [w, h] of [[1000, 700], [1600, 900], [700, 900], [1400, 500], [2200, 700]]) {
        mainWindow.setContentSize(w, h);
        let f = await waitFor(beachFraming, v => v && Math.abs(v.w - w) < 4 && v.covered);
        for (let i = 0; i < 20; i++) {
          await sleep(200);
          const f2 = await execS(beachFraming);
          const same = JSON.stringify(f2) === JSON.stringify(f);
          f = f2;
          if (same && f.covered) break;
        }
        check(f && f.covered && f.phoneInView && f.clearOfBar && f.frac > 0.1 && f.frac < 0.5,
          `hammock framing at ${w}x${h}: photo covers, phone in view and clear of the bar, ~${Math.round((f?.frac || 0) * 100)}% of the height (${JSON.stringify(f)})`);
      }
      mainWindow.setContentSize(1000, 700);
      await sleep(300);

      // ── the study room: the picker's third scene ──────────────────────────
      await wakeChrome();
      await execS(`document.querySelector('.chill-scene-btn').click()`);
      await waitFor(`!!document.querySelector('.chill-picker')`, v => v === true);
      await execS(`document.querySelector('.chill-picker-item[data-scene-id="room"]').click()`);
      const inRoom = await waitFor(`({ scene: document.querySelector('.chill-scene')?.dataset.scene, saved: window.localStorage.getItem('sonus.chillScene') })`, v => v && v.scene === 'room');
      check(inRoom && inRoom.scene === 'room' && inRoom.saved === 'room', `choosing the study room switches scene and remembers it (${JSON.stringify(inRoom)})`);
      check(await waitFor(`(() => { const p = document.querySelector('.chill-scene[data-scene="room"] .chill-photo'); return !!p && p.complete && p.naturalWidth === 2752; })()`, v => v === true) === true, 'the study-room photo loads at full size');
      const roomLive = await waitFor(`(() => { const c = document.querySelector('.chill-living'); return c ? { gl: c.dataset.gl, live: c.dataset.live, frames: Number(c.dataset.frames || 0) } : null; })()`, v => v && v.gl !== 'pending' && (v.gl === 'fallback' || v.frames >= 10), 9000);
      check(roomLive && roomLive.gl === 'ok' && roomLive.live === 'true', `the room is drawn by WebGL with its rain, typing and breathing effects (${JSON.stringify(roomLive)})`);
      await sleep(1200);
      check(await execS(`Number(document.querySelector('.chill-living').dataset.frames || 0)`) > (roomLive?.frames ?? 0) + 10, 'the room keeps drawing frames');

      // the song's artwork on the posters (only the image), and the live laptop screen
      const posters = await waitFor(`(() => { const ps = [...document.querySelectorAll('[data-chill-poster]')]; return ps.length ? { n: ps.length, imgs: ps.every(p => p.querySelector('img')), text: ps.map(p => p.textContent).join('').length, matrix: ps.every(p => p.style.transform.startsWith('matrix3d(')), looks: [...new Set(ps.map(p => [...p.classList].find(c => c.startsWith('chill-poster--'))))].length } : null; })()`, v => v && v.n > 0);
      check(posters && posters.n >= 15 && posters.n <= 30 && posters.imgs && posters.text === 0 && posters.matrix && posters.looks >= 3,
        `the artwork is on ${posters?.n} posters, as the image only, in perspective, in ${posters?.looks} different looks (${JSON.stringify(posters)})`);
      check(await execS(`!!document.querySelector('[data-chill-laptop]')`), 'the laptop shows a live document');

      // lightning, every so often: the first 4.5s after the scene appears, then one every 11-26s;
      // posters and laptop flash with it. The earlier checks above take longer the slower the machine
      // (they run for ~10s under Rosetta), so by the time this loop starts the first flash may
      // already be over and the next is up to 26s away: wait for the flash itself, not for a fixed
      // few seconds, and poll in real time (a flash peaks for ~150ms; a scaled sleep missed it).
      // That the FIRST flash comes ~4.5s in is unit-tested (chillRoom.test.js).
      // Sampled inside the page on every frame: polling over IPC can step over the peak on a slow machine.
      await execS(`(() => { const st = window.__fl = { max: 0, dark: false, dropped: false, run: true }; const tick = () => { const o = document.querySelector('[data-chill-room-overlays]'); const f = o ? Number(o.dataset.flash || 0) : -1;
        if (f <= 0.02) { st.dark = true; if (st.max > 0.5) st.dropped = true; } st.max = Math.max(st.max, f); if (st.run) requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; })()`);
      let flashMax = 0, flashSeenDark = false, flashDroppedAgain = false;
      const flashEnd = Date.now() + 34000;
      while (Date.now() < flashEnd && !(flashMax > 0.5 && flashDroppedAgain)) {
        const st = await execS(`window.__fl`);
        flashMax = st.max; flashSeenDark = st.dark; flashDroppedAgain = st.dropped;
        await new Promise(r => setTimeout(r, 200));
      }
      await execS(`window.__fl.run = false`);
      check(flashMax > 0.5, `a lightning flash lights the room (peak ${flashMax}; waited up to 34s for one)`);
      check(flashSeenDark && flashDroppedAgain, 'and the room goes dark again after it');
      const flashStyle = await execS(`(() => { const o = document.querySelector('[data-chill-room-overlays]'); return { var: getComputedStyle(o).getPropertyValue('--flash'), poster: !!document.querySelector('[data-chill-poster]') }; })()`);
      check(flashStyle.var !== '' && flashStyle.poster, 'the posters and the laptop read the same flash variable');

      // every print carries its OWN measured softness, and the original glare is put back over the art
      const postersFit = await execS(`(() => { const ps = [...document.querySelectorAll('[data-chill-poster]')]; return { n: ps.length, blurs: ps.map(p => parseFloat(p.style.getPropertyValue('--blur'))), glare: !!document.querySelector('[data-chill-glare]') }; })()`);
      // (local px: a small print's box is scaled up more, so its local blur is larger than a big print's)
      check(postersFit.n >= 18 && postersFit.blurs.every(b => b > 0.2 && b < 12) && new Set(postersFit.blurs.map(b => b.toFixed(1))).size >= 3 && postersFit.glare,
        `each print is softened by its own measured blur (${new Set(postersFit.blurs.map(b => b.toFixed(1))).size} distinct values) and the original glare is back on top`);

      // The lightning is an EXPOSURE change: hold the flash at fixed strengths and measure real
      // pixels. At full strength the picture's colours brighten by roughly 10-35% across the
      // room (not a white wash), the same on every channel, and almost nothing clips to white.
      const meanOf = (img, r) => { const { width, height } = img.getSize(); const buf = img.toBitmap(); const sc = width / mainWindow.getContentSize()[0];
        let sum = [0, 0, 0], n = 0; const x0 = Math.max(0, Math.round(r.x * sc)), y0 = Math.max(0, Math.round(r.y * sc)), x1 = Math.min(width, Math.round((r.x + r.w) * sc)), y1 = Math.min(height, Math.round((r.y + r.h) * sc));
        for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { const o = (y * width + x) * 4; sum[0] += buf[o + 2]; sum[1] += buf[o + 1]; sum[2] += buf[o]; n++; }
        return sum.map(v => v / Math.max(1, n)); };
      const regions = await execS(`(() => { const st = document.querySelector('.chill-stage').getBoundingClientRect(); const k = st.width / 2752; const rr = (x, y, w, h) => ({ x: st.left + x * k, y: st.top + y * k, w: w * k, h: h * k }); return { sky: rr(1900, 80, 300, 220), house: rr(2000, 450, 200, 250), wall: rr(2480, 270, 160, 170), laptop: rr(1560, 890, 220, 110) }; })()`);
      await execS(`window.__sonusFlashOverride = 0`); await sleep(500);
      const calmImg = await mainWindow.webContents.capturePage();
      await execS(`window.__sonusFlashOverride = 1`); await sleep(500);
      const flashImg = await mainWindow.webContents.capturePage();
      await execS(`delete window.__sonusFlashOverride`);
      const ratios = {};
      for (const [name, r] of Object.entries(regions)) { const a = meanOf(calmImg, r), b = meanOf(flashImg, r); ratios[name] = { lum: (0.299 * b[0] + 0.587 * b[1] + 0.114 * b[2]) / (0.299 * a[0] + 0.587 * a[1] + 0.114 * a[2]), ch: b.map((v, i) => v / a[i]) }; }
      const lums = Object.values(ratios).map(v => v.lum);
      check(lums.every(v => v > 1.04 && v < 1.4), `a full flash brightens every part of the picture by about 5-40% (${Object.entries(ratios).map(([k, v]) => k + ' x' + v.lum.toFixed(2)).join(', ')})`);
      check(Object.values(ratios).every(v => Math.max(...v.ch) - Math.min(...v.ch) < 0.12), 'the same on every channel: brighter, not tinted or washed toward white');
      // flat white = all three channels pinned (a bright sky that gets a little brighter is not clipping)
      const clipShare = (img) => { const b = img.toBitmap(); let n = 0, c = 0; for (let i = 0; i < b.length; i += 4 * 17) { n++; if (Math.min(b[i], b[i + 1], b[i + 2]) >= 253) c++; } return c / n; };
      const cs0 = clipShare(calmImg), cs1 = clipShare(flashImg);
      check(cs1 - cs0 < 0.015, `almost nothing is pinned to flat white in the flash (${(cs0 * 100).toFixed(2)}% -> ${(cs1 * 100).toFixed(2)}%)`);
      // The coffee's steam moves; the mug and the glass's frame/mullion/sill do NOT (the rain must stay on
      // the glass: it once spilled onto the frame, the mullion between the panes and the sill below).
      await execS(`window.__sonusFlashOverride = 0`); await sleep(400);
      const SPILL_LIMIT = 0.45;
      // Thin strips JUST OUTSIDE each measured glass border — exactly where an over-wide mask lets rain
      // spill (the earlier hand-placed polygons put drops 6-23px past the glass onto the left frame, the
      // slanted edge of the left pane, the gap between the panes, the right frame and the sill below).
      const rects = await execS(`(() => { const st = document.querySelector('.chill-stage').getBoundingClientRect(); const k = st.width / 2752; const rr = (x, y, w, h) => ({ x: st.left + x * k, y: st.top + y * k, w: w * k, h: h * k }); return { steam: rr(1840, 975, 80, 40), mug: rr(1845, 1052, 70, 50), frameL: rr(1388, 200, 5, 560), leftPaneEdge: rr(1752, 300, 3, 500), gapR: rr(1816, 100, 3, 200), frameR: rr(2266, 450, 7, 400), sill: rr(1948, 978, 52, 7) }; })()`);
      const diffOf = (a, b, r) => { const { width } = a.getSize(); const A = a.toBitmap(), B = b.toBitmap(); const sc = width / mainWindow.getContentSize()[0]; const x0 = Math.round(r.x * sc), y0 = Math.round(r.y * sc), x1 = Math.round((r.x + r.w) * sc), y1 = Math.round((r.y + r.h) * sc); let sum = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * width + x) * 4; sum += Math.abs(A[o] - B[o]) + Math.abs(A[o + 1] - B[o + 1]) + Math.abs(A[o + 2] - B[o + 2]); n += 3; } return sum / Math.max(1, n); };
      const seqF = [];
      for (let i = 0; i < 8; i++) { seqF.push(await mainWindow.webContents.capturePage()); await sleep(900); }
      // mean over frame pairs (not the max against one frame): a thin strip catches a drop only now and then
      const meanDiff = (r) => { let s = 0, n = 0; for (let a = 0; a < seqF.length; a++) for (let b = a + 1; b < seqF.length; b++) { s += diffOf(seqF[a], seqF[b], r); n++; } return s / n; };
      const dd = Object.fromEntries(Object.keys(rects).map((k) => [k, meanDiff(rects[k])]));
      check(dd.steam > 1.2, `the coffee's steam moves (mean change ${dd.steam.toFixed(2)})`);
      check(dd.mug < 0.35, `the mug itself holds still (${dd.mug.toFixed(2)})`);
      const spill = ['frameL', 'leftPaneEdge', 'gapR', 'frameR', 'sill'].map((k) => `${k} ${dd[k].toFixed(2)}`);
      check(['frameL', 'leftPaneEdge', 'gapR', 'frameR', 'sill'].every((k) => dd[k] < SPILL_LIMIT), `no rain outside the glass: the frame, the slanted pane edge, the gap between the panes and the sill stay still (${spill.join(', ')})`);
      check(await execS(`!document.querySelector('.chill-poster')?.matches('[style*="mix-blend-mode"]') && !document.querySelector('.chill-poster::before')`), 'and no white overlay sits on the posters');

      // typing, and stopping: over a few seconds she both types and stops (the laptop canvas reports it)
      const typingState = `(() => { const c = document.querySelector('[data-chill-laptop]'); return c ? { typing: c.dataset.typing, chars: Number(c.dataset.chars || 0) } : null; })()`;
      const seen = new Set(); let firstChars = null, lastChars = 0;
      const tEnd = Date.now() + 16000;
      while (Date.now() < tEnd) { const v = await execS(typingState); if (v) { seen.add(v.typing); if (firstChars === null) firstChars = v.chars; lastChars = v.chars; } await sleep(250); }
      check(seen.has('1') && seen.has('0'), `she types and she stops, over 16 seconds (states seen: ${[...seen].join(',')})`);
      check(lastChars > firstChars + 5, `the document grows while she types (${firstChars} -> ${lastChars} characters)`);
      // pausing the music stops her; she stays stopped; playing resumes it
      await execS(`document.querySelector('audio').pause()`);
      const stoppedTyping = await waitFor(typingState, v => v && v.typing === '0', 4000);
      const frozenAt = stoppedTyping ? stoppedTyping.chars : -1;
      await sleep(5000);
      const stillStopped = await execS(typingState);
      check(stoppedTyping && stillStopped.typing === '0' && stillStopped.chars - frozenAt <= 1, `pausing the music stops her typing, and she stays stopped (chars ${frozenAt} -> ${stillStopped?.chars})`);
      await execS(`document.querySelector('audio').play()`);
      const resumedTyping = await waitFor(typingState, v => v && v.typing === '1', 12000);
      check(!!resumedTyping, 'playing again lets her type again');

      // ── her typing the song's lyrics (on the laptop's page) ─────────────────
      // With lyrics: real text, typed straight through a verse (no stop between its lines), and a
      // real stop only at the verse break; pausing freezes it; a different track starts over; and
      // with no lyrics the generic typing is back.
      const lapState = `(() => { const c = document.querySelector('[data-chill-laptop]'); return c ? { lyrics: c.dataset.lyrics, typing: c.dataset.typing, line: Number(c.dataset.lyricLine || -1), chars: Number(c.dataset.lyricChars || 0), cycle: Number(c.dataset.lyricCycle || 0), rows: Number(c.dataset.lyricRows || 0) } : null; })()`;
      const darkPixels = `(() => { const c = document.querySelector('[data-chill-laptop]'); const x = c.getContext('2d'); const d = x.getImageData(2 * 100, 2 * 56, 2 * 280, 2 * 230).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 110) n++; return n; })()`;
      await execS(`window.__sonusTest.setCurrentLyrics('smoke lyric one\\nsmoke lyric two\\n\\nsecond verse here\\nand its last line')`);
      const lyricsOn = await waitFor(lapState, v => v && v.lyrics === '1', 6000);
      check(lyricsOn && lyricsOn.lyrics === '1' && lyricsOn.rows === 4, `with lyrics the laptop types THEM, not the generic text (${JSON.stringify(lyricsOn)})`);
      check(Number(await execS(`document.querySelector('[data-chill-laptop]').dataset.lyricFont`)) >= 18, 'the laptop lyrics are drawn in a large type (>= 18 local px; they were 12)');

      // ── the same lyrics, handwritten on the two papers on the right-hand wall ──
      const noteInfo = `(() => [...document.querySelectorAll('[data-chill-note]')].map(e => ({ kind: e.dataset.chillNote, text: e.innerText || e.textContent, matrix: e.style.transform.startsWith('matrix3d('), fw: e.style.getPropertyValue('--fw') !== '' })))()`;
      const notesOn = await waitFor(noteInfo, v => Array.isArray(v) && v.length === 2);
      const white = notesOn.find(n => n.kind === 'white'), yellow = notesOn.find(n => n.kind === 'yellow');
      check(notesOn.length === 2 && !!white && !!yellow, `the white sheet and the yellow sticky both carry lyrics (${notesOn.map(n => n.kind).join(', ')})`);
      const LYR = ['smoke lyric one', 'smoke lyric two', 'second verse here', 'and its last line'];
      const hasLyric = (n) => !!n && LYR.some(l => n.text.includes(l));
      check(hasLyric(white) && hasLyric(yellow), `each paper shows lines of the song (${JSON.stringify([white && white.text, yellow && yellow.text])})`);
      check(white && white.text.includes('Mini Smoke Track') && white.text.includes('Mini Artist'), 'the white sheet is headed with the song\'s title and signed with the artist');
      check(white && yellow && LYR.find(l => white.text.includes(l)) !== LYR.find(l => yellow.text.includes(l)), 'the two papers carry different verses');
      check(notesOn.every(n => n.matrix && n.fw), 'both are mapped onto their paper in perspective and take the lightning like the prints');
      // a paper is the room's colour in this light (dim, warm), not white. The photo is framed to cover the
      // window and the papers sit at its far right: measure in a window wide enough to show them.
      mainWindow.setContentSize(1400, 800);
      await waitFor(`(() => { const e = document.querySelector('[data-chill-note="white"]'); if (!e) return null; const b = e.getBoundingClientRect(); return { inView: b.right < innerWidth - 4 && b.left > 0, w: innerWidth }; })()`, v => v && v.inView && v.w === 1400);
      await sleep(600);
      const noteRegion = await execS(`(() => { const e = document.querySelector('[data-chill-note="white"]'); const b = e.getBoundingClientRect(); return { x: b.left + b.width * 0.2, y: b.top + b.height * 0.6, w: b.width * 0.6, h: b.height * 0.28 }; })()`);
      await execS(`window.__sonusFlashOverride = 0`); await sleep(500);
      const noteCalm = await mainWindow.webContents.capturePage();
      await execS(`window.__sonusFlashOverride = 1`); await sleep(500);
      const noteFlash = await mainWindow.webContents.capturePage();
      await execS(`delete window.__sonusFlashOverride`);
      const nA = meanOf(noteCalm, noteRegion), nB = meanOf(noteFlash, noteRegion);
      const nLum = (v) => 0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2];
      check(nLum(nA) > 50 && nLum(nA) < 150, `the paper is as dim as the room, not white (luminance ${nLum(nA).toFixed(0)} of 255)`);
      check(nLum(nB) / nLum(nA) > 1.04 && nLum(nB) / nLum(nA) < 1.4, `and it brightens in the lightning by about the same as the rest of the room (x${(nLum(nB) / nLum(nA)).toFixed(2)})`);
      mainWindow.setContentSize(1000, 700);
      await sleep(600);
      const seq = [];
      const tEnd2 = Date.now() + 11000;
      while (Date.now() < tEnd2) { const v = await execS(lapState); if (v) seq.push({ ...v, at: Date.now() }); await new Promise(r => setTimeout(r, 90)); }
      const firstTyping = seq.findIndex(v => v.typing === '1');
      const stopsInVerse = seq.slice(firstTyping).filter(v => v.typing === '0' && v.line === 0);
      check(firstTyping >= 0 && stopsInVerse.length === 0, `she types straight on from line to line inside a verse (stops on its first line: ${stopsInVerse.length})`);
      const verseBreakStops = seq.filter(v => v.typing === '0' && v.line === 1 && v.chars >= 'smoke lyric two'.length);
      // Real time, not a sample count: a poll slows down with the machine, the pause doesn't.
      const stopMs = verseBreakStops.length > 1 ? verseBreakStops[verseBreakStops.length - 1].at - verseBreakStops[0].at : 0;
      check(stopMs >= 700, `and she stops at the end of the verse (for ${stopMs}ms, ${verseBreakStops.length} samples)`);
      check(seq.some(v => v.line >= 2 && v.typing === '1'), 'then carries on into the next verse');
      const darkNow = await execS(darkPixels);
      check(darkNow > 150, `real text is drawn on the page (${darkNow} dark pixels)`);
      // paused: nothing more is typed
      await execS(`document.querySelector('audio').pause()`);
      await waitFor(lapState, v => v && v.typing === '0', 4000);
      // The typing clock EASES to a stop (its gate has a time constant), so a character can still land a
      // moment after "typing" reads 0 - whether it does depends on where in a line the pause fell. Let it
      // settle, THEN measure: frozen means nothing moves from here on.
      await sleep(1500);
      const frozen0 = await execS(lapState);
      await sleep(3500);
      const frozen1 = await execS(lapState);
      check(frozen0 && frozen1.line === frozen0.line && frozen1.chars === frozen0.chars && frozen1.typing === '0', `pausing the music freezes the lyrics where they were (line ${frozen0?.line} char ${frozen0?.chars} -> line ${frozen1?.line} char ${frozen1?.chars})`);
      await execS(`document.querySelector('audio').play()`);
      // a different track's lyrics start from the top
      await execS(`window.__sonusTest.setCurrentLyrics('another song\\nfirst words')`);
      const restarted = await waitFor(lapState, v => v && v.lyrics === '1' && v.rows === 2 && v.line === 0 && v.cycle === 0, 4000);
      check(!!restarted, `a different track's lyrics start over from the first line (${JSON.stringify(restarted)})`);
      const notesAgain = await waitFor(noteInfo, v => Array.isArray(v) && v.length >= 2 && v.some(n => n.text.includes('another song') || n.text.includes('first words')));
      check(notesAgain.some(n => n.text.includes('another song') || n.text.includes('first words')), 'a different track writes its own verses on the papers');
      // no lyrics: the generic typing is back, exactly as before
      await execS(`window.__sonusTest.setCurrentLyrics(null)`);
      const notesGone = await waitFor(noteInfo, v => Array.isArray(v) && v.length === 0);
      check(notesGone.length === 0, 'with no lyrics the papers keep the photo\'s own writing (nothing is drawn on them)');
      const generic = await waitFor(`(() => { const c = document.querySelector('[data-chill-laptop]'); return c ? { l: c.dataset.lyrics, chars: Number(c.dataset.chars || 0), typing: c.dataset.typing } : null; })()`, v => v && v.l === '0', 4000);
      await sleep(7000);
      const generic2 = await execS(`(() => { const c = document.querySelector('[data-chill-laptop]'); return { l: c.dataset.lyrics, chars: Number(c.dataset.chars || 0) }; })()`);
      check(generic && generic2.l === '0' && generic2.chars > generic.chars, `with no lyrics the generic typing is back and the document grows (${generic?.chars} -> ${generic2?.chars})`);

      // and back to the turntable; the choice is remembered again
      await wakeChrome();
      await execS(`document.querySelector('.chill-scene-btn').click()`);
      await waitFor(`!!document.querySelector('.chill-picker')`, v => v === true);
      check(await execS(`document.querySelector('.chill-picker-item.active')?.dataset.sceneId`) === 'room', 'the picker marks the study room as current');
      await execS(`document.querySelector('.chill-picker-item[data-scene-id="turntable"]').click()`);
      const back = await waitFor(`({ scene: document.querySelector('.chill-scene')?.dataset.scene, disc: !!document.querySelector('.chill-disc'), living: !!document.querySelector('.chill-living'), saved: window.localStorage.getItem('sonus.chillScene') })`, v => v && v.scene === 'turntable' && v.disc && !v.living && v.saved === 'turntable');   // the disc mounts a beat after the scene attribute flips
      check(back && back.disc && !back.living && back.saved === 'turntable', `switching back restores the turntable and drops the animated photo (${JSON.stringify(back)})`);

      await execS(`window.__sonusTest.setChillMode(false)`);
      await waitFor(`!document.querySelector('.chill-scene')`, v => v === true);
      await execS(`(() => { const a = document.querySelector('audio'); a.loop = false; a.currentTime = 0; })()`);
      await execS(`window.__sonusTest.setView('library')`);
      await sleep(300);
    }

    const tallBefore = await mainWindow.webContents.executeJavaScript(`!!document.querySelector('.mini-player')`, true);

    mainWindow.setContentSize(440, 300);
    const mini = await waitFor(miniMeasure, v => v && v.mini);
    check(tallBefore === false, 'no mini player at a normal window height');
    check(mini.mini === true, 'window shorter than the breakpoint shows the mini player');
    check(mini.panelOpacity === '0' && mini.panelInert === true, `app underneath is hidden and inert in mini (opacity ${mini.panelOpacity}, inert ${mini.panelInert})`);
    check(mini.pills === 0, `no floating pill competes with the mini player (${mini.pills})`);
    check(mini.buttonCount === 6, `mini shows the five transport controls and the ⋮ menu button (${mini.buttonCount})`);
    check(mini.buttonsHittable && mini.seekHittable, 'mini controls are actually clickable (nothing covers them)');
    check(mini.seekHitBox, 'mini seek line has a generous click area (grabbable 9px above and below the line)');
    check(String(mini.text).includes('Mini Smoke Track') && String(mini.text).includes('Mini Artist'), 'mini shows the current title and artist');
    check(mini.fits, 'mini content fits inside a 440x300 window');
    check(mini.eqPlaying === true, 'mini bars animate while playing');
    // liquid colour draws frames while the music plays and stops when it pauses (its canvas counts them)
    const liquidFramesIn = (scope, ms) => mainWindow.webContents.executeJavaScript(`new Promise((res) => { const c = () => +(document.querySelector('${scope} .liquid-cover-canvas')?.dataset.liquidFrames || 0); const a = c(); setTimeout(() => res(c() - a), ${ms}); })`, true);
    const miniDrawn = await liquidFramesIn('.mini-player', 600);
    check(mini.liquid === 'gl' && miniDrawn > 10, `mini shows Now Playing's liquid colour, drawing while playing (${mini.liquid}, ${miniDrawn} frames in 0.6s)`);
    check(mini.artGlow, "mini artwork carries the cover-coloured glow");

    await mainWindow.webContents.executeJavaScript(`document.querySelectorAll('.mini-player button:not(.mini-restore-btn)')[2].click()`, true);
    const paused = await waitFor(`document.querySelector('audio').paused`, v => v === true);
    await sleep(1100); // (a new song's colours may still be crossfading in: up to 0.9s)
    const lightsPaused = await liquidFramesIn('.mini-player', 600);
    check(paused === true && lightsPaused === 0, `the mini player's liquid colour stops drawing when playback pauses (${lightsPaused} frames in 0.6s)`);
    await mainWindow.webContents.executeJavaScript(`document.querySelectorAll('.mini-player button:not(.mini-restore-btn)')[2].click()`, true);
    const resumed = await waitFor(`!document.querySelector('audio').paused`, v => v === true);
    check(paused === true && resumed === true, 'mini play/pause button toggles the real audio');

    // Leaving mini: the expand button and Escape both ask main.js
    // (window:restore-from-mini) to grow the window back to the last
    // non-mini size the renderer saw — here the 1000x700 set above.
    const settle = async () => {
      let prev = null;
      for (let i = 0; i < 30; i++) {
        const cur = JSON.stringify(mainWindow.getContentSize());
        if (cur === prev) break;
        prev = cur;
        await sleep(150);
      }
      return mainWindow.getContentSize();
    };
    const wa = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
    // The remembered size here is 1000x700, below the 760px floor, so Restore
    // must land on 760 (or the display's height if that is smaller).
    const expectW = Math.min(1000, wa.width);
    const expectH = Math.min(760, wa.height);
    const hasRestoreBtn = await mainWindow.webContents.executeJavaScript(`!!document.querySelector('.mini-restore-btn')`, true);
    check(hasRestoreBtn, 'mini shows an expand button');

    // The expand button is shown only while the pointer is over the window,
    // together with the macOS traffic lights (main.js hides/shows those from
    // the same signal and sends window:pointer-inside to the page). The real
    // cursor can't be moved from here, so: (1) the poller's very first report
    // must match where the cursor really is, and (2) the page must follow
    // that channel in both directions.
    const btnState = `(() => { const b = document.querySelector('.mini-restore-btn'); const cs = getComputedStyle(b); return { opacity: cs.opacity, pe: cs.pointerEvents }; })()`;
    const cursorNow = screen.getCursorScreenPoint();
    const bNow = mainWindow.getBounds();
    const cursorInside = cursorNow.x >= bNow.x && cursorNow.x < bNow.x + bNow.width && cursorNow.y >= bNow.y && cursorNow.y < bNow.y + bNow.height;
    const initial = await waitFor(btnState, v => v && v.opacity === (cursorInside ? '1' : '0'), { timeout: 3000 });
    check(initial && initial.opacity === (cursorInside ? '1' : '0'),
      `expand button's first state matches the real pointer (cursor ${cursorInside ? 'inside' : 'outside'}, button opacity ${initial?.opacity})`);
    mainWindow.webContents.send('window:pointer-inside', true);
    const shown = await waitFor(btnState, v => v && v.opacity === '1', { timeout: 3000 });
    mainWindow.webContents.send('window:pointer-inside', false);
    const hidden = await waitFor(btnState, v => v && v.opacity === '0', { timeout: 3000 });
    check(shown?.opacity === '1' && shown?.pe === 'auto', `expand button appears when the pointer is over the window (${JSON.stringify(shown)})`);
    check(hidden?.opacity === '0' && hidden?.pe === 'none', `expand button hides, and can't be clicked blind, when it is not (${JSON.stringify(hidden)})`);

    // ── the ⋮ track menu in the mini player (the same menu the pill, Now Playing and Chill mode open) ──
    {
      const execM = (c) => mainWindow.webContents.executeJavaScript(c, true);
      const menuState = `(() => { const m = document.querySelector('.track-dropdown'); if (!m) return null; const r = m.getBoundingClientRect(); const b = document.querySelector('[data-mini-menu-btn]').getBoundingClientRect(); const it = m.querySelector('.track-dropdown-item'); const ir = it.getBoundingClientRect(); const top = document.elementFromPoint(ir.left + 20, ir.top + ir.height / 2);
        return { items: [...m.querySelectorAll('.track-dropdown-item')].map(i => i.textContent.trim()).join('|'), inView: r.left >= 5 && r.right <= innerWidth - 5 && r.top >= 5 && r.bottom <= innerHeight - 5, hit: !!top && !!top.closest('.track-dropdown'), region: getComputedStyle(m).getPropertyValue('-webkit-app-region') }; })()`;
      for (const [w, h] of [[380, 180], [440, 300], [700, 420]]) {
        mainWindow.setContentSize(w, h);
        await waitFor(`!!document.querySelector('.mini-player') && innerHeight === ${h}`, v => v === true);
        await sleep(300);
        const row = await execM(`(() => { const b = document.querySelector('[data-mini-menu-btn]'); const r = b.getBoundingClientRect(); const others = [...document.querySelectorAll('.mini-player button:not(.mini-restore-btn):not([data-mini-menu-btn])')].map(x => x.getBoundingClientRect()); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return { inside: r.right <= innerWidth && r.bottom <= innerHeight, clear: others.every(o => o.right <= r.left + 0.5), topmost: top === b || b.contains(top) }; })()`);
        check(row.inside && row.clear && row.topmost, `${w}x${h}: the ⋮ sits inside the window, clear of the transport controls, and clickable (${JSON.stringify(row)})`);
        await execM(`document.querySelector('[data-mini-menu-btn]').click()`);
        const ms = await waitFor(menuState, v => v && v.items.length > 0);
        check(ms && ms.items === 'Add to Favourites|Start Mix|Edit Tags…|Reveal in Finder|Search in YouTube' && ms.inView && ms.hit && ms.region === 'no-drag',
          `${w}x${h}: the menu opens with all five items, inside the window (even this short), on top, and out of the window-drag area so its items take clicks (${JSON.stringify(ms)})`);
        // Escape closes the menu FIRST and does not expand the window
        await execM(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
        await waitFor(`!document.querySelector('.track-dropdown')`, v => v === true);
        await sleep(400);
        check(await execM(`!!document.querySelector('.mini-player') && !document.querySelector('.track-dropdown')`), `${w}x${h}: Escape closes the menu first and the mini player stays`);
      }
      // At the 180px minimum the artwork must clear the traffic lights (they end ~22px from the top): it once sat
      // only ~5px below them against 22px of margin on its left. Larger sizes keep their layout.
      for (const [w, h, wantTop] of [[380, 180, 36], [380, 205, 36], [440, 260, 26]]) {
        mainWindow.setContentSize(w, h);
        await waitFor(`!!document.querySelector('.mini-player') && innerHeight === ${h}`, v => v === true);
        await sleep(300);
        const g = await execM(`(() => { const a = document.querySelector('.mini-content .np-artwork').getBoundingClientRect(); const c = document.querySelector('.mini-content').getBoundingClientRect(); const b = document.querySelector('[data-mini-menu-btn]').getBoundingClientRect(); return { artTop: a.top, artLeft: a.left, contentBottom: c.bottom, btnBottom: b.bottom, vh: innerHeight }; })()`);
        check(g.artTop >= wantTop && g.contentBottom <= g.vh - 10 && g.btnBottom <= g.vh - 10 && g.artLeft >= 20,
          `${w}x${h}: the artwork starts ${g.artTop.toFixed(0)}px down (>= ${wantTop}), clear of the traffic lights, and everything still fits above the bottom edge (${JSON.stringify(g)})`);
      }
      mainWindow.setContentSize(440, 300);
      await waitFor(`!!document.querySelector('.mini-player') && innerHeight === 300`, v => v === true);
      // toggle, and a click elsewhere closes it
      await execM(`document.querySelector('[data-mini-menu-btn]').click()`);
      await waitFor(`!!document.querySelector('.track-dropdown')`, v => v === true);
      await execM(`document.querySelector('[data-mini-menu-btn]').click()`);
      check(await waitFor(`!document.querySelector('.track-dropdown')`, v => v === true) === true, 'clicking the ⋮ again closes the mini menu (a toggle)');
      await execM(`document.querySelector('[data-mini-menu-btn]').click()`);
      await waitFor(`!!document.querySelector('.track-dropdown')`, v => v === true);
      await execM(`document.querySelector('.mini-player').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
      check(await waitFor(`!document.querySelector('.track-dropdown')`, v => v === true) === true, 'a click elsewhere closes it');
      // an open menu does not follow the window out of mini mode
      mainWindow.setContentSize(440, 300);
      await waitFor(`!!document.querySelector('.mini-player')`, v => v === true);
      await execM(`document.querySelector('[data-mini-menu-btn]').click()`);
      await waitFor(`!!document.querySelector('.track-dropdown')`, v => v === true);
      mainWindow.setContentSize(1000, 700);
      await waitFor(`!document.querySelector('.mini-player')`, v => v === true);
      check(await waitFor(`!document.querySelector('.track-dropdown')`, v => v === true) === true, 'growing out of mini mode closes an open menu');
      // Start Mix from the mini player expands the window so the mix page is actually seen
      mainWindow.setContentSize(440, 300);
      await waitFor(`!!document.querySelector('.mini-player')`, v => v === true);
      await execM(`(() => { const t = window.__sonusTest.getLibrary()[0]; window.__sonusTest.seedMixResult(t, []); })()`);
      await execM(`document.querySelector('[data-mini-menu-btn]').click()`);
      await waitFor(`!!document.querySelector('.track-dropdown')`, v => v === true);
      await execM(`[...document.querySelectorAll('.track-dropdown .track-dropdown-item')].find(x => x.textContent === 'Start Mix').click()`);
      const mixOut = await waitFor(`({ mini: !!document.querySelector('.mini-player'), view: window.__sonusTest.getView(), h: innerHeight })`, v => v && v.mini === false && v.h > 420, 8000);
      check(mixOut && mixOut.mini === false && mixOut.h > 420 && mixOut.view === 'home', `Start Mix from the mini player expands the window so the mix page is shown (${JSON.stringify(mixOut)})`);
      await execM(`window.__sonusTest.closeDetail(); window.__sonusTest.setView('library')`);
      mainWindow.setContentSize(440, 300);
      await waitFor(`!!document.querySelector('.mini-player')`, v => v === true);
      await sleep(300);
    }

    for (const how of ['button', 'Escape']) {
      await mainWindow.webContents.executeJavaScript(
        how === 'button'
          ? `document.querySelector('.mini-restore-btn').click()`
          : `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`, true);
      await waitFor(`!document.querySelector('.mini-player')`, v => v === true);
      const [rw, rh] = await settle();
      const rb = mainWindow.getBounds();
      check(Math.abs(rw - expectW) <= 2 && Math.abs(rh - expectH) <= 2,
        `${how} restores the window to its last normal size (${rw}x${rh}, expected ${expectW}x${expectH})`);
      check(rb.y >= wa.y && rb.y + rb.height <= wa.y + wa.height + 1 && rb.x >= wa.x && rb.x + rb.width <= wa.x + wa.width + 1,
        `${how}-restored window stays on its display`);
      mainWindow.setContentSize(440, 300);
      await waitFor(`!!document.querySelector('.mini-player')`, v => v === true);
    }
    // A remembered size already taller than the floor is kept, not clamped down.
    const tallH = Math.min(880, wa.height);
    const tallW = Math.min(1100, wa.width);
    mainWindow.setContentSize(tallW, tallH);
    await sleep(500);
    mainWindow.setContentSize(440, 300);
    await waitFor(`!!document.querySelector('.mini-player')`, v => v === true);
    await mainWindow.webContents.executeJavaScript(`document.querySelector('.mini-restore-btn').click()`, true);
    await waitFor(`!document.querySelector('.mini-player')`, v => v === true);
    const [kw, kh] = await settle();
    check(Math.abs(kw - tallW) <= 2 && Math.abs(kh - tallH) <= 2,
      `Restore keeps a remembered size that is already taller than 760 (${kw}x${kh}, expected ${tallW}x${tallH})`);
    mainWindow.setContentSize(440, 300);
    await waitFor(`!!document.querySelector('.mini-player')`, v => v === true);

    mainWindow.setContentSize(440, 420);
    const atBreakpoint = await waitFor(`!!document.querySelector('.mini-player')`, v => v === true);
    mainWindow.setContentSize(440, 421);
    const justAbove = await waitFor(`!document.querySelector('.mini-player')`, v => v === true);
    check(atBreakpoint === true && justAbove === true, `breakpoint is exactly 420 (mini at 420: ${atBreakpoint}, normal at 421: ${justAbove})`);

    mainWindow.setContentSize(380, 180);
    const tiny = await waitFor(miniMeasure, v => v && v.mini);
    check(tiny.mini && tiny.fits, 'mini content still fits at the minimum 380x180 window');

    mainWindow.setBounds(miniOriginalBounds);
    const back = await waitFor(miniMeasure, v => v && v.mini === false);
    const restored = await mainWindow.webContents.executeJavaScript(
      `({ view: window.__sonusTest.getView(), tracks: window.__sonusTest.getLibrary().length })`, true);
    check(back.mini === false && back.panelOpacity === '1' && back.panelInert === false, 'growing the window brings the app back, visible and interactive');
    check(restored.view === 'library' && restored.tracks === 1, `mini round-trip keeps the page and library (${restored.view}, ${restored.tracks} track)`);

    await mainWindow.webContents.executeJavaScript(`
      (() => { const a = document.querySelector('audio'); if (a) a.pause(); window.__sonusTest.setLibrary([]); })()
    `, true);
    await sleep(300);
    await fs.rm(miniFile, { force: true });
  } catch (err) {
    failures.push(`mini player error: ${err.stack || err}`);
  }

  // ── App menus: File (Add Music, the three window sizes) and Controls ──────
  // The real menu from Menu.getApplicationMenu(), clicked the way a menu pick
  // reaches main.js. Sizes are checked in the real window; Add Music is
  // intercepted at the native dialog so the suite never opens one.
  if (wants('menus')) try {
    const menu = Menu.getApplicationMenu();
    const topLabels = menu.items.map(i => i.label);
    const fileItems = (menu.items.find(i => i.label === 'File')?.submenu?.items || []).filter(i => i.type !== 'separator');
    check(JSON.stringify(fileItems.map(i => i.label)) === JSON.stringify(['Add Music…', 'Filled Screen Mode', 'Narrow Mode', 'Mini Mode', 'Strip Mode', 'Chill Mode', 'Close Window']),
      `File menu has exactly the agreed items (${fileItems.map(i => i.label).join(' | ')})`);
    check(topLabels.indexOf('Controls') > topLabels.indexOf('View') && topLabels.indexOf('Controls') < topLabels.indexOf('Window'),
      `Controls sits between View and Window (${topLabels.join(', ')})`);

    const accels = [];
    const walk = (items) => items.forEach(i => { if (i.accelerator) accels.push(String(i.accelerator)); if (i.submenu) walk(i.submenu.items); });
    walk(menu.items);
    const dupes = accels.filter((a, i) => accels.indexOf(a) !== i);
    check(dupes.length === 0, `no two menu items share an accelerator (duplicates: ${dupes.join(', ') || 'none'})`);

    const click = (id) => menu.getMenuItemById(id).click();
    const menuFile = path.join(app.getPath('userData'), 'smoke-menu.mp3');
    await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), menuFile);
    const menuOriginalBounds = mainWindow.getBounds();
    const workArea = screen.getDisplayMatching(menuOriginalBounds).workArea;
    const waitBounds = async (pred) => {
      const end = Date.now() + 6000 * SLOW;
      let b;
      for (;;) {
        b = mainWindow.getBounds();
        if (pred(b)) return b;
        if (Date.now() >= end) return b;
        await sleep(100);
      }
    };
    const execMenu = (c) => mainWindow.webContents.executeJavaScript(c, true);

    // ── Add Music: Cmd+O's menu item runs the same dialog as the + button ──
    mainWindow.setContentSize(1000, 700);
    await sleep(500);
    check(menu.getMenuItemById('file-add-music').accelerator === 'CommandOrControl+O', 'Add Music is Cmd+O');
    const realShowOpenDialog = dialog.showOpenDialog;
    let dialogCalls = 0;
    dialog.showOpenDialog = async () => { dialogCalls += 1; return { canceled: true, filePaths: [] }; };
    try {
      click('file-add-music');
      for (let i = 0; i < 40 && dialogCalls === 0; i++) await sleep(100);
    } finally {
      dialog.showOpenDialog = realShowOpenDialog;
    }
    check(dialogCalls === 1, `File > Add Music opens the Add Music dialog once (${dialogCalls})`);

    // ── the three window sizes ──
    click('file-narrow');
    const narrow = await waitBounds(b => Math.abs(b.width - 440) <= 2);
    const narrowDom = await waitFor(`({ w: innerWidth, mini: !!document.querySelector('.mini-player') })`, v => v && v.w < 560 && !v.mini);
    check(Math.abs(narrow.width - 440) <= 2 && Math.abs(narrow.height - Math.min(760, workArea.height)) <= 2,
      `Narrow Mode: 440x760 (${narrow.width}x${narrow.height})`);
    check(narrowDom.w < 560 && !narrowDom.mini, `the app is in its narrow layout, not mini (${JSON.stringify(narrowDom)})`);

    click('file-mini');
    const mini = await waitBounds(b => Math.abs(b.width - 380) <= 2 && Math.abs(b.height - 200) <= 2);
    const miniDom = await waitFor(`!!document.querySelector('.mini-player')`, v => v === true);
    check(Math.abs(mini.width - 380) <= 2 && Math.abs(mini.height - 200) <= 2, `Mini Mode: 380x200 (${mini.width}x${mini.height})`);
    check(miniDom === true, 'the app shows the mini player at that size');

    click('file-filled');
    const filled = await waitBounds(b => Math.abs(b.width - workArea.width) <= 2 && Math.abs(b.height - workArea.height) <= 2);
    const filledDom = await waitFor(`({ w: innerWidth, mini: !!document.querySelector('.mini-player') })`, v => v && v.w >= 560 && !v.mini);
    check(Math.abs(filled.width - workArea.width) <= 2 && Math.abs(filled.height - workArea.height) <= 2,
      `Filled Screen Mode fills the display's work area (${filled.width}x${filled.height} vs ${workArea.width}x${workArea.height})`);
    check(filledDom.w >= 560 && !filledDom.mini, `the full layout is back (${JSON.stringify(filledDom)})`);

    // Narrow Mode is the same size whether it comes from Mini or from Filled Screen.
    click('file-narrow');
    const narrowFromFilled = await waitBounds(b => Math.abs(b.width - 440) <= 2);
    check(Math.abs(narrowFromFilled.width - narrow.width) <= 2 && Math.abs(narrowFromFilled.height - narrow.height) <= 2,
      `Narrow Mode from Filled Screen is the same size as from Mini (${narrowFromFilled.width}x${narrowFromFilled.height} vs ${narrow.width}x${narrow.height})`);

    // ── Controls: a playing track, then each item through the real menu ──
    mainWindow.setBounds(menuOriginalBounds);
    mainWindow.setContentSize(1000, 700);
    await sleep(500);
    await execMenu(`
      (async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const cv = document.createElement('canvas'); cv.width = 40; cv.height = 40;
        const cx = cv.getContext('2d'); cx.fillStyle = '#3a8ad0'; cx.fillRect(0, 0, 40, 40);
        window.__sonusTest.setLibrary([{
          title: 'Menu Smoke Track', artist: 'Menu Artist', album: 'Album', albumArtist: '',
          year: 2002, duration: 20, genre: '', thumb: cv.toDataURL(), lyrics: null, trackNumber: '',
          trackTotal: '', discNumber: '', discTotal: '', composer: '', comment: '', bpm: '',
          bitrate: 320, codecProfile: null, dateAdded: 1, playCount: 0, lastPlayed: null,
          filePath: ${JSON.stringify(menuFile)},
        }]);
        window.__sonusTest.setView('library');
        await sleep(500);
        document.querySelector('.track-row').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      })()
    `);
    // the fixture is 20s long; keep it playing underneath this whole block
    await waitFor(`(() => { const a = document.querySelector('audio'); if (a) a.loop = true; return !!a && !a.paused; })()`, v => v === true);

    const menuWaitFor = async (pred) => {
      const end = Date.now() + 6000 * SLOW;
      for (;;) {
        if (pred()) return true;
        if (Date.now() >= end) return false;
        await sleep(100);
      }
    };
    const item = (id) => menu.getMenuItemById(id);
    check(await menuWaitFor(() => item('controls-play-pause').label === 'Pause'), `Controls shows "Pause" while playing (${item('controls-play-pause').label})`);
    check(['controls-next', 'controls-previous', 'controls-go-to-current'].every(id => item(id).enabled),
      'Next, Previous and Go to Current Song are enabled with a track loaded');

    click('controls-play-pause');
    const paused = await waitFor(`(() => { const a = document.querySelector('audio'); return !!a && a.paused; })()`, v => v === true);
    check(paused === true, 'Controls > Pause pauses the real <audio>');
    check(await menuWaitFor(() => item('controls-play-pause').label === 'Play'), `the item flips to "Play" (${item('controls-play-pause').label})`);
    click('controls-play-pause');
    const resumed = await waitFor(`(() => { const a = document.querySelector('audio'); return !!a && !a.paused; })()`, v => v === true);
    check(resumed === true, 'Controls > Play resumes playback');

    // The tick on a checkbox item flips by itself when clicked, so also read the
    // renderer: the pill's shuffle button is white only when shuffle is really on (gray when off).
    click('controls-shuffle');
    check(await menuWaitFor(() => item('controls-shuffle').checked === true), 'Shuffle is ticked after choosing it');
    const onColor = await waitFor(`(document.querySelector('.player-control-button:has(.lucide-shuffle)') || {style: {}}).style.color`, v => v === 'var(--chrome-text)');
    check(onColor === 'var(--chrome-text)', `the renderer's shuffle really turned on, white (${onColor})`);
    // "On" is also a marker, not just a brightness: a small white dot under the icon.
    const toggleState = (icon) => `(() => { const b = document.querySelector('.player-control-button:has(.lucide-${icon})'); return b && { on: b.classList.contains('player-toggle--on'), pressed: b.getAttribute('aria-pressed'), dot: getComputedStyle(b, '::after').opacity, bg: getComputedStyle(b).backgroundColor.replace(/\\s/g, '') }; })()`;
    const dotOn = await waitFor(toggleState('shuffle'), v => v && v.on && v.dot === '1');
    check(dotOn && dotOn.on && dotOn.pressed === 'true' && dotOn.dot === '1' && dotOn.bg === 'rgba(0,0,0,0)', `an active toggle shows the dot (and no chip) and aria-pressed (${JSON.stringify(dotOn)})`);
    click('controls-shuffle');
    check(await menuWaitFor(() => item('controls-shuffle').checked === false), 'choosing Shuffle again clears the tick');
    const offColor = await waitFor(`(document.querySelector('.player-control-button:has(.lucide-shuffle)') || {style: {}}).style.color`, v => v === 'var(--chrome-text-off)');
    check(offColor === 'var(--chrome-text-off)', `and the renderer's shuffle turned off, gray (${offColor})`);
    const dotOff = await waitFor(toggleState('shuffle'), v => v && !v.on && v.dot === '0');
    check(dotOff && !dotOff.on && dotOff.pressed === 'false' && dotOff.dot === '0', `an inactive toggle has no dot (${JSON.stringify(dotOff)})`);

    const repeatSeen = [];
    for (let i = 0; i < 3; i++) {
      const before = item('controls-repeat').label;
      click('controls-repeat');
      await menuWaitFor(() => item('controls-repeat').label !== before);
      repeatSeen.push(item('controls-repeat').label);
      const wantChip = item('controls-repeat').label !== 'Repeat: Off';
      const rs = await waitFor(`(() => { const b = document.querySelector('.player-control-button:has(.lucide-repeat, .lucide-repeat-1)'); return b && { on: b.classList.contains('player-toggle--on'), pressed: b.getAttribute('aria-pressed'), dot: getComputedStyle(b, '::after').opacity }; })()`, v => v && v.on === wantChip && v.dot === (wantChip ? '1' : '0'));
      check(rs && rs.on === wantChip && rs.pressed === String(wantChip) && rs.dot === (wantChip ? '1' : '0'), `repeat ${item('controls-repeat').label}: dot ${wantChip ? 'shown' : 'hidden'} (${JSON.stringify(rs)})`);
    }
    check(JSON.stringify(repeatSeen) === JSON.stringify(['Repeat: All', 'Repeat: One', 'Repeat: Off']),
      `Repeat cycles Off > All > One > Off in the label (${repeatSeen.join(' | ')})`);

    await execMenu(`window.__sonusTest.setView('home')`);
    await waitFor(`window.__sonusTest.getView()`, v => v === 'home');
    click('controls-go-to-current');
    const toLibrary = await waitFor(`window.__sonusTest.getView()`, v => v === 'library');
    check(toLibrary === 'library', `Go to Current Song brings the Library forward (${toLibrary})`);
    const selectedRow = await waitFor(`!!document.querySelector('.track-row.selected, .track-row[aria-selected="true"]')`, v => v === true, { timeout: 4000 });
    check(selectedRow === true, 'and highlights the current song');

    // ── File > Chill Mode: fill the screen AND open Now Playing in Chill mode ──
    check(item('file-chill').enabled === true, 'Chill Mode is enabled with a song loaded');
    check(item('file-chill').accelerator === 'Shift+CommandOrControl+C', 'Chill Mode is Shift+Cmd+C');
    mainWindow.setBounds(menuOriginalBounds);
    mainWindow.setContentSize(1000, 700);
    await sleep(500);
    await execMenu(`window.__sonusTest.setView('library')`);
    await waitFor(`window.__sonusTest.getView()`, v => v === 'library');
    click('file-chill');
    const chillUp = await waitFor(`({ view: window.__sonusTest.getView(), scene: !!document.querySelector('.chill-scene') })`, v => v && v.view === 'now_playing' && v.scene);
    const chillBounds = await waitBounds(b => Math.abs(b.width - workArea.width) <= 2 && Math.abs(b.height - workArea.height) <= 2);
    check(chillUp.view === 'now_playing' && chillUp.scene === true, `File > Chill Mode opens Now Playing in Chill mode (${JSON.stringify(chillUp)})`);
    check(Math.abs(chillBounds.width - workArea.width) <= 2 && Math.abs(chillBounds.height - workArea.height) <= 2,
      `and fills the screen (${chillBounds.width}x${chillBounds.height} vs ${workArea.width}x${workArea.height})`);
    // Leaving Chill mode leaves the window as it is.
    await execMenu(`document.querySelector('.chill-exit-btn').click()`);
    const chillGone = await waitFor(`!document.querySelector('.chill-scene')`, v => v === true);
    const afterExit = mainWindow.getBounds();
    check(chillGone === true && Math.abs(afterExit.width - workArea.width) <= 2 && Math.abs(afterExit.height - workArea.height) <= 2,
      `leaving Chill mode keeps the window full (${afterExit.width}x${afterExit.height})`);

    // ── The three size items end Chill mode (it used to stay on after Filled Screen Mode) ──
    const chillOn = () => waitFor(`({ view: window.__sonusTest.getView(), scene: !!document.querySelector('.chill-scene') })`, v => v && v.view === 'now_playing' && v.scene);
    const stillChill = async () => { await sleep(700); return execMenu(`({ view: window.__sonusTest.getView(), scene: !!document.querySelector('.chill-scene') })`); };
    click('file-chill');
    await chillOn();
    click('file-filled');
    const afterFilled = await waitFor(`({ view: window.__sonusTest.getView(), scene: !!document.querySelector('.chill-scene') })`, v => v && v.scene === false, { timeout: 4000 });
    check(afterFilled.scene === false && afterFilled.view === 'now_playing',
      `Filled Screen Mode while in Chill mode leaves Chill, on Now Playing (${JSON.stringify(afterFilled)})`);

    for (const [id, label] of [['file-narrow', 'Narrow'], ['file-mini', 'Mini']]) {
      click('file-chill');
      await chillOn();
      click(id);
      await waitBounds(b => b.width < 560);
      mainWindow.setContentSize(1000, 700);   // big again, not through the menu
      await waitFor(`innerWidth >= 560 && innerHeight > 420`, v => v === true);
      const back = await stillChill();
      check(back.scene === false, `${label} Mode ends Chill for good: a big window later does not bring it back (${JSON.stringify(back)})`);
    }

    await execMenu(`(() => { const a = document.querySelector('audio'); if (a) { a.loop = false; a.pause(); } window.__sonusTest.setLibrary([]); })()`);
    await sleep(300);
    mainWindow.setBounds(menuOriginalBounds);
    await fs.rm(menuFile, { force: true });
  } catch (err) {
    failures.push(`app menu error: ${err.stack || err}`);
  }

  // ── Add-songs dialog (AddTracksDialog.jsx) in every window mode ───────────
  // Opened through the ?test=1 hook instead of a native file dialog or a drag.
  // Every track is a real file: the focus-time path check would otherwise drop
  // fake ones from the library mid-suite. Geometry is measured in the real
  // window: nothing clipped, every button inside the panel and actually hit by
  // a click, and in the mini player the whole card clear of the traffic lights.
  if (wants('adddialog')) try {
    const dFile1 = path.join(app.getPath('userData'), 'smoke-dialog-1.mp3');
    const dFile2 = path.join(app.getPath('userData'), 'smoke-dialog-2.mp3');
    await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), dFile1);
    await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), dFile2);
    const dialogOriginalBounds = mainWindow.getBounds();
    const execD = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const mkTrack = (title, filePath) => `{ title: ${JSON.stringify(title)}, artist: 'Dialog Artist', album: 'Album', albumArtist: '',
      year: 2003, duration: 20, genre: '', thumb: null, lyrics: null, trackNumber: '', trackTotal: '', discNumber: '',
      discTotal: '', composer: '', comment: '', bpm: '', bitrate: 320, codecProfile: null, dateAdded: 1, playCount: 0,
      lastPlayed: null, filePath: ${JSON.stringify(filePath)} }`;
    const seedDialog = async (n = 1) => {
      await execD(`window.__sonusTest.setLibrary([${mkTrack('Already Here', dFile1)}]);
        window.__sonusTest.setView('library'); 0`);
      const tracks = n === 1 ? `[${mkTrack('Dialog Smoke Track', dFile2)}]`
        : `[${mkTrack('Dialog Smoke Track', dFile2)}, ${mkTrack('Second', dFile2 + '.2')}, ${mkTrack('Third', dFile2 + '.3')}]`;
      await execD(`window.__sonusTest.openAddDialog(${tracks}); 0`);
      return waitFor(`!!document.querySelector('.add-dialog')`, v => v === true);
    };
    const measureDialog = `(() => {
      const d = document.querySelector('.add-dialog');
      if (!d) return null;
      const r = d.getBoundingClientRect();
      const buttons = Array.from(d.querySelectorAll('button'));
      const hits = (b) => { const q = b.getBoundingClientRect(); const e = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return e === b || b.contains(e); };
      const inside = (b) => { const q = b.getBoundingClientRect(); return q.left >= r.left - 0.5 && q.right <= r.right + 0.5 && q.top >= r.top - 0.5 && q.bottom <= r.bottom + 0.5; };
      const hdr = d.querySelector('.add-dialog-header').getBoundingClientRect();
      return { compact: d.classList.contains('add-dialog--compact'), top: r.top, left: r.left, right: r.right, bottom: r.bottom,
        w: innerWidth, h: innerHeight, clipped: d.scrollHeight > d.clientHeight + 1 || d.scrollWidth > d.clientWidth + 1,
        buttons: buttons.length, allInside: buttons.every(inside), allHit: buttons.every(hits), headerTop: hdr.top,
        textOverflow: Array.from(d.querySelectorAll('.add-dialog-option-label')).some(e => e.scrollWidth > e.clientWidth + 1),
        subtextShown: d.querySelectorAll('.add-dialog-option-hint').length, hintLines: d.querySelectorAll('.add-dialog-hint').length,
        hintClipped: (() => { const h = d.querySelector('.add-dialog-hint'); return !h || h.scrollWidth > h.clientWidth + 1; })(),
        };
    })()`;

    // [width, height, expectCompact, label]
    const modes = [[1000, 700, false, 'normal 1000x700'], [440, 760, false, 'narrow 440x760'], [380, 560, false, 'narrow 380x560'],
      [440, 300, true, 'mini 440x300'], [380, 205, true, 'mini 380x205'], [380, 180, true, 'mini minimum 380x180']];
    for (const [w, h, expectCompact, label] of modes) {
      mainWindow.setContentSize(w, h);
      await waitFor(`innerWidth === ${w} && innerHeight === ${h}`, v => v === true);
      await seedDialog(3);
      // two identical consecutive samples: the layout lags a resize by a frame
      let m = await waitFor(measureDialog, v => !!v && v.w === w && v.h === h && v.compact === expectCompact);
      const again = await execD(measureDialog);
      if (JSON.stringify(m) !== JSON.stringify(again)) m = await waitFor(measureDialog, v => JSON.stringify(v) !== JSON.stringify(m));
      check(m && m.compact === expectCompact, `${label}: ${expectCompact ? 'compact' : 'regular'} layout (${m && m.compact})`);
      check(m && !m.clipped && m.top >= 0 && m.left >= 0 && m.right <= m.w + 0.5 && m.bottom <= m.h + 0.5,
        `${label}: the dialog fits inside the window and is not clipped (${JSON.stringify(m && { top: m.top, bottom: m.bottom, h: m.h, clipped: m.clipped })})`);
      check(m && m.buttons === 4 && m.allInside && m.allHit, `${label}: all four buttons are inside the dialog and receive clicks (${JSON.stringify(m && { n: m.buttons, inside: m.allInside, hit: m.allHit })})`);
      check(m && !m.textOverflow, `${label}: no button label is cut off`);
      check(m && m.subtextShown === 0 && m.hintLines === 1 && !m.hintClipped, `${label}: buttons show only their names, the subtext is one unclipped hint line (${JSON.stringify(m && { subtext: m.subtextShown, lines: m.hintLines, clipped: m.hintClipped })})`);
      if (m && expectCompact) {
        check(m.top === 0 && m.left === 0 && Math.abs(m.right - m.w) <= 0.5 && Math.abs(m.bottom - m.h) <= 0.5,
          `${label}: the mini dialog fills the window, so the traffic lights sit on it and not across an edge (${JSON.stringify({ top: m.top, left: m.left, right: m.right, bottom: m.bottom, w: m.w, h: m.h })})`);
      }
      if (expectCompact) check(m && m.headerTop >= 28, `${label}: the title row sits below the traffic lights (top ${m && m.headerTop})`);
      await execD(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 0`);
      const gone = await waitFor(`!document.querySelector('.add-dialog')`, v => v === true);
      check(gone === true, `${label}: Escape closes the dialog`);
    }

    // ── the window can be moved while the dialog is open ──
    // A native -webkit-app-region can't be exercised from here, and the first
    // version of this (a drag region) did not work for the user while every
    // computed-style check passed - so the drag is page-driven (useWindowDrag +
    // 'window:drag' in main.js) and tested by what actually matters: the
    // window's position. main follows the OS cursor, so the test moves the REAL
    // cursor (CGWarpMouseCursorPosition, no permission needed) while the mouse
    // events that start, tick and end the drag are sent with sendInputEvent.
    const warpCursor = (x, y) => execSync(`osascript -l JavaScript -e 'ObjC.import("CoreGraphics"); $.CGWarpMouseCursorPosition($.CGPointMake(${x}, ${y}))'`, { stdio: 'ignore' });
    const dragFrom = async (label, pointExpr, expectMove) => {
      const pt = await execD(pointExpr);
      const before = mainWindow.getPosition();
      // Start from the middle of the display: wherever the cursor happens to be parked (the
      // right edge, say) it cannot move 80px further, which failed this check for a reason
      // that had nothing to do with dragging.
      const parkedAt = screen.getCursorScreenPoint();
      const wa = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
      warpCursor(wa.x + Math.round(wa.width / 2), wa.y + Math.round(wa.height / 2));
      await sleep(150);
      const c0 = screen.getCursorScreenPoint();
      mainWindow.webContents.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      await sleep(100);
      warpCursor(c0.x + 80, c0.y + 40);
      await sleep(100);
      const c1 = screen.getCursorScreenPoint();
      check(Math.abs(c1.x - c0.x - 80) <= 2 && Math.abs(c1.y - c0.y - 40) <= 2, `${label}: the test moved the real cursor (${c1.x - c0.x}, ${c1.y - c0.y} vs 80, 40)`);
      mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: pt.x + 80, y: pt.y + 40, button: 'left', modifiers: ['leftButtonDown'] });
      for (let i = 0; i < 30 && expectMove && mainWindow.getPosition()[0] === before[0]; i++) await sleep(50);
      await sleep(150);
      // released somewhere else (the window lags the pointer): that click must not cancel the dialog
      mainWindow.webContents.sendInputEvent({ type: 'mouseUp', x: pt.x + 80, y: pt.y + 40, button: 'left', clickCount: 1 });
      await sleep(200);
      const after = mainWindow.getPosition();
      const moved = [after[0] - before[0], after[1] - before[1]];
      const open = await execD(`!!document.querySelector('.add-dialog')`);
      if (expectMove) check(Math.abs(moved[0] - 80) <= 2 && Math.abs(moved[1] - 40) <= 2, `${label}: pressing and moving moves the window (${moved.join(', ')} vs 80, 40)`);
      else check(moved[0] === 0 && moved[1] === 0, `${label}: pressing a button and moving does not move the window (${moved.join(', ')})`);
      check(open === true, `${label}: the dialog is still open afterwards (releasing a drag is not a click)`);
      warpCursor(parkedAt.x, parkedAt.y);
      mainWindow.setPosition(before[0], before[1], false);
      await sleep(100);
    };
    for (const [w, h, label, grab] of [
      [1000, 700, 'normal', `(() => { const r = document.querySelector('.add-dialog-drag-strip').getBoundingClientRect(); return { x: Math.round(r.left + 120), y: Math.round(r.top + r.height / 2) }; })()`],
      [380, 205, 'mini', `(() => { const r = document.querySelector('.add-dialog-detail').getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }; })()`],
    ]) {
      mainWindow.setContentSize(w, h);
      await waitFor(`innerWidth === ${w} && innerHeight === ${h}`, v => v === true);
      await seedDialog(1);
      await waitFor(`!!document.querySelector('.add-dialog${w === 380 ? '--compact' : ''}')`, v => v === true);
      await dragFrom(`${label} window`, grab, true);
      await dragFrom(`${label} window (from a button)`, `(() => { const b = Array.from(document.querySelectorAll('.add-dialog-option')).find(x => x.textContent.includes('Play next')); const r = b.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`, false);
      await execD(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 0`);
      await waitFor(`!document.querySelector('.add-dialog')`, v => v === true);
    }

    // ── the actions still do what they did ──
    mainWindow.setContentSize(1000, 700);
    await waitFor(`innerWidth === 1000 && innerHeight === 700`, v => v === true);
    const click = (name) => execD(`Array.from(document.querySelectorAll('.add-dialog button')).find(b => b.textContent.includes(${JSON.stringify(name)})).click()`);
    const libLen = () => execD(`window.__sonusTest.getLibrary().map(t => t.title)`);

    await seedDialog(1);
    const detail = await execD(`document.querySelector('.add-dialog-title').textContent + ' | ' + document.querySelector('.add-dialog-detail').textContent`);
    check(detail === 'Dialog Smoke Track | Dialog Artist · 1 song', `the dialog names the song being added (${detail})`);
    // The subtext follows the real pointer (genuine mouse input, like the Chill idle fade).
    const hintText = () => execD(`document.querySelector('.add-dialog-hint').textContent`);
    const centreOf = (label) => execD(`(() => { const b = Array.from(document.querySelectorAll('.add-dialog-option')).find(x => x.textContent.includes(${JSON.stringify(label)})); const r = b.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    check(await hintText() === 'Adds to your library and plays', `with nothing hovered the hint says what Play does (${await hintText()})`);
    const pn = await centreOf('Play next');
    mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: pn.x, y: pn.y });
    const hovered = await waitFor(`document.querySelector('.add-dialog-hint').textContent`, v => v !== 'Adds to your library and plays');
    check(hovered === 'Right after the current song' || hovered === 'At the top of your library', `hovering Play next shows its subtext (${hovered})`);
    const aq = await centreOf('Add to queue');
    mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: aq.x, y: aq.y });
    const hovered2 = await waitFor(`document.querySelector('.add-dialog-hint').textContent`, v => v === 'At the end of your library');
    check(hovered2 === 'At the end of your library', `hovering Add to queue shows its subtext (${hovered2})`);
    mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: 5, y: 300 });
    const back = await waitFor(`document.querySelector('.add-dialog-hint').textContent`, v => v === 'Adds to your library and plays');
    check(back === 'Adds to your library and plays', `moving off the buttons goes back to Play's subtext (${back})`);
    await click('Cancel');
    await waitFor(`!document.querySelector('.add-dialog')`, v => v === true);
    check(JSON.stringify(await libLen()) === JSON.stringify(['Already Here']), 'Cancel changes nothing');

    await seedDialog(1);
    await click('Add to queue');
    const queued = await waitFor(`window.__sonusTest.getLibrary().map(t => t.title)`, v => v.length === 2);
    check(JSON.stringify(queued) === JSON.stringify(['Already Here', 'Dialog Smoke Track']), `Add to queue appends (${JSON.stringify(queued)})`);

    await seedDialog(1);
    await click('Play now');
    const playedLib = await waitFor(`({ lib: window.__sonusTest.getLibrary().map(t => t.title), src: document.querySelector('audio')?.src ?? '' })`, v => v.lib.length === 2 && v.src.includes(encodeURIComponent(path.basename(dFile2))));
    check(JSON.stringify(playedLib.lib) === JSON.stringify(['Already Here', 'Dialog Smoke Track']) && playedLib.src.includes(encodeURIComponent(path.basename(dFile2))), `Play keeps the library, adds the song and plays it (${JSON.stringify(playedLib)})`);

    await execD(`(() => { const a = document.querySelector('audio'); if (a) a.pause(); window.__sonusTest.setLibrary([]); })()`);
    mainWindow.setBounds(dialogOriginalBounds);
    await sleep(300);
    await fs.rm(dFile1, { force: true });
    await fs.rm(dFile2, { force: true });
  } catch (err) {
    failures.push(`add dialog error: ${err.stack || err}`);
  }

  // ── Track list rows: white states, the playing bars, the footer, the handle ──
  // The blue accent was dropped from lists and the player's toggles; this guards
  // that no blue sneaks back in a state the plain tests never reach (selected,
  // playing, header), and the new row furniture. Real files: see the focus note.
  // ── Strip mode: the slim capsule in the free band beside the Dock (StripPlayer.jsx) ──
  // main.js owns the window (band placement, floating level, no vibrancy/shadow, hidden traffic
  // lights, no resizing, sideways-only page-driven drag); the capsule is one surface where a
  // sideways drag scrubs (over the cover and the buttons too), a still click is a click, and a
  // press-and-hold lifts it to slide the window along the band. Driven with genuine input events
  // and, for the move, the real cursor (main follows the OS cursor).
  // ── The split: the song on the left, the Library (or a detail page) beside it ─────
  // Now Playing on the left half exactly as it is beside its lyrics, and the page it was opened
  // from on the right half (the real page, moved over). The floating player on a song list opens
  // it; Library swaps the lyrics for the Library and, pressed again, leaves the Library alone;
  // Lyrics swaps back. Escape and the back arrow leave it; below 900px wide there is no split.
  if (wants('split')) try {
    const execB = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const N = 30;
    const files = Array.from({ length: N }, (_, i) => path.join(app.getPath('userData'), `smoke-split-${i}.mp3`));
    for (const f of files) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    const tinyCover = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const mk = (i) => `{ title: 'Split ${i}', artist: '${i < 4 ? 'Split Artist' : 'Other Artist'}', album: 'Split Album', albumArtist: '', year: 2003, duration: 20, genre: 'Pop', thumb: '${tinyCover}', lyrics: null, trackNumber: '', trackTotal: '', discNumber: '', discTotal: '', composer: '', comment: '', bpm: '', bitrate: 320, codecProfile: null, dateAdded: ${i}, playCount: 0, lastPlayed: null, filePath: ${JSON.stringify(files[i])} }`;
    mainWindow.setContentSize(1200, 760);
    await sleep(400);
    await execB(`window.__sonusTest.setLibrary([${Array.from({ length: N }, (_, i) => mk(i)).join(',')}]); window.__sonusTest.setView('library'); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length > 5`, v => v === true);
    await execB(`document.querySelectorAll('.track-list .track-row')[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    await waitFor(`(() => { const a = document.querySelector('audio'); if (a) a.loop = true; return !!a && !a.paused; })()`, v => v === true);
    await execB(`window.__sonusTest.setCurrentLyrics('A line of the song'); 0`);
    // the centre of a control once it has stopped moving (two identical samples): the song's pill
    // springs its buttons in, and a click aimed mid-spring lands on the neighbour
    const centre = async (sel) => {
      const at = () => execB(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e || e.closest('[data-bubble="out"]')) return null; const r = e.getBoundingClientRect(); return r.width > 0 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width) } : null; })()`);
      let prev = null;
      for (let i = 0; i < 40; i++) {
        const p = await at();
        if (p && prev && p.x === prev.x && p.y === prev.y && p.w === prev.w) return { x: p.x, y: p.y };
        prev = p; await sleep(70);
      }
      return prev && { x: prev.x, y: prev.y };
    };
    const realClickAt = async (p) => {
      if (!p) return;
      mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
      mainWindow.webContents.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      mainWindow.webContents.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      await sleep(80);
      mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: 600, y: 400 });
    };
    const esc = async () => { mainWindow.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); mainWindow.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' }); await sleep(250); };
    const pillBody = () => execB(`(() => { const p = document.querySelector('.player-pill'); if (!p) return null; const r = p.getBoundingClientRect();
      for (let x = r.left + 60; x < r.right; x += 10) { const e = document.elementFromPoint(x, r.top + 22); if (e && p.contains(e) && !e.closest('button, input')) return { x: Math.round(x), y: Math.round(r.top + 22) }; } return null; })()`);
    const libBtn = '.nav-pill-btn[aria-label="Library"]';
    const st = `(() => { const L = document.querySelector('[data-np-layer]'); const lr = L.getBoundingClientRect(); const g = document.querySelector('.glass-panel').getBoundingClientRect();
      const rows = [...document.querySelectorAll('.track-list .track-row')].filter(r => r.offsetParent).map(r => r.getBoundingClientRect().left);
      // The cover "breathes" (a slow 1.8% scale, np-artwork-breathe), so its on-screen size changes
      // all the time: measure its layout size (offsetWidth) about its centre, which the scale keeps.
      const head = document.querySelector('.track-list-header, [class*="track-list-header"]'); const art = document.querySelector('[data-np-layer] .np-artwork');
      const ar = art ? (() => { const r = art.getBoundingClientRect(); const w = art.offsetWidth; return { left: r.left + r.width / 2 - w / 2, width: w }; })() : null;
      return { layer: L.dataset.npLayer, view: window.__sonusTest.getView(), lyrics: window.__sonusTest.getSession().isLyricsOpen,
        layerRight: Math.round(lr.right), half: Math.round(g.left + g.width / 2), rowsLeft: rows.length ? Math.round(Math.min(...rows)) : null,
        headVisible: head ? getComputedStyle(head.parentElement).visibility : null, pill: !!document.querySelector('.player-pill'),
        libActive: document.querySelector('${libBtn}').classList.contains('active'), joined: !!document.querySelector('.nav-np-tab.active.nav-joined-start') && !!document.querySelector('.nav-library-tab.active.nav-joined-end'), compact: !!document.querySelector('[data-detail-layout="compact"]'),
        art: ar ? { x: Math.round(ar.left), w: Math.round(ar.width) } : null, scroll: document.querySelector('.scrollable').scrollTop,
        sheet: document.querySelector('[data-np-sheet]')?.dataset.npSheet ?? null, sheetLeft: (() => { const e = document.querySelector('[data-np-sheet]'); return e ? Math.round(e.getBoundingClientRect().left) : null; })(),
        layerW: Math.round(lr.width), cardW: Math.round(g.width) }; })()`;
    // Frame by frame, sampled in the page on requestAnimationFrame (a poll over IPC steps over a
    // short swing): the cover's centre, the stage's width, and how visible the sheet, the lyrics
    // and the page in the sheet are (the product of the ancestors' opacity; 0 when hidden).
    const sampleFrames = (ms) => execB(`new Promise((res) => { const out = []; const t0 = performance.now();
      const op = (e) => { if (!e || getComputedStyle(e).visibility === 'hidden') return 0; let o = 1; for (let n = e; n && n !== document.documentElement; n = n.parentElement) o *= +getComputedStyle(n).opacity; return o; };
      (function f() { const g = document.querySelector('.glass-panel').getBoundingClientRect(); const art = document.querySelector('[data-np-layer] [data-art-layer]'); const a = art && art.getBoundingClientRect();
        const sc = document.querySelector('.scrollable'); const inSheet = sc.getBoundingClientRect().left > g.left + g.width / 2;
        out.push({ t: Math.round(performance.now() - t0), ax: a && a.width > 0 ? Math.round(a.left + a.width / 2) : null, lw: Math.round(document.querySelector('[data-np-layer]').getBoundingClientRect().width), gw: Math.round(g.width),
          open: document.querySelector('[data-np-layer]').dataset.npLayer !== 'closed', sheet: +op(document.querySelector('[data-np-sheet]')).toFixed(2), lyrics: +op(document.querySelector('[data-np-lyrics]')).toFixed(2), page: inSheet ? +op(sc).toFixed(2) : 0 });
        if (performance.now() - t0 < ${ms}) requestAnimationFrame(f); else res(out); })(); })`);
    const spread = (xs) => xs.length ? Math.max(...xs) - Math.min(...xs) : 0;

    const orb = (k) => `[data-np-tool="${k}"]`;
    // The floating player opens the song as it was last left. Leave it with the Library beside it
    // (the test hook), close it, then reopen it from the floating player.
    await execB(`window.__sonusTest.openNowPlaying(true); 0`);
    await waitFor(st, x => x && x.layer === 'split', { timeout: 4000 });
    await esc();
    await waitFor(st, x => x && x.view === 'library' && x.pill, { timeout: 4000 });
    await sleep(400);
    // the floating player on the Library: the song opens on the left, the Library stays on the right
    await execB(`document.querySelector('.scrollable').scrollTop = 300; 0`);
    await sleep(300);
    const scrollBefore = await execB(`document.querySelector('.scrollable').scrollTop`);
    const openFramesP = sampleFrames(1000);
    await realClickAt(await pillBody());
    let s1 = await waitFor(st, x => x && x.layer === 'split', { timeout: 4000 });
    const openFrames = (await openFramesP).filter((f) => f.open);
    check(openFrames.length > 3 && openFrames.every((f) => Math.abs(f.lw - f.gw) <= 2) && spread(openFrames.map((f) => f.ax).filter((x) => x !== null)) <= 30,
      `opening the split, the song rises in place: no sweep across the window, no sideways slide (${openFrames.length} frames, stage widths ${[...new Set(openFrames.map((f) => f.lw))].join('/')}, cover centre ${Math.min(...openFrames.map((f) => f.ax ?? 1e9))}..${Math.max(...openFrames.map((f) => f.ax ?? -1))})`);
    await sleep(800);
    s1 = await execB(st);
    check(s1.layer === 'split' && s1.view === 'now_playing' && !s1.pill && s1.libActive && s1.joined, `from the Library the floating player opens the split: the song joins the Library, and the two tabs are lit as one shape (${JSON.stringify({ layer: s1.layer, pill: s1.pill, libActive: s1.libActive, joined: s1.joined })})`);
    check(s1.art && s1.art.x + s1.art.w <= s1.half && s1.sheet === 'shown' && s1.sheetLeft > s1.half && s1.rowsLeft !== null && s1.rowsLeft > s1.sheetLeft && s1.headVisible === 'visible',
      `the song takes the left half and the Library the glass sheet on the right half (cover ${JSON.stringify(s1.art)}, half ${s1.half}, sheet from ${s1.sheetLeft}, rows from ${s1.rowsLeft}, header ${s1.headVisible})`);
    check(Math.abs(s1.layerW - s1.cardW) <= 2, `one stage: the song's lit glass covers the whole card in the split, behind both halves (${s1.layerW} of ${s1.cardW})`);
    check(Math.abs(s1.scroll - scrollBefore) <= 2, `the Library keeps its scroll position beside the song (${scrollBefore} → ${s1.scroll})`);
    const corner = await execB(`(() => { const p = document.querySelector('[data-np-pill]').getBoundingClientRect(); const l = document.querySelector('.nav-library-tab').getBoundingClientRect(); const n = document.querySelector('.nav-np-tab').getBoundingClientRect();
      const bg = (e) => getComputedStyle(e).backgroundColor; return { top: Math.round(p.top), r: Math.round(p.right), w: innerWidth, seam: Math.round(l.left - n.right), same: bg(document.querySelector('.nav-library-tab')) === bg(document.querySelector('.nav-np-tab')), shadow: getComputedStyle(document.querySelector('.nav-library-tab')).boxShadow !== 'none',
        radii: [getComputedStyle(document.querySelector('.nav-np-tab')).borderTopRightRadius, getComputedStyle(document.querySelector('.nav-library-tab')).borderTopLeftRadius] }; })()`);
    check(corner.top <= 8 && corner.r <= corner.w - 12 && corner.seam <= 2 && corner.same && corner.shadow && corner.radii.every(r => r === '0px'), `in the split the two lit tabs are one shape (square where they meet, the gap filled), and the song's pill stays at the top right (${JSON.stringify(corner)})`);
    // the Library beside the song works: double-click plays that song, the split stays
    await execB(`document.querySelectorAll('.track-list .track-row')[0].scrollIntoView({ block: 'nearest' }); 0`);
    const rowPt = await execB(`(() => { const r = [...document.querySelectorAll('.track-list .track-row')].find(x => x.offsetParent && x.getBoundingClientRect().left > innerWidth / 2 && x.getBoundingClientRect().top > 120); const b = r.getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), title: r.textContent }; })()`);
    mainWindow.webContents.sendInputEvent({ type: 'mouseDown', x: rowPt.x, y: rowPt.y, button: 'left', clickCount: 2 });
    mainWindow.webContents.sendInputEvent({ type: 'mouseUp', x: rowPt.x, y: rowPt.y, button: 'left', clickCount: 2 });
    const played = await waitFor(`(() => { const a = document.querySelector('audio'); return a && !a.src.endsWith(${JSON.stringify(path.basename(files[0]))}) && !a.paused; })()`, x => x === true, { timeout: 4000 });
    await execB(`(() => { const a = document.querySelector('audio'); if (a) a.loop = true; })()`);
    s1 = await execB(st);
    check(played === true && s1.layer === 'split', `double-clicking a song in the Library beside it plays that song, and the split stays (${s1.layer})`);
    // holding Now Playing's Play/Pause jumps the Library beside it to the song, as on the Library
    // alone, without pausing it
    {
      await execB(`document.querySelector('.scrollable').scrollTop = document.querySelector('.scrollable').scrollHeight; 0`);
      await waitFor(`document.querySelector('.scrollable').scrollTop > 200`, x => x === true, { timeout: 3000 });
      const playBtn = await execB(`(() => { const b = [...document.querySelectorAll('[data-np-layer] .play-pause-btn')].find(x => x.offsetParent && x.getBoundingClientRect().left < innerWidth / 2); if (!b) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      const wasPaused = await execB(`document.querySelector('audio').paused`);
      const before = await execB(`Math.round(document.querySelector('.scrollable').scrollTop)`);
      const curTitle = await execB(`window.__sonusTest.getSession().currentTrackPath`);
      mainWindow.webContents.sendInputEvent({ type: 'mouseMove', ...playBtn });
      mainWindow.webContents.sendInputEvent({ type: 'mouseDown', ...playBtn, button: 'left', clickCount: 1 });
      await sleep(1000); // a long press: held past 700ms
      mainWindow.webContents.sendInputEvent({ type: 'mouseUp', ...playBtn, button: 'left', clickCount: 1 });
      mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: 600, y: 400 });
      const jumped = await waitFor(`(() => { const sc = document.querySelector('.scrollable').getBoundingClientRect(); const name = ${JSON.stringify(path.basename(String(curTitle || ''), '.mp3'))};
        const row = [...document.querySelectorAll('.track-list .track-row')].find(r => r.offsetParent && r.getBoundingClientRect().left > innerWidth / 2 && new RegExp('Split ' + name.replace(/^smoke-split-/, '') + '(?!\\d)').test(r.textContent));
        const el = document.querySelector('.scrollable'); const base = { scrollTop: Math.round(el.scrollTop), scrollH: el.scrollHeight, sc: [Math.round(sc.top), Math.round(sc.bottom)], rows: document.querySelectorAll('.track-list .track-row').length };
        if (!row) return { ...base, row: null }; const b = row.getBoundingClientRect(); return { ...base, row: [Math.round(b.top), Math.round(b.bottom)], inView: b.top >= sc.top && b.bottom <= sc.bottom, paused: document.querySelector('audio').paused, layer: document.querySelector('[data-np-layer]').dataset.npLayer }; })()`, x => x && x.inView, { timeout: 4000 });
      check(jumped && jumped.inView && jumped.paused === wasPaused && jumped.layer === 'split', `in the split, holding Play/Pause jumps the Library beside the song to it, without pausing (${JSON.stringify({ jumped, before, wasPaused, playBtn, playing: path.basename(String(curTitle || '')) })})`);
      await execB(`document.querySelector('.scrollable').scrollTop = 0; 0`);
      await waitFor(`document.querySelector('.scrollable').scrollTop`, x => x === 0, { timeout: 3000 });
    }
    await execB(`window.__sonusTest.setCurrentLyrics('A line of the song'); 0`);

    // the same song, the same size, beside the Library or beside the lyrics: frame by frame the
    // song never moves, the sheet stays, and its content crossfades (never an empty half)
    const steady = (fr, what) => {
      const ax = fr.map((f) => f.ax).filter((x) => x !== null);
      const low = fr.reduce((m, f) => (f.lyrics + f.page < m.v ? { v: f.lyrics + f.page, f } : m), { v: 9, f: null });
      check(fr.length > 3 && spread(ax) <= 2 && fr.every((f) => f.sheet >= 0.95) && low.v >= 0.3,
        `${what}: the song stays put, the sheet stays, and its content crossfades (${fr.length} frames, cover centre moved ${spread(ax)}px, sheet min ${Math.min(...fr.map((f) => f.sheet))}, emptiest frame ${JSON.stringify(low.f)})`);
    };
    s1 = await execB(st);
    let framesP = sampleFrames(900);
    await realClickAt(await centre(orb('lyrics')));
    steady(await framesP, 'Library → Lyrics');
    let s2 = await waitFor(st, x => x && x.lyrics && x.layer === 'open', { timeout: 4000 });
    await sleep(800);
    s2 = await execB(st);
    check(s2.layer === 'open' && s2.lyrics && s1.art && s2.art && Math.abs(s1.art.w - s2.art.w) <= 2 && Math.abs(s1.art.x - s2.art.x) <= 2,
      `the Lyrics side button puts the lyrics in place of the Library, and the song stays exactly as it was (cover ${JSON.stringify(s1.art)} → ${JSON.stringify(s2.art)})`);
    // the full-width lyrics: verses kept apart, a long line wrapped with its hanging indent, and
    // right-to-left lyrics aligned right
    await execB(`window.__sonusTest.setCurrentLyrics('First verse, line one\\nFirst verse, line two goes on and on, long enough that it has to wrap onto a second line in the sheet\\n\\nSecond verse, line one\\nSecond verse, line two\\n\\nThird verse'); 0`);
    const wl = await waitFor(`(() => { const r = document.querySelector('[data-np-sheet] .lyrics-spot'); if (!r) return null; const vs = [...r.querySelectorAll('.lyrics-spot-verse')]; const ls = [...r.querySelectorAll('.lyrics-spot-line')]; if (ls.length < 5) return null;
      const long = ls[1]; const cs = getComputedStyle(long); const gap = vs[1].getBoundingClientRect().top - vs[0].getBoundingClientRect().bottom;
      const body = r.querySelector('.lyrics-spot-body').getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(ls[0]); const t = range.getBoundingClientRect();
      const lh = parseFloat(cs.lineHeight);
      return { verses: vs.length, lines: ls.length, wraps: long.offsetHeight > lh * 1.5, inner: Math.round(lh), between: Math.round(lh + parseFloat(cs.marginBottom)), gap: Math.round(gap), off: Math.round((t.left + t.right) / 2 - (body.left + body.right) / 2), dir: r.getAttribute('dir') }; })()`, v => v && v.lines === 5, { timeout: 3000 });
    check(wl && wl.verses === 3 && wl.wraps && wl.between - wl.inner >= 4 && wl.gap >= 20 && Math.abs(wl.off) <= 4 && wl.dir === 'ltr',
      `full-width lyrics: centred, three verses with space between them, and a wrapped line's halves closer together than two lines (${JSON.stringify(wl)})`);
    await execB(`window.__sonusTest.setCurrentLyrics('שורה ראשונה של השיר\\nשורה שנייה\\n\\nבית שני'); 0`);
    const rtl = await waitFor(`(() => { const r = document.querySelector('[data-np-sheet] .lyrics-spot'); const l = r && r.querySelector('.lyrics-spot-line'); const body = r && r.querySelector('.lyrics-spot-body'); if (!l || !l.textContent.startsWith('שורה')) return null;
      const range = document.createRange(); range.selectNodeContents(l); const t = range.getBoundingClientRect(); const b = body.getBoundingClientRect(); return { dir: r.getAttribute('dir'), rightGap: Math.round(b.right - t.right), leftGap: Math.round(t.left - b.left) }; })()`, v => !!v, { timeout: 3000 });
    check(rtl && rtl.dir === 'rtl' && Math.abs(rtl.leftGap - rtl.rightGap) <= 6, `right-to-left lyrics are right-to-left and centred too (${JSON.stringify(rtl)})`);
    await execB(`window.__sonusTest.setCurrentLyrics('A line of the song'); 0`);
    // the Library tab, on the song with its lyrics: the Library replaces the lyrics
    framesP = sampleFrames(900);
    await realClickAt(await centre(libBtn));
    steady(await framesP, 'Lyrics → Library');
    let s3 = await waitFor(st, x => x && x.layer === 'split' && !x.lyrics, { timeout: 4000 });
    check(s3.layer === 'split' && !s3.lyrics && s3.joined, `the Library tab on the song with its lyrics: the Library replaces the lyrics, and both tabs are lit (${JSON.stringify({ layer: s3.layer, lyrics: s3.lyrics, joined: s3.joined })})`);
    await sleep(600);
    // both on: Now Playing turned off leaves the full Library
    framesP = sampleFrames(700);
    await realClickAt(await centre('.nav-np-tab'));
    const closeFrames = await framesP;
    const closeAx = closeFrames.map((f) => f.ax).filter((x) => x !== null);
    check(closeFrames.length > 3 && spread(closeAx) <= 30, `closing the split, the song sinks where it is: no slide across the window (cover centre ${Math.min(...closeAx)}..${Math.max(...closeAx)})`);
    s3 = await waitFor(st, x => x && x.view === 'library' && x.pill, { timeout: 4000 });
    check(s3.view === 'library' && s3.layer === 'closed' && s3.pill && s3.libActive && !s3.joined, `with both on, Now Playing turned off leaves the Library filling the window, with the floating player (${JSON.stringify({ view: s3.view, layer: s3.layer, pill: s3.pill })})`);
    // behind the full Library: the same song colours, calm — at most 15fps, still while the list
    // scrolls — and Now Playing's own background is the same palette
    const calmFrames = (ms) => execB(`new Promise((res) => { const c = () => +(document.querySelector('.liquid-cover--calm .liquid-cover-canvas')?.dataset.liquidFrames || 0); const a = c(); setTimeout(() => res(c() - a), ${ms}); })`);
    await sleep(1200);
    const calm = await execB(`(() => { const c = document.querySelector('.liquid-cover--calm'); const np = document.querySelector('[data-np-layer] .liquid-cover'); const r = c && c.getBoundingClientRect(); const g = document.querySelector('.glass-panel').getBoundingClientRect();
      const row = document.querySelector('.track-list .track-row'); const top = row && document.elementFromPoint(row.getBoundingClientRect().left + 40, row.getBoundingClientRect().top + 10);
      return { here: !!c, covers: !!r && Math.abs(r.width - g.width) <= 3 && Math.abs(r.height - g.height) <= 3, same: !!c && !!np && c.dataset.liquidPalette === np.dataset.liquidPalette, rowOnTop: !!top && !!top.closest('.track-row') }; })()`);
    // (a new song's colours may still be crossfading in on a slow machine, and that crossfade is
    // allowed to draw while a list scrolls: judge the flowing motion only once it has finished)
    await waitFor(`!document.querySelector('.liquid-cover--calm .liquid-cover-canvas')?.dataset.liquidGlide`, x => x === true, { timeout: 6000 });
    const calmPerSec = await calmFrames(1000);
    const wheelAt = await execB(`(() => { const r = document.querySelector('.scrollable').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    // The list scrolls on every frame for ~0.85s, driven in the page (as a trackpad does): the
    // frames the calm colour draws are counted from 150ms in, once the scroll is underway. (It
    // used to be 44 synthetic wheel events; under Rosetta they arrived as only 8 scroll events,
    // in bursts with gaps longer than the 450ms rest, where the motion rightly resumed.)
    const whileScrolling = await execB(`new Promise((res) => { const s = document.querySelector('.scrollable'); const c = () => +(document.querySelector('.liquid-cover--calm .liquid-cover-canvas')?.dataset.liquidFrames || 0);
      let a = null; let dir = 1; const t0 = performance.now();
      // every frame really moves the list (it turns back at either end: a clamped frame fires no
      // scroll event, and at Rosetta's frame rate a run of them outlasted the 450ms rest)
      const step = (now) => { const max = s.scrollHeight - s.clientHeight; if (s.scrollTop + 60 * dir > max || s.scrollTop + 60 * dir < 0) dir = -dir; s.scrollTop += 60 * dir;
        if (a === null && now - t0 > 150) a = c(); if (now - t0 < 850) requestAnimationFrame(step); else res(c() - (a ?? c())); };
      requestAnimationFrame(step); })`);
    const glideDuring = await execB(`!!document.querySelector('.liquid-cover--calm .liquid-cover-canvas')?.dataset.liquidGlide`);
    // the same scroll with the song paused in the middle of it: a pause wakes the background for one
    // frame, which must wait for the scroll too (it used to draw at once: seen under Rosetta, where a
    // stuttering song woke it mid-scroll)
    await execB(`(() => { const a = document.querySelector('audio'); if (a) { a.loop = true; a.play().catch(() => {}); } return 0; })()`);
    await waitFor(`!document.querySelector('audio').paused && document.querySelector('.liquid-cover--calm')?.dataset.playing === 'true'`, x => x === true, { timeout: 6000 });
    await waitFor(`!document.querySelector('.liquid-cover--calm .liquid-cover-canvas')?.dataset.liquidGlide`, x => x === true, { timeout: 6000 });
    const pausedMidScroll = await execB(`new Promise((res) => { const s = document.querySelector('.scrollable'); const c = () => +(document.querySelector('.liquid-cover--calm .liquid-cover-canvas')?.dataset.liquidFrames || 0);
      let a = null; let dir = 1; let paused = false; const t0 = performance.now();
      const step = (now) => { const max = s.scrollHeight - s.clientHeight; if (s.scrollTop + 60 * dir > max || s.scrollTop + 60 * dir < 0) dir = -dir; s.scrollTop += 60 * dir;
        if (a === null && now - t0 > 150) a = c();
        if (!paused && now - t0 > 350) { paused = true; document.querySelector('audio')?.pause(); }
        if (now - t0 < 850) requestAnimationFrame(step); else res(c() - (a ?? c())); };
      requestAnimationFrame(step); })`);
    await execB(`(() => { const a = document.querySelector('audio'); if (a) a.play().catch(() => {}); return 0; })()`);
    check(pausedMidScroll === 0, `pausing the song in the middle of a scroll draws nothing either: the background waits for the scroll to end (${pausedMidScroll} frames)`);
    check(calm.here && calm.covers && calm.same && calm.rowOnTop && calmPerSec >= 4 && calmPerSec <= 17 && whileScrolling === 0,
      `the full Library sits on the song's colours, calm: the same palette as Now Playing, under the list, at most 15fps (${calmPerSec}/s) and still while it scrolls (${whileScrolling} frames${glideDuring ? ', a colour change was crossfading' : ''}) (${JSON.stringify(calm)})`);
    // a song change while the list is scrolling (a skip auto-scrolls the Library to the new song):
    // the colours start changing at once — only the flowing motion waits for the scroll to end
    const coverTint = (hex) => execB(`(() => { const cv = document.createElement('canvas'); cv.width = cv.height = 40; const c = cv.getContext('2d'); c.fillStyle = '${hex}'; c.fillRect(0, 0, 40, 40); c.fillStyle = '#ffffff'; c.fillRect(0, 0, 12, 12); return cv.toDataURL(); })()`);
    const skipThumb = await coverTint('#c0306a');
    await sleep(700);
    const changeP = calmFrames(800);
    const scrollP = (async () => { for (let k = 0; k < 36; k++) { mainWindow.webContents.sendInputEvent({ type: 'mouseWheel', x: wheelAt.x, y: wheelAt.y, deltaX: 0, deltaY: k % 18 < 9 ? -260 : 260, canScroll: true }); await sleep(20); } })();
    await sleep(60);
    await execB(`window.__sonusTest.patchCurrentTrack({ thumb: ${JSON.stringify(skipThumb)} }); 0`);
    await scrollP;
    const duringChange = await changeP;
    check(duringChange >= 3 && duringChange <= 14, `a new song's colours start fading in at once, even while the list scrolls (${duringChange} frames drawn during the scroll; 0 means it waited)`);
    // and the floating player's glow crossfades too: no burst of repaints from its blurred halo
    const dbgH = mainWindow.webContents.debugger; try { dbgH.attach('1.3'); } catch { /* attached */ }
    const paintsH = []; const onH = (e, m, p) => { if (m === 'LayerTree.layerPainted' && p.clip.width * p.clip.height > 1e5) paintsH.push(p.layerId); };
    dbgH.on('message', onH); await dbgH.sendCommand('LayerTree.enable');
    const perLayer = (xs) => xs.reduce((m, id) => (m[id] = (m[id] || 0) + 1, m), {});
    await sleep(1500); paintsH.length = 0; await sleep(1300); const steadyH = perLayer(paintsH); paintsH.length = 0;
    await execB(`window.__sonusTest.patchCurrentTrack({ thumb: ${JSON.stringify(await coverTint('#2a8f5c'))} }); 0`);
    await sleep(1300); const changeH = perLayer(paintsH);
    // a crossfade adds new layers, each painted once or twice; a colour TRANSITION repaints one layer every frame
    // (the calm canvas redraws continuously by design: layers already painting steadily are left out)
    const worst = Object.entries(changeH).filter(([id]) => (steadyH[id] || 0) < 10).map(([id, n]) => [id, n - (steadyH[id] || 0)]).sort((a, b) => b[1] - a[1])[0] || ['-', 0];
    dbgH.off('message', onH); try { await dbgH.sendCommand('LayerTree.disable'); dbgH.detach(); } catch { /* fine */ }
    check(worst[1] <= 6, `a song change on the Library keeps no layer repainting (the floating player's glow crossfades): the busiest layer repainted ${worst[1]} more times than in steady playback (${Object.keys(changeH).length} layers painted in 1.3s)`);
    // The window's edge carries no song colour: the glass card's 1px border shows only the plain
    // glass. (A window-wide artwork tint under the card showed there as a coloured line around the
    // window, once the liquid colour filled the card; measured (108, 141, 119) on a green song,
    // against a neutral (44, 44, 44) without it.)
    const edgeColour = async (x) => {
      const H = mainWindow.getContentSize()[1];
      const img = await mainWindow.webContents.capturePage({ x, y: Math.round(H / 2) - 20, width: 1, height: 40 });
      const b = img.toBitmap(); let r = 0, g = 0, bl = 0, n = 0;
      for (let i = 0; i < b.length; i += 4) { bl += b[i]; g += b[i + 1]; r += b[i + 2]; n++; }
      return [r, g, bl].map((v) => Math.round(v / n));
    };
    const edges = [await edgeColour(0), await edgeColour(mainWindow.getContentSize()[0] - 1)];
    const spreadOf = (c) => Math.max(...c) - Math.min(...c);
    check(edges.every((c) => spreadOf(c) <= 6), `the window's edge is plain glass, with no song-coloured line around it (edge colours ${JSON.stringify(edges)} on a green song)`);
    // the song alone: the lit Lyrics button hides the lyrics; and that is remembered too
    await realClickAt(await pillBody());
    await waitFor(st, x => x && x.layer === 'split', { timeout: 4000 });
    await sleep(600);
    const calmUnderNp = await calmFrames(700);
    check(calmUnderNp === 0, `under Now Playing the pages' calm background stops drawing (${calmUnderNp} frames)`);
    await realClickAt(await centre(orb('lyrics')));
    await waitFor(st, x => x && x.lyrics, { timeout: 4000 });
    await sleep(400);
    await realClickAt(await centre(orb('lyrics')));
    const s4 = await waitFor(st, x => x && !x.lyrics && x.layer === 'open', { timeout: 4000 });
    check(s4.layer === 'open' && !s4.lyrics && s4.view === 'now_playing', `pressing the lit Lyrics button leaves the song alone (${JSON.stringify({ layer: s4.layer, lyrics: s4.lyrics })})`);
    await esc();
    await waitFor(st, x => x && x.view === 'library' && x.pill, { timeout: 4000 });
    // from the Library the floating player opens the split again (the Library stays on)…
    await realClickAt(await pillBody());
    const s4b = await waitFor(st, x => x && x.view === 'now_playing' && x.layer === 'split', { timeout: 4000 });
    check(s4b.layer === 'split' && s4b.libActive && s4b.joined, `from the Library the floating player always opens the split (${JSON.stringify({ layer: s4b.layer, joined: s4b.joined })})`);
    // …the Library tab turns the Library off (the song alone)…
    await realClickAt(await centre(libBtn));
    const s4c = await waitFor(st, x => x && x.view === 'now_playing' && x.layer === 'open', { timeout: 4000 });
    check(s4c.layer === 'open' && !s4c.libActive && !s4c.joined && s4c.view === 'now_playing', `with both on, the Library tab turns the Library off: the song alone (${JSON.stringify({ layer: s4c.layer, libActive: s4c.libActive })})`);
    // …the lit Now Playing, alone, does nothing…
    await realClickAt(await centre('.nav-np-tab'));
    await sleep(500);
    const s4d = await execB(st);
    check(s4d.view === 'now_playing' && s4d.layer === 'open', `the only lit tab, clicked, does nothing (${JSON.stringify({ view: s4d.view, layer: s4d.layer })})`);
    // …and the Library tab brings the Library back beside the song
    await realClickAt(await centre(libBtn));
    const s4e = await waitFor(st, x => x && x.layer === 'split', { timeout: 4000 });
    check(s4e.layer === 'split' && s4e.joined && s4e.view === 'now_playing', `the Library tab on the song alone brings the Library beside it (${JSON.stringify({ layer: s4e.layer, joined: s4e.joined })})`);
    // Escape: from the split, back to the Library; the Library's search (in the sheet) closes first
    await realClickAt(await centre('.track-header-search'));
    await waitFor(`document.querySelector('[data-list-search]')?.dataset.listSearch`, x => x === 'open', { timeout: 3000 });
    await esc();
    const afterSearch = await waitFor(`({ search: document.querySelector('[data-list-search]')?.dataset.listSearch, layer: document.querySelector('[data-np-layer]').dataset.npLayer })`, x => x && x.search !== 'open', { timeout: 3000 });
    check(afterSearch.search === 'closed' && afterSearch.layer === 'split', `beside the song the Library's search works too, and Escape closes it first, keeping the split (${JSON.stringify(afterSearch)})`);
    await esc();
    const s5 = await waitFor(st, x => x && x.view === 'library', { timeout: 3000 });
    check(s5.view === 'library' && s5.layer === 'closed', `the next Escape closes the song: the Library alone (${s5.layer})`);

    // an artist page never splits: from it the song opens alone, the Library tab puts the whole
    // Library beside it, and closing the song goes back to the artist page
    await execB(`window.__sonusTest.openDetail({ type: 'artist', key: 'Split Artist' }); 0`);
    await waitFor(`!!document.querySelector('.detail-play-button')`, x => x === true, { timeout: 4000 });
    await sleep(500);
    await realClickAt(await pillBody());
    let s6 = await waitFor(st, x => x && x.view === 'now_playing' && x.layer === 'open', { timeout: 4000 });
    check(s6.layer === 'open' && !s6.libActive, `from an artist page the floating player opens the song alone (${JSON.stringify({ layer: s6.layer, libActive: s6.libActive })})`);
    await realClickAt(await centre(libBtn));
    s6 = await waitFor(st, x => x && x.layer === 'split', { timeout: 4000 });
    await sleep(700);
    s6 = await execB(st);
    const libRows = await execB(`[...document.querySelectorAll('.track-list .track-row')].filter(r => r.offsetParent && r.getBoundingClientRect().left > innerWidth / 2).length`);
    check(s6.layer === 'split' && !s6.compact && libRows > 10, `there the Library tab puts the whole Library beside the song, never the artist page (${JSON.stringify({ layer: s6.layer, compact: s6.compact, libRows })})`);
    await esc();
    const back6 = await waitFor(`({ view: window.__sonusTest.getView(), detail: !!document.querySelector('.detail-play-button'), title: document.querySelector('h1, h2')?.textContent ?? null })`, x => x && x.view === 'home' && x.detail, { timeout: 4000 });
    check(back6.view === 'home' && back6.detail, `closing the song goes back to the artist page it was opened from (${JSON.stringify(back6)})`);
    await execB(`window.__sonusTest.setView('library'); 0`);
    await waitFor(st, x => x && x.view === 'library' && x.pill, { timeout: 4000 });

    // under 900px wide there's no split: the song alone, and Library is just the Library
    await realClickAt(await pillBody());
    await waitFor(st, x => x && x.layer === 'split', { timeout: 4000 });
    mainWindow.setContentSize(880, 700);
    let s7 = await waitFor(st, x => x && x.layer === 'open', { timeout: 4000 });
    const noLibOrb = await waitFor(`!document.querySelector('${libBtn}').classList.contains('active') && !document.querySelector('[data-np-tool="library"]')`, x => x === true, { timeout: 3000 });
    check(s7.layer === 'open' && noLibOrb === true, `a window under 900px wide shows the song alone, not the split: the Library tab is not lit with it (${s7.layer}, ${noLibOrb})`);
    mainWindow.setContentSize(1200, 760);
    s7 = await waitFor(st, x => x && x.layer === 'split', { timeout: 4000 });
    check(s7.layer === 'split', `and the split is back when the window is wide again (${s7.layer})`);
    // phone width: never
    mainWindow.setContentSize(440, 760);
    s7 = await waitFor(st, x => x && x.layer === 'open', { timeout: 4000 });
    check(s7.layer === 'open', `at phone width the song is alone (${s7.layer})`);
    mainWindow.setContentSize(1200, 760);
    await waitFor(st, x => x && x.layer === 'split', { timeout: 4000 });
    // Chill from the split: Escape leaves Chill, the split is there; Escape again, the Library
    await execB(`window.__sonusTest.setChillMode(true); 0`);
    await waitFor(`!!document.querySelector('.chill-scene[data-chill-state="ready"]')`, x => x === true, { timeout: 8000 });
    await esc();
    const afterChill = await waitFor(`({ chill: !!document.querySelector('.chill-scene'), layer: document.querySelector('[data-np-layer]').dataset.npLayer })`, x => x && !x.chill, { timeout: 4000 });
    check(!afterChill.chill && afterChill.layer === 'split', `Escape in Chill mode leaves Chill and the split is still there (${JSON.stringify(afterChill)})`);
    // in Chill, the Library tab leaves Chill to the split
    await execB(`window.__sonusTest.setChillMode(true); 0`);
    await waitFor(`!!document.querySelector('.chill-scene[data-chill-state="ready"]')`, x => x === true, { timeout: 8000 });
    await execB(`document.querySelector('${libBtn}').click(); 0`);
    const chillToSplit = await waitFor(`({ chill: !!document.querySelector('.chill-scene'), layer: document.querySelector('[data-np-layer]').dataset.npLayer, view: window.__sonusTest.getView() })`, x => x && !x.chill && x.layer === 'split', { timeout: 4000 });
    check(chillToSplit && !chillToSplit.chill && chillToSplit.layer === 'split' && chillToSplit.view === 'now_playing', `in Chill mode the Library tab leaves Chill to the split (${JSON.stringify(chillToSplit)})`);
    await esc();
    const s9 = await waitFor(st, x => x && x.view === 'library', { timeout: 3000 });
    check(s9.view === 'library', `and the next Escape goes back to the Library (${s9.view})`);

    // the floating player IS Chill mode's bar: the same size, place, corners, text, buttons (same
    // order) and seek row with both times, no cover — plus the song's tint, which Chill's lacks
    const barShape = (sel) => `(() => { const b = document.querySelector('${sel}'); if (!b) return null; const r = b.getBoundingClientRect(); const cs = getComputedStyle(b);
      const btns = [...b.querySelectorAll('button')].filter(x => x.getBoundingClientRect().width > 0).map(x => x.getAttribute('aria-label') || (x.querySelector('svg')?.getAttribute('class') || '').replace(/lucide|play-pause-btn/g, '').replace(/-(play|pause)\b/, '-playpause').trim());
      return { w: b.offsetWidth, h: b.offsetHeight, bottom: Math.round(innerHeight - (r.top + r.height / 2) - b.offsetHeight / 2), cx: Math.round(r.left + r.width / 2 - innerWidth / 2), radius: cs.borderTopLeftRadius, pad: cs.padding, bg: cs.backgroundColor, btns,
        meta: [...b.querySelectorAll('.chill-meta > *')].map(d => getComputedStyle(d).fontSize), seek: !!b.querySelector('.chill-seek-row input.chill-seek-bar'), times: b.querySelectorAll('.chill-seek-row > span').length,
        cover: !!b.querySelector('img'), tint: b.querySelectorAll('.player-bar-tint').length }; })()`;
    await execB(`(() => { const a = document.querySelector('audio'); if (a) { a.loop = true; a.play(); } return 0; })()`);
    await sleep(900);   // (the bar has just bubbled in: let its spring settle)
    const pillBar = await waitFor(barShape('.player-pill--bar'), v => v && v.w > 0, { timeout: 4000 });
    // the last song scrolls clear of the bar
    await execB(`document.querySelector('.scrollable').scrollTop = 1e6; 0`);
    await sleep(400);
    const clear = await execB(`(() => { const rows = [...document.querySelectorAll('.track-list .track-row')]; const last = rows[rows.length - 1].getBoundingClientRect(); const bar = document.querySelector('.player-pill--bar').getBoundingClientRect(); return { lastBottom: Math.round(last.bottom), barTop: Math.round(bar.top) }; })()`);
    await execB(`window.__sonusTest.openNowPlaying(false); window.__sonusTest.setChillMode(true); 0`);
    await waitFor(`!!document.querySelector('.chill-scene[data-chill-state="ready"]')`, x => x === true, { timeout: 8000 });
    const chillBar = await waitFor(barShape('.chill-bar'), v => v && v.w > 0, { timeout: 4000 });
    await execB(`window.__sonusTest.setChillMode(false); window.__sonusTest.setView('library'); 0`);
    await waitFor(st, x => x && x.view === 'library' && x.pill, { timeout: 4000 });
    const same = (k) => JSON.stringify(pillBar?.[k]) === JSON.stringify(chillBar?.[k]);
    check(pillBar && chillBar && Math.abs(pillBar.w - chillBar.w) <= 2 && Math.abs(pillBar.h - chillBar.h) <= 2 && Math.abs(pillBar.bottom - chillBar.bottom) <= 2 && Math.abs(pillBar.cx) <= 2
      && same('radius') && same('pad') && same('btns') && same('meta') && pillBar.seek && chillBar.seek && pillBar.times === 2 && chillBar.times === 2 && !pillBar.cover,
      `the floating player is Chill mode's bar: the same size, place, corners, text, buttons in the same order and seek row, no cover (${JSON.stringify({ pill: pillBar, chill: chillBar })})`);
    check(pillBar && pillBar.tint >= 1 && chillBar && chillBar.tint === 0, `only the floating player takes the song's colour; Chill's bar stays dark glass (tint layers ${pillBar?.tint} / ${chillBar?.tint})`);
    check(clear.lastBottom <= clear.barTop - 4, `the last song scrolls clear of the bar (${JSON.stringify(clear)})`);

    // ── the backgrounds never show an undrawn (black) frame: resizing wipes a canvas, so it must
    // repaint in the same step; and a background that appears (the mini player) has its colours
    // on its first frame, keeps drawing, and no GPU context is ever lost to switching back and forth
    await execB(`(() => { const a = document.querySelector('audio'); if (a) { a.loop = true; a.play(); } return 0; })()`);
    await execB(`(() => { window.__und = []; window.__undRun = true; window.__miniFirst = []; let seen = null;
      (function f() { for (const cv of document.querySelectorAll('.liquid-cover-canvas')) if (cv.dataset.liquidDirty === '1') window.__und.push((cv.closest('.mini-player') ? 'mini' : cv.closest('[data-np-layer]') ? 'np' : 'page') + '@' + cv.width + 'x' + cv.height);
        const m = document.querySelector('.mini-player .liquid-cover'); if (m && m !== seen) { seen = m; window.__miniFirst.push(m.dataset.liquidPalette); } if (!m) seen = null;
        if (window.__undRun) requestAnimationFrame(f); })(); return 0; })()`);
    const sizes = [[1200, 760], [1000, 700], [760, 700], [520, 700], [440, 300], [1100, 720]];
    for (const [w, h] of sizes) { mainWindow.setContentSize(w, h); await sleep(350); }
    for (let k = 0; k < 24; k++) { mainWindow.setContentSize(1000 + (k % 2 ? -14 : 14) * (k % 5), 700 + (k % 3) * 9); await sleep(30); } // like dragging the edge
    await realClickAt(await pillBody());
    await waitFor(st, x => x && x.view === 'now_playing', { timeout: 4000 });
    for (const [w, h] of sizes) { mainWindow.setContentSize(w, h); await sleep(350); }
    await esc();
    await waitFor(st, x => x && x.view === 'library', { timeout: 4000 });
    const libPalette = await execB(`document.querySelector('.liquid-cover--calm')?.dataset.liquidPalette`);
    for (let k = 0; k < 20; k++) {
      mainWindow.setContentSize(440, 300); await waitFor(`!!document.querySelector('.mini-player .liquid-cover')`, v => v === true, { timeout: 3000 });
      mainWindow.setContentSize(1000, 700); await waitFor(`!document.querySelector('.mini-player')`, v => v === true, { timeout: 3000 });
    }
    mainWindow.setContentSize(440, 300); await waitFor(`!!document.querySelector('.mini-player .liquid-cover')`, v => v === true, { timeout: 3000 });
    await sleep(600);
    const miniDraws = await execB(`new Promise((res) => { const c = () => +(document.querySelector('.mini-player .liquid-cover-canvas')?.dataset.liquidFrames || 0); const a = c(); setTimeout(() => res(c() - a), 600); })`);
    const res = await execB(`(() => { window.__undRun = false; return { und: window.__und.slice(0, 8), undCount: window.__und.length, first: window.__miniFirst, still: document.querySelectorAll('[data-liquid="still"]').length }; })()`);
    mainWindow.setContentSize(1200, 760);
    await waitFor(`!document.querySelector('.mini-player')`, v => v === true, { timeout: 3000 });
    check(res.undCount === 0, `resizing through every size and mode never shows an undrawn background (${res.undCount} undrawn frames: ${JSON.stringify(res.und)})`);
    check(res.first.length >= 20 && res.first.every((p) => p === libPalette) && res.still === 0 && miniDraws > 10,
      `21 mini player openings: each has the song's colours on its first frame, nothing falls back for a lost GPU context, and it still draws (${res.first.length} openings, first palettes ${JSON.stringify([...new Set(res.first)])} vs ${libPalette}; still ${res.still}; ${miniDraws} frames in 0.6s)`);

    await execB(`(() => { window.__sonusTest.setCurrentLyrics(null); window.__sonusTest.setView('library'); const a = document.querySelector('audio'); if (a) { a.loop = false; a.pause(); } window.__sonusTest.setLibrary([]); })()`);
    mainWindow.setContentSize(1000, 700);
    await sleep(300);
    for (const f of files) await fs.rm(f, { force: true });
  } catch (err) {
    failures.push(`split error: ${err.stack || err}`);
  }

  // ── Strip mode: the slim player beside the Dock ─────────────────────────
  // Its own frameless window (macOS keeps any window with a title bar out of the Dock's band:
  // the first version resized the main window and landed 32px above it), while the main window
  // is hidden and keeps playing. So the DOM checks run in the strip window and the audio checks
  // in the main one.
  if (wants('strip')) try {
    const execS = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const stripWin = () => { const w = getStripWindow(); return w && !w.isDestroyed() ? w : null; };
    const execT = (c) => { const w = stripWin(); return w ? w.webContents.executeJavaScript(c, true) : Promise.resolve(undefined); };
    const waitT = async (expression, predicate, timeout = 10000) => {
      const deadline = Date.now() + timeout * SLOW;
      let last;
      for (;;) {
        try { last = await execT(expression); if (predicate(last)) return last; } catch (err) { last = { __error: String(err) }; }
        if (Date.now() >= deadline) return last;
        await sleep(100);
      }
    };
    const waitUntil = async (fn, timeout = 5000) => { const deadline = Date.now() + timeout * SLOW; for (;;) { const v = fn(); if (v || Date.now() >= deadline) return v; await sleep(50); } };
    const menuClick = (id) => Menu.getApplicationMenu().getMenuItemById(id).click();
    const warp = (x, y) => execSync(`osascript -l JavaScript -e 'ObjC.import("CoreGraphics"); $.CGWarpMouseCursorPosition($.CGPointMake(${x}, ${y}))'`, { stdio: 'ignore' });
    const cursorAtStart = screen.getCursorScreenPoint(); // put back at the end: later hover checks must not find it moved
    const { stripBand, stripBounds, stripBoundsAt, STRIP_FREE_HEIGHT } = await import('./windowModes.mjs');
    const stripFile = path.join(app.getPath('userData'), 'smoke-strip.mp3');
    await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), stripFile);
    mainWindow.setContentSize(1000, 700);
    await sleep(400);
    await execS(`(() => { const cv = document.createElement('canvas'); cv.width = 40; cv.height = 40; const c = cv.getContext('2d'); c.fillStyle = '#2f8ad0'; c.fillRect(0, 0, 40, 40);
      window.__sonusTest.setLibrary([{ title: 'Strip Smoke Song With A Long Title', artist: 'Strip Artist', album: 'A', albumArtist: '', year: 2001, duration: 20, genre: '', thumb: cv.toDataURL(), lyrics: null, trackNumber: '', trackTotal: '', discNumber: '', discTotal: '', composer: '', comment: '', bpm: '', bitrate: 320, codecProfile: null, dateAdded: 1, playCount: 0, lastPlayed: null, filePath: ${JSON.stringify(stripFile)} }]);
      window.__sonusTest.setView('library'); return true; })()`);
    await waitFor(`!!document.querySelector('.track-row')`, v => v === true);
    await execS(`document.querySelector('.track-row').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await waitFor(`(() => { const a = document.querySelector('audio'); return !!a && !a.paused && a.duration > 0; })()`, v => v === true);
    await execS(`document.querySelector('audio').loop = true`);
    const pre = mainWindow.getBounds();

    // enter through the real menu
    menuClick('file-strip');
    const strip = await waitT(`(() => { const c = document.querySelector('.strip-player'); if (!c || !c.querySelector('img')) return null; const r = c.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: innerWidth, h: innerHeight, title: c.querySelector('.strip-text')?.textContent || '' }; })()`, v => !!v);
    await waitUntil(() => stripWin()?.isVisible() && !mainWindow.isVisible());
    const sw = stripWin();
    const sb = sw ? sw.getBounds() : null;
    const display = screen.getDisplayMatching(sb || pre);
    const band = stripBand(display);
    const expected = stripBounds(display, null);
    check(sw && JSON.stringify(sb) === JSON.stringify(expected), `File > Strip Mode puts the strip at the right end of the Dock band (${JSON.stringify(sb)} vs ${JSON.stringify(expected)}; band ${JSON.stringify(band)})`);
    check(sw && sw.isVisible() && sw.isAlwaysOnTop() && !sw.isResizable() && !mainWindow.isVisible(),
      `the strip is shown, floats and can't be resized, and the full window is hidden meanwhile (strip ${sw && sw.isVisible()}, top ${sw && sw.isAlwaysOnTop()}, resizable ${sw && sw.isResizable()}, main ${mainWindow.isVisible()})`);
    check(strip && strip.l >= 0 && strip.r <= strip.w && strip.t >= 0 && strip.b <= strip.h && strip.b - strip.t >= 30 && strip.title.includes('Strip Smoke Song') && !strip.title.includes('Strip Artist'),
      `the capsule fits inside its window, nothing clipped, and shows the playing song's title alone, no artist (${JSON.stringify(strip)})`);
    const hits = await execT(`(() => { const out = {}; for (const a of ['expand', 'shuffle', 'prev', 'play', 'next', 'repeat']) { const el = document.querySelector('.strip-player [data-action="' + a + '"]'); const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); out[a] = !!t && el.contains(t); } return out; })()`);
    const seekHit = await execT(`(() => { const el = document.querySelector('[data-strip-seek]'); const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && el.contains(t) && r.width > 120; })()`);
    check(hits && Object.values(hits).every(Boolean) && seekHit === true, `every strip control, and the seek line, is reachable (${JSON.stringify(hits)}, seek ${seekHit})`);

    const audio = `(() => { const a = document.querySelector('audio'); return { t: a.currentTime, d: a.duration, paused: a.paused, src: a.src.slice(-20) }; })()`;
    // the hidden window keeps playing and keeps the strip up to date
    await sleep(1200);
    const sync = { fill: await execT(`parseFloat(document.querySelector('[data-strip-seek-fill]').style.width)`), a: await execS(audio) };
    check(!sync.a.paused && Math.abs(sync.fill - (sync.a.t / sync.a.d) * 100) < 6,
      `the music keeps playing in the hidden window and the seek line follows it (fill ${sync.fill}%, audio ${sync.a.t.toFixed(1)}s of ${sync.a.d.toFixed(1)})`);

    const pt = (sel) => execT(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    const cap = await execT(`(() => { const r = document.querySelector('.strip-player').getBoundingClientRect(); return { l: r.left, w: r.width, y: Math.round(r.top + r.height / 2) }; })()`);
    const input = (ev) => stripWin()?.webContents.sendInputEvent(ev);
    const down = (p) => input({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    const move = (p) => input({ type: 'mouseMove', x: p.x, y: p.y, button: 'left', modifiers: ['leftButtonDown'] });
    const up = (p) => input({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });

    // a click on the play button toggles playback
    const playPt = await pt('.strip-player [data-action="play"]');
    down(playPt); await sleep(60); up(playPt);
    check(await waitFor(`document.querySelector('audio').paused`, v => v === true, { timeout: 3000 }) === true, 'a click on the strip\'s play button pauses');
    check(await waitT(`document.querySelector('.strip-player [data-action="play"]').getAttribute('aria-label')`, v => v === 'Play', 3000) === 'Play', 'and the strip shows it (the button turns to Play)');
    down(playPt); await sleep(60); up(playPt);
    check(await waitFor(`document.querySelector('audio').paused`, v => v === false, { timeout: 3000 }) === false, 'and a second click plays again');

    // ← / → seek 5 seconds
    await execS(`document.querySelector('audio').currentTime = 2`);
    await waitT(`parseFloat(document.querySelector('[data-strip-seek-fill]').style.width)`, v => v > 8 && v < 16, 3000);
    const key = (k) => { input({ type: 'keyDown', keyCode: k }); input({ type: 'keyUp', keyCode: k }); };
    key('Right');
    const fwd = await waitFor(audio, v => v.t >= 6, { timeout: 3000 });
    check(fwd.t >= 6 && fwd.t < 9, `→ on the strip seeks 5 seconds ahead (${fwd.t.toFixed(1)}s, from about 2s)`);
    await waitT(`parseFloat(document.querySelector('[data-strip-seek-fill]').style.width)`, v => v >= 30, 3000);
    key('Left');
    const back5 = await waitFor(audio, v => v.t < 5, { timeout: 3000 });
    check(back5.t >= 1 && back5.t < 5, `← seeks 5 seconds back (${back5.t.toFixed(1)}s)`);

    // only the seek line seeks: a click on the strip's body does nothing to the song
    // (the gap between the title and the Shuffle button, about 60% along)
    const glassPt = await execT(`(() => { const c = document.querySelector('.strip-player').getBoundingClientRect(); const p = document.querySelector('.strip-player [data-action="shuffle"]').getBoundingClientRect(); return { x: Math.round(p.left - 3), y: Math.round(c.top + c.height / 2) }; })()`);
    const onGlass = await execT(`!document.elementFromPoint(${glassPt.x}, ${glassPt.y}).closest('button, [data-strip-seek]')`);
    const t0 = (await execS(audio)).t;
    down(glassPt); await sleep(60); up(glassPt);
    await sleep(500);
    const t1 = (await execS(audio)).t;
    check(onGlass && t1 - t0 >= 0 && t1 - t0 < 2, `a click on the strip's body does not seek (${t0.toFixed(1)}s -> ${t1.toFixed(1)}s at x ${glassPt.x})`);

    // the seek line: a click seeks there; a drag follows the pointer and seeks on release, without moving the window
    const seekBox = await execT(`(() => { const r = document.querySelector('[data-strip-seek]').getBoundingClientRect(); return { l: r.left, w: r.width, y: Math.round(r.top + r.height / 2) }; })()`);
    const seekAt = (f) => ({ x: Math.round(seekBox.l + seekBox.w * f), y: seekBox.y });
    down(seekAt(0.5)); await sleep(60); up(seekAt(0.5));
    const half = await waitFor(audio, v => Math.abs(v.t - v.d * 0.5) < 1.5, { timeout: 3000 });
    check(Math.abs(half.t - half.d * 0.5) < 1.5, `a click on the seek line seeks there (${half.t.toFixed(1)}s of ${half.d.toFixed(1)}, clicked at 50%)`);
    const wSeek = stripWin().getBounds();
    // (the real cursor moves too: a seek drag that also moved the window would follow it)
    const toScreen = (p) => ({ x: wSeek.x + p.x, y: wSeek.y + p.y });
    warp(toScreen(seekAt(0.2)).x, toScreen(seekAt(0.2)).y); await sleep(150);
    down(seekAt(0.2)); await sleep(40);
    for (let i = 1; i <= 6; i++) { const p = seekAt(0.2 + 0.6 * i / 6); warp(toScreen(p).x, toScreen(p).y - 15 * i); move(p); await sleep(40); }
    const midSeek = await execT(`parseFloat(document.querySelector('[data-strip-seek-fill]').style.width)`);
    up(seekAt(0.8));
    const eighty = await waitFor(audio, v => Math.abs(v.t - v.d * 0.8) < 1.5, { timeout: 3000 });
    check(Math.abs(midSeek - 80) < 4 && Math.abs(eighty.t - eighty.d * 0.8) < 1.5 && !eighty.paused,
      `dragging along the seek line follows the pointer and seeks on release (line at ${midSeek}% mid-drag, ${eighty.t.toFixed(1)}s of ${eighty.d.toFixed(1)})`);
    check(JSON.stringify(stripWin().getBounds()) === JSON.stringify(wSeek), `and seeking doesn't move the strip (${JSON.stringify(wSeek)} -> ${JSON.stringify(stripWin().getBounds())})`);

    // shuffle and repeat: the strip's buttons change the player's own state, and show it
    const shufflePt = await pt('.strip-player [data-action="shuffle"]');
    const sh0 = await execT(`document.querySelector('[data-action="shuffle"]').getAttribute('aria-pressed')`);
    down(shufflePt); await sleep(60); up(shufflePt);
    const sh1 = await waitT(`document.querySelector('[data-action="shuffle"]').getAttribute('aria-pressed')`, v => v !== sh0, 3000);
    down(shufflePt); await sleep(60); up(shufflePt);
    const sh2 = await waitT(`document.querySelector('[data-action="shuffle"]').getAttribute('aria-pressed')`, v => v === sh0, 3000);
    check(sh1 !== sh0 && sh2 === sh0, `the Shuffle button turns shuffle on and off (${sh0} -> ${sh1} -> ${sh2})`);
    const repeatPt = await pt('.strip-player [data-action="repeat"]');
    const repeatLabel = `document.querySelector('[data-action="repeat"]').getAttribute('aria-label')`;
    const rp = [await execT(repeatLabel)];
    for (let i = 0; i < 3; i++) {
      down(repeatPt); await sleep(60); up(repeatPt);
      rp.push(await waitT(repeatLabel, v => v !== rp[rp.length - 1], 3000));
    }
    check(new Set(rp.slice(0, 3)).size === 3 && rp[3] === rp[0] && rp.includes('Repeat: one') && rp.includes('Repeat: all') && rp.includes('Repeat: off'),
      `the Repeat button cycles off, all and one (${rp.join(' -> ')})`);
    await execS(`document.querySelector('audio').loop = true`); // repeat 'one' may have touched it

    // drag it like any window: from the title, straight away, in both directions
    const dragFrom = async (localPt, steps, releaseAt = localPt) => {
      const w0 = stripWin().getBounds();
      const s0 = { x: w0.x + localPt.x, y: w0.y + localPt.y };
      warp(s0.x, s0.y); await sleep(150);
      down(localPt); await sleep(40);
      for (const [dx, dy] of steps) { warp(s0.x + dx, s0.y + dy); move(localPt); await sleep(40); }
      up(releaseAt);
      await sleep(300);
      return { before: w0, after: stripWin().getBounds() };
    };
    const textPt = await pt('.strip-text > :first-child');
    const steps = (dx, dy, n = 6) => Array.from({ length: n }, (_, i) => [Math.round(dx * (i + 1) / n), Math.round(dy * (i + 1) / n)]);
    const d1 = await dragFrom(textPt, steps(-240, -180));
    check(Math.abs(d1.after.x - (d1.before.x - 240)) <= 3 && Math.abs(d1.after.y - (d1.before.y - 180)) <= 3 && d1.after.height === STRIP_FREE_HEIGHT,
      `dragging the strip moves it at once, anywhere, like a window (${JSON.stringify(d1.before)} -> ${JSON.stringify(d1.after)})`);
    check((await execS(audio)).paused === false, 'moving the strip does not touch playback');

    // a drag that starts on a button does not move it
    const prevPt = await pt('.strip-player [data-action="prev"]');
    // (released away from the button: let go ON a button and it clicks, like any button)
    const d2 = await dragFrom(prevPt, steps(-120, -60), textPt);
    check(d2.after.x === d2.before.x && d2.after.y === d2.before.y, `a drag starting on a button doesn't move the strip (${JSON.stringify(d2.before)} -> ${JSON.stringify(d2.after)})`);

    // let go near the Dock band: it snaps into it
    const d3 = await dragFrom(textPt, steps(60, band ? band.y - d1.after.y - 40 : 100));
    const settled = d3.after;
    if (band) check(settled.y === band.y && settled.height === band.height && Math.abs(settled.x - (d3.before.x + 60)) <= 3,
      `let go near the Dock, the strip snaps into its band (${JSON.stringify(settled)}; band ${JSON.stringify(band)})`);

    // clicking Sonus in the Dock leaves the strip alone
    app.emit('activate');
    await sleep(500);
    check(!!stripWin() && stripWin().isVisible() && !mainWindow.isVisible(), `clicking Sonus in the Dock keeps the strip and doesn't bring the full window back (strip ${!!stripWin()}, main ${mainWindow.isVisible()})`);

    // double-clicking a song in Finder while the strip is up: it plays IN the strip, and the full
    // window stays hidden (it used to come back too: two players at once)
    const openedFile = path.join(app.getPath('userData'), 'smoke-strip-opened.mp3');
    await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), openedFile);
    app.emit('open-file', { preventDefault() {} }, openedFile);
    const openedPlays = await waitFor(`(() => { const a = document.querySelector('audio'); if (a && decodeURIComponent(a.src).endsWith('smoke-strip-opened.mp3')) a.loop = true; return !!a && decodeURIComponent(a.src).endsWith('smoke-strip-opened.mp3') && !a.paused; })()`, v => v === true, 8000);
    await sleep(600);
    check(openedPlays === true && !!stripWin() && stripWin().isVisible() && !mainWindow.isVisible(),
      `a song opened from Finder while the strip is up plays in the strip, and the full window stays hidden (playing ${openedPlays}, strip ${!!stripWin() && stripWin().isVisible()}, main ${mainWindow.isVisible()})`);

    // Escape: the strip goes and the full window comes back exactly as it was
    input({ type: 'keyDown', keyCode: 'Escape' });
    input({ type: 'keyUp', keyCode: 'Escape' });
    const gone = await waitUntil(() => !getStripWindow() && mainWindow.isVisible());
    await sleep(300);
    const back = mainWindow.getBounds();
    check(!!gone && JSON.stringify(back) === JSON.stringify(pre) && (await execS(audio)).paused === false,
      `Escape closes the strip and shows the full window exactly where it was, still playing (${JSON.stringify(back)} vs ${JSON.stringify(pre)}; strip ${!!getStripWindow()}, main ${mainWindow.isVisible()})`);

    // back into the strip: it goes where it was left; then Mini Mode ends it and becomes the mini card
    menuClick('file-strip');
    await waitUntil(() => stripWin()?.isVisible());
    check(JSON.stringify(stripWin()?.getBounds()) === JSON.stringify(settled), `the strip comes back where it was left (${JSON.stringify(stripWin()?.getBounds())} vs ${JSON.stringify(settled)})`);
    menuClick('file-mini');
    const toMini = await waitFor(`!!document.querySelector('.mini-player')`, v => v === true, { timeout: 5000 });
    check(toMini === true && !getStripWindow() && mainWindow.isVisible(), `Mini Mode from the strip closes it and shows the mini card (mini ${toMini}, strip ${!!getStripWindow()}, main ${mainWindow.isVisible()})`);

    // shrinking the mini player below its minimum: the strip shows in place, letting go there
    // makes it Strip mode where the window was, and leaving it brings the mini player back
    // (a real resize can't be driven from here: the size is set and 'resized', which macOS sends
    // when the user lets go, is emitted)
    const previewState = `({ strip: !!document.querySelector('.strip-preview .strip-player'), mini: !!document.querySelector('.mini-player'), h: innerHeight })`;
    mainWindow.setContentSize(380, 200);
    await waitFor(previewState, v => v && v.mini && v.h === 200);
    mainWindow.setContentSize(380, 150);
    const pv = await waitFor(previewState, v => v && v.strip && v.h === 150);
    check(mainWindow.getContentSize()[1] === 150 && pv.strip && !pv.mini, `the mini player can be made shorter than its minimum, and then shows the strip in its place (${JSON.stringify(pv)}, ${mainWindow.getContentSize()})`);
    mainWindow.setContentSize(380, 200);
    await waitFor(previewState, v => v && v.mini && !v.strip);
    mainWindow.emit('resized');
    await sleep(600);
    check(!getStripWindow() && mainWindow.isVisible(), `dragged back up before letting go, it stays the mini player (strip ${!!getStripWindow()})`);
    mainWindow.setContentSize(380, 150);
    await waitFor(previewState, v => v && v.strip);
    const atB = mainWindow.getBounds();
    const expectedAt = stripBoundsAt(screen.getDisplayMatching(atB), atB).bounds;
    mainWindow.emit('resized');
    await waitUntil(() => stripWin()?.isVisible() && !mainWindow.isVisible());
    await waitT(`!!document.querySelector('.strip-player')`, v => v === true); // its page is ready for Escape
    stripWin()?.focus();
    check(JSON.stringify(stripWin()?.getBounds()) === JSON.stringify(expectedAt) && !mainWindow.isVisible(),
      `let go that short, it becomes Strip mode right where the window was (${JSON.stringify(stripWin()?.getBounds())} vs ${JSON.stringify(expectedAt)}, window at ${JSON.stringify(atB)})`);
    for (let i = 0; i < 3 && getStripWindow(); i++) {
      input({ type: 'keyDown', keyCode: 'Escape' });
      input({ type: 'keyUp', keyCode: 'Escape' });
      await waitUntil(() => !getStripWindow() && mainWindow.isVisible(), 2000);
    }
    const backMini = await waitFor(previewState, v => v && v.mini && v.h === 180);
    const mb = mainWindow.getBounds();
    check(backMini && backMini.mini && !backMini.strip && JSON.stringify(mainWindow.getContentSize()) === '[380,180]' && mb.x === atB.x && mb.y === atB.y,
      `leaving that strip brings back the mini player, at its minimum, where it was (${JSON.stringify(backMini)}, ${mainWindow.getContentSize()}, at ${mb.x},${mb.y} vs ${atB.x},${atB.y}; strip ${!!getStripWindow()}, main ${mainWindow.isVisible()})`);

    // quitting while in a strip that was shrunk from the mini player: the size remembered for the
    // next launch is the mini player's, never the shrunk one (it reopened as a lifeless 120px
    // strip preview that could not be dragged or resized)
    mainWindow.setContentSize(380, 130);
    await waitFor(previewState, v => v && v.strip);
    mainWindow.emit('resized');
    await waitUntil(() => stripWin()?.isVisible() && !mainWindow.isVisible());
    const stripBeforeQuit = !!getStripWindow();
    prepareMainForQuit(); // what the main window's close handler runs when the app quits
    await sleep(300);
    check(stripBeforeQuit && readSession().stripOpen === true, `quitting with the strip open remembers it, so the next launch reopens the strip (open ${stripBeforeQuit}, saved ${readSession().stripOpen})`);
    let savedState = null;
    try { savedState = JSON.parse(await fs.readFile(path.join(app.getPath('userData'), 'window-state.json'), 'utf8')); } catch { /* checked below */ }
    check(!getStripWindow() && mainWindow.getContentSize()[1] >= 180 && savedState && savedState.height >= 180,
      `quitting from a strip shrunk out of the mini player remembers the mini player's size, not the shrunk one (window ${mainWindow.getContentSize()}, saved ${savedState && savedState.width}x${savedState && savedState.height}, strip ${!!getStripWindow()})`);

    await execS(`document.querySelector('audio').loop = false`);
    warp(cursorAtStart.x, cursorAtStart.y);
    mainWindow.setContentSize(1000, 700);
    await sleep(500);
    await fs.rm(stripFile, { force: true });
  } catch (e) {
    failures.push(`strip error: ${e.stack || e}`);
  }

  if (wants('listrows')) try {
    const lrFiles = [1, 2, 3].map(i => path.join(app.getPath('userData'), `smoke-listrows-${i}.mp3`));
    for (const f of lrFiles) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    const lrOriginalBounds = mainWindow.getBounds();
    const execL = (c) => mainWindow.webContents.executeJavaScript(c, true);
    mainWindow.setContentSize(1000, 700);
    await sleep(500);
    const mk = (i) => `{ title: 'Row Song ${i}', artist: 'Row Artist', album: 'Album', albumArtist: '', year: 2004, duration: 20, genre: '', thumb: null, lyrics: null,
      trackNumber: '', trackTotal: '', discNumber: '', discTotal: '', composer: '', comment: '', bpm: '', bitrate: 320, codecProfile: null,
      dateAdded: ${i}, playCount: 0, lastPlayed: null, filePath: ${JSON.stringify(lrFiles[i - 1])} }`;
    await execL(`window.__sonusTest.setLibrary([${mk(1)}, ${mk(2)}, ${mk(3)}]); window.__sonusTest.setView('library'); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 3);

    const footer = await waitFor(`(document.querySelector('.track-list-footer') || {}).textContent`, v => !!v);
    check(footer === '3 songs · 1 min', `the list ends with a summary line (${footer})`);
    const footerGap = await execL(`(() => { const rows = document.querySelectorAll('.track-list .track-row'); const last = rows[rows.length - 1].getBoundingClientRect(); const f = document.querySelector('.track-list-footer').getBoundingClientRect(); return Math.round(f.top - last.bottom); })()`);
    check(footerGap >= 0 && footerGap <= 3, `the summary sits right under the last row, not stranded below the player's clearance (${footerGap}px gap)`);

    const blueScan = `(() => { const blue = '10, 132, 255'; const bad = [];
      document.querySelectorAll('.track-list *, .track-list-header *').forEach(el => { const s = getComputedStyle(el);
        [s.color, s.backgroundColor, s.boxShadow, s.borderTopColor, s.outlineColor, s.fill, s.stroke].forEach(v => { if (v && v.includes(blue)) bad.push((el.className && el.className.baseVal === undefined ? el.className : el.tagName) + ': ' + v); }); });
      return bad.slice(0, 5); })()`;

    // selected row: white ring, no blue
    await execL(`document.querySelectorAll('.track-list .track-row')[0].click(); 0`);
    const sel = await waitFor(`(() => { const r = document.querySelector('.track-list .track-row.selected'); if (!r) return null; const s = getComputedStyle(r); return { shadow: s.boxShadow, bg: s.backgroundColor }; })()`, v => !!v && v.shadow.includes('255, 255, 255') && v.bg.replace(/\s/g, '').startsWith('rgba(255,255,255,0.18'));   // the fill and ring fade in over 0.15s: wait for the settled value
    check(sel && sel.shadow.includes('255, 255, 255') && !sel.shadow.includes('10, 132, 255'), `a selected row has a white ring, not a blue one (${sel && sel.shadow})`);
    check(sel && sel.bg.replace(/\s/g, '').startsWith('rgba(255,255,255,0.18'), `and a stronger white fill (${sel && sel.bg})`);

    // playing row: bars in the leading column, no stripe, no blue
    await execL(`document.querySelectorAll('.track-list .track-row')[1].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    await waitFor(`(() => { const a = document.querySelector('audio'); if (a) a.loop = true; return !!a && !a.paused; })()`, v => v === true);
    const playing = await waitFor(`(() => { const r = document.querySelector('.track-list .track-row.active'); if (!r) return null;
      const eq = r.querySelector('.row-eq'); const rows = Array.from(document.querySelectorAll('.track-list .track-row'));
      return { bars: r.querySelectorAll('.row-eq i').length, anim: eq && getComputedStyle(eq.querySelector('i')).animationName, paused: !!eq && eq.classList.contains('row-eq--paused'),
        shadow: getComputedStyle(r).boxShadow, numberHidden: !/^\\s*2\\s*$/.test(r.querySelector('div').textContent || ''), others: rows.filter(x => x !== r).every(x => !x.querySelector('.row-eq')),
        leadText: rows.map(x => x.children[0].textContent.trim()) }; })()`, v => v && v.bars === 3);
    check(playing && playing.bars === 3 && playing.anim === 'row-eq-bounce' && !playing.paused, `the playing row shows three dancing bars (${JSON.stringify(playing)})`);
    check(playing && playing.shadow === 'none', `and no stripe (${playing && playing.shadow})`);
    check(playing && playing.others === true && playing.leadText[0] === '1' && playing.leadText[2] === '3', `the other rows keep their numbers (${JSON.stringify(playing && playing.leadText)})`);
    await execL(`(() => { const a = document.querySelector('audio'); if (a) a.pause(); })()`);
    const stilled = await waitFor(`(() => { const eq = document.querySelector('.track-list .track-row.active .row-eq'); return eq && { paused: eq.classList.contains('row-eq--paused'), anim: getComputedStyle(eq.querySelector('i')).animationName }; })()`, v => v && v.paused);
    check(stilled && stilled.paused && stilled.anim === 'none', `the bars stand still while paused (${JSON.stringify(stilled)})`);

    check((await execL(blueScan)).length === 0, `no blue anywhere in the list or its header, in any state (${JSON.stringify(await execL(blueScan))})`);

    // the drag handle: invisible at rest, there on a real hover
    const handleOpacity = () => execL(`getComputedStyle(document.querySelectorAll('.track-list .track-row')[2].querySelector('.track-row-handle')).opacity`);
    const hasHandle = await execL(`!!document.querySelectorAll('.track-list .track-row')[2].querySelector('.track-row-handle')`);
    check(hasHandle === true, 'in manual order every row has a drag handle');
    if (hasHandle) {
      check(await handleOpacity() === '0', `the handle is invisible at rest (${await handleOpacity()})`);
      const pt = await execL(`(() => { const r = document.querySelectorAll('.track-list .track-row')[2].getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y });
      const shown = await waitFor(`getComputedStyle(document.querySelectorAll('.track-list .track-row')[2].querySelector('.track-row-handle')).opacity`, v => v === '1');
      check(shown === '1', `and visible while the pointer is over the row (${shown})`);
      mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
      const gone = await waitFor(`getComputedStyle(document.querySelectorAll('.track-list .track-row')[2].querySelector('.track-row-handle')).opacity`, v => v === '0');
      check(gone === '0', `then gone again (${gone})`);
    }

    await execL(`(() => { const a = document.querySelector('audio'); if (a) { a.loop = false; a.pause(); } window.__sonusTest.setLibrary([]); })()`);
    mainWindow.setBounds(lrOriginalBounds);
    await sleep(300);
    for (const f of lrFiles) await fs.rm(f, { force: true });
  } catch (err) {
    failures.push(`list rows error: ${err.stack || err}`);
  }

  // ── Chill mode: a song ending must not bring the controls back ───────────
  // The chrome is hidden after a quiet spell while PLAYING. When a track ends, the
  // <audio> reports "paused" for a moment before the next one plays, and the hook
  // both showed the chrome for that gap and re-armed its 3.5s timer on every playing
  // change, so the controls reappeared for several seconds at every song change with
  // nobody touching anything. Real files: see the focus note.
  if (wants('chillend')) try {
    const ceFiles = [1, 2].map(i => path.join(app.getPath('userData'), `smoke-chillend-${i}.mp3`));
    for (const f of ceFiles) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    const ceOriginalBounds = mainWindow.getBounds();
    const execE = (c) => mainWindow.webContents.executeJavaScript(c, true);
    mainWindow.setContentSize(1000, 700);
    await sleep(500);
    const mk = (i) => `{ title: 'End Song ${i}', artist: 'End Artist', album: 'Album', albumArtist: '', year: 2005, duration: 20, genre: '', thumb: null, lyrics: null,
      trackNumber: '', trackTotal: '', discNumber: '', discTotal: '', composer: '', comment: '', bpm: '', bitrate: 320, codecProfile: null,
      dateAdded: ${i}, playCount: 0, lastPlayed: null, filePath: ${JSON.stringify(ceFiles[i - 1])} }`;
    await execE(`window.__sonusTest.setLibrary([${mk(1)}, ${mk(2)}]); window.__sonusTest.setView('library'); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 2);
    await execE(`document.querySelectorAll('.track-list .track-row')[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    await waitFor(`(() => { const a = document.querySelector('audio'); return !!a && !a.paused && a.src.includes('smoke-chillend-1'); })()`, v => v === true);
    // repeat off, no shuffle: the second song follows the first. Not looping: it has to END.
    await execE(`(() => { const a = document.querySelector('audio'); a.loop = false; })()`);
    await execE(`window.__sonusTest.setView('now_playing'); window.__sonusTest.setChillMode(true); 0`);
    await waitFor(`!!document.querySelector('.chill-scene')`, v => v === true);
    const chromeOpacity = `(() => { const op = (s) => { const e = document.querySelector(s); return e ? Number(getComputedStyle(e).opacity) : -1; };
      return Math.max(op('.chill-bar'), op('.nav-pill'), op('.chill-exit-btn'), op('.chill-scene-btn')); })()`;
    const faded = await waitFor(chromeOpacity, v => v === 0, { timeout: 12000 });
    check(faded === 0, `the chrome fades out while the song plays (max opacity ${faded})`);
    for (let i = 0; i < 40 && mainWindow.__sonusButtonsVisible !== false; i++) await sleep(150);
    check(mainWindow.__sonusButtonsVisible === false, 'and the traffic lights are hidden');

    // jump to just before the end and watch what happens through the change to song 2 and 4.6s beyond
    await execE(`(() => { const a = document.querySelector('audio'); a.currentTime = Math.max(0, a.duration - 0.8); })()`);
    let seenMax = 0, lightsSeen = false, secondPlayingAt = null;
    const watchUntil = Date.now() + 40000;
    while (Date.now() < watchUntil) {
      seenMax = Math.max(seenMax, await execE(chromeOpacity));
      if (mainWindow.__sonusButtonsVisible) lightsSeen = true;
      if (secondPlayingAt === null) {
        const on2 = await execE(`(() => { const a = document.querySelector('audio'); return !!a && !a.paused && a.src.includes('smoke-chillend-2'); })()`);
        if (on2) secondPlayingAt = Date.now();
      } else if (Date.now() - secondPlayingAt > 4600) break;
      await new Promise(r => setTimeout(r, 60));
    }
    check(secondPlayingAt !== null, 'the next song really started when the first ended');
    check(seenMax === 0, `the chrome stays hidden through the song change and the ${'4.6'}s after it (highest opacity seen ${seenMax})`);
    check(lightsSeen === false, 'and the traffic lights never come back');

    // when playback genuinely STOPS (the last song ends, nothing follows) the controls do come back
    await execE(`(() => { const a = document.querySelector('audio'); a.currentTime = Math.max(0, a.duration - 0.8); })()`);
    const stopped = await waitFor(`(() => { const a = document.querySelector('audio'); return !!a && a.paused; })()`, v => v === true, { timeout: 15000 });
    const back = await waitFor(chromeOpacity, v => v === 1, { timeout: 8000 });
    check(stopped === true && back === 1, `when the last song ends and playback really stops, the controls come back (paused ${stopped}, opacity ${back})`);

    await execE(`window.__sonusTest.setChillMode(false); window.__sonusTest.setView('library'); window.__sonusTest.setLibrary([]); 0`);
    mainWindow.setBounds(ceOriginalBounds);
    await sleep(300);
    for (const f of ceFiles) await fs.rm(f, { force: true });
  } catch (err) {
    failures.push(`chill song-end error: ${err.stack || err}`);
  }

  // ── Chill mode: entering and switching scenes never shows anything half-loaded ──
  // Samples the DOM every ~40ms through a cold entry and cold switches. A "stage" (a scene's
  // drawing box) is VISIBLE when its own opacity times every ancestor's is > 2%; it is READY
  // when its photo is decoded and, for an animated scene, its first frame is drawn (or WebGL
  // is unavailable and the still photo is the scene). Visible-but-not-ready is the bug: a
  // brown box, then the photo popping in, then the animation starting. Written against
  // structure that exists both before and after the layered switching (every .chill-stage),
  // so it can be run against the old behaviour to prove it fails there.
  if (wants('chillswitch')) try {
    const csFile = path.join(app.getPath('userData'), 'smoke-chillswitch.mp3');
    await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), csFile);
    const csOriginalBounds = mainWindow.getBounds();
    const execW = (c) => mainWindow.webContents.executeJavaScript(c, true);
    mainWindow.setContentSize(1000, 700);
    await sleep(500);
    await execW(`window.__sonusTest.setLibrary([{ title: 'Switch Song', artist: 'Switch Artist', album: 'Album', albumArtist: '', year: 2006, duration: 20, genre: '', thumb: null, lyrics: null,
      trackNumber: '', trackTotal: '', discNumber: '', discTotal: '', composer: '', comment: '', bpm: '', bitrate: 320, codecProfile: null,
      dateAdded: 1, playCount: 0, lastPlayed: null, filePath: ${JSON.stringify(csFile)} }]); window.__sonusTest.setView('library'); window.__sonusTest.setChillScene('turntable'); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 1);
    await execW(`document.querySelector('.track-list .track-row').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    await waitFor(`(() => { const a = document.querySelector('audio'); if (a) a.loop = true; return !!a && !a.paused; })()`, v => v === true);

    const probe = `(() => {
      const eff = (el) => { let o = 1; for (let e = el; e && e !== document.body; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };
      const root = document.querySelector('.chill-scene');
      if (!root) return null;
      const stages = [...root.querySelectorAll('.chill-stage')].map((st) => {
        const photo = st.querySelector('.chill-photo'); const cv = st.querySelector('.chill-living');
        const photoOk = !!photo && photo.complete && photo.naturalWidth > 0;
        const liveOk = !cv || cv.dataset.live === 'true' || cv.dataset.gl === 'fallback';
        return { kind: st.querySelector('.chill-disc') ? 'turntable' : st.querySelector('[data-chill-laptop]') ? 'room' : 'beach', vis: eff(st), ready: photoOk && liveOk };
      });
      const layerOps = [...root.querySelectorAll('.chill-layer')].map((l) => Number(getComputedStyle(l).opacity));
      const btn = document.querySelector('.chill-scene-btn');
      return { rootOp: Number(getComputedStyle(root).opacity), stages, layerOps, state: root.dataset.chillState || null, scene: root.dataset.scene,
        spinning: btn ? btn.dataset.loading === 'true' : null, bar: document.querySelector('.chill-bar')?.__csId || null };
    })()`;
    const watch = async (until, ms) => {
      const seen = { violations: [], dips: 0, states: new Set(), spinWhileLoading: 0, loadingSamples: 0, noSpinAfter: false, maxStages: 0, samples: 0 };
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const s = await execW(probe);
        if (s) {
          seen.samples += 1;
          if (s.state) seen.states.add(s.state);
          seen.maxStages = Math.max(seen.maxStages, s.stages.length);
          for (const st of s.stages) if (st.vis > 0.02 && !st.ready) seen.violations.push(`${st.kind} visible at ${st.vis.toFixed(2)} before it was ready`);
          // a crossfade must never dip: while the scene is fully shown, some layer is fully opaque
          if (s.layerOps.length && s.rootOp > 0.99 && Math.max(...s.layerOps) < 0.99) seen.dips += 1;
          if (s.state === 'loading' && s.spinning !== null) { seen.loadingSamples += 1; if (s.spinning) seen.spinWhileLoading += 1; }
          if (until(s)) return { seen, last: s };
        }
        await new Promise(r => setTimeout(r, 40));
      }
      return { seen, last: await execW(probe) };
    };

    // Make every image take 700ms to be reported ready (test-mode only: chillPreload.js), so the
    // loading window is long enough to be observed instead of lasting a few frames.
    await execW(`window.__sonusChillLoadDelayMs = 700; 0`);

    // ── entering Chill mode, with every image slow to load ──
    await execW(`window.__sonusTest.setView('now_playing'); window.__sonusTest.setChillMode(true); 0`);
    const entry = await watch(s => s.rootOp > 0.99 && s.stages.length === 1 && s.stages[0].ready && s.stages[0].vis > 0.99, 15000);
    check(entry.seen.violations.length === 0, `entering Chill mode never shows the scene before it is ready (${entry.seen.violations.slice(0, 2).join('; ') || 'none'}; ${entry.seen.samples} samples)`);
    check(entry.last && entry.last.rootOp > 0.99 && entry.last.stages[0]?.ready, 'and the scene is fully shown and ready once it fades in');
    check(entry.seen.states.has('loading'), `the first scene really did load before it was shown (states seen: ${[...entry.seen.states].join(', ')})`);
    await execW(`document.querySelector('.chill-bar').__csId = 'same-bar'; 0`);

    // ── switching to a scene that has never been loaded ──
    for (const target of ['beach', 'room']) {
      await execW(`window.__sonusTest.setChillScene(${JSON.stringify(target)}); 0`);
      const sw = await watch(s => s.scene === target && s.state === 'ready' && s.stages.length === 1 && s.rootOp > 0.99, 20000);
      check(sw.seen.violations.length === 0, `switching to the ${target} scene never shows it before it is ready (${sw.seen.violations.slice(0, 2).join('; ') || 'none'})`);
      check(sw.last && sw.last.scene === target && sw.last.state === 'ready' && sw.last.stages.length === 1, `...and ends with exactly that one scene on screen (${JSON.stringify(sw.last && { scene: sw.last.scene, state: sw.last.state, stages: sw.last.stages.length })})`);
      check(sw.seen.dips === 0, `the crossfade to ${target} never dips (${sw.seen.dips} samples with no fully opaque layer)`);
      check(sw.seen.maxStages <= 2, `at most two scenes exist at once (${sw.seen.maxStages})`);
      check(sw.seen.states.has('loading') && sw.seen.states.has('fading'), `the switch went through loading, then a fade (states seen: ${[...sw.seen.states].join(', ')})`);
      check(sw.seen.loadingSamples > 0 && sw.seen.spinWhileLoading >= sw.seen.loadingSamples - 2, `the scene button spins while ${target} loads, give or take the sample or two it lags the state by (${sw.seen.spinWhileLoading}/${sw.seen.loadingSamples} loading samples)`);
      check(sw.last && sw.last.spinning === false, 'and stops spinning once it is shown');
    }
    check(await execW(`document.querySelector('.chill-bar').__csId`) === 'same-bar', 'the bar is the same element after switching (it never blinked)');

    // ── two quick picks: the last one wins, and the abandoned one is never shown ──
    await execW(`window.__sonusTest.setChillScene('turntable'); window.__sonusTest.setChillScene('beach'); 0`);
    const quick = await watch(s => s.scene === 'beach' && s.state === 'ready' && s.stages.length === 1, 20000);
    check(quick.last && quick.last.scene === 'beach' && quick.last.stages.length === 1 && quick.seen.violations.length === 0,
      `picking twice in a row ends on the last choice, with nothing half-loaded shown (${quick.last && quick.last.scene}, ${quick.seen.violations.length} violations)`);

    await execW(`window.__sonusTest.setChillScene('turntable'); 0`);
    await watch(s => s.scene === 'turntable' && s.state === 'ready' && s.stages.length === 1, 15000);
    await execW(`delete window.__sonusChillLoadDelayMs; 0`);
    await execW(`window.__sonusTest.setChillMode(false); window.__sonusTest.setView('library'); (() => { const a = document.querySelector('audio'); if (a) { a.loop = false; a.pause(); } })(); window.__sonusTest.setLibrary([]); 0`);
    mainWindow.setBounds(csOriginalBounds);
    await sleep(300);
    await fs.rm(csFile, { force: true });
  } catch (err) {
    failures.push(`chill switch error: ${err.stack || err}`);
  }

  // ── Tag write round-trip over real IPC (MP3 path + index/thumb sync) ──────
  if (wants('tagwrite')) try {
    const fixture = path.join(__dirname, '..', 'test-fixture.mp3');
    const tmpCopy = path.join(app.getPath('userData'), 'smoke-writetag.mp3');
    await fs.copyFile(fixture, tmpCopy);
    await parseFilePaths([tmpCopy]); // seed index entry (writeTag sync needs it)

    const wtResult = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const out = {};
        const p = ${JSON.stringify(tmpCopy)};
        const res = await window.electronAPI.writeTag(p, {
          title: 'Smoke Title', artist: 'Smoke Artist', album: 'Smoke Album',
          albumArtist: '', year: '2024', genre: 'Test', trackNumber: '3', trackTotal: '9',
          discNumber: '', discTotal: '', composer: '', comment: 'smoke comment',
          bpm: '', lyrics: 'smoke lyrics line'
        });
        out.writeOk = res === true || res?.success === true;
        out.thumbAfterWrite = res?.thumb ?? null;
        const [reparsed] = await window.electronAPI.parseFiles([p]);
        out.title = reparsed?.title; out.artist = reparsed?.artist;
        out.year = reparsed?.year; out.lyrics = reparsed?.lyrics;
        out.trackNumber = reparsed?.trackNumber; out.trackTotal = reparsed?.trackTotal;
        out.fullArt = await window.electronAPI.readArtwork(p);
        const stats = await window.electronAPI.recordPlay(p);
        out.playCount = stats?.playCount;
        return out;
      })()
    `, true);

    check(wtResult.writeOk, 'writeTag succeeded');
    check(wtResult.title === 'Smoke Title' && wtResult.artist === 'Smoke Artist', `re-parse sees new tags (${wtResult.title} / ${wtResult.artist})`);
    check(String(wtResult.year) === '2024', `year round-trips (${wtResult.year})`);
    check(wtResult.lyrics === 'smoke lyrics line', 'lyrics round-trip');
    check(wtResult.trackNumber === '3' && wtResult.trackTotal === '9', `track n/of round-trips (${wtResult.trackNumber}/${wtResult.trackTotal})`);
    check(typeof wtResult.fullArt === 'string' && wtResult.fullArt.startsWith('data:image/'), 'readArtwork returns full-res data URL');
    check(wtResult.playCount === 1, `recordPlay over IPC (${wtResult.playCount})`);

    // Timed lyrics: pasted with their codes, shown without them, and still timed after an edit.
    const timed = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const p = ${JSON.stringify(tmpCopy)};
        const read = async () => (await window.electronAPI.parseFiles([p]))[0]?.lyrics;
        const a = await window.electronAPI.writeTag(p, { lyrics: '[00:01.00]first words\\n[00:02.00]second words' });
        const pasted = await read();
        const b = await window.electronAPI.writeTag(p, { lyrics: 'first words\\nsecond word' });
        return { ok: !!(a?.success && b?.success), pasted, edited: await read() };
      })()
    `, true);
    const lines = readLyrics(await mm.parseFile(tmpCopy)).lines;
    check(timed.ok && timed.pasted === 'first words\nsecond words' && timed.edited === 'first words\nsecond word', `timed lyrics show their words only (${JSON.stringify(timed)})`);
    check(JSON.stringify(lines) === '[{"time":1000,"text":"first words"},{"time":2000,"text":"second word"}]', `editing lyrics keeps their times (${JSON.stringify(lines)})`);
    await fs.rm(tmpCopy, { force: true });
  } catch (err) {
    failures.push(`writeTag round-trip error: ${err.stack || err}`);
  }

  // ── Dropping a folder expands into its nested tracks (fs:parseFiles) ──────
  if (wants('folder')) try {
    const fixture = path.join(__dirname, '..', 'test-fixture.mp3');
    const folderRoot = path.join(app.getPath('userData'), 'smoke-drop-folder');
    await fs.rm(folderRoot, { recursive: true, force: true });
    await fs.mkdir(path.join(folderRoot, 'Artist A', 'Album 1'), { recursive: true });
    await fs.mkdir(path.join(folderRoot, 'Artist B'), { recursive: true });
    await fs.copyFile(fixture, path.join(folderRoot, 'Artist A', 'Album 1', 'song1.mp3'));
    await fs.copyFile(fixture, path.join(folderRoot, 'Artist B', 'song2.mp3'));
    await fs.writeFile(path.join(folderRoot, '.DS_Store'), ''); // must be excluded

    const dropResult = await mainWindow.webContents.executeJavaScript(`
      window.electronAPI.parseFiles([${JSON.stringify(folderRoot)}]).then(tracks =>
        tracks.map(t => t.filePath.split('/').pop())
      )
    `, true);
    check(dropResult.length === 2, `dropped folder expands recursively into its nested tracks (got ${dropResult.length})`);
    check(dropResult.includes('song1.mp3') && dropResult.includes('song2.mp3'), `both nested-subfolder tracks found, .DS_Store excluded (${dropResult.join(', ')})`);

    await fs.rm(folderRoot, { recursive: true, force: true });
  } catch (err) {
    failures.push(`folder drop expansion error: ${err.stack || err}`);
  }

  // ── WAV + FLAC writer round-trips (real files generated on the fly) ───────
  if (wants('writers')) try {
    // Minimal valid WAV: RIFF/fmt/data, 0.2s of 16-bit mono silence @ 8kHz.
    const sampleCount = 1600;
    const dataSize = sampleCount * 2;
    const wav = Buffer.alloc(44 + dataSize);
    wav.write('RIFF', 0, 'ascii'); wav.writeUInt32LE(36 + dataSize, 4); wav.write('WAVE', 8, 'ascii');
    wav.write('fmt ', 12, 'ascii'); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
    wav.write('data', 36, 'ascii'); wav.writeUInt32LE(dataSize, 40);
    const wavPath = path.join(app.getPath('userData'), 'smoke.wav');
    await fs.writeFile(wavPath, wav);
    await parseFilePaths([wavPath]); // seed index

    const wavResult = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const p = ${JSON.stringify(wavPath)};
        const res = await window.electronAPI.writeTag(p, {
          title: 'Wav Title', artist: 'Wav Artist', album: 'Wav Album', albumArtist: '',
          year: '2023', genre: '', trackNumber: '', trackTotal: '', discNumber: '', discTotal: '',
          composer: '', comment: '', bpm: '', lyrics: 'wav lyrics'
        });
        const [t] = await window.electronAPI.parseFiles([p]);
        return { ok: res === true || res?.success === true, title: t?.title, artist: t?.artist, lyrics: t?.lyrics };
      })()
    `, true);
    check(wavResult.ok, 'WAV writeTag succeeded');
    check(wavResult.title === 'Wav Title' && wavResult.artist === 'Wav Artist', `WAV tags round-trip (${wavResult.title}/${wavResult.artist})`);
    check(wavResult.lyrics === 'wav lyrics', 'WAV lyrics round-trip');
    await fs.rm(wavPath, { force: true });

    // Hand-crafted minimal FLAC (fLaC marker + STREAMINFO only) — plus a
    // variant with a leading ID3v2 header, exercising the writer's strip path.
    const streamInfo = Buffer.alloc(34);
    streamInfo.writeUInt16BE(4608, 0);
    streamInfo.writeUInt16BE(4608, 2);
    streamInfo[10] = 8000 >> 12;
    streamInfo[11] = (8000 >> 4) & 0xFF;
    streamInfo[12] = ((8000 & 0xF) << 4);
    streamInfo[13] = (15 & 0xF) << 4;      // 16 bps, total-samples high nibble 0
    streamInfo.writeUInt32BE(1600, 14);    // total samples
    const flacBytes = Buffer.concat([Buffer.from('fLaC', 'ascii'), Buffer.from([0x80, 0x00, 0x00, 0x22]), streamInfo]);
    const id3Prefix = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]); // 'ID3' v2.3, size 0

    for (const [name, bytes] of [['plain', flacBytes], ['id3-prefixed', Buffer.concat([id3Prefix, flacBytes])]]) {
      const flacPath = path.join(app.getPath('userData'), `smoke-${name}.flac`);
      await fs.writeFile(flacPath, bytes);
      await parseFilePaths([flacPath]);
      const flacResult = await mainWindow.webContents.executeJavaScript(`
        (async () => {
          const p = ${JSON.stringify(flacPath)};
          const res = await window.electronAPI.writeTag(p, {
            title: 'Flac Title', artist: 'Flac Artist', album: 'Flac Album', albumArtist: 'AA',
            year: '2022', genre: 'G', trackNumber: '2', trackTotal: '8', discNumber: '', discTotal: '',
            composer: '', comment: '', bpm: '', lyrics: 'flac lyrics'
          });
          const [t] = await window.electronAPI.parseFiles([p]);
          return { ok: res === true || res?.success === true, title: t?.title, artist: t?.artist, year: t?.year, lyrics: t?.lyrics, albumArtist: t?.albumArtist };
        })()
      `, true);
      check(flacResult.ok, `FLAC writeTag succeeded (${name})`);
      check(flacResult.title === 'Flac Title' && flacResult.artist === 'Flac Artist', `FLAC tags round-trip (${name}: ${flacResult.title}/${flacResult.artist})`);
      check(String(flacResult.year) === '2022', `FLAC year round-trips (${name}: ${flacResult.year})`);
      check(flacResult.lyrics === 'flac lyrics', `FLAC lyrics round-trip (${name})`);
      check(flacResult.albumArtist === 'AA', `FLAC albumArtist round-trips (${name})`);
      // The writer must emit a clean file starting at fLaC (ID3 prefix dropped).
      const written = await fs.readFile(flacPath);
      check(written.slice(0, 4).toString('ascii') === 'fLaC', `saved FLAC starts with fLaC marker (${name})`);
      await fs.rm(flacPath, { force: true });
    }
  } catch (err) {
    failures.push(`WAV/FLAC round-trip error: ${err.stack || err}`);
  }

  // ── Background reindex: drop the index entry, reload, verify it heals ─────
  if (wants('reindex')) try {
    const fixture = path.join(__dirname, '..', 'test-fixture.mp3');
    await fs.writeFile(
      path.join(app.getPath('userData'), 'library.json'),
      JSON.stringify({ trackPaths: [fixture], currentTrackPath: null, currentTime: 0 })
    );
    getStore().removeEntries([fixture]); // simulate missing/stale index (migration)

    const loadResult = await mainWindow.webContents.executeJavaScript(
      `window.electronAPI.loadLibraryState()`, true
    );
    check(loadResult.tracks.length === 1, 'instant load returns a row for unindexed path');
    check(loadResult.tracks[0].pending === true, 'unindexed path served as placeholder');
    check(typeof loadResult.tracks[0].title === 'string' && loadResult.tracks[0].title.length > 0, 'placeholder has a display title');

    // background verify should re-parse and heal the index
    await new Promise(r => setTimeout(r, 2500));
    const healed = getStore().getEntry(fixture);
    check(!!healed && typeof healed.mtimeMs === 'number', 'background verify re-indexed the stale path');
    check(typeof healed?.dateAdded === 'number' && healed.dateAdded > 0, 'reindex set dateAdded (birthtime mode)');
  } catch (err) {
    failures.push(`reindex pipeline error: ${err.stack || err}`);
  }

  // ── Opening files: they play, and the library stays exactly as it was ─────
  // Cold-launch arbitration is exercised against loadLibraryState directly: in
  // a real cold launch the renderer isn't ready when the batch settles, which
  // is precisely what lets library:load win the batch. Smoke runs with a fully
  // loaded renderer, so driving it over IPC would test the warm path instead.
  // The warm path is covered separately, below, through the renderer.
  if (wants('fileopen')) try {
    const fixture = path.join(__dirname, '..', 'test-fixture.mp3');
    const udir = app.getPath('userData');
    // Real, parseable copies whose names sort differently from the order the
    // batch is handed to us in.
    const copyC = path.join(udir, 'open-c.mp3');
    const copyA = path.join(udir, 'open-a.mp3');
    const copyB = path.join(udir, 'open-b.mp3');
    const copyD = path.join(udir, 'open-d.mp3');
    const sessionFile = path.join(udir, 'open-session.mp3');
    for (const p of [copyC, copyA, copyB, copyD, sessionFile]) await fs.copyFile(fixture, p);
    const SERVICE_FLAG = 'service-action.flag';

    // A saved session that a file-open launch must beat, and a Services launch
    // must fall back to. Indexed up front so the restore path can be checked
    // for *real* metadata rather than placeholders (see below).
    await parseFilePaths([sessionFile]);
    // Re-seeded before every case that reads it: the renderer's own debounced
    // library:save overwrites library.json whenever its library changes, which
    // several cases below deliberately do. Writing it once up front leaves the
    // later cases racing that save.
    //
    // Re-seeding alone is still not enough. App.jsx debounces that save by
    // 500ms, so a mutation from the previous case can be sitting in flight and
    // land *after* the seed, clobbering it - the read then returns the wrong
    // library. It cost an intermittent "unreadable open falls back to the saved
    // session" failure under Rosetta. Waiting out the debounce window first
    // means the file we write is the last word.
    const SAVE_DEBOUNCE_MS = 500; // must match App.jsx's library:save debounce
    const seedSession = async () => {
      await sleep(SAVE_DEBOUNCE_MS + 250);
      await fs.writeFile(
        path.join(udir, 'library.json'),
        JSON.stringify({ trackPaths: [sessionFile], currentTrackPath: sessionFile, currentTime: 42 })
      );
    };
    await seedSession();

    // 1. Double-click cold launch: the saved library, and the opened file to play.
    const names = (list) => (list ?? []).map(t => path.basename(t.filePath)).join(',');
    seedOpenFileBatch([copyC]);
    const opened = await loadLibraryState();
    check(names(opened.tracks) === 'open-session.mp3', `a launch with a file keeps the saved library (${names(opened.tracks)})`);
    check(names(opened.opened) === 'open-c.mp3', `...and hands over the file to play (${names(opened.opened)})`);
    check(opened.failedOpenCount === 0, 'file-open launch reports no failures');

    // 2. Multi-file selection: sorted by file name.
    seedOpenFileBatch([copyC, copyA, copyB]);
    const multi = { tracks: (await loadLibraryState()).opened };
    check(names(multi.tracks) === 'open-a.mp3,open-b.mp3,open-c.mp3', `multi-file batch sorted by name (${names(multi.tracks)})`);

    // 3. A Services invocation is NOT a file-open launch: the saved session
    //    restores, paused at its position, and the batch is left for the flush.
    await seedSession();
    await fs.writeFile(path.join(udir, 'service-action.flag'), 'add-to-queue');
    seedOpenFileBatch([copyC]);
    const svc = await loadLibraryState();
    check(svc.tracks[0]?.filePath === sessionFile, 'Services launch restores the saved session');
    check(!svc.opened, 'Services launch plays nothing');
    check(svc.currentTime === 42, `Services launch keeps the saved position (${svc.currentTime})`);
    // The restore must come from the index, not be a placeholder. This is the
    // observable symptom of the store being read before it finished loading
    // (see ensureStoreLoaded in main.js): every path looks unknown, so the whole
    // library comes back pending and triggers a spurious full reindex.
    check(svc.tracks[0]?.pending !== true, 'session restore serves indexed metadata, not a placeholder');
    check(typeof svc.tracks[0]?.duration === 'number' && svc.tracks[0].duration > 0,
      `restored track carries real metadata (duration ${svc.tracks[0]?.duration})`);
    // That batch was deliberately left unconsumed, so loadLibraryState's
    // hand-back must now deliver it to the renderer as a service-add-to-queue -
    // a Services launch that queued nothing would be a silent dead end. (Also
    // has to land before the cases below, or it appends mid-test.)
    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.setLibrary([])`, true);
    await sleep(700);
    const afterService = await mainWindow.webContents.executeJavaScript(
      `window.__sonusTest.getLibrary().map(t => t.filePath)`, true
    );
    check(afterService.length === 1 && afterService[0] === copyC,
      `Services batch still delivered after the session load (${afterService.length})`);

    // 4. Unreadable files must never leave the user with an empty library.
    await seedSession();
    seedOpenFileBatch([path.join(udir, 'no-such-file.mp3')]);
    const failedOpen = await loadLibraryState();
    check(failedOpen.tracks[0]?.filePath === sessionFile, 'unreadable open falls back to the saved session');
    check(failedOpen.failedOpenCount === 1, `failure count reported (${failedOpen.failedOpenCount})`);
    check(!failedOpen.opened, 'failed open plays nothing');

    // 5. Warm double-click, through the renderer: the song plays and is shown, and the library
    //    does not change. What it doesn't have can be added from the song's menu.
    const execO = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const libFile = path.join(udir, 'open-lib.mp3');
    await fs.copyFile(fixture, libFile);
    const [libTrack] = await parseFilePaths([libFile]);
    const openWarm = (tracks, failedCount = 0) => mainWindow.webContents.send('open-external-file', { tracks, failedCount });
    const nowO = `(() => { const a = document.querySelector('audio'); const nm = (p) => decodeURIComponent(p).split('/').pop(); return {
      cur: a ? nm(a.src) : null, playing: !!a && !a.paused && a.currentTime > 0, view: window.__sonusTest.getView(),
      lib: window.__sonusTest.getLibrary().map(t => nm(t.filePath)).join(','),
      visitors: window.__sonusTest.getSession().visitors.map(nm).join(',') }; })()`;
    const only = (v, want) => Object.entries(want).every(([k, x]) => v?.[k] === x);
    const seeO = async (want, label) => { const v = await waitFor(nowO, x => only(x, want)); check(only(v, want), `${label} (${JSON.stringify(v)})`); };
    await execO(`window.__sonusTest.setLibrary([${JSON.stringify({ ...libTrack, artist: 'Artist 1' })}]); window.__sonusTest.openDetail({ type: 'artist', key: 'Artist 1' }); 0`);
    await sleep(300);
    openWarm(multi.tracks.slice(0, 2));
    await seeO({ cur: 'open-a.mp3', playing: true, view: 'now_playing', lib: 'open-lib.mp3', visitors: 'open-a.mp3,open-b.mp3' }, 'opened songs play and are shown, and the library is untouched');
    Menu.getApplicationMenu().getMenuItemById('controls-next').click();
    await seeO({ cur: 'open-b.mp3', playing: true, lib: 'open-lib.mp3' }, 'Next goes to the next opened song');
    // closed and opened again: that song comes back, paused, still not in the library
    await sleep(800); // (the library file's own 500ms save)
    await execO(`window.__beforeReload = true; 0`);
    mainWindow.webContents.reload();
    await waitFor(`!window.__beforeReload && !!window.__sonusTest && window.__sonusTest.getLibrary().length`, v => v === 1);
    await seeO({ cur: 'open-b.mp3', playing: false, view: 'now_playing', lib: 'open-lib.mp3', visitors: 'open-a.mp3,open-b.mp3' }, 'reopened, the opened song comes back paused, and the library is still the same');
    await execO(`(async () => { const s = (ms) => new Promise(r => setTimeout(r, ms));
      [...document.querySelectorAll('[aria-label="More"]')].find(b => b.offsetParent && b.getBoundingClientRect().width > 0)?.click(); await s(150);
      document.querySelector('[data-menu-add-to-library]')?.click(); return 0; })()`);
    await seeO({ cur: 'open-b.mp3', lib: 'open-lib.mp3,open-b.mp3', visitors: 'open-a.mp3' }, 'Add to Library adds the playing song');
    // the longest menu (a song that isn't in the library) still fits the shortest mini player: it scrolls
    await execO(`document.querySelector('audio').pause(); 0`);
    openWarm(multi.tracks);
    await seeO({ cur: 'open-a.mp3' }, 'three songs opened at once play from the first');
    mainWindow.setContentSize(380, 180);
    await waitFor(`!!document.querySelector('[data-mini-menu-btn]') && innerHeight === 180`, v => v === true);
    await execO(`document.querySelector('[data-mini-menu-btn]').click(); 0`);
    await sleep(200);
    const longMenu = await execO(`(() => { const m = document.querySelector('.track-dropdown'); if (!m) return null; const r = m.getBoundingClientRect(); return { n: m.querySelectorAll('.track-dropdown-item').length, top: r.top, bottom: r.bottom, h: innerHeight, scrolls: m.scrollHeight > m.clientHeight }; })()`);
    check(longMenu && longMenu.n === 7 && longMenu.top >= 0 && longMenu.bottom <= longMenu.h && longMenu.scrolls, `the longest song menu fits the shortest mini player (${JSON.stringify(longMenu)})`);
    mainWindow.setContentSize(1000, 700);
    await waitFor(`!document.querySelector('.mini-player')`, v => v === true);
    // a song the library has is simply played from it; what was visiting is done
    openWarm([libTrack]);
    await seeO({ cur: 'open-lib.mp3', playing: true, lib: 'open-lib.mp3,open-b.mp3', visitors: '' }, "opening a song the library has adds nothing");

    // a launch WITH a file, over a saved library: both, the file playing
    await sleep(800);
    seedOpenFileBatch([copyC]);
    await execO(`window.__beforeReload = true; 0`);
    mainWindow.webContents.reload();
    await waitFor(`!window.__beforeReload && !!window.__sonusTest && window.__sonusTest.getLibrary().length`, v => v === 2);
    await seeO({ cur: 'open-c.mp3', playing: true, view: 'now_playing', lib: 'open-lib.mp3,open-b.mp3', visitors: 'open-c.mp3' }, 'launched with a file, the library comes back and the file plays');

    // a heart, from the song's menu: kept in its own file
    const heart = async () => execO(`(async () => { const s = (ms) => new Promise(r => setTimeout(r, ms));
      [...document.querySelectorAll('[aria-label="More"]')].find(b => b.offsetParent && b.getBoundingClientRect().width > 0)?.click(); await s(150);
      const it = document.querySelector('[data-menu-favourite]'); const said = it?.textContent; it?.click(); await s(150); return said; })()`);
    // (saved a moment after it changed)
    const hearts = async (want) => { let v; for (let i = 0; i < 40; i++) { v = Object.keys(JSON.parse(await fs.readFile(path.join(udir, 'favourites.json'), 'utf8').catch(() => '{"songs":{}}')).songs).map(p => path.basename(p)).join(','); if (v === want) break; await sleep(50); } return v; };
    const h1 = await heart(); const f1 = await hearts('open-c.mp3');
    const h2 = await heart(); const f2 = await hearts('');
    check(h1 === 'Add to Favourites' && f1 === 'open-c.mp3' && h2 === 'Remove from Favourites' && f2 === '', `the menu hearts a song and takes it back (${JSON.stringify({ h1, f1, h2, f2 })})`);
    // half a song heard: a line of history
    await execO(`(() => { const a = document.querySelector('audio'); a.currentTime = a.duration * 0.6; return 0; })()`);
    await sleep(700);
    const heard = (await fs.readFile(path.join(udir, 'play-history.jsonl'), 'utf8').catch(() => '')).trim().split('\n').map(l => { try { return path.basename(JSON.parse(l).path); } catch { return null; } });
    check(heard.at(-1) === 'open-c.mp3', `a song heard past its middle is in the play history (${heard.at(-1)})`);

    // 6. Removing songs, and Edit > Undo.
    const remove = async (i) => execO(`(async () => { const s = (ms) => new Promise(r => setTimeout(r, ms));
      const row = document.querySelectorAll('.track-list .track-row')[${i}]; row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 })); await s(150);
      [...document.querySelectorAll('.track-dropdown-item')].find(x => x.textContent.startsWith('Remove from list'))?.click(); return 0; })()`);
    const editMenu = Menu.getApplicationMenu().items.find(i => i.label === 'Edit').submenu;
    const undo = () => editMenu.items.find(i => i.label === 'Undo').click(null, mainWindow);
    await execO(`window.__sonusTest.setLibrary(${JSON.stringify([libTrack, ...multi.tracks])}); window.__sonusTest.setView('library'); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 4);
    await remove(1);
    await seeO({ lib: 'open-lib.mp3,open-b.mp3,open-c.mp3' }, 'Remove from list removes the song');
    await remove(1);
    await seeO({ lib: 'open-lib.mp3,open-c.mp3' }, '...and another');
    undo();
    await seeO({ lib: 'open-lib.mp3,open-b.mp3,open-c.mp3' }, 'Undo puts the last one back');
    undo();
    await seeO({ lib: 'open-lib.mp3,open-a.mp3,open-b.mp3,open-c.mp3' }, '...then the one before it, in its place');

    // 7. A warm open where everything failed changes nothing.
    openWarm([], 2);
    await sleep(400);
    await seeO({ cur: 'open-c.mp3', lib: 'open-lib.mp3,open-a.mp3,open-b.mp3,open-c.mp3' }, 'a failed open leaves everything as it is');

    // 8. Services actions, delivered through the real flag → flush → renderer
    //    path. Start from a known 3-track library whose *first* track is the
    //    current one, so "play next" has an unambiguous insertion point.
    const threeSongs = async () => {
      await execO(`window.__sonusTest.setLibrary(${JSON.stringify(multi.tracks)}); 0`);
      openWarm(multi.tracks);
      await sleep(400);
    };

    const serviceCases = [
      { flag: SERVICE_FLAG, action: 'add-to-queue', file: copyD, expectIndex: 3, label: 'add-to-queue appends' },
      { flag: SERVICE_FLAG, action: 'play-next', file: copyD, expectIndex: 1, label: 'play-next inserts after the current track' },
      // The pre-2.0 bundle's flag must still mean add-to-queue: an old bundle
      // survives until the first packaged launch updates it, and falling
      // through to the file-open path would start playing it instead.
      { flag: 'service-add-to-queue.flag', action: '', file: copyD, expectIndex: 3, label: 'legacy flag still means add-to-queue' },
    ];

    for (const tc of serviceCases) {
      // Reset to the same 3-track baseline before each case.
      await threeSongs();
      await fs.writeFile(path.join(udir, tc.flag), tc.action);
      seedOpenFileBatch([tc.file]);
      await loadLibraryState();
      await sleep(700);
      const state = await mainWindow.webContents.executeJavaScript(
        `({ lib: window.__sonusTest.getLibrary().map(t => t.filePath), view: window.__sonusTest.getView() })`, true
      );
      check(state.lib.length === 4, `${tc.label}: one track added (${state.lib.length})`);
      check(state.lib[tc.expectIndex] === copyD, `${tc.label} (index ${state.lib.indexOf(copyD)})`);
      check(state.lib[0] === copyA, `${tc.label}: current track stays first`);
    }

    // 9. A Service handing over tracks already in the library is a no-op.
    await fs.writeFile(path.join(udir, SERVICE_FLAG), 'add-to-queue');
    seedOpenFileBatch([copyD]);
    await loadLibraryState();
    await sleep(700);
    const dupState = await mainWindow.webContents.executeJavaScript(
      `window.__sonusTest.getLibrary().length`, true
    );
    check(dupState === 4, `duplicate Services add is a no-op (${dupState})`);

    // 10. Unlike Add to Queue, Play Next on a track already in the library is
    // NOT a no-op — it's an explicit "play this specific file next" request,
    // so the track's row must move to right after the current one instead of
    // being silently dropped just because it isn't a new row. Regression
    // guard: this used to dedupe before deciding what to queue, so an
    // already-present track never reached forcedNextQueueRef at all.
    await threeSongs();
    await fs.writeFile(path.join(udir, SERVICE_FLAG), 'add-to-queue');
    seedOpenFileBatch([copyD]);
    await loadLibraryState();
    await sleep(700);
    await fs.writeFile(path.join(udir, SERVICE_FLAG), 'play-next');
    seedOpenFileBatch([copyD]);
    await loadLibraryState();
    await sleep(700);
    const movedState = await mainWindow.webContents.executeJavaScript(
      `window.__sonusTest.getLibrary().map(t => t.filePath)`, true
    );
    check(movedState.length === 4, `play-next on an existing track adds no duplicate row (${movedState.length})`);
    check(movedState[1] === copyD, `play-next moves an already-present track to right after the current one (index ${movedState.indexOf(copyD)})`);
    check(movedState[0] === copyA, 'play-next on an existing track leaves the current track in place');

    // 11. A FOLDER handed over by a Finder Service (right-click a folder > Sonus -
    // Add to Queue / Play Next / Play): it must arrive as the songs inside it, all
    // the way down, in natural order (track 2 before track 10), skipping what is
    // not music. Real files: a copy of the fixture each.
    const folderRoot = path.join(udir, 'smoke-folder-service');
    await fs.rm(folderRoot, { recursive: true, force: true });
    await fs.mkdir(path.join(folderRoot, 'Album', 'Disc 2'), { recursive: true });
    const folderFiles = ['Album/10 Tenth.mp3', 'Album/2 Second.mp3', 'Album/01 First.mp3', 'Album/Disc 2/01 Disc Two.mp3'];
    for (const rel of folderFiles) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), path.join(folderRoot, rel));
    await fs.writeFile(path.join(folderRoot, 'Album', 'cover.txt'), 'not music');
    await fs.writeFile(path.join(folderRoot, 'Album', '.DS_Store'), 'x');
    const inOrder = ['Album/01 First.mp3', 'Album/2 Second.mp3', 'Album/10 Tenth.mp3', 'Album/Disc 2/01 Disc Two.mp3'].map(r => path.join(folderRoot, r));
    const libOf = () => mainWindow.webContents.executeJavaScript(`window.__sonusTest.getLibrary().map(t => t.filePath)`, true);

    for (const [action, label, startIndex] of [['add-to-queue', 'Sonus - Add to Queue', 3], ['play-next', 'Sonus - Play Next', 1]]) {
      await threeSongs();
      await fs.writeFile(path.join(udir, SERVICE_FLAG), action);
      seedOpenFileBatch([folderRoot]);
      await loadLibraryState();
      const lib = await waitFor(`window.__sonusTest.getLibrary().map(t => t.filePath)`, v => Array.isArray(v) && v.length === 3 + inOrder.length);
      check(lib.length === 3 + inOrder.length, `${label} on a folder adds the 4 songs inside it, nested ones included, and nothing else (${lib.length - 3} added)`);
      check(JSON.stringify(lib.slice(startIndex, startIndex + inOrder.length)) === JSON.stringify(inOrder),
        `${label} on a folder queues them in natural order, track 2 before track 10 (${JSON.stringify(lib.slice(startIndex, startIndex + 4).map(p => path.relative(folderRoot, p)))})`);
      check(lib[0] === copyA, `${label} on a folder leaves the current track first`);
    }

    // Sonus - Play: no flag, a plain open - the folder's songs, in order.
    await fs.rm(path.join(udir, SERVICE_FLAG), { force: true });
    seedOpenFileBatch([folderRoot]);
    const playState = await loadLibraryState();
    check(JSON.stringify(playState.opened.map(t => t.filePath)) === JSON.stringify(inOrder),
      `Sonus - Play on a folder plays its songs in order (${playState.opened.length} tracks)`);

    // Files and a folder together keep the order they were given in (files by name, the folder in its slot).
    seedOpenFileBatch([folderRoot, copyD]);
    const mixedState = await loadLibraryState();
    check(mixedState.opened.length === 5 && mixedState.opened.some(t => t.filePath === copyD) && mixedState.opened.filter(t => t.filePath.startsWith(folderRoot)).length === 4,
      `a folder and a file selected together both arrive (${mixedState.opened.length} tracks)`);
    await fs.rm(folderRoot, { recursive: true, force: true });

    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.setView('library'); window.__sonusTest.setLibrary([]);`, true);
    await sleep(150);
  } catch (err) {
    failures.push(`file-open launch error: ${err.stack || err}`);
  }

  // ── Saving tags on the playing track keeps it playing from the same spot ──
  // The Tag Editor's Save rewrites the file in place while <audio> has it
  // open; App.jsx's onTagSaved handler forces a clean reload and restores
  // position. Exercises the real path: renderer → preload writeTag →
  // fs:writeTag → tag-editor:saved → onTagSaved. Regression guard for the
  // production path only: the bug this was written for (the reload living
  // inside a setCurrentTrack updater, which StrictMode double-invokes) shows
  // up under npm run dev, not in the built app this suite runs — see the
  // matching "fails silently" row in CLAUDE.md.
  if (wants('save-playing')) try {
    const fixture = path.join(__dirname, '..', 'test-fixture.mp3');
    const copy = path.join(app.getPath('userData'), 'save-while-playing.mp3');
    // A realistic size, not the 320KB fixture: a small file is fully buffered
    // before the save, so an in-place rewrite can't disturb it and the case
    // passes vacuously. Repeat the fixture's MPEG frames (self-delimiting)
    // after its ID3v2 tag to get ~5MB / ~5 minutes that Chromium streams in
    // ranges while it's being rewritten underneath.
    const fixtureBytes = await fs.readFile(fixture);
    let audioStart = 0;
    if (fixtureBytes.toString('latin1', 0, 3) === 'ID3') {
      const s = (fixtureBytes[6] << 21) | (fixtureBytes[7] << 14) | (fixtureBytes[8] << 7) | fixtureBytes[9];
      audioStart = 10 + s;
    }
    const frames = fixtureBytes.subarray(audioStart);
    await fs.writeFile(copy, Buffer.concat([fixtureBytes.subarray(0, audioStart), ...Array(15).fill(frames)]));
    const coverB64 = 'data:image/jpeg;base64,' + (await fs.readFile(path.join(__dirname, '..', 'scripts', 'fixture-cover.jpg'))).toString('base64');
    const [track] = await parseFilePaths([copy]); // also seeds the index entry writeTag's sync needs
    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.setLibrary([${JSON.stringify(track)}]); 0`, true); // (an opened song joins no library by itself)
    mainWindow.webContents.send('open-external-file', { tracks: [track], failedCount: 0 });
    await sleep(900);
    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.setView('library'); 0`, true);

    const before = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const a = document.querySelector('audio');
        if (!a) return { noAudio: true };
        for (let i = 0; i < 200 && a.readyState < 1; i++) await sleep(50);
        // Muted playback sidesteps Chromium's no-gesture autoplay block, so
        // wasPlaying is genuinely true when the save lands.
        a.muted = true;
        let playErr = null;
        try { await a.play(); } catch (e) { playErr = String(e); }
        a.currentTime = 5;
        for (let i = 0; i < 60 && a.currentTime < 4; i++) await sleep(50);
        const t0 = a.currentTime;
        await sleep(600);
        const advanced = a.currentTime - t0;
        // The time passing must not re-render the app (src/playbackClock.js), while the bar's clock
        // still moves. Other things settle after a song opens (its colours, its cover): up to six
        // windows, and one quiet one is enough. With the time in App state none ever is.
        const clock = { renders: null, moved: 0 };
        for (let i = 0; i < 6 && !(clock.renders === 0 && clock.moved > 0.5); i++) {
          const bar = () => Number(document.querySelector('.player-pill .chill-seek-row input')?.value ?? NaN);
          const from = bar();
          window.__sonusRenders = { app: 0 };
          await sleep(1500);
          clock.renders = window.__sonusRenders.app;
          clock.moved = bar() - from;
        }
        delete window.__sonusRenders;
        window.__saveDiag = { error: 0, pause: 0, emptied: 0, loadedmetadata: 0, errCode: null };
        a.addEventListener('error', () => { window.__saveDiag.error++; window.__saveDiag.errCode = a.error?.code ?? null; });
        a.addEventListener('pause', () => window.__saveDiag.pause++);
        a.addEventListener('emptied', () => window.__saveDiag.emptied++);
        a.addEventListener('loadedmetadata', () => window.__saveDiag.loadedmetadata++);
        const snap = { paused: a.paused, currentTime: a.currentTime, advanced, playErr, clock,
          activeTitle: document.querySelector('.track-row.active')?.textContent ?? null };
        const res = await window.electronAPI.writeTag(${JSON.stringify(copy)}, { title: 'Saved While Playing', picture: ${JSON.stringify(coverB64)} });
        return { ...snap, writeOk: !!res?.success };
      })()
    `, true);

    const after = await waitFor(
      `(() => {
        const a = document.querySelector('audio');
        const lib = window.__sonusTest.getLibrary();
        return {
          paused: a ? a.paused : null, currentTime: a ? a.currentTime : null,
          errCode: a?.error?.code ?? null, diag: window.__saveDiag,
          titleUpdated: lib.some(t => t.title === 'Saved While Playing'),
          activeTitle: document.querySelector('.track-row.active')?.textContent ?? null,
        };
      })()`,
      (s) => s && s.titleUpdated && s.paused === false && s.currentTime >= 4,
      { timeout: 5000 },
    );
    check(before.clock?.renders === 0 && before.clock?.moved > 0.5, `while a song plays its clock moves and the app does not re-render (${JSON.stringify(before.clock)})`);
    check(before.writeOk, 'save-while-playing: writeTag succeeded');
    check(!before.noAudio && before.playErr === null && before.paused === false && before.advanced > 0.3,
      `save-while-playing: track was genuinely playing before the save (paused ${before.paused}, advanced ${before.advanced?.toFixed(2)}s, playErr ${before.playErr})`);
    check(after.titleUpdated, 'save-while-playing: tag-editor:saved reached the renderer');
    check(after.diag?.error === 0, `save-while-playing: no media error during the in-place rewrite (errors ${after.diag?.error}, code ${after.diag?.errCode})`);
    check(after.paused === false, `save-while-playing: still playing after the save (paused ${after.paused})`);
    check(after.currentTime >= 4 && after.currentTime <= 12, `save-while-playing: resumed near the same spot, not rewound (${after.currentTime?.toFixed(2)}s)`);
    check(typeof after.activeTitle === 'string' && after.activeTitle.includes('Saved While Playing'),
      `save-while-playing: same track still current (active row: ${JSON.stringify(after.activeTitle)})`);

    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.setLibrary([])`, true);
    await sleep(150);
  } catch (err) {
    failures.push(`save-while-playing error: ${err.stack || err}`);
  }

  // ── Re-opening the already-loaded file restarts it ───────────────────────
  // Regression guard for a real bug: <audio>'s src is derived from the track's
  // path, so re-opening the file that is already loaded produces an IDENTICAL
  // src. React then makes no DOM change, autoPlay never re-fires, and the
  // element just sits where it was — paused, mid-track. The suite previously
  // only ever opened *different* files, which is why this went unnoticed.
  //
  // Asserts currentTime rewinding to 0, deliberately not "is audible": Chromium
  // blocks unmuted autoplay without a user gesture, so asserting real playback
  // would be flaky for reasons unrelated to this bug.
  if (wants('reopen')) try {
    const fixture = path.join(__dirname, '..', 'test-fixture.mp3');
    const [track] = await parseFilePaths([fixture]);

    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.setLibrary([${JSON.stringify(track)}]); 0`, true); // (an opened song joins no library by itself)
    mainWindow.webContents.send('open-external-file', { tracks: [track], failedCount: 0 });
    await sleep(900);
    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.setView('library'); 0`, true);

    const before = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const a = document.querySelector('audio');
        if (!a) return { noAudio: true };
        // Decoding a 13MB MP3 far enough to expose a seekable duration takes
        // longer on slower hardware; the old flat 2s cap expired first under
        // Rosetta and reported readyState 0. Poll for the real condition.
        for (let i = 0; i < 200 && a.readyState < 1; i++) await sleep(50);
        a.pause();
        a.currentTime = 5;
        // currentTime is applied asynchronously - wait for the seek to take
        // rather than assuming 200ms is always enough.
        for (let i = 0; i < 60 && a.currentTime < 4; i++) await sleep(50);
        return { src: a.src, currentTime: a.currentTime, paused: a.paused, readyState: a.readyState };
      })()
    `, true);

    // The reported action: double-click the same file again in Finder.
    mainWindow.webContents.send('open-external-file', { tracks: [track], failedCount: 0 });

    // The rewind is the behaviour under test, so poll for it rather than
    // sampling once after a fixed 900ms and hoping the restart already ran.
    const after = await waitFor(
      `(() => {
        const a = document.querySelector('audio');
        return a ? { currentTime: a.currentTime, src: a.src } : { noAudio: true };
      })()`,
      (s) => s && !s.noAudio && s.currentTime < 1,
    );

    check(!before.noAudio && !after.noAudio, 'audio element present across the re-open');
    check(before.readyState >= 1, `fixture loaded far enough to seek (readyState ${before.readyState})`);
    check(before.currentTime >= 4, `seek to 5s took effect before re-opening (${before.currentTime})`);
    check(after.src === before.src, 'still the same file after re-opening it');
    check(after.currentTime < 1, `re-opening the loaded file rewinds it to the start (${after.currentTime})`);

    // Same root cause, second route: double-clicking the row of the track that
    // is already loaded also lands in playTrack with an unchanged src.
    const viaRow = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const a = document.querySelector('audio');
        const row = document.querySelector('.track-row');
        if (!a || !row) return { missing: true };
        a.pause();
        a.currentTime = 7;
        for (let i = 0; i < 60 && a.currentTime < 6; i++) await sleep(50);
        const seeded = a.currentTime;
        row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        // Poll for the restart instead of a flat 600ms.
        for (let i = 0; i < 100 && a.currentTime >= 1; i++) await sleep(50);
        return { seeded, currentTime: a.currentTime };
      })()
    `, true);
    check(!viaRow.missing, 'row present for the in-app double-click test');
    check(viaRow.seeded >= 6, `seek to 7s took effect before the row double-click (${viaRow.seeded})`);
    check(viaRow.currentTime < 1, `double-clicking the loaded track's row restarts it (${viaRow.currentTime})`);

    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.setLibrary([])`, true);
    await sleep(200);
  } catch (err) {
    failures.push(`re-open same file error: ${err.stack || err}`);
  }

  // ── Tag Editor opens centred on its display ──────────────────────────────
  // The window is created at a 720px fallback height and only resized once the
  // renderer reports the form's real height. setContentSize pins the top-left
  // corner, so without an explicit re-position the window's centre slides by
  // half the height difference — measured at ~67px too low for a tall form,
  // and too high for a short one.
  if (wants('tageditor')) try {
    const fixture = path.join(__dirname, '..', 'test-fixture.mp3');
    const [track] = await parseFilePaths([fixture]);
    openTagEditor(track);

    let win = null;
    for (let i = 0; i < 50; i++) {
      await sleep(150);
      const w = getTagEditorWindow();
      if (w && !w.isDestroyed() && w.isVisible()) { win = w; break; }
    }

    if (!win) {
      failures.push('tag editor window never became visible');
    } else {
      await sleep(500); // let the fit-to-content resize settle
      const b = win.getBounds();
      const wa = screen.getDisplayMatching(b).workArea;
      const dx = (b.x + b.width / 2) - (wa.x + wa.width / 2);
      const dy = (b.y + b.height / 2) - (wa.y + wa.height / 2);
      check(Math.abs(dx) <= 2, `tag editor horizontally centred (off by ${Math.round(dx)}px)`);
      check(Math.abs(dy) <= 2, `tag editor vertically centred (off by ${Math.round(dy)}px)`);
      check(b.width === 960, `tag editor keeps its fixed 960 width (${b.width})`);
      check(b.y >= wa.y && b.y + b.height <= wa.y + wa.height,
        `tag editor sits fully inside the work area (y ${b.y}, h ${b.height}, wa ${wa.y}..${wa.y + wa.height})`);

      // The form fits its window exactly, so it has nothing to scroll. It was fitted once, on load,
      // and the bundled font landing just after that made the text ~6px taller: the form then
      // scrolled up and down by those 6px (and the lyrics' own scrolling spilled into it at its
      // ends). The window now follows the form's height whenever it changes; proven here
      // deterministically by growing the form after load. (A form taller than the screen allows
      // scrolls, correctly: judged only when the window is under its cap.)
      const formFit = async () => {
        let prev = null;
        for (let i = 0; i < 40; i++) {
          const v = await win.webContents.executeJavaScript(`(() => { const f = document.querySelector('.scrollable'); f.scrollTop = 200; const range = f.scrollTop; f.scrollTop = 0;
            return { range, sh: f.scrollHeight, ch: f.clientHeight, ob: getComputedStyle(document.querySelector('textarea')).overscrollBehaviorY }; })()`, true);
          const key = JSON.stringify(v) + win.getContentSize()[1];
          if (key === prev) return v;
          prev = key; await sleep(120);
        }
        return JSON.parse(prev.slice(0, prev.lastIndexOf('}') + 1));
      };
      const capped = (f) => f.sh + 42 >= screen.getDisplayMatching(win.getBounds()).workAreaSize.height - 80;
      const fit0 = await formFit();
      check(capped(fit0) || fit0.range === 0, `the tag editor's form fits its window: nothing to scroll (${JSON.stringify(fit0)})`);
      check(fit0.ob === 'contain', `scrolling the lyrics past their ends never moves the form (overscroll-behavior ${fit0.ob})`);
      await win.webContents.executeJavaScript(`document.querySelector('.scrollable > .glass-panel').insertAdjacentHTML('beforeend', '<div data-smoke-grow style="height: 24px; flex: none"></div>'); 0`, true);
      const fit1 = await formFit();
      check(fit1.sh > fit0.sh && (capped(fit1) || fit1.range === 0), `when the form grows after it opened (a late font), the window grows with it: still nothing to scroll (${JSON.stringify({ before: fit0, after: fit1 })})`);
      await win.webContents.executeJavaScript(`document.querySelector('[data-smoke-grow]').remove(); 0`, true);
      const fit2 = await formFit();
      check(fit2.sh === fit0.sh && (capped(fit2) || fit2.range === 0), `and shrinks back with it (${JSON.stringify(fit2)})`);

      // Search Online results: an overlay, not part of the form. Driven through
      // the ?test=1 hook so the suite never calls iTunes/MusicBrainz.
      const heightBeforePopup = win.getBounds().height;
      const popup = await win.webContents.executeJavaScript(`
        (async () => {
          const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          if (!window.__sonusTagEditorTest) return { noHook: true };
          const formBefore = document.querySelector('.scrollable').scrollHeight;
          // 40 distinct songs, each one duplicated: only 10 should survive, and
          // they must be the first 10 — proving dedupe runs BEFORE the cap.
          const rows = [];
          for (let i = 0; i < 40; i++) {
            const row = { title: 'Song ' + i, artist: 'A', album: 'Al', year: String(2000 + i), source: 'iTunes', artworkUrl: null };
            rows.push(row, { ...row });
          }
          window.__sonusTagEditorTest.openSearchResults(rows);
          await sleep(450);
          const backdrop = document.querySelector('.tag-search-backdrop');
          if (!backdrop) return { noBackdrop: true };
          const cs = getComputedStyle(backdrop);
          const out = {
            cardCount: [...backdrop.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Use this').length,
            text: backdrop.textContent,
            appRegion: cs.getPropertyValue('-webkit-app-region') || backdrop.style.webkitAppRegion || '',
            insideForm: !!backdrop.closest('.scrollable'),
            formBefore,
            formAfter: document.querySelector('.scrollable').scrollHeight,
          };
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          await sleep(350);
          out.closedByEscape = !document.querySelector('.tag-search-backdrop');
          return out;
        })()
      `, true);

      if (popup.noHook) failures.push('tag editor test hook (?test=1) not present');
      else if (popup.noBackdrop) failures.push('search results popup did not open');
      else {
        check(popup.insideForm === false, 'results popup renders outside the scrolling form');
        check(win.getBounds().height === heightBeforePopup,
          `window does not resize when results open (${heightBeforePopup} → ${win.getBounds().height})`);
        check(popup.formAfter === popup.formBefore,
          `results no longer inflate the form's height (${popup.formBefore} → ${popup.formAfter})`);
        // The silent trap: without no-drag the panel background drags the window.
        check(popup.appRegion === 'no-drag', `results popup opts out of the window drag region (${popup.appRegion || 'unset'})`);
        check(popup.cardCount === 10, `10 results shown from a 40-duplicated-to-80 pool (${popup.cardCount})`);
        check(popup.text.includes('10 results found'), 'header reports the de-duplicated count');
        check(popup.text.includes('Song 0') && popup.text.includes('Song 9') && !popup.text.includes('Song 10'),
          'the 10 shown are the first 10, in relevance order');
        check(popup.closedByEscape === true, 'Escape closes the results popup');
      }

      win.destroy();
      await sleep(400);

      // The shorter layout: a format with no Lyrics column (only MP3/FLAC/WAV
      // get one). A synthetic track is enough — the editor is handed the whole
      // object over IPC and only reads the extension to decide. Also re-checks
      // that a *fresh* window centres, not just the first one of the run.
      openTagEditor({ ...track, filePath: '/synthetic/no-lyrics-column.m4a', lyrics: null });
      let win2 = null;
      for (let i = 0; i < 50; i++) {
        await sleep(150);
        const w = getTagEditorWindow();
        if (w && !w.isDestroyed() && w.isVisible()) { win2 = w; break; }
      }
      if (!win2) {
        failures.push('tag editor did not reopen for the no-lyrics layout');
      } else {
        await sleep(500);
        const b2 = win2.getBounds();
        const wa2 = screen.getDisplayMatching(b2).workArea;
        const dy2 = (b2.y + b2.height / 2) - (wa2.y + wa2.height / 2);
        check(Math.abs(dy2) <= 2, `no-lyrics-column layout also centred (off by ${Math.round(dy2)}px)`);
        win2.destroy();
        await sleep(300);
      }
    }
  } catch (err) {
    failures.push(`tag editor centring error: ${err.stack || err}`);
  }

  // ── Scale bench: 20k tracks — bounded DOM, fast sort, live scroll window ──
  if (wants('bench')) try {
    const benchResult = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const out = {};
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        if (!window.__sonusTest) { out.noHook = true; return out; }
        window.__sonusTest.setView('library');

        const N = 20000;
        const tracks = new Array(N);
        for (let i = 0; i < N; i++) {
          tracks[i] = {
            title: 'Bench ' + String(i).padStart(5, '0'), artist: 'Artist ' + (i % 500),
            album: 'Album ' + (i % 2000), albumArtist: '', year: 1960 + (i % 66),
            duration: 90 + (i % 400), genre: '', thumb: null, lyrics: null,
            trackNumber: '', trackTotal: '', discNumber: '', discTotal: '',
            composer: '', comment: '', bpm: '', bitrate: 256, codecProfile: null,
            dateAdded: 1600000000000 + i, playCount: (i * 7) % 100, lastPlayed: null,
            filePath: '/bench/t' + i + '.mp3',
          };
        }
        const t0 = performance.now();
        window.__sonusTest.setLibrary(tracks);
        await sleep(600);
        out.injectMs = performance.now() - t0;
        out.rowCount = document.querySelectorAll('.track-row').length;

        // canDrag must be gated off above 5k — leading cell shows index, not grip
        out.hasGrip = !!document.querySelector('.track-row svg.lucide-grip-vertical');

        // sort 20k by title (click header) and time it
        const t1 = performance.now();
        document.querySelectorAll('.track-header-label')[0]?.click();
        await sleep(500);
        out.sortMs = performance.now() - t1 - 500;
        const firstTitle = document.querySelector('.track-row')?.children[2]?.children[0]?.textContent;
        out.sortedFirst = firstTitle;
        out.rowCountAfterSort = document.querySelectorAll('.track-row').length;

        // deep programmatic scroll: window must move, stay bounded
        const scrollEl = document.querySelector('.scrollable');
        scrollEl.scrollTop = 400000;
        await sleep(400);
        out.rowCountDeep = document.querySelectorAll('.track-row').length;
        out.deepFirst = document.querySelector('.track-row')?.children[2]?.children[0]?.textContent;

        // Walk the rest of the Title cycle back to manual, then clean up.
        for (let i = 0; i < 4; i++) {
          document.querySelectorAll('.track-header-label')[0]?.click();
          await sleep(200);
        }
        window.__sonusTest.setLibrary([]);
        await sleep(100);
        return out;
      })()
    `, true);

    if (!benchResult.noHook) {
      check(benchResult.rowCount > 0 && benchResult.rowCount < 80, `20k: mounted rows bounded (${benchResult.rowCount})`);
      check(benchResult.rowCountAfterSort < 80, `20k: bounded after sort (${benchResult.rowCountAfterSort})`);
      check(benchResult.rowCountDeep < 80, `20k: bounded after deep scroll (${benchResult.rowCountDeep})`);
      check(!benchResult.hasGrip, '20k: drag gated off (no grip handles)');
      check(benchResult.sortedFirst === 'Bench 00000', `20k: title sort correct (${benchResult.sortedFirst})`);
      check(benchResult.deepFirst !== benchResult.sortedFirst, `20k: scroll window actually moved (${benchResult.deepFirst})`);
      metrics.bench20k = {
        injectMs: Math.round(benchResult.injectMs),
        sortMs: Math.round(benchResult.sortMs),
        mountedRows: benchResult.rowCount,
      };
      // This budget was suspected of being an Apple-Silicon assumption that
      // would false-fail on a 2017 Intel iMac. Measuring it settled the
      // question: sortMs is ~1ms, because only the ~21 mounted rows re-render,
      // not all 20,000. The 1500ms ceiling therefore has three orders of
      // magnitude of headroom and is in no danger on slow hardware — it stays
      // tight, because what it exists to catch (virtualization lost, all 20k
      // rows re-rendered) costs seconds and a loose ceiling would let a real
      // regression through. The measured value is recorded above regardless.
      check(benchResult.sortMs < 1500, `20k: sort re-render under budget (${Math.round(benchResult.sortMs)}ms)`);
    }
  } catch (err) {
    failures.push(`scale bench error: ${err.stack || err}`);
  }

  // ── Compositor cost of the glass UI (measured, deliberately not asserted) ──
  // Sonus's whole look is GPU blur: .glass-panel blur(30px), the player panel
  // and Now Playing backdrop at blur(40px), and — the expensive one — three
  // independently animated circles inside a blur(100px) container behind the
  // artwork. On Apple Silicon that is free. On a 2017 Intel iMac (Iris Plus 640
  // or a Radeon Pro pushing a 5K panel) it may not be, and "does it feel
  // smooth?" is not something a screenshot or an opinion can answer.
  //
  // Two windows are sampled so the result is comparable ACROSS machines with
  // different refresh rates: a baseline in Library (no overlay, no liquid colour) and
  // Now Playing with the liquid colour drawing. A 120Hz ProMotion Mac idles at
  // ~8.3ms and a 60Hz iMac at ~16.7ms, so the absolute p50 means little on its
  // own — the ratio between the two windows is the signal.
  //
  // Reported as metrics, never asserted: the correct threshold for "too slow"
  // is a judgement call, and a hard limit here would turn slow-but-working
  // hardware into a red build and mask real failures. The only assertion is
  // that the measurement actually ran.
  if (wants('frames')) try {
    const fixture = path.join(__dirname, '..', 'test-fixture.mp3');
    const [track] = await parseFilePaths([fixture]);
    mainWindow.webContents.send('open-external-file', { tracks: [track], failedCount: 0 });
    await sleep(1200);
    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.setLibrary([${JSON.stringify(track)}]); window.__sonusTest.setView('library'); document.querySelector('audio').loop = true; 0`, true);

    const frame = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const out = {};
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        if (!window.__sonusTest) { out.noHook = true; return out; }

        // Collect raw requestAnimationFrame deltas for a fixed wall-clock window.
        const sampleFrames = (ms) => new Promise(resolve => {
          const deltas = [];
          let last = performance.now();
          const start = last;
          const tick = (now) => {
            deltas.push(now - last);
            last = now;
            if (now - start < ms) requestAnimationFrame(tick);
            // Drop the first few: the frame a view switch lands on includes
            // layout and first paint, which is startup cost, not steady state.
            else resolve(deltas.slice(3));
          };
          requestAnimationFrame(tick);
        });
        // Before each measurement, wait until the page is actually idle enough to draw frames
        // (>= 12 in a 400ms window; ~21 at 60Hz): right after the 20k-track bench or a scene
        // switch a slow machine (Rosetta) is still busy, and sampling then measures the cleanup,
        // not the view - it made the "collected samples" sanity checks fail. Proceeds after ~16s
        // regardless, so a machine that never settles still reports its real numbers.
        const settle = async () => { for (let i = 0; i < 40; i++) { if ((await sampleFrames(400)).length >= 12) return; } };
        const pctl = (arr, p) => {
          if (!arr.length) return null;
          const s = [...arr].sort((a, b) => a - b);
          return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))] * 10) / 10;
        };
        const summarize = (d) => ({
          frames: d.length,
          p50: pctl(d, 0.5),
          p95: pctl(d, 0.95),
          max: d.length ? Math.round(Math.max(...d) * 10) / 10 : null,
          // At 60Hz a frame over 20ms was dropped; a useful count on any display.
          janky: d.filter(x => x > 20).length,
        });

        // The file-open above is handled asynchronously, and after the 20k-track bench the
        // app can be busy for a good while on a slow machine (Rosetta): wait for the player's
        // <audio> to exist instead of trusting the fixed sleep before this script.
        for (let i = 0; i < 300 && !document.querySelector('audio'); i++) await sleep(50);

        // ── Baseline: Library, no overlay, no liquid colour ──
        window.__sonusTest.setView('library');
        await sleep(700);
        await settle();
        out.baseline = summarize(await sampleFrames(1500));

        // ── Stress: Now Playing with the liquid colour drawing ──
        // The flares render only when artworkRgb resolved (fast-average-color
        // over the thumbnail) AND isPlaying is true — they are opacity 0 and
        // animation-paused otherwise, so measuring a paused player would
        // measure nothing. Muted playback is used deliberately: Chromium allows
        // it with no user gesture, and the compositing work is identical.
        // Retry against the CURRENT element: a play() issued before the new track's source has
        // loaded (or on an element React is about to replace) is rejected, and a slow machine
        // (Rosetta, straight after the 20k bench) needs a few seconds for that.
        let a = document.querySelector('audio');
        for (let i = 0; i < 150 && !(a && !a.paused); i++) {
          a = document.querySelector('audio');
          if (a) { a.muted = true; try { await a.play(); } catch { /* not ready yet, or policy */ } }
          if (!(a && !a.paused)) await sleep(100);
        }
        window.__sonusTest.setView('now_playing');

        // liquid colour (LiquidCover.jsx): frames it drew in the last 300ms
        const flareCount = async () => { const c = () => +(document.querySelector('[data-np-layer] .liquid-cover-canvas')?.dataset.liquidFrames || 0); const a0 = c(); await sleep(300); return c() - a0; };
        // Poll for it to actually be drawing rather than trusting a delay.
        let drawn = 0;
        for (let i = 0; i < 40 && drawn === 0; i++) drawn = await flareCount();
        out.flares = drawn;
        out.playing = a ? !a.paused : false;
        out.audio = a ? { same: a === document.querySelector('audio'), ready: a.readyState, err: a.error && a.error.code, src: (a.src || '').split('/').pop(), t: +a.currentTime.toFixed(1), ended: a.ended } : null;
        out.artworkPresent = !!document.querySelector('.np-artwork');
        // Measure the settled state.
        await sleep(1700);
        await settle();
        out.nowPlaying = summarize(await sampleFrames(2500));

        // ── Chill mode: the photo + the spinning record, no liquid colour ──
        window.__sonusTest.setChillMode(true);
        for (let i = 0; i < 120 && !document.querySelector('.chill-scene'); i++) await sleep(50);
        const spinState = () => { const an = document.querySelector('.chill-spin')?.getAnimations()[0]; return an ? an.playState : null; };
        for (let i = 0; i < 120 && spinState() !== 'running'; i++) await sleep(50);
        out.chillSpinning = spinState() === 'running';
        await sleep(1500);
        await settle();
        out.chill = summarize(await sampleFrames(2500));
        // ── Chill mode, hammock scene: the photo drawn by WebGL every frame ──
        window.__sonusTest.setChillScene('beach');
        for (let i = 0; i < 120 && document.querySelector('.chill-living')?.dataset.live !== 'true'; i++) await sleep(50);
        out.chillBeachLive = document.querySelector('.chill-living')?.dataset.live === 'true';
        await sleep(1500);
        await settle();
        out.chillBeach = summarize(await sampleFrames(2500));
        // ── Chill mode, study room: rain, typing, breathing and lights, drawn by WebGL every frame ──
        window.__sonusTest.setChillScene('room');
        for (let i = 0; i < 120 && document.querySelector('.chill-living')?.dataset.live !== 'true'; i++) await sleep(50);
        out.chillRoomLive = document.querySelector('.chill-living')?.dataset.live === 'true';
        await sleep(1500);
        await settle();
        out.chillRoom = summarize(await sampleFrames(2500));
        window.__sonusTest.setChillScene('turntable');
        window.__sonusTest.setChillMode(false);
        await sleep(300);

        if (a) { a.pause(); a.muted = false; }
        window.__sonusTest.setView('library');
        window.__sonusTest.setLibrary([]);
        await sleep(150);
        return out;
      })()
    `, true);

    if (!frame.noHook) {
      metrics.frameTimeMs = {
        baseline: frame.baseline,
        nowPlaying: frame.nowPlaying,
        chill: frame.chill,
        chillBeach: frame.chillBeach,
        chillRoom: frame.chillRoom,
        flares: frame.flares,
        playing: frame.playing,
        // How much the glass UI costs over an ordinary list view. ~1.0 means
        // the liquid colour is free; a large ratio is the number to act on.
        npCostRatio: frame.baseline?.p50 && frame.nowPlaying?.p50
          ? Math.round((frame.nowPlaying.p50 / frame.baseline.p50) * 100) / 100
          : null,
      };
      // Sanity only — proves the probe ran, asserts nothing about speed.
      check((frame.baseline?.frames ?? 0) > 20 && (frame.nowPlaying?.frames ?? 0) > 20,
        `frame-time probe collected samples (baseline ${frame.baseline?.frames}, NP ${frame.nowPlaying?.frames})`);
      check((frame.chill?.frames ?? 0) > 20 && frame.chillSpinning === true,
        `frame-time probe measured Chill mode while the record spun (frames ${frame.chill?.frames}, spinning ${frame.chillSpinning})`);
      check((frame.chillBeach?.frames ?? 0) > 20 && frame.chillBeachLive === true,
        `frame-time probe measured the animated hammock scene while WebGL was drawing it (frames ${frame.chillBeach?.frames}, live ${frame.chillBeachLive})`);
      check((frame.chillRoom?.frames ?? 0) > 20 && frame.chillRoomLive === true,
        `frame-time probe measured the animated study room while WebGL was drawing it (frames ${frame.chillRoom?.frames}, live ${frame.chillRoomLive})`);
      // If the liquid colour never drew (or stood still), the NP number is measuring an empty
      // panel and must not be mistaken for a clean bill of health.
      check(frame.flares > (SLOW > 1 ? 0 : 5) && frame.playing === true, // (Rosetta: 1-3 frames in 0.3s seen)
        `frame-time probe measured Now Playing with its liquid colour drawing (${frame.flares} frames in 0.3s, playing ${frame.playing}, audio ${JSON.stringify(frame.audio)})`);
    }
  } catch (err) {
    failures.push(`frame-time probe error: ${err.stack || err}`);
  }

  // "Start Mix" — drives the Details screen's async 'mix' item type entirely
  // through window.__sonusTest.seedMixResult (mirrors
  // __sonusTagEditorTest.openSearchResults for Search Online), so this never
  // makes a real call to MusicBrainz/ListenBrainz/Deezer. The matching
  // pipeline itself (mixMatch.js) is covered by its own unit tests; this
  // checks the UI wiring — the Details page renders what useMix hands it,
  // Play works, and the "Playing from" breadcrumb picks it up.
  if (wants('mix')) try {
    // All three need to be real, existing files, not just the one Play
    // actually loads into <audio>: the "on window focus, batch-check every
    // library path and silently remove whatever's missing" effect in
    // App.jsx doesn't care which track is playing — it validates the whole
    // library via fs.access and drops anything that fails, and a real
    // window focus event is entirely plausible mid-suite. match/unrelated
    // are never played, so a plain copy of the fixture is enough — nothing
    // ever parses these as audio, only matches their filePath against
    // fs.access and their title/artist against page text.
    const fixture = path.join(__dirname, '..', 'test-fixture.mp3');
    const matchCopy = path.join(app.getPath('userData'), 'smoke-mix-match.mp3');
    const unrelatedCopy = path.join(app.getPath('userData'), 'smoke-mix-unrelated.mp3');
    await fs.copyFile(fixture, matchCopy);
    await fs.copyFile(fixture, unrelatedCopy);
    const seed = { filePath: fixture, title: 'Mix Seed Song', artist: 'Mix Seed Artist', album: 'A', year: 2020, duration: 180 };
    const match = { filePath: matchCopy, title: 'Mix Match Song', artist: 'Mix Similar Artist', album: 'B', year: 2019, duration: 200 };
    const unrelated = { filePath: unrelatedCopy, title: 'Mix Unrelated Song', artist: 'Nobody Similar', album: 'C', year: 2018, duration: 150 };

    await mainWindow.webContents.executeJavaScript(`
      window.__sonusTest.setLibrary(${JSON.stringify([seed, match, unrelated])});
      window.__sonusTest.seedMixResult(${JSON.stringify({ artist: seed.artist, title: seed.title })}, ${JSON.stringify([match])});
      window.__sonusTest.setView('library');
    `, true);
    await sleep(150);

    await mainWindow.webContents.executeJavaScript(`
      window.__sonusTest.openDetail({ type: 'mix', key: ${JSON.stringify(seed.filePath)}, label: ${JSON.stringify(seed.title)} });
    `, true);

    // Even on a cache hit, useMix's lookup only runs inside its effect — the
    // very first render still shows its useState initial value ('idle',
    // rendered as "Finding similar tracks…"), one tick before the effect
    // resolves it synchronously from the cache. The hero title/kicker render
    // immediately regardless (they only need item.label, not the fetch), so
    // waiting on those alone would race the actual tracklist — wait for the
    // matched track's own title instead, which only ever appears once
    // useMix has genuinely reached 'ready'.
    const populated = await waitFor(`
      (function() {
        const body = document.body.innerText;
        return {
          hasMixKicker: body.includes('MIX'),
          hasSeed: body.includes(${JSON.stringify(seed.title)}),
          hasMatch: body.includes(${JSON.stringify(match.title)}),
          hasUnrelated: body.includes(${JSON.stringify(unrelated.title)}),
        };
      })()
    `, (r) => r.hasMatch, { timeout: 12000 });   // returns the moment it is there; a heavily loaded Rosetta run needs far more than 4s (x2.5) to open the page
    check(populated.hasMixKicker, 'mix: Details page shows the MIX kicker');
    check(populated.hasSeed, `mix: Details page shows the seed track's title`);
    check(populated.hasMatch, 'mix: shows the matched track from the seeded result');
    check(!populated.hasUnrelated, 'mix: does not show an unrelated library track');

    const playAllClicked = await mainWindow.webContents.executeJavaScript(`
      (function() {
        const btn = document.querySelector('.detail-play-button');
        if (!btn || btn.disabled) return false;
        btn.click();
        return true;
      })()
    `, true);
    check(playAllClicked, 'mix: Play is enabled and clickable once results are ready');

    await sleep(300);
    await mainWindow.webContents.executeJavaScript(`window.__sonusTest.setView('now_playing')`, true);
    const npBreadcrumb = await waitFor(
      `document.body.innerText.includes('Playing from')`,
      (r) => r === true,
      { timeout: 3000 }
    );
    check(npBreadcrumb === true, 'mix: Now Playing shows the "Playing from" breadcrumb after Play');

    // Empty state: a seeded result of zero tracks, using a second, still-
    // fake seed track (this one is never played, only opened as a mix, so
    // it doesn't need to be a real file the way `seed` above does).
    await mainWindow.webContents.executeJavaScript(`
      window.__sonusTest.closeDetail();
      window.__sonusTest.setView('library');
      window.__sonusTest.seedMixResult(${JSON.stringify({ artist: unrelated.artist, title: unrelated.title })}, []);
    `, true);
    await sleep(400);
    await mainWindow.webContents.executeJavaScript(`
      window.__sonusTest.openDetail({ type: 'mix', key: ${JSON.stringify(unrelated.filePath)}, label: ${JSON.stringify(unrelated.title)} });
    `, true);
    const empty = await waitFor(
      `document.body.innerText.includes('No similar tracks found in your library yet.')`,
      (r) => r === true,
      { timeout: 4000 }
    );
    check(empty === true, 'mix: empty result shows the "no similar tracks" state');

    await mainWindow.webContents.executeJavaScript(`
      window.__sonusTest.closeDetail();
      window.__sonusTest.setLibrary([]);
    `, true);
    await sleep(150);
  } catch (err) {
    failures.push(`mix error: ${err.stack || err}`);
  }

  // ── What's playing: the list a song was started from (src/playQueue.js) ─────
  // An artist page plays its own list, in the player's Shuffle/Repeat, and stops at its end; the
  // player's Shuffle deals a new order every time; the page's Play/Shuffle buttons set the player's
  // Shuffle; picking a Library song afterwards makes the Library the list (the artist's songs do not
  // carry on); a Library search plays only its results; "Play Next" songs survive a new list.
  if (wants('queue')) try {
    const execQ = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const menuClick = (id) => Menu.getApplicationMenu().getMenuItemById(id).click();
    const names = ['Q1', 'Q2', 'Q3', 'Q4', 'O1', 'O2'];
    const files = names.map(n => path.join(app.getPath('userData'), `smoke-queue-${n}.mp3`));
    for (const f of files) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    const mk = (n, i) => `{ title: 'Queue ${n}', artist: '${n.startsWith('Q') ? 'Queue Artist' : 'Other Artist'}', album: 'QA', albumArtist: '', year: 2003, duration: 20, genre: '', thumb: null, lyrics: null, trackNumber: '', trackTotal: '', discNumber: '', discTotal: '', composer: '', comment: '', bpm: '', bitrate: 320, codecProfile: null, dateAdded: ${i}, playCount: 0, lastPlayed: null, filePath: ${JSON.stringify(files[i])} }`;
    mainWindow.setContentSize(1000, 700);
    await waitFor(`innerWidth`, v => v === 1000);
    await execQ(`window.__sonusTest.setLibrary([${names.map(mk).join(', ')}]); window.__sonusTest.setView('library'); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 6);
    const nm = `(p) => p ? decodeURIComponent(p.split('/').pop()).replace('smoke-queue-', '').replace('.mp3', '') : null`;
    const st = `(() => { const nm = ${nm}; const a = document.querySelector('audio'); const q = window.__sonusTest.getQueue(); const s = window.__sonusTest.getSession();
      return { cur: a ? nm(a.src) : null, kind: q.kind || null, paths: (q.paths || []).map(nm), order: q.order ? q.order.map(nm) : null, playNext: q.playNext.map(nm), shuffle: s.isShuffle, repeat: s.repeatMode, paused: a ? a.paused : null }; })()`;
    const rows = `[...document.querySelectorAll('.track-list .track-row')].map(r => (r.textContent.match(/Queue (Q\\d|O\\d)/) || [])[1] || null)`;
    const setShuffleTo = async (on) => { if ((await execQ(st)).shuffle !== on) menuClick('controls-shuffle'); await waitFor(st, v => v.shuffle === on); };
    const setRepeatTo = async (mode) => { for (let i = 0; i < 3 && (await execQ(st)).repeat !== mode; i++) { menuClick('controls-repeat'); await waitFor(st, () => true); } };
    const dbl = async (name) => {
      await execQ(`(() => { const r = [...document.querySelectorAll('.track-list .track-row')].find(r => r.textContent.includes('Queue ${name}')); r.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return 0; })()`);
      return waitFor(st, v => v.cur === name);
    };
    const next = async () => { const was = (await execQ(st)).cur; menuClick('controls-next'); return waitFor(st, v => v.cur !== was, { timeout: 4000 }); };
    // a song ending by itself (the audio element's own 'ended'): what plays next, or nothing
    const ended = async () => { const was = await execQ(st); await execQ(`document.querySelector('audio').dispatchEvent(new Event('ended')); 0`); return waitFor(st, v => v.cur !== was.cur || v.paused === true, { timeout: 4000 }); };
    await setShuffleTo(false);
    await setRepeatTo('off');

    // an artist page, Shuffle off: its own list, in its order, from the picked song
    await execQ(`window.__sonusTest.openDetail({ type: 'artist', key: 'Queue Artist' }); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 4);
    const page = await execQ(rows);
    let s = await dbl(page[2]);
    check(s.kind === 'list' && JSON.stringify(s.paths) === JSON.stringify(page) && s.order === null, `a song picked on an artist page plays that page's list, in its order (${JSON.stringify(s)})`);
    const walk = [s.cur];
    for (let i = 0; i < 4; i++) walk.push((await next()).cur);
    check(JSON.stringify(walk) === JSON.stringify([page[2], page[3], page[0], page[1], page[2]]), `Next goes down the page's list and round it, never into other songs (${walk.join(' → ')}; page ${page.join(',')})`);
    await execQ(`(() => { const a = document.querySelector('audio'); a.loop = true; return 0; })()`);
    while ((await execQ(st)).cur !== page[3]) await next();
    s = await ended();
    check(s.cur === page[3] && s.paused === true, `with Repeat off, the list's last song ending stops playback: it doesn't run on into the library (${JSON.stringify({ cur: s.cur, paused: s.paused })})`);

    // Shuffle on: a new order of the page's songs, the playing one first; each once, then it stops
    await setShuffleTo(true);
    s = await execQ(st);
    check(s.order && s.order[0] === s.cur && JSON.stringify([...s.order].sort()) === JSON.stringify([...page].sort()), `Shuffle deals the page's list: the playing song first, then the rest (${JSON.stringify(s.order)})`);
    const seen = [s.cur];
    for (let i = 0; i < 3; i++) seen.push((await next()).cur);
    const atLast = await ended();
    check(JSON.stringify([...seen].sort()) === JSON.stringify([...page].sort()) && JSON.stringify(seen) === JSON.stringify(s.order) && atLast.paused === true,
      `shuffled, every song of the page plays once in that order, then playback stops (${seen.join(' → ')}; stopped ${atLast.paused})`);
    // each time Shuffle is turned on, a new order
    const orders = new Set();
    for (let i = 0; i < 6; i++) { await setShuffleTo(false); await setShuffleTo(true); orders.add((await execQ(st)).order.join(',')); }
    check(orders.size >= 2, `turning Shuffle on again deals a new order each time (${orders.size} different orders in 6)`);
    // Repeat All: the end of the order goes round to its start
    await setRepeatTo('all');
    s = await execQ(st);
    while ((await execQ(st)).cur !== s.order[s.order.length - 1]) await next();
    await execQ(`document.querySelector('audio').dispatchEvent(new Event('ended')); 0`);
    const round = await waitFor(st, v => v.cur === s.order[0] && v.paused === false, { timeout: 4000 });
    check(round.cur === s.order[0] && round.paused === false, `with Repeat All, the last song of the order is followed by its first (${JSON.stringify({ cur: round.cur, first: s.order[0] })})`);
    await setRepeatTo('off');

    // the page's own buttons set the player's Shuffle to match
    await execQ(`document.querySelector('.detail-play-button').click(); 0`);
    s = await waitFor(st, v => v.cur === page[0] && v.shuffle === false);
    check(s.cur === page[0] && s.shuffle === false && s.order === null, `the page's Play plays its list from the top and turns Shuffle off (${JSON.stringify({ cur: s.cur, shuffle: s.shuffle })})`);
    await execQ(`document.querySelector('.detail-shuffle-button').click(); 0`);
    s = await waitFor(st, v => v.shuffle === true && !!v.order);
    check(s.shuffle === true && s.order && s.order[0] === s.cur && s.kind === 'list', `the page's Shuffle shuffles its list and turns Shuffle on (${JSON.stringify({ cur: s.cur, order: s.order })})`);

    // leaving the page and picking a Library song: the Library is the list now
    await setShuffleTo(false);
    await execQ(`window.__sonusTest.closeDetail(); window.__sonusTest.setView('library'); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 6);
    const lib = await execQ(rows);
    s = await dbl('O1');
    const after = (await next()).cur;
    const want = lib[(lib.indexOf('O1') + 1) % lib.length];
    check(s.kind === 'library' && after === want, `after an artist's list, a song picked in the Library makes the Library the list: Next plays the Library's next song, not the artist's (${JSON.stringify({ kind: s.kind, next: after, want, library: lib })})`);

    // a search: only the results play
    await execQ(`document.querySelector('.track-header-search').click(); 0`);
    await waitFor(`!!document.querySelector('[data-list-search] input')`, v => v === true);
    await execQ(`(() => { const i = document.querySelector('[data-list-search] input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'other'); i.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 2);
    const results = await execQ(rows);
    await dbl(results[0]);
    const r1 = (await next()).cur;
    const r2 = (await next()).cur;
    check(r1 === results[1] && r2 === results[0], `with a search on, only its results play (${results[0]} → ${r1} → ${r2}; results ${results.join(',')})`);
    mainWindow.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); mainWindow.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    mainWindow.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); mainWindow.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 6);

    // a details page's search: a song played from its results plays only the results
    await execQ(`window.__sonusTest.openDetail({ type: 'artist', key: 'Queue Artist' }); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 4);
    await execQ(`document.querySelector('.track-header-search').click(); 0`);
    await waitFor(`!!document.querySelector('[data-list-search] input')`, v => v === true);
    await execQ(`(() => { const i = document.querySelector('[data-list-search] input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'q2'); i.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 1);
    s = await dbl('Q2');
    check(s.kind === 'list' && JSON.stringify(s.paths) === JSON.stringify(['Q2']), `on a details page, a song played from its search results plays only the results (${JSON.stringify(s.paths)})`);
    await execQ(`window.__sonusTest.closeDetail(); window.__sonusTest.setView('library'); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 6);

    // "Play Next" songs survive starting another list, and play first
    await execQ(`(() => { const r = [...document.querySelectorAll('.track-list .track-row')].find(r => r.textContent.includes('Queue Q4')); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 })); return 0; })()`);
    await waitFor(`!!document.querySelector('.track-dropdown')`, v => v === true);
    await execQ(`[...document.querySelectorAll('.track-dropdown .track-dropdown-item')].find(b => b.textContent.trim() === 'Play Next').click(); 0`);
    await waitFor(st, v => v.playNext.includes('Q4'));
    await execQ(`window.__sonusTest.openDetail({ type: 'artist', key: 'Queue Artist' }); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 4);
    const page2 = await execQ(rows);
    s = await dbl(page2[0]);
    const n1 = (await next()).cur;
    const n2 = (await next()).cur;
    check(s.playNext.includes('Q4') && n1 === 'Q4' && n2 === page2[1], `a "Play Next" song is kept when another list starts, plays first, and the list carries on after it (${JSON.stringify({ playNext: s.playNext, n1, n2, page: page2 })})`);
    await execQ(`(() => { const a = document.querySelector('audio'); if (a) { a.loop = false; a.pause(); } window.__sonusTest.closeDetail(); window.__sonusTest.setView('library'); return 0; })()`);
  } catch (err) {
    failures.push(`queue error: ${err.stack || err}`);
  }

  // Songs whose files go away (an unplugged drive) stay in the library, grey, are stepped over, and
  // come back; and a damaged library file is replaced by its backup, never by an empty list.
  if (wants('missing')) try {
    const execM = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const udir = app.getPath('userData');
    const drive = path.join(udir, 'drive');
    const away = path.join(udir, 'drive-unplugged');
    await fs.mkdir(drive, { recursive: true });
    const files = [1, 2, 3, 4].map(n => path.join(drive, `missing-${n}.mp3`));
    for (const f of files) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    const hide = async (...n) => { await fs.mkdir(away, { recursive: true }); for (const i of n) await fs.rename(files[i - 1], path.join(away, path.basename(files[i - 1]))); };
    const bring = async (...n) => { for (const i of n) await fs.rename(path.join(away, path.basename(files[i - 1])), files[i - 1]); };
    const parsed = (await parseFilePaths(files)).map((t, i) => ({ ...t, title: `Missing ${i + 1}` }));
    mainWindow.setContentSize(1000, 700);
    await execM(`window.__sonusTest.closeDetail(); window.__sonusTest.setLibrary(${JSON.stringify(parsed)}); window.__sonusTest.setView('library'); 0`);
    const st = `(() => { const a = document.querySelector('audio'); const lib = window.__sonusTest.getLibrary();
      return { cur: a ? Number((a.src.match(/missing-(\\d)/) || [])[1]) : null, playing: !!a && !a.paused && !a.error && a.currentTime > 0, paused: !a || a.paused, loaded: !!a && a.readyState > 0,
        total: lib.length, gone: lib.filter(t => t.missing).map(t => Number(t.filePath.match(/missing-(\\d)/)[1])), grey: document.querySelectorAll('.track-list .track-row--missing').length, rows: document.querySelectorAll('.track-list .track-row').length }; })()`;
    const focus = () => execM(`window.dispatchEvent(new Event('focus')); 0`);
    const dbl = (i) => execM(`document.querySelectorAll('.track-list .track-row')[${i - 1}].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    const next = () => Menu.getApplicationMenu().getMenuItemById('controls-next').click();
    await waitFor(st, v => v.rows === 4);
    if ((await execM(`window.__sonusTest.getSession().isShuffle`))) Menu.getApplicationMenu().getMenuItemById('controls-shuffle').click();
    await dbl(1);
    await waitFor(st, v => v.cur === 1 && v.playing);

    await hide(2, 3);
    await focus();
    let s = await waitFor(st, v => v.grey === 2);
    check(s.total === 4 && s.rows === 4 && s.grey === 2 && s.gone.join() === '2,3' && s.cur === 1 && s.playing, `songs whose files went away stay in the library, grey, and the music goes on (${JSON.stringify(s)})`);
    check(getStore().getEntry(files[1])?.dateAdded === parsed[1].dateAdded, 'the index keeps what it knows about a missing song');
    next();
    s = await waitFor(st, v => v.cur !== 1 && v.playing);
    check(s.cur === 4 && s.playing && s.total === 4, `Next steps over the missing songs (${JSON.stringify(s)})`);
    await dbl(2);
    const said = await waitFor(`document.body.innerText.includes('"Missing 2" can\\'t be found')`, v => v === true);
    s = await execM(st);
    check(said === true && s.cur === 4 && s.playing, `picking a missing song says so and leaves the music alone (${JSON.stringify({ said, ...s })})`);

    await bring(2, 3);
    await focus();
    s = await waitFor(st, v => v.grey === 0);
    await dbl(2);
    const played = await waitFor(st, v => v.cur === 2 && v.playing);
    check(s.grey === 0 && s.gone.length === 0 && played.cur === 2 && played.playing, `back on disk, they are back by themselves and play (${JSON.stringify(played)})`);

    // everything gone at once, found out by the next song failing: stop, and lose nothing
    await hide(1, 2, 3, 4);
    next();
    s = await waitFor(st, v => v.gone.length === 4 && v.paused);
    check(s.total === 4 && s.gone.length === 4 && s.paused, `with every file away, playback stops and the library keeps all its songs (${JSON.stringify(s)})`);
    await sleep(700); // (the library's own 500ms save)
    const savedNow = JSON.parse(await fs.readFile(path.join(udir, 'library.json'), 'utf8'));
    check(savedNow.trackPaths.length === 4, `and they are still in the saved library (${savedNow.trackPaths.length})`);

    // reopened with the drive away: the song is there, paused; plugged in, it loads, still paused
    await execM(`window.__beforeReload = true; 0`);
    mainWindow.webContents.reload();
    await waitFor(`!window.__beforeReload && !!window.__sonusTest && window.__sonusTest.getLibrary().length`, v => v === 4);
    s = await waitFor(st, v => v.gone.length === 4);
    const wasCurrent = s.cur;
    check(s.total === 4 && s.gone.length === 4 && wasCurrent > 0 && s.paused, `reopened while the drive is away, the library and its song come back, paused (${JSON.stringify(s)})`);
    await bring(1, 2, 3, 4);
    await focus();
    s = await waitFor(st, v => v.gone.length === 0 && v.loaded);
    await sleep(300); // (long enough for an autoplay to have shown)
    s = await execM(st);
    check(s.gone.length === 0 && s.cur === wasCurrent && s.loaded && s.paused, `and when it is plugged in the song loads by itself, without starting to play (${JSON.stringify(s)})`);

    // a damaged library file
    await sleep(700);
    await execM(`window.__sonusTest.setLibrary(window.__sonusTest.getLibrary().slice(0, 1)); 0`); // drops 3 of 4: backed up first
    await sleep(800);
    await fs.writeFile(path.join(udir, 'library.json'), '{"trackPaths":["/a');
    const back = await loadLibraryState();
    check(back.libraryRecovered === true && back.tracks.length === 4, `a damaged library file is replaced by its last backup (${back.tracks.length} songs, recovered: ${back.libraryRecovered})`);
    await execM(`(() => { const a = document.querySelector('audio'); if (a) a.pause(); return 0; })()`);
  } catch (err) {
    failures.push(`missing songs error: ${err.stack || err}`);
  }

  // The player lives above the screens (src/player): throwing every screen away and mounting new
  // ones, which is what changing the look will do, must not touch the music or double a command.
  if (wants('shell')) try {
    const execS = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const menuClick = (id) => Menu.getApplicationMenu().getMenuItemById(id).click();
    const files = [1, 2, 3, 4].map(n => path.join(app.getPath('userData'), `smoke-shell-${n}.mp3`));
    for (const f of files) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    const parsed = (await parseFilePaths(files)).map((t, i) => ({ ...t, title: `Shell ${i + 1}` }));
    mainWindow.setContentSize(1000, 700);
    await execS(`window.__sonusTest.closeDetail(); window.__sonusTest.setLibrary(${JSON.stringify(parsed)}); window.__sonusTest.setView('library'); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 4);
    if (await execS(`window.__sonusTest.getSession().isShuffle`)) menuClick('controls-shuffle');
    await execS(`document.querySelectorAll('.track-list .track-row')[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    const st = `(() => { const a = document.querySelector('audio'); return { cur: a ? Number((a.src.match(/smoke-shell-(\\d)/) || [])[1]) : null, paused: !a || a.paused, t: a ? a.currentTime : 0,
      same: !!a && a === window.__shellAudio, newPage: !!document.querySelector('.app-container') && document.querySelector('.app-container') !== window.__shellPage, rows: document.querySelectorAll('.track-list .track-row').length, stops: window.__shellStops }; })()`;
    await waitFor(st, v => v.cur === 1 && !v.paused && v.t > 0.3);
    await execS(`(() => { const a = document.querySelector('audio'); window.__shellAudio = a; window.__shellPage = document.querySelector('.app-container'); window.__shellStops = 0;
      for (const ev of ['pause', 'emptied', 'seeking']) a.addEventListener(ev, () => { window.__shellStops++; }); return 0; })()`);
    const was = await execS(st);
    await execS(`window.__sonusTest.remountShell(); 0`);
    const now = await waitFor(st, v => v.newPage && v.rows === 4 && v.t > was.t + 0.5);
    check(now.newPage && now.rows === 4 && now.same && now.cur === 1 && !now.paused && now.stops === 0 && now.t > was.t, `with every screen replaced, the song plays on untouched (${JSON.stringify(now)}, was at ${was.t.toFixed(2)}s)`);
    menuClick('controls-next');
    await waitFor(st, v => v.cur !== 1);
    await sleep(300); // (long enough for a doubled command to have shown)
    let s = await execS(st);
    check(s.cur === 2, `and Next still moves one song, not two (song ${s.cur})`);
    await waitFor(st, v => !v.paused && v.t > 0);
    await execS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); 0`);
    s = await waitFor(st, v => v.paused);
    check(s.paused && s.cur === 2, `and Space pauses once (${JSON.stringify(s)})`);
  } catch (err) {
    failures.push(`shell error: ${err.stack || err}`);
  }

  // ── The new design (src/next): View > New Design and back, under a playing song ──────────
  if (wants('next')) try {
    const execN = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const menuItem = (id) => Menu.getApplicationMenu().getMenuItemById(id);
    const files = [1, 2, 3].map(n => path.join(app.getPath('userData'), `smoke-next-${n}.mp3`));
    for (const f of files) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    const parsed = (await parseFilePaths(files)).map((t, i) => ({ ...t, title: `Next ${i + 1}`, lyrics: i === 1 ? 'first line\nsecond line\nthird line' : null }));
    mainWindow.setContentSize(1200, 760);
    await execN(`window.__sonusTest.closeDetail(); window.__sonusTest.setLibrary(${JSON.stringify(parsed)}); window.__sonusTest.setView('home'); 0`);
    await sleep(300);
    await execN(`window.__sonusTest.setView('library'); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 3);
    if (await execN(`window.__sonusTest.getSession().isShuffle`)) menuItem('controls-shuffle').click();
    await execN(`document.querySelectorAll('.track-list .track-row')[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    const st = `(() => { const a = document.querySelector('audio'), c = document.querySelector('.nx-stage'), nx = document.querySelector('.nx'); return { cur: a ? Number((a.src.match(/smoke-next-(\\d)/) || [])[1]) : null, paused: !a || a.paused, t: a ? a.currentTime : 0, same: !!a && a === window.__nextAudio, stops: window.__nextStops,
      isNew: !!nx, isOld: !!document.querySelector('.app-container'), page: nx?.dataset.page, panel: nx?.dataset.panel, title: nx?.querySelector('h1')?.textContent, state: c?.dataset.state, frames: Number(c?.dataset.frames || 0), volume: a?.volume }; })()`;
    await waitFor(st, v => v.cur === 1 && !v.paused && v.t > 0.3);
    await execN(`(() => { const a = document.querySelector('audio'); window.__nextAudio = a; window.__nextStops = 0; for (const ev of ['pause', 'emptied', 'seeking']) a.addEventListener(ev, () => { window.__nextStops++; }); return 0; })()`);
    const was = await execN(st);
    await execN(`window.__sonusTest.setView('home'); 0`); // (not the page a fresh start would show)
    await waitFor(`window.__sonusTest.getView()`, v => v === 'home');
    // (Electron can't say which glass a window has: what it is told is noted instead)
    const glass = [], setVibrancy = mainWindow.setVibrancy;
    mainWindow.setVibrancy = (...a) => { glass.push(a[0]); return setVibrancy.apply(mainWindow, a); };
    menuItem('view-new-design').click();
    let s = await waitFor(st, v => v.isNew && v.page === 'listen' && v.t > was.t + 0.2);
    check(s.page === 'listen', `it opens on Listen (${s.page})`);
    await execN(`window.__sonusTest.setView('now_playing'); 0`);
    s = await waitFor(st, v => v.isNew && v.title === 'Next 1' && v.t > was.t + 0.4);
    check(s.isNew && !s.isOld && s.same && s.cur === 1 && !s.paused && s.stops === 0, `View > New Design shows the new design, and the song plays on untouched (${JSON.stringify(s)})`);
    check(s.title === 'Next 1', `with its title (${s.title})`);
    for (let i = 0; i < 60 && !(menuItem('view-new-design').checked && glass.length); i++) await sleep(50);
    check(menuItem('view-new-design').checked, 'the menu item is ticked');
    check(glass.length === 1 && glass[0] === null, `the glass behind the window, which it covers, is taken away (${JSON.stringify(glass)})`);
    const lookSaved = () => fs.readFile(path.join(app.getPath('userData'), 'look.txt'), 'utf8').catch(() => null);
    const waitLook = async (want) => { let v; for (let i = 0; i < 40 && (v = await lookSaved()) !== want; i++) await sleep(50); return v; };
    check(await waitLook('new') === 'new', 'and the next launch will know to open a solid window');
    const webgl = await execN(`!document.querySelector('.nx-plain')`);
    if (webgl) {
      s = await waitFor(st, v => v.state === 'flowing', { timeout: 15000 });
      mainWindow.setContentSize(480, 300); // (small, so that a slow graphics card could draw more than it should)
      await sleep(1500);
      const f0 = await execN(`({ f: Number(document.querySelector('.nx-stage').dataset.frames), t: performance.now() })`);
      await sleep(2000);
      const f1 = await execN(`({ f: Number(document.querySelector('.nx-stage').dataset.frames), t: performance.now() })`);
      const fps = (f1.f - f0.f) / ((f1.t - f0.t) / 1000);
      metrics.nextFlowFps = Math.round(fps * 10) / 10;
      check(fps > 0 && fps <= 32, `while a song plays the light is drawn at most 30 times a second (${fps.toFixed(1)})`);
      mainWindow.setContentSize(1200, 760);
    }
    const running = await execN(`document.getAnimations().filter(a => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity).map(a => a.animationName + ' ' + a.effect.target?.className)`);
    check(running.length === 0, `and no endless CSS animation runs (${running.join(', ')})`);
    menuItem('controls-next').click();
    s = await waitFor(st, v => v.cur === 2 && v.title === 'Next 2');
    await sleep(300);
    s = await execN(st);
    check(s.cur === 2 && s.title === 'Next 2', `Next moves one song (song ${s.cur}, "${s.title}")`);
    const lines = await waitFor(`document.querySelectorAll('.nx-lyrics .lyrics-spot-line').length`, v => v === 3);
    check(lines === 3 && (await execN(st)).panel === 'lyrics', `a song's lyrics stand beside it (${lines} lines)`);
    menuItem('controls-next').click();
    s = await waitFor(st, v => v.cur === 3 && v.panel === 'none');
    check(s.panel === 'none', `a song without lyrics shows its cover whole (${s.panel})`);
    // ── its looks: from the Look button's menu, remembered, and the record turns only while a song plays
    if (webgl) {
      const turned = `Number(document.querySelector('.nx-stage').dataset.turned)`;
      const pickLook = async (label) => {
        await execN(`document.querySelector('[data-look][aria-haspopup]').click(); 0`);
        await waitFor(`!!document.querySelector('.nx-menu')`, v => v);
        await execN(`[...document.querySelectorAll('.nx-menu button')].find(b => b.textContent === '${label}').click(); 0`);
        return waitFor(`({ look: document.querySelector('.nx').dataset.look, saved: JSON.parse(localStorage.getItem('sonus.next')).look })`, v => v.look === v.saved);
      };
      const still = await execN(turned);
      await sleep(300);
      check(await execN(turned) === still, 'with the cover whole, no record turns behind it');
      const l = await pickLook('Vinyl');
      check(l.look === 'vinyl' && l.saved === 'vinyl', `Vinyl in the Look menu is the look, and is remembered (${JSON.stringify(l)})`);
      const from = await waitFor(turned, v => v !== still);
      check(from !== still, `and its record turns (${still} to ${from})`);
      menuItem('controls-play-pause')?.click();
      s = await waitFor(st, v => v.paused && v.state === 'still', { timeout: 20000 });
      const rest = [await execN(turned), s.frames];
      await sleep(500);
      const after = [await execN(turned), (await execN(st)).frames];
      check(s.paused && s.state === 'still' && JSON.stringify(rest) === JSON.stringify(after), `paused it stands still, and nothing is drawn (${rest} then ${after})`);
      menuItem('controls-play-pause')?.click();
      await waitFor(st, v => !v.paused);
      await pickLook('Full Cover');
    }
    for (const [w, h] of [[561, 700], [400, 640], [380, 180]]) {
      mainWindow.setContentSize(w, h);
      await waitFor(`innerWidth`, v => v === w, { timeout: 1500 });
      await sleep(500);
      const out = await execN(`[...document.querySelectorAll('.nx-now button, .nx-now input, .nx h1')].filter(e => e.offsetParent && getComputedStyle(e).display !== 'none').map(e => [e.className || e.tagName, e.getBoundingClientRect()]).filter(([, r]) => r.width && (r.left < 0 || r.right > innerWidth + 0.5 || r.top < 0 || r.bottom > innerHeight + 0.5)).map(([n]) => n)`);
      check(out.length === 0, `at ${w}x${h} every control is inside the window (${out.join(', ')})`);
    }
    mainWindow.setContentSize(1200, 760);
    await execN(`(() => { const i = document.querySelector('.nx-buttons-l input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '0.3'); i.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`);
    s = await waitFor(st, v => Math.abs(v.volume - 0.3) < 0.01);
    check(Math.abs(s.volume - 0.3) < 0.01, `the volume slider sets the sound (${s.volume})`);
    // While a song plays only its line is drawn again, not the bar and the page around it (graphics memory).
    {
      const dbg = mainWindow.webContents.debugger;
      let tree = [];
      const heard = (_, method, params) => { if (method === 'LayerTree.layerTreeDidChange' && params.layers) tree = params.layers; };
      dbg.attach('1.3'); dbg.on('message', heard);
      try {
        await dbg.sendCommand('DOM.enable'); await dbg.sendCommand('LayerTree.enable');
        await execN(`window.__sonusTest.setView('library'); 0`);
        await sleep(1500); // (the page has slid in)
        const was = new Map(tree.map((l) => [l.layerId, l.paintCount]));
        await sleep(1500);
        const painted = [];
        for (const l of tree) if (l.paintCount > (was.get(l.layerId) ?? 0)) painted.push([(await dbg.sendCommand('DOM.describeNode', { backendNodeId: l.backendNodeId })).node.attributes?.join(' ') ?? '', l.paintCount - was.get(l.layerId)]);
        check(painted.length === 1 && painted[0][0].includes('nx-seek') && painted[0][1] > 2, `while a song plays only its line is drawn again (${JSON.stringify(painted)})`);
        await execN(`window.__sonusTest.setView('now_playing'); 0`);
        await waitFor(st, v => v.page === 'now');
      } finally { dbg.off('message', heard); dbg.detach(); }
    }
    await execN(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); 0`);
    await waitFor(st, v => v.paused);
    if (webgl) {
      s = await waitFor(st, v => v.state === 'still', { timeout: 20000 });
      const before = s.frames;
      await sleep(1000);
      s = await execN(st);
      check(s.state === 'still' && s.frames === before, `paused, nothing is drawn (${s.state}, ${s.frames - before} frames in a second)`);
      // Behind a page there is only soft light: a quarter of the pixels, until a cover shows again.
      const wide = () => execN(`document.querySelector('.nx-stage').width`);
      const whole = await wide();
      await execN(`window.__sonusTest.setView('library'); 0`);
      await waitFor(st, v => v.page !== 'now' && v.state === 'still', { timeout: 20000 });
      const behind = await wide();
      const back = await execN(`new Promise((done) => { const c = document.querySelector('.nx-stage'), out = [], until = performance.now() + 5000; let n = Number(c.dataset.frames); window.__sonusTest.setView('now_playing');
        const look = () => { const f = Number(c.dataset.frames); if (document.querySelector('.nx').dataset.page === 'now' && f !== n) { n = f; out.push([c.width, c.dataset.state]); } if (out.length < 4 && performance.now() < until) requestAnimationFrame(look); else done(out); }; look(); })`);
      check(behind === Math.ceil(whole / 2) && back.length === 4 && back.every(([w]) => w === whole), `behind a page the light is half as wide, and whole again from the cover's first frame (${whole}, ${behind}, ${back.map(([w]) => w)})`);
      check(back.length === 4 && back.slice(1).every(([, state]) => state === 'moving'), `and the cover still glides in (${back.map(([, state]) => state)})`);
      await waitFor(st, v => v.state === 'still', { timeout: 20000 });
      // The graphics card can lose everything (sleep, a driver's restart): the cover is read again.
      const light = async () => { const b = (await mainWindow.webContents.capturePage({ x: 420, y: 60, width: 200, height: 200 })).toBitmap(); let n = 0; for (let i = 0; i < b.length; i += 4) n += b[i] + b[i + 1] + b[i + 2]; return n / (b.length / 4) / 3; };
      const lit = await light();
      await execN(`(() => { const x = document.querySelector('.nx-stage').getContext('webgl2').getExtension('WEBGL_lose_context'); x.loseContext(); setTimeout(() => x.restoreContext(), 300); return 0; })()`);
      let again = 0;
      for (let i = 0; i < 40 && Math.abs(again - lit) > 6; i++) { await sleep(150); again = i > 4 ? await light() : 0; }
      check(lit > 12 && Math.abs(again - lit) <= 6, `after the graphics card loses it, the cover comes back (light ${lit.toFixed(0)}, then ${again.toFixed(0)})`);
    }
    menuItem('view-new-design').click();
    s = await waitFor(st, v => v.isOld && !v.isNew);
    await sleep(300);
    s = await execN(st);
    const view = await execN(`window.__sonusTest.getSession().view`);
    check(s.isOld && s.cur === 3 && s.paused && s.volume === 1, `and back: the old design, the same song, full sound (${JSON.stringify(s)})`);
    check(view === 'home', `on the page it was left at (${view})`);
    check(glass.at(-1) === 'under-window', `with its glass (${JSON.stringify(glass)})`);
    check(await waitLook('classic') === 'classic', 'and a see-through window at the next launch');
    mainWindow.setVibrancy = setVibrancy;
  } catch (err) {
    failures.push(`new design error: ${err.stack || err}`);
  }

  // ── Timed lyrics in the new design: the line being sung lights, the words follow ──────────
  if (wants('lyrics')) try {
    const execY = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const menuItem = (id) => Menu.getApplicationMenu().getMenuItemById(id);
    const file = (n) => path.join(app.getPath('userData'), `smoke-words-${n}`);
    const files = ['1.mp3', '2.mp3', '3.flac', '4.wav'].map(file);
    for (const f of files.slice(0, 2)) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    // FLAC and WAV: 20 seconds of silence (a FLAC with no sound in it: read here, never played)
    const wav = Buffer.alloc(44 + 320000);
    wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(320000, 40);
    await fs.writeFile(files[3], wav);
    const info = Buffer.alloc(34);
    info.writeUInt16BE(4608, 0); info.writeUInt16BE(4608, 2); info[11] = 8000 >> 4; info[12] = 0; info[13] = 0xF0; info.writeUInt32BE(160000, 14);
    await fs.writeFile(files[2], Buffer.concat([Buffer.from('fLaC'), Buffer.from([0x80, 0, 0, 34]), info]));
    await parseFilePaths(files); // (in the index before they have times, like a library from before this)
    // a line every half second from 1s, a pause at 4.5s, then one every second; far more than fit
    const code = (s) => `[00:${s.toFixed(2).padStart(5, '0')}]`;
    const lrc = (word) => [...Array.from({ length: 7 }, (_, i) => `${code(1 + i * 0.5)}${word} ${i + 1}`), code(4.5), ...Array.from({ length: 12 }, (_, i) => `${code(7 + i)}${word} ${i + 8}`)].join('\n');
    const readBack = await execY(`(async () => { const out = []; for (const [f, text] of ${JSON.stringify(files.map((f, i) => [f, lrc(i === 1 ? 'שורה' : 'Line')]))}) { const r = await window.electronAPI.writeTag(f, { lyrics: text }); const l = await window.electronAPI.readTimedLyrics(f); out.push([!!r?.success, l?.length, l?.[0]?.time, l?.filter(x => x.time === 4500 && !x.text).length]); } return out; })()`);
    check(readBack.every((r) => JSON.stringify(r) === '[true,20,1000,1]'), `MP3, FLAC and WAV give back the times they were saved with, pause included (${JSON.stringify(readBack)})`);
    const tracks = (await parseFilePaths(files)).map((t, i) => ({ ...t, title: `Words ${i + 1}` }));
    tracks[0].lyrics = null; // (as the index has a song whose words are only among its timed ones)
    mainWindow.setContentSize(1200, 760);
    if (!await execY(`!!document.querySelector('.nx')`)) menuItem('view-new-design').click();
    await waitFor(`window.__sonusTest?.look`, v => v === 'new');
    await execY(`window.__sonusTest.setLibrary(${JSON.stringify(tracks)}); window.__sonusTest.setView('library'); 0`);
    await waitFor(`document.querySelectorAll('.nx-row').length`, v => v === 4);
    await sleep(500);
    await execY(`document.querySelector('.nx-row[aria-posinset="1"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    await execY(`window.__sonusTest.setView('now_playing'); 0`);
    const st = `(() => { const a = document.querySelector('audio'), sc = document.querySelector('.nx-lyrics .lyrics-spot-scroll'), lit = [...document.querySelectorAll('.nx-lyrics [data-spot=lit]')], r = lit[0]?.getBoundingClientRect(), b = sc?.getBoundingClientRect();
      return { t: a?.currentTime, paused: !a || a.paused, timed: !!document.querySelector('.nx-lyrics [data-timed]'), lines: document.querySelectorAll('.nx-lyrics .lyrics-spot-line').length, lit: lit.map(e => e.textContent).join('|'), top: Math.round(sc?.scrollTop ?? -1), dir: document.querySelector('.nx-lyrics .lyrics-spot')?.dir, at: r ? (r.top + r.height / 2 - b.top) / b.height : null, right: r && Math.round(b.right - r.right) }; })()`;
    const seek = (s) => execY(`document.querySelector('audio').currentTime = ${s}; 0`);
    let s = await waitFor(st, v => v.timed && !v.paused);
    check(s.timed && s.lines === 19, `a song with times and no words in the index shows its lines (${JSON.stringify(s)})`);

    // in the page, from the frame each line lights: how far from its time (the light starts early)
    await seek(0);
    const moments = await execY(`new Promise((done) => { const a = document.querySelector('audio'), out = []; let was = null, gone = null; const t0 = performance.now();
      (function look() { const lit = document.querySelector('.nx-lyrics [data-spot=lit]')?.textContent ?? ''; if (lit !== was) { out.push([lit, +a.currentTime.toFixed(3), document.querySelectorAll('.nx-lyrics [data-spot=lit]').length]); was = lit; } if (a.currentTime > 7.3 || performance.now() - t0 > 20000) done(out); else requestAnimationFrame(look); })(); })`);
    const want = [...Array.from({ length: 7 }, (_, i) => [`Line ${i + 1}`, 1 + i * 0.5]), ['', 4.5], ['Line 8', 7]];
    const from = moments.findIndex((m) => m[0] === 'Line 1'), heard = moments.slice(from);
    const off = want.map(([, t], i) => (heard[i]?.[1] ?? 99) - t);
    metrics.lyricsLateMs = Math.round(Math.max(...off) * 1000);
    check(from >= 0 && want.every(([text], i) => heard[i]?.[0] === text && heard[i][2] <= 1), `each line lights alone, in turn, and none in the pause (${JSON.stringify(moments)})`);
    check(off.every((o) => o > -0.45 * SLOW && o < 0.1 * (SLOW - 1)), `before the voice, and not long before (${off.map((o) => Math.round(o * 1000)).join(', ')} ms)`);

    // light and glide are ours, 60 a second: a CSS transition or a smooth scroll draws at the display's full rate
    await execY(`document.querySelector('audio').loop = true; 0`);
    await seek(8.5);
    const motion = await execY(`new Promise((done) => { const a = document.querySelector('audio'), names = new Set(); let steps = 0; const t0 = performance.now();
      const o = new MutationObserver((l) => { if (l.some(m => m.target.style.opacity)) steps++; }); o.observe(document.querySelector('.nx-lyrics'), { attributes: true, attributeFilter: ['style'], subtree: true });
      (function look() { for (const x of document.getAnimations()) if (x.playState === 'running' && x.effect?.target?.closest?.('.lyrics-spot')) names.add(x.transitionProperty || x.animationName); if (performance.now() - t0 > 3000) { o.disconnect(); done({ names: [...names], steps, t: a.currentTime }); } else setTimeout(look, 15); })(); })`);
    metrics.lyricsStepsPerLine = Math.round(motion.steps / 3);
    check(motion.names.length === 0 && motion.steps > 6 && motion.steps <= 90, `three or four new lines take about 17 frames each, and no CSS transition (${JSON.stringify(motion)})`);
    await seek(12.3);
    s = await waitFor(st, v => v.lit === 'Line 13' && Math.abs(v.at - 0.42) < 0.04);
    check(s.lit === 'Line 13' && Math.abs(s.at - 0.42) < 0.04, `after a jump the words glide to the line, a little above the middle (${JSON.stringify(s)})`);

    // paused: nothing moves, and no timer is left behind
    await execY(`document.querySelector('audio').pause(); 0`);
    await waitFor(st, v => v.paused);
    await seek(15.2);
    s = await waitFor(st, v => v.lit === 'Line 16');
    check(s.lit === 'Line 16', `a jump while paused lights its line (${s.lit})`);
    await sleep(1300);
    check((await execY(st)).lit === 'Line 16', 'and it stays there');
    // scrolled by hand, with a real wheel
    const box = await execY(`(() => { const r = document.querySelector('.nx-lyrics').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    await waitFor(st, v => Math.abs(v.at - 0.42) < 0.04);
    const before = (await execY(st)).top;
    for (let i = 0; i < 6; i++) { mainWindow.webContents.sendInputEvent({ type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY: 120 }); await sleep(30); }
    s = await waitFor(st, v => v.top < before - 150);
    await sleep(400);
    const put = (await execY(st)).top;
    await seek(7.2);
    await execY(`document.querySelector('audio').play(); 0`);
    s = await waitFor(st, v => v.lit === 'Line 9');
    check(put < before - 150 && Math.abs(s.top - put) <= 2 && s.lit === 'Line 9', `scrolled by hand the words stay where they were put, and the light goes on (${before} → ${put} → ${s.top}, ${s.lit})`);
    s = await waitFor(st, v => Math.abs(v.at - 0.42) < 0.04 && Math.abs(v.top - put) > 20, { timeout: 8000 });
    check(Math.abs(s.at - 0.42) < 0.04, `a few seconds later they follow the song again (${JSON.stringify(s)})`);

    // a click on a line goes to it, and Space is still Play
    await execY(`document.querySelector('audio').pause(); 0`);
    const target = await execY(`(() => { const e = [...document.querySelectorAll('.nx-lyrics .lyrics-spot-line')].find(e => e.dataset.spot === 'dim' && e.getBoundingClientRect().top > 250 && e.getBoundingClientRect().bottom < innerHeight - 150); const r = e.getBoundingClientRect(); return { text: e.textContent, x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2) }; })()`);
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) mainWindow.webContents.sendInputEvent({ type, x: target.x, y: target.y, button: 'left', clickCount: 1 });
    s = await waitFor(st, v => v.lit === target.text);
    const n = Number(target.text.split(' ')[1]), goal = n < 8 ? 0.5 + n * 0.5 : n - 1;
    check(s.lit === target.text && Math.abs(s.t - goal) < 0.1, `a click on a line goes to it ("${target.text}" at ${goal}s: ${s.t}s, "${s.lit}")`);
    for (const type of ['keyDown', 'keyUp']) mainWindow.webContents.sendInputEvent({ type, keyCode: 'Space' });
    s = await waitFor(st, v => !v.paused);
    check(!s.paused && s.t > goal - 0.1, `and Space plays on from there (${JSON.stringify(s)})`);

    // saving the playing song opens its sound again: the light must not jump to the start and back
    await seek(9.2);
    await waitFor(st, v => v.lit === 'Line 10');
    const seen = await execY(`(async () => { const seen = new Set(), low = { top: 1e9 }; let on = true; (function look() { seen.add(document.querySelector('.nx-lyrics [data-spot=lit]')?.textContent ?? 'none'); low.top = Math.min(low.top, document.querySelector('.nx-lyrics .lyrics-spot-scroll')?.scrollTop ?? 0); if (on) requestAnimationFrame(look); })();
      const r = await window.electronAPI.writeTag(${JSON.stringify(files[0])}, { title: 'Words saved' }); await new Promise(r => setTimeout(r, 900)); on = false; return { ok: !!r?.success, seen: [...seen], top: low.top }; })()`);
    check(seen.ok && seen.seen.every((l) => /^Line (9|1\d)$/.test(l)) && seen.top > 50, `saving the playing song doesn't send the light to the start (${JSON.stringify(seen)})`);

    // Hebrew, from the right; then a song without times looks as it always did
    await execY(`document.querySelector('audio').loop = true; 0`);
    menuItem('controls-next').click();
    await waitFor(st, v => v.dir === 'rtl');
    await execY(`document.querySelector('audio').loop = true; 0`);
    await seek(8.1);
    s = await waitFor(st, v => v.lit === 'שורה 9');
    check(s.dir === 'rtl' && s.lit === 'שורה 9' && s.timed, `Hebrew lines light too, from the right (${JSON.stringify(s)})`);
    await execY(`document.querySelector('audio').pause(); 0`); // (two saves at once would cut the first one's play() short)
    await execY(`window.electronAPI.writeTag(${JSON.stringify(files[1])}, { lyrics: '' }).then(() => window.electronAPI.writeTag(${JSON.stringify(files[1])}, { lyrics: 'plain one\\nplain two' }))`);
    s = await waitFor(st, v => v.lines === 2 && !v.timed);
    check(s.lines === 2 && !s.timed, `words without times are the reading light they always were (${JSON.stringify(s)})`);
    if (await execY(`!!document.querySelector('.nx')`)) menuItem('view-new-design').click();
    await waitFor(`window.__sonusTest?.look`, v => v !== 'new');
  } catch (err) {
    failures.push(`timed lyrics error: ${err.stack || err}`);
  }

  // ── The new design's Library: the sidebar, the list, the player bar ──────────────────────
  // ── The wall of covers (src/next/wall.js). Drawn by the graphics card: its canvas says what it did
  // (data-frames, data-covers), the cover pointed at is named for screen readers, and that is what is read here.
  if (wants('wall')) try {
    const execW = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const menuItem = (id) => Menu.getApplicationMenu().getMenuItemById(id);
    const ALBUMS = 400, source = path.join(app.getPath('userData'), 'smoke-wall.mp3');
    await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), source);
    const files = Array.from({ length: ALBUMS * 2 }, (_, n) => path.join(app.getPath('userData'), `smoke-wall-${String(n).padStart(3, '0')}.mp3`));
    for (const f of files) await fs.link(source, f);
    const one = (await parseFilePaths(files.slice(0, 1)))[0];
    const three = (n) => String(n).padStart(3, '0');
    // (two songs each, the second first in the library; album 000 was added last, so it stands first)
    const parsed = files.map((filePath, n) => { const a = n >> 1; return { ...one, filePath, title: `Song ${three(a)} ${n % 2 ? 'one' : 'two'}`, trackNumber: n % 2 ? '1' : '2', artist: `Artist ${a % 30}`, albumArtist: '', album: `Album ${three(a)}`, dateAdded: 1e12 - a * 1e8 }; });
    mainWindow.setContentSize(900, 600);
    if (await execW(`window.__sonusTest.getSession().isShuffle`)) menuItem('controls-shuffle').click();
    await execW(`localStorage.removeItem('sonus.next'); 0`);
    if (!await execW(`!!document.querySelector('.nx')`)) menuItem('view-new-design').click();
    await waitFor(`window.__sonusTest?.look`, v => v === 'new');
    await execW(`window.__sonusTest.setLibrary(${JSON.stringify(parsed)}); window.__sonusTest.setView('wall'); 0`);
    const st = `(() => { const a = document.querySelector('audio'), nx = document.querySelector('.nx'), c = document.querySelector('.nx-stage'); return { page: nx?.dataset.page, state: c.dataset.state, frames: Number(c.dataset.frames), covers: c.dataset.covers === undefined ? null : Number(c.dataset.covers),
      at: document.querySelector('#nx-wall-at')?.getAttribute('aria-label')?.slice(0, 9) ?? null, of: Number(document.querySelector('.nx-wall-room')?.getAttribute('aria-label').replace(/\\D/g, '') || 0), line: Number(document.querySelector('.nx-ruler')?.getAttribute('aria-valuenow') ?? -1), cur: a ? Number((a.src.match(/smoke-wall-(\\d{3})/) || [])[1]) : null, query: document.querySelector('.nx-field input')?.value, menu: !!document.querySelector('.nx-menu') }; })()`;
    const key = async (keyCode, modifiers = []) => { for (const type of ['keyDown', ...(keyCode.length === 1 && !modifiers.length ? ['char'] : []), 'keyUp']) mainWindow.webContents.sendInputEvent({ type, keyCode, modifiers }); await sleep(80); };
    const mouse = (type, p, more) => mainWindow.webContents.sendInputEvent({ type, x: Math.round(p.x), y: Math.round(p.y), button: 'left', clickCount: 1, ...more });
    const still = { timeout: 45000 * SLOW };
    let s = await waitFor(st, v => v.page === 'wall' && v.covers > 20 && v.state === 'still', still);
    check(s.page === 'wall' && s.of === ALBUMS && s.covers > 20 && s.covers <= 120, `the wall has one cover for each album, and only those around the view are on the graphics card (${s.of} albums, ${s.covers} covers)`);
    await sleep(700);
    const later = await execW(st);
    check(s.state === 'still' && later.frames === s.frames, `at rest, with nothing playing, nothing is drawn (${later.frames - s.frames} frames)`);

    // pointing, and the way to a cover by pointer
    const middle = { x: 570, y: 280 };
    mouse('mouseMove', { x: middle.x - 4, y: middle.y }); mouse('mouseMove', middle);
    s = await waitFor(st, v => !!v.at && v.state === 'still', still);
    check(/^Album \d{3}$/.test(s.at), `the cover pointed at is named (${s.at})`);
    const pointed = Number(s.at.slice(6));
    mouse('mouseDown', middle); mouse('mouseUp', middle);
    s = await waitFor(st, v => v.page === 'now' && v.cur !== null, still);
    check(s.page === 'now' && s.cur === pointed * 2 + 1, `a click plays that album from its first song (album ${pointed}, file ${s.cur})`);
    const queue = await execW(`window.__sonusTest.getQueue().paths.length`);
    check(queue === 2, `and the album is the list that plays (${queue} songs)`);
    s = await waitFor(st, v => v.covers === null, still);
    check(s.covers === null, `once the wall is left its covers are given back (${s.covers})`);
    await execW(`document.querySelector('audio').pause(); 0`);

    // moving it, and coming back to the same place
    await execW(`document.querySelector('[aria-label=Library]').click(); 0`);
    await waitFor(st, v => v.page === 'wall' && v.covers > 20, still);
    mouse('mouseMove', { x: 800, y: 400 });
    for (let i = 0; i < 12; i++) { mainWindow.webContents.sendInputEvent({ type: 'mouseWheel', x: 570, y: 280, deltaX: 0, deltaY: -400, canScroll: true }); await sleep(20); }
    const moved = await waitFor(st, v => v.line > 10 && v.state === 'still', still);
    check(moved.line > 10 && moved.covers <= 120, `the wheel moves along the wall (${moved.line}% of the way, ${moved.covers} covers held)`);
    // with the pointer resting on it, as it is for anyone scrolling: other covers come under it all the time
    mouse('mouseMove', middle);
    const drawn = await execW(`(async () => { const c = document.querySelector('.nx-stage'), room = document.querySelector('.nx-wall-room'), from = Number(c.dataset.frames); let n = 0; const until = performance.now() + ${2500 * SLOW}; while (performance.now() < until || n < 20) { await new Promise(requestAnimationFrame); n++; room.dispatchEvent(new WheelEvent('wheel', { deltaX: n % 40 < 20 ? 90 : -90 })); } return { n, drawn: Number(c.dataset.frames) - from }; })()`);
    check(drawn.drawn > 3 && drawn.drawn <= drawn.n + 2, `it is drawn at most once for each frame of the display (${drawn.drawn} drawings in ${drawn.n} frames)`);
    Object.assign(moved, await waitFor(st, v => v.state === 'still', still));
    await sleep(400);
    const songs = await execW(`(() => { const r = document.querySelector('[data-place=songs]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    mouse('mouseMove', songs); mouse('mouseDown', songs); mouse('mouseUp', songs);
    s = await waitFor(st, v => v.page === 'songs');
    check(s.page === 'songs', `the sidebar is in front of the covers: a click on it opens its page (${s.page})`);
    await key('[', ['meta']);
    s = await waitFor(st, v => v.page === 'wall' && v.line === moved.line, still);
    check(s.page === 'wall' && s.line === moved.line, `and back is the same place on the wall (${s.line}%, was ${moved.line}%)`);

    // keys
    await execW(`document.querySelector('.nx-wall-room').focus(); 0`);
    await key('Home'); s = await waitFor(st, v => v.at === 'Album 000');
    for (const k of ['Right', 'Down', 'Down', 'Down', 'Down', 'Down']) await key(k);
    s = await waitFor(st, v => v.at === 'Album 009' && v.state === 'still', still);
    check(s.at === 'Album 009', `the arrows go from cover to cover, and stop at the last row (${s.at})`);
    const tag = await execW(`(() => { const t = document.querySelector('.nx-tag').getBoundingClientRect(), b = document.querySelector('.nx-bar').getBoundingClientRect(); return { bottom: Math.round(t.bottom), bar: Math.round(b.top) }; })()`); // (16px above the bar is where the tag is held back, over a cover that the bar hides)
    check(tag.bottom < tag.bar - 18, `the last row comes up clear of the player bar (${JSON.stringify(tag)})`);
    await key('End'); s = await waitFor(st, v => v.at === `Album ${ALBUMS - 1}` && v.line === 100 && v.state === 'still', still);
    check(s.at === `Album ${ALBUMS - 1}` && s.line === 100, `End is the last cover (${s.at}, ${s.line}%)`);

    // searching deals only what matches; Escape gives the wall back where it was
    for (const c of '037') await key(c);
    s = await waitFor(st, v => v.of === 1);
    check(s.query === '037' && s.of === 1, `typing finds an album ("${s.query}", ${s.of} cover)`);
    await key('Escape');
    s = await waitFor(st, v => v.of === ALBUMS && v.line === 100, still);
    check(s.of === ALBUMS && s.line === 100, `and Escape brings the wall back to where it was (${s.of}, ${s.line}%)`);

    // the graphics card may lose everything: the wall comes back by itself
    // (the covers' edges are the only strong contrast there, so that is what is measured)
    const seen = async () => { const shot = await mainWindow.webContents.capturePage({ x: 330, y: 110, width: 400, height: 200 }), d = shot.toBitmap(); let sum = 0, sq = 0; const n = d.length / 4; for (let i = 0; i < d.length; i += 4) { sum += d[i + 1]; sq += d[i + 1] ** 2; } return Math.sqrt(sq / n - (sum / n) ** 2); };
    const seenBefore = await seen();
    await execW(`(() => { const x = document.querySelector('.nx-stage').getContext('webgl2').getExtension('WEBGL_lose_context'); x.loseContext(); setTimeout(() => x.restoreContext(), 200); })()`);
    await sleep(600);
    s = await waitFor(st, v => v.covers > 20 && v.state === 'still', still);
    const after = await seen();
    check(s.covers > 20 && after > seenBefore * 0.5, `covers lost by the graphics card are loaded again (${s.covers}, contrast ${seenBefore.toFixed(1)} then ${after.toFixed(1)})`);
    for (const [w, h] of [[861, 640], [860, 640], [561, 640], [380, 640]]) {
      mainWindow.setContentSize(w, h);
      await waitFor(`innerWidth`, v => v === w, { timeout: 1500 });
      await sleep(400);
      const bad = await execW(`(() => { const all = [...document.querySelectorAll('.nx-wallbar > *, .nx-bar button')].filter(e => e.checkVisibility()).map(e => [e.className || e.tagName, e.getBoundingClientRect()]).filter(([, r]) => r.width); const out = all.filter(([, r]) => r.left < 0 || r.right > innerWidth + 0.5).map(([n]) => n); const top = all.filter(([, r]) => r.top < 70); for (let i = 1; i < top.length; i++) if (top[i][1].left < top[i - 1][1].right - 1) out.push(top[i][0] + ' on ' + top[i - 1][0]); return out; })()`);
      check(bad.length === 0, `at ${w}x${h} the bar over the wall fits (${bad.join(', ')})`);
    }
    // Up next opens beside the wall: the wall moves over, and its last cover still comes up whole
    mainWindow.setContentSize(1200, 760);
    await waitFor(`innerWidth`, v => v === 1200);
    await execW(`document.querySelector('.nx-bar [aria-label="Up next"]').click(); document.querySelector('.nx-wall-room').focus(); 0`);
    await waitFor(`!!document.querySelector('.nx-right')`, v => v);
    await key('Home'); await key('End');
    s = await waitFor(st, v => v.at === `Album ${ALBUMS - 1}` && v.line === 100 && v.state === 'still', still);
    const room = await execW(`({ tag: Math.round(document.querySelector('.nx-tag').getBoundingClientRect().right), panel: Math.round(document.querySelector('.nx-right').offsetLeft) })`);
    check(room.tag <= room.panel, `Up next beside the wall does not stand over its last cover (${JSON.stringify(room)})`);
    await execW(`document.querySelector('.nx-bar [aria-label="Up next"]').click(); 0`);
    // The window's own buttons (27 to 87px from the left, 27 to 41 from the top: NEW_LOOK_BUTTONS in main.js)
    // are inside a panel or beside it, never across its edge, and nothing is under them.
    if (process.platform === 'darwin') check(mainWindow.getWindowButtonPosition()?.x === 27, `the new design has its own place for the window's buttons (${JSON.stringify(mainWindow.getWindowButtonPosition())})`);
    for (const [w, h] of [[1200, 760], [861, 640], [860, 640], [561, 640], [380, 640], [700, 400]]) for (const view of ['wall', 'library', 'now_playing']) {
      mainWindow.setContentSize(w, h);
      await execW(`window.__sonusTest.setView('${view}'); 0`);
      await waitFor(`innerWidth === ${w} && innerHeight === ${h} && !document.getAnimations().some(a => a.playState === 'running')`, v => v, { timeout: 2500 * SLOW });
      const under = await execW(`(() => { const L = { l: 27, r: 87, t: 27, b: 41 }, out = []; for (const e of document.querySelectorAll('.nx *')) { if (!e.checkVisibility({ opacityProperty: true }) || e.closest('.nx-hidden-words')) continue; const r = e.getBoundingClientRect(); if (!r.width || r.left >= L.r + 8 || r.right <= L.l - 8 || r.top >= L.b + 6 || r.bottom <= L.t - 6) continue; const name = e.className?.baseVal ?? (e.className || e.tagName); if (e.matches('.nx-glass')) { if (r.left > L.l - 8 || r.top > L.t - 8 || r.right < L.r + 8 || r.bottom < L.b + 8) out.push(name + ' edge'); } else if (e.matches('button, input, a, [role=slider], img, h1, h2, svg') || [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())) out.push(name); } return out; })()`);
      check(under.length === 0, `the window's buttons have their own place at ${w}x${h} on ${view} (${under.slice(0, 4).join(', ')})`);
    }
    mainWindow.setContentSize(1200, 760);
    await execW(`window.__sonusTest.setView('library'); window.__sonusTest.setLibrary([]); 0`);
    menuItem('view-new-design').click();
    await waitFor(`window.__sonusTest?.look`, v => v !== 'new');
    for (const f of [source, ...files]) await fs.rm(f, { force: true });
  } catch (err) {
    failures.push('wall: ' + String(err?.stack || err));
  }

  if (wants('library')) try {
    const execL = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const menuItem = (id) => Menu.getApplicationMenu().getMenuItemById(id);
    const N = 40;
    const files = Array.from({ length: N }, (_, n) => path.join(app.getPath('userData'), `smoke-lib-${String(n).padStart(2, '0')}.mp3`));
    for (const f of files) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    const one = (await parseFilePaths(files.slice(0, 1)))[0];
    // (titles run backwards, so that My order and Title differ)
    const parsed = files.map((filePath, n) => ({ ...one, filePath, title: `Song ${String(N - n).padStart(2, '0')}`, artist: n % 2 ? 'Odd' : 'Even', album: `Album ${n % 5}`, favourite: false }));
    mainWindow.setContentSize(1200, 760);
    if (await execL(`window.__sonusTest.getSession().isShuffle`)) menuItem('controls-shuffle').click();
    for (let i = 0; i < 3 && (await execL(`window.__sonusTest.getSession().repeatMode`)) !== 'off'; i++) { menuItem('controls-repeat').click(); await sleep(100); }
    await execL(`localStorage.removeItem('sonus.next'); localStorage.removeItem('sonus.librarySort'); 0`);
    if (!await execL(`!!document.querySelector('.nx')`)) menuItem('view-new-design').click();
    await waitFor(`window.__sonusTest?.look`, v => v === 'new');
    await execL(`window.__sonusTest.act('heart', window.__sonusTest.getFavourites().map(([p]) => p), false); 0`); // (an earlier section's)
    await execL(`window.__sonusTest.setLibrary(${JSON.stringify(parsed)}); window.__sonusTest.setView('library'); 0`);
    const st = `(() => { const a = document.querySelector('audio'), nx = document.querySelector('.nx'), list = document.querySelector('.nx-list'), rows = [...document.querySelectorAll('.nx-row')];
      return { page: nx?.dataset.page, cur: a ? Number((a.src.match(/smoke-lib-(\\d\\d)/) || [])[1]) : null, paused: !a || a.paused, rows: rows.length, top: Math.round(list?.scrollTop ?? -1), names: rows.slice(0, 5).map(r => r.querySelector('b').textContent.replace('Song ', '')).join(' '),
        chosen: document.querySelectorAll('.nx-row[aria-selected=true]').length, bar: !!document.querySelector('.nx-chosen'), who: document.querySelector('.nx-who b')?.textContent, query: document.querySelector('.nx-page .nx-field input')?.value, menu: !!document.querySelector('.nx-menu'), size: window.__sonusTest.getLibrary().length, toast: document.querySelector('.nx-toast')?.textContent ?? null }; })()`;
    const key = async (keyCode, modifiers = []) => { for (const type of ['keyDown', ...(keyCode.length === 1 && !modifiers.length ? ['char'] : []), 'keyUp']) mainWindow.webContents.sendInputEvent({ type, keyCode, modifiers }); await sleep(80); };
    const box = (sel) => execL(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.left + Math.min(200, r.width / 2)), y: Math.round(r.top + r.height / 2) }; })()`);
    const mouse = (type, p, more) => mainWindow.webContents.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1, ...more });
    const click = async (sel, more) => { const p = await box(sel); mouse('mouseMove', p, more); mouse('mouseDown', p, more); mouse('mouseUp', p, more); await sleep(80); };
    const row = (n) => `.nx-row[aria-posinset="${n}"]`;
    let s = await waitFor(st, v => v.page === 'songs' && v.rows > 5);
    check(s.page === 'songs' && s.names.startsWith('40 39 38') && s.rows < N, `the Songs page shows the library in its own order, and only the rows in sight exist (${JSON.stringify(s)})`);

    // playing: the list that plays is the one shown when Play was pressed
    await sleep(500); // (the page has arrived: rows stand still)
    await execL(`document.querySelector('${row(2)}').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    s = await waitFor(st, v => v.cur === 1 && !v.paused);
    check(s.cur === 1 && s.who === 'Song 39', `a double-click plays it, and the player bar names it (song ${s.cur}, "${s.who}")`);
    await execL(`document.querySelector('audio').loop = true; 0`);
    await click('[data-sort=title]');
    s = await waitFor(st, v => v.names.startsWith('01 02'));
    check(s.names.startsWith('01 02 03'), `a click on a heading sorts by it (${s.names})`);
    menuItem('controls-next').click();
    s = await waitFor(st, v => v.cur !== 1);
    check(s.cur === 2, `and what plays next is still the list it was started from (song ${s.cur})`);
    await execL(`document.querySelector('audio').loop = true; 0`);
    await click('[data-sort=title]'); s = await waitFor(st, v => v.names.startsWith('40'));
    await click('[data-sort=title]');
    const sorted = await execL(`document.querySelector('[data-sort=title]').hasAttribute('data-on')`);
    check(s.names.startsWith('40 39') && !sorted, `again turns it round, and once more is My order (${s.names}, still sorted: ${sorted})`);

    // finding
    await execL(`document.querySelector('.nx-list').focus(); 0`);
    for (const c of '07') await key(c);
    s = await waitFor(st, v => v.rows === 1);
    check(s.query === '07' && s.rows === 1 && s.names === '07', `typing on the page searches it, first letter included ("${s.query}", ${s.rows} row)`);
    await key('Escape'); s = await waitFor(st, v => v.query === '');
    check(s.query === '' && s.rows > 5 && s.page === 'songs', `Escape empties the search (${s.query})`);

    // choosing many
    await click(row(3)); await click(row(6), { modifiers: ['shift'] });
    s = await waitFor(st, v => v.chosen === 4 && v.bar);
    check(s.chosen === 4 && s.bar, `⇧-click chooses a run, and the bar for many songs appears (${s.chosen})`);
    await execL(`[...document.querySelectorAll('.nx-chosen button')].find(b => b.textContent === 'Favourite').click(); 0`);
    const loved = await waitFor(`window.__sonusTest.getFavourites().length`, v => v === 4);
    check(loved === 4, `its Favourite marks them all (${loved})`);

    // carrying them: between two rows, and to the sidebar
    const carry = async (from, to) => { const a = await box(from), b = typeof to === 'string' ? await box(to) : to; mouse('mouseMove', a); mouse('mouseDown', a); for (const k of [0.1, 0.3, 0.6, 0.9, 1, 1]) { mouse('mouseMove', { x: Math.round(a.x + (b.x - a.x) * k), y: Math.round(a.y + (b.y - a.y) * k) }, { modifiers: ['leftButtonDown'] }); await sleep(60); } await waitFor(`!!document.querySelector('.nx-carried')${typeof to === 'string' ? ` && !!document.querySelector('${to}[data-over]')` : ''}`, v => v, { timeout: 5000 * SLOW }); await sleep(150 * SLOW); const held = await execL(`document.querySelector('.nx-carried')?.textContent ?? null`); mouse('mouseUp', b); await sleep(200); return held; };
    const first = await box(row(1));
    const held = await carry(row(4), { x: first.x, y: first.y - 26 });
    s = await waitFor(st, v => v.names.startsWith('38'));
    check(held === '4 songs' && s.names === '38 37 36 35 40', `songs chosen together are carried together, and dropped before the first ("${held}", ${s.names})`);
    await key('Escape'); await waitFor(st, v => v.chosen === 0);
    await carry(row(5), '[data-place=favourites]');
    const loved5 = await waitFor(`window.__sonusTest.getFavourites().length`, v => v === 5);
    check(loved5 === 5 && (await execL(st)).names === '38 37 36 35 40', `a song dropped on Favourites is one, and stays where it was (${loved5})`);

    // removing, and Undo on the message
    await click(row(5)); await key('Delete');
    s = await waitFor(st, v => v.size === N - 1 && !!v.toast);
    check(s.size === N - 1 && /Undo/.test(s.toast), `Delete removes the song, and the message has Undo (${s.size}, "${s.toast}")`);
    await execL(`document.querySelector('.nx-toast button').click(); 0`);
    s = await waitFor(st, v => v.size === N);
    check(s.size === N && s.names === '38 37 36 35 40', `which puts it back where it was (${s.names})`);

    // the menu, then Escape one thing at a time
    await click(row(2)); await click(row(3), { modifiers: ['shift'] });
    const at = await box(row(2));
    mouse('mouseDown', at, { button: 'right' }); mouse('mouseUp', at, { button: 'right' });
    await execL(`document.querySelector('${row(2)}').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 500, clientY: 200 })); 0`);
    s = await waitFor(st, v => v.menu);
    const items = await execL(`[...document.querySelectorAll('.nx-menu button')].map(b => b.textContent)`);
    check(items.includes('Play 2 songs next'), `a right-click opens the menu for all the songs chosen (${items.join(', ')})`);
    await key('Escape'); s = await waitFor(st, v => !v.menu);
    check(!s.menu && s.chosen === 2, `Escape closes the menu only (${s.chosen} still chosen)`);
    await key('Escape'); s = await waitFor(st, v => v.chosen === 0);
    check(s.chosen === 0 && s.page === 'songs', `then the selection (${s.chosen})`);

    // places: back to the same spot, now and after a relaunch
    await execL(`document.querySelector('.nx-list').scrollTop = 900; 0`);
    await sleep(400);
    await click('[data-place=favourites]');
    s = await waitFor(st, v => v.page === 'favourites' && v.rows === 5);
    check(s.rows === 5, `Favourites shows them (${s.rows})`);
    await sleep(500);
    await key('[', ['meta']);
    s = await waitFor(st, v => v.page === 'songs' && v.top === 900);
    check(s.page === 'songs' && s.top === 900, `⌘[ goes back, to the same spot (${s.page}, ${s.top})`);
    await execL(`window.__sonusTest.setView('now_playing'); 0`);
    await waitFor(st, v => v.page === 'now');
    await sleep(300);
    menuItem('controls-go-to-current').click();
    const inSight = await waitFor(`(() => { const r = document.querySelector('.nx-row[aria-current]')?.getBoundingClientRect(), l = document.querySelector('.nx-list')?.getBoundingClientRect(); return !!r && r.top >= l.top && r.bottom <= l.bottom; })()`, v => v === true);
    check(inSight, 'Go to Current Song opens the list on it');

    // nothing runs off the window, or onto something else, as it gets narrower
    for (const [w, h] of [[1000, 640], [861, 640], [860, 640], [561, 640], [380, 640]]) {
      mainWindow.setContentSize(w, h);
      await waitFor(`innerWidth`, v => v === w, { timeout: 1500 });
      await sleep(400);
      const bad = await execL(`(() => { const seen = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: false }); const all = [...document.querySelectorAll('.nx-bar button, .nx-bar input, .nx-page > header button, .nx-page > header input, .nx-cols button, .nx-side button')].filter(seen).map(e => [e.className || e.getAttribute('aria-label') || e.textContent, e.getBoundingClientRect()]).filter(([, r]) => r.width);
        const out = all.filter(([, r]) => r.left < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5).map(([n]) => n);
        for (let i = 0; i < all.length; i++) for (let k = i + 1; k < all.length; k++) { const a = all[i][1], b = all[k][1]; if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 8 && !/field|Search|^nx-who/.test(all[i][0] + all[k][0])) out.push(all[i][0] + ' on ' + all[k][0]); } return out; })()`);
      check(bad.length === 0, `at ${w}x${h} every control is inside the window and off the others (${bad.join(', ')})`);
    }
    await execL(`document.querySelector('h1 .nx-drop').click(); 0`);
    const places = await waitFor(`[...document.querySelectorAll('.nx-menu button')].map(b => b.textContent).join(', ')`, v => !!v);
    check(/^Listen, (Wall, )?Songs, Albums, Artists, Genres, Favourites, New Set, Search everything…, Add music…$/.test(places), `in a narrow window the page's name is the menu of places (${places})`);
    await key('Escape');
    mainWindow.setContentSize(1200, 760);
    await sleep(300);
    const running = await execL(`document.getAnimations().filter(a => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity).length`);
    check(running === 0, `and no endless CSS animation runs (${running})`);
    await execL(`document.querySelector('audio')?.pause(); window.__sonusTest.setLibrary([]); 0`);
    menuItem('view-new-design').click();
    await waitFor(`window.__sonusTest?.look`, v => v !== 'new');
    for (const f of files) await fs.rm(f, { force: true });
  } catch (err) {
    failures.push(`new library error: ${err.stack || err}`);
  }

  // ── One change for many songs (smokeCare.mjs) ────────────────────────────
  if (wants('care')) try {
    const { smokeCare } = await import('./smokeCare.mjs');
    await smokeCare({ mainWindow, editorWindow: getTagEditorWindow, fixture: path.join(__dirname, '..', 'test-fixture.mp3'), check, metrics, waitFor, sleep, parse: parseFilePaths });
  } catch (err) {
    failures.push(`care error: ${err.stack || err}`);
  }

  // ── Listen (smokeListen.mjs) ────────────────────────────
  if (wants('listen')) try {
    const { smokeListen } = await import('./smokeListen.mjs');
    await smokeListen({ mainWindow, fixture: path.join(__dirname, '..', 'test-fixture.mp3'), check, waitFor, sleep, parse: parseFilePaths });
  } catch (err) {
    failures.push(`listen error: ${err.stack || err}`);
  }

  // ── The new design's first launch and Add Music (smokeAdd.mjs) ────────────
  if (wants('addmusic')) try {
    const { smokeAdd } = await import('./smokeAdd.mjs');
    await smokeAdd({ mainWindow, fixture: path.join(__dirname, '..', 'test-fixture.mp3'), check, metrics, waitFor, sleep });
  } catch (err) { failures.push(`addmusic threw: ${err.stack}`); }

  // ── The new design's Chill Mode (smokeChill.mjs) ──────────────────────────
  if (wants('chill')) try {
    const { smokeChill } = await import('./smokeChill.mjs');
    await smokeChill({ mainWindow, parseFilePaths, fixture: path.join(__dirname, '..', 'test-fixture.mp3'), check, metrics, waitFor, sleep, SLOW });
  } catch (err) { failures.push(`chill threw: ${err.stack}`); }

  // ── The new design's Tag Editor (smokeTags.mjs) ───────────────────────────
  if (wants('tags')) try {
    const { smokeTags } = await import('./smokeTags.mjs');
    await smokeTags({ mainWindow, openTagEditor, getTagEditorWindow, parseFilePaths, fixture: path.join(__dirname, '..', 'test-fixture.mp3'), check, metrics, waitFor, sleep, SLOW });
  } catch (err) {
    failures.push(`tags error: ${err.stack || err}`);
    getTagEditorWindow()?.destroy();
  }

  // ── The small player: a window of its own (smokeSmall.mjs) ──
  if (wants('small')) try {
    const { smokeSmall } = await import('./smokeSmall.mjs');
    await smokeSmall({ mainWindow, smallPlayer, getStripWindow, dockMenu, parseFilePaths, fixture: path.join(__dirname, '..', 'test-fixture.mp3'), check, metrics, waitFor, sleep, SLOW });
  } catch (err) {
    failures.push(`small error: ${err.stack || err}`);
    await smallPlayer.close();
  }

  // ── Search everything (⌘K) and Start Mix in the new design: what is found, where it leads, and that a
  // mix asks the internet only when someone starts one. (The services are played by the page's own fetch.) ──
  if (wants('find')) try {
    const execF = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const menuItem = (id) => Menu.getApplicationMenu().getMenuItemById(id);
    const N = 12;
    const files = Array.from({ length: N }, (_, n) => path.join(app.getPath('userData'), `smoke-fi-${n}.mp3`));
    for (const f of files) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    const one = (await parseFilePaths(files.slice(0, 1)))[0];
    const parsed = files.map((filePath, n) => ({ ...one, filePath, title: ['Gold', 'River', 'Marigold', 'Stone', 'שלום', 'Lamp', 'Moss', 'Fern', 'Dune', 'Reef', 'Kelp', 'Golden Hour'][n], artist: n < 4 ? 'Goldie Moon' : n < 8 ? 'Nell Ash' : 'Ivo Lane',
      album: n < 4 ? 'First Light' : '', albumArtist: '', genre: n < 6 ? 'Folk' : 'Jazz', year: n === 5 ? '' : String(1988 + n), bitrate: n % 2 ? 950 : 320, lyrics: 'la' }));
    mainWindow.setContentSize(1100, 700);
    if (await execF(`window.__sonusTest.getSession().isShuffle`)) menuItem('controls-shuffle').click();
    await execF(`localStorage.removeItem('sonus.next'); 0`);
    if (!await execF(`!!document.querySelector('.nx')`)) menuItem('view-new-design').click();
    await waitFor(`window.__sonusTest?.look`, v => v === 'new');
    await execF(`window.__asked = []; window.__real = window.fetch; window.fetch = (u, ...a) => { if (!/^https/.test(String(u))) return window.__real(u, ...a); window.__asked.push(String(u)); return Promise.reject(new TypeError('offline')); };
      window.__sonusTest.setLibrary(${JSON.stringify(parsed)}); window.__sonusTest.setView('albums'); 0`);
    const st = `(() => { const q = (s) => document.querySelector(s), all = (s) => [...document.querySelectorAll(s)], a = q('audio'), d = q('.nx-dialog'), pane = q('.nx-pane')?.getBoundingClientRect();
      return { page: q('.nx')?.dataset.page, head: q('.nx-what h1')?.textContent ?? null, facts: q('.nx-what p')?.textContent ?? null, rows: all('.nx-row .nx-name b').map(b => b.textContent), none: q('.nx-none')?.textContent ?? null, lit: q('.nx-place[aria-current]')?.dataset.place,
        open: !!d, typed: q('.nx-finder input')?.value ?? null, typing: !!document.activeElement?.closest('.nx-finder'), heads: all('.nx-finder h2').map(h => h.textContent), hits: all('.nx-hit').map(h => h.querySelector('b').textContent), at: q('.nx-hit[aria-selected=true] b')?.textContent ?? null, chips: all('.nx-finder .nx-chip').map(c => c.textContent),
        region: d ? getComputedStyle(d).webkitAppRegion : null, fits: pane ? pane.left >= 8 && pane.right <= innerWidth - 8 && pane.bottom <= innerHeight - 8 : null, active: document.activeElement?.className,
        chosen: q('.nx-row[aria-selected=true] .nx-name b')?.textContent ?? null, cur: a ? Number((a.src.match(/smoke-fi-(\\d+)/) || [])[1]) : null, asked: window.__asked.length, moving: document.getAnimations().some(x => x.playState === 'running') }; })()`;
    const key = async (keyCode, modifiers = []) => { for (const type of ['keyDown', ...(keyCode.length === 1 && !modifiers.length ? ['char'] : []), 'keyUp']) mainWindow.webContents.sendInputEvent({ type, keyCode, modifiers }); await sleep(80); };
    const type = async (text) => { for (const c of text) await key(c); };
    const press = async (p) => { for (const t of ['mouseMove', 'mouseDown', 'mouseUp']) mainWindow.webContents.sendInputEvent({ type: t, x: p.x, y: p.y, button: 'left', clickCount: 1 }); await sleep(80); };
    const still = (ok) => (v) => ok(v) && !v.moving;
    const pick = (label) => execF(`(() => { const b = [...document.querySelectorAll('.nx-menu button, .nx-menu [role^=menuitem]')].find(x => x.textContent === ${JSON.stringify(label)}); b?.click(); return !!b; })()`);

    // the pane: from the menu (⌘K), with what there is to look around in
    await waitFor(st, still(v => v.page === 'albums' && !v.open));
    await execF(`document.querySelector('.nx-list').focus(); 0`);
    const item = menuItem('edit-search-everything');
    check(item?.enabled && /^(CmdOrCtrl|CommandOrControl)\+K$/.test(item.accelerator), `Edit has Search Everything on ⌘K (${item?.accelerator})`);
    item.click();
    let s = await waitFor(st, still(v => v.open));
    check(s.open && s.typing && s.region === 'no-drag' && s.fits, `it opens, ready to type, and can be clicked (${s.typing}, ${s.region}, fits ${s.fits})`);
    check(s.heads.join() === 'Decades,Languages,Sound quality,Something missing' && s.chips.includes('1990s9') && s.chips.includes('Songs without a year1'), `before anything is typed it shows decades, languages, quality and what is missing (${s.chips})`);

    // what is found, the best answers first; Return plays a song, then the others found
    await type('gold');
    s = await waitFor(st, v => v.typed === 'gold' && v.hits.length > 4);
    check(s.hits.join() === 'Goldie Moon,Gold,Golden Hour,Marigold,River,Stone,First Light' && s.at === 'Goldie Moon', `"gold" finds the artist, the album and the songs (${s.hits}; on ${s.at})`);
    await key('Down');
    s = await waitFor(st, v => v.at === 'Gold');
    await key('Return');
    s = await waitFor(st, v => !v.open && v.cur === 0);
    const after = await execF(`(window.__sonusTest.getQueue().paths ?? []).map(p => Number(p.match(/smoke-fi-(\\d+)/)?.[1]))`);
    check(!s.open && s.cur === 0 && s.page === 'albums' && /nx-list|nx-rows/.test(s.active), `Return on a song plays it, and the page is as it was (song ${s.cur}, ${s.page}, ${s.active})`);
    check(after.join() === '0,11,2,1,3', `and the songs found come after it (${after})`);
    // (its glass over a moving picture cost a third more graphics than any page: the light rests while it is open)
    const picture = `document.querySelector('.nx-stage')?.dataset.state ?? null`;
    if (await execF(picture)) {
      await execF(`document.querySelector('audio').loop = true; 0`);
      await waitFor(picture, v => v === 'flowing');
      item.click();
      const rest = await waitFor(picture, v => v === 'still', { timeout: 6000 * SLOW });
      await key('Escape');
      const on = await waitFor(picture, v => v === 'flowing', { timeout: 6000 * SLOW });
      check(rest === 'still' && on === 'flowing', `the picture rests while it is open, and moves again after (${rest}, then ${on})`);
    }
    await execF(`document.querySelector('audio').pause(); 0`);

    // ⌘Return shows the song among all songs; Escape empties the field, then closes; a press beside the pane closes
    item.click(); await waitFor(st, v => v.open); await type('reef');
    await waitFor(st, v => v.at === 'Reef');
    await key('Return', ['meta']);
    s = await waitFor(st, still(v => v.page === 'songs' && v.chosen === 'Reef'));
    check(s.page === 'songs' && s.chosen === 'Reef' && s.cur === 0, `⌘Return shows the song among all songs (${s.page}, ${s.chosen})`);
    item.click(); await waitFor(st, v => v.open); await type('x'); await waitFor(st, v => v.typed === 'x');
    await key('Escape');
    s = await waitFor(st, v => v.typed === '');
    check(s.open && s.typed === '', `Escape first empties the field (${s.open}, "${s.typed}")`);
    await key('Escape');
    s = await waitFor(st, v => !v.open);
    check(!s.open, 'and then closes it');
    item.click(); await waitFor(st, still(v => v.open));
    await press({ x: 40, y: 400 });
    s = await waitFor(st, v => !v.open);
    check(!s.open && s.page === 'songs', `a press beside it closes it, and does nothing else (${s.open}, ${s.page})`);

    // a page nothing else leads to
    item.click(); await waitFor(st, v => v.open);
    await key('Down'); await key('Right');
    const on = await execF(`(() => { const e = document.activeElement; e.click(); return e.textContent; })()`); // (a synthetic Return is no press on a button)
    s = await waitFor(st, still(v => v.page === 'decade'));
    check(on === '1980s2', `the arrows go from chip to chip (${on})`);
    check(s.page === 'decade' && s.head === '1980s' && s.rows.join() === 'Gold,River' && s.lit === 'songs', `a decade has a page (${s.page} ${s.head}: ${s.rows})`);
    check(s.asked === 0, `none of this asks the internet (${s.asked})`);

    // Start Mix: without the internet it says so, and trying again is the same mix
    const startMix = async () => { await execF(`(() => { const r = document.querySelector('.nx-row'), b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 200, clientY: b.top + 20 })); })()`); await waitFor(`!!document.querySelector('.nx-menu')`, v => v); return pick('Start mix'); };
    check(await startMix(), 'a song\'s menu has Start mix');
    s = await waitFor(st, still(v => v.page === 'mix' && /could not reach/.test(v.none || '')));
    check(s.head === 'Gold mix' && /could not reach the music services/.test(s.none || '') && s.asked > 0 && !/song/.test(s.facts), `without the internet a mix says so (${s.head}: ${s.none})`);
    await execF(`window.fetch = (u, ...a) => { const url = String(u); if (!/^https/.test(url)) return window.__real(u, ...a); window.__asked.push(url);
      const data = /\\/related/.test(url) ? { data: [{ name: 'Nell Ash' }] } : /api\\.deezer/.test(url) ? { data: [{ id: 7 }] } : {}; return Promise.resolve(new Response(JSON.stringify(data))); };
      document.querySelector('.nx-none button').click(); 0`);
    s = await waitFor(st, still(v => v.page === 'mix' && v.rows.length > 0));
    const mixed = s.rows.slice().sort().join();
    check(mixed === ['Fern', 'Lamp', 'Moss', 'שלום'].sort().join(), `and Try again makes the mix, from this library's songs (${s.rows})`);
    const asked = s.asked;
    await execF(`window.__sonusTest.setView('songs'); 0`);
    await waitFor(st, still(v => v.page === 'songs'));
    await execF(`document.querySelector('[aria-label=Back]')?.click(); 0`);
    const kept = await execF(`JSON.parse(localStorage.getItem('sonus.next')).mix?.paths?.length`);
    await execF(`window.__sonusTest.setView(${JSON.stringify(`mix:${files[0]}`)}); 0`);
    s = await waitFor(st, still(v => v.page === 'mix' && v.rows.length > 0));
    check(s.asked === asked && kept === 4, `opening it again asks nothing, and it is kept for the next launch (asked ${asked} then ${s.asked}, kept ${kept})`);

    // the smallest window
    mainWindow.setContentSize(380, 640);
    await waitFor(`innerWidth`, v => v === 380);
    item.click();
    s = await waitFor(st, still(v => v.open && v.fits));
    check(s.open && s.fits, `it fits a window of 380 (${s.fits})`);
    await key('Escape');
    await waitFor(st, v => !v.open);
    mainWindow.setContentSize(1100, 700);
    await execF(`window.fetch = window.__real; 0`);
    menuItem('view-new-design').click();
    await waitFor(`window.__sonusTest?.look`, v => v !== 'new');
    check(menuItem('edit-search-everything')?.enabled === false, 'the old design has no Search Everything');
  } catch (err) {
    failures.push(`search everything: ${err.message}`);
  }

  // ── Sets and Favourites (smokeSets.mjs) ──
  if (wants('sets')) try {
    const { smokeSets } = await import('./smokeSets.mjs');
    await smokeSets({ mainWindow, parseFilePaths, fixture: path.join(__dirname, '..', 'test-fixture.mp3'), check, waitFor, sleep, SLOW });
  } catch (err) {
    failures.push(`sets error: ${err.stack || err}`);
  }

  // ── Albums, artists and genres in the new design: every cover and name opens its page, and the way
  // back leads to the same spot. (The row of covers on an artist's page needs the graphics card.) ──
  if (wants('pages')) try {
    const execP = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const menuItem = (id) => Menu.getApplicationMenu().getMenuItemById(id);
    const two = (n) => String(n).padStart(2, '0');
    const N = 90; // 40 albums of two songs, then 10 single songs
    const files = Array.from({ length: N }, (_, n) => path.join(app.getPath('userData'), `smoke-pg-${two(n)}.mp3`));
    for (const f of files) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    const one = (await parseFilePaths(files.slice(0, 1)))[0];
    // (an album's second song comes first in the library; album 00 has two discs; every fourth artist is the same one)
    const parsed = files.map((filePath, n) => {
      const a = n >> 1, song = { ...one, filePath, title: `Song ${two(n)}`, thumb: n % 4 ? one.thumb : null, year: String(2000 + (a % 20)) };
      return n < 80
        ? { ...song, album: `Album ${two(a)}`, albumArtist: '', artist: a % 4 ? `Artist ${two(a)}` : 'The Fourths', genre: a % 2 ? 'Rock, Jazz' : 'Jazz', trackNumber: n % 2 ? '1' : '2', discNumber: a ? '' : n ? '2' : '1' }
        : { ...song, album: '', albumArtist: '', artist: 'Loner', genre: '' };
    });
    mainWindow.setContentSize(1100, 700);
    if (await execP(`window.__sonusTest.getSession().isShuffle`)) menuItem('controls-shuffle').click();
    await execP(`localStorage.removeItem('sonus.next'); 0`);
    if (!await execP(`!!document.querySelector('.nx')`)) menuItem('view-new-design').click();
    await waitFor(`window.__sonusTest?.look`, v => v === 'new');
    await execP(`window.__sonusTest.setLibrary(${JSON.stringify(parsed)}); window.__sonusTest.setView('albums'); 0`);
    const st = `(() => { const a = document.querySelector('audio'), q = (s) => document.querySelector(s), all = (s) => [...document.querySelectorAll(s)];
      return { page: q('.nx')?.dataset.page, top: Math.round(q('.nx-list')?.scrollTop ?? -1), tiles: all('.nx-album').length, first: q('.nx-album > b')?.textContent ?? null, count: q('.nx-count')?.textContent, query: q('.nx-field input')?.value,
        names: all('.nx-big > b').map(b => b.textContent), head: q('.nx-what h1')?.textContent ?? null, facts: q('.nx-what p')?.textContent ?? null, rows: all('.nx-row .nx-name b').map(b => b.textContent.replace('Song ', '')), discs: all('.nx-disc').map(h => h.textContent),
        chosen: q('.nx-album[aria-selected=true] > b')?.textContent ?? q('.nx-big[aria-selected=true] > b')?.textContent ?? null, room: q('.nx-wall-room')?.getAttribute('aria-label') ?? null, small: q('.nx-count b')?.textContent ?? null,
        cur: a ? Number((a.src.match(/smoke-pg-(\\d\\d)/) || [])[1]) : null, lit: q('.nx-place[aria-current]')?.dataset.place, moving: document.getAnimations().some(x => x.playState === 'running') }; })()`;
    const key = async (keyCode, modifiers = []) => { for (const type of ['keyDown', ...(keyCode.length === 1 && !modifiers.length ? ['char'] : []), 'keyUp']) mainWindow.webContents.sendInputEvent({ type, keyCode, modifiers }); await sleep(80); };
    const mouse = (type, p) => mainWindow.webContents.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
    const click = async (sel) => {
      const p = await execP(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; })()`);
      if (!p) throw new Error(`nothing to click: ${sel}`);
      mouse('mouseMove', p); mouse('mouseDown', p); mouse('mouseUp', p); await sleep(80);
    };
    const settled = (ok) => (v) => ok(v) && !v.moving;

    // the grid
    let s = await waitFor(st, settled(v => v.page === 'albums' && v.tiles > 7));
    check(s.page === 'albums' && s.count === '40' && s.first === 'Album 00' && s.tiles < 40, `Albums shows each album of two songs or more, and only the covers in sight exist (${s.count}, ${s.tiles} there, first ${s.first})`);
    await execP(`document.querySelectorAll('.nx-switch button')[1].click(); 0`);
    s = await waitFor(st, v => v.count === '10');
    check(s.count === '10', `its switch shows the single songs instead (${s.count})`);
    await execP(`document.querySelectorAll('.nx-switch button')[0].click(); 0`);
    await waitFor(st, v => v.count === '40');
    await execP(`document.querySelector('.nx-list').scrollTop = 620; 0`);
    await waitFor(st, settled(v => v.top === 620 && v.tiles > 7));
    await sleep(350);
    const aim = await execP(`(() => { const top = document.querySelector('.nx-list').getBoundingClientRect().top; const e = [...document.querySelectorAll('.nx-album')].find(x => x.getBoundingClientRect().top > top + 10); return { id: e.id, name: e.querySelector('b').textContent }; })()`);
    await click(`#${aim.id} .nx-cover`);
    s = await waitFor(st, settled(v => v.page === 'album'));
    const nth = Number(aim.name.slice(6));
    check(s.page === 'album' && s.head === aim.name && s.rows.join() === `${two(nth * 2 + 1)},${two(nth * 2)}` && s.lit === 'albums', `a click on a cover opens the album, its songs in the record's order (${s.head}, ${s.rows})`);
    await execP(`document.querySelector('[aria-label=Back]').click(); 0`);
    s = await waitFor(st, settled(v => v.page === 'albums' && v.top === 620));
    check(s.page === 'albums' && s.top === 620 && s.chosen === aim.name, `and back is the same spot, on the cover that was opened (${s.top}, ${s.chosen})`);

    // keys: arrows over the grid, ⌘Return opens, Return plays and stays
    await execP(`document.querySelector('.nx-list').focus(); 0`);
    await key('Home'); await waitFor(st, v => v.top === 0 || v.top === 8);
    await key('Right'); await key('Down');
    const across = await execP(`[...document.querySelectorAll('.nx-album')].filter((e, _, all) => Math.abs(e.getBoundingClientRect().top - all[0].getBoundingClientRect().top) < 4).length`);
    s = await waitFor(st, v => v.chosen === `Album ${two(across + 1)}`);
    check(s.chosen === `Album ${two(across + 1)}`, `the arrows go from cover to cover (${s.chosen}, ${across} in a row)`);
    await key('Home'); await key('Return');
    s = await waitFor(st, v => v.cur === 0);
    check(s.cur === 0 && s.page === 'albums', `Return plays the album and stays on the page (song ${s.cur}, ${s.page})`);
    await execP(`document.querySelector('audio').pause(); 0`);
    await key('Return', ['meta']);
    s = await waitFor(st, settled(v => v.page === 'album'));
    check(s.head === 'Album 00' && s.discs.join() === 'Disc 1,Disc 2', `⌘Return opens it; an album of two discs says where each starts (${s.head}: ${s.discs})`);

    // from the album to its artist
    await click('.nx-by');
    s = await waitFor(st, settled(v => v.page === 'artist'));
    check(s.page === 'artist' && s.head === 'The Fourths' && /^10 albums, 20 songs/.test(s.facts) && s.lit === 'artists', `the artist's name opens the artist (${s.head}: ${s.facts})`);
    const drawn = await execP(`!!document.querySelector('[data-place=wall]')`);
    if (drawn) {
      check(s.room === 'Albums, 10', `with a row of its covers (${s.room})`);
      const seen = await waitFor(`Number(document.querySelector('.nx-stage').dataset.covers || 0)`, v => v >= 6, { timeout: 20000 * SLOW });
      check(seen >= 6, `which are on the graphics card (${seen})`);
      await execP(`document.querySelector('.nx-wall-room').focus(); 0`);
      await key('Home');
      const at = await waitFor(`document.querySelector('#nx-wall-at')?.getAttribute('aria-label') ?? null`, v => !!v);
      await key('Return', ['meta']);
      s = await waitFor(st, settled(v => v.page === 'album'));
      check(at.startsWith(s.head), `and each opens its album (${at}: ${s.head})`);
      await key('[', ['meta']);
      await waitFor(st, settled(v => v.page === 'artist'));
    }
    await execP(`document.querySelector('.nx-list').scrollTop = 460; 0`);
    s = await waitFor(st, v => v.small === 'The Fourths');
    check(s.small === 'The Fourths', `further down, the top says whose songs these are (${s.small})`);
    await execP(`document.querySelector('.nx-list').focus(); 0`);
    await key('End');
    s = await waitFor(`(() => { const r = [...document.querySelectorAll('.nx-row')].at(-1).getBoundingClientRect(), b = document.querySelector('.nx-bar').getBoundingClientRect(); return { n: document.querySelector('.nx-row[aria-selected=true]')?.getAttribute('aria-posinset'), clear: r.bottom <= b.top }; })()`, v => v.n === '20' && v.clear);
    check(s.n === '20' && s.clear, `End brings the last song up clear of the player (${JSON.stringify(s)})`);

    // the names
    await click('[data-place=artists]');
    s = await waitFor(st, settled(v => v.page === 'artists' && v.names.length > 4));
    check(s.count === '32' && s.names[0] === 'Artist 01', `Artists names each once, A to Z (${s.count}, first ${s.names[0]})`);
    await execP(`document.querySelector('.nx-list').focus(); 0`);
    for (const c of 'four') await key(c);
    s = await waitFor(st, v => v.names.length === 1);
    check(s.query === 'four' && s.names[0] === 'The Fourths', `typing finds one ("${s.query}", ${s.names})`);
    await key('Return');
    s = await waitFor(st, settled(v => v.page === 'artist'));
    check(s.head === 'The Fourths', `and Return opens it (${s.head})`);
    await key('[', ['meta']);
    s = await waitFor(st, settled(v => v.page === 'artists'));
    check(s.query === 'four' && s.names.length === 1, `back is the same search ("${s.query}", ${s.names.length})`);
    await click('[data-place=genres]');
    s = await waitFor(st, settled(v => v.page === 'genres' && v.names.length > 0));
    check(s.names.join() === 'Jazz,Rock', `Genres has each genre of a song that names two (${s.names})`);
    await click('.nx-big');
    s = await waitFor(st, settled(v => v.page === 'genre'));
    check(s.head === 'Jazz' && /^40 albums, 80 songs/.test(s.facts), `and its page (${s.head}: ${s.facts})`);

    // a song's menu leads to them too, and a page whose album changed or went is no dead end
    await execP(`window.__sonusTest.setView('library'); 0`);
    await waitFor(st, settled(v => v.page === 'songs' && v.rows.length > 3));
    await execP(`document.querySelector('.nx-row').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 500, clientY: 200 })); 0`);
    await waitFor(`!!document.querySelector('.nx-menu')`, v => v);
    await execP(`[...document.querySelectorAll('.nx-menu button')].find(x => x.textContent === 'Go to album')?.click(); 0`);
    s = await waitFor(st, settled(v => v.page === 'album'));
    check(s.head === 'Album 00', `a song's menu goes to its album (${s.head})`);
    await execP(`window.__sonusTest.setLibrary(window.__sonusTest.getLibrary().map(t => t.album === 'Album 00' ? { ...t, album: 'Renamed' } : t)); 0`);
    s = await waitFor(st, v => v.head === 'Renamed');
    check(s.page === 'album' && s.head === 'Renamed', `an album renamed while it is open stays open (${s.head})`);
    await execP(`window.__sonusTest.setLibrary(window.__sonusTest.getLibrary().filter(t => t.album !== 'Renamed')); 0`);
    s = await waitFor(st, settled(v => v.page === 'albums'));
    check(s.page === 'albums' && s.count === '39', `and once its songs are gone, Albums is there instead (${s.page}, ${s.count})`);

    // On the Mac a drag area never gives the page the pointer: covers must not be one, the glass and the
    // window's top must. (The last element at a point that says anything wins: document order.)
    const region = `((x, y) => [...document.querySelectorAll('.nx, .nx *')].filter(e => { const r = e.getBoundingClientRect(); return x >= r.left && x < r.right && y >= r.top && y < r.bottom; }).map(e => getComputedStyle(e).getPropertyValue('-webkit-app-region').trim()).filter(r => r === 'drag' || r === 'no-drag').at(-1) ?? 'drag')`;
    for (const [view, free, held] of [
      ['albums', [[500, 300]], [[150, 15], [600, 10]]],
      ['artist:the fourths', [[500, 420], ...(drawn ? [[500, 170]] : [])], [[150, 15], [600, 10]]],
      ...(drawn ? [['wall', [[500, 300], [900, 500]], [[150, 15], [600, 13]]]] : []),
    ]) {
      await execP(`window.__sonusTest.setView('${view}'); 0`);
      await waitFor(st, settled(v => v.page === view.split(':')[0]));
      const got = await execP(`({ free: ${JSON.stringify(free)}.map(p => ${region}(...p)), held: ${JSON.stringify(held)}.map(p => ${region}(...p)) })`);
      check(got.free.every(r => r === 'no-drag') && got.held.every(r => r === 'drag'), `on ${view.split(':')[0]} the covers and songs take the pointer, and the top moves the window (${JSON.stringify(got)})`);
    }

    // nothing runs off the window, or onto something else, as it gets narrower or lower
    const albumKey = `album:folder\nalbum 07\n${path.dirname(files[0])}`;
    for (const [w, h] of [[1100, 500], [861, 640], [860, 640], [561, 640], [380, 640]]) for (const view of ['albums', 'artists', albumKey, 'artist:the fourths']) {
      mainWindow.setContentSize(w, h);
      await execP(`window.__sonusTest.setView(${JSON.stringify(view)}); 0`);
      const kind = view.split(':')[0];
      const there = await waitFor(`innerWidth === ${w} && document.querySelector('.nx').dataset.page === '${kind}' && !document.getAnimations().some(a => a.playState === 'running')`, v => v, { timeout: 2500 * SLOW });
      const bad = await execP(`(() => { const all = [...document.querySelectorAll('.nx-page > header > *, .nx-what h1, .nx-by, .nx-acts button, .nx-hero, .nx-bar button')].filter(e => e.checkVisibility({ visibilityProperty: true })).map(e => [e.className || e.tagName, e.getBoundingClientRect()]).filter(([n, r]) => r.width && !/count/.test(n));
        const out = all.filter(([, r]) => r.left < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5).map(([n]) => n);
        for (let i = 0; i < all.length; i++) for (let k = i + 1; k < all.length; k++) { const a = all[i][1], b = all[k][1]; if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4) out.push(all[i][0] + ' on ' + all[k][0]); } return out; })()`);
      check(there && bad.length === 0, `${kind} at ${w}x${h}: everything is inside the window and off the rest (${there ? bad.join(', ') : 'it did not open'})`);
    }
    mainWindow.setContentSize(1200, 760);
    await execP(`document.querySelector('audio')?.pause(); window.__sonusTest.setView('library'); window.__sonusTest.setLibrary([]); 0`);
    menuItem('view-new-design').click();
    await waitFor(`window.__sonusTest?.look`, v => v !== 'new');
    for (const f of files) await fs.rm(f, { force: true });
  } catch (err) {
    failures.push('pages: ' + String(err?.stack || err));
  }

  // ── Up next, Sets and hearts in the new design: what plays follows every change, each can be
  // undone, the library keeps its order, and all of it is there after a relaunch ─────────────
  if (wants('upnext')) try {
    const execU = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const menuItem = (id) => Menu.getApplicationMenu().getMenuItemById(id);
    const udir = app.getPath('userData');
    const files = [1, 2, 3, 4, 5, 6, 7, 8].map(n => path.join(udir, `smoke-up-${n}.mp3`));
    for (const f of files) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    const parsed = (await parseFilePaths(files)).map((t, i) => ({ ...t, title: `Up ${i + 1}`, artist: i % 2 ? 'Odd' : 'Even' }));
    mainWindow.setContentSize(1200, 760);
    if (await execU(`window.__sonusTest.getSession().isShuffle`)) menuItem('controls-shuffle').click();
    for (let i = 0; i < 3 && (await execU(`window.__sonusTest.getSession().repeatMode`)) !== 'off'; i++) { menuItem('controls-repeat').click(); await sleep(100); }
    await execU(`localStorage.removeItem('sonus.next'); localStorage.removeItem('sonus.librarySort'); 0`);
    if (!await execU(`!!document.querySelector('.nx')`)) menuItem('view-new-design').click();
    await waitFor(`window.__sonusTest?.look`, v => v === 'new');
    await execU(`window.__sonusTest.setLibrary(${JSON.stringify(parsed.slice(0, 7))}); window.__sonusTest.setView('library'); 0`);
    await waitFor(`document.querySelectorAll('.nx-row').length`, v => v === 7);
    await execU(`window.__sonusTest.act('heart', window.__sonusTest.getFavourites().map(([p]) => p), false); 0`); // (an earlier section's)
    const no = `(p) => p ? Number(p.match(/smoke-up-(\\d)/)?.[1]) : null`;
    const st = `(() => { const no = ${no}; const a = document.querySelector('audio'), q = window.__sonusTest.getQueue(); const seq = q.order ?? q.paths ?? [];
      return { cur: a ? no(a.src) : null, paused: !a || a.paused, kind: q.kind, added: q.playNext.map(no).join(''), list: seq.slice(seq.indexOf(q.at) + 1).map(no).join(''), lib: window.__sonusTest.getLibrary().map(t => no(t.filePath)).join(''),
        rows: [...document.querySelectorAll('.nx-row b')].map(b => b.textContent.slice(3)).join(''), hearts: window.__sonusTest.getFavourites().map(([p]) => no(p)).join(''), sets: window.__sonusTest.getSets().map(s => s.name + ':' + s.songs.map(t => no(t.path)).join('')).join(' ') }; })()`;
    const p = (...n) => JSON.stringify(n.map(i => files[i - 1]));
    const act = (name, ...args) => execU(`window.__sonusTest.act(${[JSON.stringify(name), ...args].join(', ')})`);
    const undo = () => mainWindow.webContents.send('menu-command', 'undo'); // (what Edit > Undo sends)
    const next = async () => { const was = (await execU(st)).cur; menuItem('controls-next').click(); return waitFor(st, v => v.cur !== was); };
    await sleep(500); // (the page has arrived: rows stand still)
    await execU(`document.querySelectorAll('.nx-row')[1].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    let s = await waitFor(st, v => v.cur === 2 && !v.paused);
    check(s.kind === 'list' && s.list === '34567', `a song picked in the Library makes a fixed list of it (${JSON.stringify(s)})`);
    // the Library is sorted, then searched: nothing of what comes next changes
    await execU(`document.querySelector('[data-sort=artist]').click(); 0`);
    await waitFor(st, v => v.rows === '1357246');
    await execU(`window.__sonusTest.setQuery('odd'); 0`);
    s = await waitFor(st, v => v.rows === '246');
    check(s.rows === '246' && s.list === '34567', `sorting and searching the Library leaves what comes next alone (${JSON.stringify(s)})`);
    await execU(`window.__sonusTest.setQuery(''); document.querySelector('[data-sort=artist]').click(); document.querySelector('[data-sort=artist]').click(); 0`);

    await act('playNext', p(5)); await act('addToUpNext', p(7)); await act('playNext', p(6, 2)); await act('playNext', p(6));
    s = await execU(st);
    check(s.added === '657' && s.lib === '1234567', `Play next goes first, Add to Up next last, no song twice, and the library keeps its order (${JSON.stringify(s)})`);
    await act('moveInUpNext', `{ paths: ${p(7)}, from: 'list', to: 'list', before: ${JSON.stringify(files[2])} }`);
    await act('moveInUpNext', `{ paths: ${p(4)}, from: 'list', to: 'added', before: ${JSON.stringify(files[4])} }`);
    await act('removeFromUpNext', `{ added: ${p(7)}, list: ${p(5)} }`);
    s = await execU(st);
    check(s.added === '645' && s.list === '736', `songs move inside Up next and between its parts, and leave it (${s.added} | ${s.list})`);
    const heard = [];
    for (let i = 0; i < 4; i++) heard.push((await next()).cur);
    check(heard.join('') === '6457', `and what plays is what it showed (${heard.join('')})`);
    await act('clearUpNext');
    s = await execU(st);
    check(s.added === '' && s.list === '' && s.cur === 7, `Clear leaves the song playing, and nothing after it (${JSON.stringify(s)})`);
    undo();
    s = await waitFor(st, v => v.list === '36');
    check(s.list === '36', `⌘Z puts it back (${s.list})`);
    await act('jumpTo', JSON.stringify(files[5]), `'list'`);
    s = await waitFor(st, v => v.cur === 6);
    check(s.cur === 6 && s.list === '', `a click on a song goes on from there (song ${s.cur}, then "${s.list}")`);
    await act('jumpTo', JSON.stringify(files[2]), `'list'`);
    await waitFor(st, v => v.cur === 3);

    // the song playing is removed from the library: Up next goes on
    await act('playNext', p(1));
    await execU(`window.__sonusTest.setView('library'); 0`);
    await execU(`document.querySelector('.nx-list').focus(); 0`);
    await execU(`[...document.querySelectorAll('.nx-row')].find(r => r.querySelector('b').textContent === 'Up 3').click(); 0`);
    await sleep(100);
    for (const type of ['keyDown', 'keyUp']) mainWindow.webContents.sendInputEvent({ type, keyCode: 'Delete' });
    s = await waitFor(st, v => v.cur === 1);
    check(s.cur === 1 && s.list === '6' && s.lib === '124567', `removing the song that plays goes on with Up next (${JSON.stringify(s)})`);
    undo();
    s = await waitFor(st, v => v.lib === '1234567');
    check(s.lib === '1234567' && s.cur === 1, `and ⌘Z brings it back to the library, the music going on (${s.lib}, song ${s.cur})`);

    // from Finder: a new song joins the library at its end, and Up next
    mainWindow.webContents.send('service-action', { action: 'play-next', tracks: [parsed[7], parsed[3]] });
    s = await waitFor(st, v => v.added === '84' && v.lib.length === 8);
    check(s.added === '84' && s.lib === '12345678', `Play Next in Finder only adds: to Up next, and a new song to the library's end (${JSON.stringify(s)})`);

    // hearts: one row draws, the library stays the same object
    await execU(`window.__upLib = window.__sonusTest.getLibrary(); 0`);
    await act('heart', p(2, 5), 'true');
    const lit = await waitFor(`[...document.querySelectorAll('.nx-row')].filter(r => /favourite/.test(r.getAttribute('aria-label'))).map(r => r.querySelector('b').textContent.slice(3)).join('')`, v => v === '25');
    const sameLib = await execU(`window.__upLib === window.__sonusTest.getLibrary()`);
    check(lit === '25' && sameLib, `a heart shows on its rows without making the library anew (${lit}, same: ${sameLib})`);
    await act('heart', p(5), 'false');
    undo();
    s = await waitFor(st, v => v.hearts.length === 2);
    check([...s.hearts].sort().join('') === '25', `and can be undone (${s.hearts})`);

    // a Set
    const id = JSON.stringify(await act('makeSet', `'שקט'`, p(3, 1, 3)));
    const added = await act('addToSet', id, p(1, 4));
    await act('moveInSet', id, p(4), JSON.stringify(files[0]));
    s = await execU(st);
    check(added === 1 && s.sets === 'שקט:341', `a Set holds a song once, in the order given to it (${added} added, ${s.sets})`);
    await act('deleteSet', id);
    const none = (await execU(st)).sets;
    undo();
    s = await waitFor(st, v => v.sets !== '');
    check(none === '' && s.sets === 'שקט:341', `deleted, it can be brought back (${s.sets})`);

    // ── its own screen: beside a Library page, and beside the song
    const mouse = (type, at, more) => mainWindow.webContents.sendInputEvent({ type, x: at.x, y: at.y, button: 'left', clickCount: 1, ...more });
    const key = async (keyCode, modifiers = []) => { for (const type of ['keyDown', 'keyUp']) mainWindow.webContents.sendInputEvent({ type, keyCode, modifiers }); await sleep(80); };
    const box = (js, dy = 0) => execU(`(() => { const r = (${js}).getBoundingClientRect(); return { x: Math.round(r.left + Math.min(120, r.width / 2)), y: Math.round(r.top + r.height / 2 + ${dy}) }; })()`);
    const click = async (js) => { const at = await box(js); mouse('mouseMove', at); mouse('mouseDown', at); mouse('mouseUp', at); await sleep(80); };
    const carry = async (from, to, dy = 0) => { await settled(); const a = await box(from), b = await box(to, dy); mouse('mouseMove', a); mouse('mouseDown', a); for (const k of [0.1, 0.3, 0.6, 0.9, 1, 1]) { mouse('mouseMove', { x: Math.round(a.x + (b.x - a.x) * k), y: Math.round(a.y + (b.y - a.y) * k) }, { modifiers: ['leftButtonDown'] }); await sleep(60); } await waitFor(`!!document.querySelector('.nx-carried')`, v => v, { timeout: 5000 * SLOW }); await sleep(400 * SLOW); mouse('mouseUp', b); await sleep(100); };
    const libRow = (n) => `[...document.querySelectorAll('.nx-page .nx-row')].find(r => r.querySelector('b').textContent === 'Up ${n}')`;
    const upRow = (n) => `[...document.querySelectorAll('.nx-up .nx-row')].find(r => r.querySelector('b').textContent === 'Up ${n}')`;
    const up = `(() => { const of = (part) => [...document.querySelectorAll('.nx-up .nx-row[data-part=' + part + ']')].sort((a, b) => a.ariaPosInSet - b.ariaPosInSet).map(r => r.querySelector('b').textContent.slice(3)).join(''); const s = ${st}; return { ...s, open: !!document.querySelector('.nx-up'), side: !!document.querySelector('.nx-up.nx-right'), shown: of('added') + '|' + of('list'), is: s.added + '|' + s.list, played: of('played'), note: document.querySelector('.nx-up-note')?.textContent ?? null, active: document.querySelector('.nx-up .nx-row[data-active] b')?.textContent ?? null }; })()`;
    // (rows glide to their places: wait until two looks agree)
    const settled = async () => { let was = ''; for (let i = 0; i < 40; i++) { const now = await execU(`[...document.querySelectorAll('.nx-up .nx-row')].map(r => Math.round(r.getBoundingClientRect().top * 2)).join()`); if (now === was) return; was = now; await sleep(70); } };
    await act('clearUpNext');
    await execU(`window.__sonusTest.setView('library'); 0`);
    await sleep(500);
    for (let i = 0; i < 3 && await execU(`!!document.querySelector('.nx-cols [data-on]')`); i++) { await execU(`document.querySelector('.nx-cols [data-on]').click(); 0`); await sleep(150); } // (My order)
    await execU(`${libRow(1)}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    await waitFor(st, v => v.cur === 1 && v.list === '2345678');
    await execU(`document.querySelector('audio').loop = true; 0`);
    await click(`document.querySelector('.nx-bar .nx-b--upnext')`);
    let u = await waitFor(up, v => v.side && v.shown === '|2345678');
    check(u.side && u.shown === '|2345678' && u.note === 'The music stops here', `Up next opens beside the page with what comes, and says how it ends (${JSON.stringify(u)})`);
    await sleep(500);
    await carry(libRow(3), upRow(2), -25);
    u = await waitFor(up, v => v.added === '3');
    check(u.is === '3|2345678', `a song from the page, let go above them all, is one you added (${u.is})`);
    await act('removeFromUpNext', `{ added: ${p(3)} }`);
    await waitFor(up, v => v.shown === '|2345678');
    await settled();
    { // let go in the same moment as it gets there
      const a = await box(libRow(3)), b = await box(upRow(2), -25), held = { modifiers: ['leftButtonDown'] };
      mouse('mouseMove', a); mouse('mouseDown', a); mouse('mouseMove', { x: a.x + 20, y: a.y }, held);
      await waitFor(`!!document.querySelector('.nx-carried')`, v => v, { timeout: 5000 * SLOW });
      mouse('mouseMove', b, held); mouse('mouseUp', b);
    }
    u = await waitFor(up, v => v.added === '3', { timeout: 2000 });
    check(u.is === '3|2345678', `also when it is let go the moment it gets there (${u.is})`);
    await act('removeFromUpNext', `{ added: ${p(3)} }`);
    await waitFor(up, v => v.shown === '|2345678');
    await carry(upRow(5), upRow(2), -25);
    await waitFor(up, v => v.shown === '|5234678');
    await carry(upRow(7), `document.querySelector('.nx-up-head')`, -14);
    u = await waitFor(up, v => v.shown === '7|523468');
    check(u.shown === '7|523468' && u.is === u.shown, `songs are carried to a new place by the mouse, also between the parts (${u.shown}, really ${u.is})`);
    await carry(libRow(4), upRow(7), -25);
    await waitFor(up, v => v.added === '47');
    u = await execU(up);
    check(u.is === '47|523468' && u.shown === u.is && u.lib === '12345678', `a song carried over from the page joins it there, and the library stays as it is (${u.is}, library ${u.lib})`);
    await carry(upRow(4), libRow(7));
    const over = await execU(up);
    check(over.lib === '12345678' && over.is === u.is, `one carried out over the page changes nothing (${over.is}, library ${over.lib})`);
    const plays = (await next()).cur;
    check(plays === 4, `and the first one shown is the next to play (song ${plays})`);
    await execU(`document.querySelector('audio').loop = true; 0`);

    // the keyboard alone: down, move, over the edge, remove, play
    await act('clearUpNext'); await act('moveInUpNext', `{ paths: ${p(3, 2)}, from: null, to: 'added' }`); await act('moveInUpNext', `{ paths: ${p(5, 6, 7)}, from: null, to: 'list' }`);
    await waitFor(up, v => v.shown === '32|567');
    await execU(`document.querySelector('.nx-up-list').focus(); 0`);
    await key('Down'); await key('Down', ['alt']);
    const k1 = await waitFor(up, v => v.shown === '23|567');
    await key('Down', ['alt']);
    const k2 = await waitFor(up, v => v.shown === '2|3567');
    await key('Down'); await key('Delete');
    const k3 = await waitFor(up, v => v.shown === '2|367');
    check(k1.shown === '23|567' && k2.shown === '2|3567' && k2.active === 'Up 3' && k3.shown === '2|367' && k3.active === 'Up 6' && k3.lib === '12345678', `⌥↓ moves a song, also into the other part, and Delete takes it out of Up next only (${k1.shown}, ${k2.shown} on ${k2.active}, ${k3.shown} on ${k3.active}, library ${k3.lib})`);
    await key('Return');
    u = await waitFor(up, v => v.cur === 6);
    check(u.cur === 6 && u.is === '2|7', `Return plays it, and the songs added stay (song ${u.cur}, then ${u.is})`);
    await execU(`document.querySelector('audio').loop = true; document.querySelectorAll('.nx-up [role=tab]')[1].click(); 0`);
    u = await waitFor(up, v => v.played.startsWith('4'));
    await act('moveInUpNext', `{ paths: ${p(4)}, from: null, to: 'list' }`); // (in the list too: that one still comes)
    await execU(`document.querySelector('.nx-up .nx-row').click(); 0`);
    const again = await waitFor(up, v => v.cur === 4);
    check(u.played.startsWith('41') && again.cur === 4 && again.is === '2|74', `Played has the last songs, newest first, and playing one leaves what comes next (${u.played}, song ${again.cur}, then ${again.is})`);
    await execU(`document.querySelectorAll('.nx-up [role=tab]')[0].click(); document.querySelector('audio').loop = true; 0`);
    const notes = [];
    let note = (await execU(up)).note;
    for (let i = 0; i < 3; i++) { const was = note; menuItem('controls-repeat').click(); note = (await waitFor(up, v => v.note !== was)).note; notes.push(note); } // (each press changes it)
    check(notes.join() === 'Then the list starts again,This song repeats. Next goes on to these.,The music stops here', `its line follows Repeat (${notes.join(' / ')})`);

    // ⌘D
    const loved = async () => (await execU(st)).hearts.includes('4');
    const wasLoved = await loved();
    menuItem('controls-favourite').click();
    await waitFor(st, v => v.hearts.includes('4') !== wasLoved);
    await sleep(100);
    const label = menuItem('controls-favourite').label;
    check((await loved()) !== wasLoved && label === (wasLoved ? 'Add to Favourites' : 'Remove from Favourites'), `⌘D hearts the song playing, and the menu says so (${label})`);
    menuItem('controls-favourite').click();

    // every width, on both pages: inside the window, and nothing on something else
    for (const [w, h] of [[1440, 800], [1040, 640], [1039, 640], [861, 640], [860, 640], [561, 640], [380, 640]]) {
      mainWindow.setContentSize(w, h);
      await waitFor(`innerWidth`, v => v === w, { timeout: 1500 });
      for (const view of ['library', 'now']) {
        await execU(`window.__sonusTest.setView('${view}'); 0`);
        await execU(`new Promise(r => { let n = 0; const f = () => (++n > 4 ? r(0) : requestAnimationFrame(f)); f(); })`); // (the page is drawn at this width)
        await execU(`(document.querySelector('.nx-up') ?? document.querySelector('.nx-b--upnext').click()); 0`);
        u = await waitFor(up, v => v.open, { timeout: 8000 * SLOW });
        await sleep(100);
        await waitFor(`!document.getAnimations().some(a => a.playState === 'running')`, v => v, { timeout: 4000 * SLOW });
        const page = await execU(`window.__sonusTest.getView()`);
        const bad = await execU(`(() => { const all = [...document.querySelectorAll('.nx-bar button, .nx-now button, .nx-now input, .nx-up [role=tab], .nx-up-head button, .nx-up-head span, .nx-page > header button, .nx-page > header input, .nx-side button')].filter(e => e.checkVisibility({ visibilityProperty: true })).map(e => [e.className || e.getAttribute('aria-label') || e.textContent, e.getBoundingClientRect()]).filter(([, r]) => r.width);
          const out = all.filter(([, r]) => r.left < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5).map(([n]) => n);
          for (let i = 0; i < all.length; i++) for (let k = i + 1; k < all.length; k++) { const a = all[i][1], b = all[k][1]; if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 8 && !/field|Search|^nx-who/.test(all[i][0] + all[k][0])) out.push(all[i][0] + ' on ' + all[k][0]); }
          const l = document.querySelector('.nx-up-list').getBoundingClientRect(), n = document.querySelector('.nx-now')?.getBoundingClientRect(); if (n && l.left < n.right && l.bottom > n.top + 1) out.push('the list on the song'); return out; })()`);
        check(u.open && bad.length === 0 && (view === 'now' ? page === 'now' : u.side === (w >= 1040)), `at ${w} wide Up next has its place from ${view} (${page}, beside: ${u.side}; ${bad.join(', ')})`);
      }
    }
    mainWindow.setContentSize(1200, 760);

    // 20,000 songs to come (one real file, spelled 20,000 ways, so that none is marked missing)
    const spelled = (n) => path.dirname(files[0]) + '/' + [...Array(15).keys()].map(b => ((n >> b) & 1 ? './' : '/')).join('') + path.basename(files[0]);
    await execU(`window.__sonusTest.setView('library'); window.__upKeep = window.__sonusTest.getLibrary(); window.__sonusTest.setLibrary(${JSON.stringify(Array.from({ length: 20000 }, (_, n) => spelled(n)))}.map((filePath, i) => ({ ...window.__upKeep[0], filePath, title: 'Many ' + i }))); 0`);
    await waitFor(`document.querySelectorAll('.nx-page .nx-row').length`, v => v > 5);
    if (await execU(`!!document.querySelector('.nx-up')`)) await execU(`document.querySelector('.nx-b--upnext').click(); 0`);
    await sleep(600);
    await execU(`document.querySelector('.nx-page .nx-row').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    await waitFor(`window.__sonusTest.getQueue().paths.length`, v => v === 20000);
    await sleep(800);
    const opens = await execU(`new Promise(done => { const t = performance.now(); document.querySelector('.nx-b--upnext').click(); const look = () => (document.querySelector('.nx-up .nx-row') ? requestAnimationFrame(() => done({ ms: Math.round(performance.now() - t), rows: document.querySelectorAll('.nx-up .nx-row').length, says: document.querySelector('.nx-up-head span')?.textContent })) : requestAnimationFrame(look)); look(); })`);
    metrics.upNextOpen20kMs = opens.ms;
    check(opens.ms < 100 * SLOW && opens.rows < 40 && /^19,999 songs/.test(opens.says), `with 20,000 songs it opens in a tenth of a second, drawing only what is in sight (${JSON.stringify(opens)})`);
    await execU(`document.querySelector('.nx-b--upnext').click(); window.__sonusTest.setLibrary(window.__upKeep); 0`);
    await waitFor(`window.__sonusTest.getLibrary().length`, v => v === 8);
    await sleep(300);
    await execU(`${libRow(1)}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
    await waitFor(st, v => v.cur === 1 && v.list === '2345678');
    await act('clearUpNext');
    await act('moveInUpNext', `{ paths: ${p(2, 3, 6, 7)}, from: null, to: 'list' }`);
    await act('playNext', p(8, 4));

    // a relaunch, shuffled, in the middle of an added song that is in the list too: the same songs come next
    await act('moveInUpNext', `{ paths: ${p(8)}, from: null, to: 'list' }`);
    menuItem('controls-shuffle').click();
    await waitFor(`window.__sonusTest.getSession().isShuffle`, v => v === true);
    await next(); // (8: an added one, which is not where the list is)
    await execU(`document.querySelector('audio').pause(); 0`);
    const was = await waitFor(st, v => v.cur === 8 && v.paused);
    await execU(`window.__sonusBeforeReload = true; 0`);
    mainWindow.webContents.reload();
    await waitFor(`!window.__sonusBeforeReload && window.__sonusTest?.look === 'new' && window.__sonusTest.getLibrary().length`, v => v === 8, { timeout: 15000 });
    s = await waitFor(st, v => v.cur === 8 && v.paused);
    check(was.added === '4' && was.list.length > 1 && ['cur', 'added', 'list', 'hearts', 'sets', 'kind'].every(k => s[k] === was[k]), `after a relaunch the same songs come next, and hearts and Sets are there (${JSON.stringify({ was, now: s })})`);
    const then = [(await next()).cur, (await next()).cur];
    check(then.join('') === `4${was.list[0]}`, `and they do play (${then.join(', ')})`);
    const old = JSON.parse(await fs.readFile(path.join(udir, 'session.json'), 'utf8'));
    check(!('playing' in old) && !('playNext' in old), 'the session no longer carries the lists');

    menuItem('controls-shuffle').click();
    await execU(`(() => { document.querySelector('audio')?.pause(); window.__sonusTest.act('clearUpNext'); window.__sonusTest.act('deleteSet', ${id}); window.__sonusTest.setLibrary([]); return 0; })()`);
    menuItem('view-new-design').click();
    await waitFor(`window.__sonusTest?.look`, v => v !== 'new');
    for (const f of files) await fs.rm(f, { force: true });
  } catch (err) {
    failures.push(`up next error: ${err.stack || err}`);
  }

  // ── The session: reopening comes back exactly as it was ─────────────────
  // Played A then B, B paused at 7s, shuffle on, repeat all, C queued to play next, on Now
  // Playing. The page is then reloaded, which is a relaunch as far as the renderer knows: it
  // saves on the way out (beforeunload) and restores from library:load. LAST on purpose: every
  // section before it keeps the page it started with.
  if (wants('session')) try {
    const execX = (c) => mainWindow.webContents.executeJavaScript(c, true);
    const menuClick = (id) => Menu.getApplicationMenu().getMenuItemById(id).click();
    const files = ['A', 'B', 'C'].map(n => path.join(app.getPath('userData'), `smoke-session-${n}.mp3`));
    for (const f of files) await fs.copyFile(path.join(__dirname, '..', 'test-fixture.mp3'), f);
    mainWindow.setContentSize(1000, 700);
    await sleep(400);
    const mk = (n, i) => `{ title: 'Session ${n}', artist: 'Session Artist', album: 'S', albumArtist: '', year: 2002, duration: 20, genre: '', thumb: null, lyrics: null, trackNumber: '', trackTotal: '', discNumber: '', discTotal: '', composer: '', comment: '', bpm: '', bitrate: 320, codecProfile: null, dateAdded: ${i}, playCount: 0, lastPlayed: null, filePath: ${JSON.stringify(files[i])} }`;
    await execX(`window.__sonusTest.setLibrary([${mk('A', 0)}, ${mk('B', 1)}, ${mk('C', 2)}]); window.__sonusTest.setView('library'); 0`);
    await waitFor(`document.querySelectorAll('.track-list .track-row').length`, v => v === 3);
    const playRow = async (i) => {
      await execX(`document.querySelectorAll('.track-list .track-row')[${i}].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
      await waitFor(`(() => { const a = document.querySelector('audio'); if (a) a.loop = true; return !!a && !a.paused && a.src.endsWith(${JSON.stringify(path.basename(files[i]))}); })()`, v => v === true);
    };
    await playRow(0);
    await playRow(1);
    await execX(`(() => { const a = document.querySelector('audio'); a.currentTime = 7; a.pause(); return 0; })()`);
    const before = await execX(`window.__sonusTest.getSession()`);
    if (!before.isShuffle) menuClick('controls-shuffle');
    for (let i = 0; i < 3 && (await execX(`window.__sonusTest.getSession().repeatMode`)) !== 'all'; i++) { menuClick('controls-repeat'); await sleep(100); }
    // C to play next, through the row's own menu
    await execX(`document.querySelectorAll('.track-list .track-row')[2].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 })); 0`);
    await waitFor(`!!document.querySelector('.track-dropdown')`, v => v === true);
    await execX(`[...document.querySelectorAll('.track-dropdown .track-dropdown-item')].find(b => b.textContent.trim() === 'Play Next').click(); 0`);
    await execX(`window.__sonusTest.openNowPlaying(true); 0`); // the song with the Library beside it (the split)
    const want = await waitFor(`window.__sonusTest.getSession()`, v => v && v.view === 'now_playing' && v.isShuffle && v.repeatMode === 'all');
    const upNextFile = () => { try { return JSON.parse(fsSync.readFileSync(path.join(app.getPath('userData'), 'up-next.json'), 'utf8')); } catch { return null; } };
    // what got saved (the 2s save) is what the app was
    const saved = await (async () => { const deadline = Date.now() + 8000 * SLOW; let v; while (Date.now() < deadline) { v = readSession(); if (v.view === 'now_playing' && v.isShuffle && Math.abs(v.currentTime - 7) < 0.6 && upNextFile()?.added.length) return v; await sleep(200); } return v; })();
    check(saved.currentTrackPath === files[1] && Math.abs(saved.currentTime - 7) < 0.6 && saved.isShuffle && saved.repeatMode === 'all' && saved.view === 'now_playing'
      && JSON.stringify(upNextFile()?.added) === JSON.stringify([files[2]]) && upNextFile().queue?.order?.length === 3 && saved.place === files[1] && saved.history[saved.history.length - 1] === files[0],
      `the session is saved as you go (${JSON.stringify({ t: saved.currentTrackPath && path.basename(saved.currentTrackPath), at: saved.currentTime, sh: saved.isShuffle, rp: saved.repeatMode, view: saved.view, place: saved.place && path.basename(saved.place), next: upNextFile()?.added.map(p => path.basename(p)), hist: saved.history.map(p => path.basename(p)) })}; the app had ${want && want.view})`);

    // the list that is playing (the Library, shuffled): its order is saved too
    const queueBefore = await execX(`window.__sonusTest.getQueue()`);
    // "relaunch"
    // (a mark on the old page: every wait below must be answered by the NEW one)
    await execX(`window.__sonusBeforeReload = true; 0`);
    mainWindow.webContents.reload();
    await waitFor(`!window.__sonusBeforeReload && !!window.__sonusTest && window.__sonusTest.getLibrary().length === 3`, v => v === true, { timeout: 15000 });
    const back = await waitFor(`(() => { const a = document.querySelector('audio'); const s = window.__sonusTest.getSession(); return { src: a ? a.src.split('/').pop() : null, paused: a ? a.paused : null, t: a ? a.currentTime : null, view: s.view, sh: s.isShuffle, rp: s.repeatMode, next: window.__sonusTest.getQueue().playNext.map(p => p.split('/').pop()), hist: s.history.map(p => p.split('/').pop()) }; })()`,
      v => v && v.src && v.t > 6 && v.view === 'now_playing');
    await sleep(1500); // and it stays paused (nothing starts it a moment later)
    const still = await execX(`(() => { const a = document.querySelector('audio'); return a ? { paused: a.paused, t: a.currentTime } : { paused: null, t: NaN, gone: true, lib: window.__sonusTest.getLibrary().length, s: window.__sonusTest.getSession().currentTrackPath, view: window.__sonusTest.getView(), reloaded: !window.__sonusBeforeReload }; })()`);
    check(back.src === path.basename(files[1]) && still.paused === true && Math.abs(still.t - 7) < 0.6,
      `reopened, the last song is back, paused where it stopped (${back.src} at ${still.t.toFixed(1)}s, paused ${still.paused})`);
    check(back.sh === true && back.rp === 'all', `with shuffle and repeat as they were (shuffle ${back.sh}, repeat ${back.rp})`);
    const queueAfter = await execX(`window.__sonusTest.getQueue()`);
    check(queueBefore.kind === 'library' && Array.isArray(queueBefore.order) && queueBefore.order.length === 3
      && queueAfter.kind === 'library' && JSON.stringify(queueAfter.order) === JSON.stringify(queueBefore.order) && queueAfter.at === queueBefore.at,
      `and the same shuffled order, from the same place (${JSON.stringify({ before: queueBefore.order && queueBefore.order.map(p => path.basename(p)), after: queueAfter.order && queueAfter.order.map(p => path.basename(p)) })})`);
    check(back.view === 'now_playing' && await execX(`window.__sonusTest.getView()`) === 'now_playing', `on the page it was on (${back.view})`);
    check(JSON.stringify(back.next) === JSON.stringify([path.basename(files[2])]) && JSON.stringify(back.hist) === JSON.stringify([path.basename(files[0])]),
      `with the Play Next queue and Previous's history (${JSON.stringify(back.next)}, ${JSON.stringify(back.hist)})`);
    // the split comes back too: the song on the left, the Library beside it
    const splitBack = await waitFor(`({ layer: document.querySelector('[data-np-layer]')?.dataset.npLayer, beside: window.__sonusTest.getSession().npBeside })`, v => v && v.layer === 'split', { timeout: 4000 });
    check(splitBack.layer === 'split' && splitBack.beside === true, `and the Library beside the song, as it was (${JSON.stringify(splitBack)})`);

    await execX(`window.__sonusTest.setView('library'); window.__sonusTest.setLibrary([]); 0`);
    for (const f of files) await fs.rm(f, { force: true });
  } catch (err) {
    failures.push(`session error: ${err.stack || err}`);
  }

  // Renderer console errors are failures (ignore benign autoplay policy noise).
  const realErrors = consoleErrors.filter(m => !/Autoplay|play\(\) failed|user didn't interact/i.test(m));
  if (realErrors.length > 0) failures.push(`renderer console errors: ${realErrors.join(' | ')}`);

  const partial = only.length > 0;
  if (partial) console.log(`SMOKE PARTIAL RUN (${only.join(', ')} only): not a release gate, run the full suite before building.`);
  console.log('SMOKE_RESULT:' + JSON.stringify({ ok: failures.length === 0, failures, metrics, ...(partial ? { partial: true, only } : {}), ...envInfo() }));
  app.exit(failures.length === 0 ? 0 : 1);
}
