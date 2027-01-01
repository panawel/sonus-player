// Now Playing's seek bar with its two times, on its own so that the time passing re-renders this and
// nothing around it (playbackClock.js). `narrow` is the phone-width version: no hover bubble.
import { useState } from 'react';
import cx from 'classnames';
import { usePlaybackTime } from './playbackClock.js';

export default function NowPlayingSeek({ duration, formatTime, onSeekChange, onSeekMouseDown, onSeekMouseUp, onSeekBarClick, narrow = false }) {
  const { shown, seeking } = usePlaybackTime();
  const [hovered, setHovered] = useState(false);
  const [hoverTime, setHoverTime] = useState(null);
  const progress = `${duration ? (shown / duration) * 100 : 0}%`;
  const input = {
    type: 'range', min: '0', max: duration || 100, value: shown,
    onChange: onSeekChange, onMouseDown: onSeekMouseDown, onMouseUp: onSeekMouseUp, onTouchStart: onSeekMouseDown, onTouchEnd: onSeekMouseUp,
  };
  const times = { display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--chrome-text-dim)', fontVariantNumeric: 'tabular-nums' };

  if (narrow) {
    return (
      <div style={{ flexShrink: 0, marginBottom: 8 }}>
        <input {...input} className="clickable top-progress-bar top-progress-bar--hovered top-progress-bar--narrow wow-slider" style={{ '--progress': progress }} />
        <div style={{ ...times, marginTop: 2 }}>
          <span>{formatTime(shown)}</span>
          <span>{formatTime(duration)}</span>
        </div>
      </div>
    );
  }

  const timeAt = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * duration;
  };
  const tipTime = seeking ? shown : hoverTime;
  return (
    <div
      style={{ position: 'relative', height: 20, marginBottom: 26 }}
      onClick={(e) => { e.stopPropagation(); if (duration) onSeekBarClick(timeAt(e)); }}
      onMouseMove={(e) => { if (duration) setHoverTime(timeAt(e)); }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => { setHovered(false); setHoverTime(null); }}
    >
      <input
        {...input}
        onClick={(e) => e.stopPropagation()}
        className={cx('clickable top-progress-bar wow-slider', { 'top-progress-bar--hovered': hovered || seeking })}
        style={{ position: 'absolute', top: 9, left: 0, right: 0, '--progress': progress }}
      />
      {(seeking || (hovered && hoverTime !== null)) && duration > 0 && (
        <div style={{
          position: 'absolute', bottom: '100%', marginBottom: 6,
          left: `${tipTime / (duration || 1) * 100}%`, transform: 'translateX(-50%)',
          background: 'rgba(0,0,0,0.75)', color: '#fff', fontSize: 11, fontWeight: 500,
          padding: '2px 6px', borderRadius: 4, pointerEvents: 'none', whiteSpace: 'nowrap',
        }}>
          {formatTime(tipTime)}
        </div>
      )}
      <div style={{ ...times, position: 'absolute', top: 15, left: 0, right: 0, pointerEvents: 'none' }}>
        <span>{formatTime(shown)}</span>
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  );
}
