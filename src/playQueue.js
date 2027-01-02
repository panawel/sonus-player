// What's playing: the list a song was started from, and the order it plays in. Pure functions on
// file paths (no React, no tracks), unit-tested in playQueue.test.js; the player keeps one queue.
//
// A queue is { kind, paths, order, at }:
//   kind  'library' — the Library: the list is whatever it shows right now (its sort and search),
//         so it is passed in live (`livePaths`) every time; `paths` is unused.
//         'list' — anything else (an artist/album/… page, a Mix, a Home row): a snapshot of the
//         list as it was when you started, since the page changes when you leave it.
//   order the shuffled order (every song once), or null when Shuffle is off (then the list's own
//         order plays).
//   at    the last song of this list that played: where to carry on from when the song playing
//         isn't in it (a "Play Next" song, or one the Library's search no longer shows).
//
// Songs the user added ("Play next", "Add to Up next") are not part of a queue: they are a list of
// their own, played first; then the queue goes on from `at`, which they never move. The two together
// are "Up next" (player/upNextStore.js). The new design only ever has 'list' queues: what plays next
// is fixed when Play is pressed, and only the user changes it (moveIn, removeFrom, clearUpcoming).

/** A shuffled copy (Fisher–Yates). */
export function shuffled(list, rand = Math.random) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A new shuffled order of `list`: `first` (when it's in it) first, then the rest at random. */
export function dealOrder(list, first, rand = Math.random) {
  if (first != null && list.includes(first)) return [first, ...shuffled(list.filter((p) => p !== first), rand)];
  return shuffled(list, rand);
}

/**
 * Starts a queue. `paths` is the list to play (for 'library': the Library as shown right now, only
 * used to deal a shuffled order). `start` is the song picked to play first (or null: the list's own
 * first, or a random one when shuffled).
 */
export function startQueue({ kind = 'list', paths, start = null, shuffle = false, rand = Math.random }) {
  const list = paths || [];
  const order = shuffle ? dealOrder(list, start, rand) : null;
  const first = start ?? (order ? order[0] : list[0]) ?? null;
  return { kind, paths: kind === 'list' ? list.slice() : null, order, at: first };
}

/** The list a queue plays from: the live Library, or its own snapshot. */
export function queueList(q, livePaths = []) {
  return q.kind === 'library' ? livePaths : q.paths;
}

/** The sequence songs play in: the shuffled order, or the list itself. */
export function queueSequence(q, livePaths = []) {
  return q.order ?? queueList(q, livePaths);
}

/**
 * The song after (dir 1) or before (dir -1) `current` in the queue, or null at an end. `wrap`
 * (Repeat All, or a Next pressed by hand) goes round from the last song to the first. `playable`
 * skips songs that are no longer in the library.
 */
export function neighbour(q, livePaths, current, dir, { wrap = false, playable = () => true } = {}) {
  if (!q) return null;
  const seq = queueSequence(q, livePaths);
  const n = seq.length;
  if (n === 0) return null;
  let i = seq.indexOf(current);
  if (i === -1) i = seq.indexOf(q.at);
  if (i === -1) {
    // lost our place entirely (the list changed under us): start from its beginning (or end)
    i = dir > 0 ? -1 : n;
  }
  for (let step = 1; step <= n; step++) {
    let j = i + dir * step;
    if (j < 0 || j >= n) {
      if (!wrap) return null;
      j = ((j % n) + n) % n;
    }
    if (seq[j] === current && n > 1) continue;
    if (playable(seq[j])) return seq[j];
  }
  return null;
}

/** Remembers `path` as where the queue is, if it belongs to it. */
export function markPlayed(q, path, livePaths = []) {
  if (!q || q.at === path) return q;
  return queueSequence(q, livePaths).includes(path) ? { ...q, at: path } : q;
}

/**
 * Shuffle turned on or off. On: a new order every time, with the song playing (or the queue's last
 * one) first, so the rest follows it. Off: the list's own order, carrying on from the same song.
 */
export function withShuffle(q, on, livePaths, current, rand = Math.random) {
  if (!q) return q;
  if (!on) return q.order ? { ...q, order: null } : q;
  const list = queueList(q, livePaths);
  const first = list.includes(current) ? current : q.at;
  return { ...q, order: dealOrder(list, first, rand), at: list.includes(current) ? current : q.at };
}

/**
 * Songs added while the queue plays ("Add to queue"): a list snapshot gets them at its end, and a
 * shuffled order at random places among the songs still to come. (The live Library already
 * shows them.)
 */
export function withAdded(q, added, current, rand = Math.random) {
  if (!q || !added?.length) return q;
  let next = q;
  if (q.kind === 'list') {
    const have = new Set(q.paths);
    const fresh = added.filter((p) => !have.has(p));
    if (fresh.length) next = { ...next, paths: [...q.paths, ...fresh] };
  }
  if (q.order) {
    const have = new Set(q.order);
    const fresh = added.filter((p) => !have.has(p));
    if (fresh.length) {
      const order = q.order.slice();
      let pos = order.indexOf(current);
      if (pos === -1) pos = order.indexOf(q.at);
      for (const p of fresh) {
        const at = pos + 1 + Math.floor(rand() * (order.length - pos));
        order.splice(at, 0, p);
      }
      next = { ...next, order };
    }
  }
  return next;
}

/**
 * `list` with `paths` put, in the order given, before `before` (null, or a song that isn't there: at
 * the end). Songs that were in it move; none is ever in it twice. The same list if nothing changes.
 */
export function putBefore(list, paths, before = null) {
  const moving = new Set(paths);
  let at = before === null ? -1 : list.indexOf(before);
  while (at >= 0 && at < list.length && moving.has(list[at])) at++; // dropped on one of themselves: before the next that stays
  const head = (at < 0 ? list : list.slice(0, at)).filter((p) => !moving.has(p));
  const tail = at < 0 ? [] : list.slice(at).filter((p) => !moving.has(p));
  const next = [...head, ...moving, ...tail];
  return next.length === list.length && next.every((p, i) => p === list[i]) ? list : next;
}

/** The Library's live list made a fixed one, as it is now. (A 'list' is one already.) */
export function fixedQueue(q, livePaths) {
  return q?.kind === 'library' ? { ...q, kind: 'list', paths: livePaths.slice() } : q;
}

/** What is still to come in a queue, in the order it will play: the first `limit` songs after its place. */
export function upcoming(q, { limit = Infinity, playable = () => true, livePaths = [] } = {}) {
  if (!q) return [];
  const seq = queueSequence(q, livePaths);
  const out = [];
  for (let i = seq.indexOf(q.at) + 1; i < seq.length && out.length < limit; i++) if (playable(seq[i])) out.push(seq[i]);
  return out;
}

// The order that plays, changed: the shuffled one while there is one (turned off, the list's own order
// is back as it was), else the list's own.
const withSequence = (q, seq) => (q.order ? { ...q, order: seq } : { ...q, paths: seq });

/**
 * Songs moved among those to come, or put there from elsewhere, before `before` (null: at the end).
 * Songs already in the list keep the order they have among themselves. The queue's own place stays.
 */
export function moveIn(q, paths, before = null) {
  if (!q) return q;
  const seq = queueSequence(q);
  const moving = new Set(paths);
  moving.delete(q.at);
  if (!moving.size) return q;
  // (at the place itself means right after it: nothing can be put among the songs already played)
  const i = before === null ? -1 : seq.indexOf(before);
  if (i >= 0 && i <= seq.indexOf(q.at)) before = seq[seq.indexOf(q.at) + 1] ?? null;
  const inside = seq.filter((p) => moving.has(p));
  const have = new Set(inside);
  const fresh = [...moving].filter((p) => !have.has(p));
  const moved = putBefore(seq, [...inside, ...fresh], before);
  if (moved === seq) return q;
  const next = withSequence(q, moved);
  // a song new to a shuffled list must not vanish when Shuffle goes off
  return q.order && fresh.length ? { ...next, paths: putBefore(q.paths, fresh.filter((p) => !q.paths.includes(p))) } : next;
}

/** Songs taken out of the queue (never the one it is at). */
export function removeFrom(q, paths) {
  if (!q) return q;
  const going = new Set(paths);
  going.delete(q.at);
  const keep = (list) => (list?.some((p) => going.has(p)) ? list.filter((p) => !going.has(p)) : list);
  const next = { ...q, paths: keep(q.paths), order: keep(q.order) };
  return next.paths === q.paths && next.order === q.order ? q : next;
}

/**
 * An edit of Up next taken back. `before` and `after` are { queue, added } around that edit, `now` is
 * what it is today: songs have played since, Shuffle may have been pressed, another list may be on.
 * The place in the list is never taken back, songs that have played since don't return, and a list
 * that was replaced stays replaced.
 */
export function undoUpNext(now, before, after, rand = Math.random) {
  const here = new Set(now.added), then = new Set(after.added), was = new Set(before.added);
  const played = (p) => then.has(p) && !here.has(p);
  const added = [...now.added.filter((p) => !then.has(p) && !was.has(p)), ...before.added.filter((p) => !played(p))];
  let queue = now.queue;
  if (queue && before.queue && queue.paths === after.queue?.paths && (before.queue.paths !== after.queue.paths || before.queue.order !== after.queue.order)) {
    const paths = before.queue.paths;
    let order = queue.order;
    if (order && order === after.queue.order && before.queue.order) order = before.queue.order;
    queue = { ...queue, paths, order };
    // (shuffled anew since: what was taken out is dealt in again, what was put in goes)
    if (order && order !== before.queue.order) {
      const have = new Set(paths);
      queue = withAdded({ ...queue, order: order.filter((p) => have.has(p)) }, paths, queue.at, rand);
    }
  }
  return { queue, added };
}

/** The queue as up-next.json keeps it: whole. Its place goes in the session, which is saved far more often. */
export function queueToSaved(q) {
  return q ? { kind: q.kind, paths: q.paths, order: q.order, at: q.at ?? null } : null;
}

/**
 * A saved queue put back, against the library as it is now (`exists`), or null if it's unusable.
 * `places`: where it may be, best first (the file's own place can be older than the session's).
 * A shuffled order that was cut short gets the rest of its list after it, dealt anew.
 */
export function queueFromSaved(saved, { places = [], livePaths = [], exists = () => true, rand = Math.random } = {}) {
  if (!saved || typeof saved !== 'object') return null;
  const kind = saved.kind === 'library' ? 'library' : saved.kind === 'list' ? 'list' : null;
  if (!kind) return null;
  const clean = (v) => (Array.isArray(v) ? v.filter((p) => typeof p === 'string' && p && exists(p)) : null);
  const paths = kind === 'list' ? clean(saved.paths) : null;
  if (kind === 'list' && !paths?.length) return null;
  let order = clean(saved.order);
  if (order) {
    const list = kind === 'list' ? paths : livePaths;
    const have = new Set(order);
    order = [...order, ...shuffled(list.filter((p) => !have.has(p)), rand)];
    if (!order.length) order = null;
  }
  const seq = new Set(order ?? (kind === 'list' ? paths : livePaths));
  const at = [...places, saved.at].find((p) => typeof p === 'string' && seq.has(p)) ?? null;
  return { kind, paths, order, at };
}
