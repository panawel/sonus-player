import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { coverCache, coverKey } from '../coverCache.js';
import { createStage } from './stage.js';
import { createLevels } from './levels.js';
import { coverFromName, coverFromUrl } from './coverImage.js';
import { stageLayout } from './stageLayout.js';

// How long the song before may stay up while the next one's full cover is read from its file.
// After that its small picture stands in, and sharpens in place.
const COVER_WAIT_MS = 180;

const lightCover = async ({ thumb, name }) => {
  try { if (thumb) return await coverFromUrl(thumb); } catch { /* its own colours then */ }
  return coverFromName(name);
};

// Keeps the picture behind Now Playing (stage.js) in step with the player. Returns whether
// this Mac can draw it at all (`ok`; without it the page shows the plain cover), the stage itself for a
// page that draws on it, and `setLight`: another cover's light instead of the song's, or null.
// A small window gives its own `layout` (the shape of stageLayout's), its `level` (the beat, when the
// <audio> is in another window, in place of getAudio) and `coverPx` (how large a cover it needs);
// `onCover` is called when a cover has been handed to the picture.
export function useStage({ canvasRef, textRef, track, isPlaying, active, panel, page, look, size, getAudio, layout = stageLayout, level, coverPx, onCover }) {
  const stageRef = useRef(null);
  const levelsRef = useRef(null);
  const levelRef = useRef(level);
  levelRef.current = level;
  const coverShown = useRef(onCover);
  coverShown.current = onCover;
  const [ok, setOk] = useState(true);
  const [light, setLight] = useState(null); // { id, thumb, name }

  useLayoutEffect(() => {
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const stage = createStage(canvasRef.current, { calm, level: () => levelRef.current?.() ?? levelsRef.current?.read() ?? 0 });
    stageRef.current = stage;
    setOk(stage.ok);
    return () => { stage.destroy(); stageRef.current = null; };
  }, [canvasRef]);

  // The place of the cover, and where the words begin.
  const { w, h } = size;
  const title = track?.title;
  useLayoutEffect(() => {
    const place = () => {
      const text = textRef.current?.getBoundingClientRect(), box = text && canvasRef.current.getBoundingClientRect();
      stageRef.current?.setLayout(layout({ w, h, panel, page, look, ...(text ? { textTop: text.top - box.top, textLeft: text.left - box.left, textRight: text.right - box.left } : null) }));
    };
    place();
    stageRef.current?.resize(w, h, window.devicePixelRatio);
    const watch = new ResizeObserver(place); // a longer title starts higher
    if (textRef.current) watch.observe(textRef.current);
    return () => watch.disconnect();
  }, [w, h, panel, page, look, title, textRef, canvasRef, layout]);

  useEffect(() => { stageRef.current?.setPlaying(isPlaying); }, [isPlaying]);
  useEffect(() => { stageRef.current?.setActive(active); }, [active]);

  // The beat. The <audio> exists only while a song is loaded.
  const hasTrack = !!track;
  useEffect(() => {
    const audio = hasTrack && active ? getAudio?.() : null;
    if (!audio) return undefined;
    const levels = createLevels(audio);
    levelsRef.current = levels;
    return () => { levels.close(); levelsRef.current = null; };
  }, [hasTrack, active, getAudio]);

  // The cover: the song's own full-size one, as soon as it is read and decoded.
  const path = track?.filePath ?? null, thumb = track?.thumb ?? null, name = track ? `${track.title} ${track.artist}` : 'Sonus';
  const lightOn = page ? light : null;
  useEffect(() => {
    if (!lightOn || stageRef.current?.cover === lightOn.id) return undefined;
    let on = true;
    lightCover(lightOn).then((cover) => { if (on && stageRef.current) stageRef.current.setCover({ key: lightOn.id, ...cover, again: () => lightCover(lightOn) }); else cover.source.close?.(); });
    return () => { on = false; };
  }, [lightOn]);
  // A cover of the wall is played: it comes to the front from where it stood. `start` starts the song.
  const fly = useCallback(async (from, tile, start) => {
    const cover = stageRef.current?.cover === from.id ? null : await lightCover(from);
    if (!start() || !stageRef.current) { cover?.source.close?.(); return false; }
    if (cover) stageRef.current.setCover({ key: from.id, ...cover, again: () => lightCover(from) });
    stageRef.current.growFrom(tile(), look === 'framed' || look === 'vinyl');
    return true;
  }, [look]);
  const lit = !!lightOn;
  useEffect(() => {
    if (lit) return undefined;
    let on = true, best = 0;
    const id = path ? coverKey(path, thumb) : name;
    const show = async (url, rank) => {
      const make = async () => {
        try { return url ? await coverFromUrl(url, coverPx) : coverFromName(name); } catch (err) { if (rank < 2) throw err; return coverFromName(name); }
      };
      let cover;
      try { cover = await make(); } catch { return; }
      if (!on || rank <= best || !stageRef.current) { cover.source.close?.(); return; }
      best = rank;
      stageRef.current.setCover({ key: id, ...cover, again: make });
      coverShown.current?.();
    };
    // (nothing loaded: a moment's wait, or every launch would melt from this into the restored song)
    if (!path) { const t = setTimeout(() => show(null, 2), 700); return () => { on = false; clearTimeout(t); }; }
    if (!thumb) { show(null, 2); return () => { on = false; }; }
    const ready = coverCache.peek(id, { show: false });
    if (ready) { show(ready, 2); return () => { on = false; }; }
    const timer = setTimeout(() => { if (!best) show(thumb, 1); }, COVER_WAIT_MS);
    coverCache.get(id, { show: false }).then((url) => { if (on) { clearTimeout(timer); show(url || thumb, 2); } });
    return () => { on = false; clearTimeout(timer); };
  }, [path, thumb, name, lit, coverPx]);

  return { ok, stageRef, setLight, fly };
}
