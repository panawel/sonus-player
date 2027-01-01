// library.json: the list of songs, the one file here that nothing else can rebuild. So:
//   - written to a temp file and renamed over the old one: a crash or a full disk mid-write leaves
//     the old list whole;
//   - copied to library-backups/ once a day, and before any save that drops many songs at once
//     (a Finder open replaces the whole list);
//   - a damaged file is set aside, never written over, and the newest good backup is used instead;
//   - a file that exists but can't be read at all blocks saving until the next launch: an empty
//     list on screen must never become the saved one.
//
// Electron-free, so vitest covers it directly.

import fs from 'fs';
import path from 'path';

export const BACKUPS_KEPT = 10;
const BIG_LOSS = 0.25; // a save that drops more than this share of the songs is backed up first

// undefined = not a library file (damaged); otherwise the saved state, its paths cleaned.
function parseState(raw) {
  let s;
  try { s = JSON.parse(raw); } catch { return undefined; }
  if (!s || typeof s !== 'object' || !Array.isArray(s.trackPaths)) return undefined;
  return { ...s, trackPaths: s.trackPaths.filter((p) => typeof p === 'string' && p) };
}

const stamp = (ms) => new Date(ms).toISOString().replace(/[:.]/g, '-');

export function createLibraryStore({ filePath, now = Date.now }) {
  const dir = path.dirname(filePath);
  const backupDir = path.join(dir, 'library-backups');
  let canSave = false; // only after a load that knows what is on disk
  let writes = 0;

  // newest first (the names sort by time)
  function listBackups() {
    try {
      return fs.readdirSync(backupDir).filter((n) => /^library-.*\.json$/.test(n)).sort().reverse();
    } catch { return []; }
  }

  function newestGoodBackup() {
    for (const name of listBackups()) {
      try {
        const state = parseState(fs.readFileSync(path.join(backupDir, name), 'utf8'));
        if (state?.trackPaths.length) return state;
      } catch { /* try the one before it */ }
    }
    return null;
  }

  // The newest few, plus always the biggest: opening single songs from Finder many times over
  // must not push out the one backup that holds the whole library.
  function pruneBackups() {
    const names = listBackups();
    if (names.length <= BACKUPS_KEPT) return;
    const size = (n) => { try { return fs.statSync(path.join(backupDir, n)).size; } catch { return 0; } };
    const biggest = names.reduce((a, b) => (size(b) > size(a) ? b : a));
    for (const n of names.slice(BACKUPS_KEPT)) {
      if (n !== biggest) fs.rmSync(path.join(backupDir, n), { force: true });
    }
  }

  // Keeps what is on disk now, if `next` is the day's first save or drops many of its songs.
  function backupBefore(next) {
    let raw;
    try { raw = fs.readFileSync(filePath, 'utf8'); } catch { return; }
    const old = parseState(raw);
    if (!old?.trackPaths.length) return;
    const today = stamp(now()).slice(0, 10);
    const first = !listBackups().some((n) => n.startsWith(`library-${today}`));
    if (!first) {
      const kept = new Set(next.trackPaths);
      const lost = old.trackPaths.filter((p) => !kept.has(p)).length;
      if (lost <= old.trackPaths.length * BIG_LOSS) return;
    }
    fs.mkdirSync(backupDir, { recursive: true });
    const target = path.join(backupDir, `library-${stamp(now())}.json`);
    fs.writeFileSync(`${target}.tmp`, raw);
    fs.renameSync(`${target}.tmp`, target);
    pruneBackups();
  }

  const usable = (state) => canSave && Array.isArray(state?.trackPaths);
  const tryBackup = (state) => {
    try { backupBefore(state); } catch (err) { console.error('Failed to back up the library:', err); }
  };

  return {
    get canSave() { return canSave; },

    // For a launch that failed after the file was read: what is on screen isn't the library.
    block() { canSave = false; },

    // { state, recovered, unreadable }. `state` is null on a first run (nothing saved yet).
    // `recovered`: the list came from a backup. `damaged`: it was broken and no backup could help.
    load() {
      canSave = false;
      let raw = null;
      try {
        raw = fs.readFileSync(filePath, 'utf8');
      } catch (err) {
        if (err.code !== 'ENOENT') {
          console.error('Could not read the library:', err);
          return { state: null, recovered: false, damaged: false, unreadable: true };
        }
      }
      const state = raw === null ? undefined : parseState(raw);
      if (state) {
        canSave = true;
        return { state, recovered: false, damaged: false, unreadable: false };
      }
      if (raw !== null) {
        try {
          fs.renameSync(filePath, path.join(dir, `library-damaged-${stamp(now())}.json`));
        } catch (err) {
          console.error('Could not set the damaged library aside:', err);
          return { state: newestGoodBackup(), recovered: false, damaged: false, unreadable: true };
        }
      }
      const backup = newestGoodBackup();
      canSave = true;
      return { state: backup, recovered: !!backup, damaged: raw !== null && !backup, unreadable: false };
    },

    // Resolves true once saved (or once a newer save has taken its place), false if refused.
    async save(state) {
      if (!usable(state)) return false;
      const mine = ++writes;
      tryBackup(state);
      const tmp = `${filePath}.${mine}.tmp`;
      try {
        await fs.promises.writeFile(tmp, JSON.stringify(state));
        // a later save (the closing window's, which is synchronous) may have finished first
        if (mine === writes) fs.renameSync(tmp, filePath);
        else fs.rmSync(tmp, { force: true });
        return true;
      } catch (err) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
    },

    saveSync(state) {
      if (!usable(state)) return false;
      const mine = ++writes;
      tryBackup(state);
      const tmp = `${filePath}.${mine}.tmp`;
      try {
        fs.writeFileSync(tmp, JSON.stringify(state));
        fs.renameSync(tmp, filePath);
        return true;
      } catch (err) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
    },
  };
}
