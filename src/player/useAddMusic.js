import { useCallback, useEffect, useRef, useState } from 'react';

const COVERS = 3;
// How long the card stays once it is done. (Undo stays in the Edit menu, ⌘Z.)
const STAY_MS = 20000;
// How long the first launch says "songs are ready" before the Library takes over.
const READY_MS = 1800;

// Music being added (electron/addMusic.mjs reads it), for the new design's card and its first launch.
// `take(tracks)` puts songs in the library and returns those that were not there yet; `onAdded(paths)`
// is told at the end what came in.
export function useAddMusic({ take, isEmpty, onAdded }) {
  const [adding, setAdding] = useState(null);
  const jobRef = useRef(null);
  const handlers = useRef({});
  handlers.current = { take, isEmpty, onAdded };
  const timers = useRef([]);
  const later = (fn, ms) => timers.current.push(setTimeout(fn, ms));

  useEffect(() => {
    const off = window.electronAPI?.onAddMusic?.((m) => {
      let job = jobRef.current;
      if (job?.id !== m.id) {
        timers.current.forEach(clearTimeout); timers.current = [];
        job = jobRef.current = { id: m.id, first: handlers.current.isEmpty(), all: [], added: [], covers: [] };
      }
      if (m.tracks.length) {
        const fresh = handlers.current.take(m.tracks);
        job.all.push(...m.tracks.map((t) => t.filePath));
        job.added.push(...fresh.map((t) => t.filePath));
        for (const t of m.tracks) if (t.thumb && !job.covers.includes(t.thumb)) job.covers = [t.thumb, ...job.covers].slice(0, COVERS);
      }
      if (m.finished) {
        if (job.added.length) handlers.current.onAdded(job.added);
        const mine = (change) => () => setAdding((a) => (a?.id === m.id ? change(a) : a));
        if (job.first) later(mine((a) => ({ ...a, first: false })), READY_MS);
        later(mine(() => null), STAY_MS);
      }
      setAdding({ id: job.id, first: job.first, covers: job.covers, paths: job.all, added: job.added.length, done: m.done, total: m.total, unreadable: m.unreadable, finished: !!m.finished, stopped: !!m.stopped });
    });
    return () => { off?.(); timers.current.forEach(clearTimeout); };
  }, []);

  const closeAdding = useCallback(() => setAdding(null), []);
  return { adding, closeAdding };
}
