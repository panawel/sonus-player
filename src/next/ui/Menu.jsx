import { usePopover } from './usePopover.js';
import './ui.css';

// The menu. `items`: { label, onPick, checked, danger, disabled } or '-' for a line (lines at the ends
// or next to each other are dropped, so items can be left out freely). `at`: the button or point it
// opens from. Arrow keys, Return and Escape work.
export default function Menu({ at, items, onClose }) {
  const ref = usePopover({ at, onClose });
  const shown = items.filter(Boolean).filter((it, i, all) => it !== '-' || (i > 0 && i < all.length - 1 && all[i - 1] !== '-'));

  const onKeyDown = (e) => {
    e.stopPropagation();
    const buttons = [...ref.current.querySelectorAll('button:not(:disabled)')];
    const i = buttons.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') buttons[(i + 1) % buttons.length]?.focus();
    else if (e.key === 'ArrowUp') buttons[(i <= 0 ? buttons.length : i) - 1]?.focus();
    else if (e.key === 'Escape' || e.key === 'Tab') onClose();
    else return;
    e.preventDefault();
  };

  return (
    <div ref={ref} className="nx-menu" role="menu" tabIndex={-1} onKeyDown={onKeyDown}>
      {shown.map((it, i) => (it === '-' ? <hr key={i} /> : (
        <button key={i} role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={it.checked} disabled={it.disabled}
          className={it.danger ? 'danger' : undefined} onClick={() => { onClose(); it.onPick(); }}>{it.label}</button>
      )))}
    </div>
  );
}
