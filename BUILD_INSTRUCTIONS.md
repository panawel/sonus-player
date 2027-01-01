# Packaging Sonus for macOS

Builds an **Apple Silicon only** `.app`, plus a `.dmg` and `.zip` for moving it to another Mac. 1.10.1 was the last universal version, and the last for Intel Macs.

## What the build produces

| Artifact | Notes |
| --- | --- |
| `release/mac-arm64/Sonus.app` | The bundle itself |
| `release/Sonus-<version>-arm64.dmg` | For transferring to another Mac |
| `release/Sonus-<version>-arm64-mac.zip` | Same, as a zip |

## Supported macOS versions

**macOS 13 (Ventura) or newer**, set by Electron itself rather than by us. Read [The macOS support floor](CLAUDE.md#the-macos-support-floor-and-why-electron-is-pinned) in `CLAUDE.md` before upgrading Electron, which is pinned to an exact version for this reason.

---

## 1. Stop the dev server

```bash
pkill -f "mp3Player/node_modules"
```

Scope the pattern to this project — a bare `pkill -f Electron` also kills VS Code and any other Electron app.

## 2. Build

```bash
npm run build
```

**The first build after an Electron update needs network access** to download it. It is cached in `~/Library/Caches/electron` afterwards.

Only `dist/`, `electron/`, `test-fixture.mp3`, `scripts/fixture-cover.jpg` (both for `--smoke`), `package.json` and the production dependencies go into the app (`build.files` in `package.json`). `scripts/check-package-contents.cjs` runs during the build and stops it, before any `.dmg` or `.zip` exists, if it finds another file, a local file that is not in git, or a home-folder path.

You will see `skipped macOS application code signing` — expected, see [Distribution](#5-installing-on-another-mac).

## 3. Verify the bundle (structural)

```bash
./scripts/verify-bundle.sh
```

Exits 0/1. It asserts that every Mach-O binary is arm64, `LSMinimumSystemVersion`, all six file associations, the Finder Service bundles, a single `app.asar`, and that the smoke fixture is present.

## 4. Verify the app works (functional)

The packaged app can run the full smoke suite against itself — the fixture MP3 and `smokeTest.mjs` ship inside `app.asar`:

```bash
release/mac-arm64/Sonus.app/Contents/MacOS/Sonus --smoke
```

It prints one `SMOKE_RESULT:{...}` line and exits 0/1. Check `"ok":true`.

## 5. Installing on another Mac

Copy the `.dmg` (or `.zip`) over — AirDrop, USB, network share — and drag `Sonus.app` into `/Applications`.

**`/Applications` matters for more than tidiness.** macOS only registers file associations and Finder Services for an app it has indexed there. Running it from `~/Downloads` gives you a working player with no double-click-to-open and no Services menu entries.

### Gatekeeper

The build is unsigned and un-notarized, so a transferred copy is quarantined:

- **macOS 13 and 14:** right-click the app → **Open** → confirm. Once per machine.
- **macOS 15 Sequoia and newer:** that bypass was removed. Use System Settings → Privacy & Security → **Open Anyway**.
- Or clear the flag directly:
  ```bash
  xattr -dr com.apple.quarantine /Applications/Sonus.app
  ```

### Acceptance test on the target machine

No dev toolchain required — the packaged app tests itself:

```bash
/Applications/Sonus.app/Contents/MacOS/Sonus --smoke
```

The JSON line reports correctness plus `arch`, `osRelease`, and a `metrics` object containing real frame times for that hardware (`frameTimeMs.baseline` in Library versus `frameTimeMs.nowPlaying` with the blur furnace running, and `npCostRatio` between them). That is how the glassmorphism is evaluated on a given GPU — a measurement, not an impression.

If timing-sensitive checks look flaky on genuinely slow hardware, raise the settle multiplier:

```bash
SONUS_SMOKE_SLOW=3 /Applications/Sonus.app/Contents/MacOS/Sonus --smoke
```

### First launch

Launch it once from `/Applications` before expecting the Finder integration to work:

- **Finder Services** ("Sonus - Add to Queue" / "Sonus - Play Next" / "Sonus - Play", for songs and folders) are installed into `~/Library/Services` at startup, and only take effect from the *next* launch. They appear under right-click → Services, and are listed in System Settings → Keyboard → Keyboard Shortcuts → Services.
- **File associations** are registered by macOS when it indexes the app. To make Sonus the default for a format: right-click any audio file → Get Info → "Open with:" → Sonus → Change All.

---

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `Bad CPU type in executable` | The build is for Apple Silicon. On an Intel Mac, use 1.10.1. |
| `codesign --verify` fails | Expected for unsigned ad-hoc output; matches the known-good baseline. Not a blocker. |
| Build fails downloading Electron | The first build after an Electron update needs network. |
| No Services menu entries | App not in `/Applications`, or not yet launched once from there. |
