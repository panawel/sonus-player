// Edit > Undo for songs removed from the library: what was removed, and putting it back where it was.
// Pure functions on tracks (usePlayerCore.js keeps the steps, for as long as the app is open).

export const UNDO_STEPS = 20;

/** One step back: the songs leaving `library`, each with the song that stood before it (or null). */
export function removalStep(library, removing) {
  const songs = [];
  library.forEach((track, i) => {
    if (removing.has(track.filePath)) songs.push({ track, after: library[i - 1]?.filePath ?? null });
  });
  return songs;
}

/** The library with that step undone. Songs added again meanwhile stay where they are now. */
export function putBack(library, songs) {
  const have = new Set(library.map((t) => t.filePath));
  const starting = [];
  const following = new Map(); // filePath -> the song that goes right after it
  const lost = []; // the song it followed is gone too: the end is the only honest place
  const coming = new Set(songs.map((s) => s.track.filePath));
  for (const { track, after } of songs) {
    if (have.has(track.filePath)) continue;
    if (after === null) starting.push(track);
    else if (have.has(after) || coming.has(after)) following.set(after, track);
    else lost.push(track);
  }
  const out = [];
  const place = (track) => {
    for (let t = track; t; t = following.get(t.filePath)) out.push(t);
  };
  starting.forEach(place);
  library.forEach(place);
  lost.forEach(place);
  return out;
}
