import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { playbackClock } from '../playbackClock.js';
import { SPOT_BAND } from '../lyricsSpotlight.js';
import { followSong, stopsOf, versesOf } from './timedLyrics.js';

const LEAD_MS = 150; // the light takes a moment to come up
const WAIT_MS = 4000; // after scrolling by hand
const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'];

// Lyrics whose lines have their times (useTimedLyrics.js): the whole line being sung is lit, and the
// words glide along with the song. Scrolled by hand, they stay put, and follow again a few seconds
// later. A click on a line goes there. Lyrics without times are LyricsSpotlight.jsx's; the look is
// shared (`.lyrics-spot*`).
//
// The song's time never becomes state here: a new line only flips attributes on the old and new ones.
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

    const scroll = (jump) => {
      if (held) return;
      let top = 0;
      if (place) {
        const first = els.get(place[0]), last = els.get(place.at(-1));
        top = (first.offsetTop + last.offsetTop + last.offsetHeight) / 2 - sc.clientHeight * SPOT_BAND;
      }
      sc.scrollTo({ top, behavior: jump || calm || document.hidden ? 'instant' : 'smooth' });
    };
    const free = () => { clearTimeout(held); held = 0; };
    const hold = () => {
      clearTimeout(held);
      // (a paused song stays where it was put, until it plays on)
      held = setTimeout(() => { held = 0; if (live.current.isPlaying) scroll(); }, WAIT_MS);
    };
    freeRef.current = free;

    let started = false;
    const onStop = (i) => {
      const next = stops[i]?.lines ?? [];
      for (const n of lit) if (!next.includes(n)) { const el = els.get(n); el.dataset.spot = 'dim'; el.removeAttribute('aria-current'); }
      for (const n of next) { const el = els.get(n); el.dataset.spot = 'lit'; el.setAttribute('aria-current', 'true'); }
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
      for (const n of lit) { const el = els.get(n); el.dataset.spot = 'dim'; el.removeAttribute('aria-current'); }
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
