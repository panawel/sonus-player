import { useMemo, useState } from 'react';
import { searchWords, foldText } from '../../librarySearch.js';
import { usePopover } from './usePopover.js';
import Field from './Field.jsx';
import './ui.css';

// A short list to choose one thing from, with a search ("Add to…"). `items`: { id, label, image or
// mark, note }. `onCreate(text)`, when given, offers what was typed as a new one; with `createEmpty` (its
// label, and `createMark`) also when nothing is typed. `title` stands above it all.
export default function Picker({ at, label, items, onPick, onCreate, createLabel = (text) => `New: ${text}`, createEmpty, createMark, title, placeholder, onClose }) {
  const ref = usePopover({ at, onClose, focus: 'input' });
  const [query, setQuery] = useState('');
  const [on, setOn] = useState(0);
  const shown = useMemo(() => {
    const words = searchWords(query), text = query.trim();
    const list = items.filter((it) => { const l = foldText(it.label); return words.every((w) => l.includes(w)); });
    if (onCreate && createEmpty && !text) return [...list, { id: null, label: createEmpty, mark: createMark, create: '' }];
    return onCreate && text && !items.some((it) => foldText(it.label) === foldText(text)) ? [...list, { id: null, label: createLabel(text), mark: createMark, create: text }] : list;
  }, [items, query, onCreate, createLabel, createEmpty, createMark]);
  const at1 = Math.min(on, shown.length - 1);
  const pick = (it) => { if (!it) return; onClose(); if (it.create !== undefined) onCreate(it.create); else onPick(it); };
  const onKeyDown = (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown') setOn(Math.min(at1 + 1, shown.length - 1));
    else if (e.key === 'ArrowUp') setOn(Math.max(at1 - 1, 0));
    else if (e.key === 'Enter') pick(shown[at1]);
    else if (e.key === 'Tab') onClose();
    else return;
    e.preventDefault();
  };
  return (
    <div ref={ref} className="nx-menu nx-picker" role="dialog" aria-label={label} onKeyDown={(e) => e.stopPropagation()}>
      {title && <h2>{title}</h2>}
      <Field search label={label} placeholder={placeholder} value={query} onChange={(v) => { setQuery(v); setOn(0); }} onKeyDown={onKeyDown} onLeave={onClose} />
      <div role="listbox" aria-label={label}>
        {shown.map((it, i) => (
          <button key={it.id ?? 'new'} role="option" aria-selected={i === at1} tabIndex={-1} onPointerMove={() => setOn(i)} onClick={() => pick(it)}
            ref={i === at1 ? (el) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined}>
            {it.mark}{it.image && <img src={it.image} alt="" />}<span dir="auto">{it.label}</span>{it.note && <small>{it.note}</small>}
          </button>
        ))}
        {!shown.length && <p>Nothing matches</p>}
      </div>
    </div>
  );
}
