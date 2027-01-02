import { useMemo, useRef, useState } from 'react';
import { Button, IconButton } from './ui/Button.jsx';
import { FormField } from './ui/FormField.jsx';
import { LABELS } from './tags/form.js';
import { dataUrlOf } from './tags/onlineSearch.js';
import { FIX_FIELDS, changeOf, fixWords, nowSays, songsOf } from './care.js';
import './care.css';

const IMAGES = 'image/jpeg, image/png';

// One change for the chosen songs, beside their list: an empty line stays as each song has it, and only
// what is typed is written. `songs`: the chosen ones, in step with the list. `all`: how many could be.
// `busy`: another change still runs. `onChange(paths, change)`.
export default function FixPanel({ songs, all, busy, over, onChooseAll, onChange, onClose }) {
  const [fields, setFields] = useState({});
  const [picture, setPicture] = useState(null);
  const [note, setNote] = useState(null);
  const fileRef = useRef(null);
  const change = changeOf(fields, picture);
  const { able, text, button, ready } = fixWords(songs, change);
  const says = useMemo(() => Object.fromEntries(FIX_FIELDS.map((f) => [f, songs.length ? nowSays(songs, f) : ''])), [songs]);
  const take = async (file) => {
    if (!file) return;
    if (!IMAGES.includes(file.type)) { setNote('A cover can be a JPEG or a PNG picture'); return; }
    setNote(null);
    setPicture(await dataUrlOf(file));
  };
  const submit = (e) => { e.preventDefault(); if (ready && !busy) onChange(able.map((t) => t.filePath), change); };
  return (
    <form className={`nx-fix nx-glass nx-right${over ? ' nx-fix--over' : ''}`} aria-label="Change many songs" onSubmit={submit}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <header>
        <h2 role="status">{songs.length ? songsOf(songs.length) : 'Choose songs'}</h2>
        <IconButton type="button" name="close" label="Close" onClick={onClose} />
      </header>
      <div className="nx-fix-in scrollable">
        {songs.length < all && <Button type="button" onClick={onChooseAll}>Choose all {all.toLocaleString('en-US')}</Button>}
        {FIX_FIELDS.map((f) => (
          <FormField key={f} label={LABELS[f]} value={fields[f] ?? ''} placeholder={says[f]} changed={f in change} disabled={!songs.length} onChange={(v) => setFields((was) => ({ ...was, [f]: v }))} />
        ))}
        <div className="nx-form nx-fix-cover">
          <label>Cover</label>
          {picture ? <span><img src={picture} alt="The new cover" /><Button type="button" onClick={() => setPicture(null)}>Keep the old ones</Button></span>
            : <Button type="button" disabled={!songs.length} onClick={() => fileRef.current.click()}>Choose a picture…</Button>}
          <input ref={fileRef} type="file" hidden accept={IMAGES} onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; take(f); }} />
        </div>
      </div>
      <footer>
        <p role="status">{note ?? (busy ? 'Another change is still running.' : text)}</p>
        <Button kind="main" type="submit" disabled={!ready || busy}>{button}</Button>
      </footer>
    </form>
  );
}
