// Smoke section `addmusic` (smokeTest.mjs runs it): the new design's first launch, and adding music to a
// library that has some. Real folders are read; only the file dialog is answered for the user.
import { app, dialog, Menu } from 'electron';
import path from 'path';
import { promises as fs } from 'fs';

export async function smokeAdd({ mainWindow, fixture, check, metrics, waitFor, sleep }) {
  const wc = mainWindow.webContents;
  const exec = (c) => wc.executeJavaScript(c, true);
  const shots = process.env.SONUS_SMOKE_SHOTS;
  const shot = async (name) => { if (shots) await fs.writeFile(path.join(shots, `${name}.png`), (await wc.capturePage()).toPNG()); };
  const press = async (text) => check(await exec(`(() => { const b = [...document.querySelectorAll('.nx-add button, .nx-first button')].find((x) => x.textContent === ${JSON.stringify(text)}); if (!b) return false; const r = b.getBoundingClientRect(); const ok = b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) && getComputedStyle(b).webkitAppRegion === 'no-drag'; b.click(); return ok; })()`), `"${text}" can be pressed`);
  const card = `(() => { const c = document.querySelector('.nx-add'); return c && { title: c.querySelector('b').textContent, text: c.querySelector('.nx-add-words span').textContent, buttons: [...c.querySelectorAll('button')].map((b) => b.textContent || b.ariaLabel).join() }; })()`;
  const size = `window.__sonusTest.getLibrary().length`;
  const add = (p) => exec(`window.electronAPI.addMusic([${JSON.stringify(p)}]); 0`);

  // Twelve albums of twenty songs (the same twelve files, under many names), and a folder of many more.
  const root = path.join(app.getPath('userData'), 'smoke-add');
  await fs.rm(root, { recursive: true, force: true });
  const ALBUMS = 12, EACH = 20, MANY = 1500;
  for (const d of ['src', 'music', 'many', 'empty', 'more']) await fs.mkdir(path.join(root, d), { recursive: true });
  const parents = [];
  for (let a = 0; a < ALBUMS; a++) {
    const f = path.join(root, 'src', `${a}.mp3`);
    await fs.copyFile(fixture, f);
    await exec(`window.electronAPI.writeTag(${JSON.stringify(f)}, { title: 'Song ${a}', artist: 'Artist ${a}', album: 'Album ${a}' })`);
    parents.push(f);
    await fs.mkdir(path.join(root, 'music', `Album ${a}`));
    for (let i = 0; i < EACH; i++) await fs.link(f, path.join(root, 'music', `Album ${a}`, `${i}.mp3`));
  }
  for (let i = 0; i < MANY; i++) await fs.link(parents[i % ALBUMS], path.join(root, 'many', `${i}.mp3`));
  for (let i = 0; i < 3; i++) await fs.link(parents[0], path.join(root, 'more', `${i}.mp3`));
  await fs.writeFile(path.join(root, 'empty', 'notes.txt'), 'no songs');

  if (!await exec(`!!document.querySelector('.nx')`)) Menu.getApplicationMenu().getMenuItemById('view-new-design').click();
  await waitFor(`window.__sonusTest?.look`, (v) => v === 'new');
  mainWindow.setContentSize(1280, 800);
  // (the song playing may be in no library: another section's)
  const emptied = async () => {
    await exec(`(() => { const t = window.__sonusTest; t.act('clearUpNext'); t.act('remove', [...t.getLibrary().map((x) => x.filePath), t.getSession().currentTrackPath].filter(Boolean)); t.setLibrary([]); })()`);
    await waitFor(`window.__sonusTest.getSession().currentTrackPath === null && window.__sonusTest.getLibrary().length === 0`, (v) => v === true);
  };
  await emptied();
  await exec(`window.__sonusTest.setView('now'); 0`);

  // ── The first launch: one sentence, one button, and the folder window opens in Music ───────
  const first = `({ title: document.querySelector('.nx-first h1')?.textContent ?? null, side: !!document.querySelector('.nx-side'), bar: !!document.querySelector('.nx-bar'), now: !!document.querySelector('.nx-now'), card: !!document.querySelector('.nx-add') })`;
  const hello = await waitFor(first, (v) => v && v.title === 'Bring your music' && !v.now);
  check(hello?.title === 'Bring your music' && !hello.now && !hello.side && !hello.card, `an empty Sonus asks for music and nothing else (${JSON.stringify(hello)})`);
  await sleep(900); await shot('add-1-first');
  await fs.rm(path.join(app.getPath('userData'), 'add-music-folder.txt'), { force: true });
  const realDialog = dialog.showOpenDialog;
  let asked = null;
  dialog.showOpenDialog = async (o) => { asked = o; return { canceled: false, filePaths: [path.join(root, 'music')] }; };
  await exec(`(() => { const log = window.__first = []; let was = ''; window.__watch = setInterval(() => { const s = ${first}; s.text = document.querySelector('.nx-first p')?.textContent; s.songs = ${size}; s.covers = Number(document.querySelector('.nx-stage').dataset.covers || 0); const k = JSON.stringify(s); if (k !== was) { was = k; log.push(s); } }, 15); })()`);
  await press('Choose a folder');
  const done = await waitFor(card, (v) => v && v.title === '240 songs added', 15000);
  dialog.showOpenDialog = realDialog;
  const log = await exec(`(clearInterval(window.__watch), window.__first)`);
  // (a fast Mac reads them all before a second count is due)
  const counting = log.filter((s) => /^of 240 songs/.test(s.text ?? '')), ready = log.find((s) => s.text === 'songs are ready');
  check(asked?.defaultPath === app.getPath('music'), `the folder window opens in Music the first time (${asked?.defaultPath})`);
  check(counting.length > 0 && counting.every((s) => !s.side && !s.bar && !s.card) && ready?.title === '240' && !ready.side, `the songs are counted over a bare wall, until they are ready (${counting.length} counts, ${JSON.stringify(ready)})`);
  check(await exec(size) === 240 && done?.buttons === 'Play,Play next,Undo,Close', `then the Library is there, and a card says what came in (${JSON.stringify(done)})`);
  const after = await exec(`({ ...${first}, page: window.__sonusTest.getView() })`);
  check(after.title === null && after.side && after.bar && after.page === 'listen', `with everything around it (${JSON.stringify(after)})`);
  check(await exec(`!document.querySelector('audio')`), 'nothing plays by itself');
  const gl = await exec(`!document.querySelector('.nx-plain') && !!document.querySelector('.nx-wall-room')`);
  if (gl) check(log.some((s) => s.title === '240' && s.covers > 0), `the covers are there before the Library is (${JSON.stringify(log.filter((s) => s.title === '240').map((s) => s.covers))})`);
  await exec(`window.__sonusTest.setView('wall'); 0`);
  if (gl) check(await waitFor(`Number(document.querySelector('.nx-stage').dataset.covers || 0)`, (v) => v >= ALBUMS, 6000) >= ALBUMS, 'and its covers are on the wall');
  await shot('add-2-card');
  await press('Play');
  check(await waitFor(`!!document.querySelector('audio') && !document.querySelector('audio').paused && !document.querySelector('.nx-add')`, (v) => v === true), 'Play plays them, and the card goes');
  await exec(`(() => { const a = document.querySelector('audio'); a.loop = true; })()`);

  // ── Into a library that has songs: nothing twice, and a way back ───────────
  await exec(`window.__sonusTest.setView('library'); window.electronAPI.addMusic([${JSON.stringify(path.join(root, 'more'))}, ${JSON.stringify(path.join(root, 'music', 'Album 3'))}]); 0`);
  const more = await waitFor(card, (v) => v && /added$/.test(v.title), 8000);
  check(more?.title === '3 songs added' && more.text === '20 were already here' && await exec(size) === 243, `songs that are here already are counted, not added twice (${JSON.stringify(more)})`);
  await shot('add-3-more');
  await press('Play next');
  const next = await waitFor(`window.__sonusTest.getQueue().playNext.length`, (v) => v >= 22);
  check(next >= 22 && await exec(`!document.querySelector('.nx-add')`), `Play next puts them all before the rest (${next})`);
  await add(path.join(root, 'src'));
  await waitFor(card, (v) => v && v.title === '12 songs added', 8000);
  await press('Undo');
  await waitFor(size, (v) => v === 243);
  check(await exec(size) === 243 && (await fs.readdir(path.join(root, 'src'))).length === ALBUMS && await exec(`!document.querySelector('.nx-add')`), 'Undo takes out just those songs, and leaves the files');
  await add(path.join(root, 'empty'));
  check((await waitFor(card, (v) => v && v.title === 'No songs found there'))?.buttons === 'Close', 'a folder without songs says so');

  // ── A big folder: the count comes at once, the music goes on, and it stops when told ───────
  await exec(`window.__sonusTest.setView('now'); 0`);
  const at = Date.now();
  await add(path.join(root, 'many'));
  const going = await waitFor(card, (v) => v && /of 1,500 songs$/.test(v.title), 5000);
  metrics.addMusicFirstCountMs = Date.now() - at;
  check(going?.buttons === 'Stop' && metrics.addMusicFirstCountMs < 1500, `the count shows at once (${metrics.addMusicFirstCountMs} ms, ${JSON.stringify(going)})`);
  await waitFor(size, (v) => v > 243, 5000);
  await press('Stop');
  const stopped = await waitFor(card, (v) => v && /added$/.test(v.title), 5000);
  const kept = await exec(size);
  check(/^Stopped/.test(stopped?.text ?? '') && kept > 243 && kept < 243 + MANY, `Stop stops it, and keeps what was in (${JSON.stringify(stopped)}, ${kept - 243} of ${MANY})`);
  check(await exec(`!document.querySelector('audio').paused`), 'and the music never stopped');
  // The card stands clear of the song's own buttons, at every width.
  for (const [w, h] of [[1280, 800], [861, 600], [700, 700], [480, 700]]) {
    mainWindow.setContentSize(w, h);
    await waitFor(`innerWidth`, (v) => v === w);
    await sleep(700);
    const clear = await exec(`(() => { const c = document.querySelector('.nx-add').getBoundingClientRect(), hit = (r) => r && r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top; return { hit: ['.nx-words-in', '.nx-buttons', '.nx-corner'].filter((s) => hit(document.querySelector(s)?.getBoundingClientRect())), inside: c.left >= 0 && c.right <= innerWidth && c.top >= 0, lights: c.left < 90 && c.top < 42, cut: [...document.querySelectorAll('.nx-add button, .nx-add b')].filter((b) => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > c.right).length }; })()`);
    check(!clear.hit.length && clear.inside && !clear.lights && !clear.cut, `at ${w}x${h} the card is whole and covers no button (${JSON.stringify(clear)})`);
    await shot(`add-4-${w}`);
  }
  mainWindow.setContentSize(1280, 800);
  await emptied();
  await exec(`window.__sonusTest.setView('library'); 0`);
  await fs.rm(root, { recursive: true, force: true });
}
