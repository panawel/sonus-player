// library.json: the list of songs, the one file here that nothing else can rebuild, so it is kept with
// every care guardedFile.mjs has (atomic saves, backups, never an empty list over a full one).
//
// Electron-free, so vitest covers it directly.

import { createGuardedFile, BACKUPS_KEPT } from './guardedFile.mjs';

export { BACKUPS_KEPT };

export const createLibraryStore = ({ filePath, now = Date.now }) => createGuardedFile({
  filePath,
  now,
  parse: (s) => (Array.isArray(s.trackPaths) ? { ...s, trackPaths: s.trackPaths.filter((p) => typeof p === 'string' && p) } : undefined),
  items: (s) => s.trackPaths,
});
