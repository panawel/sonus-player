// A JSON file that holds something nothing else can rebuild (the library, favourites, Sets). So:
//   - written to a temp file and renamed over the old one: a crash or a full disk mid-write leaves
//     the old one whole;
//   - copied to <name>-backups/ once a day, and before any save that drops many of its items at once
//     (a big removal);
//   - a damaged file is set aside, never written over, and the newest good backup is used instead;
//   - a file that exists but can't be read at all blocks saving until the next launch: what is on
//     screen then must never become the saved one.
//
//   parse(json)   the state in it, cleaned, or undefined if it isn't one of these files
//   items(state)  strings naming what it holds: how a save that loses many is noticed, and a backup
//                 without any is no backup
//   backups       false for a file that can be made again: then only the first, third and last apply
//
// Electron-free, so vitest covers it directly.

import fs from 'fs';
import path from 'path';

export const BACKUPS_KEPT = 10;
const BIG_LOSS = 0.25; // a save that drops more than this share of the items is backed up first

const stamp = (ms) => new Date(ms).toISOString().replace(/[:.]/g, '-');

export function createGuardedFile({ filePath, parse, items, backups = true, now = Date.now }) {
  const dir = path.dirname(filePath);
  const name = path.basename(filePath, '.json');
  const backupDir = path.join(dir, `${name}-backups`);
  let canSave = false; // only after a load that knows what is on disk
  let writes = 0;

  function parseState(raw) {
    let s;
    try { s = JSON.parse(raw); } catch { return undefined; }
    return s && typeof s === 'object' && !Array.isArray(s) ? parse(s) : undefined;
  }

  // newest first (the names sort by time)
  function listBackups() {
    try {
      return fs.readdirSync(backupDir).filter((n) => n.startsWith(`${name}-`) && n.endsWith('.json')).sort().reverse();
    } catch { return []; }
  }

  function newestGoodBackup() {
    for (const n of listBackups()) {
      try {
        const state = parseState(fs.readFileSync(path.join(backupDir, n), 'utf8'));
        if (state && items(state).length) return state;
      } catch { /* try the one before it */ }
    }
    return null;
  }

  // The newest few, plus always the biggest: many small changes must not push out the one
  // backup that holds everything.
  function pruneBackups() {
    const names = listBackups();
    if (names.length <= BACKUPS_KEPT) return;
    const size = (n) => { try { return fs.statSync(path.join(backupDir, n)).size; } catch { return 0; } };
    const biggest = names.reduce((a, b) => (size(b) > size(a) ? b : a));
    for (const n of names.slice(BACKUPS_KEPT)) {
      if (n !== biggest) fs.rmSync(path.join(backupDir, n), { force: true });
    }
  }

  // Keeps what is on disk now, if `next` is the day's first save or drops many of its items.
  function backupBefore(next) {
    let raw;
    try { raw = fs.readFileSync(filePath, 'utf8'); } catch { return; }
    const old = parseState(raw);
    const had = old ? items(old) : [];
    if (!had.length) return;
    const today = stamp(now()).slice(0, 10);
    const first = !listBackups().some((n) => n.startsWith(`${name}-${today}`));
    if (!first) {
      const kept = new Set(items(next));
      const lost = had.filter((p) => !kept.has(p)).length;
      if (lost <= had.length * BIG_LOSS) return;
    }
    fs.mkdirSync(backupDir, { recursive: true });
    const target = path.join(backupDir, `${name}-${stamp(now())}.json`);
    fs.writeFileSync(`${target}.tmp`, raw);
    fs.renameSync(`${target}.tmp`, target);
    pruneBackups();
  }

  const checked = (state) => (canSave && state && typeof state === 'object' ? parse(state) : undefined);
  const tryBackup = (state) => {
    if (!backups) return;
    try { backupBefore(state); } catch (err) { console.error(`Failed to back up ${name}:`, err); }
  };

  return {
    get canSave() { return canSave; },

    // For a launch that failed after the file was read: what is on screen isn't what is on disk.
    block() { canSave = false; },

    // { state, recovered, unreadable }. `state` is null on a first run (nothing saved yet).
    // `recovered`: it came from a backup. `damaged`: it was broken and no backup could help.
    load() {
      canSave = false;
      let raw = null;
      try {
        raw = fs.readFileSync(filePath, 'utf8');
      } catch (err) {
        if (err.code !== 'ENOENT') {
          console.error(`Could not read ${name}:`, err);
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
          fs.renameSync(filePath, path.join(dir, `${name}-damaged-${stamp(now())}.json`));
        } catch (err) {
          console.error(`Could not set the damaged ${name} aside:`, err);
          return { state: newestGoodBackup(), recovered: false, damaged: false, unreadable: true };
        }
      }
      const backup = newestGoodBackup();
      canSave = true;
      return { state: backup, recovered: !!backup, damaged: raw !== null && !backup, unreadable: false };
    },

    // Resolves true once saved (or once a newer save has taken its place), false if refused.
    async save(next) {
      const state = checked(next);
      if (!state) return false;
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

    saveSync(next) {
      const state = checked(next);
      if (!state) return false;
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
