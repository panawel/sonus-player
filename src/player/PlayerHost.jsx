import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { PlayerContext } from './playerContext.js';
import { usePlayerCore } from './usePlayerCore.js';
import { loadShell, saveLook } from '../look.js';

// Mounted once, for as long as the window lives. The <audio> element is a sibling of the screens,
// not inside them: whatever happens to them, the music plays on. View > New Design swaps the whole
// shell (`first` is the one this launch started with, already loaded).
export default function PlayerHost({ first, look: firstLook }) {
  const [shell, setShell] = useState({ look: firstLook, Screens: first });
  const { audioRef, audioProps, ...player } = usePlayerCore({ look: shell.look });
  // Bumped to throw the screens away and mount them anew (the smoke suite).
  const [shellKey, setShellKey] = useState(0);
  const remountShell = useMemo(() => () => setShellKey((k) => k + 1), []);

  const { shellRef, keptSessionRef, libraryRef, currentTrackRef, buildSession, fixList } = player;
  const lookRef = useRef(shell.look);
  const switchLook = useMemo(() => async () => {
    const look = lookRef.current === 'new' ? 'classic' : 'new';
    lookRef.current = look;
    const Screens = await loadShell(look);
    if (lookRef.current !== look) return; // pressed again meanwhile
    keptSessionRef.current = buildSession(); // the pages as they are, for when this look returns
    if (look === 'new') fixList();
    saveLook(look);
    setShell({ look, Screens });
  }, [keptSessionRef, buildSession, fixList]);
  useEffect(() => window.electronAPI?.onMenuCommand?.((command) => { if (command === 'toggle-new-design') switchLook(); }), [switchLook]);

  // The new screens are up (their shellRef is written while they render): give them their pages back.
  const shownRef = useRef(shell);
  useEffect(() => {
    if (shownRef.current === shell) return;
    shownRef.current = shell;
    if (keptSessionRef.current) shellRef.current.applySession?.(keptSessionRef.current, libraryRef.current, { hasTrack: !!currentTrackRef.current });
  }, [shell, keptSessionRef, shellRef, libraryRef, currentTrackRef]);

  const { Screens } = shell;
  return (
    <PlayerContext.Provider value={{ ...player, audioRef, remountShell, switchLook, look: shell.look }}>
      <Fragment key={`${shell.look}-${shellKey}`}><Screens /></Fragment>
      {player.currentTrack && <audio ref={audioRef} {...audioProps} />}
    </PlayerContext.Provider>
  );
}
