import { useEffect, useMemo, useState } from 'react';
import { version } from '../../../package.json';
import { fetchCover, searchOnline } from './onlineSearch.js';
import { offeredBy } from './form.js';
import FindSheet, { Waiting } from './FindSheet.jsx';

const SAY = {
  asking: ['Looking for this song…'],
  none: ['Nothing was found', 'Try another spelling of the title or the artist.'],
  offline: ['No answer', 'Is this Mac connected to the internet?'],
};

// Details found online: the results on the left, and for the one chosen, old beside new. Each line can
// be left out. Nothing reaches the form before "Use", nor the file before Save.
export default function FindDetails({ fields, untitled, cover, onUse, onClose }) {
  const [tries, setTries] = useState(0);
  const [{ status, results }, setFound] = useState({ status: 'asking', results: [] });
  const [at, setAt] = useState(0);
  const [without, setWithout] = useState(() => new Set());
  const [taking, setTaking] = useState(false);
  const [noCover, setNoCover] = useState(() => new Set()); // results whose cover doesn't load

  const title = fields.title || (fields.artist ? '' : untitled), artist = fields.artist;
  useEffect(() => {
    const stop = new AbortController();
    setFound({ status: 'asking', results: [] });
    searchOnline({ title, artist }, { version, signal: stop.signal }).then((r) => { if (!stop.signal.aborted) setFound(r); });
    return () => stop.abort();
  }, [title, artist, tries]);

  const result = results[at];
  const offered = useMemo(() => (result ? offeredBy(result, fields) : []), [result, fields]);
  const picture = result?.artworkUrl && !noCover.has(at) ? result.artworkUrl : null;
  const keys = [...(picture ? ['picture'] : []), ...offered.map((o) => o.key)];
  const taken = keys.filter((k) => !without.has(k));
  const flip = (key) => setWithout((w) => { const next = new Set(w); if (!next.delete(key)) next.add(key); return next; });
  const choose = (i) => { setAt(i); setWithout(new Set()); };

  const use = async () => {
    setTaking(true);
    const data = taken.includes('picture') ? await fetchCover(picture) : null;
    onUse({ fields: Object.assign({}, ...offered.filter((o) => taken.includes(o.key)).map((o) => o.set)), picture: data, result });
  };

  if (status !== 'found') return <FindSheet title="Search online" onClose={onClose}><Waiting text={SAY[status]?.[0] ?? ''} more={SAY[status]?.[1]} onRetry={status === 'offline' ? () => setTries((n) => n + 1) : null} /></FindSheet>;
  return (
    <FindSheet title="Search online" onClose={onClose} use={taking ? 'Getting the cover…' : taken.length ? `Use ${taken.length} ${taken.length === 1 ? 'detail' : 'details'}` : 'Use'} onUse={taken.length && !taking ? use : null}>
      <div className="te-two" data-kind="details">
        <div className="te-results scrollable" role="listbox" aria-label="Results" tabIndex={0}
          onKeyDown={(e) => { const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (!by) return; e.preventDefault(); const to = Math.min(results.length - 1, Math.max(0, at + by)); choose(to); e.currentTarget.children[to].scrollIntoView({ block: 'nearest' }); }}>
          {results.map((r, i) => (
            <div key={i} role="option" aria-selected={i === at} onClick={() => choose(i)}>
              <i>{r.artworkUrl && !noCover.has(i) && <img src={r.artworkUrl} alt="" loading="lazy" onError={() => setNoCover((s) => new Set(s).add(i))} />}</i>
              <span dir="auto"><b>{r.title}</b>{[r.artist, r.album, r.year].filter(Boolean).join(', ')}</span>
            </div>
          ))}
        </div>
        <div className="te-compare scrollable" key={at}>
          {picture && (
            <label data-key="picture">
              <input type="checkbox" checked={!without.has('picture')} onChange={() => flip('picture')} />
              <b>Cover</b>
              <i>{cover ? <img src={cover} alt="The cover it has" /> : 'None'}</i>
              <i><img src={picture} alt="The cover found" /></i>
            </label>
          )}
          {offered.map((o) => (
            <label key={o.key} data-key={o.key}>
              <input type="checkbox" checked={!without.has(o.key)} onChange={() => flip(o.key)} />
              <b>{o.label}</b>
              <span dir="auto">{o.old || 'Empty'}</span>
              <span dir="auto">{o.now}</span>
            </label>
          ))}
          {!keys.length && <p>This song already says all of this.</p>}
        </div>
      </div>
    </FindSheet>
  );
}
