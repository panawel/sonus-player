import { useEffect, useState } from 'react';

// If the file is slow to answer (a network drive), the plain words show after this long.
const WAIT_MS = 300;

// The playing song's lines with their times, read from its file: { lines, waiting }. `lines` is null
// for a song without times. They are not in the library's index, which is kept small (main.js).
export function useTimedLyrics(path) {
  const [got, setGot] = useState({ path: null, lines: null });
  useEffect(() => {
    if (!path) return undefined;
    let asked = 0;
    const read = async () => {
      const ask = ++asked;
      let lines = null;
      try { lines = await window.electronAPI?.readTimedLyrics?.(path) ?? null; } catch { /* shown without times */ }
      if (ask === asked) setGot({ path, lines });
    };
    read();
    const timer = setTimeout(() => setGot((g) => (g.path === path ? g : { path, lines: null })), WAIT_MS);
    const off = window.electronAPI?.onTagSaved?.(({ filePath }) => { if (filePath === path) read(); });
    return () => { asked = -1; clearTimeout(timer); off?.(); };
  }, [path]);
  return got.path === path ? { lines: got.lines, waiting: false } : { lines: null, waiting: !!path };
}
