import { memo } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { IconButton } from './ui/Button.jsx';
import { SongSeek, Volume } from './ui/Lines.jsx';
import { Thumb } from './SongRow.jsx';

const REPEAT = { off: 'Repeat is off', all: 'Repeating the list', one: 'Repeating this song' };

// Shuffle, Previous, Play, Next, Repeat: the same five on every screen.
export const Transport = memo(function Transport({ hasTrack, isPlaying, isShuffle, repeatMode, on }) {
  return <>
    <IconButton name="shuffle" label={isShuffle ? 'Shuffle is on' : 'Shuffle is off'} on={isShuffle} onClick={on.shuffle} />
    <IconButton name="previous" label="Previous" disabled={!hasTrack} onClick={on.previous} />
    <IconButton name={isPlaying ? 'pause' : 'play'} label={isPlaying ? 'Pause' : 'Play'} data-play onClick={on.play} />
    <IconButton name="next" label="Next" disabled={!hasTrack} onClick={on.next} />
    <IconButton name="repeat" label={REPEAT[repeatMode]} on={repeatMode !== 'off'} data-repeat={repeatMode} onClick={on.repeat} />
  </>;
});

// Opens Up next, and takes songs dropped on it.
export function UpNextButton({ on, onClick, onDrop }) {
  const { setNodeRef, isOver } = useDroppable({ id: 'up-next-button', data: { onDrop } });
  return <IconButton ref={setNodeRef} name="upnext" label="Up next" on={on} data-over={isOver || undefined} onClick={onClick} />;
}

// The player at the foot of every Library page.
export default function PlayerBar({ song, duration, transport, volume, on, children }) {
  return (
    <section className="nx-bar nx-glass" aria-label="Player">
      <Thumb song={song} />
      <button className="nx-who" disabled={!song} title={song ? 'Show the song' : undefined} onClick={on.grow}>
        <b dir="auto">{song?.title ?? 'Nothing playing'}</b><span dir="auto">{song ? song.artist || 'Unknown artist' : 'Pick a song, or press play'}</span>
      </button>
      <div className="nx-bar-c"><Transport {...transport} /></div>
      <div className="nx-bar-r">
        <Volume value={volume} onChange={on.volume} onMute={on.mute} />
        {children}
        <IconButton name="grow" label="Show the song" disabled={!song} onClick={on.grow} />
      </div>
      <SongSeek duration={song ? duration : 0} disabled={!song} onChange={on.seek} onDown={on.seekDown} onUp={on.seekUp} />
    </section>
  );
}
