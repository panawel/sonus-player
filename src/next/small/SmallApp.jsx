import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../ui/ui.css';
import './small.css';
import { useStage } from '../useStage.js';
import { smallLayout } from './smallLayout.js';
import { useWindowDrag } from './useWindowDrag.js';
import { playbackClock } from '../../playbackClock.js';
import { IconButton } from '../ui/Button.jsx';
import { SongSeek } from '../ui/Lines.jsx';
import Icon from '../ui/Icon.jsx';
import '../lyrics.css';
import TimedLyrics from '../TimedLyrics.jsx';
import { useTimedLyrics } from '../useTimedLyrics.js';
import LyricsSpotlight from '../../LyricsSpotlight.jsx';
import { isRTL } from '../../audioUtils.js';

// The whole app of the small player's window (main.jsx mounts it for ?small=). It has no library and
// no <audio>: the main window, hidden meanwhile, plays and tells it what is on (useSmallFeed.js), and
// what is pressed here goes back to it. The window itself is electron/smallPlayer.mjs.
const COVER_PX = 1000; // twice the widest a cover gets here
const VOLUME_MS = 4000; // the volume line stays this long after it was last used
const SEEK_STEP = 5, VOLUME_STEP = 0.05;
const EMPTY = { track: null, isPlaying: false, duration: 0, volume: 1, isShuffle: false, repeatMode: 'off' };
const params = new URLSearchParams(window.location.search);
const glass = params.has('glass');
const OPENED = { size: params.get('small') || 'card', look: params.get('look') || 'full', lyrics: params.has('lyrics') };
const api = window.electronAPI;
const send = (cmd, value) => api?.smallCommand?.(cmd, value);
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

export default function SmallApp() {
  const [song, setSong] = useState(EMPTY);
  const [inside, setInside] = useState(false); // the pointer is over the window (main watches it)
  const [shape, setShape] = useState(OPENED); // the size, the look and the lyrics: main keeps them (smallPlayer.mjs)
  const { size, look } = shape;
  const beat = useRef(0);
  useEffect(() => {
    const take = {
      song: (s) => setSong({ ...EMPTY, ...s, heard: true }), time: (t) => playbackClock.report(t),
      level: (l) => { beat.current = l; }, inside: (on) => setInside(!!on), shape: setShape,
    };
    const off = api?.onSmallTold?.((kind, value) => take[kind]?.(value));
    api?.getSmallTold?.().then((told) => { for (const [kind, value] of Object.entries(told)) take[kind]?.(value); }).catch(() => {});
    return off;
  }, []);
  const { track, isPlaying, duration, volume } = song;
  useEffect(() => { if (!isPlaying) beat.current = 0; }, [isPlaying]);
  const timed = useTimedLyrics(track?.filePath ?? null);
  const hasLyrics = !!track?.lyrics?.trim() || !!timed.lines;
  const lyrics = shape.lyrics && hasLyrics && size !== 'compact'; // (a song without any shows its cover)

  // ── The picture ────────────────────────────────────────────────────────────
  const cardRef = useRef(null), canvasRef = useRef(null), textRef = useRef(null);
  const [box, setBox] = useState(null);
  useEffect(() => {
    const c = cardRef.current, measure = () => setBox((b) => (b?.w === c.clientWidth && b.h === c.clientHeight ? b : { w: c.clientWidth, h: c.clientHeight }));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(c);
    return () => watch.disconnect();
  }, []);
  // The window opens once its picture has the song's cover (or has none to wait for).
  const ready = () => requestAnimationFrame(() => requestAnimationFrame(() => api?.smallReady?.()));
  const { ok: drawn } = useStage({
    canvasRef, textRef, track, isPlaying, active: !!box, panel: null, page: false, size: useMemo(() => box ?? { w: 1, h: 1 }, [box]),
    layout: useCallback((at) => smallLayout({ ...at, size, look, lyrics }), [size, look, lyrics]), level: () => beat.current, coverPx: COVER_PX, onCover: ready,
  });
  const nothingToDraw = !drawn || (song.heard && !track);
  useEffect(() => { if (nothingToDraw) ready(); }, [nothingToDraw]);
  // (a new size: the window is out of sight until this page has drawn itself in it)
  const fits = !!shape.w && box?.w === shape.w && box.h === shape.h;
  useEffect(() => { if (fits) ready(); }, [fits, size]);

  // ── The volume takes the song's line for a few seconds ─────────────────────
  const [volumeOn, setVolumeOn] = useState(0); // a new number each time it is used
  useEffect(() => {
    if (!volumeOn) return undefined;
    const t = setTimeout(() => setVolumeOn(0), VOLUME_MS);
    return () => clearTimeout(t);
  }, [volumeOn]);
  const setVolume = (v) => { const next = clamp(v, 0, 1); setSong((s) => ({ ...s, volume: next })); send('volume', next); setVolumeOn((n) => n + 1); };

  const seekTo = (t) => { playbackClock.endSeek(t); send('seek', t); };

  const turnPage = (by) => { const words = cardRef.current.querySelector('.lyrics-spot-scroll'); words?.scrollBy({ top: by * words.clientHeight * 0.6 }); };

  // ── Keys ───────────────────────────────────────────────────────────────────
  const onKey = useRef(null);
  onKey.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const at = playbackClock.get().time;
    const keys = {
      Escape: () => api?.smallWindow?.('full'),
      ArrowLeft: () => track && seekTo(clamp(at - SEEK_STEP, 0, duration || 0)),
      ArrowRight: () => track && seekTo(clamp(at + SEEK_STEP, 0, duration || 0)),
      ArrowUp: () => setVolume(volume + VOLUME_STEP),
      ArrowDown: () => setVolume(volume - VOLUME_STEP),
      // (words without times don't move by themselves)
      PageUp: () => turnPage(-1), PageDown: () => turnPage(1),
      // (a button reached with Tab is pressed by Space, as everywhere)
      ' ': e.target.closest?.('button') ? null : () => !e.repeat && send('play'),
    };
    if (!keys[e.key]) return;
    e.preventDefault(); e.stopPropagation();
    keys[e.key]();
  };
  useEffect(() => {
    const on = (e) => onKey.current(e);
    const no = (e) => e.preventDefault(); // (a file dropped here must not replace the page)
    window.addEventListener('keydown', on, true);
    window.addEventListener('dragover', no); window.addEventListener('drop', no);
    return () => { window.removeEventListener('keydown', on, true); window.removeEventListener('dragover', no); window.removeEventListener('drop', no); };
  }, []);

  const drag = useWindowDrag();
  const title = track?.title || (track ? 'Unknown title' : 'Nothing playing');
  const percent = Math.round(volume * 100);
  return (
    <main ref={cardRef} className="sm nx-ui" data-size={size} data-look={look} data-lyrics={lyrics || undefined} data-glass={glass || undefined} data-inside={inside || undefined} {...drag}
      // A pressed button doesn't keep the keyboard: Space right after it still plays and pauses.
      onMouseDown={(e) => { if (e.target.closest('button')) e.preventDefault(); }}
      onContextMenu={(e) => { e.preventDefault(); api?.smallMenu?.(); }}>
      <canvas ref={canvasRef} className="sm-stage" aria-hidden="true" />
      {!drawn && track?.thumb && <img className="sm-plain" src={track.thumb} alt="" draggable={false} />}
      {size !== 'compact' && <div className="sm-lights">
        <button aria-label="Hide the player" title="Hide the player" onClick={() => api?.smallWindow?.('hide')} />
        <button aria-label="Minimise" title="Minimise" onClick={() => api?.smallWindow?.('minimize')} />
        <button aria-label="Full window" title="Full window" onClick={() => api?.smallWindow?.('full')} />
      </div>}
      <section className="sm-song" aria-label="Now playing">
        <div key={`${size} ${look} ${lyrics}`} ref={textRef} className="sm-words" data-long={title.length > 34 ? 'l' : title.length > 16 ? 'm' : undefined}>
          <h1 dir="auto" title={title}>{title}</h1>
          <p dir="auto">{track ? track.artist || 'Unknown artist' : 'Pick a song in the full window'}</p>
        </div>
        {lyrics && <section className="nx-lyrics" aria-label="Lyrics" key={track.filePath}>
          {timed.lines ? <TimedLyrics lines={timed.lines} rtl={isRTL(timed.lines.map((l) => l.text).join(' '))} isPlaying={isPlaying} active onSeek={seekTo} />
            : !timed.waiting && <LyricsSpotlight text={track.lyrics} rtl={isRTL(track.lyrics)} scrollClassName="scrollable" />}
        </section>}
        {volumeOn ? (
          <div className="nx-seek sm-volume">
            <Icon name={percent ? 'volume' : 'mute'} />
            <input type="range" min="0" max="1" step="0.01" value={volume} aria-label="Volume" aria-valuetext={`${percent}%`} style={{ '--v': `${volume * 100}%` }} onChange={(e) => setVolume(Number(e.target.value))} />
            <span>{percent}%</span>
          </div>
        ) : (
          <SongSeek duration={track ? duration : 0} disabled={!track} onDown={() => playbackClock.startSeek()} onChange={(e) => playbackClock.dragTo(Number(e.target.value))} onUp={(e) => seekTo(Number(e.target.value))} />
        )}
        <div className="sm-buttons">
          <div>
            <IconButton name={percent ? 'volume' : 'mute'} label="Volume" aria-expanded={!!volumeOn} onClick={() => setVolumeOn((n) => (n ? 0 : 1))} />
            <IconButton name="lyrics" label={hasLyrics || !track ? 'Lyrics' : 'This song has no lyrics'} on={lyrics} disabled={!hasLyrics} onClick={() => api?.smallWindow?.('lyrics')} />
          </div>
          <IconButton name="previous" label="Previous" disabled={!track} onClick={() => send('prev')} />
          <IconButton name={isPlaying ? 'pause' : 'play'} label={isPlaying ? 'Pause' : 'Play'} data-play onClick={() => send('play')} />
          <IconButton name="next" label="Next" disabled={!track} onClick={() => send('next')} />
          <div>
            <IconButton name="more" label="More" aria-haspopup="menu" onClick={() => api?.smallMenu?.()} />
            <IconButton name="grow" label="Full window" onClick={() => api?.smallWindow?.('full')} />
          </div>
        </div>
      </section>
    </main>
  );
}
