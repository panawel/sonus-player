import { useCallback, useEffect, useRef, useState } from 'react';
import '../ui/ui.css';
import './tags.css';
import { Button } from '../ui/Button.jsx';
import Menu from '../ui/Menu.jsx';
import Toast from '../ui/Toast.jsx';
import { colorsFromName } from '../coverImage.js';
import { isTyping } from './keys.js';
import { LABELS, canWrite, changesInWords, changesOf, extensionOf, fileName, savedForm, timedNow } from './form.js';
import { dataUrlOf } from './onlineSearch.js';
import Details from './Details.jsx';
import Lyrics from './Lyrics.jsx';
import FindDetails from './FindDetails.jsx';
import FindLyrics from './FindLyrics.jsx';

// The Tag Editor of the new design, the whole app of its window (main.jsx mounts it for ?editor=1).
// The song's cover melts into the form. What an online search finds is shown beside what is there and
// taken piece by piece; only Save writes the file, and only what was changed (form.js). Its window,
// and the player it checks lyrics with, are electron/tagEditorLink.mjs.
const api = window.electronAPI;
const SAVED_MS = 2500;
const IMAGES = 'image/jpeg, image/png';

const blank = { track: null };

export default function TagEditor() {
  // One song at a time, all of it in one place: the song, what its file says (`saved`) and the form.
  const [song, setSong] = useState(blank);
  const [page, setPage] = useState('details');
  const [finding, setFinding] = useState(null); // 'details' or 'lyrics': the page over the form
  const [ask, setAsk] = useState(null);         // what waits for an answer about unsaved changes: 'close', or the next song
  const [message, setMessage] = useState(null);
  const [saving, setSaving] = useState(false);
  const [menu, setMenu] = useState(null);
  const fileRef = useRef(null);
  const { track, saved, form, read, art, chosen } = song;

  const changes = form ? changesOf(saved, form) : {};
  const dirty = Object.keys(changes).length > 0;
  const writable = canWrite(track?.filePath) && !!read;
  const now = useRef({});
  now.current = { track, dirty, changes, form, saving, finding, read };

  // ── Which song ─────────────────────────────────────────────────────────────
  // (an answer that comes back after another song was opened is dropped: `openRef` is the newest)
  const openRef = useRef(null);
  // One of several, from Care: `rest` are the songs after it, `find` the search each one opens with.
  const search = (next, tags) => {
    if (next.rest) setPage(next.find ?? 'details');
    if (next.find && tags && canWrite(next.filePath)) setFinding(next.find);
  };
  const open = useCallback(async (next) => {
    openRef.current = next.filePath;
    setAsk(null); setFinding(null); setMenu(null); setMessage(null);
    const tags = await api.readTags(next.filePath);
    if (openRef.current !== next.filePath) return;
    const start = savedForm(next, tags);
    setSong({ track: next, saved: start, form: start, read: tags, art: next.thumb ?? null, chosen: null });
    search(next, tags);
    api.readArtwork(next.filePath).then((url) => setSong((s) => (s.track === next ? { ...s, art: url ?? s.art } : s)));
  }, []);
  useEffect(() => {
    document.title = 'Edit Tags';
    const offs = [
      api.onTagEditorLoad((next) => {
        const { track: t, dirty: d } = now.current;
        if (t && t.filePath === next.filePath) {
          setAsk(null);
          if (next.rest) { setSong((s) => ({ ...s, track: { ...s.track, rest: next.rest, find: next.find } })); search(next, now.current.read); }
          return;
        }
        if (t && d) setAsk(next); else open(next);
      }),
      api.onEditorAskClose(() => setAsk('close')),
      api.onSelectAll(() => { if (isTyping()) document.activeElement.select(); }),
    ];
    api.editorTell('ready');
    return () => offs.forEach((off) => off?.());
  }, [open]);
  useEffect(() => { api.editorTell('dirty', dirty); }, [dirty]);
  useEffect(() => { if (track) requestAnimationFrame(() => requestAnimationFrame(() => api.editorTell('shown'))); }, [track]);

  const edit = useCallback((part) => setSong((s) => ({ ...s, form: { ...s.form, ...(typeof part === 'function' ? part(s.form) : part) } })), []);
  const setFields = useCallback((some) => edit((f) => ({ fields: { ...f.fields, ...some } })), [edit]);

  // ── Saving ─────────────────────────────────────────────────────────────────
  const timer = useRef(0);
  const say = useCallback((text, ms = 5000) => {
    clearTimeout(timer.current);
    setMessage(text);
    timer.current = setTimeout(() => setMessage(null), ms);
  }, []);
  const save = useCallback(async () => {
    const { track: t, changes: c, form: f, dirty: d, saving: busy } = now.current;
    if (!d || busy) return !busy;
    setSaving(true);
    const result = await api.writeTag(t.filePath, c);
    setSaving(false);
    if (!result?.success) { say("This song couldn't be saved. It is as it was before."); return false; }
    // The file is read again: it has the last word on what it now says.
    const tags = await api.readTags(t.filePath);
    if (openRef.current !== t.filePath) return true;
    setSong((s) => {
      const start = savedForm(s.track, tags);
      const cover = f.picture === undefined ? s.art : f.picture;
      return { ...s, saved: start, read: tags, art: cover, form: s.form === f ? start : { ...s.form, picture: s.form.picture === f.picture ? undefined : s.form.picture } };
    });
    say('Saved', SAVED_MS);
    return true;
  }, [say]);
  const following = track?.rest?.length ? { ...track.rest[0], rest: track.rest.slice(1), find: track.find } : null;
  const saveAndGo = async () => { if (await save() && openRef.current === track.filePath) open(following); };
  // The answer about unsaved changes.
  const answer = async (keep) => {
    if (keep && !await save()) { setAsk(null); return; }
    if (ask === 'close') api.editorTell('close'); else open(ask);
  };

  // ── The cover ──────────────────────────────────────────────────────────────
  const cover = form?.picture === undefined ? art : form.picture;
  const takePicture = useCallback(async (file) => {
    if (!file || !IMAGES.includes(file.type)) { say('A cover can be a JPEG or a PNG picture'); return; }
    edit({ picture: await dataUrlOf(file) });
  }, [edit, say]);
  const paste = useCallback(async () => {
    const url = await api.readClipboardImage();
    if (url) edit({ picture: url }); else say('There is no picture to paste');
  }, [edit, say]);
  const coverMenu = [
    { label: 'Choose a picture…', onPick: () => fileRef.current.click() },
    { label: 'Paste a picture', onPick: paste },
    { label: 'Copy the cover', disabled: !cover, onPick: () => api.writeClipboardImage(cover) },
    form?.picture !== undefined && { label: 'Put the old cover back', onPick: () => edit({ picture: undefined }) },
    '-',
    { label: 'Remove the cover', danger: true, disabled: !cover, onPick: () => edit({ picture: art ? null : undefined }) },
  ];

  useEffect(() => {
    const onKeyDown = (e) => {
      const { finding: over, track: t } = now.current;
      if (!t || !e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key === 's') { e.preventDefault(); if (!over) save(); }
      // ⌘C and ⌘V are the cover's while no text has them.
      else if (!over && !isTyping() && !window.getSelection()?.toString() && canWrite(t.filePath) && (e.key === 'c' || e.key === 'v')) {
        e.preventDefault();
        if (e.key === 'v') paste(); else if (cover) api.writeClipboardImage(cover);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [save, paste, cover]);

  if (!track) return <div className="te nx-ui" />;

  const kind = extensionOf(track.filePath).toUpperCase();
  const about = [kind, track.bitrate && `${track.bitrate} kbps`].filter(Boolean).join(', ');
  const state = !read ? "Its file can't be found or read"
    : !writable ? `Sonus can't change ${kind} files yet`
      : dirty ? changesInWords(changes) : 'Nothing changed yet';
  const name = form.fields.title || fileName(track.filePath);
  const isNew = (...keys) => keys.some((k) => k in changes);
  const lyricsSong = { title: form.fields.title || fileName(track.filePath), artist: form.fields.artist, album: form.fields.album, duration: read?.duration ?? track.duration };

  return (
    <div className="te nx-ui" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (writable && !finding) takePicture(e.dataTransfer.files[0]); }}>
      <Backdrop cover={cover} name={name} />
      <main className="te-form" inert={!!finding || undefined}>
        <div className="te-cover">
          {writable && <Button aria-haspopup="menu" onClick={(e) => setMenu(e.currentTarget.getBoundingClientRect())}>{cover ? 'Change cover' : 'Add a cover'}</Button>}
          <Button onClick={() => api.revealInFolder(track.filePath)}>Show in Finder</Button>
          <input ref={fileRef} type="file" hidden accept={IMAGES} onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) takePicture(f); }} />
        </div>
        <section aria-label={name}>
          <nav role="tablist" aria-label="Pages" onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const to = page === 'details' ? 'lyrics' : 'details'; setPage(to); e.currentTarget.querySelector(`[data-page=${to}]`).focus(); } }}>
            {['details', 'lyrics'].map((p) => (
              <button key={p} role="tab" data-page={p} aria-selected={page === p} tabIndex={page === p ? 0 : -1} onClick={() => setPage(p)}>
                {p === 'details' ? 'Details' : LABELS.lyrics}
              </button>
            ))}
          </nav>
          <div className="te-page nx-page-in" key={page} role="tabpanel" aria-label={page === 'details' ? 'Details' : LABELS.lyrics}>
            {page === 'details'
              ? <Details fields={form.fields} setFields={setFields} isNew={isNew} disabled={!writable} untitled={fileName(track.filePath)} />
              : <Lyrics key={track.filePath} filePath={track.filePath} lyrics={form.lyrics} setLyrics={(l) => edit((f) => ({ lyrics: typeof l === 'function' ? l(f.lyrics) : l }))} isNew={isNew('lyrics')} disabled={!writable} onFind={() => setFinding('lyrics')} />}
          </div>
          <footer>
            {ask ? <>
              <p role="alert" dir="auto"><b>Save your changes to “{name}”?</b></p>
              <Button onClick={() => setAsk(null)}>Cancel</Button>
              <Button onClick={() => answer(false)}>Don’t save</Button>
              <Button kind="main" autoFocus disabled={saving} onClick={() => answer(true)}>Save</Button>
            </> : <>
              <p role="status">{about}<span>{state}</span></p>
              {following && <Button className="te-next" title={`${track.rest.length.toLocaleString('en-US')} more`} onClick={() => (dirty ? setAsk(following) : open(following))}>{dirty ? 'Skip' : 'Next song'}</Button>}
              {writable && page === 'details' && <Button onClick={() => setFinding('details')}>Search online</Button>}
              {writable && <Button kind="main" disabled={!dirty || saving} onClick={following ? saveAndGo : save}>{saving ? 'Saving…' : following ? 'Save and next' : 'Save'}</Button>}
            </>}
          </footer>
        </section>
      </main>
      {finding === 'details' && <FindDetails fields={form.fields} untitled={fileName(track.filePath)} cover={cover} onClose={() => setFinding(null)}
        onUse={({ fields, picture, result }) => { setSong((s) => (s.track !== track ? s : { ...s, chosen: result, form: { ...s.form, fields: { ...s.form.fields, ...fields }, ...(picture ? { picture } : {}) } })); setFinding(null); }} />}
      {finding === 'lyrics' && <FindLyrics song={lyricsSong} other={chosen} now={{ lines: timedNow(form.lyrics), text: form.lyrics.text }} onClose={() => setFinding(null)}
        onUse={(lyrics) => { edit({ lyrics }); setFinding(null); }} />}
      {menu && <Menu at={menu} items={coverMenu} onClose={() => setMenu(null)} />}
      {message && <Toast text={message} />}
    </div>
  );
}

// The cover, sharp on the left and melting into its own colours under the form. Still: nothing here
// draws again until the cover changes. A new one is shown once it is decoded.
function Backdrop({ cover, name }) {
  const [shown, setShown] = useState(cover);
  useEffect(() => {
    if (!cover) { setShown(null); return undefined; }
    let live = true;
    const img = new Image();
    img.src = cover;
    img.decode().catch(() => {}).then(() => { if (live) setShown(cover); });
    return () => { live = false; };
  }, [cover]);
  const bare = shown ? undefined : { background: colorsFromName(name) };
  return (
    <div className="te-back" aria-hidden="true" data-bare={!shown || undefined}>
      <div className="te-glow" style={bare}>{shown && <img src={shown} alt="" />}</div>
      {shown && <img className="te-sharp" src={shown} alt="" />}
    </div>
  );
}
