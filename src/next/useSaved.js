import { useCallback, useRef, useState } from 'react';

// What the new design remembers, in one place of its own (`sonus.next`); the old design's is left alone.
const KEY = 'sonus.next';
export const readSaved = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const keep = (part) => { try { localStorage.setItem(KEY, JSON.stringify({ ...readSaved(), ...part })); } catch { /* not remembered */ } };

// A piece of state that comes back at the next launch. `read` makes a good value of whatever was saved.
export function useSaved(name, read) {
  const [value, setValue] = useState(() => read(readSaved()[name]));
  const ref = useRef(value);
  const set = useCallback((next) => { ref.current = typeof next === 'function' ? next(ref.current) : next; setValue(ref.current); keep({ [name]: ref.current }); }, [name]);
  return [value, set];
}

// How far each page is scrolled: read when the page opens, written shortly after it stops moving.
export function useScrolls() {
  const [scrolls] = useState(() => { const s = readSaved().scrolls; return { ...(s && typeof s === 'object' ? s : null) }; });
  const timer = useRef(0);
  const save = useCallback((page, top) => {
    scrolls[page] = Math.round(top);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => keep({ scrolls }), 250);
  }, [scrolls]);
  return [scrolls, save];
}
