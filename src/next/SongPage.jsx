import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { coverCache, coverKey } from '../coverCache.js';
import { formatTotalDuration } from '../trackUtils.js';
import { Button, IconButton } from './ui/Button.jsx';
import Cover from './Cover.jsx';
import CoverRoom from './CoverRoom.jsx';
import PageHeader from './PageHeader.jsx';
import SongList, { Headings } from './SongList.jsx';
import { Chosen } from './SongsPage.jsx';
import { useLight } from './light.js';
import { columnsFor, sortLabel } from './songs.js';
import Icon from './ui/Icon.jsx';
import './sets.css';

const TOP = 62;      // what the way back and the search take
const ROW_FROM = 560; // a lower window has no room for the row of covers
const songsIn = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'song' : 'songs'}`;
const ease = 'cubic-bezier(.2, .8, .2, 1)';

// The album's cover, large. It comes from where it was clicked (`from`: its middle and half its size),
// small picture first, then the file's own.
function BigCover({ album, size, from }) {
  const ref = useRef(null);
  const key = coverKey(album.coverPath, album.thumb);
  const [full, setFull] = useState(() => (album.thumb ? coverCache.peek(key) : null));
  useEffect(() => {
    if (!album.thumb) { setFull(null); return undefined; }
    let on = true;
    coverCache.get(key).then((url) => { if (on) setFull(url); });
    return () => { on = false; };
  }, [key, album.thumb]);
  const start = useRef(from);
  useLayoutEffect(() => {
    const f = start.current, r = ref.current.getBoundingClientRect();
    start.current = null;
    if (!f || !r.width || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    ref.current.animate([{ transform: `translate(${f.x - r.left - r.width / 2}px, ${f.y - r.top - r.height / 2}px) scale(${2 * f.s / r.width})` }, { transform: 'none' }], { duration: 480, easing: ease });
  }, []);
  return <div ref={ref} className={`nx-hero${from ? '' : ' nx-page-in'}`} style={{ width: size, height: size }}><Cover album={album} src={full || album.thumb} /></div>;
}

// The page of one thing: an album (`album`: its cover beside its songs, in the record's order), or an
// artist, a genre or any other list (`covers`: albums for the row of covers above its name; may be left
// out; or `stack`: a few covers one behind the other, beside its name). `heading`: what stands in the
// title, when that is more than its words. `title`, `by` ({ name, onOpen }) and `facts` (words before the count) say what it is; `songs`: as
// shown, `all`: before the search. `room`: what the row of covers needs (CoverRoom.jsx). The songs, their
// keys and their bar for many chosen are the same as on every other page.
export default function SongPage({ title, by, facts = [], album, covers = [], stack, heading, from, room, songs, all, query, onQuery, searchRef, sort, firstSort, onSort, onSortMenu, onFix, onBack, width, left, right, size, selection, setLight, empty, breaks, quiet, on, listProps }) {
  const narrow = width < 620 || size.w < 861;
  const columns = useMemo(() => (album ? [] : columnsFor(width)), [album, width]);
  const chosen = useMemo(() => (selection.selected.size > 1 ? all.filter((t) => selection.selected.has(t.filePath)) : []), [all, selection.selected]);
  const roomRef = useRef(null);
  const tall = covers.length > 0 && !!room && size.h >= ROW_FROM ? Math.round(Math.max(150, Math.min(390, size.h * 0.31))) : 0;
  const place = useMemo(() => ({ w: size.w, h: size.h, left, right, top: TOP - 18, bottom: size.h - TOP - tall, row: true }), [size, left, right, tall]);
  useLight(setLight, null, tall ? null : album ?? covers[0] ?? stack?.[0] ?? null); // (the row has its own: the cover pointed at)
  const list = () => document.querySelector('.nx-list')?.focus({ preventScroll: true });
  const seconds = useMemo(() => all.reduce((s, t) => s + (Number(t.duration) || 0), 0), [all]);
  const searching = !!query.trim();
  // The songs come up over the covers, which give way and fade; then the top says whose songs these are.
  const [past, setPast] = useState(false);
  const settle = (y) => {
    roomRef.current?.wall.current?.sink(Math.round(y / 2), Math.max(0, Math.min(1, 1.15 - y / (tall * 0.55))));
    setPast(y > TOP + tall - 10);
  };
  useEffect(() => { if (!album) settle(document.querySelector('.nx-list')?.scrollTop ?? 0); }, [tall, covers]); // eslint-disable-line react-hooks/exhaustive-deps
  const long = title.length > 34 ? 'xl' : title.length > 16 ? 'l' : 's';
  const cover = narrow ? Math.round(Math.min(132, width * 0.3)) : Math.round(Math.max(120, Math.min(width * 0.38, size.h * 0.47, size.h - 392, 560)));

  const pile = Math.round(Math.max(92, Math.min(200, size.h * 0.24, width * 0.26)));
  const words = (
    <div className={"nx-what nx-page-in"}>
      {stack && <div className="nx-stack" aria-hidden="true">
        {stack[0] ? <BigCover key={stack[0].id} album={stack[0]} size={pile} from={null} /> : <span className="nx-cover nx-stack-none"><Icon name="note" /></span>}
        {stack.slice(1).map((c) => <Cover key={c.id} album={c} words={false} />)}
      </div>}
      <div className="nx-words-of">
        <h1 dir="auto" data-long={long} title={heading ? undefined : title}>{heading ?? title}</h1>
        {by && <button className="nx-by" dir="auto" disabled={!by.onOpen} onClick={by.onOpen}>{by.name}</button>}
        <p>{[...facts, (all.length > 0 || !quiet) && songsIn(all.length) /* (quiet: a mix still being made) */, all.length > 0 && formatTotalDuration(seconds)].filter(Boolean).join(', ')}</p>
      </div>
      <div className="nx-acts">
        <Button kind="main" disabled={!songs.length} onClick={() => on.play(songs)}>Play</Button>
        {onFix ? <Button aria-haspopup="menu" onClick={(e) => onFix(e.currentTarget.getBoundingClientRect())}>Fix…</Button>
          : <Button disabled={!songs.length} onClick={() => on.shuffle(songs)}>Shuffle</Button>}
        <IconButton name="more" label="More" aria-haspopup="menu" disabled={!all.length} onClick={(e) => on.more(e.currentTarget.getBoundingClientRect())} />
      </div>
    </div>
  );
  const songList = (top) => (
    <SongList {...listProps} label={title} songs={songs} columns={columns} numbers={!!album} owner={album?.artist} breaks={searching ? null : breaks} selection={selection} onPlay={on.playFrom} onMenu={on.menu} onHeart={on.heart} top={top}
      onScroll={(y) => { listProps.onScroll(y); if (!album) settle(y); }} empty={<p className="nx-none" role="status">{searching ? `Nothing matches “${query.trim()}”` : empty}</p>} />
  );
  return (
    <main className="nx-page nx-one" aria-label={title} data-of={album ? 'album' : 'list'} data-stack={stack ? true : undefined} data-choosing={chosen.length > 1 || undefined} style={{ '--cover': `${cover}px`, '--left': `${Math.max(cover, 228)}px`, '--row': `${tall}px`, '--stack': `${pile}px` }}>
      <PageHeader title={title} onBack={onBack} count={searching ? `${songs.length.toLocaleString('en-US')} of ${songsIn(all.length)}` : past ? <b dir="auto">{title}</b> : ''} query={query} onQuery={onQuery} searchRef={searchRef} onLeave={list}
        onDown={(play) => { if (!songs.length) return false; selection.selectSingle(0); list(); if (play) on.playFrom(songs[0]); return true; }}>
        {sort && <button className="nx-drop nx-drop--sort" aria-haspopup="menu" title="Sort" onClick={(e) => onSortMenu(e.currentTarget.getBoundingClientRect())}>{sort.field === 'manual' ? firstSort : sortLabel(sort)}</button>}
      </PageHeader>
      {chosen.length > 1 && <Chosen songs={chosen} on={on} />}
      {album ? <>
        <div className="nx-left"><BigCover key={album.id} album={album} size={cover} from={from} />{words}</div>
        <div className="nx-songs nx-page-in">{songList(null)}</div>
      </> : songList(<>
        {tall > 0 && <CoverRoom {...room} apiRef={roomRef} albums={covers} label="Albums" place={place} opens home={covers[0]} setLight={setLight} />}
        {words}
        {sort && songs.length > 0 && <Headings sort={sort} onSort={onSort} columns={columns} />}
      </>)}
      {!album && <div className="nx-grip nx-grip--top" aria-hidden="true" />}
    </main>
  );
}
