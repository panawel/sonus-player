import { useCallback, useMemo, useRef, useState } from 'react';
import { makeMix } from '../useMix.js';
import { albumsOf } from './groups.js';
import { readSaved, useSaved } from './useSaved.js';

const readMix = (m) => (typeof m?.id === 'string' && Array.isArray(m.paths) ? { id: m.id, paths: m.paths.filter((p) => typeof p === 'string') } : null);

// Start Mix: songs of the library that go with one song. A mix asks the internet only when `start` is
// called, which is when someone picks Start Mix; the one open when Sonus quits comes back from what was
// saved. Kept as paths, so edited tags and removed songs are right in it.
export function useMixes(library) {
  const [last, setLast] = useSaved('mix', readMix);
  const [mixes, setMixes] = useState(() => new Map(readMix(readSaved().mix) ? [[last.id, { status: 'ready', paths: last.paths }]] : []));
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const start = useCallback((song) => {
    const id = song.filePath, put = (m) => setMixes((all) => new Map(all).set(id, m));
    put({ status: 'loading', paths: [] });
    makeMix(song, libraryRef.current).then((songs) => {
      const paths = songs.map((t) => t.filePath);
      put({ status: paths.length ? 'ready' : 'empty', paths });
      if (paths.length) setLast({ id, paths });
    }, () => put({ status: 'error', paths: [] }));
  }, [setLast]);
  /** What the page 'mix:<id>' shows: like an artist's entry (groups.js), with `status` and its `seed`. Null without that song, or if it was never started. */
  const mixOf = useMemo(() => {
    const made = new Map();
    return (id) => {
      if (made.has(id)) return made.get(id);
      const mix = mixes.get(id), seed = mix && library.find((t) => t.filePath === id);
      let one = null;
      if (seed) {
        const at = new Map(mix.paths.map((p, i) => [p, i])), songs = library.filter((t) => at.has(t.filePath)).sort((a, b) => at.get(a.filePath) - at.get(b.filePath));
        const near = (a) => Math.min(...a.songs.map((t) => at.get(t.filePath) ?? Infinity));
        const albums = albumsOf(library).map((a) => [a, a.songs.includes(seed) ? -1 : near(a)]).filter(([, n]) => n < Infinity).sort((a, b) => a[1] - b[1]).map(([a]) => a);
        one = { id, name: `${seed.title} mix`, songs, albums, status: mix.status, seed };
      }
      made.set(id, one);
      return one;
    };
  }, [mixes, library]);
  return { start, mixOf };
}
