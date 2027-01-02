// Which line of a song's timed lyrics is sung when (TimedLyrics.jsx shows it). Pure.
// Lines are electron/lyrics.mjs's: { time (ms, or null), text }, in the order they are shown.

// A pause shorter than this doesn't put the light out: it would only flicker.
export const SHORT_PAUSE_MS = 1000;

// The moments the light moves, in order: { time, lines }. `lines` are places in the shown list; more
// than one when lines share a time (a translation under its line), none for a pause.
export function stopsOf(lines) {
  const at = new Map();
  lines.forEach(({ time, text }, i) => {
    if (time === null) return;
    if (!at.has(time)) at.set(time, []);
    if (text) at.get(time).push(i);
  });
  return [...at].map(([time, lit]) => ({ time, lines: lit })).sort((a, b) => a.time - b.time)
    .filter((s, i, all) => s.lines.length || !(all[i + 1]?.time - s.time < SHORT_PAUSE_MS));
}

// The last stop at or before `ms`; -1 before the first.
export function stopAt(stops, ms) {
  let low = 0, high = stops.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (stops[mid].time <= ms) low = mid + 1; else high = mid;
  }
  return low - 1;
}

// For the page: verses of { i, time, text }, parted where the lyrics have an empty line.
export function versesOf(lines) {
  const verses = [[]];
  lines.forEach(({ time, text }, i) => {
    if (text) verses.at(-1).push({ i, time, text });
    else if (verses.at(-1).length) verses.push([]);
  });
  return verses.filter((v) => v.length);
}

// Follows the song: calls `onStop(index)` each time another stop is reached. One timer, for the next
// stop only, set anew at every report of the playing time; none while paused, hidden or seeking.
//   clock   playbackClock: a report comes about four times a second while the song plays
//   lead    ms to be early by, so that the light is there when the voice is
export function followSong({ stops, clock, onStop, lead = 0, rate = () => 1 }) {
  let timer = 0, now = null, running = false;
  const clear = () => { clearTimeout(timer); timer = 0; };
  const reach = (i) => { if (i !== now) { now = i; onStop(i); } };
  const look = () => {
    clear();
    const { shown, seeking } = clock.get();
    const ms = shown * 1000 + lead;
    const i = stopAt(stops, ms);
    reach(i);
    if (running && !seeking && stops[i + 1]) timer = setTimeout(() => { timer = 0; reach(i + 1); }, (stops[i + 1].time - ms) / (rate() || 1));
  };
  let off = null;
  return {
    // `on`: on screen (else nothing is done at all). `playing`: the time moves by itself.
    set({ on, playing }) {
      running = on && playing;
      if (on && !off) off = clock.subscribe(look);
      if (!on) { off?.(); off = null; clear(); } else look();
    },
    stop() { off?.(); off = null; clear(); },
  };
}
