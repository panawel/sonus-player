import { useEffect, useRef } from 'react';
import { Button } from '../ui/Button.jsx';

// The page over the form where something found online is weighed against what is there. Escape closes
// it; the focus comes here and goes back.
export default function FindSheet({ title, onClose, use, onUse, children }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const before = document.activeElement;
    ref.current.focus();
    const onKeyDown = (e) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); requestAnimationFrame(() => before?.focus?.()); };
  }, []);
  return (
    <div ref={ref} className="te-find nx-page-in" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
      <h1>{title}</h1>
      {children}
      <footer>
        <Button onClick={onClose}>{use ? 'Cancel' : 'Close'}</Button>
        {use && <Button kind="main" disabled={!onUse} onClick={onUse ?? undefined}>{use}</Button>}
      </footer>
    </div>
  );
}

// Nothing to show yet, or at all.
export function Waiting({ text, more, onRetry, wait = 0 }) {
  return (
    <div className="te-wait" role="status">
      <p>{text}</p>
      {more && <span>{more}</span>}
      {onRetry && <Button disabled={wait > 0} onClick={onRetry}>{wait > 0 ? `Try again in ${wait} s` : 'Try again'}</Button>}
    </div>
  );
}
