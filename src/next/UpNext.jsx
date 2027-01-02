// Up next: what plays after this song, and Played, what played before it. It stands beside the song,
// or beside a Library page. Only the rows in sight exist. A click plays a song; dragging, or ⌥↑ and
// ⌥↓, moves it; Delete takes it out of Up next, never out of the library.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useDndMonitor, useDraggable, useDroppable } from '@dnd-kit/core';
import { upNextStore, useUpNext } from '../player/upNextStore.js';
import { isFavourite, useFavourite } from '../player/favourites.js';
import { upcoming } from '../playQueue.js';
import { formatTime, formatTotalDuration } from '../trackUtils.js';
import { Button, IconButton } from './ui/Button.jsx';
import { Thumb } from './SongRow.jsx';
import { toKeep } from './sets.js';
import { ROW, layoutOf, topOf, placeAt, stepMove } from './upNextRows.js';
import './upnext.css';

const songs = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'song' : 'songs'}`;
const keyOf = (r) => `${r.part}:${r.path}`;
const stop = (e) => e.stopPropagation();

// One song, either to come or played. Like SongRow: plain values and steady callbacks only.
const Row = memo(function Row({ song, part, index, count, top, active, onPick, onMenu, onHeart }) {
  const path = song.filePath;
  const loved = useFavourite(path);
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `up-next:${part}:${part === 'played' ? index : path}`, data: { song, paths: [path], part } });
  return (
    <div ref={setNodeRef} {...listeners} className="nx-row" role="option" id={`up-next-${index}`} data-part={part} data-active={active || undefined} data-dragged={isDragging || undefined} data-missing={song.missing || undefined}
      aria-selected={active} aria-setsize={count} aria-posinset={index + 1} aria-label={[song.title, song.artist, part === 'added' && 'you added it', loved && 'favourite', song.missing && 'file not found'].filter(Boolean).join(', ')}
      style={{ transform: `translateY(${top}px)` }}
      onClick={() => onPick(index)} onContextMenu={(e) => { e.preventDefault(); onMenu(index, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }); }}>
      <Thumb song={song} />
      <div className="nx-name"><b dir="auto">{song.title}</b><span dir="auto">{song.artist || 'Unknown artist'}</span></div>
      <IconButton name="heart" label={loved ? 'Remove from Favourites' : 'Add to Favourites'} on={loved} tabIndex={-1} onPointerDown={stop} onClick={(e) => { stop(e); onHeart([path], !isFavourite(path)); }} />
      <div className="nx-end">
        <time>{formatTime(song.duration)}</time>
        <IconButton name="more" label="More" tabIndex={-1} onPointerDown={stop} onClick={(e) => { stop(e); onMenu(index, e.currentTarget.getBoundingClientRect()); }} />
      </div>
    </div>
  );
});

// What both tabs share: the rows, the arrow keys, Return, Delete and the menu. `rows`: { part, path, song }.
function Rows({ label, rows, tops, height, listRef, onPick, onMenu, onHeart, onRemove, onStep, children }) {
  const scrollRef = useRef(null);
  const first = rows.length ? tops(0) : 0;
  // (the headings stand between rows: each row's size takes in what is above the next one)
  // eslint-disable-next-line react-hooks/incompatible-library -- as in SongList.jsx
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, overscan: 6, paddingStart: first, estimateSize: (i) => (i + 1 < rows.length ? tops(i + 1) - tops(i) : ROW) });
  const shape = rows.length ? `${rows.length} ${first} ${height}` : '';
  useEffect(() => { virtual.measure(); }, [shape]); // eslint-disable-line react-hooks/exhaustive-deps

  const [activeKey, setActive] = useState(null);
  const active = activeKey === null ? -1 : rows.findIndex((r) => r.key === activeKey);
  const show = (i) => { setActive(rows[i]?.key ?? null); if (rows[i]) virtual.scrollToIndex(i, { align: 'auto' }); };
  const at = useRef(null);
  at.current = { rows, onPick, onMenu, onRemove, setActive };
  const pick = useCallback((i) => at.current.onPick(at.current.rows[i]), []);
  const menu = useCallback((i, where) => { at.current.setActive(at.current.rows[i].key); at.current.onMenu(at.current.rows[i], where); }, []);

  const onKeyDown = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const row = rows[active];
    if (!rows.length || (e.metaKey && !step)) return;
    if (step && e.altKey) { const key = row && onStep?.(active, step); if (key) setActive(key); }
    else if (step && !e.metaKey) show(row ? Math.max(0, Math.min(rows.length - 1, active + step)) : step > 0 ? 0 : rows.length - 1);
    else if (step || e.key === 'Home' || e.key === 'End') show(e.key === 'Home' || step < 0 ? 0 : rows.length - 1);
    else if (e.key === 'PageDown' || e.key === 'PageUp') show(Math.max(0, Math.min(rows.length - 1, Math.max(0, active) + (e.key === 'PageDown' ? 1 : -1) * Math.max(1, Math.floor(scrollRef.current.clientHeight / ROW) - 1))));
    else if ((e.key === 'Enter' && e.ctrlKey) || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      const r = row && document.getElementById(`up-next-${active}`)?.getBoundingClientRect();
      if (r) onMenu(row, { left: r.left + 70, right: r.right, top: r.top, bottom: r.bottom - 8 });
    } else if (e.key === 'Enter') { if (row) onPick(row); }
    else if ((e.key === 'Backspace' || e.key === 'Delete') && onRemove) { if (row) { show(active + 1 < rows.length ? active + 1 : active - 1); onRemove(row); } }
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div ref={(el) => { scrollRef.current = el; listRef?.(el); }} className="nx-up-list" role="listbox" aria-label={label} tabIndex={0} aria-activedescendant={active >= 0 ? `up-next-${active}` : undefined} onKeyDown={onKeyDown}>
      <div className="nx-rows" style={{ height }}>
        {virtual.getVirtualItems().map(({ index: i }) => { const r = rows[i]; return r && <Row key={r.key} song={r.song} part={r.part} index={i} count={rows.length} top={tops(i)} active={i === active} onPick={pick} onMenu={menu} onHeart={onHeart} />; })}
        {children}
      </div>
    </div>
  );
}

const Line = ({ top, kind = 'head', children }) => <div className={`nx-up-${kind}`} style={{ transform: `translateY(${top}px)` }}>{children}</div>;

function Coming({ byPath, current, repeatMode, from, on }) {
  const { queue, added } = useUpNext();
  // Exactly what the player will take (takeNext): songs that are gone or whose file is missing are passed over.
  const { rows, count, seconds } = useMemo(() => {
    const playable = (p) => { const t = byPath.get(p); return !!t && !t.missing; };
    const row = (part) => (path) => { const r = { part, path, song: byPath.get(path) }; r.key = keyOf(r); return r; };
    const mine = added.filter(playable).map(row('added')), rest = upcoming(queue, { playable }).map(row('list'));
    return { rows: [...mine, ...rest], count: mine.length, seconds: rest.reduce((s, r) => s + (Number(r.song.duration) || 0), 0) };
  }, [queue, added, byPath]);
  const one = repeatMode === 'one' && !!current;
  const layout = layoutOf({ added: count, list: rows.length - count, note: one });
  const at = useRef(null);
  at.current = { rows, layout, on };

  // ── Dropping songs: its own move, anything else is added there ─────────────
  const elRef = useRef(null);
  const [place, setPlace] = useState(null);
  const { setNodeRef: dropRef } = useDroppable({ id: 'up-next', data: { onDrop(paths, { part }) {
    const to = placeRef.current, { rows: all, layout: l } = at.current;
    if (!to) return;
    // (brought from elsewhere to the very top: a song added, like with Play next)
    if (part !== 'list' && to.to === 'list' && to.i === 0 && !l.added) { at.current.on.move({ paths, from: null, to: 'added', before: null }); return; }
    const before = all[to.to === 'added' ? to.i : l.added + to.i];
    at.current.on.move({ paths, from: part === 'added' || part === 'list' ? part : null, to: to.to, before: before?.part === to.to ? before.path : null });
  } } });
  const placeRef = useRef(null), pointerRef = useRef(null), offRef = useRef(null);
  const look = useCallback(() => {
    const el = elRef.current, p = pointerRef.current, r = el?.getBoundingClientRect();
    const inside = r && p && p.x > r.left && p.x < r.right && p.y > r.top && p.y < r.bottom;
    const next = inside ? placeAt(at.current.layout, p.y - r.top + el.scrollTop) : null;
    if (next?.line !== placeRef.current?.line || next?.to !== placeRef.current?.to) setPlace(next);
    placeRef.current = next;
  }, []);
  const end = useCallback(() => { offRef.current?.(); offRef.current = null; pointerRef.current = null; placeRef.current = null; setPlace(null); }, []);
  useEffect(() => () => offRef.current?.(), []);
  useDndMonitor({
    onDragStart() {
      const follow = (e) => { pointerRef.current = { x: e.clientX, y: e.clientY }; look(); };
      const el = elRef.current;
      window.addEventListener('pointermove', follow);
      el?.addEventListener('scroll', look);
      offRef.current = () => { window.removeEventListener('pointermove', follow); el?.removeEventListener('scroll', look); };
    },
    onDragEnd: end, // (told after onDrop)
    onDragCancel: end,
  });

  const left = rows.length - count;
  return (
    <Rows label="Up next" rows={rows} tops={(i) => topOf(layout, i)} height={layout.end + 60} listRef={(el) => { elRef.current = el; dropRef(el); }}
      onPick={(r) => on.jump(r.path, r.part)} onMenu={on.menu} onHeart={on.heart} onRemove={(r) => on.remove({ [r.part]: [r.path] })}
      onStep={(i, step) => { const move = stepMove(rows, i, step); if (!move || !on.move(move)) return null; return keyOf({ part: move.to, path: move.paths[0] }); }}>
      {one && <Line top={4} kind="note">This song repeats. Next goes on to these.</Line>}
      {count > 0 && <Line top={layout.addedHead}><h3>You added</h3><button onClick={() => on.remove({ added })}>Clear</button></Line>}
      {left > 0 && <Line top={layout.listHead}><h3 dir="auto">{count ? 'Then, from' : 'From'} {from ?? 'the list'}</h3><span>{songs(left)}, {formatTotalDuration(seconds)}</span></Line>}
      {!one && <Line top={layout.end} kind="note">{!current ? 'Nothing is playing' : repeatMode === 'all' ? 'Then the list starts again' : rows.length ? 'The music stops here' : 'The music stops after this song'}</Line>}
      {place && <div className="nx-insert" style={{ transform: `translateY(${place.line}px)` }} />}
    </Rows>
  );
}

function Played({ byPath, history, on }) {
  const rows = useMemo(() => history.map((t, i) => ({ part: 'played', path: t.filePath, song: byPath.get(t.filePath), key: `${i}` })).filter((r) => r.song).reverse(), [history, byPath]);
  return (
    <Rows label="Played" rows={rows} tops={(i) => 4 + i * ROW} height={rows.length * ROW + 50} onPick={(r) => on.jump(r.path, 'played')} onMenu={on.menu} onHeart={on.heart}>
      {!rows.length && <Line top={4} kind="note">Songs you have played show here</Line>}
    </Rows>
  );
}

function Keep({ byPath, current, side, onKeep }) {
  const upNext = useUpNext();
  const playable = (p) => { const t = byPath.get(p); return !!t && !t.missing; };
  const keep = () => onKeep(toKeep(upNextStore.get(), current, playable), [...document.querySelectorAll('.nx-up .nx-thumb img')]);
  return <Button title="Keep as Set" aria-label="Keep as Set" disabled={!current && !upNext.added.length && !upNext.queue} onClick={keep}>{side ? 'Keep' : 'Keep as Set'}</Button>;
}

// `songs`: every song there is, by path. `from`: the name of the list that plays. `on`: jump, move,
// remove, menu, heart and keep (as a Set). `side`: it stands beside a Library page, as a pane of glass.
export default function UpNext({ songs: library, visitors, current, history, repeatMode, from, side, on }) {
  const byPath = useMemo(() => new Map([...visitors, ...library].map((t) => [t.filePath, t])), [library, visitors]);
  const [tab, setTab] = useState('next');
  const tabs = [['next', 'Up next'], ['played', 'Played']];
  return (
    <section className={`nx-up nx-panel-in ${side ? 'nx-right nx-glass' : ''}`} aria-label="Up next">
      <header>
       <div role="tablist" onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setTab(tab === 'next' ? 'played' : 'next'); e.currentTarget.children[tab === 'next' ? 1 : 0].focus(); } }}>
        {tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}>{label}</button>)}
       </div>
       {tab === 'next' && <Keep byPath={byPath} current={current} side={side} onKeep={on.keep} />}
      </header>
      {tab === 'next' ? <Coming byPath={byPath} current={current} repeatMode={repeatMode} from={from} on={on} /> : <Played byPath={byPath} history={history} on={on} />}
    </section>
  );
}
