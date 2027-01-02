import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Field from './ui/Field.jsx';
import CoverRoom from './CoverRoom.jsx';
import { wallLayout } from './wallLayout.js';
import { WALL_SORTS, rulerMarks } from './albums.js';

const TOP = 76, BOTTOM = 108;  // the height the two bars take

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

// The wall: every album's cover (CoverRoom.jsx), and the bar above them. `albums`: in order, after the search.
// `bare`: the covers alone (the first launch).
export default function WallPage({ apiRef: roomRef, albums, query, onQuery, searchRef, sort, onSortMenu, onPlaces, bare, size, left, right, ...room }) {
  const railRef = useRef(null);
  const [railWidth, setRailWidth] = useState(0);
  const place = useMemo(() => ({ w: size.w, h: size.h, left, right, top: TOP, bottom: BOTTOM }), [size, left, right]);
  const geometry = useMemo(() => wallLayout({ ...place, count: albums.length }), [place, albums.length]);
  const long = geometry.last > geometry.first; // (too few covers to travel along: no line)
  useLayoutEffect(() => { setRailWidth(railRef.current?.offsetWidth ?? 0); }, [place, long]);
  const marks = useMemo(() => (railWidth ? rulerMarks(albums, sort, geometry, railWidth) : []), [albums, sort, geometry, railWidth]);
  const onMove = ({ part }) => {
    const rail = railRef.current;
    if (!rail) return;
    const p = Math.max(0, Math.min(1, part));
    rail.style.setProperty('--at', `${(p * 100).toFixed(2)}%`);
    rail.setAttribute('aria-valuenow', Math.round(p * 100));
  };

  return (
    <main className="nx-wall" aria-label="Wall">
      <CoverRoom {...room} apiRef={roomRef} albums={albums} query={query} order={`${sort.field} ${sort.dir}`} place={place} onMove={onMove} />
      {!bare && <header className="nx-wallbar nx-glass">
        {onPlaces && <h1><button className="nx-drop" aria-haspopup="menu" onClick={(e) => onPlaces(e.currentTarget.getBoundingClientRect())}>Wall</button></h1>}
        <button className="nx-drop nx-drop--sort" aria-haspopup="menu" title="Sort" onClick={(e) => onSortMenu(e.currentTarget.getBoundingClientRect())}>{WALL_SORTS.find((s) => s.id === sort.field).label}</button>
        {long
          ? <Ruler marks={marks} railRef={railRef} onJump={(p) => roomRef.current?.wall.current?.jump(p)} onKey={(d) => { const w = roomRef.current?.wall.current; if (w) w.jump(w.partOf(w.rot + Math.max(-1e6, Math.min(1e6, d)))); }} />
          : <div ref={railRef} className="nx-ruler-none" />}
        <Field search label="Search" value={query} onChange={onQuery} inputRef={searchRef} onLeave={() => roomRef.current?.focus()}
          onKeyDown={(e) => {
            if (!albums.length || (e.key !== 'ArrowDown' && (e.key !== 'Enter' || !query.trim()))) return;
            e.preventDefault();
            roomRef.current.focus();
            if (e.key === 'Enter') roomRef.current.play(albums[0]); else roomRef.current.wall.current?.show(0);
          }} />
      </header>}
      {!albums.length && <p className="nx-wall-none" role="status">{`Nothing matches “${query.trim()}”`}</p>}
    </main>
  );
}
