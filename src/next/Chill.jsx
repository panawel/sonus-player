import { useEffect, useState } from 'react';
import ChillScene from '../ChillScene.jsx';
import useChillChrome from '../useChillChrome.js';
import { CHILL_SCENES, getChillScene, loadChillSceneId, saveChillSceneId } from '../chillScenes.js';
import { preloadChillScene } from '../chillPreload.js';
import { coverCache, coverKey } from '../coverCache.js';
import { useFavourite } from '../player/favourites.js';
import { formatTime } from '../trackUtils.js';
import { SongName } from './NowPlaying.jsx';
import { Transport } from './PlayerBar.jsx';
import { Button, IconButton } from './ui/Button.jsx';
import { SongSeek, Volume } from './ui/Lines.jsx';

// The song's full-size cover once it is read and decoded; its small one until then.
function useSharpCover({ filePath, thumb }) {
  const key = coverKey(filePath, thumb);
  const [sharp, setSharp] = useState(null); // { key, url }
  useEffect(() => {
    let on = true;
    if (thumb) coverCache.get(key).then((url) => { if (on && url) setSharp({ key, url }); });
    return () => { on = false; };
  }, [key, thumb]);
  return (sharp?.key === key ? sharp.url : thumb) || null;
}

// Chill Mode: the scenes are ChillScene.jsx's, the same as the old design's, and so are the clock that
// lets everything fade and the scene that is remembered. Only the buttons over them are new. They take
// the song's own place in the window, so nothing jumps on the way in or out.
// `hold`: a menu or a dialog is open over it. `onUp(true)`: the first scene is on screen.
export default function Chill({ song, duration, transport, volume, artworkRgb, isPlaying, hold, on, onUp, onLeave }) {
  const [sceneId, setSceneId] = useState(loadChillSceneId);
  const pick = (id) => { setSceneId(id); saveChillSceneId(id); };
  const { visible } = useChillChrome({ active: true, playing: isPlaying, hold });
  const loved = useFavourite(song.filePath);
  const chrome = (name) => ({ className: `nx-chill ${name}`, 'data-chill-chrome': true, inert: !visible });
  return (
    <ChillScene scene={getChillScene(sceneId)} currentTrack={song} artSrc={useSharpCover(song)} isPlaying={isPlaying} artworkRgb={artworkRgb} duration={duration}
      formatTime={formatTime} onTogglePlay={on.play} onExit={onLeave} exitOnEscape={!hold} chromeVisible={visible} onLoadingChange={(loading) => { if (!loading) onUp(true); }}
      controls={<>
        {/* (after the scene's drag band in the page, or the band would take the pointer from it) */}
        <div {...chrome('nx-corner')}><Button onClick={onLeave}>Leave Chill</Button></div>
        <section {...chrome('nx-now')} aria-label="Now playing">
          <div className="nx-words"><SongName title={song.title} artist={song.artist || 'Unknown artist'} /></div>
          <SongSeek duration={duration} onChange={on.seek} onDown={on.seekDown} onUp={on.seekUp} />
          <div className="nx-buttons">
            <div className="nx-buttons-l"><Volume value={volume} onChange={on.volume} onMute={on.mute} /></div>
            <div className="nx-buttons-c"><Transport {...transport} /></div>
            <div className="nx-buttons-r">
              <IconButton name="heart" label={loved ? 'Remove from Favourites' : 'Add to Favourites'} on={loved} onClick={on.heart} />
              <IconButton name="more" label="More" aria-haspopup="menu" onClick={(e) => on.more(e.currentTarget.getBoundingClientRect())} />
            </div>
          </div>
        </section>
        <div {...chrome('nx-chill-scenes')} role="group" aria-label="Scene">
          {CHILL_SCENES.map((s) => (
            <button key={s.id} data-scene-id={s.id} aria-pressed={s.id === sceneId} onClick={() => pick(s.id)} onPointerEnter={() => preloadChillScene(s)} onFocus={() => preloadChillScene(s)}>
              <img src={s.thumb} alt="" draggable={false} />{s.label}
            </button>
          ))}
        </div>
      </>} />
  );
}
