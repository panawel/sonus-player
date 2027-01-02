import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPlaybackClock } from '../../playbackClock.js';
import { formatTime } from '../../trackUtils.js';
import { isRTL } from '../../audioUtils.js';
import { followSong, stopsOf } from '../timedLyrics.js';
import { Button, IconButton } from '../ui/Button.jsx';
import { isTyping } from './keys.js';
import { timedNow, typedLyrics } from './form.js';

const api = window.electronAPI;
const STEP_MS = 100, BIG_STEP_MS = 500; // (with Shift)
const NEW_LINE_MS = 2000;

// The song's words. With times, each line is a field beside its time, the line being sung is lit while
// the song plays in Sonus, and all of them can be moved earlier or later together.
export default function Lyrics({ filePath, lyrics, setLyrics, isNew, disabled, onFind }) {
  const timed = useMemo(() => timedNow(lyrics), [lyrics]);
  const words = lyrics.text ?? '';
  const find = !disabled && <Button onClick={onFind}>Find timed lyrics</Button>;
  if (!timed) {
    return (
      <div className="te-lyrics">
        <textarea aria-label="Lyrics" dir={isRTL(words) ? 'rtl' : 'auto'} className="scrollable" value={words} disabled={disabled} spellCheck={false} data-changed={isNew || undefined}
          placeholder={disabled ? 'No lyrics' : 'Type or paste the words here'} onChange={(e) => setLyrics(typedLyrics(e.target.value))} />
        <div className="te-tools">{find}</div>
      </div>
    );
  }
  return <Timed filePath={filePath} lines={timed} shift={lyrics.shift} setLyrics={setLyrics} disabled={disabled} find={find} />;
}

function Timed({ filePath, lines, shift, setLyrics, disabled, find }) {
  const listRef = useRef(null);
  const { here, isPlaying, lit } = useSongHere(filePath, lines);

  // The line being sung stays in sight, unless one is being typed in.
  useEffect(() => {
    if (lit === null || isTyping()) return;
    const row = listRef.current.children[lit], list = listRef.current;
    if (row) list.scrollTo({ top: row.offsetTop - list.clientHeight * 0.4, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [lit]);

  // (the lines are kept unshifted: what is changed here is those)
  const change = useCallback((fn) => setLyrics((l) => ({ ...l, lines: fn(l.lines) })), [setLyrics]);
  const focusRef = useRef(null);
  useEffect(() => {
    if (focusRef.current === null) return;
    const input = listRef.current.children[focusRef.current]?.querySelector('input');
    focusRef.current = null;
    input?.focus();
  });
  const onType = useCallback((i, text) => change((all) => all.map((l, n) => (n === i ? { ...l, text } : l))), [change]);
  const onKeyDown = (e) => {
    if (e.target.tagName !== 'INPUT') return;
    const i = Number(e.target.dataset.i);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') listRef.current.children[i + (e.key === 'ArrowDown' ? 1 : -1)]?.querySelector('input').focus();
    else if (e.key === 'Enter') {
      // A new line, in the middle of the time to the next one.
      focusRef.current = i + 1;
      change((all) => {
        const from = all.slice(0, i + 1).findLast((l) => l.time !== null)?.time ?? 0;
        const to = all.slice(i + 1).find((l) => l.time !== null)?.time ?? from + NEW_LINE_MS * 2;
        return all.toSpliced(i + 1, 0, { time: Math.round((from + to) / 2), text: '' });
      });
    } else if (e.key === 'Backspace' && !e.target.value && lines.length > 1) {
      focusRef.current = Math.max(0, i - 1);
      change((all) => all.toSpliced(i, 1));
    } else return;
    e.preventDefault();
  };
  const move = (by) => (e) => setLyrics((l) => ({ ...l, shift: l.shift + by * (e.shiftKey ? BIG_STEP_MS : STEP_MS) }));
  const moved = shift ? `${(Math.abs(shift) / 1000).toFixed(1)} s ${shift < 0 ? 'earlier' : 'later'}` : '';

  return (
    <div className="te-lyrics">
      <div ref={listRef} className="te-lines scrollable" role="group" aria-label="Lyrics, each line with its time" onKeyDown={onKeyDown}>
        {lines.map((l, i) => <Line key={i} i={i} time={l.time} text={l.text} lit={i === lit} disabled={disabled} onType={onType} onGo={here ? (t) => api.editorTell('seek', t / 1000) : null} />)}
      </div>
      <div className="te-tools">
        <IconButton name={isPlaying ? 'pause' : 'play'} label={isPlaying ? 'Pause' : 'Play this song to check the times'} onClick={() => api.editorTell('play', filePath)} />
        {!disabled && <>
          <Button title="0.1 seconds (with Shift, half a second)" onClick={move(-1)}>Earlier</Button>
          <Button title="0.1 seconds (with Shift, half a second)" onClick={move(1)}>Later</Button>
          <span role="status">{moved}</span>
          <Button onClick={() => setLyrics({ text: '' })}>Remove</Button>
        </>}
        {find}
      </div>
    </div>
  );
}

const Line = memo(function Line({ i, time, text, lit, disabled, onType, onGo }) {
  const at = time === null ? '' : formatTime(time / 1000);
  return (
    <div data-lit={lit || undefined} aria-current={lit || undefined}>
      {onGo && time !== null ? <button tabIndex={-1} title="Play from here" onClick={() => onGo(time)}>{at}</button> : <time>{at}</time>}
      <input data-i={i} dir="auto" value={text} disabled={disabled} spellCheck={false} placeholder={time === null ? '' : 'Pause'} aria-label={at ? `Line at ${at}` : 'Line without a time'} onChange={(e) => onType(i, e.target.value)} />
    </div>
  );
});

// Where this song is, when it is the one playing in the main window: { here, isPlaying, lit }, `lit`
// the place of the line being sung. Asked for only while this is on screen.
function useSongHere(filePath, lines) {
  const [state, setState] = useState({ here: false, isPlaying: false });
  const [lit, setLit] = useState(null);
  const clock = useMemo(() => createPlaybackClock(), []);
  useEffect(() => {
    const off = api.onEditorSong((s) => {
      if (s.filePath !== filePath) return;
      clock.report(s.time);
      setState((was) => (was.here === s.here && was.isPlaying === s.isPlaying ? was : { here: s.here, isPlaying: s.isPlaying }));
    });
    api.editorTell('watch', filePath);
    return () => { off?.(); api.editorTell('watch', null); };
  }, [filePath, clock]);

  const { here, isPlaying } = state;
  useEffect(() => {
    if (!here) { setLit(null); return undefined; }
    const stops = stopsOf(lines);
    const follow = followSong({ stops, clock, onStop: (i) => setLit(stops[i]?.lines[0] ?? null) });
    const set = () => follow.set({ on: !document.hidden, playing: isPlaying });
    set();
    document.addEventListener('visibilitychange', set);
    return () => { follow.stop(); document.removeEventListener('visibilitychange', set); };
  }, [here, isPlaying, lines, clock]);
  return { here, isPlaying, lit };
}
