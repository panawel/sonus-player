import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { playbackClock } from '../playbackClock.js';
import { SPOT_BAND } from '../lyricsSpotlight.js';
import { followSong, stopsOf, versesOf } from './timedLyrics.js';

const LEAD_MS = 150; // the light takes a moment to come up
const WAIT_MS = 4000; // after scrolling by hand
const GLIDE_MS = 280;
const FRAME_MS = 1000 / 60;
const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'];

// Lyrics whose lines have their times (useTimedLyrics.js): the whole line being sung is lit, and the
// words glide along with the song. Scrolled by hand, they stay put, and follow again a few seconds
// later. A click on a line goes there. Lyrics without times are LyricsSpotlight.jsx's; the look is
// shared (`.lyrics-spot*`).
//
// The song's time never becomes state here: a new line only flips attributes on the old and new ones.
// Light and glide are moved together by a timer of our own, 60 times a second, not by CSS
// transitions or smooth scrolling: those draw the whole window at the display's 120, and with a new
// line every few seconds that was a third more graphics use (measured on an M3 Pro).
export default function TimedLyrics({ lines, rtl, isPlaying, active, onSeek }) {
  const verses = useMemo(() => versesOf(lines), [lines]);
  const scrollRef = useRef(null);
  const followRef = useRef(null);
  const live = useRef({ isPlaying, active });
  live.current = { isPlaying, active };
  const freeRef = useRef(() => {}); // stop waiting for the hand that scrolled

  useLayoutEffect(() => {
    const sc = scrollRef.current;
    const els = new Map([...sc.querySelectorAll('[data-line]')].map((el) => [Number(el.dataset.line), el]));
    const stops = stopsOf(lines);
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let lit = [], place = null, held = 0;

    // ── the movement: where the words are going, and the lines whose light is changing ──
    const light = new Map(); // place in the list -> { k: how lit now (0..1), from, to }
    let goal = null, from = 0, began = 0, timer = 0, raf = 0;
    const paint = (n, k) => { const { style } = els.get(n); style.opacity = k === null ? '' : 0.42 + 0.58 * k; style.transform = k === null ? '' : `scale(${0.95 + 0.05 * k})`; };
    const halt = () => { clearTimeout(timer); cancelAnimationFrame(raf); timer = raf = 0; };
    const settle = () => { // (from here the style sheet says how each line looks)
      halt();
      for (const n of light.keys()) paint(n, null);
      light.clear();
      if (goal !== null) sc.scrollTop = goal;
      goal = null;
    };
    const step = (now) => {
      raf = 0;
      began ||= now;
      const t = (now - began) / GLIDE_MS;
      if (t >= 1) { settle(); return; }
      const e = 1 - (1 - t) ** 3;
      for (const [n, l] of light) { l.k = l.from + (l.to - l.from) * e; paint(n, l.k); }
      if (goal !== null) sc.scrollTop = from + (goal - from) * e;
      timer = setTimeout(() => { raf = requestAnimationFrame(step); }, FRAME_MS - 4); // (the rest is the wait for the display)
    };
    const move = (jump) => {
      halt();
      if (jump || calm || document.hidden) { settle(); return; }
      for (const l of light.values()) l.from = l.k;
      from = sc.scrollTop; began = 0;
      raf = requestAnimationFrame(step);
    };
    const aim = () => {
      if (held) return;
      goal = 0;
      if (place) {
        const first = els.get(place[0]), last = els.get(place.at(-1));
        goal = Math.max(0, (first.offsetTop + last.offsetTop + last.offsetHeight) / 2 - sc.clientHeight * SPOT_BAND);
      }
    };
    const scroll = (jump) => { aim(); move(jump); };
    const turn = (n, on) => {
      const el = els.get(n), now = light.get(n)?.k ?? (on ? 0 : 1);
      light.set(n, { k: now, to: on ? 1 : 0 });
      el.dataset.spot = on ? 'lit' : 'dim';
      if (on) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
      paint(n, now);
    };

    const free = () => { clearTimeout(held); held = 0; };
    const hold = () => {
      clearTimeout(held);
      goal = null; // (a glide under way lets go)
      // (a paused song stays where it was put, until it plays on)
      held = setTimeout(() => { held = 0; if (live.current.isPlaying) scroll(); }, WAIT_MS);
    };
    freeRef.current = free;

    let started = false;
    const onStop = (i) => {
      const next = stops[i]?.lines ?? [];
      for (const n of lit) if (!next.includes(n)) turn(n, false);
      for (const n of next) if (!lit.includes(n)) turn(n, true);
      lit = next;
      // (in a pause the words stay with the line just sung)
      let p = i;
      while (p >= 0 && !stops[p].lines.length) p--;
      place = stops[p]?.lines ?? null;
      scroll(!started);
      started = true;
    };
    const follow = followSong({ stops, clock: playbackClock, lead: LEAD_MS, onStop });
    const set = () => follow.set({ on: live.current.active && !document.hidden, playing: live.current.isPlaying });
    followRef.current = { set, scroll };
    set();

    const onKey = (e) => { if (SCROLL_KEYS.includes(e.key)) hold(); };
    // (not `scroll`: our own glide fires that too)
    sc.addEventListener('wheel', hold, { passive: true });
    sc.addEventListener('pointerdown', hold);
    sc.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', set);
    const resized = new ResizeObserver(() => scroll(true));
    resized.observe(sc);
    return () => {
      follow.stop(); free(); resized.disconnect();
      followRef.current = null;
      for (const n of lit) turn(n, false);
      goal = null; settle();
      sc.removeEventListener('wheel', hold);
      sc.removeEventListener('pointerdown', hold);
      sc.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', set);
    };
  }, [lines]);

  useEffect(() => {
    followRef.current?.set();
    if (isPlaying) followRef.current?.scroll();
  }, [isPlaying, active]);

  return (
    <div className="lyrics-spot" data-timed dir={rtl ? 'rtl' : 'ltr'}>
      <div ref={scrollRef} className="lyrics-spot-scroll scrollable">
        <div className="lyrics-spot-body">
          {verses.map((verse) => (
            <div className="lyrics-spot-verse" key={verse[0].i}>
              {verse.map(({ i, time, text }) => (time === null
                ? <span className="lyrics-spot-line" data-spot="dim" data-line={i} key={i}>{text}</span>
                // (never focused: Space must stay Play)
                : <button type="button" tabIndex={-1} className="lyrics-spot-line" data-spot="dim" data-line={i} key={i}
                    onMouseDown={(e) => e.preventDefault()} onClick={() => { freeRef.current(); onSeek(time / 1000); followRef.current?.scroll(); }}>{text}</button>))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
