// The Dock player's place in the new design (dockPlace.mjs works it out), kept right as the Dock and the
// displays change. Its window is main.js's strip window: the old design's strip is the same one, with
// another page and its own place (windowModes.mjs).
import { screen, systemPreferences } from 'electron';
import { readDock } from './dockInfo.mjs';
import { dockPlayerBounds, dockPlayerDrop } from './dockPlace.mjs';

const SETTLE_MS = 700; // the Dock has taken its new size by then

// getWindow: the strip window. places(): what was remembered, by key; remember(key, place).
export function createDockPlayer({ getWindow, places, remember }) {
  let info = null, watching = null, timer = null;
  const key = (display) => `dock:${display.id}`;
  const bounds = (display) => dockPlayerBounds(display, info, places()?.[key(display)] ?? null);
  const refit = () => {
    const win = getWindow();
    if (!watching || !win || win.isDestroyed()) return;
    win.setBounds(bounds(screen.getDisplayMatching(win.getBounds())), false);
  };
  const again = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => { const now = await readDock(); if (watching) { info = now ?? info; refit(); } }, SETTLE_MS);
  };
  return {
    bounds, refit,
    isOn: () => !!watching,
    // Before its window opens: reads the Dock, and from then on listens for changes to it.
    async start() {
      if (watching) return;
      watching = [];
      if (process.platform === 'darwin') {
        for (const name of ['NSWorkspaceDidLaunchApplicationNotification', 'NSWorkspaceDidTerminateApplicationNotification']) {
          const id = systemPreferences.subscribeWorkspaceNotification(name, again);
          watching.push(() => systemPreferences.unsubscribeWorkspaceNotification(id));
        }
        const id = systemPreferences.subscribeNotification('com.apple.dock.prefchanged', again);
        watching.push(() => systemPreferences.unsubscribeNotification(id));
      }
      info = await readDock();
    },
    stop() { clearTimeout(timer); watching?.forEach((off) => off()); watching = null; },
    drop() {
      const at = getWindow().getBounds(), display = screen.getDisplayMatching(at);
      remember(key(display), dockPlayerDrop(display, info, at));
      refit();
    },
  };
}
