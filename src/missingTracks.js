// Songs whose files can't be found right now: a drive that isn't plugged in, or a file moved or
// deleted in Finder. They stay in the library, grey, and come back by themselves. Only a person
// removes a song.

/** The paths of a library's missing songs. */
export const missingPathsOf = (library) => new Set(library.filter((t) => t.missing).map((t) => t.filePath));

/** The songs that can be played now (the same array when that is all of them). */
export const presentTracks = (library) => (library.some((t) => t.missing) ? library.filter((t) => !t.missing) : library);

/** What a check found: `exists[i]` is for `paths[i]`; `known` is who was already missing. */
export function diffMissing(paths, exists, known) {
  return {
    lost: paths.filter((p, i) => !exists[i] && !known.has(p)),
    back: paths.filter((p, i) => exists[i] && known.has(p)),
  };
}

/** The library with those marks applied. Songs that didn't change keep their object (rows are memoized). */
export function markMissing(library, lost, back) {
  if (!lost.length && !back.length) return library;
  const gone = new Set(lost);
  const found = new Set(back);
  return library.map((t) => {
    if (gone.has(t.filePath)) return t.missing ? t : { ...t, missing: true };
    if (found.has(t.filePath) && t.missing) {
      const present = { ...t };
      delete present.missing;
      return present;
    }
    return t;
  });
}

const songs = (n) => `${n.toLocaleString('en-US')} song${n === 1 ? '' : 's'}`;
export const lostMessage = (n) => `${songs(n)} can't be found. ${n === 1 ? 'It stays' : 'They stay'} in your library, in grey.`;
export const backMessage = (n) => `${songs(n)} ${n === 1 ? 'is' : 'are'} back`;
