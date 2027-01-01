import { createContext, useContext } from 'react';

export const PlayerContext = createContext(null);

// The player (usePlayerCore.js), for the screens under <PlayerHost>.
export function usePlayer() {
  const player = useContext(PlayerContext);
  if (!player) throw new Error('usePlayer() needs a <PlayerHost> above it');
  return player;
}
