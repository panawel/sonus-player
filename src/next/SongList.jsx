// The list of songs: every page that shows songs uses this one. Only the rows in sight exist, so
// 20,000 songs cost what 20 do. Works with a pointer or with the keyboard alone: arrows, ⇧ and ⌘,
// Return plays, Delete removes, ⌃Return opens the menu, ⌥↑ and ⌥↓ move songs in My order.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useDndMonitor, useDroppable } from '@dnd-kit/core';
import { isFavourite } from '../player/favourites.js';
import { SongRow } from './SongRow.jsx';
import { DISC, NUMBERED, ROWS, gridOf, clickHeading, stepBefore } from './songs.js';

// The headings. Nothing ever passes behind them: they stand above the list, not in it.
export function Headings({ sort, onSort, columns }) {
  const heading = (id, label) => {
    const on = sort.field === id;
    return <button key={id} data-sort={id} data-on={on || undefined} title={`Sort by ${label.toLowerCase()}`} aria-label={on ? `${label}, sorted ${sort.dir === 'asc' ? 'up' : 'down'}` : `Sort by ${label.toLowerCase()}`} onClick={() => onSort(clickHeading(sort, id))}>{label}{on && <i>{sort.dir === 'asc' ? '↑' : '↓'}</i>}</button>;
  };
  return <div className="nx-cols" style={{ '--nx-cols': gridOf(columns) }}><i /><span>{heading('title', 'Title')}{heading('artist', 'Artist')}</span>{columns.map((c) => heading(c.id, c.label))}<i />{heading('duration', 'Time')}</div>;
}

export default function SongList({ songs, label = 'Songs', current, isPlaying, selection, columns = [], numbers = false, owner = null, breaks = null, rows = 'large', words = null, empty,
  scrollTop = 0, onScroll, resetKey, onPlay, onTogglePlay, onMenu, onHeart, onRemove, onMove = null, reveal, onRevealed, followRef, top = null }) {
  const scrollRef = useRef(null);
  // The rows are the list (what stands above them is not one of its songs), so they have the focus.
  // Giving it to .nx-list passes it on to them.
  const rowsRef = useRef(null);
  const focusRows = () => rowsRef.current?.focus({ preventScroll: true });
  // (`top`: what stands above the songs and scrolls away with them)
  const topRef = useRef(null);
  const [above, setAbove] = useState(0);
  useLayoutEffect(() => {
    if (!topRef.current) { setAbove(0); return undefined; }
    const measure = () => setAbove(topRef.current?.offsetHeight ?? 0);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(topRef.current);
    return () => watch.disconnect();
  }, [!top]); // eslint-disable-line react-hooks/exhaustive-deps
  const size = numbers ? (rows === 'small' ? 40 : 50) : ROWS[rows] ?? ROWS.large;
  // eslint-disable-next-line react-hooks/incompatible-library -- as in TrackList.jsx: there is no compiler here
  const virtual = useVirtualizer({ count: songs.length, getScrollElement: () => scrollRef.current, estimateSize: (i) => size + (breaks?.has(i) ? DISC : 0), overscan: 8, paddingStart: 4, paddingEnd: 34, initialOffset: scrollTop, scrollMargin: above, scrollPaddingStart: top ? 90 : 0 });
  useEffect(() => { virtual.measure(); }, [size, breaks]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back where it was; a new order or search starts from the top.
  const keyRef = useRef(resetKey);
  useLayoutEffect(() => { if (scrollTop) scrollRef.current.scrollTop = scrollTop; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (keyRef.current !== resetKey) { keyRef.current = resetKey; scrollRef.current.scrollTop = 0; } }, [resetKey]);

  // "Show me this song": now, or as soon as the list has it.
  useEffect(() => {
    if (!reveal) return;
    const i = songs.findIndex((t) => t.filePath === reveal);
    if (i < 0) return;
    virtual.scrollToIndex(i, { align: 'center' });
    selection.selectSingle(i);
    onRevealed?.();
  }, [reveal, songs]); // eslint-disable-line react-hooks/exhaustive-deps

  // The keyboard's place is a song, not a row number: moved, it is still the one that Return plays.
  const focusRef = useRef({});
  useLayoutEffect(() => {
    const was = focusRef.current, i = selection.focusedIndex;
    if (was.songs !== songs && was.path && i === was.i && songs[i]?.filePath !== was.path) {
      const now = songs.findIndex((t) => t.filePath === was.path);
      if (now >= 0) { selection.followFocus(now); focusRef.current = { songs, i: now, path: was.path }; return; }
    }
    focusRef.current = { songs, i, path: i === null ? null : songs[i]?.filePath };
  }, [songs, selection]);

  const at = useRef(null);
  at.current = { songs, current, selection, onPlay, onTogglePlay, onMenu, onHeart, onMove, size };
  // The next song starts: the list goes along only if the one before was in sight, so it never
  // runs away from someone looking for something else.
  if (followRef) followRef.current = (path) => {
    const el = scrollRef.current, list = at.current.songs;
    const from = list.findIndex((t) => t.filePath === at.current.current), to = list.findIndex((t) => t.filePath === path);
    if (!el || from < 0 || to < 0) return;
    const y = from * size + above;
    if (y > el.scrollTop - size && y < el.scrollTop + el.clientHeight) virtual.scrollToIndex(to, { align: 'auto' });
  };

  const onDouble = useCallback((i) => at.current.onPlay(at.current.songs[i]), []);
  const playOrPause = useCallback((i) => { const a = at.current, t = a.songs[i]; if (t.filePath === a.current) a.onTogglePlay(); else a.onPlay(t); }, []);
  const openMenu = useCallback((i, where) => {
    const { selection: s, songs: list, onMenu: open } = at.current, path = list[i].filePath;
    if (s.isSelected(path)) { open(list.filter((t) => s.isSelected(t.filePath)).map((t) => t.filePath), where); return; }
    s.selectSingle(i);
    open([path], where);
  }, []);
  const heart = useCallback((song) => at.current.onHeart([song.filePath], !isFavourite(song.filePath)), []);

  // ── Dropping songs between two rows (My order only) ────────────────────────
  const { setNodeRef: dropRef } = useDroppable({ id: 'song-list', disabled: !onMove });
  const [insert, setInsert] = useState(null);
  const insertRef = useRef(null);
  const pointerRef = useRef(null);
  const place = useCallback(() => {
    const el = scrollRef.current, p = pointerRef.current;
    let i = null;
    if (el && p) {
      const r = el.getBoundingClientRect();
      if (p.x > r.left && p.x < r.right && p.y > r.top - 20 && p.y < r.bottom + 20) {
        const first = el.querySelector('.nx-rows')?.getBoundingClientRect().top ?? r.top; // (below what stands above the songs)
        i = Math.max(0, Math.min(at.current.songs.length, Math.round((p.y - first - 4) / at.current.size)));
      }
    }
    if (i !== insertRef.current) { insertRef.current = i; setInsert(i); }
  }, []);
  const trackRef = useRef(null);
  const stopDrag = () => { trackRef.current?.(); trackRef.current = null; pointerRef.current = null; insertRef.current = null; setInsert(null); };
  useEffect(() => () => trackRef.current?.(), []);
  useDndMonitor({
    onDragStart({ active }) {
      if (!at.current.onMove || active.data.current.paths) return; // (not one of these rows: Up next's)
      const follow = (e) => { pointerRef.current = { x: e.clientX, y: e.clientY }; place(); };
      window.addEventListener('pointermove', follow);
      trackRef.current = () => window.removeEventListener('pointermove', follow);
    },
    onDragEnd({ active }) {
      const i = insertRef.current, a = at.current;
      stopDrag();
      if (i === null || !a.onMove) return;
      a.onMove(a.selection.isSelected(active.id) ? a.selection.selectedPathsRef.current : [active.id], a.songs[i]?.filePath ?? null);
    },
    onDragCancel: stopDrag,
  });

  const has = (i) => !!songs[i] && selection.selected.has(songs[i].filePath);
  const onKeyDown = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const chosen = selection.selectedPathsRef.current;
    const show = (i) => { if (i === 0) scrollRef.current.scrollTop = 0; else if (i != null) virtual.scrollToIndex(i, { align: 'auto' }); };
    if (!songs.length) return;
    if (step && e.altKey) {
      const before = onMove ? stepBefore(songs, chosen, step) : undefined;
      if (before !== undefined) { onMove(chosen, before); show(Math.max(0, Math.min(songs.length - 1, songs.findIndex((t) => t.filePath === chosen[0]) + step))); }
    } else if (step && !e.metaKey) show(selection.moveFocus(step, e.shiftKey));
    else if (e.key === 'Home' || e.key === 'End' || (step && e.metaKey)) show(selection.focusIndex(e.key === 'Home' || step < 0 ? 0 : songs.length - 1, e.shiftKey));
    else if (e.key === 'PageDown' || e.key === 'PageUp') {
      const by = Math.max(1, Math.floor(scrollRef.current.clientHeight / size) - 1) * (e.key === 'PageDown' ? 1 : -1);
      show(selection.focusIndex(Math.max(0, Math.min(songs.length - 1, (selection.focusedIndex ?? 0) + by)), e.shiftKey));
    } else if ((e.key === 'Enter' && e.ctrlKey) || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      const i = selection.focusedIndex;
      const row = i != null && document.getElementById(`song-${i}`);
      if (row) { const r = row.getBoundingClientRect(); openMenu(i, { left: r.left + 70, right: r.right, top: r.top, bottom: r.bottom - 8 }); }
    } else if (e.key === 'Enter') { const t = songs[selection.focusedIndex ?? -1]; if (t) onPlay(t); }
    else if (e.key === 'Backspace' || e.key === 'Delete') { if (chosen.length) onRemove?.(chosen); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div ref={(el) => { scrollRef.current = el; dropRef(el); }} className="nx-list scrollable" data-rows={rows} data-numbers={numbers || undefined} tabIndex={-1} onFocus={(e) => { if (e.target === e.currentTarget) focusRows(); }}
      onScroll={(e) => { onScroll?.(e.currentTarget.scrollTop); if (trackRef.current) place(); }}
      onMouseDown={(e) => { if (e.target === e.currentTarget || e.target.classList.contains('nx-rows')) selection.clear(); if (!topRef.current?.contains(e.target)) focusRows(); }}>
      {top && <div ref={topRef}>{top}</div>}
      {songs.length === 0 ? empty : (
        <div ref={rowsRef} className="nx-rows" role="listbox" aria-label={label} aria-multiselectable="true" tabIndex={0} aria-activedescendant={selection.focusedIndex != null ? `song-${selection.focusedIndex}` : undefined} onKeyDown={onKeyDown} style={{ height: virtual.getTotalSize() /* (without what is above) */, '--nx-cols': numbers ? NUMBERED : gridOf(columns) }}>
          {virtual.getVirtualItems().map(({ index, start, ...v }) => ({ ...v, index, start: start - above })).map((v) => {
            const song = songs[v.index], disc = breaks?.get(v.index);
            return [disc && <h2 key={disc} aria-hidden="true" className="nx-disc" style={{ transform: `translateY(${v.start}px)` }}>{disc}</h2>, <SongRow key={song.filePath} song={song} index={v.index} count={songs.length} top={v.start + (disc ? DISC : 0)} current={song.filePath === current} playing={isPlaying && song.filePath === current}
              chosen={has(v.index)} above={has(v.index - 1)} below={has(v.index + 1)} columns={columns} numbers={numbers} owner={owner} words={words} onClick={selection.handleRowClick} onDouble={onDouble} onPlay={playOrPause} onMenu={openMenu} onHeart={heart} />];
          })}
          {insert !== null && onMove && <div className="nx-insert" style={{ transform: `translateY(${4 + insert * size}px)` }} />}
        </div>
      )}
    </div>
  );
}
