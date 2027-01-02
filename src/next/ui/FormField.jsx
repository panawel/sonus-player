import { useId } from 'react';
import './ui.css';

// A named line of text in a form. `changed`: it no longer says what was saved, and turns white.
// `note`: a word beside the name ("Missing").
export function FormField({ label, note, value, onChange, changed = false, placeholder, disabled, className = '', inputRef, ...props }) {
  const id = useId();
  return (
    <div className={`nx-form ${className}`} data-changed={changed || undefined}>
      <label htmlFor={id}>{label}{note && <em>{note}</em>}</label>
      <div><input ref={inputRef} id={id} dir="auto" value={value} placeholder={placeholder} disabled={disabled} spellCheck={false} autoComplete="off" onChange={(e) => onChange(e.target.value)} {...props} /></div>
    </div>
  );
}

const digits = (s, max) => s.replace(/\D/g, '').slice(0, max);
// Whole numbers only; the up and down arrows count. `of`: a second number in the same box ("3 of 12").
export function NumberField({ label, value, onChange, of, changed = false, disabled, maxLength = 3, placeholder = '', className = '' }) {
  const id = useId();
  const box = (v, set, props) => (
    <input inputMode="numeric" value={v} disabled={disabled} autoComplete="off" onChange={(e) => set(digits(e.target.value, maxLength))}
      onKeyDown={(e) => {
        const by = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
        if (!by) return;
        e.preventDefault();
        const n = (Number(v) || 0) + by;
        set(n < 1 ? '' : digits(String(n), maxLength));
      }} {...props} />
  );
  return (
    <div className={`nx-form nx-form--number ${className}`} data-changed={changed || undefined}>
      <label htmlFor={id}>{label}</label>
      <div>
        {box(value, onChange, { id, placeholder: of ? '–' : placeholder })}
        {of && <><span aria-hidden="true">of</span>{box(of.value, of.onChange, { 'aria-label': of.label, placeholder: '–' })}</>}
      </div>
    </div>
  );
}
