import { useLayoutEffect, useRef } from 'react';
import './ui.css';

// Something that must be dealt with, or closed, before the window goes on: a pane over everything. The
// browser's own <dialog> keeps the focus inside and gives it back. Escape or a press outside closes it.
export default function Dialog({ label, onClose, className = '', onKeyDown, children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current, before = document.activeElement;
    if (!el.open) el.showModal();
    return () => { el.close(); if (!document.activeElement || document.activeElement === document.body) before?.focus?.({ preventScroll: true }); };
  }, []);
  return (
    // (it fills the window, so that a press outside the pane reaches it: the page below is a window-drag area)
    <dialog ref={ref} className="nx-dialog" aria-label={label} onCancel={(e) => { e.preventDefault(); onClose(); }} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => { e.stopPropagation(); onKeyDown?.(e); }}>
      <div className={`nx-pane ${className}`}>{children}</div>
    </dialog>
  );
}
