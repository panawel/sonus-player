// Persistent metadata index + play-stats store. Plain JSON, no native deps —
// deliberately isolated behind this module so a future SQLite swap is contained.
//
// Separate files, because they change at different times:
//   library-index.json — parsed metadata per filePath (big, changes rarely)
//   play-stats.json    — playCount/lastPlayed per filePath (tiny, changes often)
//   favourites.json    — { filePath: when it was hearted }
//   play-history.jsonl — one line per song listened to (half of it): { at, path, title, artist }.
//                        Only ever added to, so a crash can cost at most its last line. Title and
//                        artist are there because a file can be moved or renamed later.
// Keeping them separate means bumping a play count never rewrites the big index.
//
// No Electron imports — unit-testable under vitest with a temp dir.

import fs from 'fs/promises';
import path from 'path';

export const INDEX_VERSION = 1;

// Entries read before timed lyrics were understood say "no lyrics" for a song that has only timed
// ones, or show the time codes. Those songs are read once more; bumping INDEX_VERSION instead would
// lose every "date added".
export const LYRICS_READ = 1;
const lyricsOutdated = (path_, entry) => entry.lyricsRead !== LYRICS_READ
  && /\.(mp3|flac|wav)$/i.test(path_)
  && (entry.lyrics === null || /\[\d{1,3}:\d{2}/.test(entry.lyrics ?? ''));

const INDEX_SAVE_DEBOUNCE_MS = 1000;
const STATS_SAVE_DEBOUNCE_MS = 2000;

// Crash-safe write: temp file in the same dir, then rename over the target.
// (userData is app-owned, so directory-level writes are always permitted here —
// unlike the music folders, where fs:writeTag deliberately avoids temp files.)
async function writeAtomic(filePath, data) {
  const tmp = `${filePath}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, filePath);
}

// What a JSON file holds, or null on a first run. A damaged file falls back to the copy kept beside
// it (the damaged one is set aside, not written over): play counts and "date added" live nowhere else.
async function readJson(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf-8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    console.error(`Could not read ${path.basename(filePath)}:`, err);
    try { await fs.rename(filePath, `${filePath}.damaged`); } catch { /* unreadable: the copy is still worth trying */ }
    try { return JSON.parse(await fs.readFile(`${filePath}.bak`, 'utf-8')); } catch { return null; }
  }
}

// Keeps a copy of the file as it was when the app opened, before the first save of each run.
// (COPYFILE_FICLONE: on APFS the copy is instant and shares the original's space.)
async function keepCopy(filePath) {
  try {
    await fs.copyFile(filePath, `${filePath}.bak.tmp`, fs.constants.COPYFILE_FICLONE);
    await fs.rename(`${filePath}.bak.tmp`, `${filePath}.bak`);
  } catch { /* nothing saved yet */ }
}

// Pure diff: partition library paths against fresh stat results + the index.
//   paths       string[] — the library's track paths, in order
//   statResults Map(path -> { mtimeMs, birthtimeMs } | null)  (null = missing)
//   indexed     Map(path -> entry with .mtimeMs)
// Returns { missing, toParse, fresh } — fresh entries can be served from cache.
export function diffPaths(paths, statResults, indexed) {
  const missing = [];
  const toParse = [];
  const fresh = [];
  for (const p of paths) {
    const st = statResults.get(p);
    if (!st) { missing.push(p); continue; }
    const entry = indexed.get(p);
    if (!entry || entry.mtimeMs !== st.mtimeMs || lyricsOutdated(p, entry)) toParse.push(p);
    else fresh.push(p);
  }
  return { missing, toParse, fresh };
}

export function createIndexStore({ indexPath, statsPath, favouritesPath = null, historyPath = null }) {
  /** @type {Map<string, object>} filePath -> metadata entry (incl. mtimeMs, dateAdded, thumb) */
  const tracks = new Map();
  /** @type {Map<string, {playCount: number, lastPlayed: number|null}>} */
  const stats = new Map();

  /** @type {Map<string, number>} filePath -> when */
  const favourites = new Map();

  let indexTimer = null;
  let statsTimer = null;
  let lastHistoryWrite = Promise.resolve();
  let lastFavouritesWrite = Promise.resolve();
  let loaded = false;
  const copied = new Set(); // files whose copy was made this run
  async function save(filePath, obj) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    if (!copied.has(filePath)) { copied.add(filePath); await keepCopy(filePath); }
    await writeAtomic(filePath, JSON.stringify(obj));
  }

  async function load() {
    try {
      const raw = await readJson(indexPath);
      if (raw?.version === INDEX_VERSION && raw.tracks && typeof raw.tracks === 'object') {
        for (const [p, entry] of Object.entries(raw.tracks)) tracks.set(p, entry);
      }
      // version mismatch → start empty; caller reindexes in the background
    } catch { /* first run or unreadable — start empty */ }
    try {
      const raw = await readJson(statsPath);
      if (raw?.stats && typeof raw.stats === 'object') {
        for (const [p, s] of Object.entries(raw.stats)) {
          if (s && typeof s.playCount === 'number') {
            stats.set(p, { playCount: s.playCount, lastPlayed: s.lastPlayed ?? null });
          }
        }
      }
    } catch { /* no stats yet */ }
    if (favouritesPath) {
      const raw = await readJson(favouritesPath);
      if (raw?.songs && typeof raw.songs === 'object') {
        for (const [p, at] of Object.entries(raw.songs)) if (Number.isFinite(at)) favourites.set(p, at);
      }
    }
    loaded = true;
  }

  // One at a time, each writing what is true by then. At once: a heart is rare and hand-made.
  function saveFavourites() {
    lastFavouritesWrite = lastFavouritesWrite
      .then(() => save(favouritesPath, { version: 1, songs: Object.fromEntries(favourites) }))
      .catch(err => console.error('Failed to save favourites:', err));
  }

  function addToHistory(p, at) {
    const { title = '', artist = '' } = tracks.get(p) ?? {};
    const line = `${JSON.stringify({ at, path: p, title: title ?? '', artist: artist ?? '' })}\n`;
    lastHistoryWrite = lastHistoryWrite
      .then(() => fs.mkdir(path.dirname(historyPath), { recursive: true }))
      .then(() => fs.appendFile(historyPath, line))
      .catch(err => console.error('Failed to save play history:', err));
  }

  async function saveIndexNow() {
    clearTimeout(indexTimer);
    indexTimer = null;
    const obj = { version: INDEX_VERSION, tracks: Object.fromEntries(tracks) };
    try {
      await save(indexPath, obj);
    } catch (err) {
      console.error('Failed to save library index:', err);
    }
  }

  async function saveStatsNow() {
    clearTimeout(statsTimer);
    statsTimer = null;
    const obj = { version: 1, stats: Object.fromEntries(stats) };
    try {
      await save(statsPath, obj);
    } catch (err) {
      console.error('Failed to save play stats:', err);
    }
  }

  function scheduleIndexSave() {
    clearTimeout(indexTimer);
    indexTimer = setTimeout(saveIndexNow, INDEX_SAVE_DEBOUNCE_MS);
  }

  function scheduleStatsSave() {
    clearTimeout(statsTimer);
    statsTimer = setTimeout(saveStatsNow, STATS_SAVE_DEBOUNCE_MS);
  }

  return {
    load,
    get loaded() { return loaded; },
    get size() { return tracks.size; },

    getEntry: (p) => tracks.get(p) ?? null,
    hasEntry: (p) => tracks.has(p),
    entriesMap: () => tracks,

    setEntry(p, entry) {
      tracks.set(p, entry);
      scheduleIndexSave();
    },

    removeEntries(paths) {
      let removed = false;
      for (const p of paths) removed = tracks.delete(p) || removed;
      if (removed) scheduleIndexSave();
      return removed;
    },

    getStats: (p) => stats.get(p) ?? { playCount: 0, lastPlayed: null },

    recordPlay(p, now = Date.now()) {
      const s = stats.get(p) ?? { playCount: 0, lastPlayed: null };
      const next = { playCount: s.playCount + 1, lastPlayed: now };
      stats.set(p, next);
      scheduleStatsSave();
      if (historyPath) addToHistory(p, now);
      return next;
    },

    isFavourite: (p) => favourites.has(p),

    setFavourite(paths, on, now = Date.now()) {
      let changed = false;
      for (const p of paths) {
        if (typeof p !== 'string' || !p || favourites.has(p) === on) continue;
        if (on) favourites.set(p, now); else favourites.delete(p);
        changed = true;
      }
      if (changed && favouritesPath) saveFavourites();
    },

    // Force pending writes to disk (call on app quit).
    async flush() {
      const jobs = [lastHistoryWrite, lastFavouritesWrite];
      if (indexTimer) jobs.push(saveIndexNow());
      if (statsTimer) jobs.push(saveStatsNow());
      await Promise.all(jobs);
    },
  };
}
