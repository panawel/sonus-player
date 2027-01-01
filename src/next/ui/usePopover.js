import { useEffect, useLayoutEffect, useRef } from 'react';

// What a menu and a picker share. Stands beside `at` (a button's rectangle, or a point), inside the
// window; takes the focus and gives it back; any press outside, the window losing the focus or
// changing its size closes it.
export function usePopover({ at, onClose, focus }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const focusRef = useRef(focus);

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
    (focusRef.current ? el.querySelector(focusRef.current) : el)?.focus({ preventScroll: true });
    // (not if what was picked has moved the focus somewhere itself)
    return () => { if (!document.activeElement || document.activeElement === document.body || el.contains(document.activeElement)) before?.focus?.({ preventScroll: true }); };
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
  return ref;
}
