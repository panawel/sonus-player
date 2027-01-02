// Moves a small window by any empty spot of it. Page-driven ('window:drag': main follows the cursor),
// because a native drag area would hide the pointer and the right-click from the page.
import { useEffect, useMemo, useRef } from 'react';

const drag = (phase) => window.electronAPI?.dragWindow?.(phase);

export function useWindowDrag() {
  const dragging = useRef(false);
  useEffect(() => () => { if (dragging.current) drag('end'); }, []);
  return useMemo(() => {
    const end = () => { if (dragging.current) { dragging.current = false; drag('end'); } };
    return {
      onPointerDown: (e) => {
        if (e.button !== 0 || e.ctrlKey || e.target.closest('button, input, [data-no-drag]')) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        drag('start');
      },
      onPointerMove: () => { if (dragging.current) drag('move'); },
      onPointerUp: end,
      onPointerCancel: end,
    };
  }, []);
}
