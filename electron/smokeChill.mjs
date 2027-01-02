// Smoke section `chill` (smokeTest.mjs runs it): the new design's buttons over the Chill scenes. The
// scenes themselves are the old design's too, and `chillend` / `chillswitch` cover them.
import { app, Menu } from 'electron';
import path from 'path';
import { promises as fs } from 'fs';

export async function smokeChill({ mainWindow, parseFilePaths, fixture, check, metrics, waitFor, sleep, SLOW }) {
  const wc = mainWindow.webContents;
  const exec = (c) => wc.executeJavaScript(c, true);
  const menuItem = (id) => Menu.getApplicationMenu().getMenuItemById(id);
  const shots = process.env.SONUS_SMOKE_SHOTS;
  const shot = async (name) => { if (shots) await fs.writeFile(path.join(shots, `${name}.png`), (await wc.capturePage()).toPNG()); };
  // A real press in the middle of an element, as from a mouse; the pointer then leaves it.
  const press = async (sel) => {
    const p = await exec(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; })()`);
    if (!p) { check(false, `there is a ${sel} to press`); return; }
    wc.sendInputEvent({ type: 'mouseMove', ...p });
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 });
    await sleep(60);
    wc.sendInputEvent({ type: 'mouseMove', x: 450, y: 200 });
  };
  const key = (keyCode) => { for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode }); };
  const size = async (w, h) => { mainWindow.setContentSize(w, h); await waitFor(`innerWidth + 'x' + innerHeight`, (v) => v === `${w}x${h}`); await sleep(150); };
  const state = `({ scene: document.querySelector('.chill-scene')?.dataset.scene ?? null, ready: document.querySelector('.chill-scene')?.dataset.chillState === 'ready', view: window.__sonusTest.getView(), now: !!document.querySelector('.nx-under') })`;
  const inChill = (id) => waitFor(state, (v) => v && v.scene && v.ready && v.now && (!id || v.scene === id), 12000);
  const outOfChill = () => waitFor(state, (v) => v && v.scene === null, 5000);
  const wake = async () => { wc.send('window:pointer-moved'); await waitFor(`getComputedStyle(document.querySelector('.nx-chill.nx-now')).opacity`, (v) => v === '1'); };

  const files = [1, 2].map((n) => path.join(app.getPath('userData'), `smoke-chill-${n}.mp3`));
  for (const f of files) await fs.copyFile(fixture, f);
  await exec(`window.electronAPI.writeTag(${JSON.stringify(files[0])}, { title: 'A Long Evening By The Window', artist: 'Nobody Real' })`);
  const tracks = await parseFilePaths(files);
  if (!await exec(`!!document.querySelector('.nx')`)) menuItem('view-new-design').click();
  await waitFor(`window.__sonusTest?.look`, (v) => v === 'new');
  await exec(`localStorage.setItem('sonus.chillScene', 'turntable'); window.__sonusTest.setLibrary(${JSON.stringify(tracks)}); window.__sonusTest.setView('library'); 0`);
  await size(1280, 800);
  await waitFor(`document.querySelectorAll('.nx-row').length`, (v) => v === 2);
  await exec(`document.querySelector('.nx-row').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); 0`);
  await waitFor(`(() => { const a = document.querySelector('audio'); if (a) a.loop = true; return !!a && !a.paused; })()`, (v) => v === true);
  await exec(`window.__sonusTest.setView('now'); 0`);
  await waitFor(`!!document.querySelector('[data-chill]')`, (v) => v === true);

  const stage = `(() => { const c = document.querySelector('.nx-stage'); return { frames: Number(c.dataset.frames), state: c.dataset.state, w: c.width }; })()`;

  // ── In, from the song's own screen; the picture behind stops ───────────────
  const gl = await exec(`!document.querySelector('.nx-plain')`); // (without a graphics card there is no moving picture)
  const before = gl && await waitFor(stage, (v) => v && v.w > 1 && v.frames > 0, 6000);
  check(!gl || before?.frames > 0, `the picture behind the song is drawn (${JSON.stringify(before)})`);
  await sleep(600); await shot('chill-0-song');
  check(await exec(`(() => { const b = document.querySelector('[data-chill]'), r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + 4, r.top + r.height / 2)) && getComputedStyle(b).webkitAppRegion === 'no-drag'; })()`), 'the Chill button in the corner can be pressed');
  await press('[data-chill]');
  const first = await inChill('turntable');
  check(first?.ready && first.view === 'now', `the song's Chill button opens the scene (${JSON.stringify(first)})`);
  check(await exec(`!document.querySelector('.chill-bar') && !!document.querySelector('.nx-under').inert && document.querySelectorAll('.nx-chill-scenes button').length === 3 && document.querySelector('.nx-chill-scenes [aria-pressed=true]').dataset.sceneId === 'turntable' && document.querySelector('.nx-chill h1').textContent === 'A Long Evening By The Window'`),
    'with the new buttons in place of the old bar, the song behind them out of reach, and three scenes to pick');
  const rest = await waitFor(stage, (v) => v && v.w === 1, 6000);
  await sleep(700);
  const later = await exec(stage);
  check(!gl || (rest?.w === 1 && later.frames === rest.frames), `under the scene the moving picture draws nothing and gives its memory back (${JSON.stringify([rest, later])})`);

  // ── Everything can be pressed, and nothing lies over anything else ─────────
  const fits = `(() => { const rect = (s) => document.querySelector(s).getBoundingClientRect(), now = rect('.nx-chill.nx-now'), pick = rect('.nx-chill-scenes'), leave = rect('.nx-chill.nx-corner'), strip = document.querySelector('.chill-drag-strip');
    const bad = [...document.querySelectorAll('.nx-chill button, .nx-chill input')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && !b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }).map((b) => b.ariaLabel || b.textContent);
    const over = [...document.querySelectorAll('.nx-chill.nx-now .nx-b')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.left < now.left - 12 || r.right > now.right + 12); }).length;
    return { bad, over, gap: Math.round(pick.left - now.right), inside: now.top > 42 && pick.right < innerWidth && pick.bottom < innerHeight && leave.right < innerWidth, after: !!(strip.compareDocumentPosition(document.querySelector('.nx-chill.nx-corner')) & 4), region: getComputedStyle(document.querySelector('.nx-chill.nx-corner button')).webkitAppRegion }; })()`;
  for (const [w, h] of [[1280, 800], [861, 560]]) {
    await size(w, h);
    await wake();
    const f = await exec(fits);
    check(!f.bad.length && !f.over && f.gap >= 16 && f.inside && f.after && f.region === 'no-drag', `at ${w}x${h} every Chill button is clear and can be pressed (${JSON.stringify(f)})`);
    await shot(`chill-${w}`);
  }

  // ── White words read on every scene ────────────────────────────────────────
  const linear = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const contrastBehind = async (sel) => {
    const r = await exec(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; })()`);
    const px = (await wc.capturePage(r)).toBitmap(), lights = [];
    for (let i = 0; i < px.length; i += 4) lights.push(0.0722 * linear(px[i]) + 0.7152 * linear(px[i + 1]) + 0.2126 * linear(px[i + 2]));
    lights.sort((a, b) => a - b);
    return 1.05 / (lights[Math.floor(lights.length * 0.98)] + 0.05); // (all but the brightest specks)
  };
  metrics.chillContrast = {};
  await size(1280, 800);
  for (const id of ['turntable', 'beach', 'room']) {
    await wake();
    if (id !== 'turntable') await press(`.nx-chill-scenes [data-scene-id=${id}]`);
    const up = await inChill(id);
    check(up?.scene === id && await exec(`localStorage.getItem('sonus.chillScene') === '${id}' && document.querySelector('.nx-chill-scenes [aria-pressed=true]').dataset.sceneId === '${id}'`), `its picture switches to the ${id} scene and it is remembered (${JSON.stringify(up)})`);
    // The living photos rest with the music, and get going with it.
    const photo = `(() => { const c = document.querySelector('.chill-living'); return { gl: c.dataset.gl, state: c.dataset.state, frames: Number(c.dataset.frames || 0), flash: document.querySelector('[data-chill-room-overlays]')?.dataset.flash ?? '0.00' }; })()`;
    if (id !== 'turntable' && (await waitFor(photo, (v) => v && v.gl !== 'pending', 9000)).gl === 'ok') {
      const going = await waitFor(photo, (v) => v.frames >= 10, 9000);
      await exec(`document.querySelector('audio').pause(); 0`);
      const rest = await waitFor(photo, (v) => v.state === 'still', 9000 * SLOW);
      await sleep(1200);
      const stillThere = await exec(photo);
      check(going.state === 'moving' && rest.state === 'still' && stillThere.frames === rest.frames && rest.flash === '0.00', `paused, the ${id} scene comes to rest and draws nothing (${JSON.stringify([going, rest, stillThere])})`);
      await exec(`document.querySelector('audio').play(); 0`);
      const again = await waitFor(photo, (v) => v.state === 'moving' && v.frames >= rest.frames + 10, 9000 * SLOW);
      check(again.state === 'moving' && again.frames >= rest.frames + 10, `and moves again with the music (${JSON.stringify(again)})`);
    }
    await wake();
    await shot(`chill-${id}`);
    await exec(`(() => { const s = document.createElement('style'); s.id = 'smoke-bare'; s.textContent = '.nx-chill.nx-now > * { opacity: 0 !important; animation: none !important }'; document.head.append(s); })()`);
    await exec(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))`);
    await sleep(250); await wc.capturePage(); // (the first picture can still be the one before)
    const at = { title: await contrastBehind('.nx-chill h1'), artist: await contrastBehind('.nx-chill p'), line: await contrastBehind('.nx-chill .nx-seek') };
    await exec(`document.getElementById('smoke-bare').remove()`);
    metrics.chillContrast[id] = Object.fromEntries(Object.entries(at).map(([k, v]) => [k, Number(v.toFixed(2))]));
    check(at.title >= 3 && at.artist >= 4.5 && at.line >= 4.5, `white words read on the ${id} scene (${JSON.stringify(metrics.chillContrast[id])})`);
  }

  // ── The menu comes first; then everything fades, and comes back ────────────
  await wake();
  await press('.nx-chill .nx-b--more');
  await waitFor(`!!document.querySelector('.nx-menu')`, (v) => v === true);
  check(await exec(`(() => { const r = document.querySelector('.nx-menu').getBoundingClientRect(); return !!document.elementFromPoint(r.left + 20, r.top + 20)?.closest('.nx-menu'); })()`), "the song's menu opens over the scene");
  key('Escape');
  await waitFor(`!document.querySelector('.nx-menu')`, (v) => v === true);
  await sleep(150);
  check((await exec(state)).scene === 'room', 'Escape closes the menu first and stays in Chill');
  const seen = `[...document.querySelectorAll('.nx-chill')].map((e) => [getComputedStyle(e).opacity, e.inert].join()).join(' ')`;
  const gone = await waitFor(seen, (v) => v === '0,true 0,true 0,true', 9000 * SLOW);
  check(gone === '0,true 0,true 0,true', `left alone while a song plays, every button fades (${gone})`);
  wc.send('window:pointer-moved');
  const back = await waitFor(seen, (v) => v === '1,false 1,false 1,false', 4000);
  check(back === '1,false 1,false 1,false', `and comes back when the pointer moves (${back})`);

  // ── Out: Escape, the button, another page, a smaller window ────────────────
  key('Escape');
  const left = await outOfChill();
  const drawn = await waitFor(stage, (v) => v && v.w > 1 && (!gl || v.frames > later.frames), 4000);
  check(left?.view === 'now' && drawn?.w > 1 && (!gl || drawn.frames > later.frames), `Escape leaves it for the song, and the picture moves again (${JSON.stringify([left, drawn])})`);
  await press('[data-chill]'); await inChill();
  await press('.nx-chill.nx-corner button');
  check((await outOfChill())?.scene === null, 'so does its button');
  await press('[data-chill]'); await inChill();
  await size(800, 700);
  const small = await outOfChill();
  await size(1280, 800);
  check(small?.scene === null && (await inChill())?.ready, 'a window too small for it hides it, and it is back in a larger one');
  await exec(`window.__sonusTest.setView('library'); 0`);
  await outOfChill();
  await exec(`window.__sonusTest.setView('now'); 0`);
  await sleep(300);
  check((await exec(state)).scene === null, 'going to another page leaves it for good');

  // ── File > Chill Mode, from a page in a small window ───────────────────────
  await exec(`window.__sonusTest.setView('library'); 0`);
  await size(700, 600);
  await waitFor(`1`, () => menuItem('file-chill').enabled, 3000);
  check(menuItem('file-chill').enabled, 'File > Chill Mode can be picked in the new design');
  menuItem('file-chill').click();
  const grown = await inChill();
  check(grown?.ready && grown.view === 'now' && await exec(`innerWidth`) > 1000, `and fills the screen, then opens the scene (${JSON.stringify(grown)}, ${await exec('innerWidth')} wide)`);
  menuItem('file-narrow').click();
  await outOfChill();
  await size(1280, 800);
  await sleep(300);
  check((await exec(state)).scene === null, 'a size picked from the File menu ends it');
  await exec(`window.__sonusTest.setView('library'); 0`);
}
