# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Sonus — an Electron + Vite + React desktop MP3/audio player with a dark glassmorphic UI. macOS-focused (vibrancy, traffic-light title bar, file associations, dock/background-playback behavior).

## Nothing private in this repo (the user's rule)

This repo, its whole history, its pull requests and every release download are **public, permanently**. Never write any of these in a tracked file (this one and `docs/` included), a commit message, a pull request or release notes: the user's real name or email, their Mac's user name or home-folder paths (write `~/…` or `/path/to/…`), names of their own files and folders, keys or tokens, or anything about their life. When a lesson needs the real case behind it, describe it without those details. Don't say what was hidden or where either: "blurred the title with their name in X" points straight at it. Images can't be checked by a script, so **look at every screenshot at full size** before adding it.

- `scripts/check-private-info.cjs` runs before each commit (`.githooks/pre-commit`, switched on by `npm install`) and in `npm run build`.
- `scripts/check-package-contents.cjs` stops a build whose app holds anything but the files it needs.
- If either one fails, remove the cause. Never bypass it (`--no-verify`) or loosen it to get through. If something private was already pushed, stop and tell the user: deleting it in a new commit does not remove it.

## Commands

- `npm run dev` — Vite (`localhost:5173`) + Electron via `concurrently` + `wait-on`; the window loads the dev server, not `dist/`. It keeps its own data in `~/Library/Application Support/Sonus Dev` (the built app uses `.../Sonus`; the first launch copies the library, index, covers and session from it; delete `Sonus Dev` to copy again; `--user-data-dir` still wins). Closing its window stops Vite too.
  - **Kill any previous dev server first**, scoped to this project, from its root: `pkill -f "$PWD/node_modules"` (a bare `pkill -f Electron` kills VS Code too). `pkill -f` also kills **the shell running it** when the pattern appears anywhere in that shell's own command line (exit 144, the later steps silently never run): run a kill as its own command. If Vite prints `Port 5173 is in use` it binds 5174 while Electron still loads 5173, and you silently test stale code. Details: [docs/TESTING.md](docs/TESTING.md#dev-server-details).
- `npm run build` — `vite build`, then `electron-builder`: an **Apple Silicon only** `.dmg` + `.zip` in `release/` (the first build after an Electron update downloads it and needs network). File names come from `package.json`'s version, so a build overwrites that version's local artifacts. Packaging walkthrough: `BUILD_INSTRUCTIONS.md`.
- `scripts/verify-bundle.sh release/mac-arm64/Sonus.app` — structural checks on a packaged app (arm64 in every Mach-O binary, `LSMinimumSystemVersion`, six file associations, three Finder Services, one `app.asar`, the smoke fixture). **The app path must come before any flag.**
- `npm run lint` — ESLint (`eslint.config.js`). **The baseline is `5 problems (0 errors, 5 warnings)`**: three `exhaustive-deps` in `App.jsx` and one in `HomeDetailView.jsx` (each marked "intentionally omits"), plus TanStack Virtual's incompatible-library notice in `TrackList.jsx`. Don't "fix" those; a sixth warning is the signal.
- `npm run test` — vitest: `src/*.test.{js,jsx}` under jsdom + React Testing Library, `electron/*.test.mjs` as pure Node (which is why `artwork.mjs`, `indexStore.mjs`, `launchFiles.mjs`, `finderServices.mjs`, `folderScan.mjs`, `clipboardImage.mjs`, `pointerTracker.mjs`, `pointerMotion.mjs`, `appMenu.mjs`, `windowModes.mjs`, `libraryStore.mjs`, `session.mjs`, `tagWriter.mjs`, `tagBatch.mjs`, `safeSave.mjs`, `smallMenu.mjs`, `guardedFile.mjs`, `keptFiles.mjs`, `addMusic.mjs`, `lyrics.mjs` and `dockPlace.mjs` are Electron-free). One file: `npx vitest run src/TrackRow.test.jsx`; by name: `npx vitest run -t "formats m:ss"` (a typo matches nothing and reports success). **A green run says little about the UI**: `App.jsx`, `HomeView.jsx`, `TagEditorWindow.jsx`, `TrackList.jsx`, `MiniPlayer.jsx`, `usePlayerCore.js` and the Chill components are exercised only by the smoke suite ([coverage](docs/TESTING.md#unit-test-coverage)).
- **Smoke suite** (`electron/smokeTest.mjs`): `npx vite build && npx electron . --smoke` boots the **built** app against a temp `userData`, drives real Electron + Chromium, prints one `SMOKE_RESULT:{...}` line and exits 0/1. Several guards (the built CSS's blur, packaging) only exist in a built app. What it covers, its metrics and its test hooks: [docs/TESTING.md](docs/TESTING.md#the-smoke-suite-what-it-covers).
  - **Test budget by change size — the user's rule, after a one-line fix cost three full runs (the Chill scenes, the 20k bench and all) and they had to stop it twice:** a **small** change (one handler, one style): read the code first, then run **only the one section** that covers it, once, plus one run against the old code if you added a check. **No full suite.** A **medium** change (a feature across files): only the sections it touches; one full run only when the user asks for a build. A **release or a `.dmg` build**: the full suite once, on the built app. Before running a new check, re-read it against the code it drives (which element, which state, whether something animates): every wrong selector or unsettled read costs a whole run.
  - **While iterating, run only the section you touched**: `--only=menus` (or `SONUS_SMOKE_ONLY=a,b`; sections `tracklist, header, mini, menus, adddialog, split, strip, listrows, chillend, chillswitch, tagwrite, folder, writers, reindex, fileopen, save-playing, reopen, tageditor, tags, bench, frames, mix, queue, missing, shell, next, lyrics, library, pages, find, wall, small, upnext, sets, chill, addmusic, care, listen, session`), ~10s instead of ~5min. The result says `partial: true`: **a filtered pass is never the gate**; one full run at the end, in the background. The names can mislead: the title strip, the song's pill and the 380px checks are in `mini` (`header` is the tracklist's column header); the split and its motion are in `split`.
  - **The packaged app runs it too**: `release/mac-arm64/Sonus.app/Contents/MacOS/Sonus --smoke` (the fixture and the suite ship in `app.asar`: the acceptance test on any Mac). A cold launch with files: `npx electron . --smoke --open-file=/tmp/a.mp3 --open-file=/tmp/b.mp3`. Against a development React build (StrictMode's double updaters): [docs/TESTING.md](docs/TESTING.md#driving-the-app-outside-the-suite).
  - When the user is away, run it as `caffeinate -di npx electron . --smoke`. **Never beside another Electron process** (a second `--smoke`, or a live `npm run dev`): it fails `save-while-playing`, the 20k scroll and the frame probe spuriously.
  - Writing checks: sync on conditions, never fixed sleeps (wait for two identical samples before judging geometry; the fixture is 20s, so loop it in long blocks; sample brief peaks in the page on `requestAnimationFrame`), and **prove each new check fails on the bug** by putting the bug back temporarily. The full rules: [docs/TESTING.md](docs/TESTING.md#writing-smoke-checks).
- `ELECTRON_RUN_AS_NODE=1 node_modules/.bin/electron scripts/check-quit.cjs [Sonus.app]` — the **real quit test** on the built app (throwaway profiles; one Quit each from a visible window, a closed one, the strip and the small player; checks it exited and what it reopens as; ~1 min). Run it after anything that touches quitting, window lifecycle or the session. It needs Electron-as-Node and must not pass that variable on to Sonus.
- `node scripts/measure-speed.mjs [Sonus.app]` — **speed numbers** (launch, scroll frames, memory, and CPU / GPU / app re-renders / background frames while paused, playing and in the strip), on a made-up 20,000-song library in a throwaway profile; ~2 min. Without an app path it measures this folder's `dist/` (`npx vite build` first). `--why` instead shows what the GPU is busy with while a song plays, one effect taken away at a time, `--new-design` measures the new design (add `--looks` for each look of its Now Playing, `--memory` for what holds the memory, or `--without` for memory without one thing at a time; Linux numbers do not predict a Mac's), `--screens` Listen, Care, Chill and adding 20,000 songs (~5 min), and `--small` its small player. Nothing passes or fails: compare before and after on the same Mac, with Sonus quit and nothing else running. In the app it is `--perf` (`electron/perfTest.mjs`).
- `node scripts/make-test-fixture.mjs` — regenerates `test-fixture.mp3` (see "Working in this repo").
- Asset scripts (Pillow only, from the repo root): `python3 scripts/make-app-icon.py` (the app icon from `build/icon-art.png`; keep its superellipse mask, see [PITFALLS](docs/PITFALLS.md#known-accepted-issues-dont-fix-opportunistically)), `scripts/fit-chill-room-posters.py` (measures the study room's poster and lyrics-paper quads; run it **before** the mask script), `scripts/make-chill-room-mask.py` and `scripts/make-chill-beach-mask.py` (each with `--preview`; the Chill scenes are calibrated to those photos), `scripts/prepare-screenshots.py` (README assets; its username redaction has caveats). Full notes: [docs/TESTING.md](docs/TESTING.md#asset-scripts-full-notes), [screenshots](docs/TESTING.md#readme-screenshots).
- `npm run preview` — Vite's static preview (rarely needed, no Electron). There is no `typecheck` script (plain JS/JSX).
- **Without a Mac** (a Linux cloud session): `npm ci`, `npm run lint`, `npm run test` and `npx vite build` work. `CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --linux dir` proves what goes into the app, since it runs the same package check. The `.dmg`, `verify-bundle.sh`, the Rosetta run and anything about the glass, the Dock or the strip need the Mac: say they were not checked.

## Cutting a release

`BUILD_INSTRUCTIONS.md` covers *building*; this is *publishing*. The repo is public at **https://github.com/panawel/sonus-player** and releases carry the `.dmg` + `.zip` as GitHub Release assets — they cannot live in the tree, since GitHub hard-rejects files over 100MB.

1. **Bump the version first, even when `package.json` looks new**: after a release `main` keeps that release's number while newer work lands on it, so compare it with the latest tag (`git ls-remote --tags origin`) (`npm version <x.y.z> --no-git-tag-version`, plus the `shasum` example in `README.md`; **the first release after 1.10.1 must also change the README's download section, badges and requirements from universal and macOS 12 to Apple Silicon and macOS 13**, which still describe 1.10.1 on purpose): the artifact file names come from `package.json`. Commit everything: **`git status` must be clean before building.** The artifacts have to provably correspond to the tag, not to a slightly-earlier local build. Note the reverse too: **any `npm run build` before the bump overwrites the already-published version's `.dmg`/`.zip` in `release/`** (same file names); the copies on GitHub are untouched, but the local ones stop being the released bytes. (The user clears old versions out of `release/` themselves. **1.10.1 is the oldest version with files on GitHub**: those of 1.0.0 to 1.10.0 were deleted on purpose, so never re-upload them; their notes and tags stay.)
2. `npm run build` (it stops by itself if anything private or unexpected got into the app; fix the cause, never skip the check) → `./scripts/verify-bundle.sh` → smoke the packaged binary. `smokeTest.mjs` ships inside the app, so the final zero-failure run must be of the same build you publish. **Follow the release test protocol below; never loop full runs** (1.9.0 burned ~2 hours on eight full ~15-min rounds, one fix each, until the user stopped it).

**Release test protocol** (each step exists because skipping it cost real time):
- **Before release day:** every new or changed smoke check gets one run of its own section on the packaged app while the feature is built (`npm run build`, then `release/mac-arm64/Sonus.app/Contents/MacOS/Sonus --smoke --only=<section>`).
- **Write checks slow-machine-safe from the start:** wait for the settled state (never a fixed sleep), drive input in the page when the test needs a steady stream (synthetic wheel events arrive in sparse bursts on a slow machine), and scale frame counts and sample sizes with `SLOW`.
- **One full run collects the failure list.** Read every failure, sort them into app bugs and test timing, and fix all of them in **one batch**.
- **Iterate on sections, not the suite:** after the batch, rebuild once and rerun only the failing sections (`--only=a,b`). Full runs are for the final check only.
- **Time-box:** at most **two** full rounds. If either still fails after that, stop and report to the user: which checks, app bug or test timing, and the options (publish, or keep fixing). Don't start a third round on your own.
- **Nothing else running during a run:** no other Sonus (`ps aux | grep -i sonus`; the user's installed copy counts), no `npm run dev`, no uploads or builds alongside. A run during the 500MB asset upload failed in sections that passed every other time.
3. `shasum -a 256` both artifacts. The hashes go into the release notes verbatim: for an unsigned app that is the *only* integrity signal on offer, so a wrong one is worse than publishing none.
4. Tag, push, create the Release, upload both assets. **Create it as a draft** (`"draft": true`), upload, verify (next step), then `PATCH` `{"draft": false, "make_latest": "true"}`: that way the public never sees a release without its files. `release/` may still hold earlier versions' artifacts, so upload only the new version's two files by name. Don't rebuild between hashing and uploading: a rebuild changes the bytes, and the hashes in the notes would no longer match.
5. **Verify by downloading the stored asset and re-hashing it** — not by re-hashing the local file, which proves nothing about what GitHub actually stored. A draft's assets can be fetched with the token: `curl -L -H "Authorization: Bearer $TOKEN" -H "Accept: application/octet-stream" https://api.github.com/repos/panawel/sonus-player/releases/assets/<id>` (the `id` is in each upload response). Afterwards check the unauthenticated download URL answers 200 and that every `src=` in the README resolves on `raw.githubusercontent.com`.

Repeat the Gatekeeper instructions *inline* in the release notes. People arrive at the Releases page directly from a link and never see the README, and an unsigned app that appears broken on first launch is the single biggest drop-off point.

**Environment gotchas on this machine** (each cost real time to rediscover):
- **`gh` is not installed** (Homebrew is, at `/opt/homebrew` — it's where `ffmpeg`/`ffprobe` come from, which is how screen recordings get analysed frame by frame). Releases go through the GitHub REST API with the token already in the macOS keychain — `printf 'protocol=https\nhost=github.com\n\n' | git credential fill` yields it. Never echo it.
- **The system `python3` has no CA bundle**: `urllib` dies with `CERTIFICATE_VERIFY_FAILED` on any HTTPS call. Use `curl` for the API and `python3` only for assembling/parsing JSON locally.
- **Annotated tags don't resolve to commits.** `git rev-parse v1.0.0` returns the tag *object*; comparing it to `HEAD` reports a phantom mismatch. Use `git rev-parse 'v1.0.0^{}'`.
- **Git identity here is repo-local `panawel`** with GitHub's private address (`132663023+panawel@users.noreply.github.com`), deliberately different from the global one. Don't "correct" it: commit author details are public too.
- **Never rerun until one run happens to be green**: that drove 1.9.0's two-hour loop. Capture the *full* failure text; the same assertion failing twice is real. The known harness causes, found under Rosetta but true of any slow machine: [docs/TESTING.md](docs/TESTING.md#rosetta-runs-and-flaky-failures).
- **Before calling any failure a flake**: check `ps aux | grep -i electron` for another instance, look at `frameTimeMs.max` (a huge value is a stall), rerun under `caffeinate`. And don't explain an intermittent failure away without evidence: the Chill idle-fade "flake" was a real bug (same page).

- **Tooling gaps on this machine.** The system `python3` has Pillow but **no numpy/scipy/OpenCV** — for numeric fitting (the Chill mode homography was fitted with a small Levenberg-Marquardt in plain Node) use Node. And `python3 -I` (isolated mode, which the "untrusted data" guidance suggests for scripts that read downloaded files) **hides the user site-packages, so `import PIL` fails under it**; run plain `python3` from a directory with no stray `.py` files instead. `sed -i` needs `''` on macOS (`sed -i ''`); there is no `timeout`.
- **The Claude desktop app's browser pane can't run a local page's scripts from `file://`** — it renders a static `data:` snapshot with `script-src 'none'`, even for files inside the project. To show something live (spinning, interactive), serve the folder (`python3 -m http.server <port> --bind 127.0.0.1`), navigate to `http://127.0.0.1:<port>/…`, and stop the server afterwards. `screenshoots/` is gitignored, which makes it the right place for local-only mockups — but remember they may contain the user's own album art.

## Architecture

**The new design** (`src/next/`, View > New Design) is being built beside the old one and replaces it in 2.0. `src/look.js` picks the look and loads only that one; `App.jsx` is the old shell. So far it is Listen (the first page: what to play now), Now Playing (in four looks, with Chill Mode), Up next, the Library (the wall of covers, Songs, albums, artists, genres and a page for each, search everything with ⌘K, mixes), Sets and Favourites, Add Music and the first launch, Care (what songs lack, and one change for many), the small player in three sizes and five looks (a window of its own, `electron/smallPlayer.mjs`) and the Dock player (`electron/dockPlayer.mjs`). Its rules are in [The new design](docs/ARCHITECTURE.md#the-new-design-srcnext): read them before adding a screen.

**Three layers, strict separation:**
- `electron/main.js` — the main process. Owns `BrowserWindow` creation/lifecycle, all `ipcMain` handlers (file dialogs, metadata parsing, MP3/FLAC/WAV tag writes), and OS integration (`open-file` for double-click-to-open, Finder Services, `electron-window-state` for remembered window geometry). **One native context menu**: the new design's small player (`smallMenu.mjs`), whose window is too small for a page menu. Every other menu is rendered in the renderer.
- `electron/preload.cjs` — the only bridge between them. Uses `contextBridge.exposeInMainWorld('electronAPI', {...})` with `contextIsolation: true` / `nodeIntegration: false`. Every renderer→main capability must be added here explicitly; the renderer has no other access to Node/Electron APIs.
- `src/` — the renderer, a standard Vite + React 19 app. The main window is two layers: **the player** (`src/player/`: `PlayerHost.jsx` + `usePlayerCore.js`, no look; it owns the library, the queue, `<audio>`, media keys, menu and strip commands, and all saving) and **the shell** (`App.jsx`: every screen and the view routing between `'home'` / `'library'` / `'now_playing'`), which reads it with `usePlayer()`. See [The player and its shell](docs/ARCHITECTURE.md#the-player-and-its-shell). The other meaningful pieces: the unified tracklist engine (`TrackList.jsx`, `TrackRow.jsx`, `TrackListHeader.jsx`, `useTrackSelection.js`, `useTrackSort.js`, `trackUtils.js` — see [Tracklist engine](docs/ARCHITECTURE.md#tracklist-engine-tracklistjsx--trackrowjsx--tracklistheaderjsx--hooks)), `HomeView.jsx`, `HomeDetailView.jsx`, and `TagEditorWindow.jsx` (the Tag Editor, mounted instead of `App` in its own `BrowserWindow` — see [Tag Editor](docs/ARCHITECTURE.md#tag-editor--a-separate-window-not-a-view)). `StripApp.jsx` is a third such window (Strip mode's slim player beside the Dock, `?strip=1` — see [Strip mode](docs/ARCHITECTURE.md#strip-mode-a-separate-window-beside-the-dock)). `src/main.jsx` is the entry point that decides which to mount, based on the `?editor=1` / `?strip=1` URL query flags.
- `electron/artwork.mjs` (pure artwork normalization/repair), `electron/indexStore.mjs` (JSON metadata index + play stats — deliberately isolated so a future SQLite swap is contained), and `electron/folderScan.mjs` (recursive directory expansion for drag-and-drop and the Add Music dialog) are Electron-free modules unit-tested directly by vitest. So are `electron/libraryStore.mjs` (the only code that may write `library.json`) and `electron/keptFiles.mjs` (favourites, Sets, Up next, lists played): files nothing else can rebuild, kept by `electron/guardedFile.mjs`.

Dev vs packaged loading is decided by `app.isPackaged` in `main.js`: dev loads `http://localhost:5173`, packaged loads `../dist/index.html`.

**Layouts** (full overview: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#overview-one-window-many-layouts)): at or below `NARROW_LAYOUT_BREAKPOINT` (`innerWidth <= 560`, so full width starts at 561px; `minWidth` 380) the shell goes phone-portrait (icon-only tabs, single-column Now Playing, `PlayerPillNarrow.jsx`). At or below `MINI_LAYOUT_HEIGHT_BREAKPOINT` (420px tall) `MiniPlayer.jsx` replaces the shell (the app stays mounted, hidden); shrinking that below 180px becomes **Strip mode**, its own frameless window (`StripApp.jsx`, `?strip=1`) beside the Dock while the hidden main window keeps playing (`strip:state` / `strip:command` IPC). Full-width Now Playing splits with the Library (`splitView.js`): the top bar's **Library and Now Playing are toggles** there (both lit = the split, shown as one joined glass shape; Lyrics, in the song's pill, takes the Library's half) and has **Chill mode** (`ChillScene.jsx`: a photo scene filling the window, calibrated to the bundled `turntable.jpg` / `beach.jpg` / `room.jpg` and their generated masks — the deliberately >1MB assets). The title strip is two floating glass pills (centred: back | Home | Now Playing | Library | +; at the right the song's pill, Lyrics · Chill, only while Now Playing is open and never in Chill), and whatever comes and goes there is a spring-driven `<Bubble>`. Search is the list's own field, in the column header of the Library and of a details page (🔍, ⌘F, or typing a letter searches the page you're on; from Home or Now Playing ⌘F goes to the Library; `librarySearch.js`). The glass card runs to the window's top, reserving `TITLE_STRIP_HEIGHT`.

Library's and the detail pages' extra columns (Album/Year/Genre) appear one at a time as the window narrows, a separate mechanism from the narrow breakpoint; the thresholds live in `trackUtils.js` and none may drop below 780px (a 700px smoke check depends on it).

## Things that fail silently

Each looks fine in `npm run dev` (or by eye) and breaks somewhere you won't notice. One line each here; **the full entry, with the real case behind it, is in [docs/PITFALLS.md](docs/PITFALLS.md)** — read it before touching that area.

| Don't | Because |
| --- | --- |
| Hand-write `-webkit-backdrop-filter` | Kills the blur in **packaged builds only** (section below). |
| Put the tracklist column header back inside a scroll container | Rows pass behind it; the opaque fill it then needs darkens on scroll. |
| Animate the column header's *height* | `scrollMargin` is measured once in a layout effect: windowing and `scrollToIndex` desync. |
| Point `scrollElRef` at anything but the real scrolling ancestor | Virtualization silently stops: every row mounts. |
| Read the metadata store without `await ensureStoreLoaded()` | Every path looks unknown: placeholders and a full spurious reindex. |
| Detect the pointer over a `-webkit-app-region: drag` area with page mouse events | The page never gets the pointer there (and synthetic input bypasses that, so tests pass). Track it from main (`pointerTracker.mjs`, `pointerMotion.mjs`). |
| Hide the app under the mini player with `visibility: hidden` or `display: none` | Descendants override `visibility`; `display: none` loses every scroll position. It's `inert` + `opacity: 0`. |
| Conditionally render `HomeView` instead of `display: none` | Every artwork is decoded again on each visit: the freeze returns. |
| Remove `nativeTheme.themeSource = 'dark'` or any one vibrancy flag | The glass needs the window flags, the CSS and this line together. (The new design has a solid window instead: `savedLook` / `setWindowGlass` in `main.js`.) |
| Drop `corsEnabled` from the `sonus-thumb` scheme | Renderer `fetch()` of thumbnails is refused; `<img>` still works, so it looks fine. |
| Save scroll position in an effect cleanup | `display: none` has already collapsed it: always 0. Save in `onScroll`. |
| Rely on `setCurrentTrack` alone to (re)start playback | The same track gives the same `src`: no DOM change, no autoplay. `playTrack` restarts it explicitly. |
| Set `isPlaying` optimistically before audio starts | `onPlay` / `onPause` are the only source of truth. |
| Use `BrowserWindow.center()`, or resize a window without repositioning it | `setContentSize` pins the top-left; `center()` was ~40px off. |
| Reintroduce base64 artwork into track objects | The index/thumbnail architecture exists to keep it out of the renderer heap. |
| Upgrade Electron without checking `LSMinimumSystemVersion` and its breaking changes | It can silently drop a macOS version, or an API the app uses (section below). |
| Open a file dialog without a `defaultPath` | Since Electron 43 it always opens in Downloads. Add Music remembers its last folder itself (`add-music-folder.txt`). |
| Remove `build.files` or the `afterPack` check from `package.json`, or assume `.gitignore` keeps a file out of the app | electron-builder ignores `.gitignore` and packs the whole folder, local files included. A new runtime file outside `dist/` and `electron/` must be added to `build.files` **and** to `ALLOWED` in `scripts/check-package-contents.cjs`. |
| Ship a build without `scripts/verify-bundle.sh` | A missing helper, file association or Service looks fine until someone uses it. |
| Move Inter back to a CDN `@import`, or break the bundled woff2 paths | Silent fallback to `-apple-system`; guarded by a `FontFace.status` assertion. |
| Test font loading with `document.fonts.check()` | True even for a family that doesn't exist. Use `FontFace.status === 'loaded'`. |
| Give an element inside `.glass-panel` (any `backdrop-filter` surface) a z-index to beat something outside it | `backdrop-filter` makes a stacking context (and the containing block for `position: fixed`). Make it a true sibling (the old floating search panel had to render at the root for exactly this). |
| Dedupe against library membership before deciding what Play Next queues | Already-in-library tracks never reached `forcedNextQueueRef`. Dedupe decides only which rows are inserted. |
| Trust `getComputedStyle` + `elementFromPoint()` for the colour text renders | A box-shadow can paint over it and is not hit-testable. Check pixels (`capturePage` + PIL). |
| Put a side effect inside a `setState(updater)` | StrictMode calls updaters twice in dev only. Keep them pure; read state through the mirror refs. |
| Assume z-index decides between a `drag` area and the buttons over it | Electron builds drag regions in **document order**: the drag band goes before the buttons. Tests can't see it (they bypass the OS drag layer). |
| Give a menu item an accelerator that is also a text-editing key | It wins over the focused field. Play/Pause has none; Next/Previous are ⌥⌘←/→; ⇧⌘R is Force Reload. |
| Add or move content in the mini player without checking the 180px minimum | ~124 of the ~128px are used; `--mini-*` vars and the `max-height: 215px` override; smoke checks 380x180 and 380x205. |
| Trust a `-webkit-app-region` area you cannot drag | A native region can only be asserted. Make a provable drag page-driven (`window:drag`) and swallow the click after it. |
| Parse an open-file batch without `expandOpenedPaths`, or rename a Service by renaming its `.workflow` | Folders fail silently; a Service's title is in its `Info.plist` (change it, bump `SERVICES_VERSION`). |
| Check Chill mode's DOM the instant `.chill-scene` exists | It is hidden until ready: wait for `[data-chill-state="ready"]`; never reveal a scene before `onReady`. |
| Let the main window be saved, or open, shorter than 180px | It can then be neither dragged nor used; `prepareMainForQuit` and the launch clamp guard it. |
| Trust that one Quit quits, or record "strip open" in a close handler | A hidden main window got `window-all-closed` instead of quitting; the strip closes first. Record in `before-quit`; test with `check-quit.cjs`. |
| Decide in a bubble-phase keydown listener whether another handler will take the key | React re-renders between listeners. Listen in the capture phase (`escapeToBrowseRef`). |
| Put a window beside the Dock by resizing a titled window | macOS keeps titled windows out of the Dock's band; only a frameless one with `enableLargerThanScreen` (Strip mode's own window). |
| Hide the traffic lights without a structural restore | Only via `setWindowButtons` in main, which restores them whenever Chill tracking stops. |
| Test a button that opens a menu with a scripted `.click()` alone | Menus close on any document click. Click with `sendInputEvent`, then move the pointer away. |
| Remove the `-webkit-app-region: initial` reset in `index.css`, or write `none` there | Drag areas are inherited since Electron 44: one glow spreading out of a `no-drag` box made the title strip undraggable. `none` means `no-drag`. |
| Mark a layer that covers the title strip `no-drag` | The window becomes immovable. Only content below the strip is `no-drag`; smoke resolves the region across the strip. |
| Change a large or blurred surface's colour with a CSS transition, or show the thumbnail before the sharp cover | Repaints every frame (patchwork). Crossfade fixed-colour layers by opacity (`useCrossfadeStack`); keep the old cover until the new one is decoded (`coverCache.js`). |
| Make a flash by mixing toward white or adding a white overlay | It's an exposure gain on the picture's own colours (and the DOM overlays); verify with measured luminance ratios. |
| Fake typing (or any detailed body part) by warping a photo's pixels | It reads as wiggling and was rejected. Animate what a photo can carry: rain, light, a screen. |
| Write a regression check without proving it fails on the bug | It may pass on the bug. Run it against the bug and calibrate between the two. |
| Judge an overlay's fit from a coarse crop | Measure the edges (`fit-chill-room-posters.py`) and look at its overlays; a corner may move ≤9px from a reviewed seed. |
| Upload a data texture to WebGL with the default colour handling | Masks are weights: `UNPACK_COLORSPACE_CONVERSION_WEBGL = gl.NONE`. Keep the `<img>` under any canvas as the fallback. |
| Ease the Chill record by changing a Web Animation's `playbackRate` every frame | It stays pending, then snaps. `updatePlaybackRate` in coarse steps; assert the angle advances. |
| Size a component with `getBoundingClientRect()` while an ancestor transforms | The rect includes the scale. Use `clientWidth` / `clientHeight`. |
| Size or compare Now Playing's cover with `getBoundingClientRect()` | It "breathes" (a 12s 1.8% scale). Use `offsetWidth` about its centre; place things beside it from its own `min(100cqw, 100cqh, 820px)`, outside its wrapper. |
| Seed a smoke library with fake file paths | The focus-time `checkPaths` sweep marks them missing mid-suite: grey, and skipped by playback. Give every fixture track a real file (a copy of `test-fixture.mp3`). |
| Put `<audio>`, a playback key, a media key, a Controls menu command or a library save in a shell (`App.jsx`) | The player (`src/player/usePlayerCore.js`) already has it: one press acts twice, and the music stops when the look changes. Smoke section `shell`. |
| Rebuild a file's tags from the Tag Editor's form | Whatever the form doesn't show is erased from the user's file (ReplayGain, MusicBrainz ids, sort names). `tagWriter.mjs` writes only the fields that differ. |
| Change many songs in a loop of your own | No Stop, no ⌘Z, and two changes can cross. `electron/tagBatch.mjs` does it, and opens the playing song again. Smoke section `care`. |
| Write into a song file except through `safeSave.mjs`, or make it a temp file renamed over the song | A cut-off write destroys the song: 12 of 12 kills did before it. A rename needs the folder's permission and loses Finder tags and dates. The copy is made in `userData`. |
| Read or write lyrics except through `lyrics.mjs`, or send the editor's lyrics back when the user didn't change them | Times of timed lyrics are lost without a sign: only the words are on screen. |
| Put a song's line times in the index, or find the line being sung in a `requestAnimationFrame` loop | Songs already indexed are never read again, so theirs stay empty; a loop keeps the window drawing. `lyrics:read` reads the file when it plays; `followSong` sets one timer for the next line. Smoke section `lyrics`. |
| Look a playing song up in `library`, or replace the library with opened files | A song opened from Finder is a *visitor*: it plays without being in the library. Use `songByPathRef` in the player; nothing that opens files may call `setLibrary` with a new list. |
| Remove a song because its file is missing, or write `library.json` outside `libraryStore.mjs` | An unplugged drive emptied the library for good. Mark it `missing`; the store is what keeps backups and refuses to save after a failed load. |
| Compare a `requestAnimationFrame` timestamp with `performance.now()` | Different clocks: on a slow Mac the frame's ran 400-700ms ahead, so LiquidCover's scroll hold let frames through on Intel only. Same clock on both sides. |
| Expire the restore-time autoplay suppressor (`suppressNextAutoplayRef`) on a timer | A slow Mac loads the song after the timer: the paused song starts by itself. It waits for its autoplay; every deliberate play clears it. |
| Start a song without `startList` (or move the list's place for a "Play Next" song) | The list that plays is `playQueueRef`: a bare `playTrack` leaves the old list playing after it (the bug where an artist's songs carried on after a Library pick). |
| Work out the next song, or change Up next, outside `takeNext` and the player's Up next actions; or make the new design's lists follow `visiblePathsRef` | What Up next shows stops being what plays, and sorting the Library changes it. In the new design a list is fixed when Play is pressed. Smoke section `upnext`. |
| Put a heart (or anything that changes often) on the track objects | A changed track makes a new `library` array: 20,000 songs are sorted again for one heart. Hearts are in `player/favourites.js`. |
| Put the playing time back in App state | It re-rendered the whole app ~4 times a second. It lives in `playbackClock.js`; only what shows it uses `usePlaybackTime`. Smoke (`save-playing`) checks it. |
| Give the new design (`src/next/`) an endless CSS animation, or a `requestAnimationFrame` loop of its own | Either keeps the whole window drawing at 120 a second. Long motion goes on the stage's clock (`stage.js`, 30 a second, nothing while paused or hidden). Smoke section `next`. |
| End an entrance in the new design with `animation: … both` | It never lets go: the page stays a layer of its own in graphics memory. The keyframes only say where it comes from, so `backwards` looks the same (with `isolation: isolate`, for the stacking it had). |
| Put something to click or point at in the new design's page without `no-drag` | The page is a window-drag area: on the Mac it never gets the pointer there, and tests click right through. The wall of covers was merged like that. Smoke section `pages`. |
| Shade or blur the new design's pages yourself, or build a list, menu or button of your own there | The picture already dims itself behind a page (`stageLayout`), and `src/next/ui/` has the pieces. |
| Write both looks' `import()`s as one `?:` in `look.js` | Vite 8 preloads only one branch's files: the new design came up without its stylesheet, in the built app only. |
| Send anything to the page at `did-finish-load` and count on it arriving | The screens load after it. The page asks (`library:load`), or main waits (`libraryLoadServed`, reset on `did-navigate`). |
| Add a button to the song's pill (`NowPlayingPill.jsx`) without checking 561px wide | It clears the centred pill there with two buttons; a third (the old Library button) overlapped it by ~20px. Smoke checks 561px and 380px. |

Verify with `npm run test` **and** the smoke suite — several of the above are only observable in a built app, which is exactly what `--smoke` runs against.

### `backdrop-filter`: never hand-write the `-webkit-` prefix

**This broke every glass surface in the packaged app and went unnoticed, so treat it as a hard rule.** In `index.css`, write only the unprefixed `backdrop-filter`. Vite emits both spellings itself.

Writing both by hand is what breaks it: Vite's CSS minifier collapses a `backdrop-filter` + `-webkit-backdrop-filter` pair down to the **`-webkit-` one alone**, and Electron 41's Chromium has *removed* that property (`CSS.supports('-webkit-backdrop-filter', 'blur(10px)')` → `false`). The declaration is then dropped entirely and the element renders with no blur.

The failure mode is why it survived so long: `npm run dev` serves unminified CSS, where the unprefixed declaration is still present, so it looks perfect. Only the built/packaged app loses its glass. `.glass-panel`, `.track-dropdown`, and `.confirm-modal-panel` were all affected. (Inline React styles — the player panel, the NP overlay — were never affected, since those aren't minified.)

The smoke suite asserts `.glass-panel` has a real computed `blur()` against the **built** CSS. That assertion is the regression guard; don't delete it.

### The macOS support floor, and why Electron is pinned

Since Electron 45 the app is **Apple Silicon only, macOS 13 or newer** (the user's decision, 2027-01-01). **1.10.1 is the last universal version**, and the last for Intel Macs and macOS 12; its downloads stay on GitHub.

`package.json` pins **`electron` exactly, with no caret**: a routine `npm update` could otherwise raise the macOS floor or remove an API silently. Each Electron version is supported for only a few months (45 until 27 April 2027, tentative), so plan an update at least twice a year. For each one:

1. Read [the breaking changes](https://www.electronjs.org/docs/latest/breaking-changes) for **every** major version you skip, and grep the app for what they name. 41 to 45 cost four: drag areas became inherited (not in that list; the smoke suite found it), the clipboard became asynchronous and lost `readImage()` / `writeImage()` (`electron/clipboardImage.mjs`), dialogs stopped remembering their folder, and npm no longer downloads Electron on install (it does on the first run, or with `npx install-electron`).
2. Check the floor; `scripts/verify-bundle.sh` fails when it is not the expected `13.0`:

```bash
/usr/libexec/PlistBuddy -c "Print :LSMinimumSystemVersion" release/mac-arm64/Sonus.app/Contents/Info.plist
```

Chromium and Node are bundled, so the floor is almost the whole compatibility story.

### Known accepted issues (don't "fix" opportunistically)

Full entries: [docs/PITFALLS.md](docs/PITFALLS.md#known-accepted-issues-dont-fix-opportunistically).

- `webSecurity: false` is required for `file://` audio/art against the dev origin; don't flip it without a custom protocol replacing it.
- `npm audit`'s `shell-quote` and `undici` advisories are dev-only tooling, never shipped. Accepted. **Those for `electron` and `music-metadata` are not**: both ship in the app, so weigh them before a release (an Electron bump also needs the macOS floor check above).
- Orphaned thumbnails in `userData/thumbs/` are not garbage-collected (a few KB each). Accepted.
- Inter (`@fontsource/inter`, a devDependency) bundles all seven subsets (~520KB woff2, plus ~680KB of never-loaded `.woff`): latin alone would drop Cyrillic and Greek titles to the system font.
- `app.asar` ships the fixture MP3 and the `*.test.mjs` files on purpose: that is what lets the packaged app run `--smoke` on a target Mac.
- The build is **unsigned and un-notarized**: right-click → Open on Ventura, System Settings → "Open Anyway" from Sequoia. `codesign --verify` failing on the ad-hoc signature is normal.
- `react-hooks/refs`, `set-state-in-effect` and `immutability` are disabled (React Compiler diagnostics; the render-time mirror-ref idiom is deliberate).
- The app icon is not on a grey plate because of its **alpha outline**: a superellipse |x|^5 + |y|^5 = 1, 824px in the 1024 canvas (a rounded square gets plated). Edit `build/icon-art.png`, never the outputs; keep the mask curve.

### Genuinely dead code (unlike everything above, this *is* safe to delete)

Almost all of this file argues that something which looks removable is load-bearing. The inverse is worth writing down too, so the next reader doesn't have to re-derive it by grep. All of the following are verified unreferenced:

- **CSS in `index.css`** — `.track-header-sort-chip` (left over from the deleted Sort dropdown), `.track-list-header-title` and `.track-list-header-meta` (the deleted Library identity line, whose *absence* the smoke suite asserts), and `.np-text-block`.
- **`src/MarqueeText.jsx`** — committed but imported by nothing. The player panel uses the inline `.marquee-scroll` class instead, so the shared `@keyframes marquee-scroll` can be changed without touching this file.
- A **stale comment block** immediately above `.track-list-header` still describes the deleted sticky/`--scrolled` header design; the correct comment follows right after it.

Deleting these is safe but optional — they cost nothing at runtime, since unused CSS rules and an unimported module are dropped or never loaded by the bundler.

## Deep-dive reference

Everything below lives in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Read the relevant section *before* editing that area — most contain constraints that fail silently.
- [Home view (`src/HomeView.jsx`, `src/HomeDetailView.jsx`)](docs/ARCHITECTURE.md#home-view-srchomeviewjsx-srchomedetailviewjsx)
- [Mix ("Start Mix" recommendations)](docs/ARCHITECTURE.md#mix-start-mix-recommendations)
- [Scroll position preservation across views (`App.jsx`)](docs/ARCHITECTURE.md#scroll-position-preservation-across-views-appjsx)
- [Tracklist engine (`TrackList.jsx` + `TrackRow.jsx` + `TrackListHeader.jsx` + hooks)](docs/ARCHITECTURE.md#tracklist-engine-tracklistjsx--trackrowjsx--tracklistheaderjsx--hooks)
- [Column-cycle sorting (no Sort dropdown)](docs/ARCHITECTURE.md#column-cycle-sorting-no-sort-dropdown)
- [The column header lives OUTSIDE the scroll container](docs/ARCHITECTURE.md#the-column-header-lives-outside-the-scroll-container)
- [Player pills (full-width and narrow)](docs/ARCHITECTURE.md#player-pills-full-width-and-narrow)
- [Narrow layout (phone-portrait widths)](docs/ARCHITECTURE.md#narrow-layout-phone-portrait-widths)
- [Mini player (very short windows)](docs/ARCHITECTURE.md#mini-player-very-short-windows)
- [Primary navigation and Search (nav pill; search is the list's own field, Library and details pages)](docs/ARCHITECTURE.md#primary-navigation-nav-pill)
- [Track context menu (`trackMenu` state)](docs/ARCHITECTURE.md#track-context-menu-trackmenu-state)
- [IPC channel surface (`electron/preload.cjs` ↔ `electron/main.js`)](docs/ARCHITECTURE.md#ipc-channel-surface-electronpreloadcjs--electronmainjs)
- [Launch behavior: what library the app starts with](docs/ARCHITECTURE.md#launch-behavior-what-library-the-app-starts-with)
- [Finder Services integration ("Add to Queue" / "Play Next")](docs/ARCHITECTURE.md#finder-services-integration-add-to-queue--play-next)
- [Metadata index, thumbnails, play stats (`electron/indexStore.mjs` + `main.js`)](docs/ARCHITECTURE.md#metadata-index-thumbnails-play-stats-electronindexstoremjs--mainjs)
- [Artwork normalization and repair (`electron/artwork.mjs`)](docs/ARCHITECTURE.md#artwork-normalization-and-repair-electronartworkmjs)
- [Custom application menu (`buildAppMenu` in `main.js`)](docs/ARCHITECTURE.md#custom-application-menu-buildappmenu-in-mainjs)
- [Vibrancy and forced dark mode](docs/ARCHITECTURE.md#vibrancy-and-forced-dark-mode)
- [Artwork-derived color (`artworkRgb` / `bgColor`)](docs/ARCHITECTURE.md#artwork-derived-color-artworkrgb--bgcolor)
- [Now Playing glass backdrop — contrast guarantee](docs/ARCHITECTURE.md#now-playing-glass-backdrop--contrast-guarantee)
- [Now Playing artwork sizing](docs/ARCHITECTURE.md#now-playing-artwork-sizing)
- [Chill mode (the turntable)](docs/ARCHITECTURE.md#chill-mode-the-turntable)
- [Lyrics feature](docs/ARCHITECTURE.md#lyrics-feature)
- [Background playback / window lifecycle (macOS-specific)](docs/ARCHITECTURE.md#background-playback--window-lifecycle-macos-specific)
- [Tag Editor — a separate window, not a `view`](docs/ARCHITECTURE.md#tag-editor--a-separate-window-not-a-view)
- [Now Playing navigation and `previousView` invariants](docs/ARCHITECTURE.md#now-playing-navigation-and-previousview-invariants)
- [What's playing: the list and its order (`playQueue.js`: Shuffle, Repeat, Play Next)](docs/ARCHITECTURE.md#whats-playing-the-list-and-its-order-playqueuejs)
- [Up next, Sets and hearts (the new design)](docs/ARCHITECTURE.md#up-next-sets-and-hearts-the-new-design)
- ["Playing from" breadcrumb (`queueSource`)](docs/ARCHITECTURE.md#playing-from-breadcrumb-queuesource)
- [Missing file handling](docs/ARCHITECTURE.md#missing-file-handling)

## Working in this repo

- **README.md's Privacy section claims an exhaustive list of every outbound network call the app makes**: Search Online in the Tag Editor (iTunes Search API, MusicBrainz, Cover Art Archive, lrclib, and lyrics.ovh as the lyrics fallback), Find timed lyrics in the new Tag Editor (lrclib, lyrics.ovh), Start Mix (MusicBrainz, ListenBrainz Labs, Deezer), and Search in YouTube (opens the browser). All are user-initiated; nothing calls out on launch or in the background. If you add or change a network call anywhere in the app, update that table too — otherwise the README's "no telemetry, nothing sent unless you ask" claim silently becomes false.
- The current UI/UX of the old design (everything outside `src/next/`: glassmorphism, colors, hover/drag effects, playback behavior) is considered intentionally finished — treat any visible or behavioral change as a regression unless the task explicitly calls for it. Glassmorphism depends on *all* of these together: the Electron window flags (`vibrancy: 'under-window'`, `visualEffectState: 'active'`, `transparent: true`, `backgroundColor: '#00000000'`), `nativeTheme.themeSource = 'dark'` in `main.js`, and the CSS (`body { background: transparent }`, `.glass-panel` `backdrop-filter`) — changing any one piece without the others breaks the look.
- **`test-fixture.mp3`** (repo root, ~320KB) is the audio file the smoke suite parses, tags, copies and re-opens — don't move, rename, or delete it. Make copies elsewhere (e.g. `/tmp`) for any test that needs to mutate it. It is generated, not a real song, because this repo is public: `node scripts/make-test-fixture.mjs` rebuilds it from MPEG-1 Layer III frame headers plus `scripts/fixture-cover.jpg`, using only `node-id3` (already a dependency — no ffmpeg needed). **Its 20-second length is load-bearing**: the suite seeks to 5s and then 7s and asserts the playhead landed there, so a shorter fixture makes those seeks clamp and fail for reasons unrelated to the behaviour under test.
- **The README's screenshots are the 1.9 set**, captured by the user (`screencapture` is denied from here) and exported by hand: downscaled to 1600px wide (narrow ones left native), flattened, saved as JPEG q88 with 4:4:4 chroma (~200KB each; PNG was ~1.5MB), with anything personal in them blurred first. Only `chill-mode.gif` is older.
- For *manual* listening tests (playback, marquee scrolling, lyrics, artwork colour) the fixture is 20 seconds of silence and therefore useless — keep a real track somewhere outside the repo for that.
- A Playwright/CDP screenshot of this app renders mostly blank (no vibrancy): don't diff against headless screenshots. For visuals, native `screencapture` from a session that has the permission, or `webContents.capturePage()` for opaque in-page content; details in [docs/TESTING.md](docs/TESTING.md#readme-screenshots).
- This repo is published at **https://github.com/panawel/sonus-player** (MIT). Releases are built locally and attached to a GitHub Release — `release/` is gitignored, since GitHub rejects files over 100MB. `.claude/settings.local.json` is gitignored too: it is local-only. Before any commit that adds files, check that nothing over ~1MB is staged, and see "Nothing private in this repo" above.
