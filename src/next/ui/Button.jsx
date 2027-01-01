import Icon from './Icon.jsx';
import './ui.css';

// `kind`: 'main' (white, one per place) or 'quiet' (glass).
export function Button({ kind = 'quiet', className = '', ...props }) {
  return <button className={`nx-button nx-button--${kind} ${className}`} {...props} />;
}

// An icon alone. `on` (true or false) makes it a switch, with a dot under it when on.
export function IconButton({ name, label, on, className = '', ...props }) {
  return <button className={`nx-b nx-b--${name} ${className}`} aria-label={label} title={label} aria-pressed={on} {...props}><Icon name={name} /></button>;
}
