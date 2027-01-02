import { useEffect, useState } from 'react';
import { version } from '../../../package.json';
import { formatTime } from '../../trackUtils.js';
import { findLyrics } from './lyricsLookup.js';
import FindSheet, { Waiting } from './FindSheet.jsx';

const SAY = {
  asking: ['Looking for timed lyrics…'],
  none: ['No lyrics were found', 'Check the spelling of the title and the artist in Details.'],
  instrumental: ['This song has no words', 'LRCLIB has it as an instrumental.'],
  offline: ['No answer', 'Is this Mac connected to the internet?'],
  busy: ['LRCLIB is busy'],
  failed: ['LRCLIB gave an answer Sonus can’t read', 'Try again later.'],
};
const CHECK = {
  length: (o) => `Its song is ${Math.round(o.diff)} seconds ${o.longer ? 'longer' : 'shorter'}. Check the times.`,
  version: () => 'This may be another version of the song. Check the times.',
  artist: () => 'The artist has another name there. Check the words.',
  title: () => 'The title is a little different. Check the words.',
};

// Lyrics found on LRCLIB (lyricsLookup.js), beside those the song has. Nothing reaches the form
// before "Use these", nor the file before Save.
export default function FindLyrics({ song, other, now, onUse, onClose }) {
  const [tries, setTries] = useState(0);
  const [found, setFound] = useState({ status: 'asking', offers: [] });
  const [at, setAt] = useState(null);
  const [wait, setWait] = useState(0);
  const { title, artist, album, duration } = song;

  useEffect(() => {
    const stop = new AbortController();
    setFound({ status: 'asking', offers: [] });
    findLyrics({ title, artist, album, duration }, { other, version, signal: stop.signal }).then((r) => {
      if (stop.signal.aborted) return;
      setFound(r);
      setWait(r.retryAfter ? Math.ceil(r.retryAfter) : 0);
      const first = r.offers.findIndex((o) => o.selected);
      setAt(first < 0 ? null : first);
    });
    return () => stop.abort();
  }, [title, artist, album, duration, other, tries]);
  useEffect(() => {
    if (!wait) return undefined;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const { status, offers } = found;
  if (status !== 'found') {
    return <FindSheet title="Find timed lyrics" onClose={onClose}><Waiting text={SAY[status]?.[0] ?? ''} more={SAY[status]?.[1]} wait={wait} onRetry={['offline', 'busy', 'failed'].includes(status) ? () => setTries((n) => n + 1) : null} /></FindSheet>;
  }
  const offer = offers[at];
  const note = !offer ? 'Choose one to see it beside the lyrics you have' : offer.kind === 'words' ? 'Only the words: these have no times' : CHECK[offer.check]?.({ ...offer, longer: offer.duration > duration }) ?? 'The same song, and the same length';
  return (
    <FindSheet title="Find timed lyrics" onClose={onClose} use="Use these" onUse={offer ? () => onUse(offer.kind === 'timed' ? { lines: offer.lines, shift: 0 } : { text: offer.text }) : null}>
      <div className="te-offers" role="radiogroup" aria-label="Lyrics found">
        {offers.map((o, i) => (
          <label key={i} title={[o.title, o.artist, o.album].filter(Boolean).join(', ')}>
            <input type="radio" name="offer" checked={i === at} onChange={() => setAt(i)} />
            <b dir="auto">{o.kind === 'timed' ? o.album || o.title : 'Words only'}</b>
            {o.duration > 0 && formatTime(o.duration)}
          </label>
        ))}
      </div>
      <p className="te-note" role="status">{note}</p>
      <div className="te-two" data-kind="lyrics">
        <Words name="Now" lines={now.lines} text={now.text} empty="No lyrics" />
        <Words key={at} name="Found" lines={offer?.lines} text={offer?.text} empty="" />
      </div>
    </FindSheet>
  );
}

function Words({ name, lines, text, empty }) {
  const shown = lines ?? (text?.trim() ? text.trim().split('\n').map((t) => ({ time: null, text: t })) : []);
  return (
    <section aria-label={name}>
      <h2>{name}{shown.length > 0 && !lines && <em>without times</em>}</h2>
      <div className="te-words scrollable" tabIndex={0} data-timed={!!lines || undefined}>
        {shown.map((l, i) => <p key={i}>{lines && <time>{l.time === null ? '' : formatTime(l.time / 1000)}</time>}<span dir="auto">{l.text || '\u00a0'}</span></p>)}
        {!shown.length && empty}
      </div>
    </section>
  );
}
