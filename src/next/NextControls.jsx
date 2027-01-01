import { memo } from 'react';
import { usePlaybackTime } from '../playbackClock.js';
import { formatTime } from '../trackUtils.js';
import Icon from './icons.jsx';

// The place in the song. On its own, because it is the only thing that changes as the song plays.
export function Seek({ duration, disabled, onChange, onDown, onUp }) {
  const { shown } = usePlaybackTime();
  const max = duration || 0;
  const at = Math.min(shown, max);
  return (
    <div className="nx-seek">
      <span>{max ? formatTime(at) : '0:00'}</span>
      <input type="range" min="0" max={max || 1} step="0.01" value={at} disabled={disabled} aria-label="Place in the song" aria-valuetext={`${formatTime(at)} of ${formatTime(max)}`}
        style={{ '--v': `${max ? (at / max) * 100 : 0}%` }}
        onPointerDown={onDown} onChange={onChange} onPointerUp={onUp} onPointerCancel={onUp} />
      <span>{max ? `-${formatTime(Math.max(0, max - at))}` : '0:00'}</span>
    </div>
  );
}

const REPEAT = { off: 'Repeat is off', all: 'Repeating the list', one: 'Repeating this song' };

export const Buttons = memo(function Buttons({ hasTrack, isPlaying, isShuffle, repeatMode, favourite, panel, hasLyrics, volume,
  onPlay, onNext, onPrevious, onShuffle, onRepeat, onFavourite, onLyrics, onSongs, onMore, onVolume, onMute }) {
  const btn = (name, label, onClick, props) => <button className={`nx-b nx-b--${name}`} aria-label={label} title={label} onClick={onClick} {...props}><Icon name={name} /></button>;
  return (
    <div className="nx-buttons">
      <div className="nx-buttons-l">
        {btn(volume > 0 ? 'volume' : 'mute', volume > 0 ? 'Mute' : 'Sound on', onMute)}
        <input type="range" min="0" max="1" step="0.01" value={volume} aria-label="Volume" style={{ '--v': `${volume * 100}%` }} onChange={(e) => onVolume(Number(e.target.value))} />
      </div>
      <div className="nx-buttons-c">
        {btn('shuffle', isShuffle ? 'Shuffle is on' : 'Shuffle is off', onShuffle, { 'aria-pressed': isShuffle })}
        {btn('previous', 'Previous', onPrevious, { disabled: !hasTrack })}
        {btn(isPlaying ? 'pause' : 'play', isPlaying ? 'Pause' : 'Play', onPlay, { 'data-play': true })}
        {btn('next', 'Next', onNext, { disabled: !hasTrack })}
        {btn('repeat', REPEAT[repeatMode], onRepeat, { 'aria-pressed': repeatMode !== 'off', 'data-repeat': repeatMode })}
      </div>
      <div className="nx-buttons-r">
        {btn('heart', favourite ? 'Remove from Favourites' : 'Add to Favourites', onFavourite, { 'aria-pressed': favourite, disabled: !hasTrack })}
        {btn('lyrics', hasLyrics ? 'Lyrics' : 'This song has no lyrics', onLyrics, { 'aria-pressed': panel === 'lyrics', disabled: !hasLyrics })}
        {btn('songs', 'Songs', onSongs, { 'aria-pressed': panel === 'songs' })}
        {btn('more', 'More', onMore, { disabled: !hasTrack, 'aria-haspopup': 'menu' })}
      </div>
    </div>
  );
});
