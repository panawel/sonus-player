import { useEffect, useRef } from 'react';
import './sets.css';

// A Set's name as its page's title. A click, or `naming`, makes it a line of text: Return keeps what
// was typed, Escape or nothing typed leaves the name as it was.
export default function SetTitle({ name, naming, onNaming, onRename }) {
  const ref = useRef(null);
  useEffect(() => { if (naming) { ref.current?.focus(); ref.current?.select(); } }, [naming]);
  if (!naming) return <button className="nx-rename" title="Rename" aria-label={`${name}, rename`} onClick={() => onNaming(true)}>{name}</button>;
  const done = (keep) => {
    const typed = ref.current?.value.trim();
    onNaming(false);
    if (keep && typed && typed !== name) onRename(typed);
  };
  const leave = () => setTimeout(() => document.querySelector('.nx-list')?.focus({ preventScroll: true }), 0);
  return <input ref={ref} className="nx-rename" dir="auto" defaultValue={name} aria-label="Name of this Set" maxLength={120} spellCheck={false} autoComplete="off" onBlur={() => done(true)}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { done(true); leave(); } else if (e.key === 'Escape') { done(false); leave(); } }} />;
}
