import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import '../ui/ui.css';
import './dock.css';
import { coverFromName, coverFromUrl } from '../coverImage.js';
import { dockColor } from './dockColor.js';
import { useWindowDrag } from './useWindowDrag.js';
import { IconButton } from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import { formatTime } from '../../trackUtils.js';

// The whole app of the Dock player's window (main.jsx mounts it for ?strip=1&dock=1): the song beside
// the Mac's Dock. The window is exactly as large as what shows, and its height is the Dock's
// (electron/dockPlace.mjs), so everything here is sized from that. Like the old strip it plays nothing:
// the hidden main window tells it what is on ('strip:state') and does what is pressed ('strip:command').
// No moving picture: one colour of the cover. It draws only when something changes.
const EMPTY = { track: null, isPlaying: false, currentTime: 0, duration: 0, isShuffle: false, repeatMode: 'off' };
const SEEK_STEP = 5;
const api = window.electronAPI;
const send = (cmd, value) => api?.stripCommand?.(cmd, value);
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

// A title too long for its place slides to its end and back once: when the song comes on, and when it
// is pointed at. Otherwise it rests, cut off with dots.
function Title({ text }) {
  const ref = useRef(null);
  const [slide, setSlide] = useState(0); // how far, in px; 0 at rest
  const go = () => {
    const el = ref.current, calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const over = el.scrollWidth - el.clientWidth;
    if (!calm && over > 2) setSlide(over * (getComputedStyle(el).direction === 'rtl' ? 1 : -1));
  };
  useEffect(() => { const t = setTimeout(go, 900); return () => clearTimeout(t); }, []);
  return (
    <h1 ref={ref} dir="auto" title={text} data-slide={slide ? '' : undefined} onPointerEnter={() => { if (!slide) go(); }}>
      <span style={slide ? { '--slide': `${slide}px`, animationDuration: `${2.4 + Math.abs(slide) / 40}s` } : undefined} onAnimationEnd={() => setSlide(0)}>{text}</span>
    </h1>
  );
}

export default function DockApp() {
  const [state, setState] = useState(EMPTY);
  const [color, setColor] = useState(null);
  const [drag, setDrag] = useState(null); // the song's line while it is dragged, in seconds
  useEffect(() => {
    const off = api?.onStripState?.((s) => setState({ ...EMPTY, ...s, heard: true }));
    api?.getStripState?.().then((s) => { if (s) setState((cur) => (cur === EMPTY ? { ...EMPTY, ...s, heard: true } : cur)); }).catch(() => {});
    return off;
  }, []);
  const { track, isPlaying, currentTime, duration, isShuffle, repeatMode } = state;

  const thumb = track?.thumb, name = track ? `${track.title} ${track.artist}` : 'Sonus';
  useEffect(() => {
    let on = true;
    const own = () => coverFromName(name);
    (thumb ? coverFromUrl(thumb, 32).catch(own) : Promise.resolve(own())).then((cover) => { if (on) setColor(dockColor(cover.color)); cover.source.close?.(); });
    return () => { on = false; };
  }, [thumb, name]);
  const ready = state.heard && !!color;
  useLayoutEffect(() => { if (ready) api?.dockReady?.(); }, [ready]);

  const at = drag ?? Math.min(currentTime || 0, duration || 0);
  const seekTo = (t) => { setDrag(null); setState((s) => ({ ...s, currentTime: t })); send('seek', t); };
  const full = () => api?.exitStripMode?.();

  const onKey = useRef(null);
  onKey.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const keys = {
      Escape: full,
      ArrowLeft: () => duration && seekTo(clamp(at - SEEK_STEP, 0, duration)),
      ArrowRight: () => duration && seekTo(clamp(at + SEEK_STEP, 0, duration)),
      ' ': e.target.closest?.('button') ? null : () => !e.repeat && send('play'),
    };
    if (!keys[e.key]) return;
    e.preventDefault(); e.stopPropagation();
    keys[e.key]();
  };
  useEffect(() => {
    const on = (e) => onKey.current(e), no = (e) => e.preventDefault();
    window.addEventListener('keydown', on, true);
    window.addEventListener('dragover', no); window.addEventListener('drop', no); // (a file dropped here must not replace the page)
    return () => { window.removeEventListener('keydown', on, true); window.removeEventListener('dragover', no); window.removeEventListener('drop', no); };
  }, []);

  const move = useWindowDrag();
  const title = track?.title || (track ? 'Unknown title' : 'Nothing playing');
  const repeat = repeatMode === 'one' ? 'Repeat this song' : 'Repeat';
  return (
    <main className="dk nx-ui" style={{ '--color': color ?? undefined }} {...move}
      onMouseDown={(e) => { if (e.target.closest('button')) e.preventDefault(); }}
      onContextMenu={(e) => { e.preventDefault(); api?.dockMenu?.(); }}>
      <button className="dk-cover" aria-label="Full window" title="Full window" onClick={full}>
        {thumb ? <img src={thumb} alt="" draggable={false} /> : <Icon name="note" />}
        <span><Icon name="grow" /></span>
      </button>
      <section className="dk-song" aria-label="Now playing">
        <Title key={track?.filePath ?? 'none'} text={title} />
        {track && <p dir="auto">{track.artist || 'Unknown artist'}</p>}
        <input className="dk-line" type="range" min="0" max={duration || 1} step="0.01" value={at} disabled={!track || !duration} aria-label="Place in the song" aria-valuetext={`${formatTime(at)} of ${formatTime(duration || 0)}`}
          style={{ '--v': `${duration ? (at / duration) * 100 : 0}%` }}
          onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={(e) => { if (drag !== null) seekTo(Number(e.target.value)); }} onPointerCancel={() => setDrag(null)} />
      </section>
      <div className="dk-buttons">
        <IconButton name="shuffle" label="Shuffle" aria-pressed={!!isShuffle} onClick={() => send('shuffle')} />
        <IconButton name="previous" label="Previous" disabled={!track} onClick={() => send('prev')} />
        <IconButton name={isPlaying ? 'pause' : 'play'} label={isPlaying ? 'Pause' : 'Play'} data-play onClick={() => send('play')} />
        <IconButton name="next" label="Next" disabled={!track} onClick={() => send('next')} />
        <IconButton name="repeat" label={repeat} aria-pressed={repeatMode !== 'off'} data-repeat={repeatMode} onClick={() => send('repeat')} />
      </div>
    </main>
  );
}
