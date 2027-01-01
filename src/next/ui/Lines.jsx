// The two lines one drags along: the place in a song, and the volume. Plain values in, callbacks out.
import { memo } from 'react';
import { usePlaybackTime } from '../../playbackClock.js';
import { formatTime } from '../../trackUtils.js';
import { IconButton } from './Button.jsx';
import './ui.css';

export function Seek({ at, duration, disabled, onChange, onDown, onUp }) {
  const max = duration || 0;
  const now = Math.min(at || 0, max);
  return (
    <div className="nx-seek">
      <span>{max ? formatTime(now) : '0:00'}</span>
      <input type="range" min="0" max={max || 1} step="0.01" value={now} disabled={disabled} aria-label="Place in the song" aria-valuetext={`${formatTime(now)} of ${formatTime(max)}`}
        style={{ '--v': `${max ? (now / max) * 100 : 0}%` }}
        onPointerDown={onDown} onChange={onChange} onPointerUp={onUp} onPointerCancel={onUp} />
      <span>{max ? `-${formatTime(Math.max(0, max - now))}` : '0:00'}</span>
    </div>
  );
}

// The same, following the song that plays here. On its own, because it is the only thing that
// changes as the song plays.
export function SongSeek(props) {
  const { shown } = usePlaybackTime();
  return <Seek at={shown} {...props} />;
}

export const Volume = memo(function Volume({ value, onChange, onMute }) {
  return (
    <div className="nx-volume">
      <IconButton name={value > 0 ? 'volume' : 'mute'} label={value > 0 ? 'Mute' : 'Sound on'} onClick={onMute} />
      <input type="range" min="0" max="1" step="0.01" value={value} aria-label="Volume" style={{ '--v': `${value * 100}%` }} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
});
