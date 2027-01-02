// Smoke section `listen` (smokeTest.mjs runs it): the new design's first page. The last list and what is
// left of it, and the shelf: its choices, a click on a cover, and its names under the covers.
import { app, Menu } from 'electron';
import path from 'path';
import { promises as fs } from 'fs';

export async function smokeListen({ mainWindow, fixture, check, waitFor, sleep, parse }) {
  const exec = (c) => mainWindow.webContents.executeJavaScript(c, true);
  const shots = process.env.SONUS_SMOKE_SHOTS;
  const shot = async (name) => { if (shots) { await sleep(900); await fs.writeFile(path.join(shots, `${name}.png`), (await mainWindow.webContents.capturePage()).toPNG()); } };
  const root = path.join(app.getPath('userData'), 'smoke-listen');
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });
  const MANY = 24, files = Array.from({ length: MANY }, (_, i) => path.join(root, `${i}.mp3`));
  for (const f of files) await fs.copyFile(fixture, f);
  const DAY = 86400000, YEARS = [1994, 2003, 2011, 2024];
  // Two songs an album; songs 0 to 7 were played long ago, 8 to 11 lately, the others never.
  const made = (await parse(files)).map((t, i) => ({ ...t, title: `Song ${i}`, artist: `Artist ${i >> 1}`, albumArtist: `Artist ${i >> 1}`, album: `Album ${i >> 1}`, year: String(YEARS[(i >> 1) % 4]), dateAdded: 1e12 + i * 1000, lastPlayed: i < 8 ? Date.now() - 500 * DAY : i < 12 ? Date.now() - 20 * DAY : null }));

  if (!await exec(`!!document.querySelector('.nx')`)) Menu.getApplicationMenu().getMenuItemById('view-new-design').click();
  await waitFor(`window.__sonusTest?.look`, (v) => v === 'new');
  mainWindow.setContentSize(1280, 800);
  await waitFor('innerWidth', (v) => v === 1280);
  await exec(`(() => { const songs = ${JSON.stringify(made)}; const c = document.createElement('canvas'); c.width = c.height = 200; const x = c.getContext('2d');
    for (const [i, t] of songs.entries()) { const h = (i >> 1) * 47; const g = x.createLinearGradient(0, 0, 200, 200); g.addColorStop(0, 'hsl(' + h + ' 70% 62%)'); g.addColorStop(1, 'hsl(' + (h + 50) + ' 65% 28%)'); x.fillStyle = g; x.fillRect(0, 0, 200, 200); x.fillStyle = 'hsl(' + (h + 180) + ' 80% 75%)'; x.beginPath(); x.arc(100, 100, 30 + (i >> 1) * 4, 0, 7); x.fill(); t.thumb = c.toDataURL('image/jpeg', .8); }
    window.__sonusTest.setLibrary(songs); window.__sonusTest.setView('listen'); return 0; })()`);
  await waitFor(`window.__sonusTest.getLibrary().length`, (v) => v === MANY);
  await exec(`window.__sonusTest.act('makeSet', 'Quiet hours', ${JSON.stringify(files.slice(4, 9))}); 0`);

  const page = `(() => { const l = document.querySelector('.nx-listen'); if (!l) return null; const t = [...l.querySelectorAll('[role=tab]')];
    const names = [...l.querySelectorAll('.nx-listen-names > div')].filter((e) => e.style.visibility === 'visible').map((e) => ({ words: e.innerText.replace(/\\n+/g, ', '), r: e.getBoundingClientRect() }));
    return { lead: l.querySelector('.nx-listen-lead').textContent, title: l.querySelector('h2').textContent, left: l.querySelector('h2 + p').textContent, buttons: [...l.querySelectorAll('.nx-listen-up button')].map((b) => b.textContent).join(), tabs: t.map((b) => b.textContent).join(), on: t.find((b) => b.ariaSelected === 'true')?.textContent,
      names: names.map((n) => n.words), at: names.map(({ r }) => [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]) }; })()`;
  // (a real click where it stands, seen by whatever is on top there)
  const click = async (x, y) => { for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) mainWindow.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...(type === 'mouseMove' ? null : { button: 'left', clickCount: 1 }) }); await sleep(60); };
  const press = async (text) => {
    const at = await exec(`(() => { const b = [...document.querySelectorAll('.nx-listen button, .nx-side button')].find((x) => x.textContent === ${JSON.stringify(text)}); if (!b) return null; const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return b.contains(document.elementFromPoint(x, y)) && getComputedStyle(b).webkitAppRegion === 'no-drag' ? [x, y] : null; })()`);
    check(!!at, `“${text}” can be pressed`);
    if (at) await click(...at);
  };
  const steady = async (good) => { let was = ''; return waitFor(page, (v) => { const s = JSON.stringify(v), same = s === was; was = s; return !!v && same && good(v); }, 8000); };

  const first = await steady((v) => v.names.length > 3 && v.tabs.includes('Your Sets'));
  check(first?.tabs === 'Added lately,Not heard in a year,Your Sets,Decades' && first.on === 'Added lately' && first.names[0].startsWith('Album '), `Listen has its shelf (${JSON.stringify(first)})`);
  check(await exec(`document.querySelector('.nx-place:nth-child(1)[aria-current]')?.textContent`) === 'Listen', 'and is first in the sidebar');
  const drawn = first?.names.length > 0;
  await shot('listen-1');

  // ── Not heard in a year: what is known to be old, and a click plays it from there ──
  await press('Not heard in a year');
  const old = await steady((v) => v.on === 'Not heard in a year' && v.names.length === 4);
  check(old?.names.every((n) => Number(n.match(/Song (\d+)/)?.[1]) < 8) && old.names.length === 4, `only songs played over a year ago, one of an album (${JSON.stringify(old?.names)})`);
  if (!drawn || !old) return;
  const overCover = (at) => [(at[0] + at[2]) / 2, at[1] - 50];
  await click(...overCover(old.at[1]));
  const playing = await steady((v) => v.lead === 'Playing now');
  const song = await exec(`document.querySelector('.nx-who b')?.textContent ?? document.querySelector('.nx-bar')?.innerText`);
  check(playing?.title === 'Not heard in a year' && /^3 songs left, /.test(playing.left) && song.includes(old.names[1].split(', ')[0]), `a click plays from there, and the page says so (${JSON.stringify(playing)}, ${song})`);
  await exec(`document.querySelector('audio').loop = true; 0`);

  // ── Left and picked up again ──
  await exec(`document.querySelector('audio').pause(); 0`);
  const left = await steady((v) => v.lead === 'Pick up where you left off');
  check(left?.title === 'Not heard in a year' && left.buttons === 'Play,Show the songs', `paused, it offers to go on (${JSON.stringify(left)})`);
  mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: 700, y: 40 });
  await shot('listen-2-left');
  const frames = () => exec(`Number(document.querySelector('.nx-stage').dataset.frames || 0)`);
  await waitFor(`(() => { const n = Number(document.querySelector('.nx-stage').dataset.frames || 0), now = performance.now(), w = window.__was; if (!w || w.n !== n) { window.__was = { n, at: now }; return false; } return now - w.at > 500; })()`, (v) => v === true, 9000);
  const n = await frames(), same = JSON.stringify(await exec(page));
  await sleep(1500);
  check(await frames() === n && JSON.stringify(await exec(page)) === same, 'and then nothing moves or changes by itself');
  await press('Play');
  check((await waitFor(`(() => { const a = document.querySelector('audio'); return !a.paused && a.currentTime > 0; })()`, (v) => v === true)) === true && (await steady((v) => v.lead === 'Playing now')).title === 'Not heard in a year', 'Play goes on with it');

  // ── Sets and decades open their pages, and back is the same shelf ──
  await press('Your Sets');
  const sets = await steady((v) => v.on === 'Your Sets' && v.names.length > 0);
  check(sets?.names.some((x) => x === 'Quiet hours, 5 songs'), `the Sets are on the shelf (${JSON.stringify(sets?.names)})`);
  await press('Decades');
  const tens = await steady((v) => v.on === 'Decades' && v.names.length === 4);
  check(tens?.names.join('; ') === '2020s, 6 songs; 2010s, 6 songs; 2000s, 6 songs; 1990s, 6 songs', `and the decades (${JSON.stringify(tens?.names)})`);
  mainWindow.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(overCover(tens.at[2])[0]), y: Math.round(overCover(tens.at[2])[1]) });
  await shot('listen-3-lit');
  await click(...overCover(tens.at[2]));
  check(await waitFor(`document.querySelector('.nx-one')?.getAttribute('aria-label')`, (v) => v === '2000s') === '2000s', 'a click on a decade opens it');
  await exec(`document.querySelector('.nx-page [aria-label=Back]').click(); 0`);
  check((await steady((v) => v.names.length === 4))?.on === 'Decades', 'and back is the shelf as it was');

  // ── Everything has its place at every size ──
  await press('Added lately');
  for (const [w, h] of [[1040, 700], [861, 600], [700, 640], [480, 700], [380, 460], [861, 430], [1280, 800]]) {
    mainWindow.setContentSize(w, h);
    await waitFor('innerWidth', (v) => v === w);
    await steady((v) => v.names.length > 1);
    // (the names follow the picture, which a slow machine draws a few times a second)
    const bad = await waitFor(`(() => { const out = [], box = (s) => document.querySelector(s)?.getBoundingClientRect(), over = (a, b) => a && b && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      const bar = box('.nx-bar'), tabs = box('.nx-listen-tabs'), up = box('.nx-listen-up'), names = [...document.querySelectorAll('.nx-listen-names > div')].filter((e) => e.style.visibility === 'visible').map((e) => e.getBoundingClientRect());
      const places = box('.nx-listen h1 .nx-drop'); if (over(up, places)) out.push('words on the menu of places'); if (up.top < 30) out.push('the words run off the top: ' + Math.round(up.top)); if (over(up, tabs)) out.push('words on the choices');
      for (const r of names) { if (over(r, bar)) out.push('a name on the bar'); if (names.some((x) => x !== r && over(x, r))) out.push('a name on another'); }
      for (const b of document.querySelectorAll('.nx-listen-up button')) { const r = b.getBoundingClientRect(); if (!r.width) continue; if (r.right > innerWidth || !b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) out.push(b.textContent + ' is covered'); } return [...new Set(out)]; })()`, (v) => !v.length, 5000);
    check(!bad.length, `at ${w}x${h} everything on Listen has its place (${bad.join(', ')})`);
    await shot(`listen-4-${w}`);
  }
  await exec(`(() => { const s = window.__sonusTest.getSets().find((x) => x.name === 'Quiet hours'); if (s) window.__sonusTest.act('deleteSet', s.id); document.querySelector('audio')?.pause(); window.__sonusTest.setView('songs'); return 0; })()`);
}
