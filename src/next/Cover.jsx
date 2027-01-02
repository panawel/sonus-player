import { colorsFromName } from './coverImage.js';

// An album's cover in the page; one without a picture has its own soft colours and its name.
export default function Cover({ album, src = album.thumb, words = true, className = '', ...rest }) {
  return (
    <span className={`nx-cover ${className}`} data-missing={album.missing || undefined} style={src ? undefined : { background: colorsFromName(album.light) }} {...rest}>
      {src ? <img src={src} alt="" draggable={false} /> : words && <><b dir="auto">{album.title}</b><i dir="auto">{album.artist}</i></>}
    </span>
  );
}
