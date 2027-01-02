// Tells the small player's window (src/next/small/) what is playing, while it is open. The music
// plays in this page, hidden meanwhile. The song goes over only when something about it changes, the
// time as <audio> reports it, and the beat on a slow timer of its own.
import { useEffect, useState } from 'react';
import { playbackClock } from '../playbackClock.js';
import { useFavourite } from './favourites.js';
import { createLevels } from '../next/levels.js';

const BEAT_MS = 1000 / 15;
const api = () => window.electronAPI;

export function useSmallFeed({ audioRef, currentTrack, isPlaying, duration, volume, isShuffle, repeatMode }) {
  const [isSmall, setIsSmall] = useState(false);
  useEffect(() => {
    const off = api()?.onSmallOpen?.((on) => setIsSmall(!!on));
    api()?.getSmallOpen?.().then((on) => setIsSmall(!!on)).catch(() => {});
    return off;
  }, []);

  const favourite = useFavourite(currentTrack?.filePath);
  useEffect(() => {
    if (!isSmall) return;
    const t = currentTrack;
    api().tellSmall('song', {
      track: t ? { filePath: t.filePath, title: t.title, artist: t.artist, album: t.album, thumb: t.thumb, lyrics: t.lyrics, favourite } : null,
      isPlaying, duration, volume, isShuffle, repeatMode,
    });
  }, [isSmall, currentTrack, favourite, isPlaying, duration, volume, isShuffle, repeatMode]);

  useEffect(() => {
    if (!isSmall) return undefined;
    const send = () => api().tellSmall('time', playbackClock.get().time);
    send();
    return playbackClock.subscribe(send);
  }, [isSmall]);

  const hasTrack = !!currentTrack;
  useEffect(() => {
    const audio = isSmall && hasTrack && isPlaying ? audioRef.current : null;
    if (!audio) return undefined;
    const levels = createLevels(audio);
    const timer = setInterval(() => api().tellSmall('level', levels.read()), BEAT_MS);
    return () => { clearInterval(timer); levels.close(); };
  }, [isSmall, hasTrack, isPlaying, audioRef]);

  return isSmall;
}
