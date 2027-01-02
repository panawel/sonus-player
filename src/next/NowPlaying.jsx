import { IconButton, Button } from './ui/Button.jsx';
import { SongSeek, Volume } from './ui/Lines.jsx';
import { Transport } from './PlayerBar.jsx';
import LyricsSpotlight from '../LyricsSpotlight.jsx';
import TimedLyrics from './TimedLyrics.jsx';
import { useFavourite } from '../player/favourites.js';
import { isRTL } from '../audioUtils.js';

// Long titles are set smaller, so they stay whole in two or three lines.
export function SongName({ title, artist, onArtist }) {
  const long = title.length > 48 ? 'xl' : title.length > 24 ? 'l' : title.length > 13 ? 'm' : 's';
  return <>
    <h1 dir="auto" data-long={long} title={title}>{title}</h1>
    <p dir="auto">{onArtist ? <button onClick={onArtist}>{artist}</button> : artist}</p>
  </>;
}

// The song itself: its name on its own picture (useStage.js draws that), the controls under it, and
// its lyrics beside it (`timed`: useTimedLyrics.js's) or Up next (`children`). `welcome`: there is no
// music yet.
export default function NowPlaying({ song, duration, transport, volume, panel, hasLyrics, timed, active, welcome, inLibrary, canChill, textRef, on, children }) {
  const title = song?.title || (welcome ? 'Your music goes here' : 'Nothing playing');
  const artist = song ? song.artist || 'Unknown artist' : welcome ? 'Drop songs or folders on this window' : 'Pick a song, or press play';
  const path = song?.filePath ?? 'none';
  const loved = useFavourite(path);
  return <>
    <section className="nx-now" aria-label="Now playing">
      <div ref={textRef} className="nx-words">
        <div key={path} className="nx-words-in">
          <SongName title={title} artist={artist} onArtist={song?.artist && inLibrary ? on.artist : null} />
        </div>
        {welcome && !song && <Button kind="main" onClick={on.add}>Add music</Button>}
      </div>
      {(!welcome || song) && <>
        <SongSeek duration={song ? duration : 0} disabled={!song} onChange={on.seek} onDown={on.seekDown} onUp={on.seekUp} />
        <div className="nx-buttons">
          <div className="nx-buttons-l"><Volume value={volume} onChange={on.volume} onMute={on.mute} /></div>
          <div className="nx-buttons-c"><Transport {...transport} /></div>
          <div className="nx-buttons-r">
            <IconButton name="heart" label={loved ? 'Remove from Favourites' : 'Add to Favourites'} on={loved} disabled={!song} onClick={on.heart} />
            <IconButton name="lyrics" label={hasLyrics ? 'Lyrics' : 'This song has no lyrics'} on={panel === 'lyrics'} disabled={!hasLyrics} onClick={on.lyrics} />
            {!welcome && <IconButton name="upnext" label="Up next" on={panel === 'next'} onClick={on.upNext} />}
            {!welcome && <IconButton name="songs" label="Library" onClick={on.library} />}
            <IconButton name="small" label="Small player" disabled={!song} onClick={on.small} />
            <IconButton name="more" label="More" disabled={!song} aria-haspopup="menu" onClick={(e) => on.more(e.currentTarget.getBoundingClientRect())} />
          </div>
        </div>
      </>}
    </section>
    {panel === 'lyrics' && (
      <section className="nx-lyrics nx-panel-in" aria-label="Lyrics" key={path}>
        {timed.lines ? <TimedLyrics lines={timed.lines} rtl={isRTL(timed.lines.map((l) => l.text).join(' '))} isPlaying={transport.isPlaying} active={active} onSeek={on.seekTo} />
          : !timed.waiting && <LyricsSpotlight text={song.lyrics} rtl={isRTL(song.lyrics)} scrollClassName="scrollable" />}
      </section>
    )}
    {/* (Up next has its own buttons in that corner) */}
    {song && canChill && panel !== 'next' && <div className="nx-corner"><Button data-chill onClick={on.chill}>Chill</Button></div>}
    {children}
  </>;
}
