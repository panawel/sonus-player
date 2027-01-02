// Smoke section `small` (smokeTest.mjs runs it): the new design's small player, a window of its own
// (smallPlayer.mjs) while the music plays in the hidden main one. Driven like a person would: real
// clicks and keys in the small window, the app's own menu, and Finder's and the Dock's events.
import { app, screen, Menu } from 'electron';
import path from 'path';
import { promises as fs } from 'fs';
import NodeID3 from 'node-id3';
import { SMALL_MARGIN } from './windowModes.mjs';

export async function smokeSmall({ mainWindow, smallPlayer, getStripWindow, dockMenu, parseFilePaths, fixture, check, metrics, waitFor, sleep, SLOW }) {
  const execM = (c) => mainWindow.webContents.executeJavaScript(c, true);
  const menuItem = (id) => Menu.getApplicationMenu().getMenuItemById(id);
  const small = () => smallPlayer.window();
  const inSmall = (c) => small().webContents.executeJavaScript(c, true);
  const until = async (read, ok, timeout = 6000) => {
    const end = Date.now() + timeout * SLOW;
    for (;;) {
      let v;
      try { v = await read(); } catch (err) { v = { error: String(err) }; }
      if (ok(v) || Date.now() > end) return v;
      await sleep(60);
    }
  };
  const shown = () => ({ small: !!small() && !small().isDestroyed() && small().isVisible(), main: mainWindow.isVisible() });
  const songFile = async (n) => { const f = path.join(app.getPath('userData'), `smoke-small-${n}.mp3`); await fs.copyFile(fixture, f); return f; };

  const files = [await songFile(1), await songFile(2), await songFile(3)];
  const sung = ['[00:00.00]One', '[00:04.00]Two', '[00:09.00]Three', '[00:14.00]שורה ארבע'].join('\n');
  NodeID3.update({ unsynchronisedLyrics: { language: 'eng', text: sung } }, files[1]); // (song 2 has lyrics, with times)
  const parsed = (await parseFilePaths(files)).map((t, i) => ({ ...t, title: `Small ${i + 1}`, favourite: false }));
  mainWindow.setContentSize(1000, 700);
  if (!await execM(`!!document.querySelector('.nx')`)) menuItem('view-new-design').click();
  await waitFor(`window.__sonusTest?.look`, (v) => v === 'new');
  const label = await until(() => menuItem('file-mini').label, (v) => v === 'Small Player');
  check(label === 'Small Player', `File > Small Player is there in the new design (${label})`);
  if (await execM(`window.__sonusTest.getSession().isShuffle`)) menuItem('controls-shuffle').click();
  for (let i = 0; i < 3 && (await execM(`window.__sonusTest.getSession().repeatMode`)) !== 'one'; i++) { menuItem('controls-repeat').click(); await sleep(100); }
  await execM(`window.__sonusTest.setLibrary(${JSON.stringify(parsed)}); window.__sonusTest.setView('library'); 0`);
  await waitFor(`document.querySelectorAll('.nx-row').length`, (v) => v === 3);
  await execM(`document.querySelector('.nx-row').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
  const st = `(() => { const a = document.querySelector('audio'); return { cur: a ? Number((a.src.match(/smoke-small-(\\d)/) || [])[1]) : null, paused: !a || a.paused, t: a?.currentTime ?? 0, volume: a?.volume, stops: window.__smallStops, same: a === window.__smallAudio, canvas: document.querySelector('.nx-stage')?.width }; })()`;
  // (looped, so that a 20s song lasts; and every stop of it is counted)
  const listen = () => execM(`(() => { const a = document.querySelector('audio'); a.loop = true; window.__smallStops = 0; if (a !== window.__smallAudio) { window.__smallAudio = a; for (const ev of ['pause', 'emptied']) a.addEventListener(ev, () => { window.__smallStops++; }); } return 0; })()`);
  await waitFor(st, (v) => v.cur === 1 && !v.paused && v.t > 0.3);
  await listen();
  const m = SMALL_MARGIN; // the window is larger than what shows, by the room for its shadow

  // ── its button has room in both places, at every width (two parts of the app add buttons there)
  const crowded = `(() => { const row = document.querySelector('.nx-bar, .nx-buttons'), edge = row.getBoundingClientRect();
    const all = [...row.querySelectorAll('.nx-b, .nx-volume input, .nx-who')].map((e) => [e.getAttribute('aria-label') || e.className, e.getBoundingClientRect()]).filter(([, r]) => r.width);
    const bad = all.filter(([, r]) => r.left < edge.left - 12 || r.right > edge.right + 12).map(([n]) => n + ' sticks out');
    for (const [i, [n, a]] of all.entries()) for (const [o, b] of all.slice(i + 1)) if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) bad.push(n + ' on ' + o);
    return bad.join(', '); })()`;
  const tight = [];
  for (const screenName of ['now_playing', 'library']) {
    await execM(`window.__sonusTest.setView('${screenName}'); 0`);
    for (const width of [380, 430, 470, 640, 760, 850, 930, 1000, 1180, 1300]) {
      mainWindow.setContentSize(width, 700);
      await waitFor(`innerWidth + (document.querySelector('.nx-bar, .nx-buttons') ? 0 : 9999)`, (x) => x === width);
      const bad = await until(() => execM(crowded), (x) => x === '', 700);
      if (bad) tight.push(`${screenName} ${width}: ${bad}`);
    }
  }
  check(!tight.length, `the buttons beside it never overlap (${tight.join(' | ')})`);
  mainWindow.setContentSize(1000, 700);
  await waitFor('innerWidth', (x) => x === 1000);
  const before = mainWindow.getBounds();

  // ── opening, from the button in the player bar
  await execM(`document.querySelector('.nx-bar .nx-b--small').click(); 0`);
  let w = await until(shown, (v) => v.small && !v.main);
  check(w.small && !w.main, `the small player button opens it, and it is the only window (${JSON.stringify(w)})`);
  const view = `(() => { const q = (s) => document.querySelector(s), c = q('.sm-stage'); return { title: q('.sm h1')?.textContent, play: q('.sm [data-play]')?.getAttribute('aria-label'), at: Number(q('.sm .nx-seek input')?.value), line: q('.sm .nx-seek input')?.getAttribute('aria-label'), state: c?.dataset.state, frames: Number(c?.dataset.frames || 0), plain: !!q('.sm-plain'), w: innerWidth, h: innerHeight }; })()`;
  let v = await until(() => inSmall(view), (x) => x.title === 'Small 1' && x.at > 0.5);
  check(v.title === 'Small 1' && v.play === 'Pause' && v.at > 0.5 && v.w - 2 * m === 304 && v.h - 2 * m === 486, `it is a Card that shows the song and follows it (${JSON.stringify(v)})`);
  const drawn = !v.plain; // (false where there is no WebGL)

  // ── its buttons and keys
  const click = async (sel) => {
    const p = await inSmall(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) small().webContents.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 });
    await sleep(80);
  };
  const key = async (keyCode) => { for (const type of ['keyDown', 'keyUp']) small()?.webContents.sendInputEvent({ type, keyCode }); await sleep(60); };
  await click('.sm [data-play]');
  let s = await waitFor(st, (x) => x.paused);
  v = await until(() => inSmall(view), (x) => x.play === 'Play');
  check(s.paused && v.play === 'Play', `Pause pauses the song in the hidden window (${s.paused}, the button says ${v.play})`);
  if (drawn) {
    v = await until(() => inSmall(view), (x) => x.state === 'still', 12000);
    const f = v.frames;
    await sleep(600);
    v = await inSmall(view);
    check(v.state === 'still' && v.frames === f, `paused, its picture is not drawn at all (${v.state}, ${v.frames - f} frames)`);
  }
  await key('Space');
  s = await waitFor(st, (x) => !x.paused);
  check(!s.paused, 'Space right after a click plays again');
  await execM(`document.querySelector('audio').currentTime = 2; 0`);
  await until(() => inSmall(view), (x) => x.at >= 2 && x.at < 4);
  await key('Right');
  s = await waitFor(st, (x) => x.t >= 6.5);
  check(s.t >= 6.5 && s.t < 10, `→ moves 5 seconds on (${s.t.toFixed(1)}s, from about 2)`);
  const loud = (await execM(st)).volume; // (an earlier section may have changed it)
  await key('Down');
  s = await waitFor(st, (x) => x.volume < loud - 0.01);
  v = await inSmall(view);
  check(Math.abs(s.volume - (loud - 0.05)) < 0.001 && v.line === 'Volume', `↓ turns the sound down a little and shows its line (${loud} to ${s.volume}, ${v.line})`);
  v = await until(() => inSmall(view), (x) => x.line !== 'Volume', 7000);
  check(v.line === 'Place in the song', `which then gives the song's line its place back (${v.line})`);
  await key('Up');

  // ── the right-click menu (the Mac's own: its items are pressed here, not on screen)
  const items = smallPlayer.menu().items;
  const labels = items.map((i) => i.label).filter(Boolean);
  check(['Shuffle', 'Add to Favourites', 'Keep on Top', 'Full Window', 'Hide Player'].every((l) => labels.includes(l)), `the right-click menu has its items (${labels.join(', ')})`);
  const heartItem = () => smallPlayer.menu().items.map((i) => i.label).find((l) => /Favourites/.test(l ?? ''));
  const h0 = await execM(`window.__sonusTest.getFavourites().length`);
  items.find((i) => i.label === 'Add to Favourites').click();
  const marked = await until(heartItem, (l) => l === 'Remove from Favourites');
  const hearts = await execM(`window.__sonusTest.getFavourites().length`);
  check(marked === 'Remove from Favourites' && hearts === h0 + 1, `Add to Favourites marks the song that plays, and the menu then offers to remove it ("${marked}", ${hearts})`);
  smallPlayer.menu().items.find((i) => i.label === marked)?.click();
  check(await until(heartItem, (l) => l === 'Add to Favourites') === 'Add to Favourites', 'and it can be taken off again');
  check(small().isAlwaysOnTop(), 'it starts on top of other windows');
  smallPlayer.setOnTop(false);
  check(!small().isAlwaysOnTop(), 'and Keep on Top turns that off');

  // ── its place: whole on the screen, and remembered
  const area = screen.getDisplayMatching(small().getBounds()).workArea;
  small().setPosition(area.x - 90 - m, area.y + 60 - m);
  await sleep(100);
  smallPlayer.settle();
  await until(() => small().getBounds(), (b) => b.x + m === area.x);
  const put = small().getBounds();
  check(put.x + m === area.x && put.y + m === area.y + 60, `let go of half off the screen, it comes back whole (${put.x},${put.y})`);

  // ── its picture keeps its pace, whatever clock the display's frames are stamped with (on a Mac this
  // window's were ahead of performance.now(), and it was drawn 12 times a second instead of 30)
  if (drawn) {
    await inSmall(`(() => { const raf = window.requestAnimationFrame; window.requestAnimationFrame = (f) => raf((t) => f(t + 50)); return 0; })()`);
    await until(() => inSmall(view), (x) => x.state === 'flowing');
    const f0 = (await inSmall(view)).frames, at = Date.now();
    await sleep(2000);
    const fps = ((await inSmall(view)).frames - f0) / ((Date.now() - at) / 1000);
    metrics.smallFps = Math.round(fps * 10) / 10;
    check(fps > 17 && fps <= 32, `while a song plays its picture is drawn about 30 times a second (${fps.toFixed(1)})`);
  }

  // ── sizes and looks, from the right-click menu: one window, in the same corner, and the music goes on
  const pick = (name) => smallPlayer.menu().items.find((i) => i.label === name)?.click();
  const shape = `(() => { const sm = document.querySelector('.sm'), box = sm.getBoundingClientRect(), d = document.querySelector('.sm-stage').dataset;
    const out = [...sm.querySelectorAll('h1, p, .nx-seek, button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom); }).length;
    return { size: sm.dataset.size, look: sm.dataset.look, w: box.width, h: box.height, out, lights: !!sm.querySelector('.sm-lights'), turned: Number(d.turned), state: d.state }; })()`;
  const inPlace = async (size, look, [w1, h1]) => {
    const v1 = await until(() => inSmall(shape), (x) => x.size === size && x.look === look && x.w === w1 && x.h === h1 && small().getOpacity() === 1);
    const b = small().getBounds(), only = shown();
    check(v1.size === size && v1.look === look && v1.w === w1 && v1.h === h1 && !v1.out && v1.lights === (size !== 'compact') && small().getOpacity() === 1 && b.x === put.x && b.y === put.y && only.small && !only.main,
      `${size}, ${look}: in its own size, all of it inside, and in the same corner (${JSON.stringify({ ...v1, x: b.x, y: b.y, opacity: small().getOpacity(), ...only })})`);
  };
  const s0 = await execM(st);
  pick('Square');
  await inPlace('square', 'full', [320, 320]);
  for (const [name, id] of [['Half Cover', 'half'], ['Framed', 'framed'], ['Minimal', 'minimal'], ['Vinyl', 'vinyl']]) { pick(name); await inPlace('square', id, [320, 320]); }
  if (drawn) {
    await until(() => inSmall(shape), (x) => x.state === 'flowing');
    const r0 = (await inSmall(shape)).turned;
    const r1 = (await until(() => inSmall(shape), (x) => x.turned !== r0)).turned;
    await key(' ');
    await until(() => inSmall(shape), (x) => x.state === 'still');
    const r2 = (await inSmall(shape)).turned;
    await sleep(400);
    const r3 = (await inSmall(shape)).turned;
    check(r1 !== r0 && r3 === r2, `the record turns while the song plays, and only then (${r0}, ${r1}; paused ${r2}, ${r3})`);
    await key(' ');
    await waitFor(st, (x) => !x.paused);
  }
  pick('Compact');
  await inPlace('compact', 'full', [400, 156]);
  const looks = smallPlayer.menu().items.map((i) => i.label);
  check(!looks.includes('Framed') && looks.includes('Vinyl') && looks.includes('Dock'), `Compact's menu has only its own looks (${looks.filter(Boolean).join(', ')})`);
  pick('Square'); pick('Card'); pick('Square'); // (three at once: the last one counts)
  await inPlace('square', 'vinyl', [320, 320]); // each size remembers its look
  await smallPlayer.close(); await smallPlayer.open();
  await inPlace('square', 'vinyl', [320, 320]); // and so does the player, when it opens again
  pick('Card');
  await inPlace('card', 'full', [304, 486]);
  const s1 = await execM(st);
  check(s1.same && s1.stops - s0.stops <= 1 && !s1.paused, `and the music went on through all of it (${s0.stops} stops before, ${s1.stops} after, one is the pause above)`);

  // ── lyrics: inside the Card and the Square; Compact's button opens the Card with them
  const words = `(() => { const q = (x) => document.querySelector(x), b = q('.sm .nx-b--lyrics'), l = q('.sm .nx-lyrics')?.getBoundingClientRect(), title = q('.sm h1').getBoundingClientRect(), line = q('.sm .nx-seek').getBoundingClientRect();
    return { size: q('.sm').dataset.size, title: q('.sm h1').textContent, off: b.disabled, on: b.getAttribute('aria-pressed'), lit: q('.sm .lyrics-spot-line[data-spot=lit]')?.textContent ?? null, fits: !!l && l.top >= title.bottom && l.bottom <= line.top && l.height > 90 }; })()`;
  v = await inSmall(words);
  check(v.off && v.on === 'false', `a song without lyrics has its button off (${JSON.stringify(v)})`);
  await click('.sm .nx-b--next');
  await until(() => inSmall(words), (x) => x.title === 'Small 2' && !x.off);
  pick('Compact');
  await until(() => inSmall(shape), (x) => x.size === 'compact' && x.w === 400 && small().getOpacity() === 1);
  await click('.sm .nx-b--lyrics');
  await until(() => inSmall(shape), (x) => x.size === 'card' && x.h === 486 && small().getOpacity() === 1);
  v = await until(() => inSmall(words), (x) => x.fits && x.lit);
  check(v.size === 'card' && v.fits && v.on === 'true' && v.lit, `from Compact the lyrics button opens the Card with its lyrics, between the title and the song's line (${JSON.stringify(v)})`);
  await execM(`document.querySelector('audio').currentTime = 5; 0`);
  v = await until(() => inSmall(words), (x) => x.lit === 'Two');
  check(v.lit === 'Two', `the line being sung is lit (${v.lit}, at about 5s)`);
  await inSmall(`[...document.querySelectorAll('.sm .lyrics-spot-line')].find((e) => e.textContent === 'Three').click()`);
  s = await waitFor(st, (x) => x.t >= 8.9);
  check(s.t >= 8.9 && s.t < 13, `a click on a line goes there (${s.t.toFixed(1)}s, the line is at 9)`);
  pick('Square');
  await until(() => inSmall(shape), (x) => x.size === 'square' && x.h === 320 && small().getOpacity() === 1);
  v = await until(() => inSmall(words), (x) => x.fits);
  check(v.size === 'square' && v.fits, `they stay on in the Square (${JSON.stringify(v)})`);
  await smallPlayer.close(); await smallPlayer.open();
  v = await until(() => inSmall(words), (x) => x.fits);
  check(v.fits, 'and when the player opens again');
  await click('.sm .nx-b--lyrics');
  v = await until(() => inSmall(words), (x) => x.on === 'false' && !x.fits);
  check(v.on === 'false' && !v.fits && smallPlayer.menu().items.find((i) => i.label === 'Lyrics')?.checked === false, `pressed again they go (${JSON.stringify(v)})`);
  pick('Card');
  await until(() => inSmall(shape), (x) => x.size === 'card' && x.h === 486 && small().getOpacity() === 1);

  // ── hidden is not closed: its own red button, then Cmd+W (on a Mac, what the menu really sends)
  await inSmall(`document.querySelector('[aria-label="Hide the player"]').click()`);
  w = await until(shown, (x) => !x.small);
  check(!w.small && !w.main && !!small(), `its red button only hides it (${JSON.stringify(w)}, still open ${!!small()})`);
  smallPlayer.reveal();
  await until(shown, (x) => x.small);
  if (process.platform === 'darwin') {
    app.focus({ steal: true });
    small().focus();
    await until(() => small().isFocused(), (x) => x);
    Menu.sendActionToFirstResponder('performClose:');
  } else small().close();
  w = await until(shown, (x) => !x.small);
  await sleep(300);
  s = await execM(st);
  check(!w.small && !w.main && !!small() && !s.paused, `Cmd+W hides it and the music goes on (${JSON.stringify(w)}, paused ${s.paused})`);
  app.emit('activate');
  w = await until(shown, (x) => x.small);
  check(w.small && !w.main, `a click on Sonus in the Dock shows it again (${JSON.stringify(w)})`);

  // ── a song opened from Finder plays there; the full window stays away
  const opened = await songFile(9);
  app.emit('open-file', { preventDefault() {} }, opened);
  s = await waitFor(st, (x) => x.cur === 9 && !x.paused);
  w = shown();
  check(s.cur === 9 && w.small && !w.main, `a song opened from Finder plays in the small player (song ${s.cur}, ${JSON.stringify(w)})`);

  // ── and back, twenty times, without the music ever stopping
  await listen();
  await sleep(2200); // (long enough for the hidden window to have given its picture's memory back)
  const rested = (await execM(st)).canvas;
  await key('Escape');
  w = await until(shown, (x) => x.main && !x.small);
  const after = mainWindow.getBounds();
  s = await waitFor(st, (x) => x.canvas > 100);
  check(w.main && !small() && JSON.stringify(after) === JSON.stringify(before), `Escape brings back the full window as it was (${JSON.stringify(after)}, was ${JSON.stringify(before)})`);
  check(rested === 1 && s.canvas > 100, `whose picture took no memory meanwhile, and is there again (${rested}px, then ${s.canvas}px wide)`);
  let wrong = 0;
  const a0 = await execM(st);
  const from = Date.now();
  for (let i = 0; i < 20; i++) {
    await smallPlayer.open();
    const on = shown();
    await smallPlayer.close();
    const off = shown();
    if (!on.small || on.main || off.small || !off.main) wrong++;
  }
  s = await execM(st);
  const wall = (Date.now() - from) / 1000;
  const late = Math.abs(((s.t - a0.t - wall) % 20 + 30) % 20 - 10); // (round a 20s song)
  metrics.smallSwitchMs = Math.round(wall * 1000 / 40);
  check(wrong === 0 && s.same && s.stops === 0 && !s.paused, `20 quick switches: one window each time, and the music never stops (${wrong} wrong, ${JSON.stringify(s)})`);
  check(late < 1.5, `and it played on in real time (${late.toFixed(2)}s off after ${wall.toFixed(1)}s)`);

  await smallPlayer.open();
  const again = small().getBounds();
  check(again.x === put.x && again.y === put.y && !small().isAlwaysOnTop(), `opened again it is where it was left, and Keep on Top is still off (${again.x},${again.y}, was ${put.x},${put.y}; on top ${small().isAlwaysOnTop()})`);
  smallPlayer.setOnTop(true);
  await smallPlayer.close();

  // ── the big window made very short turns into one, where it stood, and comes back as it was before
  for (const [w1, h1, size] of [[700, 300, 'compact'], [420, 380, 'square']]) {
    mainWindow.setBounds(before);
    await until(() => JSON.stringify(mainWindow.getBounds()), (x) => x === JSON.stringify(before));
    mainWindow.emit('will-resize', { preventDefault() {} }, before, {}); // (what macOS sends at the first move of an edge)
    mainWindow.setBounds({ ...before, width: w1, height: h1 });
    await until(() => mainWindow.getBounds().height, (x) => x === h1);
    mainWindow.emit('resized');
    w = await until(shown, (x) => x.small && !x.main);
    const v1 = await until(() => inSmall(shape), (x) => x.size === size);
    await smallPlayer.close();
    const back = await until(() => JSON.stringify(mainWindow.getBounds()), (x) => x === JSON.stringify(before));
    s = await execM(st);
    check(w.small && !w.main && v1.size === size && back === JSON.stringify(before) && !s.paused, `the big window let go of at ${w1}x${h1} becomes the ${size}, and returns at its size from before (${JSON.stringify({ ...w, size: v1.size, back, paused: s.paused })})`);
  }
  await smallPlayer.open();

  // ── the Dock player: from the small player's menu and back, without the big window ever showing
  let bigShown = 0;
  const big = () => { bigShown++; };
  mainWindow.on('show', big);
  const dock = () => getStripWindow();
  const inDock = (c) => dock().webContents.executeJavaScript(c, true);
  const dockOn = () => ({ dock: !!dock() && dock().isVisible(), small: !!small(), main: mainWindow.isVisible() });
  const face = `(() => { const q = (x) => document.querySelector(x), all = [...document.querySelectorAll('.dk h1, .dk p, .dk-line, .dk button')].map((e) => e.getBoundingClientRect()).filter((r) => r.width);
    return { title: q('.dk h1')?.textContent, play: q('.dk [data-play]')?.getAttribute('aria-label'), at: Number(q('.dk-line')?.value), color: getComputedStyle(q('.dk')).backgroundColor, out: all.filter((r) => r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight).map((r) => [r.left, r.top, r.right, r.bottom, innerWidth, innerHeight].map(Math.round).join(' ')).join(', ') }; })()`;
  await execM(`(() => { const a = document.querySelector('audio'); a.loop = true; a.currentTime = 2; return 0; })()`);
  pick('Dock');
  w = await until(dockOn, (x) => x.dock && !x.small);
  let d = await until(() => inDock(face), (x) => x.title && x.at > 0);
  check(w.dock && !w.small && !w.main && d.title && d.play === 'Pause' && d.color !== 'rgba(0, 0, 0, 0)' && !d.out, `Dock in the menu opens the Dock player in place of the small one, and it shows the song (${JSON.stringify({ ...w, ...d })})`);
  const dockKey = async (keyCode) => { for (const type of ['keyDown', 'keyUp']) dock().webContents.sendInputEvent({ type, keyCode }); await sleep(60); };
  await dockKey('Space');
  s = await waitFor(st, (x) => x.paused);
  d = await until(() => inDock(face), (x) => x.play === 'Play');
  check(s.paused && d.play === 'Play', `Space pauses it (${s.paused}, the button says ${d.play})`);
  await dockKey('Right');
  const t1 = (await waitFor(st, (x) => x.t > s.t + 4)).t;
  check(Math.abs(t1 - s.t - 5) < 0.6, `→ moves 5 seconds on (${s.t.toFixed(1)} to ${t1.toFixed(1)})`);
  await dockKey('Space');
  await waitFor(st, (x) => !x.paused);
  // (let go of somewhere else, it stays there)
  const spot = { x: area.x + 200, y: area.y + 150 };
  dock().setPosition(spot.x, spot.y);
  await until(() => dock().getBounds(), (b) => b.x === spot.x && b.y === spot.y);
  const size0 = dock().getBounds().height;
  await inDock(`(() => { window.electronAPI.dragWindow('start'); window.electronAPI.dragWindow('end'); return 0; })()`);
  await sleep(200);
  const free = dock().getBounds();
  check(free.x === spot.x && Math.abs(free.y + free.height / 2 - spot.y - size0 / 2) <= 1, `dropped away from the Dock it stays there (${JSON.stringify(free)}, put at ${spot.x},${spot.y})`);
  dock().close();
  w = await until(dockOn, (x) => !x.dock);
  check(!w.dock && !w.main && !!dock(), `Cmd+W hides it, and the big window stays away (${JSON.stringify(w)})`);
  app.emit('activate');
  w = await until(dockOn, (x) => x.dock);
  check(w.dock && !w.main, `a click on Sonus in the Dock shows it again (${JSON.stringify(w)})`);
  dockMenu().items.find((i) => i.label === 'Compact').click();
  w = await until(dockOn, (x) => x.small && !x.dock);
  const back1 = await until(() => inSmall(shape), (x) => x.size === 'compact');
  s = await execM(st);
  check(w.small && !w.dock && !w.main && back1.size === 'compact' && bigShown === 0 && !s.paused, `Compact in its menu goes back, the music goes on, and the big window never showed (${JSON.stringify({ ...w, size: back1.size, bigShown, paused: s.paused })})`);
  pick('Dock');
  await until(dockOn, (x) => x.dock && !x.small);
  const again2 = dock().getBounds();
  check(again2.x === free.x && again2.y === free.y, `the Dock player's place is remembered (${again2.x},${again2.y})`);
  await until(() => inDock(face), (x) => !!x.title);
  await dockKey('Escape');
  w = await until(dockOn, (x) => x.main && !x.dock);
  check(w.main && !w.dock && !w.small, `Escape brings back the full window (${JSON.stringify(w)})`);
  mainWindow.removeListener('show', big);
  await smallPlayer.open();
  // ── the old design has no such player: switching to it goes back to the full window
  menuItem('view-new-design').click();
  w = await until(shown, (x) => x.main && !x.small);
  const look = await waitFor(`!!document.querySelector('.app-container')`, (x) => x === true);
  check(w.main && !w.small && look === true, `switching to the old design goes back to the full window (${JSON.stringify(w)}, its screens are up: ${look})`);
}
