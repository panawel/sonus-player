// The small files the player keeps beside the library, each guarded by guardedFile.mjs:
//
//   favourites.json    { version, songs: { path: when it was hearted } }
//   sets.json          { version, sets: [{ id, name, createdAt, changedAt, songs: [{ path, title, artist, album, duration }] }] }
//                      The song details are there so a file that was moved can be recognised later.
//   up-next.json       { version, queue: { kind, paths, order, at } | null, added: [path] }: the list that is
//                      playing, its shuffled order, and the songs the user added (src/playQueue.js).
//                      The session has the place in it, which changes with every song.
//   lists-played.json  { version, lists: [{ at, source, paths }] }: what was played lately, newest first
//
// The first two are made by hand, so they have backups. The page owns all four: it gets them with the
// library (library:load), and sends one back whole when it changed. What is read is checked here, and
// so is what is sent: a bad value must never stop the app from opening, or end up on disk.
//
// Electron-free, so vitest covers it directly.

import path from 'path';
import { createGuardedFile } from './guardedFile.mjs';

const isStr = (v) => typeof v === 'string' && v.length > 0;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v) => (Array.isArray(v) ? [...new Set(v.filter(isStr))] : []);
const text = (v) => (typeof v === 'string' ? v : '');
const time = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);

// (A newer Sonus may add things to sets.json: what isn't understood here is kept as it is.)
const FILES = {
  favourites: {
    parse: (s) => (isObj(s.songs) ? { version: 1, songs: Object.fromEntries(Object.entries(s.songs).filter(([p, at]) => p && Number.isFinite(at))) } : undefined),
    items: (s) => Object.keys(s.songs),
  },
  sets: {
    parse: (s) => (Array.isArray(s.sets) ? { version: 1, ...s, sets: cleanSets(s.sets) } : undefined),
    items: (s) => s.sets.flatMap((set) => [set.id, ...set.songs.map((t) => `${set.id} ${t.path}`)]),
  },
  'up-next': {
    backups: false,
    parse: (s) => ({ version: 1, queue: cleanQueue(s.queue), added: strings(s.added) }),
    items: (s) => s.added,
  },
  'lists-played': {
    backups: false,
    parse: (s) => (Array.isArray(s.lists) ? { version: 1, lists: s.lists.filter((l) => isObj(l) && Array.isArray(l.paths)).map((l) => ({ at: time(l.at), source: isObj(l.source) ? l.source : null, paths: strings(l.paths) })) } : undefined),
    items: () => [],
  },
};

function cleanSets(sets) {
  const ids = new Set();
  return sets.filter((s) => isObj(s) && isStr(s.id) && !ids.has(s.id) && ids.add(s.id)).map((s) => {
    const have = new Set();
    return {
      ...s,
      name: text(s.name),
      createdAt: time(s.createdAt),
      changedAt: time(s.changedAt),
      songs: (Array.isArray(s.songs) ? s.songs : [])
        .filter((t) => isObj(t) && isStr(t.path) && !have.has(t.path) && have.add(t.path))
        .map((t) => ({ ...t, title: text(t.title), artist: text(t.artist), album: text(t.album), duration: time(t.duration) })),
    };
  });
}

function cleanQueue(q) {
  if (!isObj(q) || (q.kind !== 'list' && q.kind !== 'library')) return null;
  return { kind: q.kind, paths: q.kind === 'list' ? strings(q.paths) : null, order: Array.isArray(q.order) ? strings(q.order) : null, at: isStr(q.at) ? q.at : null };
}

export const KEPT_NAMES = Object.keys(FILES);

export function createKeptFiles({ dir, now = Date.now }) {
  const files = Object.fromEntries(KEPT_NAMES.map((name) => [name, createGuardedFile({ filePath: path.join(dir, `${name}.json`), now, ...FILES[name] })]));
  return {
    // { state: { name: what it holds, or null }, problems: [{ name, kind }] }, kind being 'recovered',
    // 'damaged' or 'unreadable' (see guardedFile.mjs)
    load() {
      const state = {}, problems = [];
      for (const name of KEPT_NAMES) {
        const r = files[name].load();
        state[name] = r.state;
        const kind = r.unreadable ? 'unreadable' : r.damaged ? 'damaged' : r.recovered ? 'recovered' : null;
        if (kind) problems.push({ name, kind });
      }
      return { state, problems };
    },
    block(names = KEPT_NAMES) { for (const n of names) files[n].block(); },
    save: (name, state) => (Object.hasOwn(files, name) ? files[name].save(state) : Promise.resolve(false)),
    saveSync: (name, state) => (Object.hasOwn(files, name) ? files[name].saveSync(state) : false),
  };
}
