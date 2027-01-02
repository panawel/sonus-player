// What the card (AddCard.jsx) and the first launch say about music being added. Pure.
const n = (x) => x.toLocaleString('en-US');
const songs = (x) => `${n(x)} ${x === 1 ? 'song' : 'songs'}`;

export function addWords({ done, total, added, paths, unreadable, finished, stopped }) {
  if (!finished) return { title: total ? `Adding ${n(done)} of ${songs(total)}` : 'Looking for songs', text: 'You can keep using Sonus' };
  const here = paths.length - added; // (were in the library already)
  const cannot = unreadable ? `${n(unreadable)} could not be read` : null;
  if (added) return { title: `${songs(added)} added`, text: [stopped && 'Stopped', here && `${n(here)} ${here === 1 ? 'was' : 'were'} already here`, cannot].filter(Boolean).join(', ') || 'At the end of your library' };
  if (here) return { title: here === 1 ? 'This song was already here' : `These ${songs(here)} were already here`, text: cannot ?? 'Nothing was added twice' };
  if (stopped) return { title: 'Stopped', text: 'Nothing was added' };
  if (unreadable) return { title: `${songs(unreadable)} could not be read`, text: unreadable === 1 ? 'The file may be damaged' : 'The files may be damaged' };
  return { title: 'No songs found there', text: 'Sonus plays MP3, FLAC, WAV, M4A, AAC and OGG' };
}
