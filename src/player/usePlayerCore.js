// The player: the library, what is playing and every way to change it, with no look of its own.
// It lives above the screens (PlayerHost.jsx), which is what lets one look be swapped for another
// without stopping the music, and it is the ONLY owner of the <audio> element, the media keys, the
// Controls menu, Finder opens and Services, the strip's feed, and saving the library and session.
// A shell (the screens: App.jsx today) reads it with usePlayer() and never repeats any of that:
// two listeners for one key or menu item would fire twice.
//
// ShellPart: what the player needs back from the screens, written by the shell into
// `shellRef.current` on every render. All of it is optional.
//   sorted, visible     the Library as it shows: sorted, and with its search applied
//                       (`visiblePathsRef.current` too: the same songs' paths)
//   selectedPaths()     the highlighted rows
//   revealTrack(path, force)      scroll the list to a song, if it is on screen
//   onTracksRemoved(paths)
//   onOpened()          songs opened from Finder start to play: show the song
//   buildSession(), applySession(saved, tracks, { hasTrack })   its part of the session. A shell without
//                       them leaves the other shell's part as it was
//   source              what the Library's own list is called, when Play is pressed with nothing loaded
//   menu                { command: handler } for menu items that belong to a screen
//
// The playing time is not here: it would re-render everything (playbackClock.js).
import React, { useState, useRef } from 'react';
import { FastAverageColor } from 'fast-average-color';
import { useSmallFeed } from './useSmallFeed.js';
import { useEditorFeed } from './useEditorFeed.js';
import { useAddMusic } from './useAddMusic.js';
import { useTagBatch } from './useTagBatch.js';
import { playbackClock } from '../playbackClock.js';
import { glowRgb } from '../glowColor.js';
import { startQueue, neighbour, markPlayed, queueSequence, withShuffle, withAdded, fixedQueue, undoUpNext, queueFromSaved } from '../playQueue.js';
import { upNextStore, playQueueRef, addedRef as forcedNextQueueRef, addSongs, moveSongs, removeSongs, clearSongs } from './upNextStore.js';
import { favouritesStore, withHearts, isFavourite, useFavourite } from './favourites.js';
import { setsStore, newSet, addToSet, removeFromSet, moveInSet, renameSet, deleteSet, putSetBack, withDetails, isHandMade } from './setsStore.js';
import { listsPlayedStore, withList } from './listsPlayed.js';
import { restoreKept, createKeptSaver } from './keptData.js';
import { createUndoSteps } from './undoSteps.js';
import { missingPathsOf, presentTracks, diffMissing, markMissing, lostMessage, backMessage } from '../missingTracks.js';
import { removalStep, putBack } from '../undoRemove.js';

const songCount = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'song' : 'songs'}`;
// The list that plays, as the new design has it: fixed. A song that plays from no list gets the Library
// as it stands, which is what would follow it anyway, so that Up next can show it.
const listFor = (q, live, current, shuffle) => fixedQueue(q, live) ?? (current ? startQueue({ paths: live, start: current, shuffle }) : null);
// Songs kept for Previous, and for Up next's Played.
const HISTORY_KEPT = 50;
// What to say when a file of the user's own making was damaged or can't be read.
const keptNotice = (problems = []) => problems.map(({ name, kind }) => {
  const what = { favourites: 'favourites', sets: 'Sets' }[name];
  if (!what) return null;
  return kind === 'recovered' ? `The file with your ${what} was damaged, so Sonus restored its latest backup.`
    : kind === 'damaged' ? `The file with your ${what} was damaged and had no backup. Sonus kept the damaged file.`
    : `Sonus couldn't read your ${what}, so it won't save changes to them until you reopen it.`;
}).filter(Boolean).join(' ');

const refreshSets = (tracks) => { const s = setsStore.get(), sets = withDetails(s.sets, tracks); if (sets !== s.sets) setsStore.set({ ...s, sets }); };
const readVolume = () => { try { const v = parseFloat(localStorage.getItem('sonus.volume')); return v >= 0 && v <= 1 ? v : 1; } catch { return 1; } };

export function usePlayerCore({ look = 'classic' } = {}) {
  const shellRef = useRef({});
  const lookRef = useRef(look);
  lookRef.current = look;
  // The screens' part of the session as last known, for a look that has none of its own: it is saved
  // again as it was, and given back when the look that wrote it returns (PlayerHost.jsx).
  const keptSessionRef = useRef(null);
  const audioRef = useRef(null);
  const [library, setLibrary] = useState([]);
  // Songs opened from Finder that are not in the library: played, and never added to it unless
  // the user asks (addToLibrary). Kept only while their list is the one playing.
  const [visitors, setVisitors] = useState([]);
  const [currentTrack, setCurrentTrack] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const [toast, setToast] = useState(null);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState('off'); // 'off', 'all', 'one'
  const [duration, setDuration] = useState(0);
  // The saved library could not be read: 'unreadable', or 'damaged' (with no backup). It only looks empty.
  const [libraryTrouble, setLibraryTrouble] = useState(null);
  const [artworkRgb, setArtworkRgb] = useState(null);
  // The volume (0..1). Only the new design has a control for it, so the old one always plays at full.
  const [volume, setVolume] = useState(readVolume);
  const loudRef = useRef(volume || 1);
  if (volume > 0) loudRef.current = volume;
  const toggleMute = React.useCallback(() => setVolume(v => (v > 0 ? 0 : loudRef.current)), []);
  const hasSong = !!currentTrack; // (<audio> exists only with one)
  React.useEffect(() => { if (audioRef.current) audioRef.current.volume = look === 'new' ? volume : 1; }, [volume, look, hasSong]);
  React.useEffect(() => { try { localStorage.setItem('sonus.volume', String(volume)); } catch { /* not remembered */ } }, [volume]);
  // The players' glow (seek lines, the play disc) takes the artwork's colour: --art-rgb, see glowColor.js.
  React.useEffect(() => { document.documentElement.style.setProperty('--art-rgb', glowRgb(artworkRgb)); }, [artworkRgb]);

  // 50%-crossing play counter guard — one count per listen-through. Resets when
  // playback returns below 25% (track restart / repeat-one loop), so replays
  // count again but scrubbing around the middle never double-counts.
  const playRecordedRef = useRef(false);

  // What's playing (playQueue.js): the list a song was started from and its order, `playQueueRef`, and
  // the songs the user added to play first, `forcedNextQueueRef`. Both are the two halves of
  // upNextStore.js, which the page can follow; here next/previous/shuffle read the latest at once.
  // The list's own place is its `at`. An added song never moves it: the list carries on from there,
  // not from wherever that song happens to sit in it.
  // In the old design the Library's list is live (what it shows: its sort and search), hence this
  // mirror. In the new one every list is fixed when it starts.
  const visiblePathsRef = useRef([]);
  const libraryByPath = React.useMemo(() => new Map(library.map(t => [t.filePath, t])), [library]);
  // Every song that can be played: the library and the visitors (a song in both is the library's).
  const songs = React.useMemo(() => {
    const extra = visitors.filter(t => !libraryByPath.has(t.filePath));
    return extra.length ? [...library, ...extra] : library;
  }, [library, libraryByPath, visitors]);
  const songByPath = React.useMemo(() => (songs === library ? libraryByPath : new Map(songs.map(t => [t.filePath, t]))), [songs, library, libraryByPath]);
  const songByPathRef = useRef(songByPath);
  songByPathRef.current = songByPath;
  const visitorsRef = useRef(visitors);
  visitorsRef.current = visitors;
  // Songs whose file can't be found (missingTracks.js): kept, shown grey, skipped by playback.
  // A ref too, because checkMissing below must be believed before the next render.
  const missingPaths = React.useMemo(() => missingPathsOf(songs), [songs]);
  const missingPathsRef = useRef(missingPaths);
  missingPathsRef.current = missingPaths;
  const presentLibrary = React.useMemo(() => presentTracks(library), [library]);
  const checkMissingRef = useRef(null);
  const showToastRef = useRef(null);
  const isShuffleRef = useRef(isShuffle);
  isShuffleRef.current = isShuffle;

  // Global Space handler needs togglePlay before its declaration point.
  const togglePlayRef = useRef(null);
  // The player's Shuffle (button, Controls menu, the strip): turning it on deals the list that is
  // playing a new order, with the song playing first; off, the list's own order carries on.
  const setShuffle = React.useCallback((on) => {
    setIsShuffle(on);
    const q = playQueueRef.current;
    if (q) playQueueRef.current = withShuffle(q, on, visiblePathsRef.current, currentTrackRef.current?.filePath);
  }, []);
  const toggleShuffle = React.useCallback(() => setShuffle(!isShuffleRef.current), [setShuffle]);
  const libraryRef = useRef(library);
  libraryRef.current = library;
  // Mirror ref (same idiom as viewRef/libraryRef): lets the Services handler
  // insert relative to what's playing without re-subscribing on every track change.
  const currentTrackRef = useRef(currentTrack);
  currentTrackRef.current = currentTrack;
  const [restoreAttempted, setRestoreAttempted] = useState(false);
  // The session (see "The session" below): applied once the library is back; saved only after.
  const applySessionRef = useRef(() => {});
  const sessionReadyRef = useRef(false);
  const keptRef = useRef(null);
  const [keptSaver] = useState(() => createKeptSaver());
  // Applied once the restored "current" track's <audio> fires loadedmetadata - can't seek
  // before that, the element has no seekable duration yet.
  const pendingResumeTimeRef = useRef(0);
  // Setting currentTrack on restore changes <audio>'s src, which re-triggers the browser's
  // native autoplay (the autoplay attribute applies to every src change, not just first
  // mount) - this suppresses exactly that one unwanted play (also the reload after a tag
  // write while paused). No timer: it waits for that autoplay however long the file takes
  // to load. It used to expire after 3s, and on a slow Mac (measured under Rosetta) the
  // restored song loaded later than that and started playing by itself. Instead every
  // deliberate play clears it first (playTrack, togglePlay, the repeat-one restart: every
  // way to start a song, media keys and the strip included), so it can never swallow a
  // real click, and a file that fails to load clears it too (onError). A flag left armed
  // used to pause the next song that started.
  const suppressNextAutoplayRef = useRef(false);
  const fac = useRef(new FastAverageColor());
  // blob: URL currently held by navigator.mediaSession artwork (revoked on replace).
  const mediaArtUrlRef = useRef(null);

  // Strip mode (File > Strip Mode): the slim player beside the Dock is its OWN window
  // (StripApp.jsx), and this one is hidden meanwhile, but the music is still played here. So
  // while it's on, this page reports the player's state to it and takes its commands (below).
  const [isStripMode, setIsStripMode] = useState(false);
  React.useEffect(() => {
    const api = window.electronAPI;
    const unsubscribe = api?.onStripMode?.((on) => setIsStripMode(!!on));
    api?.getStripMode?.().then((on) => setIsStripMode(!!on)).catch(() => {});
    return unsubscribe;
  }, []);

  // History State
  const [playbackHistory, setPlaybackHistory] = useState([]);

  // Which multi-track source (if any) populated the currently-playing queue —
  // null means plain/unlabeled playback. Shape: { label: 'Infected Mushroom',
  // item: { type: 'artist', key: 'Infected Mushroom' } }, `item` reusing the
  // exact shape `homeDetailItem` already uses, so "jump back" is just opening
  // that same detail page. UI state, kept across a relaunch by the session (below), never
  // something the user names or manages; see the queueSource-setting/-clearing
  // comments on playAllTracks/playTrack/playTrackFresh below for the rules.
  const [queueSource, setQueueSource] = useState(null);

  const playTrack = React.useCallback((track, isBack = false, source) => {
    // A deliberate play: never swallowed by the restore-time autoplay suppressor (see its ref).
    suppressNextAutoplayRef.current = false;
    if (!isBack && currentTrack && currentTrack.filePath !== track.filePath) {
      setPlaybackHistory(prev => {
        const newHistory = [...prev, currentTrack];
        if (newHistory.length > HISTORY_KEPT) newHistory.shift();
        return newHistory;
      });
    }
    // Asking for the track that's ALREADY loaded gives <audio> an identical
    // src, so React makes no DOM change, autoPlay never re-fires, and the
    // element just sits where it was — paused, mid-track. Restart it by hand.
    // Every "play this" route funnels through here (Finder double-click, the
    // confirm modal's Play, drag-and-drop, row double-click), so this one
    // branch covers all of them.
    if (currentTrack?.filePath === track.filePath && audioRef.current) {
      // (the autoplay suppressor was cleared above: armed, onPlay would re-pause us at once)
      if (audioRef.current.error) audioRef.current.load(); // it failed before (its drive was away)
      audioRef.current.currentTime = 0;
      audioRef.current.play().catch(() => { /* autoplay policy, or unreadable file — onError handles the latter */ });
    }
    setCurrentTrack(track);
    // `source` has three meaningful states, not two: omitted (undefined) —
    // this is a plain queue *continuation* (skip next/prev, natural
    // end-of-track advance, the forced-queue drain after Play All) — leave
    // queueSource exactly as it was, since we're still inside the same list.
    // `null` — an explicit fresh single-track pick (see playTrackFresh below)
    // that breaks away from whatever was queued — clear it. An object — a new
    // multi-track source (playAllTracks) — replace it.
    if (source !== undefined) setQueueSource(source);
  }, [currentTrack]);

  // The `playTrack` handed to plain row-click/double-click/Enter interactions
  // (Library, Home, detail pages) — anywhere a single ad-hoc track is chosen
  // outside of Play All/Shuffle. Always clears queueSource: manually picking
  // one specific track is a deliberate break from whatever multi-track queue
  // (an artist's Play All, later a Mix) was previously playing, so the
  // "Playing from: X" breadcrumb would be lying if it stuck around.
  const playTrackFresh = React.useCallback((track, isBack = false) => {
    playTrack(track, isBack, null);
  }, [playTrack]);

  // Starts a list playing (see playQueue.js): `tracks` is the list, `start` the song picked (or
  // none: its first, or a random one when shuffled). `shuffle` given (a page's own Play / Shuffle
  // buttons) also sets the player's Shuffle to match; left out (a song picked from a list), the
  // player's Shuffle decides. It replaces whatever list was playing; "Play Next" songs stay.
  // A song whose file is missing doesn't interrupt what is playing: its file is looked for once
  // more (a drive plugged in a moment ago), and if it still isn't there the toast says so.
  const takeNextRef = useRef(null);
  const startListRef = useRef(null);
  const startList = React.useCallback((tracks, opts = {}) => {
    const { start = null, shuffle, source = null, isBack = false, rechecked = false } = opts;
    const kind = lookRef.current === 'new' ? 'list' : opts.kind ?? 'list'; // (see playQueueRef)
    if (!tracks || tracks.length === 0) return null;
    const isPresent = (t) => !missingPathsRef.current.has(t.filePath);
    if (start ? !isPresent(start) : !tracks.some(isPresent)) {
      if (rechecked) showToastRef.current?.(start ? `"${start.title}" can't be found. Is its drive connected?` : "These songs can't be found. Is their drive connected?");
      else checkMissingRef.current?.(start ? [start.filePath] : tracks.map(t => t.filePath)).then(() => startListRef.current(tracks, { ...opts, rechecked: true }));
      return null;
    }
    const sh = shuffle ?? isShuffleRef.current;
    if (shuffle !== undefined && shuffle !== isShuffleRef.current) setIsShuffle(shuffle);
    const paths = tracks.map(t => t.filePath);
    let q = startQueue({ kind, paths, start: start?.filePath ?? null, shuffle: sh });
    if (!start && missingPathsRef.current.has(q.at ?? paths[0])) {
      q = markPlayed(q, neighbour(q, paths, q.at ?? paths[0], 1, { wrap: true, playable: (p) => !missingPathsRef.current.has(p) }), paths);
    }
    playQueueRef.current = q;
    // Another list takes over: songs that were only visiting are done (but for those still to play).
    setVisitors(v => {
      if (v.some(t => paths.includes(t.filePath))) return v;
      const staying = v.filter(t => forcedNextQueueRef.current.includes(t.filePath));
      return staying.length === v.length ? v : staying;
    });
    const first = start ?? tracks.find(t => t.filePath === q.at) ?? tracks[0];
    listsPlayedStore.set(withList(listsPlayedStore.get(), { at: Date.now(), source, paths, start: first.filePath }));
    playTrack(first, isBack, source);
    return first;
  }, [playTrack]);
  startListRef.current = startList;

  // `ms` longer than usual = something the user must get to read: until then no other toast takes its place.
  const toastHoldRef = useRef(0);
  // `actions`: buttons for a look that shows them ({ label, onPick }), with words of their own for it
  // (`text`) and time to reach them.
  const showToast = React.useCallback((msg, ms = 3500, { text = msg, actions = [] } = {}) => {
    const id = Date.now();
    if (id < toastHoldRef.current) return;
    if (ms > 3500) toastHoldRef.current = id + ms;
    if (actions.length && lookRef.current === 'new') ms = Math.max(ms, 7000);
    setToast({ msg, id, text, actions });
    setTimeout(() => setToast(t => t?.id === id ? null : t), ms);
  }, []);

  // Edit > Undo (⌘Z): everything done to the music, one step at a time (undoSteps.js).
  const [undoSteps] = useState(() => createUndoSteps());
  const undo = React.useCallback((step) => {
    const done = undoSteps.undo(step);
    if (done?.said) showToast(done.said); // (a change of many songs has its card)
  }, [undoSteps, showToast]);

  // ── Up next, changed by hand (the new design) ──────────────────────────────
  // `change` is one of upNextStore.js's pure functions. True if it changed anything.
  const editUpNext = React.useCallback((change) => {
    const before = upNextStore.get();
    const after = change(before);
    if (after.queue === before.queue && after.added === before.added) return false;
    upNextStore.set(after);
    undoSteps.add({ undo: () => upNextStore.set(undoUpNext(upNextStore.get(), before, after)), said: 'Up next is back as it was' });
    return true;
  }, [undoSteps]);
  // Songs the user adds: they play before the list goes on, and the library's order is not touched.
  // The song playing now is left out. Returns how many were added.
  const addToUpNext = React.useCallback((filePaths, { first = false } = {}) => {
    const paths = filePaths.filter(p => songByPathRef.current.has(p) && p !== currentTrackRef.current?.filePath);
    if (paths.length) editUpNext(s => addSongs(s, paths, { first }));
    return paths.length;
  }, [editUpNext]);
  // The same for songs that may be new to the library (Finder, the add dialog): those join it, at its end.
  const addNewToUpNext = React.useCallback((tracks, first) => {
    const have = new Set(libraryRef.current.map(t => t.filePath));
    const fresh = tracks.filter(t => !have.has(t.filePath));
    if (fresh.length) setLibrary(lib => [...lib, ...fresh]);
    const paths = tracks.map(t => t.filePath).filter(p => p !== currentTrackRef.current?.filePath);
    if (paths.length) editUpNext(s => addSongs(s, paths, { first }));
    return paths.length;
  }, [editUpNext]);
  // { paths, from, to, before }: see moveSongs in upNextStore.js
  const moveInUpNext = React.useCallback((move) => {
    const current = currentTrackRef.current?.filePath ?? null;
    const paths = move.paths.filter(p => songByPathRef.current.has(p) && (move.from || p !== current));
    return paths.length > 0 && editUpNext(s => moveSongs(s, { ...move, to: current ? move.to : 'added', paths, current }));
  }, [editUpNext]);
  const removeFromUpNext = React.useCallback((which) => editUpNext(s => removeSongs(s, which)), [editUpNext]);
  const clearUpNext = React.useCallback(() => editUpNext(clearSongs), [editUpNext]);
  // Plays a song of Up next ('added', 'list') or of those played before ('played') now. Of the list, it
  // goes on from there; the songs added stay. One played before leaves all that comes next as it is.
  const jumpTo = React.useCallback(async (filePath, from) => {
    if (missingPathsRef.current.has(filePath)) await checkMissingRef.current?.([filePath]);
    const track = songByPathRef.current.get(filePath);
    if (!track) return;
    if (missingPathsRef.current.has(filePath)) { showToast(`"${track.title}" can't be found. Is its drive connected?`); return; }
    if (from === 'added') forcedNextQueueRef.current = forcedNextQueueRef.current.filter(p => p !== filePath);
    else if (from === 'list') playQueueRef.current = markPlayed(playQueueRef.current, filePath, visiblePathsRef.current);
    playTrack(track);
  }, [playTrack, showToast]);
  // The new design is coming on (PlayerHost.jsx): the old one's live Library list stays as it is now.
  const fixList = React.useCallback(() => { playQueueRef.current = listFor(playQueueRef.current, visiblePathsRef.current, currentTrackRef.current?.filePath, isShuffleRef.current); }, []);

  // Songs opened from Finder (a double-click, Open With, the "Sonus - Play" service): they play, in
  // order, and the library stays exactly as it is. The ones it doesn't have are `visitors`.
  // Deliberately does NOT setIsPlaying(true) optimistically. playTrack starts
  // the audio (or <audio autoPlay> does, for a genuinely new src) and the
  // element's own play/pause events are the single source of truth. Claiming
  // "playing" before any sound exists is exactly what turned an old bug from
  // "nothing happened" into "looks stuck": the button showed Pause over silence.
  const playOpened = React.useCallback((opened) => {
    if (!opened || opened.length === 0) return;
    const inLibrary = new Map(libraryRef.current.map(t => [t.filePath, t]));
    const guests = opened.filter(t => !inLibrary.has(t.filePath));
    // just read from disk, so any "missing" mark on them is out of date
    const known = new Set(missingPathsRef.current);
    opened.forEach(t => known.delete(t.filePath));
    missingPathsRef.current = known;
    setLibrary(lib => markMissing(lib, [], opened.map(t => t.filePath)));
    setVisitors(guests);
    const list = opened.map(t => inLibrary.get(t.filePath) ?? t);
    startList(list, { start: list[0] });
    shellRef.current.onOpened?.();
    if (guests.length > 0) {
      showToastRef.current?.(guests.length === 1
        ? `Playing "${guests[0].title}" without adding it to your library`
        : `Playing ${guests.length.toLocaleString('en-US')} songs without adding them to your library`);
    }
  }, [startList]);
  const playOpenedRef = useRef(playOpened);
  playOpenedRef.current = playOpened;

  React.useEffect(() => {
    let active = true;
    if (currentTrack?.thumb) {
      fac.current.getColorAsync(currentTrack.thumb)
        .then(color => {
           if (!active) return;
           const [r, g, b] = color.value;
           setArtworkRgb({ r, g, b });
        })
        .catch(e => console.log(e));
    } else {
      setArtworkRgb(null);
    }

    if ('mediaSession' in navigator && currentTrack) {
      const meta = {
        title: currentTrack.title || 'Unknown Title',
        artist: currentTrack.artist || 'Unknown Artist',
        album: currentTrack.album || 'Unknown Album',
      };
      // Text first, artwork async: MediaImage only accepts http/https/data/blob
      // schemes, so the sonus-thumb:// thumbnail is fetched (CORS-enabled
      // protocol) and handed over as a blob: URL.
      navigator.mediaSession.metadata = new MediaMetadata({ ...meta, artwork: [] });
      if (currentTrack.thumb) {
        fetch(currentTrack.thumb)
          .then(res => res.ok ? res.blob() : null)
          .then(blob => {
            if (!active || !blob) return;
            if (mediaArtUrlRef.current) URL.revokeObjectURL(mediaArtUrlRef.current);
            mediaArtUrlRef.current = URL.createObjectURL(blob);
            navigator.mediaSession.metadata = new MediaMetadata({
              ...meta,
              artwork: [{ src: mediaArtUrlRef.current, sizes: '300x300', type: blob.type || 'image/jpeg' }],
            });
          })
          .catch(() => { /* no artwork in the media widget — fine */ });
      }
    }

    return () => { active = false; };
  }, [currentTrack]);

  React.useEffect(() => {
    if (!window.electronAPI) return;

    // Finder double-click / Open With: the opened files only play. A *cold* launch
    // never arrives here - main.js hands them over with library:load instead.
    const unsubFile = window.electronAPI.onOpenExternalFile?.((payload) => {
      const tracks = Array.isArray(payload) ? payload : payload?.tracks;
      const failed = Array.isArray(payload) ? 0 : (payload?.failedCount ?? 0);
      if (tracks?.length > 0) playOpened(tracks);
      else if (failed > 0) showToast(`Couldn't open ${failed} file${failed > 1 ? 's' : ''}`);
    });

    return () => {
      unsubFile?.();
    };
  }, [playOpened, showToast]);

  // Restore the library saved on last quit, and then play the songs this launch was opened with
  // (`opened`), if any. Opened songs that got here first keep playing; the library still comes back.
  React.useEffect(() => {
    if (!window.electronAPI?.loadLibraryState) {
      setRestoreAttempted(true);
      return;
    }
    window.electronAPI.loadLibraryState().then(({ tracks, currentTrackPath, currentTime: savedTime, failedOpenCount, session, libraryRecovered, libraryDamaged, libraryUnreadable, kept, keptProblems, visitors: savedVisitors, opened }) => {
      restoreKept(kept);
      keptRef.current = kept;
      // main.js falls back to the saved session when every file handed to us on
      // launch was unreadable - say so rather than silently ignoring the open.
      if (failedOpenCount > 0) {
        showToast(`Couldn't open ${failedOpenCount} file${failedOpenCount > 1 ? 's' : ''}`);
      }
      const notice = libraryRecovered ? 'Your library file was damaged, so Sonus restored its latest backup.'
        : libraryDamaged ? 'Your library file was damaged and had no backup. Sonus kept the damaged file.'
        : libraryUnreadable ? "Sonus couldn't read your library, so it won't save changes until you reopen it." : null;
      const notices = [notice, keptNotice(keptProblems)].filter(Boolean).join(' ');
      if (notices) showToast(notices, 10000);
      setsUnreadRef.current = !!keptProblems?.some((p) => p.name === 'sets' && p.kind === 'unreadable');
      const isOpen = !!opened?.length || !!currentTrackRef.current; // something plays (or is about to) already
      if (tracks.length > 0 && libraryRef.current.length === 0) {
        setLibrary(tracks);
        libraryRef.current = tracks; // (playOpened below reads it before the next render)
      }
      const everySong = isOpen ? tracks : [...tracks, ...(savedVisitors ?? [])];
      const restoredCurrent = !isOpen && currentTrackPath ? everySong.find(t => t.filePath === currentTrackPath) : null;
      if (restoredCurrent) {
        if (savedVisitors?.length) setVisitors(savedVisitors);
        // A restored song comes back paused: its <audio autoPlay> is suppressed and the
        // saved position re-applied.
        suppressNextAutoplayRef.current = true;
        pendingResumeTimeRef.current = savedTime || 0;
        setCurrentTrack(restoredCurrent);
      }
      if (session && (everySong.length > 0 || isOpen)) applySessionRef.current(session, everySong, { hasTrack: !!restoredCurrent, openedFiles: isOpen, upNext: kept?.['up-next'] });
      if (opened?.length) playOpenedRef.current(opened);
      setLibraryTrouble(libraryUnreadable ? 'unreadable' : libraryDamaged ? 'damaged' : null);
    }).catch((err) => { setLibraryTrouble('unreadable'); throw err; }).finally(() => {
      setRestoreAttempted(true);
      sessionReadyRef.current = true; // from now on the session may be saved (never before: it would overwrite the saved one with defaults)
      keptSaver.start(keptRef.current);
    });
  }, [showToast, keptSaver]);

  // Debounced so rapid changes (bulk add, drag-reorder) don't spam disk writes. Gated on
  // restoreAttempted (and keyed on it) rather than just checking library.length, so once the
  // initial restore settles - whichever side won the open-file race above - this effect
  // reliably re-runs with the final, correct state instead of writing a premature empty
  // library over a save that hasn't been applied yet.
  React.useEffect(() => {
    if (!restoreAttempted) return;
    const timer = setTimeout(() => {
      window.electronAPI?.saveLibraryState?.({
        trackPaths: library.map(t => t.filePath),
        currentTrackPath: currentTrack?.filePath ?? null,
        currentTime: audioRef.current?.currentTime ?? 0
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [library, currentTrack, restoreAttempted]);

  // Songs added by hand (drag and drop, Add Music): `action` is the dialog's choice.
  const addTracks = (action, newTracks) => {
    if (action === 'play') {
      // They join the library, and play. An empty library simply becomes them (and, being the
      // whole list, keeps playing what is added to it later).
      const have = new Set(library.map(t => t.filePath));
      const fresh = newTracks.filter(t => !have.has(t.filePath));
      if (fresh.length) setLibrary([...library, ...fresh]);
      const list = newTracks.map(t => libraryByPath.get(t.filePath) ?? t);
      startList(list, { kind: library.length === 0 ? 'library' : 'list', start: list[0] });
      return;
    }

    if (lookRef.current === 'new') { addNewToUpNext(newTracks, action === 'play-next'); return; }

    if (action === 'play-next') {
      // Every selected track becomes "play next", whether or not it was
      // already in the library — see queueTracksFromService above for the
      // full reasoning (same fix, same shape, different entry point).
      const moving = newTracks.filter(t => t.filePath !== currentTrack?.filePath);
      const movingPaths = new Set(moving.map(t => t.filePath));
      const rest = library.filter(t => !movingPaths.has(t.filePath));
      const currentIndex = currentTrack ? rest.findIndex(t => t.filePath === currentTrack.filePath) : -1;
      const insertAt = currentIndex === -1 ? 0 : currentIndex + 1;
      setLibrary([...rest.slice(0, insertAt), ...moving, ...rest.slice(insertAt)]);
      // Most recent "Play Next" plays first, mirroring the insert-after-current order above.
      forcedNextQueueRef.current = [...moving.map(t => t.filePath), ...forcedNextQueueRef.current];
    } else if (action === 'add-to-queue') {
      const existingPaths = new Set(library.map(t => t.filePath));
      const uniqueNew = newTracks.filter(t => !existingPaths.has(t.filePath));
      setLibrary([...library, ...uniqueNew]);
      // ...and join the list that is playing (at its end, or among what's to come when shuffled)
      playQueueRef.current = withAdded(playQueueRef.current, uniqueNew.map(t => t.filePath), currentTrack?.filePath);
    }
  };

  // Songs that are only playing (visitors) join the library, at its end. Nothing else changes.
  const addToLibrary = React.useCallback((paths) => {
    const adding = new Set(paths);
    const have = new Set(libraryRef.current.map(t => t.filePath));
    const fresh = visitorsRef.current.filter(t => adding.has(t.filePath) && !have.has(t.filePath));
    if (fresh.length === 0) return;
    setLibrary(lib => [...lib, ...fresh]);
    setVisitors(v => v.filter(t => !adding.has(t.filePath)));
    showToastRef.current?.(fresh.length === 1 ? 'Added to your library' : `Added ${fresh.length.toLocaleString('en-US')} songs to your library`);
  }, []);

  const removeTracks = React.useCallback((tracksToRemovePaths) => {
    if (!tracksToRemovePaths || tracksToRemovePaths.length === 0) return;

    const removing = new Set(tracksToRemovePaths);
    const step = removalStep(libraryRef.current, removing);
    if (step.length > 0) {
      const back = undoSteps.add({
        undo: () => setLibrary(lib => putBack(lib, step)),
        said: step.length === 1 ? `"${step[0].track.title}" is back in your library` : `${songCount(step.length)} are back in your library`,
      });
      const what = `Removed ${step.length === 1 ? `"${step[0].track.title}"` : `${step.length.toLocaleString('en-US')} songs`}`;
      showToastRef.current?.(`${what}. Press ⌘Z to undo.`, undefined, { text: what, actions: [{ label: 'Undo', onPick: () => undo(back) }] });
    }
    takeOutRef.current(tracksToRemovePaths);
  }, [undo, undoSteps]);

  // Songs leave the library, and the song playing with them, if it is one of them.
  const takeOutRef = useRef(null);
  takeOutRef.current = (tracksToRemovePaths) => {
    const removing = new Set(tracksToRemovePaths);
    setLibrary(prevLib => prevLib.filter(t => !removing.has(t.filePath)));
    setVisitors(v => (v.some(t => removing.has(t.filePath)) ? v.filter(t => !removing.has(t.filePath)) : v));

    shellRef.current.onTracksRemoved?.(tracksToRemovePaths);

    if (currentTrack && removing.has(currentTrack.filePath)) {
       // The new design goes on with what is up next, as it shows.
       // In the old one, advance within the *displayed* (sorted) order, matching what the user sees.
       const sorted = shellRef.current.sorted ?? library;
       const currentIndex = sorted.findIndex(t => t.filePath === currentTrack.filePath);
       const canPlay = (t) => !removing.has(t.filePath) && !missingPathsRef.current.has(t.filePath);
       const next = lookRef.current === 'new' ? takeNextRef.current({ wrap: true, except: removing })
         : sorted.slice(currentIndex + 1).find(canPlay) ?? sorted.findLast(canPlay);
       if (next) {
         // (the list's place was the song that is gone; takeNext knows better, above)
         if (lookRef.current !== 'new' && removing.has(playQueueRef.current?.at)) playQueueRef.current = markPlayed(playQueueRef.current, next.filePath, visiblePathsRef.current);
         playTrack(next, isPlaying || lookRef.current === 'new'); // (a song that is gone is nothing to go back to)
       } else {
         setCurrentTrack(null);
         setIsPlaying(false);
         if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current.src = '';
         }
       }
    }
  };

  // Music being added in the new design: no question first, it goes in at the library's end while it is
  // read. What can be done with it after (play it, take it out again) is on its card.
  const { adding, closeAdding } = useAddMusic({
    isEmpty: () => libraryRef.current.length === 0,
    take: (tracks) => {
      const have = new Set(libraryRef.current.map(t => t.filePath));
      const fresh = tracks.filter(t => !have.has(t.filePath));
      if (!fresh.length) return fresh;
      const coming = new Set(fresh.map(t => t.filePath));
      libraryRef.current = [...libraryRef.current, ...fresh]; // (the next group may come before the next render)
      setLibrary(lib => { const has = new Set(lib.map(t => t.filePath)); return [...lib, ...fresh.filter(t => !has.has(t.filePath))]; });
      setVisitors(v => (v.some(t => coming.has(t.filePath)) ? v.filter(t => !coming.has(t.filePath)) : v));
      return fresh;
    },
    onAdded: (paths) => { addedStepRef.current = undoSteps.add({ undo: () => { takeOutRef.current(paths); closeAdding(); }, said: `${songCount(paths.length)} taken out again. The files are where they were.` }); },
  });
  const addedStepRef = useRef(null);
  const undoAdding = React.useCallback(() => undo(addedStepRef.current ?? null), [undo]);

  // Finder Services ("Add to Queue in Sonus" / "Play Next in Sonus"). Unlike a
  // double-click, these add the songs to the library and never change what's
  // playing — they only queue, exactly as their menu labels say. Returns how
  // many tracks were actually queued.
  const queueTracksFromService = React.useCallback((action, newTracks) => {
    const lib = libraryRef.current;
    if (lookRef.current === 'new') return addNewToUpNext(newTracks, action === 'play-next');

    if (action === 'play-next') {
      // Every selected track becomes "play next", whether or not it was
      // already in the library — that's an explicit request to play this
      // specific file next, not a request to add a row, so an existing track
      // must not be silently dropped just because it isn't new. Its row is
      // pulled out of its current spot and reinserted alongside any
      // brand-new ones, right after the current track, so the visible order
      // matches what will actually play; forcedNextQueueRef is what actually
      // drives playback order though (see playNext()) — shuffle ignores row
      // position entirely.
      const ct = currentTrackRef.current;
      // Can't move the currently-playing track to "after itself" — and
      // there's nothing meaningful to do if you Play Next the track that's
      // already playing, so it's excluded rather than queued.
      const moving = newTracks.filter(t => t.filePath !== ct?.filePath);
      const movingPaths = new Set(moving.map(t => t.filePath));
      const rest = lib.filter(t => !movingPaths.has(t.filePath));
      const currentIndex = ct ? rest.findIndex(t => t.filePath === ct.filePath) : -1;
      const insertAt = currentIndex === -1 ? 0 : currentIndex + 1;
      setLibrary([...rest.slice(0, insertAt), ...moving, ...rest.slice(insertAt)]);
      forcedNextQueueRef.current = [...moving.map(t => t.filePath), ...forcedNextQueueRef.current];
      return moving.length;
    }

    // Add to Queue: appending an already-present track would just duplicate
    // its row, and unlike Play Next there's no ordering ambiguity to
    // resolve — it's already somewhere in the queue, so skipping it is
    // correct as-is.
    const existingPaths = new Set(lib.map(t => t.filePath));
    const uniqueNew = newTracks.filter(t => !existingPaths.has(t.filePath));
    if (uniqueNew.length === 0) return 0;
    setLibrary([...lib, ...uniqueNew]);
    playQueueRef.current = withAdded(playQueueRef.current, uniqueNew.map(t => t.filePath), currentTrackRef.current?.filePath);
    return uniqueNew.length;
  }, [addNewToUpNext]);

  React.useEffect(() => {
    if (!window.electronAPI) return;
    const unsub = window.electronAPI.onServiceAction?.(({ action, tracks }) => {
      if (!tracks || tracks.length === 0) return;
      const added = queueTracksFromService(action, tracks);
      if (lookRef.current === 'new') {
        showToast(added === 0 ? 'That song is playing now' : action === 'play-next' ? `${songCount(added)} playing next` : `Added ${songCount(added)} to Up next`);
        return;
      }
      if (added === 0) {
        showToast('Already in queue');
        return;
      }
      const plural = added > 1 ? 's' : '';
      showToast(action === 'play-next'
        ? `${added} track${plural} playing next`
        : `Added ${added} track${plural} to queue`);
    });
    return unsub;
  }, [queueTracksFromService, showToast]);

  // New details for songs already in the library (and for the one playing).
  const patchTracks = React.useCallback((updated) => {
    const byPath = new Map(updated.map(t => [t.filePath, t]));
    setLibrary(lib => lib.map(t => byPath.get(t.filePath) ?? t));
    setVisitors(v => (v.some(t => byPath.has(t.filePath)) ? v.map(t => byPath.get(t.filePath) ?? t) : v));
    setCurrentTrack(ct => ct && byPath.has(ct.filePath) ? byPath.get(ct.filePath) : ct);
    refreshSets(updated);
  }, []);

  // Songs only playing that are wanted for good (a heart, a Set): they join the library first.
  const keepVisitors = React.useCallback((paths) => {
    if (lookRef.current === 'new') addToLibrary(paths);
  }, [addToLibrary]);

  // Hearts (favourites.js). Old design: ⌘Z there is for removed songs only, as it always was.
  const setFavourite = React.useCallback((paths, on) => {
    const before = favouritesStore.get();
    const now = Date.now();
    const changing = paths.filter(p => before.has(p) !== on);
    if (!changing.length) return;
    if (on) keepVisitors(changing);
    favouritesStore.set(withHearts(before, changing.map(p => [p, on ? now : null])));
    if (lookRef.current !== 'new') return;
    undoSteps.add({
      undo: () => favouritesStore.set(withHearts(favouritesStore.get(), changing.map(p => [p, before.get(p) ?? null]))),
      said: changing.length === 1 ? (on ? 'No longer in Favourites' : 'Back in Favourites') : `${songCount(changing.length)} ${on ? 'no longer' : 'back'} in Favourites`,
    });
  }, [keepVisitors, undoSteps]);

  // ── Sets (setsStore.js). Each change can be undone ─────────────────────────
  // The new design opens for the first time: an order the user made by hand in the Library is kept as a
  // Set. Once only, so that it stays away when it is deleted.
  const setsUnreadRef = useRef(false);
  React.useEffect(() => {
    if (look !== 'new' || !restoreAttempted || setsUnreadRef.current || setsStore.get().myOrder) return;
    const s = setsStore.get(), lib = libraryRef.current, now = Date.now();
    setsStore.set({ ...s, myOrder: now, sets: isHandMade(lib) ? newSet(s.sets, { id: `order-${now.toString(36)}`, name: 'My order', tracks: lib, now }) : s.sets });
  }, [look, restoreAttempted]);
  const lastSetStep = useRef(null);
  const editSet = React.useCallback((id, change, said) => {
    const before = setsStore.get().sets;
    const sets = change(before, Date.now());
    if (sets.length === before.length && sets.every((s, i) => s === before[i])) return false;
    setsStore.set({ ...setsStore.get(), sets });
    lastSetStep.current = undoSteps.add({ undo: () => setsStore.set({ ...setsStore.get(), sets: putSetBack(setsStore.get().sets, id, before) }), said });
    return true;
  }, [undoSteps]);
  const songsAt = (paths) => paths.map(p => songByPathRef.current.get(p)).filter(Boolean);
  const nameOf = (id) => setsStore.get().sets.find(s => s.id === id)?.name || 'The Set';
  const keepVisitorsRef = useRef(keepVisitors);
  keepVisitorsRef.current = keepVisitors;
  const [sets] = useState(() => ({ // (made once: everything in it reads what is true by then)
    /** Returns its id. */
    make: (name, paths = []) => {
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      keepVisitorsRef.current(paths);
      editSet(id, (all, now) => newSet(all, { id, name, tracks: songsAt(paths), now }), `"${name}" is gone again`);
      return id;
    },
    /** Returns how many were not in it already. */
    add: (id, paths) => {
      const size = () => setsStore.get().sets.find(s => s.id === id)?.songs.length ?? 0;
      const was = size();
      keepVisitorsRef.current(paths);
      editSet(id, (all, now) => addToSet(all, id, songsAt(paths), now), `"${nameOf(id)}" is back as it was`);
      return size() - was;
    },
    remove: (id, paths) => editSet(id, (all, now) => removeFromSet(all, id, paths, now), `"${nameOf(id)}" is back as it was`),
    move: (id, paths, before) => editSet(id, (all, now) => moveInSet(all, id, paths, before, now), `"${nameOf(id)}" is back as it was`),
    rename: (id, name) => editSet(id, (all, now) => renameSet(all, id, name, now), `It is called "${nameOf(id)}" again`),
    delete: (id) => editSet(id, (all) => deleteSet(all, id), `"${nameOf(id)}" is back`),
    /** Takes back the last of these, if that wasn't done yet (the Undo on a message about it). */
    undo: () => lastSetStep.current && undo(lastSetStep.current),
  }));

  // Looks for the files of these songs (all of them by default) and marks who is missing and who
  // is back. Nothing is ever removed for being missing: an unplugged drive is not a deleted song.
  const checkMissing = React.useCallback(async (only) => {
    const none = { lost: [], back: [] };
    if (!window.electronAPI?.checkPaths) return none;
    const paths = only ?? [...songByPathRef.current.keys()];
    if (paths.length === 0) return none;
    const exists = await window.electronAPI.checkPaths(paths);
    const found = diffMissing(paths, exists, missingPathsRef.current);
    const { lost, back } = found;
    if (!lost.length && !back.length) return found;
    const known = new Set(missingPathsRef.current);
    lost.forEach(p => known.add(p));
    back.forEach(p => known.delete(p));
    missingPathsRef.current = known;
    setLibrary(lib => markMissing(lib, lost, back));
    setVisitors(v => markMissing(v, lost, back));
    if (back.length > 0) {
      // the song on the player failed to load while it was away: load it again, still paused
      const audio = audioRef.current;
      if (audio?.error && back.includes(currentTrackRef.current?.filePath)) {
        suppressNextAutoplayRef.current = true;
        audio.load();
      }
      // it may have been edited meanwhile, or never read at all (unchanged files come from the index)
      window.electronAPI.parseFiles?.(back).then(tracks => { if (tracks?.length) patchTracks(tracks); }).catch(() => {});
    }
    return found;
  }, [patchTracks]);
  checkMissingRef.current = checkMissing;
  showToastRef.current = showToast;

  // (said about the library only: a song that is just visiting says so when it can't play)
  const sayMissing = React.useCallback((found) => {
    const inLibrary = new Set(libraryRef.current.map(t => t.filePath));
    const lost = found.lost.filter(p => inLibrary.has(p));
    const back = found.back.filter(p => inLibrary.has(p));
    if (lost.length > 0) showToast(lostMessage(lost.length));
    else if (back.length > 0) showToast(backMessage(back.length));
  }, [showToast]);

  // Checked when the window gets focus (files are moved in Finder), and, while any song is missing,
  // every half minute (a drive plugged in with Sonus in front brings no focus event).
  const anyMissing = missingPaths.size > 0;
  React.useEffect(() => {
    let timer = null;
    const handleFocus = () => {
      clearTimeout(timer);
      timer = setTimeout(() => checkMissing().then(sayMissing).catch(() => {}), 500);
    };
    window.addEventListener('focus', handleFocus);
    return () => { window.removeEventListener('focus', handleFocus); clearTimeout(timer); };
  }, [checkMissing, sayMissing]);
  React.useEffect(() => {
    if (!anyMissing) return;
    const timer = setInterval(() => checkMissing([...missingPathsRef.current]).then(sayMissing).catch(() => {}), 30000);
    return () => clearInterval(timer);
  }, [anyMissing, checkMissing, sayMissing]);

  // Background library reconciliation pushes from the main process: after the
  // instant cached load, stale entries are re-parsed and missing files marked.
  React.useEffect(() => {
    if (!window.electronAPI) return;
    const unsubUpdated = window.electronAPI.onLibraryUpdated?.(({ updated, missing }) => {
      // (looked at again rather than taken as said: it marks, and the file may be back already)
      if (missing?.length > 0) checkMissing(missing).then(sayMissing).catch(() => {});
      if (updated?.length > 0) patchTracks(updated);
    });
    const unsubProgress = window.electronAPI.onReindexProgress?.(({ done, total }) => {
      showToast(done < total ? `Updating library… ${done} / ${total}` : `Library updated — ${total} tracks refreshed`);
    });
    return () => { unsubUpdated?.(); unsubProgress?.(); };
  }, [checkMissing, sayMissing, patchTracks, showToast]);

  // "Play Next" for tracks already in the library (right-click menu). Repositions them right
  // after the current track - purely a visual cue, since forcedNextQueueRef (below) is what
  // actually drives playback priority and already works correctly under shuffle.
  const playTracksNext = React.useCallback((filePaths) => {
    if (!filePaths || filePaths.length === 0) return;
    if (lookRef.current === 'new') {
      // Nothing playing: they start at once. The library's own order is never touched.
      // Returns how many were added.
      if (currentTrackRef.current) return addToUpNext(filePaths, { first: true });
      startList(filePaths.map(p => songByPathRef.current.get(p)).filter(Boolean));
      return 0;
    }

    // Sort into the library's existing order (not click/selection order) so multi-select
    // lands in a predictable, top-to-bottom sequence rather than whatever order rows were
    // clicked in.
    const indexByPath = new Map(library.map((t, i) => [t.filePath, i]));
    const tracksToQueue = filePaths
      .filter(fp => indexByPath.has(fp) && fp !== currentTrack?.filePath)
      .sort((a, b) => indexByPath.get(a) - indexByPath.get(b))
      .map(fp => library.find(t => t.filePath === fp));

    if (tracksToQueue.length === 0) return;

    if (!currentTrack) {
      // Nothing playing - the first one starts immediately; any rest queue up right after it.
      const [first, ...rest] = tracksToQueue;
      playQueueRef.current = markPlayed(playQueueRef.current, first.filePath, visiblePathsRef.current);
      playTrack(first, false);
      if (rest.length > 0) {
        setLibrary(lib => {
          const withoutRest = lib.filter(t => !rest.some(r => r.filePath === t.filePath));
          const insertAt = withoutRest.findIndex(t => t.filePath === first.filePath) + 1;
          return [...withoutRest.slice(0, insertAt), ...rest, ...withoutRest.slice(insertAt)];
        });
        forcedNextQueueRef.current = [...rest.map(t => t.filePath), ...forcedNextQueueRef.current];
      }
      return;
    }

    setLibrary(lib => {
      const withoutQueued = lib.filter(t => !tracksToQueue.some(q => q.filePath === t.filePath));
      const insertAt = withoutQueued.findIndex(t => t.filePath === currentTrack.filePath) + 1;
      return [...withoutQueued.slice(0, insertAt), ...tracksToQueue, ...withoutQueued.slice(insertAt)];
    });
    forcedNextQueueRef.current = [...tracksToQueue.map(t => t.filePath), ...forcedNextQueueRef.current];
  }, [library, currentTrack, playTrack, addToUpNext, startList]);

  // Space = global play/pause. Skips text fields (typing) and buttons (space
  // already "clicks" a focused button natively — double-toggling would undo it).
  // Delete/Backspace track removal now lives inside TrackList's keyboard handler.
  React.useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key !== ' ') return;
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'BUTTON')) return;
      e.preventDefault();
      togglePlayRef.current?.();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  React.useEffect(() => {
    const handleSeekKeyDown = (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      // Don't hijack the cursor-movement arrow keys while typing (search box, Tag Editor
      // inputs) - same activeElement check used for Cmd+A elsewhere in this file.
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
      const audio = audioRef.current;
      if (!audio) return;
      e.preventDefault();
      // Clicking a button leaves it focused with no visible ring, but Chromium's
      // :focus-visible heuristic retroactively shows that ring on the next key press of any
      // kind - blur it so seeking doesn't leave a stray highlight on whatever was clicked last.
      active?.blur?.();
      const delta = e.key === 'ArrowRight' ? 5 : -5;
      const newTime = Math.min(Math.max(audio.currentTime + delta, 0), audio.duration || Infinity);
      audio.currentTime = newTime;
      playbackClock.jump(newTime);
    };
    window.addEventListener('keydown', handleSeekKeyDown);
    return () => window.removeEventListener('keydown', handleSeekKeyDown);
  }, []);

  // Scrolls the shell's list to a song, if that list is on screen.
  const reveal = (filePath, force) => shellRef.current.revealTrack?.(filePath, force);

  // The song that plays next, taken from Up next (the only place that decides it), or null at the end.
  const takeNext = React.useCallback(({ wrap, except = null }) => {
    const byPath = songByPathRef.current;
    const playable = (p) => byPath.has(p) && !missingPathsRef.current.has(p) && !except?.has(p);

    // Songs the user added take priority over both shuffle and sequential order - they're an
    // explicit request. Any that were removed from the library before their turn, or whose file is
    // missing, are skipped.
    const added = forcedNextQueueRef.current;
    const i = added.findIndex(playable);
    forcedNextQueueRef.current = i < 0 ? (added.length ? [] : added) : added.slice(i + 1);
    if (i >= 0) return byPath.get(added[i]);

    // Then the list that is playing (playQueue.js), in its order. A song that ends the list with
    // Repeat off stops; Repeat All, or Next pressed by hand, goes round to its first song. No list
    // yet (a restored session from before lists, or a song started some other way): the Library.
    const live = visiblePathsRef.current;
    const current = currentTrackRef.current?.filePath ?? null;
    const q = playQueueRef.current ?? startQueue({ kind: lookRef.current === 'new' ? 'list' : 'library', paths: live, start: current, shuffle: isShuffleRef.current });
    const nextPath = neighbour(q, live, q.at ?? current, 1, { wrap, playable });
    playQueueRef.current = nextPath ? markPlayed(q, nextPath, live) : q;
    return nextPath ? byPath.get(nextPath) : null;
  }, []);
  takeNextRef.current = takeNext;

  const playNext = React.useCallback((isAutoPlay = false) => {
    if (songByPathRef.current.size === 0 || !currentTrack) return;
    
    if (isAutoPlay && repeatMode === 'one') {
      if (audioRef.current) {
        suppressNextAutoplayRef.current = false;
        audioRef.current.currentTime = 0;
        audioRef.current.play().catch(() => {});
      }
      return;
    }

    const next = takeNext({ wrap: repeatMode === 'all' || !isAutoPlay });
    if (!next) {
      setIsPlaying(false);
      if (audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.pause();
      }
      return;
    }
    playTrack(next, false);
    reveal(next.filePath, !isAutoPlay);
  }, [currentTrack, repeatMode, playTrack, takeNext]);
  const playNextRef = useRef(playNext);
  playNextRef.current = playNext;

  const playPrev = React.useCallback(() => {
    if (songByPathRef.current.size === 0 || !currentTrack) return;

    // Within the list that is playing: back through its order (the shuffled one when shuffled).
    // At its first song: Repeat All goes round to the last, otherwise the song starts again.
    const live = visiblePathsRef.current;
    const byPath = songByPathRef.current;
    const q = playQueueRef.current;
    if (q && (q.at ?? currentTrack.filePath) === currentTrack.filePath && queueSequence(q, live).includes(currentTrack.filePath)) {
      const prevPath = neighbour(q, live, currentTrack.filePath, -1, { wrap: repeatMode === 'all', playable: (p) => byPath.has(p) && !missingPathsRef.current.has(p) });
      if (prevPath) {
        playQueueRef.current = markPlayed(q, prevPath, live);
        playTrack(byPath.get(prevPath), true);
        reveal(prevPath, true);
      } else if (audioRef.current) {
        audioRef.current.currentTime = 0;
      }
      return;
    }
    // A song that isn't part of the list (a "Play Next" one): back through what played.
    const canPlay = (t) => !missingPathsRef.current.has(t.filePath);
    const historyCopy = [...playbackHistory];
    while (historyCopy.length > 0 && !canPlay(historyCopy[historyCopy.length - 1])) historyCopy.pop();
    if (historyCopy.length > 0) {
       const prevTrack = historyCopy.pop();
       setPlaybackHistory(historyCopy);
       playTrack(prevTrack, true);
       reveal(prevTrack.filePath, true);
    } else {
       const sorted = shellRef.current.sorted ?? library;
       const currentIndex = sorted.findIndex(t => t.filePath === currentTrack.filePath);
       const prev = [...sorted.slice(Math.max(currentIndex, 0)), ...sorted.slice(0, Math.max(currentIndex, 0))].findLast(canPlay);
       if (!prev) return;
       playTrack(prev, true);
       reveal(prev.filePath, true);
    }
  }, [library, currentTrack, playbackHistory, playTrack, repeatMode]);

  // Play pressed on a song that couldn't be loaded: look for its file again before giving up.
  const retryCurrentRef = useRef(null);
  retryCurrentRef.current = async () => {
    const track = currentTrack;
    await checkMissing([track.filePath]);
    const audio = audioRef.current;
    if (!audio || currentTrackRef.current?.filePath !== track.filePath) return;
    if (missingPathsRef.current.has(track.filePath)) {
      showToast(`"${track.title}" can't be found. Is its drive connected?`);
      return;
    }
    suppressNextAutoplayRef.current = false;
    if (audio.error) audio.load();
    audio.play().catch(() => { /* onError takes it from here */ });
  };

  const togglePlay = React.useCallback(() => {
    if (!currentTrack) {
      // Nothing loaded yet (no double-click has happened) - the <audio> element doesn't
      // exist in this case, so there's nothing for audioRef to play/pause. Pick a starting
      // track instead: the single highlighted row if there is one, else the first track
      // (or a random one if shuffle is on). playTrack mounts <audio autoPlay>, which starts
      // playback itself once the new element is inserted - no manual .play() call needed here.
      // The Library (as it shows) is the list.
      const { visible, sorted } = shellRef.current;
      const list = visible?.length ? visible : sorted ?? library;
      if (list.length === 0) return;
      const selected = shellRef.current.selectedPaths?.() ?? [];
      // (songs already waiting in Up next come first, unless one is highlighted)
      if (lookRef.current === 'new' && selected.length !== 1 && forcedNextQueueRef.current.length) {
        const waiting = takeNext({ wrap: true });
        if (waiting) { playTrack(waiting); return; }
      }
      const startTrack = selected.length === 1 ? list.find(t => t.filePath === selected[0]) ?? null : null;
      const first = startList(list, { kind: 'library', start: startTrack, source: shellRef.current.source });
      if (first) reveal(first.filePath, true);
      return;
    }
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
    } else {
      suppressNextAutoplayRef.current = false; // a deliberate play (see the ref)
      if (audioRef.current.error) retryCurrentRef.current();
      else audioRef.current.play().catch(() => { /* a new song took over, or onError takes it from here */ });
    }
  }, [currentTrack, library, startList, isPlaying, playTrack, takeNext]);
  togglePlayRef.current = togglePlay;

  const toggleRepeat = () => {
    if (repeatMode === 'off') setRepeatMode('all');
    else if (repeatMode === 'all') setRepeatMode('one');
    else setRepeatMode('off');
  };

  React.useEffect(() => {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.setActionHandler('play', () => togglePlay());
      navigator.mediaSession.setActionHandler('pause', () => togglePlay());
      navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
      navigator.mediaSession.setActionHandler('nexttrack', () => playNext(false));
    }
  }, [togglePlay, playPrev, playNext]);

  // The playing song's file is being opened again after a save: its time is 0 for a moment, not really.
  const reloadingRef = useRef(false);
  const handleTimeUpdate = () => {
    const audio = audioRef.current;
    if (!audio || reloadingRef.current) return;
    playbackClock.report(audio.currentTime);
    // Play counting: one count per listen-through, at the 50% mark. Re-arms
    // below 25% so repeat-one loops and deliberate restarts count again.
    if (currentTrack && audio.duration > 0) {
      const progress = audio.currentTime / audio.duration;
      if (playRecordedRef.current && progress < 0.25) {
        playRecordedRef.current = false;
      } else if (!playRecordedRef.current && progress >= 0.5) {
        playRecordedRef.current = true;
        const fp = currentTrack.filePath;
        window.electronAPI?.recordPlay?.(fp).then(stats => {
          if (!stats) return;
          setLibrary(lib => lib.map(t => t.filePath === fp
            ? { ...t, playCount: stats.playCount, lastPlayed: stats.lastPlayed }
            : t));
        });
      }
    }
  };

  const handleLoadedMetadata = () => {
    reloadingRef.current = false;
    if (audioRef.current) {
      setDuration(audioRef.current.duration);
      if (pendingResumeTimeRef.current > 0) {
        audioRef.current.currentTime = pendingResumeTimeRef.current;
        playbackClock.jump(pendingResumeTimeRef.current);
        pendingResumeTimeRef.current = 0;
      }
    }
  };

  const handleSeekChange = (e) => playbackClock.dragTo(Number(e.target.value));

  const handleSeekMouseDown = () => playbackClock.startSeek();

  const handleSeekMouseUp = (e) => {
    const time = Number(e.target.value);
    playbackClock.endSeek(time);
    if (audioRef.current) {
      audioRef.current.currentTime = time;
    }
  };

  const seekTo = (time) => {
    playbackClock.jump(time);
    if (audioRef.current) audioRef.current.currentTime = time;
  };

  // What was saved in these songs' files, shown everywhere at once: [{ filePath, thumb, ...fields }].
  const mergeSavedRef = useRef(null);
  mergeSavedRef.current = (songs) => {
    if (!songs.length) return;
    const by = new Map(songs.map(s => [s.filePath, s]));
    const merge = (t) => { const s = t && by.get(t.filePath); return s ? { ...t, ...s } : t; };
    const withSaved = (list) => (list.some(t => by.has(t.filePath)) ? list.map(merge) : list);
    setLibrary(withSaved);
    setVisitors(withSaved);
    const edited = songs.map(s => songByPathRef.current.get(s.filePath)).filter(Boolean).map(merge);
    if (edited.length) refreshSets(edited);
    setCurrentTrack(merge);
  };

  const reopenPlaying = React.useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    // writeTag rewrites the whole file on disk (node-id3's update() isn't a
    // patch), and <audio> has that exact file open for streaming/decoding -
    // overwriting it out from under an active read can stall the decoder
    // (timeupdate stops firing). Force a clean reload and restore position.
    const resumeTime = audio.currentTime;
    const wasPlaying = !audio.paused;
    const onLoaded = () => {
      audio.currentTime = resumeTime;
      if (wasPlaying) audio.play();
      audio.removeEventListener('loadedmetadata', onLoaded);
    };
    audio.addEventListener('loadedmetadata', onLoaded);
    if (!wasPlaying) suppressNextAutoplayRef.current = true;
    reloadingRef.current = true;
    audio.load();
  }, []);

  // The Tag Editor now lives in its own window (TagEditorWindow.jsx) and only
  // writes the file + reports local save status there. This is where the
  // main window learns a save happened and merges it into library/currentTrack
  // — ported from the old inline saveTags()'s post-save logic.
  React.useEffect(() => {
    if (!window.electronAPI) return;
    return window.electronAPI.onTagSaved?.((song) => {
      mergeSavedRef.current([song]);
      // The <audio> reload below deliberately lives OUT here, not inside the
      // setCurrentTrack updater. React StrictMode invokes updaters twice in
      // dev; the first call's audio.load() synchronously resets the element to
      // 0/paused, so the second call captured "resume at 0, wasn't playing"
      // and left the track stopped at the start. Production React never
      // double-invokes, which is why this only ever broke under npm run dev.
      // Guarded by the save-while-playing smoke case (production path).
      if (currentTrackRef.current?.filePath === song.filePath) reopenPlaying();
    });
  }, [reopenPlaying]);

  // One change for many songs (Care): the lists change once, at the end; the song playing is opened
  // again as soon as its file was written.
  const { fixing, changeMany, closeFixing } = useTagBatch({
    onWritten: (paths) => { if (paths.includes(currentTrackRef.current?.filePath)) reopenPlaying(); },
    onSaved: (songs) => mergeSavedRef.current(songs),
    undoSteps, undo, say: showToast,
  });

  // ── The session: the app comes back as it was when it quit ────────────────────────────────
  // (electron/session.mjs has the format.) Saved every couple of seconds when something changed,
  // and synchronously as the window closes; restored right after the library, above. The shell adds
  // and restores its own part (pages, scroll).
  const sessionLiveRef = useRef(null);
  sessionLiveRef.current = { currentTrack, isShuffle, repeatMode, queueSource, playbackHistory, library, visitors };
  const buildSession = React.useCallback(() => {
    const st = sessionLiveRef.current;
    const pickItem = (item) => (item ? { type: item.type, key: item.key, ...(item.label != null ? { label: item.label } : {}) } : null);
    const t = audioRef.current?.currentTime;
    return {
      ...keptSessionRef.current,
      currentTrackPath: st.currentTrack?.filePath ?? null,
      currentTime: Number.isFinite(t) ? Math.round(t * 10) / 10 : 0,
      isShuffle: st.isShuffle,
      repeatMode: st.repeatMode,
      queueSource: st.queueSource ? { label: st.queueSource.label, item: pickItem(st.queueSource.item) } : null,
      // (the lists themselves are in up-next.json, whole. The two old fields would come back with the
      // kept session above)
      place: playQueueRef.current?.at ?? null,
      playNext: undefined,
      playing: undefined,
      history: st.playbackHistory.map(h => h.filePath),
      visitors: st.visitors.map(t => t.filePath),
      ...shellRef.current.buildSession?.(), // the page, its scroll, what was open beside the song
    };
  }, []);
  const buildSessionRef = useRef(buildSession);
  buildSessionRef.current = buildSession;
  React.useEffect(() => {
    let last = '';
    const save = () => {
      if (!sessionReadyRef.current) return;
      const json = JSON.stringify(buildSession());
      if (json === last) return;
      last = json;
      window.electronAPI?.saveSession?.(JSON.parse(json));
    };
    const timer = setInterval(save, 2000);
    const onUnload = () => {
      if (!sessionReadyRef.current) return;
      window.electronAPI?.saveSessionSync?.(buildSession());
      keptSaver.saveNow();
      // The library list's own save waits for half a second of quiet: one change just before the
      // window closes would otherwise be lost.
      const st = sessionLiveRef.current;
      window.electronAPI?.saveLibraryStateSync?.({ trackPaths: st.library.map(t => t.filePath), currentTrackPath: st.currentTrack?.filePath ?? null, currentTime: audioRef.current?.currentTime ?? 0 });
    };
    window.addEventListener('beforeunload', onUnload);
    return () => { clearInterval(timer); window.removeEventListener('beforeunload', onUnload); };
  }, [buildSession, keptSaver]);
  // Puts a saved session back (called once, right after the library is restored). A launch
  // that opened files from Finder plays those, so only the controls come back then.
  applySessionRef.current = (ss, tracks, { hasTrack, openedFiles, upNext }) => {
    setIsShuffle(!!ss.isShuffle);
    isShuffleRef.current = !!ss.isShuffle; // (opened songs start playing before the next render)
    setRepeatMode(ss.repeatMode || 'off');
    keptSessionRef.current = ss;
    const byPath = new Map(tracks.map(t => [t.filePath, t]));
    // (a session saved before up-next.json had the lists itself)
    const added = (upNext ? upNext.added : ss.playNext || []).filter(p => byPath.has(p));
    if (openedFiles) {
      if (lookRef.current === 'new') forcedNextQueueRef.current = added; // (another list starting leaves them be)
      return;
    }
    const livePaths = tracks.map(t => t.filePath);
    const q = hasTrack ? queueFromSaved(upNext ? upNext.queue : ss.playing, { places: [ss.place, ss.currentTrackPath], livePaths, exists: (p) => byPath.has(p) }) : null;
    upNextStore.set({ added, queue: lookRef.current === 'new' ? listFor(q, livePaths, hasTrack ? currentTrackRef.current?.filePath ?? ss.currentTrackPath : null, !!ss.isShuffle) : q });
    setPlaybackHistory((ss.history || []).map(p => byPath.get(p)).filter(Boolean));
    setQueueSource(hasTrack ? ss.queueSource || null : null);
    shellRef.current.applySession?.(ss, tracks, { hasTrack });
  };

  // The Controls menu (electron/appMenu.mjs) and the File menu's own items, as one `menu-command`
  // each: playback here, whatever belongs to a screen in the shell's `menu`. In a ref refreshed every
  // render: the subscription is made once and must never call a stale closure.
  const menuCommandsRef = useRef({});
  menuCommandsRef.current = {
    'play-pause': togglePlay,
    'next': () => playNext(false),
    'previous': playPrev,
    'toggle-shuffle': () => toggleShuffle(),
    'toggle-favourite': () => { const p = currentTrackRef.current?.filePath; if (p) setFavourite([p], !isFavourite(p)); },
    'cycle-repeat': toggleRepeat,
    // ⌘Z belongs to the text being typed first.
    'undo': () => (document.activeElement?.matches?.('input, textarea') ? document.execCommand('undo') : undo()),
  };
  React.useEffect(() => {
    const unsub = window.electronAPI?.onMenuCommand?.((command) => (menuCommandsRef.current[command] ?? shellRef.current.menu?.[command])?.());
    return unsub;
  }, []);

  // What the Controls menu shows: Play vs Pause, the shuffle tick, the repeat
  // mode, and whether Next/Previous/Go to Current Song have a track to act on.
  const hasCurrentTrack = !!currentTrack;
  const currentLoved = useFavourite(currentTrack?.filePath);
  React.useEffect(() => {
    window.electronAPI?.setMenuState?.({ hasTrack: hasCurrentTrack, isPlaying, isShuffle, repeatMode, look, isFavourite: currentLoved });
  }, [hasCurrentTrack, isPlaying, isShuffle, repeatMode, look, currentLoved]);

  // Strip mode: tell the strip window what is playing (the time is sent as the <audio> reports
  // it, a few times a second), and carry out what it asks for.
  const favourite = useFavourite(currentTrack?.filePath);
  React.useEffect(() => {
    if (!isStripMode) return;
    const send = () => window.electronAPI?.sendStripState?.({
      track: currentTrack ? { title: currentTrack.title, artist: currentTrack.artist, thumb: currentTrack.thumb, filePath: currentTrack.filePath, favourite, lyrics: currentTrack.lyrics } : null,
      isPlaying, currentTime: playbackClock.get().time, duration, artworkRgb, isShuffle, repeatMode,
    });
    send();
    return playbackClock.subscribe(send);
  }, [isStripMode, currentTrack, favourite, isPlaying, duration, artworkRgb, isShuffle, repeatMode]);
  // The new design's small player is told the same way, by a hook of its own.
  const isSmall = useSmallFeed({ audioRef, currentTrack, isPlaying, duration, volume, isShuffle, repeatMode });
  const stripCommandsRef = useRef({});
  stripCommandsRef.current = {
    play: () => togglePlay(),
    next: () => playNext(false),
    prev: () => playPrev(),
    shuffle: () => toggleShuffle(),
    repeat: () => toggleRepeat(),
    seek: (t) => {
      const a = audioRef.current;
      if (!a || !Number.isFinite(t)) return;
      a.currentTime = t;
      playbackClock.jump(t);
    },
    // (from the new design's small player only)
    volume: (v) => { if (Number.isFinite(v)) setVolume(Math.min(1, Math.max(0, v))); },
    favourite: () => { const t = currentTrackRef.current; if (t) setFavourite([t.filePath], !isFavourite(t.filePath)); },
    'edit-tags': () => { if (currentTrackRef.current) window.electronAPI?.openTagEditor?.(currentTrackRef.current); },
  };
  React.useEffect(() => window.electronAPI?.onStripCommand?.(({ cmd, value }) => stripCommandsRef.current[cmd]?.(value)), []);

  // The new design's Tag Editor checks a song's lyrics against it playing. It plays at once and the
  // list that was playing goes on after it: nothing in Up next is lost for a check.
  useEditorFeed({ currentTrack, isPlaying, commands: {
    play: ({ filePath }) => {
      if (currentTrackRef.current?.filePath === filePath) { togglePlay(); return; }
      const t = songByPathRef.current.get(filePath);
      if (t) playTrack(t);
    },
    seek: ({ filePath, time }) => { if (currentTrackRef.current?.filePath === filePath) stripCommandsRef.current.seek(time); },
  } });

  // A track change starts a new listen-through for the play counter.
  React.useEffect(() => { playRecordedRef.current = false; }, [currentTrack?.filePath]);

  // Songs that failed to load since one last did: a list where none can play must stop, not go round.
  const failedRef = useRef(new Set());

  // The <audio> element's own props (PlayerHost.jsx renders it).
  const audioProps = {
    src: currentTrack && window.electronAPI ? window.electronAPI.getAudioSrc(currentTrack.filePath) : '',
    autoPlay: true,
    onPlay: () => {
      if (suppressNextAutoplayRef.current) {
        suppressNextAutoplayRef.current = false;
        audioRef.current?.pause();
        return;
      }
      setIsPlaying(true);
    },
    onPause: () => setIsPlaying(false),
    onEnded: () => playNext(true),
    onTimeUpdate: handleTimeUpdate,
    onLoadedMetadata: () => { failedRef.current.clear(); handleLoadedMetadata(); },
    onError: async () => {
      // (armed = a restored session, paused: whatever is wrong, it must not start playing)
      const restoring = suppressNextAutoplayRef.current;
      suppressNextAutoplayRef.current = false; // its autoplay will never come
      if (!currentTrack || !window.electronAPI?.checkPaths) return;
      const failed = currentTrack;
      const [exists] = await window.electronAPI.checkPaths([failed.filePath]);
      // Missing: look at the whole library before going on, so that a drive pulled out is
      // stepped over at once instead of failing song by song.
      if (!exists) {
        await checkMissing();
        showToast(`"${failed.title || failed.filePath.split('/').pop()}" can't be found. Is its drive connected?`);
      }
      if (restoring || currentTrackRef.current?.filePath !== failed.filePath) return;
      if (failedRef.current.has(failed.filePath)) { failedRef.current.clear(); setIsPlaying(false); return; }
      failedRef.current.add(failed.filePath);
      playNextRef.current(false);
    },
  };

  return {
    audioRef, audioProps,
    shellRef, visiblePathsRef, playQueueRef, forcedNextQueueRef, libraryRef, currentTrackRef,
    library, setLibrary, presentLibrary, currentTrack, setCurrentTrack, isPlaying, duration, artworkRgb, toast, isStripMode: isStripMode || isSmall, // (another window is the player: nothing to draw here)
    isShuffle, toggleShuffle, repeatMode, toggleRepeat, queueSource,
    playTrack, playTrackFresh, startList, playTracksNext, addToUpNext, moveInUpNext, removeFromUpNext, clearUpNext, jumpTo, fixList, playbackHistory, playNext, playPrev, togglePlay, showToast,
    handleSeekChange, handleSeekMouseDown, handleSeekMouseUp, seekTo, volume, setVolume, toggleMute,
    visitors, addToLibrary, addTracks, adding, closeAdding, undoAdding, fixing, changeMany, closeFixing, restoreAttempted, libraryTrouble, removeTracks, setFavourite, sets, buildSession, keptSessionRef,
  };
}
