import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import Cover from './Cover.jsx';
import PageHeader from './PageHeader.jsx';
import { useLight } from './light.js';

const many = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'song' : 'songs'}`;
const point = (e) => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY });

const Name = memo(function Name({ entry, index, count, chosen, top, covers, act }) {
  return (
    <div id={`name-${index}`} className="nx-big" role="option" aria-selected={chosen} aria-setsize={count} aria-posinset={index + 1} aria-label={`${entry.name}, ${many(entry.songs.length)}`} style={{ transform: `translateY(${top}px)` }}
      onPointerEnter={() => act.point(entry.albums[0])} onClick={() => act.open(index)} onContextMenu={(e) => { e.preventDefault(); act.menu(index, point(e)); }}>
      <b dir="auto">{entry.name}</b><span>{many(entry.songs.length)}</span>
      <u>{entry.albums.slice(0, covers).map((a) => <Cover key={a.id} album={a} words={false} />)}</u>
    </div>
  );
});

// Artists, or genres: the names large, each with its covers, which spread out when pointed at. A click or
// Return opens its page. `entries`: after the search; `all`: how many before it.
export default function NamesPage({ title, entries, all, query, onQuery, searchRef, onPlaces, width, resetKey, scrollTop = 0, onScroll, last, setLight, empty, on }) {
  const scrollRef = useRef(null);
  const size = width < 620 ? 66 : 78;
  // eslint-disable-next-line react-hooks/incompatible-library -- as in SongList.jsx
  const virtual = useVirtualizer({ count: entries.length, getScrollElement: () => scrollRef.current, estimateSize: () => size, overscan: 4, paddingStart: 4, paddingEnd: 34, initialOffset: scrollTop });
  useEffect(() => { virtual.measure(); }, [size]); // eslint-disable-line react-hooks/exhaustive-deps
  const keyRef = useRef(resetKey);
  useLayoutEffect(() => { if (scrollTop) scrollRef.current.scrollTop = scrollTop; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (keyRef.current !== resetKey) { keyRef.current = resetKey; scrollRef.current.scrollTop = 0; setAt(-1); } }, [resetKey]);

  const [at, setAt] = useState(() => (last ? entries.findIndex((e) => e.id === last) : -1));
  const [pointed, setPointed] = useState(null);
  useLight(setLight, pointed);
  const ref = useRef(null);
  ref.current = { entries, on };
  const [act] = useState(() => ({ point: setPointed, open: (i) => ref.current.on.open(ref.current.entries[i]), menu: (i, where) => { setAt(i); ref.current.on.menu(ref.current.entries[i], where); } }));
  const choose = (i) => { setAt(i); setPointed(entries[i].albums[0]); virtual.scrollToIndex(i, { align: 'auto' }); };
  const focus = () => scrollRef.current?.focus({ preventScroll: true });
  const onKeyDown = (e) => {
    const page = Math.max(1, Math.floor(scrollRef.current.clientHeight / size) - 1), end = entries.length - 1;
    const step = { ArrowUp: -1, ArrowDown: 1, PageUp: -page, PageDown: page }[e.key];
    if (end < 0) return;
    if (step && !e.metaKey && !e.altKey) choose(at < 0 ? Math.ceil(scrollRef.current.scrollTop / size) : Math.max(0, Math.min(end, at + step)));
    else if (e.key === 'Home' || e.key === 'End') choose(e.key === 'Home' ? 0 : end);
    else if (at < 0) return;
    else if ((e.key === 'Enter' && e.ctrlKey) || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { const r = (document.getElementById(`name-${at}`) ?? scrollRef.current).getBoundingClientRect(); act.menu(at, { left: r.left + 20, right: r.right, top: r.top, bottom: r.top + 50 }); } else if (e.key === 'Enter') act.open(at); else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <main className="nx-page nx-page-in" aria-label={title}>
      <PageHeader title={title} count={query.trim() ? `${entries.length.toLocaleString('en-US')} of ${all.toLocaleString('en-US')}` : all.toLocaleString('en-US')} onPlaces={onPlaces} query={query} onQuery={onQuery} searchRef={searchRef} onLeave={focus}
        onDown={(go) => { if (!entries.length) return false; focus(); if (go) act.open(0); else choose(0); return true; }} />
      <div ref={scrollRef} className="nx-list nx-names scrollable" role={entries.length ? 'listbox' : 'group'} aria-label={title} tabIndex={0} aria-activedescendant={at >= 0 ? `name-${at}` : undefined}
        onScroll={(e) => onScroll(e.currentTarget.scrollTop)} onKeyDown={onKeyDown} onPointerLeave={() => setPointed(null)}>
        {entries.length === 0 ? <p className="nx-none">{query.trim() ? `Nothing matches “${query.trim()}”` : empty}</p> : (
          <div className="nx-rows" style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map((v) => <Name key={entries[v.index].id} entry={entries[v.index]} index={v.index} count={entries.length} chosen={v.index === at} top={v.start} covers={width < 620 ? 3 : 6} act={act} />)}
          </div>
        )}
      </div>
    </main>
  );
}
