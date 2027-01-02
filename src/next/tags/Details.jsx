import { FormField, NumberField } from '../ui/FormField.jsx';
import { LABELS } from './form.js';

// The song's details. `isNew(...fields)`: one of them was changed. `untitled`: the file's name, which
// the library shows for a song without a title; here it is only a hint, never saved as one.
export default function Details({ fields, setFields, isNew, disabled, untitled }) {
  const line = (f, props) => <FormField label={LABELS[f]} value={fields[f]} onChange={(v) => setFields({ [f]: v })} changed={isNew(f)} disabled={disabled} {...props} />;
  const pair = (no, of) => (
    <NumberField label={LABELS[no]} value={fields[no]} onChange={(v) => setFields({ [no]: v })} changed={isNew(no, of)} disabled={disabled}
      of={{ label: LABELS[of], value: fields[of], onChange: (v) => setFields({ [of]: v }) }} />
  );
  return (
    <div className="te-details">
      {line('title', { className: 'te-title', placeholder: untitled, note: fields.title.trim() ? null : 'Missing' })}
      {line('artist')}
      <div data-row="two">{line('album')}{line('albumArtist', { placeholder: 'Same as artist' })}</div>
      <div data-row="four">
        {line('year', { inputMode: 'numeric' })}
        {line('genre')}
        {pair('trackNumber', 'trackTotal')}
        {pair('discNumber', 'discTotal')}
      </div>
      <div data-row="wide">{line('composer')}<NumberField label={LABELS.bpm} value={fields.bpm} onChange={(v) => setFields({ bpm: v })} changed={isNew('bpm')} disabled={disabled} /></div>
      {line('comment')}
    </div>
  );
}
