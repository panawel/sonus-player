// While the new design's Tag Editor shows a song's timed lyrics, it is told where that song is, if it
// is the one playing here; and its Play button and its lines work this player.
import { useEffect, useRef, useState } from 'react';
import { playbackClock } from '../playbackClock.js';

const api = () => window.electronAPI;

export function useEditorFeed({ currentTrack, isPlaying, commands }) {
  const [watched, setWatched] = useState(null);
  useEffect(() => {
    const off = api()?.onEditorWatch?.(setWatched);
    api()?.getEditorWatch?.().then(setWatched).catch(() => {});
    return off;
  }, []);

  const here = !!watched && currentTrack?.filePath === watched;
  useEffect(() => {
    if (!watched) return undefined;
    const send = () => api().tellEditorSong({ filePath: watched, here, isPlaying: here && isPlaying, time: here ? playbackClock.get().time : 0 });
    send();
    return here ? playbackClock.subscribe(send) : undefined;
  }, [watched, here, isPlaying]);

  const commandsRef = useRef(commands);
  commandsRef.current = commands;
  useEffect(() => api()?.onEditorCommand?.(({ cmd, ...rest }) => commandsRef.current[cmd]?.(rest)), []);
}
