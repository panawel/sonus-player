import Icon from './Icon.jsx';
import './ui.css';

// A line of text. `search`: with the glass, and a button that empties it. Escape empties it first,
// then lets go of it (`onLeave`). `input`: more for the <input> itself.
export default function Field({ value, onChange, label, placeholder = label, search = false, inputRef, onLeave, onKeyDown, input, className = '' }) {
  return (
    <label className={`nx-field ${className}`}>
      {search && <Icon name="search" />}
      <input ref={inputRef} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} spellCheck={false} autoComplete="off" {...input}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') { onKeyDown?.(e); return; }
          e.stopPropagation();
          e.preventDefault(); // (or it closes the dialog it is in)
          if (search && value) { onChange(''); return; }
          e.currentTarget.blur();
          onLeave?.();
        }} />
      {search && value && <button aria-label="Clear search" onMouseDown={(e) => e.preventDefault()} onClick={() => onChange('')}><Icon name="close" /></button>}
    </label>
  );
}
