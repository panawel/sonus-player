import { useCallback, useEffect, useRef, useState } from 'react';

// How long the card stays once it is done. (Undo stays in the Edit menu, ⌘Z.)
const STAY_MS = 20000;

// One change for many songs (electron/tagBatch.mjs makes it), for Care's card. `fixing`: how far it is,
// then { finished, stopped, changed, failed: [filePath], undo() }. `onWritten(paths)` is told as the
// files change, `onSaved(songs)` once at the end.
export function useTagBatch({ onWritten, onSaved, undoSteps, undo, say }) {
  const [fixing, setFixing] = useState(null);
  const handlers = useRef({});
  handlers.current = { onWritten, onSaved, undoSteps, undo, say };
  const timer = useRef(0);

  useEffect(() => {
    // One step for a change. It comes back if nothing could be undone yet: another change was still
    // running, or some songs could not be reached.
    const undoing = new Map();
    const stepFor = (id) => handlers.current.undoSteps.add({
      undo: async () => {
        const undoId = await window.electronAPI.undoMany(id);
        if (undoId) undoing.set(undoId, id);
        else { stepFor(id); handlers.current.say('Wait for the songs being changed, then undo'); }
      },
      said: 'Putting the old details back',
    });
    const off = window.electronAPI?.onChangeMany?.((m) => {
      if (m.written.length) handlers.current.onWritten(m.written);
      const now = { id: m.id, undoing: m.undo, done: m.done, total: m.total, finished: !!m.finished, stopped: !!m.stopped };
      clearTimeout(timer.current);
      if (m.finished) {
        handlers.current.onSaved(m.songs);
        Object.assign(now, { changed: m.songs.length, failed: m.failed });
        let step = null;
        if (!m.undo && m.songs.length) step = stepFor(m.id);
        // (its own job's answer may come after this: asked for on the next turn)
        if (m.undo && (m.failed.length || m.stopped)) setTimeout(() => { if (undoing.has(m.id)) stepFor(undoing.get(m.id)); }, 0);
        if (step) now.undo = () => handlers.current.undo(step);
        timer.current = setTimeout(() => setFixing((f) => (f?.id === m.id ? null : f)), STAY_MS);
      }
      setFixing(now);
    });
    return () => { off?.(); clearTimeout(timer.current); };
  }, []);

  /** False while another change runs, or if there is nothing to change. */
  const changeMany = useCallback(async (paths, tags) => !!(await window.electronAPI?.changeMany(paths, tags)), []);
  const closeFixing = useCallback(() => setFixing(null), []);
  return { fixing, changeMany, closeFixing };
}
