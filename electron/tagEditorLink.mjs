// What the new design's Tag Editor (src/next/tags/) needs of its window: it doesn't close over unsaved
// changes without asking, and while its timed lyrics are open it is told where that song is, by the
// main window that plays it. The window itself is made in main.js, for both looks.

// A solid window, as the new design's main one: the page draws all of it.
export const EDITOR_WINDOW = { width: 1040, height: 640, useContentSize: true };

export function createEditorLink({ ipcMain, editor, main, isQuitting, onReady, show }) {
  let dirty = false, watched = null;
  const toMain = (channel, value) => main()?.webContents.send(channel, value);
  const watch = (filePath) => {
    if (watched === filePath) return;
    watched = filePath;
    toMain('editor:watch', watched);
  };

  const told = {
    ready: () => onReady(),
    shown: (win) => show(win),
    dirty: (win, on) => { dirty = !!on; },
    close: (win) => { dirty = false; win.close(); },
    watch: (win, filePath) => watch(typeof filePath === 'string' ? filePath : null),
    play: (win, filePath) => toMain('editor:command', { cmd: 'play', filePath }),
    seek: (win, time) => { if (watched && Number.isFinite(time)) toMain('editor:command', { cmd: 'seek', filePath: watched, time }); },
  };
  ipcMain.on('editor:tell', (event, what, value) => {
    const win = editor();
    if (win && event.sender === win.webContents && Object.hasOwn(told, what)) told[what](win, value);
  });
  ipcMain.handle('editor:watched', () => watched);
  ipcMain.on('editor:song', (event, state) => {
    if (event.sender === main()?.webContents) editor()?.webContents.send('editor:song', state);
  });

  return {
    opened(win) {
      dirty = false;
      win.on('close', (event) => {
        // (quitting throws them away, as closing always did: one Quit must quit)
        if (!dirty || isQuitting()) return;
        event.preventDefault();
        win.webContents.send('editor:ask-close');
      });
      win.webContents.on('render-process-gone', () => { dirty = false; }); // nobody left to ask
      win.on('closed', () => { if (!editor()) { dirty = false; watch(null); } });
    },
  };
}
