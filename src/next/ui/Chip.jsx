import './ui.css';

// A small choice among others. `on` (true or false) makes it a switch; `count` says how much is behind it.
export default function Chip({ children, count, on, className = '', ...props }) {
  return <button className={`nx-chip ${className}`} aria-pressed={on} {...props}>{children}{count !== undefined && <i>{count.toLocaleString('en-US')}</i>}</button>;
}
