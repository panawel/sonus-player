import { memo } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { formatTime, displayValueForColumn } from '../trackUtils.js';
import { highlightParts } from '../librarySearch.js';
import { useFavourite } from '../player/favourites.js';
import Icon from './ui/Icon.jsx';
import { IconButton } from './ui/Button.jsx';

function Lit({ text, words }) {
  if (!words?.length || !text) return text || '';
  return highlightParts(String(text), words).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text));
}

// A song's small cover, or a note where there is none.
export function Thumb({ song, children }) {
  return <div className="nx-thumb">{song?.thumb ? <img src={song.thumb} alt="" draggable={false} /> : <Icon name="note" />}{children}</div>;
}

// One song. Only plain values and callbacks that never change come in, so a row draws again only
// when something of its own did. The buttons are for the pointer; the keyboard has the list's keys.
export const SongRow = memo(function SongRow({ song, index, count, top, current, playing, chosen, above, below, columns, numbers, owner, words, onClick, onDouble, onPlay, onMenu, onHeart }) {
  const loved = useFavourite(song.filePath);
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: song.filePath, data: { song } });
  const point = (e) => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY });
  const stop = (e) => e.stopPropagation();
  return (
    <div ref={setNodeRef} {...listeners} className="nx-row" role="option" id={`song-${index}`} aria-selected={chosen} aria-setsize={count} aria-posinset={index + 1} aria-current={current || undefined}
      aria-label={[song.title, song.artist, loved && 'favourite', song.missing && 'file not found'].filter(Boolean).join(', ')}
      data-missing={song.missing || undefined} data-dragged={isDragging || undefined} data-above={above || undefined} data-below={below || undefined} title={song.missing ? 'File not found. It comes back when its drive is connected.' : undefined}
      style={{ transform: `translateY(${top}px)` }}
      onClick={(e) => onClick(song, index, e)} onDoubleClick={() => onDouble(index)} onContextMenu={(e) => { e.preventDefault(); onMenu(index, point(e)); }}>
      {numbers ? <span className="nx-number">
          {current ? <span className="nx-playing" aria-hidden="true"><i /><i /><i /></span> : parseInt(song.trackNumber, 10) || index + 1}
          <button tabIndex={-1} aria-label={current && playing ? 'Pause' : 'Play'} onPointerDown={stop} onDoubleClick={stop} onClick={(e) => { stop(e); onPlay(index); }}><Icon name={current && playing ? 'pause' : 'play'} /></button>
        </span> : (
        <Thumb song={song}>
          {current && <span className="nx-playing" aria-hidden="true"><i /><i /><i /></span>}
          <button tabIndex={-1} aria-label={current && playing ? 'Pause' : 'Play'} onPointerDown={stop} onDoubleClick={stop} onClick={(e) => { stop(e); onPlay(index); }}><Icon name={current && playing ? 'pause' : 'play'} /></button>
        </Thumb>
      )}
      <div className="nx-name">
        <b dir="auto"><Lit text={song.title} words={words} /></b>
        {(!owner || song.artist !== owner) && <span dir="auto"><Lit text={song.artist || 'Unknown artist'} words={words} /></span>}
      </div>
      {columns.map((c) => <span key={c.id} className="nx-cell" dir="auto"><Lit text={displayValueForColumn(song, c.id)} words={words} /></span>)}
      <IconButton name="heart" label={loved ? 'Remove from Favourites' : 'Add to Favourites'} on={loved} tabIndex={-1} onPointerDown={stop} onDoubleClick={stop} onClick={(e) => { stop(e); onHeart(song); }} />
      <div className="nx-end">
        <time>{formatTime(song.duration)}</time>
        <IconButton name="more" label="More" tabIndex={-1} onPointerDown={stop} onDoubleClick={stop} onClick={(e) => { stop(e); onMenu(index, e.currentTarget.getBoundingClientRect()); }} />
      </div>
    </div>
  );
});
