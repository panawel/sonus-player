// Where the playing song is, kept OUTSIDE React state on purpose. <audio> reports its time about four
// times a second; as App state, every report re-rendered the whole app. Here only what shows the time
// (usePlaybackTime) re-renders. Read it once, outside a render, with playbackClock.get().
//
//   time     seconds into the song, as <audio> last reported it (or as just asked for by a seek)
//   seeking  a seek bar is being dragged: reports are ignored until it is let go
//   shown    what to display: the dragged-to time while seeking, else `time`
import { useSyncExternalStore } from 'react';

export function createPlaybackClock() {
  let state = { time: 0, seeking: false, shown: 0 };
  const listeners = new Set();
  const set = (next) => {
    if (next.time === state.time && next.seeking === state.seeking && next.shown === state.shown) return;
    state = next;
    listeners.forEach((fn) => fn());
  };
  return {
    get: () => state,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    // <audio> moved on by itself
    report: (time) => { if (!state.seeking) set({ time, seeking: false, shown: time }); },
    // the app moved it (a click on the bar, the arrow keys, a restored session)
    jump: (time) => set({ ...state, time, shown: state.seeking ? state.shown : time }),
    startSeek: () => set({ ...state, seeking: true, shown: state.time }),
    dragTo: (time) => set({ ...state, shown: state.seeking ? time : state.shown }),
    endSeek: (time) => set({ time, seeking: false, shown: time }),
  };
}

// The main window's one player.
export const playbackClock = createPlaybackClock();

export function usePlaybackTime(clock = playbackClock) {
  return useSyncExternalStore(clock.subscribe, clock.get);
}
