import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../player/store.js';
import { listsPlayedStore } from '../player/listsPlayed.js';
import { useUpNext } from '../player/upNextStore.js';
import { upcoming } from '../playQueue.js';
import { formatTotalDuration } from '../trackUtils.js';
import { Button } from './ui/Button.jsx';
import Cover from './Cover.jsx';
import CoverRoom from './CoverRoom.jsx';
import { lightOf } from './light.js';
import { stackOf } from './sets.js';
import { dayOf, listenLayout, pickUp, shelvesOf } from './listen.js';
import './listen.css';

const songsIn = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'song' : 'songs'}`;

// Where the music was left: its name, what is left of it, and Play. Follows Up next by itself.
function PickUp({ library, visitors, byPath, song, isPlaying, source, on, onHome }) {
  const { queue, added } = useUpNext();
  const lists = useStore(listsPlayedStore);
  const all = useMemo(() => (visitors.length ? new Map([...byPath, ...visitors.map((t) => [t.filePath, t])]) : byPath), [byPath, visitors]);
  const at = useMemo(() => pickUp({ current: song, source, coming: [...added, ...upcoming(queue)], lists, byPath: all }), [song, source, queue, added, lists, all]);
  const cover = useMemo(() => (song ? null : stackOf(at ? at.songs : library, 1)[0] ?? null), [song, at, library]);
  useEffect(() => { onHome(cover); }, [cover, onHome]);
  const seconds = useMemo(() => (at ? at.songs : library).reduce((s, t) => s + (Number(t.duration) || 0), 0), [at, library]);
  const playing = !!at?.live && isPlaying, title = at ? at.title : 'Play something';
  const many = at?.live ? `${songsIn(at.songs.length)} left` : songsIn((at ? at.songs : library).length);
  return (
    <div className="nx-listen-up nx-page-in">
      <p className="nx-listen-lead">{playing ? 'Playing now' : at ? 'Pick up where you left off' : 'Your music is here'}</p>
      <h2 dir="auto" data-long={title.length > 34 ? 'xl' : title.length > 16 ? 'l' : 's'} title={title}>{title}</h2>
      <p>{many}, {formatTotalDuration(seconds)}</p>
      <div>
        {playing ? <Button kind="main" onClick={on.song}>Show the song</Button> : <Button kind="main" onClick={() => on.pickUp(at)}>{at ? 'Play' : 'Shuffle all'}</Button>}
        <Button onClick={() => on.songs(at)}>{playing ? 'Up next' : 'Show the songs'}</Button>
      </div>
    </div>
  );
}

// The names under the covers. They go where wall.js puts the covers, each time those have moved.
function Names({ items, roomRef, moveRef, place, top }) {
  const ref = useRef(null);
  const move = useCallback(() => {
    const wall = roomRef.current?.wall.current;
    if (!wall || !ref.current) return;
    [...ref.current.children].forEach((el, i) => {
      const t = wall.tile(i), shown = Math.abs(t.a) < 1.1;
      el.style.visibility = shown ? 'visible' : 'hidden';
      if (!shown) return;
      const w = Math.max(96, t.s * 2.1);
      el.style.width = `${Math.round(w)}px`;
      el.style.opacity = Math.max(0, Math.min(1, 1.7 - 1.5 * Math.abs(t.a))).toFixed(2);
      el.style.transform = `translate(${Math.round(t.x - w / 2 - place.left)}px, ${Math.round(Math.min(t.y + t.s + 12 - top, ref.current.offsetHeight - el.offsetHeight))}px)`;
    });
  }, [roomRef, place, top]);
  moveRef.current = move;
  useLayoutEffect(move, [move, items]);
  return <div ref={ref} className="nx-listen-names" aria-hidden="true">{items.map((x) => <div key={x.id}><b dir="auto">{x.title}</b><span dir="auto">{x.artist}</span></div>)}</div>;
}

// Listen, the first page: what to play now. Above, the last list played, its cover in the picture behind;
// below, one shelf of covers with a few choices (listen.js). Nothing here moves or changes by itself.
// `room`: what the covers need (CoverRoom.jsx), or null when this Mac can't draw them: then they are plain
// pictures. `onLit(yes)`: a cover of the shelf lights the room now, and the large one steps back.
export default function Listen({ library, sets, visitors, byPath, song, isPlaying, source, onPlaces, size, left, right, choice, onChoice, room, setLight, onLit, on }) {
  const [day, setDay] = useState(() => dayOf(Date.now())); // (another day: at the next visit, or when the window is come back to)
  useEffect(() => { const on = () => setDay(dayOf(Date.now())); window.addEventListener('focus', on); return () => window.removeEventListener('focus', on); }, []);
  const shelves = useMemo(() => shelvesOf(library, sets, day), [library, sets, day]);
  const shelf = shelves.find((s) => s.id === choice) ?? shelves[0];
  const { tall, names, top, low } = useMemo(() => listenLayout(size), [size]);
  const place = useMemo(() => ({ w: size.w, h: size.h, left, right, top, bottom: size.h - top - tall, row: true }), [size, left, right, top, tall]);
  const roomRef = useRef(null), moveRef = useRef(null), spots = useRef({});
  const [home, setHome] = useState(null);

  const own = song ? lightOf({ songs: [song], thumb: song.thumb ?? null, light: '' }).id : home ? lightOf(home).id : null;
  const light = useCallback((l) => { setLight(l); onLit(!!l && l.id !== own); }, [setLight, onLit, own]);
  useEffect(() => () => onLit(false), [onLit]);
  useEffect(() => { if (!room) { setLight(home ? lightOf(home) : null); } return () => setLight(null); }, [room === null, home, setLight]); // eslint-disable-line react-hooks/exhaustive-deps

  const acts = useMemo(() => ({ play: (x) => on.play(shelf.id, x, shelf.items), open: (x, from) => on.open(shelf.id, x, from), menu: (x, spot) => on.menu(shelf.id, x, spot) }), [on, shelf]);
  const opens = shelf.id !== 'unheard'; // (a song has no page of its own: a click plays it)
  const step = (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by) return;
    e.preventDefault(); e.stopPropagation();
    const next = shelves[shelves.indexOf(shelf) + by];
    if (next) { onChoice(next.id); e.currentTarget.querySelector(`[data-shelf="${next.id}"]`).focus(); }
  };
  return (
    <main className="nx-page nx-listen" aria-label="Listen" data-low={low || undefined} style={{ '--top': `${top}px`, '--tall': `${tall + names}px` }}>
      <header>{onPlaces ? <h1><button className="nx-drop" aria-haspopup="menu" onClick={(e) => onPlaces(e.currentTarget.getBoundingClientRect())}>Listen</button></h1> : <h1 className="nx-hidden-words">Listen</h1>}</header>
      <PickUp {...{ library, visitors, byPath, song, isPlaying, source, on }} onHome={setHome} />
      <div className="nx-listen-tabs" role="tablist" aria-label="Choose what to see" onKeyDown={step}>
        {shelves.map((s) => <button key={s.id} role="tab" data-shelf={s.id} aria-selected={s === shelf} aria-controls="nx-shelf" tabIndex={s === shelf ? 0 : -1} onClick={() => onChoice(s.id)}>{s.label}</button>)}
      </div>
      <div id="nx-shelf" role="tabpanel" aria-label={shelf.label} className="nx-listen-shelf">
        {room ? <>
          <CoverRoom key={shelf.id} {...room} apiRef={roomRef} albums={shelf.items} label={shelf.label} place={place} opens={opens} home={home} setLight={light}
            at={spots.current[shelf.id] ?? 0} onScroll={(x) => { spots.current[shelf.id] = x; }} onMove={() => moveRef.current?.()} on={acts} />
          <Names key={`names ${shelf.id}`} items={shelf.items} roomRef={roomRef} moveRef={moveRef} place={place} top={top} />
        </> : (
          <ul className="nx-listen-plain">
            {shelf.items.map((x) => <li key={x.id}><button onClick={() => (opens ? acts.open(x) : acts.play(x))} onContextMenu={(e) => { e.preventDefault(); acts.menu(x, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }); }}><Cover album={x} words={false} /><b dir="auto">{x.title}</b><span dir="auto">{x.artist}</span></button></li>)}
          </ul>
        )}
      </div>
    </main>
  );
}
