import { useEffect, useMemo, useRef, useState } from 'react';
import '../ui/ui.css';
import './small.css';
import { useStage } from '../useStage.js';
import { smallLayout } from './smallLayout.js';
import { playbackClock } from '../../playbackClock.js';
import { IconButton } from '../ui/Button.jsx';
import { SongSeek } from '../ui/Lines.jsx';

// The whole app of the small player's window (main.jsx mounts it for ?small=). It has no library and
// no <audio>: the main window, hidden meanwhile, plays and tells it what is on (useSmallFeed.js).
const COVER_PX = 1000; // twice the widest a cover gets here
const EMPTY = { track: null, isPlaying: false, duration: 0, volume: 1, isShuffle: false, repeatMode: 'off' };
const params = new URLSearchParams(window.location.search);
const size = params.get('small') || 'card';
const glass = params.has('glass');
const api = window.electronAPI;
const send = (cmd, value) => api?.smallCommand?.(cmd, value);

export default function SmallApp() {
  const [song, setSong] = useState(EMPTY);
  const beat = useRef(0);
  useEffect(() => {
    const take = { song: (s) => setSong({ ...EMPTY, ...s }), time: (t) => playbackClock.report(t), level: (l) => { beat.current = l; } };
    const off = api?.onSmallTold?.((kind, value) => take[kind]?.(value));
    api?.getSmallTold?.().then((told) => { for (const [kind, value] of Object.entries(told)) take[kind]?.(value); }).catch(() => {});
    return off;
  }, []);

  const cardRef = useRef(null), canvasRef = useRef(null), textRef = useRef(null);
  const [box, setBox] = useState(null);
  useEffect(() => { const c = cardRef.current; setBox({ w: c.clientWidth, h: c.clientHeight }); }, []);
  const stageSize = useMemo(() => box ?? { w: 1, h: 1 }, [box]);
  const { track, isPlaying, duration } = song;
  const drawn = useStage({
    canvasRef, textRef, track, isPlaying, active: !!box, panel: null, page: false, size: stageSize,
    layout: smallLayout, level: () => beat.current, coverPx: COVER_PX,
  });
  useEffect(() => { if (!isPlaying) beat.current = 0; }, [isPlaying]);

  const seekEnd = (e) => { const t = Number(e.target.value); playbackClock.endSeek(t); send('seek', t); };
  const title = track?.title || 'Nothing playing';
  return (
    <main ref={cardRef} className="sm nx-ui" data-size={size} data-glass={glass || undefined}>
      <canvas ref={canvasRef} className="sm-stage" aria-hidden="true" />
      {!drawn && track?.thumb && <img className="sm-plain" src={track.thumb} alt="" />}
      <section className="sm-song" aria-label="Now playing">
        <div ref={textRef} className="sm-words">
          <h1 dir="auto" title={title}>{title}</h1>
          <p dir="auto">{track ? track.artist || 'Unknown artist' : 'Pick a song in the big window'}</p>
        </div>
        <SongSeek duration={track ? duration : 0} disabled={!track} onDown={() => playbackClock.startSeek()} onChange={(e) => playbackClock.dragTo(Number(e.target.value))} onUp={seekEnd} />
        <div className="sm-buttons">
          <IconButton name="previous" label="Previous" disabled={!track} onClick={() => send('prev')} />
          <IconButton name={isPlaying ? 'pause' : 'play'} label={isPlaying ? 'Pause' : 'Play'} data-play onClick={() => send('play')} />
          <IconButton name="next" label="Next" disabled={!track} onClick={() => send('next')} />
        </div>
      </section>
    </main>
  );
}
