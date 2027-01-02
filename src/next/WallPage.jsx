import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { coverKey } from '../coverCache.js';
import Field from './ui/Field.jsx';
import { IconButton } from './ui/Button.jsx';
import { createWall } from './wall.js';
import { wallLayout } from './wallLayout.js';
import { WALL_SORTS, rulerMarks } from './albums.js';

const many = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'song' : 'songs'}`;
const PANES = '.nx-side, .nx-wallbar, .nx-bar, .nx-right'; // the glass that stands over the covers
const TOP = 76, BOTTOM = 108;  // the height the two bars take
const LIGHT_MS = 180, DARK_MS = 900; // pointing at a cover lights the room with it; leaving gives the song's light back

// The line above the wall: where you are, and a way to go anywhere, by click, drag or keys.
function Ruler({ marks, railRef, onJump, onKey }) {
  const to = (e) => { const r = e.currentTarget.getBoundingClientRect(); onJump((e.clientX - r.left) / r.width); };
  return (
    <div ref={railRef} className="nx-ruler" role="slider" tabIndex={0} aria-label="Place on the wall" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}
      onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); to(e); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) to(e); }}
      onKeyDown={(e) => { const d = { ArrowRight: 1, ArrowLeft: -1, PageDown: 5, PageUp: -5, Home: -Infinity, End: Infinity }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); onKey(d); }}>
      {marks.map((m) => <span key={`${m.text}${m.at}`} style={{ left: `${m.at * 100}%` }}>{m.text}</span>)}
      <i aria-hidden="true" />
    </div>
  );
}

// The wall of covers (wall.js draws it, on the stage): this is its pointer, its keys and its words.
// `albums`: in order, after the search. `fly`: see useStage.
export default function WallPage({ apiRef, albums, query, onQuery, searchRef, sort, onSortMenu, onPlaces, size, left, stageRef, setLight, fly, current, at, onScroll, on }) {
  const wallRef = useRef(null), tagRef = useRef(null), railRef = useRef(null), roomRef = useRef(null);
  const [pointed, setPointed] = useState(-1);
  const [railWidth, setRailWidth] = useState(0);
  const latest = useRef({});
  latest.current = { albums, query, onScroll, on };
  const startAt = useRef(at);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    let was = null;
    const wall = createWall({
      at: startAt.current, calm: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, onPoint: setPointed,
      onMove: ({ rot, part, tile }) => {
        if (tile && tagRef.current) {
          const t = tagRef.current.style, w = Math.max(132, tile.s * 2 * Math.cos(tile.a) - 14);
          t.width = `${Math.round(w)}px`;
          t.transform = `translate(${Math.round(tile.x - w / 2)}px, ${Math.round(Math.min(tile.y + tile.s - 7, window.innerHeight - BOTTOM - 4))}px) translateY(-100%)`;
          t.visibility = 'visible';
        }
        if (rot === was) return;
        was = rot;
        if (railRef.current) { const p = Math.max(0, Math.min(1, part)); railRef.current.style.setProperty('--at', `${(p * 100).toFixed(2)}%`); railRef.current.setAttribute('aria-valuenow', Math.round(p * 100)); }
        if (!latest.current.query.trim() && latest.current.albums.length) latest.current.onScroll(wall.rot);
      },
    });
    wallRef.current = wall;
    stage.setPass(wall);
    return () => { wallRef.current = null; wall.close(); };
  }, [stageRef]);

  // The albums: a search or another order deals them again; an edited song only changes its cover.
  const order = `${sort.field} ${sort.dir}`, searching = !!query.trim();
  const shownRef = useRef(null);
  useLayoutEffect(() => {
    const wall = wallRef.current, was = shownRef.current;
    if (!wall) return;
    shownRef.current = { query, order, back: was?.back ?? null };
    const fresh = was && (was.query !== query || was.order !== order);
    if (was && !was.query.trim() && searching) shownRef.current.back = wall.rot;
    wall.setAlbums(albums, { deal: fresh });
    if (!fresh) return;
    if (!searching && was.query.trim() && was.back !== null && was.order === order) { wall.goTo(was.back); shownRef.current.back = null; } else wall.goTo(-1e9);
  }, [albums, query, order, searching]);

  const geometry = useMemo(() => wallLayout({ w: size.w, h: size.h, left, top: TOP, bottom: BOTTOM, count: albums.length }), [size, left, albums.length]);
  const long = geometry.last > geometry.first; // (too few covers to travel along: no line)
  // The room: the window without the sidebar and the bars, and where the glass is.
  const placed = useRef('');
  useLayoutEffect(() => {
    const panes = [...document.querySelectorAll(PANES)].map((el) => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight, r: 22 }));
    const right = document.querySelector('.nx-right') ? 300 : 0;
    const place = { w: size.w, h: size.h, left, right, top: TOP, bottom: BOTTOM }, key = JSON.stringify([place, panes]);
    if (key === placed.current) return;
    placed.current = key;
    wallRef.current?.setPlace(place, panes);
    setRailWidth(railRef.current?.offsetWidth ?? 0);
  }, [size, left, long]);
  const marks = useMemo(() => (railWidth ? rulerMarks(albums, sort, geometry, railWidth) : []), [albums, sort, geometry, railWidth]);

  const album = albums[pointed] ?? null;
  const lightOf = (a) => { const t = a.songs[0]; return { id: (a.thumb ?? null) === (t.thumb ?? null) ? coverKey(t.filePath, t.thumb ?? null) : `light ${a.id}`, thumb: a.thumb, name: a.light }; };
  useEffect(() => {
    const timer = setTimeout(() => setLight(album ? lightOf(album) : null), album ? LIGHT_MS : DARK_MS);
    return () => clearTimeout(timer);
  }, [album, setLight]);
  useEffect(() => () => setLight(null), [setLight]);

  const playing = useMemo(() => albums.find((a) => a.songs.some((t) => t.filePath === current))?.id ?? null, [albums, current]);
  useEffect(() => { wallRef.current?.setPlaying(playing); }, [playing]);

  const play = (a) => {
    const wall = wallRef.current, i = albums.indexOf(a);
    if (!wall || i < 0) return;
    fly(lightOf(a), () => { wall.hide(i); return wall.tile(i); }, () => on.play(a));
  };
  const pointOf = (i) => { const t = wallRef.current.tile(i); return { left: t.x, right: t.x, top: t.y - 8, bottom: t.y - 8 }; };
  apiRef.current = {
    play,
    showSong: (path) => { const i = albums.findIndex((a) => a.songs.some((t) => t.filePath === path)); if (i < 0) return false; roomRef.current?.focus({ preventScroll: true }); wallRef.current?.show(i); return true; },
  };

  useEffect(() => {
    const el = roomRef.current;
    const wheel = (e) => wallRef.current?.scroll((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode ? 30 : 1));
    el.addEventListener('wheel', wheel, { passive: true });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const onKeyDown = (e) => {
    const wall = wallRef.current;
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!wall || !albums.length) return;
    const i = wall.pointed;
    if (arrow && !e.metaKey && !e.altKey) wall.step(...arrow);
    else if (e.key === 'Home' || e.key === 'End') wall.show(e.key === 'Home' ? 0 : albums.length - 1);
    else if (e.key === 'PageDown' || e.key === 'PageUp') { const { columns } = wall.layout; wall.jump(wall.partOf(wall.rot + (e.key === 'PageDown' ? 1 : -1) * Math.min(columns, Math.max(1, 2 * wall.layout.reach)))); } else if (i < 0) return;
    else if ((e.key === 'Enter' && e.ctrlKey) || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) on.menu(albums[i], pointOf(i));
    else if (e.key === 'Enter') { if (e.metaKey) on.open(albums[i]); else play(albums[i]); } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <main className="nx-wall" aria-label="Wall">
      <div ref={roomRef} className="nx-wall-room" tabIndex={0} role="listbox" aria-label={`Covers, ${albums.length.toLocaleString('en-US')}`} aria-activedescendant={album ? 'nx-wall-at' : undefined}
        data-pointed={album ? pointed : undefined} onKeyDown={onKeyDown}
        onPointerMove={(e) => wallRef.current?.setPointer(e.clientX, e.clientY)}
        onPointerLeave={() => wallRef.current?.setPointer(null)}
        onPointerDown={(e) => { if (e.button || e.ctrlKey || e.target.closest('button')) return; e.currentTarget.setPointerCapture(e.pointerId); wallRef.current?.setPointer(e.clientX, e.clientY); wallRef.current?.press(e.clientX); }}
        onPointerUp={(e) => { const i = wallRef.current?.lift() ?? -1; if (i < 0 || !albums[i]) return; if (e.metaKey) on.open(albums[i]); else play(albums[i]); }}
        onPointerCancel={() => wallRef.current?.lift()}
        onContextMenu={(e) => { e.preventDefault(); const i = wallRef.current?.pointed ?? -1; if (albums[i]) on.menu(albums[i], { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }); }}>
        {album && <div id="nx-wall-at" role="option" aria-selected="true" aria-setsize={albums.length} aria-posinset={pointed + 1} className="nx-hidden-words"
          aria-label={[album.title, album.artist, album.single ? 'song' : `album, ${many(album.songs.length)}`, album.missing && 'files not found'].filter(Boolean).join(', ')} />}
        {album && (
          <div ref={tagRef} className="nx-tag" style={{ visibility: 'hidden' }}>
            <div><b dir="auto">{album.title}</b><span dir="auto">{album.artist}</span></div>
            <IconButton name="open" tabIndex={-1} label={album.songs.length > 1 ? `Show its ${many(album.songs.length)}` : 'Show in Songs'} onClick={() => on.open(album)} />
          </div>
        )}
      </div>
      <header className="nx-wallbar nx-glass">
        {onPlaces && <h1><button className="nx-drop" aria-haspopup="menu" onClick={(e) => onPlaces(e.currentTarget.getBoundingClientRect())}>Wall</button></h1>}
        <button className="nx-drop nx-drop--sort" aria-haspopup="menu" title="Sort" onClick={(e) => onSortMenu(e.currentTarget.getBoundingClientRect())}>{WALL_SORTS.find((s) => s.id === sort.field).label}</button>
        {long
          ? <Ruler marks={marks} railRef={railRef} onJump={(p) => wallRef.current?.jump(p)} onKey={(d) => { const w = wallRef.current; if (w) w.jump(w.partOf(w.rot + Math.max(-1e6, Math.min(1e6, d)))); }} />
          : <div ref={railRef} className="nx-ruler-none" />}
        <Field search label="Search" value={query} onChange={onQuery} inputRef={searchRef} onLeave={() => roomRef.current?.focus({ preventScroll: true })}
          onKeyDown={(e) => {
            if (!albums.length || (e.key !== 'ArrowDown' && (e.key !== 'Enter' || !query.trim()))) return;
            e.preventDefault();
            roomRef.current.focus({ preventScroll: true });
            if (e.key === 'Enter') play(albums[0]); else wallRef.current?.show(0);
          }} />
      </header>
      {!albums.length && <p className="nx-wall-none" role="status">{`Nothing matches “${query.trim()}”`}</p>}
    </main>
  );
}
