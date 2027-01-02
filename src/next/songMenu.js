// The menu of one or many songs, as plain items for ui/Menu.jsx. Everywhere songs are shown opens this
// one. `inList`: opened from a list (not from the song playing). `more`: a later part's own items.
// `pages`: where one song leads (groups.js).
import { isFavourite } from '../player/favourites.js';

const TAGGABLE = ['.mp3', '.flac', '.wav'];
const many = (n) => n.toLocaleString('en-US');

export function songMenu({ songs, inList, visitors = [], more = [], pages = [], on }) {
  if (!songs.length) return [];
  const paths = songs.map((t) => t.filePath);
  const one = songs.length === 1 ? songs[0] : null;
  const guest = one && visitors.some((v) => v.filePath === one.filePath);
  const loved = paths.every(isFavourite);
  const canTag = one && TAGGABLE.some((x) => one.filePath.toLowerCase().endsWith(x));
  return [
    inList && { label: one ? 'Play next' : `Play ${many(songs.length)} songs next`, onPick: () => on.playNext(paths) },
    inList && { label: one ? 'Add to Up next' : `Add ${many(songs.length)} songs to Up next`, onPick: () => on.addToUpNext(paths) },
    { label: 'Add to Set…', onPick: () => on.addToSet(paths) },
    guest && { label: 'Add to library', onPick: () => on.addToLibrary(paths) },
    guest && visitors.length > 1 && { label: `Add all ${many(visitors.length)} songs to library`, onPick: () => on.addToLibrary(visitors.map((v) => v.filePath)) },
    { label: loved ? 'Remove from Favourites' : 'Add to Favourites', onPick: () => on.favourite(paths, !loved) },
    one && !inList && !guest && { label: 'Show in Songs', onPick: () => on.show(one.filePath) },
    one && on.mix && { label: 'Start mix', disabled: !one.artist?.trim(), onPick: () => on.mix(one) },
    ...(one && pages.length ? ['-', ...pages.map((p) => ({ label: p.type === 'album' ? 'Go to album' : pages.length > 2 ? `Go to ${p.name}` : 'Go to artist', onPick: () => on.open(p) }))] : []),
    ...more,
    '-',
    one && { label: 'Edit tags…', disabled: !canTag, onPick: () => on.editTags(one) },
    !one && on.fix && { label: `Edit ${many(songs.length)} songs together…`, disabled: !paths.some((p) => TAGGABLE.some((x) => p.toLowerCase().endsWith(x))), onPick: on.fix },
    one && { label: 'Show in Finder', onPick: () => on.reveal(one.filePath) },
    one && { label: 'Search in YouTube', onPick: () => on.youtube(one) },
    '-',
    inList && { label: one ? 'Remove from library' : `Remove ${many(songs.length)} songs from library`, danger: true, onPick: () => on.remove(paths) },
  ].filter(Boolean);
}
