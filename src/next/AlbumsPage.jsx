import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useDraggable } from '@dnd-kit/core';
import { IconButton } from './ui/Button.jsx';
import Cover from './Cover.jsx';
import PageHeader from './PageHeader.jsx';
import { useLight } from './light.js';
import { gridFor } from './groups.js';
import { WALL_SORTS } from './albums.js';

const WORDS = 72; // the two lines under a cover, and the space to the next row
const point = (e) => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY });
const squareOf = (el) => { const r = el.querySelector('.nx-cover').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, s: r.width / 2 }; };

const Tile = memo(function Tile({ album, index, count, chosen, playing, left, top, size, act }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: album.id, data: { song: { ...album.songs[0], thumb: album.thumb }, paths: album.songs.map((t) => t.filePath) } });
  return (
    <div ref={setNodeRef} {...listeners} id={`album-${index}`} className="nx-album" role="option" aria-selected={chosen} aria-setsize={count} aria-posinset={index + 1} aria-current={playing || undefined} data-dragged={isDragging || undefined}
      aria-label={[album.title, album.artist, album.songs.length > 1 ? `${album.songs.length} songs` : 'song', album.missing && 'files not found'].filter(Boolean).join(', ')}
      style={{ width: size, transform: `translate(${left}px, ${top}px)` }}
      onPointerEnter={() => act.point(album)} onClick={(e) => act.open(index, e.currentTarget)} onContextMenu={(e) => { e.preventDefault(); act.menu(index, point(e)); }}>
      <Cover album={album} />
      <IconButton name="play" label={`Play ${album.title}`} tabIndex={-1} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); act.play(index); }} />
      <b dir="auto">{album.title}</b><span dir="auto">{album.artist}</span>
    </div>
  );
});

// Albums: their covers in a tidy grid, only the rows in sight. A click opens one, its small button plays
// it; from the keyboard Return plays and ⌘Return opens. `albums`: in order, after the search; `all`:
// before it. `last`: the album that was opened from here, where the arrow keys go on.
export default function AlbumsPage({ title, albums, all, kind, onKind, query, onQuery, searchRef, sort, onSortMenu, onPlaces, width, pad, resetKey, scrollTop = 0, onScroll, last, current, setLight, on }) {
  const scrollRef = useRef(null);
  const grid = useMemo(() => gridFor(width - pad * 2, width < 620 ? 130 : 158, width < 620 ? 16 : 22), [width, pad]);
  const { columns, size, gap } = grid;
  // eslint-disable-next-line react-hooks/incompatible-library -- as in SongList.jsx
  const virtual = useVirtualizer({ count: Math.ceil(albums.length / columns), getScrollElement: () => scrollRef.current, estimateSize: () => size + WORDS, overscan: 2, paddingStart: 8, paddingEnd: 20, initialOffset: scrollTop });
  useEffect(() => { virtual.measure(); }, [size]); // eslint-disable-line react-hooks/exhaustive-deps
  const keyRef = useRef(resetKey);
  useLayoutEffect(() => { if (scrollTop) scrollRef.current.scrollTop = scrollTop; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (keyRef.current !== resetKey) { keyRef.current = resetKey; scrollRef.current.scrollTop = 0; setAt(-1); } }, [resetKey]);

  const [at, setAt] = useState(() => (last ? albums.findIndex((a) => a.id === last) : -1));
  const [pointed, setPointed] = useState(null);
  useLight(setLight, pointed);
  const playing = useMemo(() => albums.find((a) => a.songs.some((t) => t.filePath === current))?.id ?? null, [albums, current]);

  const ref = useRef(null);
  ref.current = { albums, on };
  const [act] = useState(() => ({
    point: setPointed,
    open: (i, el) => ref.current.on.open(ref.current.albums[i], el && squareOf(el)),
    play: (i) => ref.current.on.play(ref.current.albums[i]),
    menu: (i, where) => { setAt(i); ref.current.on.menu(ref.current.albums[i], where); },
  }));
  const choose = (i) => { setAt(i); setPointed(albums[i]); virtual.scrollToIndex(Math.floor(i / columns), { align: 'auto' }); };
  const focus = () => scrollRef.current?.focus({ preventScroll: true });
  const onKeyDown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns, PageUp: -columns * 2, PageDown: columns * 2 }[e.key];
    const end = albums.length - 1, el = document.getElementById(`album-${at}`);
    if (end < 0) return;
    if (step && !e.metaKey && !e.altKey) choose(at < 0 ? virtual.getVirtualItems().find((v) => v.start >= scrollRef.current.scrollTop)?.index * columns || 0 : at + step > end ? (Math.abs(step) === 1 || Math.floor(at / columns) === Math.floor(end / columns) ? at : end) : at + step < 0 ? at : at + step);
    else if (e.key === 'Home' || e.key === 'End') choose(e.key === 'Home' ? 0 : end);
    else if (at < 0) return;
    else if ((e.key === 'Enter' && e.ctrlKey) || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { const r = (el ?? scrollRef.current).getBoundingClientRect(); act.menu(at, { left: r.left + 20, right: r.right, top: r.top, bottom: r.top + 40 }); } else if (e.key === 'Enter') { if (e.metaKey) act.open(at, el); else act.play(at); } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <main className="nx-page nx-page-in" aria-label={title}>
      <PageHeader title={title} count={query.trim() ? `${albums.length.toLocaleString('en-US')} of ${all.toLocaleString('en-US')}` : all.toLocaleString('en-US')} onPlaces={onPlaces} query={query} onQuery={onQuery} searchRef={searchRef} onLeave={focus}
        onDown={(play) => { if (!albums.length) return false; focus(); if (play) act.play(0); else choose(0); return true; }}>
        <div className="nx-switch" role="group" aria-label="Show">{[['albums', 'Albums'], ['singles', 'Single songs']].map(([id, label]) => <button key={id} aria-pressed={kind === id} onClick={() => onKind(id)}>{label}</button>)}</div>
        <button className="nx-drop nx-drop--sort" aria-haspopup="menu" title="Sort" onClick={(e) => onSortMenu(e.currentTarget.getBoundingClientRect())}>{WALL_SORTS.find((s) => s.id === sort.field).label}</button>
      </PageHeader>
      <div ref={scrollRef} className="nx-list nx-grid scrollable" role={albums.length ? 'listbox' : 'group'} aria-label={title} tabIndex={0} aria-activedescendant={at >= 0 ? `album-${at}` : undefined}
        onScroll={(e) => onScroll(e.currentTarget.scrollTop)} onKeyDown={onKeyDown} onPointerLeave={() => setPointed(null)}>
        {albums.length === 0 ? <p className="nx-none">{query.trim() ? `Nothing matches “${query.trim()}”` : kind === 'albums' ? 'No album here has more than one song. They are all in Single songs.' : 'Every song here belongs to an album'}</p> : (
          <div className="nx-rows" style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().flatMap((v) => albums.slice(v.index * columns, (v.index + 1) * columns).map((album, c) => {
              const i = v.index * columns + c;
              return <Tile key={album.id} album={album} index={i} count={albums.length} chosen={i === at} playing={album.id === playing} left={c * (size + gap)} top={v.start} size={size} act={act} />;
            }))}
          </div>
        )}
      </div>
    </main>
  );
}
