// The light behind a page that is about a cover: that cover's, instead of the playing song's.
import { useEffect } from 'react';
import { coverKey } from '../coverCache.js';

const LIGHT_MS = 180, DARK_MS = 900; // pointing at a cover lights the room with it; leaving gives the old light back

/** What an album lights the room with (useStage.js's `setLight`). */
export const lightOf = (a) => { const t = a.songs[0]; return { id: (a.thumb ?? null) === (t.thumb ?? null) ? coverKey(t.filePath, t.thumb ?? null) : `light ${a.id}`, thumb: a.thumb, name: a.light }; };

/** `pointed`: the album pointed at, or null. `home`: the page's own album; without one, the song's light. */
export function useLight(setLight, pointed, home = null) {
  useEffect(() => { if (home) setLight(lightOf(home)); return () => setLight(null); }, [setLight, home]);
  useEffect(() => {
    const timer = setTimeout(() => setLight(pointed ? lightOf(pointed) : home ? lightOf(home) : null), pointed ? LIGHT_MS : DARK_MS);
    return () => clearTimeout(timer);
  }, [pointed, home, setLight]);
}
