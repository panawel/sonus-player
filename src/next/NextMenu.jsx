import { useEffect, useLayoutEffect, useRef } from 'react';

// The new design's menu. `items`: { label, onPick, checked, danger, disabled } or '-' for a line.
// `at`: the button or point it opens from. Arrow keys, Return and Escape work; any click outside,
// or the window losing the focus, closes it.
export default function NextMenu({ at, items, onClose }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const el = ref.current, m = 10;
    const w = el.offsetWidth, h = el.offsetHeight;
    const below = at.bottom + 6 + h <= window.innerHeight - m;
    const top = below ? at.bottom + 6 : Math.max(m, at.top - 6 - h);
    const left = Math.max(m, Math.min(at.left, window.innerWidth - m - w));
    el.style.left = `${left}px`;
    el.style.top = `${Math.min(top, Math.max(m, window.innerHeight - m - h))}px`;
    el.style.transformOrigin = `${Math.round(at.left - left)}px ${below ? 0 : '100%'}`;
    const before = document.activeElement;
    el.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, [at]);

  useEffect(() => {
    const away = (e) => { if (!ref.current?.contains(e.target)) closeRef.current(); };
    const close = () => closeRef.current();
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, []);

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
      {items.map((it, i) => (it === '-' ? <hr key={i} /> : (
        <button key={i} role={it.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={it.checked} disabled={it.disabled}
          className={it.danger ? 'danger' : undefined} onClick={() => { onClose(); it.onPick(); }}>{it.label}</button>
      )))}
    </div>
  );
}
