// The smoke suite's section `sets`: Sets and Favourites in the new design, mostly by keyboard, and what
// is then on disk. Called by smokeTest.mjs.
import path from 'path';
import fs from 'fs/promises';
import { app, Menu } from 'electron';

export async function smokeSets({ mainWindow, parseFilePaths, fixture, check, waitFor, sleep, SLOW }) {
  const web = mainWindow.webContents;
  const exec = (c) => web.executeJavaScript(c, true);
  const menuItem = (id) => Menu.getApplicationMenu().getMenuItemById(id);
  const udir = app.getPath('userData');
  const files = [1, 2, 3, 4, 5, 6].map((n) => path.join(udir, `smoke-set-${n}.mp3`));
  for (const f of files) await fs.copyFile(fixture, f);
  const parsed = (await parseFilePaths(files)).map((t, i) => ({ ...t, title: `Song ${i + 1}`, artist: i % 2 ? 'Odd' : 'Even', album: `Album ${i}` }));
  const at = (...n) => JSON.stringify(n.map((i) => files[i - 1]));
  const act = (name, ...args) => exec(`window.__sonusTest.act(${[JSON.stringify(name), ...args].join(', ')})`);
  const undo = () => web.send('menu-command', 'undo');
  const key = async (keyCode, modifiers = []) => { for (const type of ['keyDown', 'keyUp']) web.sendInputEvent({ type, keyCode, modifiers }); await sleep(80); };
  const enter = async () => { for (const type of ['keyDown', 'char', 'keyUp']) web.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Return' }); await sleep(80); };
  const mouse = (type, p, more) => web.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1, ...more });
  const box = (js, dy = 0) => exec(`(() => { const r = (${js}).getBoundingClientRect(); return { x: Math.round(r.left + Math.min(120, r.width / 2)), y: Math.round(r.top + r.height / 2 + ${dy}) }; })()`);
  const click = async (js, more) => { const p = await box(js); mouse('mouseMove', p); mouse('mouseDown', p, more); mouse('mouseUp', p, more); await sleep(80); };
  const row = (n) => `[...document.querySelectorAll('.nx-page .nx-row')].find(r => r.querySelector('b').textContent === 'Song ${n}')`;
  const place = (name) => `[...document.querySelectorAll('.nx-place')].find(p => p.textContent === '${name}')`;
  const button = (where, text) => `[...document.querySelectorAll('${where} button')].find(b => b.textContent === '${text}')`;
  const carry = async (from, to, dy = 0) => {
    const a = await box(from), b = await box(to, dy);
    mouse('mouseMove', a); mouse('mouseDown', a);
    for (const k of [0.1, 0.4, 0.8, 1, 1]) { mouse('mouseMove', { x: Math.round(a.x + (b.x - a.x) * k), y: Math.round(a.y + (b.y - a.y) * k) }, { modifiers: ['leftButtonDown'] }); await sleep(50); }
    await waitFor(`!!document.querySelector('.nx-carried')`, (v) => v, { timeout: 5000 * SLOW });
    await sleep(300 * SLOW);
    mouse('mouseUp', b);
    await sleep(100);
  };
  const st = `(() => { const no = (p) => Number(String(p).match(/smoke-set-(\\d)/)?.[1]), q = (s) => document.querySelector(s), a = q('audio'), u = window.__sonusTest.getQueue(), seq = u.order ?? u.paths ?? [];
    return { page: q('.nx')?.dataset.page, title: q('.nx-what h1')?.textContent ?? null, typing: q('.nx-what input')?.value ?? null, rows: [...document.querySelectorAll('.nx-page .nx-row')].sort((x, y) => x.ariaPosInSet - y.ariaPosInSet).map(r => r.querySelector('b').textContent.slice(5)).join(''),
      sets: window.__sonusTest.getSets().map(s => s.name + ':' + s.songs.map(t => no(t.path)).join('')).join(' '), lib: window.__sonusTest.getLibrary().map(t => no(t.filePath)).join(''), cur: a ? no(a.src) : null, next: seq.slice(seq.indexOf(u.at) + 1).map(no).join(''),
      toast: q('.nx-toast')?.textContent ?? null, picker: q('.nx-picker')?.textContent ?? null, focus: document.activeElement?.textContent ?? '', here: q('.nx-place[aria-current]')?.textContent ?? null, places: [...document.querySelectorAll('.nx-place')].map(p => p.textContent).join().replace(/^.*?(?=New Set)/, '') }; })()`;

  mainWindow.setContentSize(1200, 760);
  if (await exec(`window.__sonusTest.getSession().isShuffle`)) menuItem('controls-shuffle').click();
  await exec(`localStorage.removeItem('sonus.next'); localStorage.removeItem('sonus.librarySort'); 0`);
  if (!await exec(`!!document.querySelector('.nx')`)) menuItem('view-new-design').click();
  await waitFor(`window.__sonusTest?.look`, (v) => v === 'new');
  await exec(`window.__sonusTest.setLibrary(${JSON.stringify(parsed)}); window.__sonusTest.setView('library'); window.__sonusTest.act('heart', window.__sonusTest.getFavourites().map(([p]) => p), false); for (const s of window.__sonusTest.getSets()) window.__sonusTest.act('deleteSet', s.id); 0`);
  await waitFor(st, (v) => v.rows === '123456' && v.sets === '');
  await sleep(500);

  // made, named, ordered and played by keyboard alone
  await exec(`document.querySelector('.nx-list').focus(); 0`);
  await key('Down'); await key('Down'); await key('Down', ['shift']); await key('Down', ['shift']);
  await key('Return', ['control']);
  await waitFor(`!!document.querySelector('.nx-menu')`, (v) => v);
  let s = await exec(st);
  for (let i = 0; i < 12 && s.focus !== 'Add to Set…'; i++) { await key('Down'); s = await exec(st); }
  await enter();
  s = await waitFor(st, (v) => !!v.picker);
  check(/^Add 3 songs to/.test(s.picker ?? '') && /New Set/.test(s.picker), `Add to Set asks which one, for all the songs chosen (${s.picker})`);
  await web.insertText('שקט');
  await waitFor(`document.querySelector('.nx-picker input')?.value`, (v) => v === 'שקט');
  await enter();
  s = await waitFor(st, (v) => v.sets !== '');
  check(s.sets === 'שקט:234' && s.places === 'New Set,שקט', `a name typed there makes a new Set of them, in the sidebar (${s.sets}, ${s.places})`);
  await click(button('.nx-toast', 'Open'));
  s = await waitFor(st, (v) => v.page === 'set' && v.rows === '234');
  check(s.title === 'שקט' && s.rows === '234' && s.here === 'שקט', `its page shows its songs (${s.title}, ${s.rows}, at ${s.here})`);
  await sleep(500);
  await exec(`document.querySelector('.nx-list').focus(); 0`);
  await key('Down'); await key('Down', ['alt']);
  s = await waitFor(st, (v) => v.rows === '324');
  check(s.rows === '324' && s.sets === 'שקט:324' && s.lib === '123456', `⌥↓ moves a song in the Set, and not in the Library (${s.sets}, library ${s.lib})`);
  await enter();
  s = await waitFor(st, (v) => v.cur === 2);
  check(s.cur === 2 && s.next === '4', `Return plays it, and the Set goes on from there (song ${s.cur}, then ${s.next})`);
  await exec(`document.querySelector('audio').loop = true; 0`);
  await key('Delete');
  s = await waitFor(st, (v) => v.rows === '34');
  check(s.sets === 'שקט:34' && s.lib === '123456' && s.cur === 2, `Delete takes a song out of the Set only (${s.sets}, library ${s.lib})`);
  undo();
  s = await waitFor(st, (v) => v.rows === '324');
  check(s.rows === '324', `and ⌘Z puts it back in its place (${s.rows})`);

  // the name
  await click(`document.querySelector('.nx-rename')`);
  await waitFor(st, (v) => v.typing === 'שקט');
  await web.insertText('Friday'); await enter();
  s = await waitFor(st, (v) => v.title === 'Friday');
  await click(`document.querySelector('.nx-rename')`); await web.insertText('No'); await key('Escape');
  const kept = await waitFor(st, (v) => v.typing === null);
  check(s.sets === 'Friday:324' && kept.sets === s.sets && kept.page === 'set', `a click on the name changes it, and Escape leaves it alone (${s.sets}, then ${kept.sets})`);

  // sorted for a look, the Set keeps its order
  await click(`document.querySelector('[data-sort=title]')`);
  s = await waitFor(st, (v) => v.rows === '234');
  check(s.rows === '234' && s.sets === 'Friday:324', `sorting its page leaves the Set as it is (${s.rows}, ${s.sets})`);
  await click(`document.querySelector('[data-sort=title]')`); await click(`document.querySelector('[data-sort=title]')`);
  await waitFor(st, (v) => v.rows === '324');

  // a song that leaves the library is not shown, and is there again when it returns
  await act('removeFromLibrary', at(2));
  s = await waitFor(st, (v) => v.rows === '34');
  await act('moveInSet', `window.__sonusTest.getSets()[0].id`, at(4), at(3).slice(1, -1));
  const moved = await waitFor(st, (v) => v.rows === '43');
  check(s.rows === '34' && moved.sets === 'Friday:432', `a song removed from the library stays in the Set's file, unseen (${s.rows}, ${moved.sets})`);
  undo(); await waitFor(st, (v) => v.rows === '34');
  undo();
  s = await waitFor(st, (v) => v.rows === '324');
  check(s.rows === '324', `and is back in its place with the song (${s.rows})`);

  // by mouse: moved in the page, and dropped on its name in the sidebar
  await sleep(300);
  await carry(row(4), row(3), -25);
  s = await waitFor(st, (v) => v.rows === '432');
  check(s.sets === 'Friday:432', `songs are carried to a new place in the page (${s.sets})`);
  await click(place('Songs')); await waitFor(st, (v) => v.rows === '123456'); await sleep(500);
  await carry(row(6), place('Friday'));
  s = await waitFor(st, (v) => v.sets === 'Friday:4326');
  await sleep(200);
  await carry(row(6), place('Friday'));
  const again = await waitFor(st, (v) => /already/.test(v.toast ?? ''));
  check(s.sets === 'Friday:4326' && again.sets === s.sets && /already/.test(again.toast ?? ''), `a song dropped on a Set joins it once, and is told so the second time (${again.sets}, "${again.toast}")`);
  await carry(row(5), place('New Set'));
  s = await waitFor(st, (v) => v.sets.includes(' '));
  check(s.sets === 'Friday:4326 Untitled:5' && s.page === 'songs', `and on New Set makes one (${s.sets})`);

  // Keep as Set: the song playing and all that Up next shows, called after the list they came from
  await click(place('Friday')); await waitFor(st, (v) => v.rows === '4326'); await sleep(450);
  await click(button('.nx-acts', 'Play'));
  await waitFor(st, (v) => v.cur === 4 && v.next === '326');
  await exec(`document.querySelector('audio').loop = true; 0`);
  await act('playNext', at(1));
  await click(`document.querySelector('.nx-bar .nx-b--upnext')`);
  await waitFor(`document.querySelectorAll('.nx-up .nx-row').length`, (v) => v === 4);
  await sleep(500);
  await exec(`document.querySelector('.nx-up > header > .nx-button').click(); 0`);
  const flying = await waitFor(`document.querySelectorAll('.nx-gather').length`, (v) => v > 0, { timeout: 500 });
  s = await waitFor(st, (v) => v.sets.includes('Friday 2'));
  const landed = await waitFor(`document.querySelectorAll('.nx-gather').length`, (v) => v === 0);
  check(s.sets === 'Friday:4326 Untitled:5 Friday 2:41326', `Keep as Set keeps the song playing and what comes next (${s.sets})`);
  check(flying > 0 && flying <= 5 && landed === 0, `its covers fly to it, five at most, and are gone after (${flying}, then ${landed})`);
  await click(`document.querySelector('.nx-bar .nx-b--upnext')`);

  // deleted from its page's menu: the page gives way, and Undo on the message brings it back
  await click(`document.querySelector('.nx-acts .nx-b--more')`);
  await waitFor(`!!document.querySelector('.nx-menu')`, (v) => v);
  await exec(`${button('.nx-menu', 'Delete Set')}.click(); 0`);
  s = await waitFor(st, (v) => v.page === 'songs');
  await exec(`${button('.nx-toast', 'Undo')}?.click(); 0`);
  const back = await waitFor(st, (v) => v.page === 'set');
  check(!/Friday:/.test(s.sets) && s.lib === '123456' && back.sets === 'Friday:4326 Untitled:5 Friday 2:41326', `a Set deleted leaves the songs, and Undo brings it back (${s.sets}, then ${back.sets})`);

  // Favourites: the newest heart first
  for (const n of [5, 2, 6]) { await act('heart', at(n), 'true'); await sleep(5); }
  await click(place('Favourites'));
  s = await waitFor(st, (v) => v.page === 'favourites' && v.rows.length === 3);
  check(s.rows === '625' && s.here === 'Favourites', `Favourites has the newest heart first (${s.rows})`);
  await exec(`document.querySelector('.nx-list').focus(); 0`);
  await key('Down'); await key('Delete');
  s = await waitFor(st, (v) => v.rows === '25');
  check(s.rows === '25' && s.lib === '123456', `Delete there takes the heart, not the song (${s.rows}, library ${s.lib})`);

  // nothing runs off the page or onto something else, in any width, with a long name
  const long = 'A long name for a Set of songs that are for the evening';
  await act('renameSet', `window.__sonusTest.getSets()[0].id`, JSON.stringify(long));
  await exec(`window.__sonusTest.setView('set:' + window.__sonusTest.getSets()[0].id); 0`);
  await waitFor(st, (v) => v.page === 'set' && v.title === long);
  for (const [w, h] of [[1000, 640], [861, 520], [860, 640], [561, 640], [380, 640]]) {
    mainWindow.setContentSize(w, h);
    await waitFor(`innerWidth`, (v) => v === w, { timeout: 1500 });
    await sleep(400);
    const bad = await exec(`(() => { const of = (s) => [...document.querySelectorAll(s)].filter(e => e.checkVisibility()).map(e => [e.className || e.textContent, e.getBoundingClientRect()]); const all = [...of('.nx-stack'), ...of('.nx-what h1'), ...of('.nx-what p'), ...of('.nx-acts button'), ...of('.nx-page > header button')];
      const out = all.filter(([, r]) => r.left < 0 || r.right > innerWidth + 0.5).map(([n]) => n + ' outside'); for (let i = 0; i < all.length; i++) for (let k = i + 1; k < all.length; k++) { const a = all[i][1], b = all[k][1]; if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3) out.push(all[i][0] + ' on ' + all[k][0]); } return out; })()`);
    check(bad.length === 0, `a Set's page fits at ${w}x${h} (${bad.join(', ')})`);
  }
  mainWindow.setContentSize(1200, 760);

  // on disk, and there again when the page is loaded anew
  const names = async () => JSON.parse(await fs.readFile(path.join(udir, 'sets.json'), 'utf8').catch(() => '{"sets":[]}')).sets.map((x) => `${x.name}:${x.songs.length}`).join();
  let disk = '';
  for (let i = 0; i < 40 && disk !== `${long}:4,Untitled:1,Friday 2:5`; i++) { await sleep(100); disk = await names(); }
  await sleep(600);
  web.reload();
  await waitFor(`window.__sonusTest?.look === 'new' && window.__sonusTest.getSets().length`, (v) => v === 3, { timeout: 15000 * SLOW }).catch(() => null);
  s = await waitFor(st, (v) => v.page === 'set' && !!v.rows);
  const songs = await exec(`document.querySelectorAll('.nx-page .nx-row').length`); // (their titles are the files' own now)
  check(disk === `${long}:4,Untitled:1,Friday 2:5` && songs === 4 && s.title === long, `Sets are in their file, and the next launch opens on the same one (${disk}; ${s.title}, ${songs})`);

  await exec(`document.querySelector('audio')?.pause(); for (const x of window.__sonusTest.getSets()) window.__sonusTest.act('deleteSet', x.id); window.__sonusTest.act('heart', window.__sonusTest.getFavourites().map(([p]) => p), false); window.__sonusTest.act('clearUpNext'); window.__sonusTest.setLibrary([]); 0`);
  menuItem('view-new-design').click();
  await waitFor(`window.__sonusTest?.look`, (v) => v !== 'new');
  for (const f of files) await fs.rm(f, { force: true });
}
