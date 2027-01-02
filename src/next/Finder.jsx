import { useId, useMemo, useState } from 'react';
import { highlightParts, searchWords } from '../librarySearch.js';
import Dialog from './ui/Dialog.jsx';
import Field from './ui/Field.jsx';
import Chip from './ui/Chip.jsx';
import Cover from './Cover.jsx';
import { Thumb } from './SongRow.jsx';
import { browse, findAll, foundSongs } from './finder.js';

const Words = ({ text, words }) => <b dir="auto">{highlightParts(text, words)?.map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text)) ?? text}</b>;

// Search everything (⌘K): artists, albums, songs, and pages nothing else leads to. Return opens, or plays
// a song and then the others found; ⌘Return shows the song among all songs.
export default function Finder({ library, places, onOpen, onPlay, onShow, onAll, onClose }) {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const id = useId();
  const words = useMemo(() => searchWords(query), [query]);
  const sections = useMemo(() => findAll(library, query, places), [library, query, places]);
  const around = useMemo(() => browse(library), [library]);
  const items = sections.flatMap((s) => [...s.items, ...(s.all > s.items.length ? [{ type: 'all', id: 'all', name: `Show all ${s.all.toLocaleString('en-US')} songs` }] : [])]);
  const on = Math.min(at, items.length - 1);
  const pick = (it, other) => {
    if (!it) return;
    onClose();
    if (it.type === 'all') onAll(query);
    else if (it.type !== 'song') onOpen(it);
    else if (other) onShow(it.id);
    else onPlay(foundSongs(library, query), it.song, query.trim());
  };
  const onFieldKey = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && items.length) setAt((on + step + items.length) % items.length);
    else if (e.key === 'ArrowDown') e.currentTarget.closest('.nx-pane').querySelector('.nx-chip')?.focus();
    else if (e.key === 'Enter') pick(items[on], e.metaKey);
    else return;
    e.preventDefault();
  };
  // (between the chips the arrows go as they stand, and up from the first is the field again)
  const onChipKey = (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    const chips = [...e.currentTarget.querySelectorAll('.nx-chip')], next = chips.indexOf(document.activeElement) + step;
    (next < 0 ? e.currentTarget.closest('.nx-pane').querySelector('input') : chips[Math.min(next, chips.length - 1)])?.focus();
    e.preventDefault();
  };
  let n = -1;
  const row = (it) => {
    const i = ++n;
    return (
      <div key={`${it.type} ${it.id}`} id={`${id}-${i}`} role="option" aria-selected={i === on} className="nx-hit" data-type={it.type} onPointerMove={() => setAt(i)} onClick={(e) => pick(it, e.metaKey)}
        ref={i === on ? (el) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined}>
        {it.song ? <Thumb song={it.song} /> : it.album ? <Cover album={it.album} words={false} /> : null}
        <Words text={it.name} words={it.type === 'all' ? [] : words} />{it.sub && <span dir="auto">{it.sub}</span>}
        {i === on && <i aria-hidden="true">{it.type === 'song' ? 'Play' : 'Open'}</i>}
      </div>
    );
  };
  return (
    <Dialog label="Search everything" className="nx-finder" onClose={onClose} onKeyDown={(e) => { if (e.metaKey && e.key.toLowerCase() === 'k') { e.preventDefault(); onClose(); } }}>
      <Field search label="Search everything" placeholder="Artists, albums, songs" value={query} onChange={(v) => { setQuery(v); setAt(0); }} onKeyDown={onFieldKey} onLeave={onClose}
        input={{ autoFocus: true, role: 'combobox', 'aria-expanded': items.length > 0, 'aria-controls': `${id}-list`, 'aria-autocomplete': 'list', 'aria-activedescendant': items.length ? `${id}-${on}` : undefined }} />
      <p className="nx-hidden" role="status">{words.length ? (items.length ? `${items.length} found` : 'Nothing found') : ''}</p>
      {words.length ? (
        <div id={`${id}-list`} role="listbox" aria-label="Found" className="nx-hits scrollable">
          {sections.map((s) => (
            <div key={s.title} role="group" aria-label={s.title}><h2 aria-hidden="true">{s.title}</h2>
              {s.items.map(row)}{s.all > s.items.length && row({ type: 'all', id: 'all', name: `Show all ${s.all.toLocaleString('en-US')} songs` })}
            </div>
          ))}
          {!items.length && <p>Nothing matches “{query.trim()}”</p>}
        </div>
      ) : around.length > 0 && (
        <div className="nx-around scrollable" onKeyDown={onChipKey}>
          {around.map((g) => <section key={g.type} aria-label={g.title}><h2>{g.title}</h2><div>{g.items.map((x) => <Chip key={x.id} count={x.songs.length} onClick={() => { onClose(); onOpen({ type: g.type, id: x.id }); }}>{x.name}</Chip>)}</div></section>)}
        </div>
      )}
    </Dialog>
  );
}
