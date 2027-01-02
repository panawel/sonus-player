// Smoke section `care` (smokeTest.mjs runs it): one change for many songs, while one of them plays.
// Real files are written, and compared byte for byte after Undo.
import { app, Menu } from 'electron';
import path from 'path';
import { promises as fs } from 'fs';

export async function smokeCare({ mainWindow, fixture, check, metrics, waitFor, sleep, parse }) {
  const exec = (c) => mainWindow.webContents.executeJavaScript(c, true);
  const root = path.join(app.getPath('userData'), 'smoke-care');
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });
  const MANY = 60;
  const files = Array.from({ length: MANY }, (_, i) => path.join(root, `${i}.mp3`));
  for (const f of files) await fs.copyFile(fixture, f);
  const original = await fs.readFile(fixture);
  const same = async () => (await Promise.all(files.map(async (f) => original.equals(await fs.readFile(f))))).filter(Boolean).length;
  const tracks = await parse(files);

  if (!await exec(`!!document.querySelector('.nx')`)) Menu.getApplicationMenu().getMenuItemById('view-new-design').click();
  await waitFor(`window.__sonusTest?.look`, (v) => v === 'new');
  await exec(`window.__sonusTest.setView('library'); window.__sonusTest.setLibrary(${JSON.stringify(tracks)}); 0`);
  await waitFor(`window.__sonusTest.getLibrary().length`, (v) => v === MANY);
  mainWindow.webContents.send('open-external-file', { tracks: [tracks[0]], failedCount: 0 });
  await waitFor(`(() => { const a = document.querySelector('audio'); return !!a && a.src.includes('smoke-care') && !a.paused && a.currentTime > 0.2; })()`, (v) => v === true, 8000);
  // (the song playing is counted as opened again each time its file was written; a library change is one render's work)
  await exec(`(() => { const a = document.querySelector('audio'); a.loop = true; a.currentTime = 6; window.__care = { said: [], opened: 0, libs: 0 }; a.addEventListener('loadedmetadata', () => window.__care.opened++); let lib = window.__sonusTest.getLibrary(); window.__careWatch = setInterval(() => { const now = window.__sonusTest.getLibrary(); if (now !== lib) { lib = now; window.__care.libs++; } }, 4); window.electronAPI.onChangeMany((m) => window.__care.said.push({ undo: m.undo, done: m.done, finished: !!m.finished, stopped: !!m.stopped, songs: m.songs?.length, failed: m.failed?.length })); })()`);
  const genres = (g) => `window.__sonusTest.getLibrary().filter((t) => t.genre === ${JSON.stringify(g)}).length`;
  const last = `window.__care.said.at(-1)`;
  const playing = `(() => { const a = document.querySelector('audio'); return { on: !a.paused && !a.error, at: a.currentTime, opened: window.__care.opened }; })()`;

  const from = Date.now();
  check(await exec(`window.electronAPI.changeMany(${JSON.stringify(files)}, { genre: 'Jazz', year: '1999' })`) > 0, 'many songs can be changed at once');
  const done = await waitFor(last, (v) => v?.finished, 20000);
  metrics.careSongMs = Math.round((Date.now() - from) / MANY);
  await waitFor(genres('Jazz'), (v) => v === MANY);
  const seen = await exec(`window.__care`);
  check(done?.songs === MANY && !done.failed && await exec(genres('Jazz')) === MANY && await same() === 0, `every song and file says it (${JSON.stringify(done)})`);
  check(seen.libs === 1, `and the lists change once, not once a song (${seen.libs})`);
  const still = await waitFor(playing, (v) => v.on && v.opened > 0 && v.at >= 5.5);
  check(still.on && still.opened === 1 && still.at >= 5.5 && still.at < 20, `the song playing is opened again and goes on from its place (${JSON.stringify(still)})`);

  mainWindow.webContents.send('menu-command', 'undo');
  const back = await waitFor(last, (v) => v?.finished && v.undo, 20000);
  await waitFor(genres('Jazz'), (v) => v === 0);
  check(back?.songs === MANY && await same() === MANY && await exec(genres('Jazz')) === 0, `⌘Z puts every file back, byte for byte (${JSON.stringify(back)}, ${await same()} of ${MANY})`);

  // Stopped on the way: what was changed stays, and can still be undone.
  await exec(`window.__care.said = []; window.electronAPI.changeMany(${JSON.stringify(files)}, { genre: 'Folk' }); setTimeout(() => window.electronAPI.stopMany(), 60); 0`);
  const cut = await waitFor(last, (v) => v?.finished, 20000);
  await waitFor(genres('Folk'), (v) => v === cut.songs);
  check(cut?.stopped && cut.songs > 0 && cut.songs < MANY && await same() === MANY - cut.songs, `Stop stops between two songs (${JSON.stringify(cut)})`);
  mainWindow.webContents.send('menu-command', 'undo');
  await waitFor(last, (v) => v?.finished && v.undo, 20000);
  check(await same() === MANY, 'and that much can be undone');
  check((await waitFor(playing, (v) => v.on)).on, 'the music plays on');

  await exec(`clearInterval(window.__careWatch); window.__sonusTest.setLibrary([]); 0`);
  await sleep(200);
  await fs.rm(root, { recursive: true, force: true });
}
