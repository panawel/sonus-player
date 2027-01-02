import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconButton } from './ui/Button.jsx';
import { createWall } from './wall.js';
import { lightOf, useLight } from './light.js';

const many = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'song' : 'songs'}`;
const PANES = '.nx-side, .nx-wallbar, .nx-bar, .nx-right'; // the glass that stands over the covers

// Covers on a curved wall (wall.js draws them, on the stage): their pointer, keys and words. The whole
// wall is one (WallPage.jsx), and so is the row of covers on an artist's page (SongPage.jsx).
// `place`: { w, h, left, right, top, bottom, row }, see wallLayout. `order`: changes when the albums are
// dealt anew. `opens`: a click opens the album and the small button plays it; otherwise the other way round.
// `fly`: see useStage. `onMove({ rot, part })`: after it has moved.
export default function CoverRoom({ apiRef, albums, query = '', order = '', label = 'Covers', place, opens = false, home = null, stageRef, setLight, fly, current, at = 0, onMove, onScroll, on, ...rest }) {
  const wallRef = useRef(null), tagRef = useRef(null), roomRef = useRef(null);
  const [pointed, setPointed] = useState(-1);
  const latest = useRef({});
  latest.current = { albums, query, onScroll, onMove, floor: place.h - place.bottom - 4 };
  const startAt = useRef(at);
  const inRow = useRef(false);
  inRow.current = !!place.row;

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    let was = null;
    const wall = createWall({
      at: startAt.current, calm: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, onPoint: setPointed,
      onMove: ({ rot, part, tile }) => {
        if (tile && tagRef.current) {
          const room = roomRef.current.getBoundingClientRect(); // (in a list it scrolls)
          const t = tagRef.current.style, w = Math.max(132, tile.s * 2 * Math.cos(tile.a) - 14);
          t.width = `${Math.round(w)}px`;
          t.transform = `translate(${Math.round(tile.x - w / 2 - room.left)}px, ${Math.round(Math.min(tile.y + tile.s - 7, latest.current.floor) - room.top)}px) translateY(-100%)`;
          t.visibility = 'visible';
        }
        if (rot === was) return;
        was = rot;
        latest.current.onMove?.({ rot, part });
        if (!latest.current.query.trim() && latest.current.albums.length) latest.current.onScroll?.(wall.rot);
      },
    });
    wallRef.current = wall;
    stage.setPass(wall);
    return () => { wallRef.current = null; wall.close(); };
  }, [stageRef]);

  // The albums: a search or another order deals them again; an edited song only changes its cover.
  const searching = !!query.trim();
  const shownRef = useRef(null);
  useLayoutEffect(() => {
    const wall = wallRef.current, was = shownRef.current;
    if (!wall) return;
    shownRef.current = { query, order, back: was ? was.back : searching ? startAt.current : null };
    const fresh = was && (was.query !== query || was.order !== order);
    if (was && !was.query.trim() && searching) shownRef.current.back = wall.rot;
    wall.setAlbums(albums, { deal: fresh });
    if (!fresh) return;
    if (!searching && was.query.trim() && was.back !== null && was.order === order) { wall.goTo(was.back); shownRef.current.back = null; } else wall.goTo(-1e9);
  }, [albums, query, order, searching]);

  // The room: the window without the sidebar and the bars, and where the glass is.
  const placed = useRef('');
  useLayoutEffect(() => {
    const panes = [...document.querySelectorAll(PANES)].map((el) => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight, r: 22 }));
    const key = JSON.stringify([place, panes]);
    if (key === placed.current) return;
    placed.current = key;
    wallRef.current?.setPlace(place, panes);
  }, [place]);

  const album = albums[pointed] ?? null;
  useLight(setLight, album, home);

  const playing = useMemo(() => albums.find((a) => a.songs.some((t) => t.filePath === current))?.id ?? null, [albums, current]);
  useEffect(() => { wallRef.current?.setPlaying(playing); }, [playing]);

  const play = (a) => {
    const wall = wallRef.current, i = albums.indexOf(a);
    if (!wall || i < 0) return;
    fly(lightOf(a), () => { if (!place.row) wall.hide(i); return wall.tile(i); } /* (a row stays on show: its cover too) */, () => on.play(a));
  };
  const open = (a) => { const t = wallRef.current?.tile(albums.indexOf(a)); on.open(a, t && { x: t.x, y: t.y, s: t.s * Math.cos(t.a) }); };
  const main = (a, other) => (opens !== other ? open : play)(a);
  const pointOf = (i) => { const t = wallRef.current.tile(i); return { left: t.x, right: t.x, top: t.y - 8, bottom: t.y - 8 }; };
  apiRef.current = {
    play, wall: wallRef, focus: () => roomRef.current?.focus({ preventScroll: true }),
    showSong: (path) => { const i = albums.findIndex((a) => a.songs.some((t) => t.filePath === path)); if (i < 0) return false; roomRef.current?.focus({ preventScroll: true }); wallRef.current?.show(i); return true; },
  };

  useEffect(() => {
    const el = roomRef.current;
    // (a row of covers stands in a page that scrolls: only sideways is its own)
    const wheel = (e) => { if (!inRow.current || Math.abs(e.deltaX) > Math.abs(e.deltaY)) wallRef.current?.scroll((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode ? 30 : 1)); };
    el.addEventListener('wheel', wheel, { passive: true });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const onKeyDown = (e) => {
    const wall = wallRef.current;
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!wall || !albums.length) return;
    const i = wall.pointed;
    if (arrow && !e.metaKey && !e.altKey) { if (arrow[1] && wall.layout.rows === 1 && place.row) return; wall.step(...arrow); } else if (e.key === 'Home' || e.key === 'End') wall.show(e.key === 'Home' ? 0 : albums.length - 1);
    else if (e.key === 'PageDown' || e.key === 'PageUp') { const { columns } = wall.layout; wall.jump(wall.partOf(wall.rot + (e.key === 'PageDown' ? 1 : -1) * Math.min(columns, Math.max(1, 2 * wall.layout.reach)))); } else if (i < 0) return;
    else if ((e.key === 'Enter' && e.ctrlKey) || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) on.menu(albums[i], pointOf(i));
    else if (e.key === 'Enter') { if (e.metaKey) open(albums[i]); else play(albums[i]); } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div ref={roomRef} className="nx-wall-room" tabIndex={0} role="listbox" aria-label={`${label}, ${albums.length.toLocaleString('en-US')}`} aria-activedescendant={album ? 'nx-wall-at' : undefined}
      data-pointed={album ? pointed : undefined} onKeyDown={onKeyDown} {...rest}
      onPointerMove={(e) => wallRef.current?.setPointer(e.clientX, e.clientY)}
      onPointerLeave={() => wallRef.current?.setPointer(null)}
      onPointerDown={(e) => { if (e.button || e.ctrlKey || e.target.closest('button')) return; e.currentTarget.setPointerCapture(e.pointerId); wallRef.current?.setPointer(e.clientX, e.clientY); wallRef.current?.press(e.clientX); }}
      onPointerUp={(e) => { const i = wallRef.current?.lift() ?? -1; if (albums[i]) main(albums[i], e.metaKey && !opens); }}
      onPointerCancel={() => wallRef.current?.lift()}
      onContextMenu={(e) => { e.preventDefault(); const i = wallRef.current?.pointed ?? -1; if (albums[i]) on.menu(albums[i], { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }); }}>
      {album && <div id="nx-wall-at" role="option" aria-selected="true" aria-setsize={albums.length} aria-posinset={pointed + 1} className="nx-hidden-words"
        aria-label={album.said ?? [album.title, album.artist, album.single ? 'song' : `album, ${many(album.songs.length)}`, album.missing && 'files not found'].filter(Boolean).join(', ')} />}
      {album && (
        <div ref={tagRef} className="nx-tag" style={{ visibility: 'hidden' }}>
          <div><b dir="auto">{album.title}</b><span dir="auto">{album.artist}</span></div>
          <IconButton name={opens ? 'play' : 'open'} tabIndex={-1} label={opens ? 'Play' : 'Open'} onClick={() => main(album, true)} />
        </div>
      )}
    </div>
  );
}
