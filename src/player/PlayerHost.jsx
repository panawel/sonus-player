import { Fragment, useMemo, useState } from 'react';
import { PlayerContext } from './playerContext.js';
import { usePlayerCore } from './usePlayerCore.js';

// Mounted once, for as long as the window lives. The <audio> element is a sibling of the screens,
// not inside them: whatever happens to them, the music plays on.
export default function PlayerHost({ children }) {
  const { audioRef, audioProps, ...player } = usePlayerCore();
  // Bumped to throw the screens away and mount them anew (the smoke suite; a change of look).
  const [shellKey, setShellKey] = useState(0);
  const remountShell = useMemo(() => () => setShellKey((k) => k + 1), []);
  return (
    <PlayerContext.Provider value={{ ...player, remountShell }}>
      <Fragment key={shellKey}>{children}</Fragment>
      {player.currentTrack && <audio ref={audioRef} {...audioProps} />}
    </PlayerContext.Provider>
  );
}
