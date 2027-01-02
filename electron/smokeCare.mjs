// Smoke section `care` (smokeTest.mjs runs it): one change for many songs, while one of them plays, then
// the Care page and its panel. Real files are written, and compared byte for byte after Undo.
import { app, Menu } from 'electron';
import path from 'path';
import { promises as fs } from 'fs';

export async function smokeCare({ mainWindow, editorWindow, fixture, check, metrics, waitFor, sleep, parse }) {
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

  await exec(`clearInterval(window.__careWatch); 0`);

  // ── The page: its numbers are the library's, and open those songs ──────────
  const shots = process.env.SONUS_SMOKE_SHOTS;
  const shot = async (name) => { if (shots) await fs.writeFile(path.join(shots, `${name}.png`), (await mainWindow.webContents.capturePage()).toPNG()); };
  const press = async (scope, text) => check(await exec(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(scope)})].find((x) => x.textContent.startsWith(${JSON.stringify(text)})); if (!b || b.disabled) return false; const r = b.getBoundingClientRect(); const ok = b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) && getComputedStyle(b).webkitAppRegion === 'no-drag'; b.click(); return ok; })()`), `"${text}" can be pressed`);
  const NO_GENRE = 12, years = [1994, 2001, 2001, 2010, 2024];
  for (const [i, f] of files.slice(0, 20).entries()) await exec(`window.electronAPI.writeTag(${JSON.stringify(f)}, { title: 'Song ${i}', artist: 'Artist ${i % 4}', albumArtist: 'Artist ${i % 4}', album: 'Album ${i % 4}', year: '${years[i % 5]}', genre: '${i < NO_GENRE ? '' : 'Rock'}' })`);
  const shown = await parse(files.slice(0, 20));
  await fs.writeFile(path.join(root, 'locked.ogg'), 'x');
  const before = await Promise.all(files.slice(0, 20).map((f) => fs.readFile(f)));
  const odd = { ...shown[0], filePath: path.join(root, 'locked.ogg'), title: 'Cannot be changed', genre: '', lyrics: null };
  await exec(`window.__sonusTest.setLibrary(${JSON.stringify([...shown, odd])}); window.__sonusTest.setView('songs'); 0`);
  mainWindow.setContentSize(1280, 800);
  await waitFor(`innerWidth === 1280 && document.querySelectorAll('.nx-page .nx-row').length`, (v) => v > 5);
  await sleep(300); // (a menu closes when its window changes size)
  await press('.nx-drop--sort', '');
  await waitFor(`document.querySelectorAll('.nx-menu [role^=menuitem]').length`, (v) => v > 0);
  await press('.nx-menu [role^=menuitem]', 'Care');
  const page = `(() => { const c = document.querySelector('.nx-care'); return c && { all: c.querySelector('.nx-care-all').textContent, gaps: [...c.querySelectorAll('.nx-care-gaps button')].map((b) => b.textContent).join(', '), years: [...c.querySelectorAll('.nx-care-years button')].map((b) => b.ariaLabel).join('; '), columns: c.querySelectorAll('.nx-care-years > *').length }; })()`;
  const care = await waitFor(page, (v) => !!v);
  check(/^21 songs\./.test(care?.all) && care.gaps.includes(`${NO_GENRE + 1}no genre`) && care.gaps.includes('0no year') && care.years.startsWith('1994, ') && care.columns === 31, `Care counts what is missing, and the years (${JSON.stringify(care)})`);
  await sleep(700); await shot('care-1');
  for (const [w, h] of [[861, 620], [480, 700], [1280, 800]]) {
    mainWindow.setContentSize(w, h);
    await waitFor('innerWidth', (v) => v === w); await sleep(400);
    const cut = await exec(`(() => { const c = document.querySelector('.nx-care'); return { wide: c.scrollWidth - c.clientWidth, cut: [...c.querySelectorAll('button:not(.nx-care-years button), h1, p')].filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent) }; })()`);
    check(cut.wide <= 0 && !cut.cut.length, `at ${w}x${h} the page fits (${JSON.stringify(cut)})`);
    await shot(`care-${w}`);
  }
  await press('.nx-care-gaps button', `${NO_GENRE + 1}no genre`);
  const title = `document.querySelector('.nx-what h1')?.textContent`;
  check(await waitFor(title, (v) => v === 'No genre') === 'No genre', 'a number opens those songs');

  // ── The panel: only what is typed is written, only to the songs chosen ─────
  const fix = `(() => { const f = document.querySelector('.nx-fix'); return f && { head: f.querySelector('h2').textContent, says: [...f.querySelectorAll('.nx-form input:not([type=file])')].map((i) => i.placeholder), white: f.querySelectorAll('[data-changed]').length, text: f.querySelector('footer p').textContent, button: f.querySelector('footer button').textContent, off: f.querySelector('footer button').disabled }; })()`;
  await press('.nx-acts button', 'Fix');
  await press('.nx-menu [role^=menuitem]', 'Change many');
  const empty = await waitFor(fix, (v) => !!v);
  check(empty?.head === 'Choose songs' && empty.off, `the panel waits for songs (${JSON.stringify(empty)})`);
  await press('.nx-fix button', 'Choose all 13');
  await exec(`(() => { const i = document.querySelector('.nx-fix input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'Folk'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const typed = await waitFor(fix, (v) => v?.white === 1);
  check(typed?.head === '13 songs' && typed.says[0] === 'Empty, kept' && typed.says[1] === 'Different, kept' && /^Only the genre will change/.test(typed.text) && /1 song of these can/.test(typed.text) && typed.button === 'Change 12 songs', `it says what it will do (${JSON.stringify(typed)})`);
  await sleep(600); await shot('care-3-panel');
  for (const [w, h] of [[900, 620], [480, 560], [1280, 800]]) {
    mainWindow.setContentSize(w, h);
    await waitFor('innerWidth', (v) => v === w); await sleep(400);
    const fits = await exec(`(() => { const f = document.querySelector('.nx-fix'), r = f.getBoundingClientRect(), b = f.querySelector('footer button').getBoundingClientRect(); const top = (x, y) => f.contains(document.elementFromPoint(x, y)); return r.left >= 0 && r.right <= innerWidth && b.bottom <= r.bottom && top(b.left + b.width / 2, b.top + b.height / 2) && top(r.right - 32, r.top + 36) && top(r.left + 30, b.top - 60); })()`);
    check(fits, `at ${w}x${h} the panel is whole, with nothing over it`);
    await shot(`care-3-panel-${w}`);
  }
  await press('.nx-fix footer button', 'Change 12 songs');
  const card = `(() => { const c = document.querySelector('.nx-add[data-of=fix]'); return c && { title: c.querySelector('b').textContent, buttons: [...c.querySelectorAll('button')].map((b) => b.textContent || b.ariaLabel).join() }; })()`;
  const said = await waitFor(card, (v) => v?.title === '12 songs changed', 15000);
  check(said?.buttons === 'Undo,Close' && await exec(genres('Folk')) === 12 && await exec(genres('Rock')) === 8, `the card says so (${JSON.stringify(said)})`);
  check(await waitFor(`document.querySelectorAll('.nx-page .nx-row').length`, (v) => v === 1) === 1, 'and the songs leave the list of what is missing');
  await sleep(300); await shot('care-4-card');
  await press('.nx-add button', 'Undo');
  await waitFor(card, (v) => v?.title === '12 songs are as before', 15000);
  check((await Promise.all(files.slice(0, 20).map(async (f, i) => before[i].equals(await fs.readFile(f))))).every(Boolean) && await exec(genres('Folk')) === 0, 'Undo puts them back');
  await press('.nx-add button', '');

  // All of it put right: the page is done, and Care is there again.
  await exec(`window.__sonusTest.setLibrary(window.__sonusTest.getLibrary().map((t) => ({ ...t, genre: 'Pop' }))); 0`);
  check(!!await waitFor(page, (v) => !!v && v.gaps.includes('0no genre')), 'with nothing missing any more, Care comes back');

  // ── One song at a time: the editor opens with its search, and goes to the next ──
  await exec(`window.__sonusTest.setLibrary(${JSON.stringify(shown)}); window.__sonusTest.setView('missing:genre'); 0`);
  await waitFor(title, (v) => v === 'No genre');
  const online = mainWindow.webContents.session.webRequest; // (the real sites are never asked)
  online.onBeforeRequest({ urls: ['https://*/*'] }, (d, answer) => answer({ cancel: true }));
  await press('.nx-acts button', 'Fix');
  await press('.nx-menu [role^=menuitem]', 'Search online, one');
  const inEditor = async (code, ok) => { for (let i = 0; i < 80; i++) { const w = editorWindow(); const v = w && !w.isDestroyed() ? await w.webContents.executeJavaScript(code, true).catch(() => null) : null; if (ok(v)) return v; await sleep(100); } return null; };
  const editor = `({ page: !!document.querySelector('.te-form[inert]'), title: document.querySelector('.te-title input')?.value, next: document.querySelector('.te-next')?.textContent ?? null })`;
  const first = await inEditor(editor, (v) => v?.page && v.title);
  check(first?.next === 'Next song', `the editor opens with its search, and a way on (${JSON.stringify(first)})`);
  await inEditor(`document.querySelector('.te-next').click(); true`, (v) => v === true);
  const second = await inEditor(editor, (v) => v?.page && v.title && v.title !== first?.title);
  check(!!second, `Next song opens the next one (${first?.title}, ${second?.title})`);
  editorWindow()?.destroy();
  online.onBeforeRequest(null);

  await exec(`(() => { const t = window.__sonusTest; t.act('clearUpNext'); t.act('remove', [...t.getLibrary().map((x) => x.filePath), t.getSession().currentTrackPath].filter(Boolean)); t.setLibrary([]); t.setView('library'); })()`);
  await sleep(200);
  await fs.rm(root, { recursive: true, force: true });
}
