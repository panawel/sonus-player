// Smoke section `tags` (smokeTest.mjs runs it): the new design's Tag Editor, a window of its own.
// The online answers are made up in the page (its `fetch` is replaced): the real sites are never asked.
import { app, Menu, screen } from 'electron';
import path from 'path';
import { promises as fs } from 'fs';

const LINES = [[1000, 'First line'], [3000, 'Second line'], [5000, ''], [9000, 'שורה בעברית'], [12000, 'Last line']];
const code = (ms) => `[00:${(ms / 1000).toFixed(2).padStart(5, '0')}]`;
const LRC = LINES.map(([t, w]) => code(t) + w).join('\n');

export async function smokeTags({ mainWindow, openTagEditor, getTagEditorWindow, parseFilePaths, fixture, check, metrics, waitFor, sleep, SLOW }) {
  const execM = (c) => mainWindow.webContents.executeJavaScript(c, true);
  const menuItem = (id) => Menu.getApplicationMenu().getMenuItemById(id);
  const win = () => getTagEditorWindow();
  const inEd = (c) => win().webContents.executeJavaScript(c, true);
  const until = async (read, ok, timeout = 6000) => {
    const end = Date.now() + timeout * SLOW;
    for (;;) {
      let v;
      try { v = await read(); } catch (err) { v = { error: String(err) }; }
      if (ok(v) || Date.now() > end) return v;
      await sleep(60);
    }
  };
  const ed = (c, ok, timeout) => until(() => inEd(c), ok, timeout);
  // (a folder for pictures of every step, to look at: never needed for a pass)
  const shots = process.env.SONUS_SMOKE_SHOTS;
  const shot = async (name) => { if (shots) { await sleep(600); await fs.writeFile(path.join(shots, `${name}.png`), (await win().webContents.capturePage()).toPNG()); } };
  const button = (text) => `[...document.querySelectorAll('.te button')].findLast((b) => b.textContent.trim() === ${JSON.stringify(text)})`;
  const press = async (text) => check(await inEd(`(() => { const b = ${button(text)}; if (!b || b.disabled) return false; b.click(); return true; })()`), `the Tag Editor has a button "${text}" to press`);
  // Typed like a person does: React hears it only through the field's own setter.
  const type = (sel, value) => inEd(`(() => { const e = document.querySelector(${JSON.stringify(sel)}), p = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(p.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`);
  const idOf = (label) => inEd(`[...document.querySelectorAll('.nx-form label')].find((l) => l.firstChild.textContent === ${JSON.stringify(label)})?.htmlFor`);
  const fill = async (label, value) => type(`[id="${await idOf(label)}"]`, value);
  const valueOf = async (label) => inEd(`document.getElementById(${JSON.stringify(await idOf(label))})?.value`);
  const status = `document.querySelector('.te-form footer p span')?.textContent ?? document.querySelector('.te-form footer p')?.textContent`;
  const answer = (routes) => inEd(`(() => { window.__asked = []; window.fetch = async (url, o = {}) => { url = String(url); window.__asked.push(url); const hit = ${JSON.stringify(routes)}.find(([k]) => url.includes(k)); await new Promise((r) => setTimeout(r, 30)); if (o.signal?.aborted) throw new Error('stopped'); if (!hit) throw new Error('offline'); if (hit[2]) { const c = new OffscreenCanvas(60, 60); const x = c.getContext('2d'); x.fillStyle = '#3a7'; x.fillRect(0, 0, 60, 60); return new Response(await c.convertToBlob({ type: 'image/png' })); } return new Response(JSON.stringify(hit[1]), { status: hit[1] === null ? 404 : 200 }); }; return 0; })()`);

  const file = (n) => path.join(app.getPath('userData'), `smoke-tags-${n}`);
  const files = [file('one.mp3'), file('No Title Here.mp3')];
  for (const f of files) await fs.copyFile(fixture, f);
  await execM(`window.electronAPI.writeTag(${JSON.stringify(files[1])}, { title: '' })`);
  const tracks = await parseFilePaths(files);
  if (!await execM(`!!document.querySelector('.nx')`)) menuItem('view-new-design').click();
  await waitFor(`window.__sonusTest?.look`, (v) => v === 'new');
  await execM(`window.__sonusTest.setLibrary(${JSON.stringify(tracks)}); window.__sonusTest.setView('library'); 0`);
  await waitFor(`document.querySelectorAll('.nx-row').length`, (v) => v === 2);
  await sleep(300); // (main hears which look is on)

  // ── It opens whole, in the middle, and says what the file says ─────────────
  openTagEditor(tracks[0]);
  await until(() => win()?.isVisible(), (v) => v === true, 10000);
  const b = win().getBounds(), wa = screen.getDisplayMatching(b).workArea;
  check(JSON.stringify(win().getContentSize()) === '[1040,640]', `the new Tag Editor is 1040 x 640 (${win().getContentSize()})`);
  check(Math.abs(b.x + b.width / 2 - wa.x - wa.width / 2) <= 2 && Math.abs(b.y + b.height / 2 - wa.y - wa.height / 2) <= 2, `and opens in the middle (${JSON.stringify(b)})`);
  check(await valueOf('Title') === tracks[0].title, `the title is the song's (${await valueOf('Title')})`);
  check(await ed(status, (v) => v === 'Nothing changed yet') === 'Nothing changed yet', `a song just opened has no changes (${await inEd(status)})`);
  check(await inEd(`${button('Save')}.disabled`), 'there is nothing to save yet');
  await shot('1-details');
  const fits = await inEd(`(() => { const all = [...document.querySelectorAll('.te-form :is(.nx-form > div, .nx-button, nav button)')].map((e) => [e.textContent || e.parentElement.textContent, e.getBoundingClientRect()]), bad = [];
    for (const [i, [n, a]] of all.entries()) { if (a.right > innerWidth - 20 || a.bottom > innerHeight - 20) bad.push(n + ' sticks out'); for (const [m, c] of all.slice(i + 1)) if (Math.min(a.right, c.right) - Math.max(a.left, c.left) > 1 && Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top) > 1) bad.push(n + ' on ' + m); } return bad.join(', '); })()`);
  check(!fits, `nothing in the form overlaps or is cut off (${fits})`);

  // ── A changed line turns white, and only it is written ─────────────────────
  await fill('Genre', 'Chamber pop');
  check(await ed(status, (v) => v === 'Genre changed') === 'Genre changed', `what was changed is said (${await inEd(status)})`);
  check(await inEd(`document.querySelectorAll('.nx-form[data-changed]').length`) === 1, 'and only that line turns white');
  await shot('2-changed');
  const sent = [];
  const onSaved = (_e, channel, value) => { if (channel === 'tag-editor:saved') sent.push(value); };
  const realSend = mainWindow.webContents.send.bind(mainWindow.webContents);
  mainWindow.webContents.send = (...a) => { onSaved(null, ...a); return realSend(...a); };
  try {
    await press('Save');
    await until(() => sent.length, (v) => v === 1);
    check(JSON.stringify(Object.keys(sent[0] ?? {}).sort()) === '["filePath","genre","thumb"]', `a save sends only what was changed (${Object.keys(sent[0] ?? {})})`);
    check(await ed(status, (v) => v === 'Nothing changed yet') === 'Nothing changed yet', 'after the save nothing is changed any more');

    // ── A song without a title: the file's name is a hint, never its title ────
    openTagEditor(tracks[1]);
    const untitled = await ed(`(() => { const i = document.querySelector('.te-title input'); return [i?.value, i?.placeholder]; })()`, (v) => v[0] === '');
    check(JSON.stringify(untitled) === '["","smoke-tags-No Title Here"]', `a missing title is empty, with the file's name as a hint (${JSON.stringify(untitled)})`);
    await shot('3-untitled');
    await fill('Year', '1999');
    await ed(status, (v) => v === 'Year changed');

    // ── Changes are never lost without a question ─────────────────────────────
    openTagEditor(tracks[0]);
    check(/^Save your changes/.test(await ed(status, (v) => /^Save your/.test(v))), 'another song opened over unsaved changes asks first');
    await shot('4-ask');
    await press('Cancel');
    check(await valueOf('Year') === '1999', 'Cancel keeps the song and what was typed');
    win().close();
    check(/^Save your changes/.test(await ed(status, (v) => /^Save your/.test(v))) && !!win(), 'closing over unsaved changes asks first');
    await press('Save');
    await until(() => win(), (v) => !v);
    check(!win(), 'and Save closes it');
    const [after] = await parseFilePaths([files[1]]);
    const real = await execM(`window.electronAPI.readTags(${JSON.stringify(files[1])})`);
    check(String(after.year) === '1999' && real.fields.title === '', `the year was saved and the file's name was not saved as a title (${after.year}, "${real.fields.title}")`);
  } finally { mainWindow.webContents.send = realSend; }

  // ── Search online: beside the form, taken piece by piece ───────────────────
  openTagEditor(tracks[0]);
  await until(() => win()?.isVisible(), (v) => v === true, 10000);
  const itunes = { trackName: 'Found Title', artistName: tracks[0].artist, collectionName: 'Found Album', releaseDate: '2003-05-05', primaryGenreName: 'Pop', trackNumber: 4, trackCount: 12, discNumber: 1, discCount: 1, artworkUrl100: 'data:image/png;base64,AAAA#100x100bb' };
  await answer([['itunes.apple.com', { results: [itunes, { ...itunes, trackName: 'Another Title' }] }], ['data:image', null, true]]);
  check(await inEd(`window.__asked.length`) === 0, 'nothing is asked online before a click');
  await press('Search online');
  const rows = await ed(`[...document.querySelectorAll('.te-compare label')].map((l) => l.dataset.key)`, (v) => v.length > 3);
  check(['title', 'album', 'trackNumber'].every((k) => rows.includes(k)) && !rows.includes('artist'), `old and new stand side by side, without what is the same (${rows})`);
  check(await inEd(`document.querySelectorAll('.te-results [role=option]').length`) === 2, 'every result is there to choose');
  check(await valueOf('Title') === tracks[0].title, 'and the form is as it was');
  await shot('5-search');
  await inEd(`document.querySelector('.te-compare label[data-key=title] input').click(); 0`);
  await sleep(100);
  await inEd(`document.querySelector('.te-find footer .nx-button--main').click(); 0`);
  await ed(`!document.querySelector('.te-find')`, (v) => v === true);
  check(await valueOf('Title') === tracks[0].title && await valueOf('Album') === 'Found Album' && await valueOf('Track') === '4', `what was left out is not taken, the rest is (${await valueOf('Title')}, ${await valueOf('Album')}, ${await valueOf('Track')})`);

  // ── Timed lyrics: found, moved, saved, and lit while the song plays ─────────
  await inEd(`document.querySelector('.te nav [data-page=lyrics]').click(); 0`);
  await ed(`!!document.querySelector('.te-lyrics textarea')`, (v) => v === true);
  await shot('6-lyrics-plain');
  await answer([['lrclib.net/api/get', { id: 1, trackName: tracks[0].title, artistName: tracks[0].artist, albumName: 'Found Album', duration: 20, syncedLyrics: LRC, plainLyrics: 'x' }]]);
  await press('Find timed lyrics');
  await ed(`document.querySelectorAll('.te-words[data-timed] p').length`, (v) => v === LINES.length);
  const asked = await inEd(`window.__asked`);
  check(asked.length === 1 && [...new URL(asked[0]).searchParams.keys()].sort().join() === 'artist_name,duration,track_name', `LRCLIB is sent the title, the artist and the length only (${asked})`);
  await shot('7-found');
  await press('Use these');
  check(await ed(`document.querySelectorAll('.te-lines > div').length`, (v) => v === LINES.length) === LINES.length, 'the lines stand beside their times');
  for (let i = 0; i < 3; i++) await press('Later');
  check(await ed(`document.querySelector('.te-tools span').textContent`, (v) => v === '0.3 s later') === '0.3 s later', 'Later moves them by a tenth of a second each time');
  await press('Save');
  await ed(status, (v) => v === 'Nothing changed yet');
  const times = await execM(`window.electronAPI.readTimedLyrics(${JSON.stringify(files[0])})`);
  check(JSON.stringify(times?.map((l) => [l.time, l.text])) === JSON.stringify(LINES.map(([t, w]) => [t + 300, w])), `the file has the lines with their moved times (${JSON.stringify(times)})`);

  // a word corrected: every time stays
  await type('.te-lines > div:nth-child(2) input', 'Second line, corrected');
  await ed(status, (v) => v === 'Lyrics changed');
  await press('Save');
  await ed(status, (v) => v === 'Nothing changed yet');
  const fixed = await execM(`window.electronAPI.readTimedLyrics(${JSON.stringify(files[0])})`);
  check(fixed?.[1].text === 'Second line, corrected' && fixed.map((l) => l.time).join() === times?.map((l) => l.time).join(), `a corrected word keeps every time (${JSON.stringify(fixed)})`);

  await inEd(`document.activeElement.blur(); document.querySelector('.te-tools .nx-b--play').click(); 0`);
  const playing = `(() => { const a = document.querySelector('audio'); return { one: !!a?.src.includes('smoke-tags-one'), paused: a?.paused, t: a?.currentTime }; })()`;
  const p1 = await until(() => execM(playing), (v) => v.one && !v.paused && v.t > 0.2);
  check(p1.one && !p1.paused, `its Play button plays this song in Sonus (${JSON.stringify(p1)})`);
  await execM(`document.querySelector('audio').loop = true; 0`);
  const lit = `[...document.querySelectorAll('.te-lines > div')].findIndex((d) => d.dataset.lit)`;
  check(await ed(lit, (v) => v === 0) === 0, `the line being sung is lit (${await inEd(lit)})`);
  await shot('8-lit');
  await ed(`document.querySelectorAll('.te-lines button').length`, (v) => v > 3);
  await inEd(`document.querySelector('.te-lines > div:nth-child(4) button').click(); 0`);
  check(await ed(lit, (v) => v === 3) === 3, 'a click on a time plays from there, and lights that line');
  const reports = `window.__reports ??= (() => { window.__n = 0; window.electronAPI.onEditorSong(() => window.__n++); return 1; })(), window.__n`;
  await inEd(reports);
  await inEd(`document.querySelector('.te nav [data-page=details]').click(); 0`);
  await sleep(600);
  const n1 = await inEd(reports);
  await sleep(900);
  check(await inEd(reports) === n1, 'away from the lyrics the main window tells it nothing any more');
  await execM(`document.querySelector('audio').pause(); 0`);

  // ── No answer, and a song that can't be written ─────────────────────────────
  await answer([]);
  await press('Search online');
  check(await ed(`document.querySelector('.te-wait p')?.textContent`, (v) => v === 'No answer') === 'No answer', 'without internet it says so');
  await shot('9-offline');
  win().webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  check(await ed(`!document.querySelector('.te-find')`, (v) => v === true), 'Escape closes the search');
  // ── White words read on the brightest cover there can be ────────────────────
  const white = await execM(`(() => { const c = document.createElement('canvas'); c.width = c.height = 200; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 200, 200); return c.toDataURL('image/png'); })()`);
  await execM(`window.electronAPI.writeTag(${JSON.stringify(files[1])}, { title: 'White', picture: ${JSON.stringify(white)} })`);
  const [bright] = await parseFilePaths([files[1]]);
  openTagEditor(bright);
  await ed(`document.querySelector('.te-title input')?.value === 'White' && !!document.querySelector('.te-sharp')?.complete`, (v) => v === true);
  await sleep(900);
  const picture = await win().webContents.capturePage({ x: 500, y: 545, width: 500, height: 14 }); // (between the form and its buttons)
  const px = picture.toBitmap();
  let top = 0;
  const linear = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  for (let i = 0; i < px.length; i += 4) top = Math.max(top, 0.0722 * linear(px[i]) + 0.7152 * linear(px[i + 1]) + 0.2126 * linear(px[i + 2]));
  const contrast = 1.05 / (top + 0.05);
  check(contrast >= 5.5, `white words on a white cover's light are at least 5.5 to 1 (${contrast.toFixed(2)})`);
  metrics.tagEditorContrast = Number(contrast.toFixed(2));
  await shot('11-white');
  openTagEditor({ ...tracks[0], filePath: file('other.m4a'), thumb: null });
  await ed(`document.querySelectorAll('.nx-form input:disabled').length`, (v) => v > 10);
  check(await inEd(`!${button('Save')} && document.querySelectorAll('.nx-form input:not(:disabled)').length === 0`), 'a song that cannot be changed can only be read');
  await shot('10-readonly');
  win().close();
  await until(() => win(), (v) => !v);
  check(!win(), 'without changes it closes at once');
}
