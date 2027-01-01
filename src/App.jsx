import React, { useState, useRef, useLayoutEffect } from 'react';
import { Play, Pause, SkipForward, SkipBack, Shuffle, Repeat, Repeat1, FolderOpen, Music, ListMusic, ChevronLeft, MoreVertical, Plus, Home, Disc3, Minimize2, Images } from 'lucide-react';
import { FastAverageColor } from 'fast-average-color';
import { arrayMove } from '@dnd-kit/sortable';
import TrackList from './TrackList.jsx';
import TrackListHeader from './TrackListHeader.jsx';
import { useTrackSelection } from './useTrackSelection.js';
import { useTrackSort } from './useTrackSort.js';
import { useIsNarrow } from './useIsNarrow.js';
import useAutoHideScrollbars from './useAutoHideScrollbars.js';
import { useIsShort } from './useIsShort.js';
import HomeView from './HomeView';
import HomeDetailView from './HomeDetailView';
import PlayerPill, { PLAYER_PILL_TOTAL_HEIGHT, PLAYER_PILL_BOTTOM_MARGIN } from './PlayerPill.jsx';
import MiniPlayer from './MiniPlayer.jsx';
import { useWindowWidth } from './useWindowWidth.js';
import { splitFits, splitColumnFit, SPLIT_SHEET_TOP, SPLIT_SHEET_MID, SPLIT_SHEET_EDGE, SPLIT_SHEET_RADIUS } from './splitView.js';
import StripPlayer from './StripPlayer.jsx';
import AddTracksDialog from './AddTracksDialog';
import { searchWords, trackMatchesWords } from './librarySearch.js';
import LiquidCover from './LiquidCover.jsx';
import ChillScene from './ChillScene.jsx';
import ChillScenePicker from './ChillScenePicker.jsx';
import useChillChrome from './useChillChrome.js';
import { CHILL_SCENES, getChillScene, loadChillSceneId, saveChillSceneId } from './chillScenes.js';
import Bubble from './Bubble.jsx';
import ArtCrossfade from './ArtCrossfade.jsx';
import NowPlayingPill from './NowPlayingPill.jsx';
import LyricsSpotlight from './LyricsSpotlight.jsx';
import ColourLayers from './ColourLayers.jsx';
import { coverCache, coverKey } from './coverCache.js';
import { bubbleSpring } from './bubbleMotion.js';
import PlayerPillNarrow, { PLAYER_PILL_NARROW_TOTAL_HEIGHT, PLAYER_PILL_NARROW_BOTTOM_MARGIN } from './PlayerPillNarrow.jsx';
import cx from 'classnames';
import { splitArtists, isRTL } from './audioUtils.js';
import { __setMixCacheForTest, getCachedMix, seedMixCache } from './useMix.js';
import { glowRgb } from './glowColor.js';
import { startQueue, neighbour, markPlayed, queueSequence, withShuffle, withAdded, queueToSaved, queueFromSaved } from './playQueue.js';
import { missingPathsOf, presentTracks, diffMissing, markMissing, lostMessage, backMessage } from './missingTracks.js';
import {
  LIBRARY_EXTRA_COLUMNS, ULTRA_COMPACT_PANEL_BREAKPOINT, NARROW_LAYOUT_BREAKPOINT, MINI_LAYOUT_HEIGHT_BREAKPOINT, MINI_MIN_HEIGHT, TITLE_STRIP_HEIGHT,
  LIBRARY_YEAR_COL_BREAKPOINT, LIBRARY_GENRE_COL_BREAKPOINT, extraColumnFitCount,
} from './trackUtils.js';
import './index.css';

// ULTRA_COMPACT_PANEL_BREAKPOINT and NARROW_LAYOUT_BREAKPOINT (imported from
// trackUtils.js, not defined here) are still used below — the former for
// Library's extra-columns cascade (HomeDetailView.jsx reuses the exact same
// value for its own cascade, so the two can never drift), the latter for the
// narrow/full-width split (HomeDetailView.jsx also subscribes to it now, for
// its own narrow-vs-full-width hero layout).
// Below NARROW_LAYOUT_BREAKPOINT, the whole app shell restructures into a
// single-column, phone-portrait layout: the nav pill (Home/Library/Add) drops
// to icon-only, the player panel collapses to a mini bar (artwork +
// title/artist + Play only), and Now Playing switches from its side-by-side
// Song/Lyrics split to a single full-screen tab view. A strict subset of
// ULTRA_COMPACT_PANEL_BREAKPOINT (narrow is always also ultra-compact, never
// the reverse) — this tier is checked first and branches to different JSX
// entirely.
// Full-width scrollable content (Library/Home/HomeDetailView) needs this much
// bottom clearance so its last rows don't sit underneath the floating pill —
// pill height + its own bottom margin + a little breathing room above it.
const PLAYER_PILL_CLEARANCE = PLAYER_PILL_TOTAL_HEIGHT + PLAYER_PILL_BOTTOM_MARGIN + 16;
// Same idea, narrow's own pill (PlayerPillNarrow.jsx) — used by Library/Home
// and narrow Now Playing's own Lyrics tab, both of which float PlayerPillNarrow
// above their scrollable content now instead of docking a mini-player bar in
// normal layout flow.
// The cover glow / coloured shadow crossfade: a little longer than the cover's own crossfade.
const GLOW_FADE_MS = 600;
// How long a skip keeps the previous cover up while the new sharp one loads, before the thumbnail
// stands in.
const COVER_WAIT_MS = 250;
// The split's page fading out of the sheet as the lyrics fade in (see the split-motion effect).
const SPLIT_PAGE_LEAVE_MS = 260;
// The top bar's Now Playing tab: a fixed width, so its bubble slot springs to exactly its size.
const NAV_NP_TAB_WIDTH = 118;
const NAV_NP_TAB_WIDTH_NARROW = 33; // icon only, like Home and Library there

const NARROW_PILL_CLEARANCE = PLAYER_PILL_NARROW_TOTAL_HEIGHT + PLAYER_PILL_NARROW_BOTTOM_MARGIN + 16;

// Library's extra columns (Album/Year/Genre) drop off one at a time, right to
// left, as the window narrows. Breakpoints/rationale live in trackUtils.js
// (LIBRARY_YEAR_COL_BREAKPOINT / LIBRARY_GENRE_COL_BREAKPOINT), shared with
// HomeDetailView.jsx's own extra columns.

// Same display text HomeDetailView's own header uses for a homeDetailItem —
// its MISSING_TITLES map is local to that file, small enough to duplicate
// here for the Now Playing "Playing from" breadcrumb rather than export it
// for one lookup. Module-level (not component-scoped) so referencing it
// inside a useCallback below never becomes an exhaustive-deps dependency.
// A mix's `key` is its seed track's filePath (not human-readable), so it
// carries its own display text instead — everything else's key already is one.
const detailItemLabel = (item) => item.type === 'mix'
  ? item.label
  : item.type === 'missing-metadata'
    ? ({ art: 'Missing Art', year: 'Missing Year', lyrics: 'Missing Lyrics' }[item.key] ?? item.key)
    : item.key;

export default function App() {
  // Measuring only (electron/perfTest.mjs creates the counter): how often this whole tree re-renders.
  if (window.__sonusRenders) window.__sonusRenders.app += 1;
  const [library, setLibrary] = useState([]);
  const [currentTrack, setCurrentTrack] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [view, setView] = useState('library');
  const viewRef = useRef(view);
  viewRef.current = view;
  const [previousView, setPreviousView] = useState('library');
  const [trackMenu, setTrackMenu] = useState(null);
  // { filePaths: string[], anchorRect: DOMRect, context: 'tracklist' | 'now-playing' }

  const [toast, setToast] = useState(null);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState('off'); // 'off', 'all', 'one'
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [artworkRgb, setArtworkRgb] = useState(null);
  // The players' glow (seek lines, the play disc) takes the artwork's colour: --art-rgb, see glowColor.js.
  React.useEffect(() => { document.documentElement.style.setProperty('--art-rgb', glowRgb(artworkRgb)); }, [artworkRgb]);
  // Now Playing's cover, { key, src, sharp }: the file's own full-size cover (fs:readArtwork,
  // decoded ahead by coverCache.js) once it is ready, the library's 300px thumbnail only as a
  // stand-in (see the cover effect below).
  const [npCover, setNpCover] = useState(null);
  const npWasOpenRef = useRef(false);
  // 50%-crossing play counter guard — one count per listen-through. Resets when
  // playback returns below 25% (track restart / repeat-one loop), so replays
  // count again but scrubbing around the middle never double-counts.
  const playRecordedRef = useRef(false);
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekValue, setSeekValue] = useState(0);
  const [isSeekHovered, setIsSeekHovered] = useState(false);
  const [hoverTime, setHoverTime] = useState(null);
  const [pendingNewTracks, setPendingNewTracks] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  // Whether the Library's search field (in its column header, TrackListHeader.jsx) is open.
  // Opened by its 🔍, ⌘F or typing a letter on the Library; see openSearch and the page-change
  // effect further down for how it relates to the page underneath.
  const [searchOpen, setSearchOpen] = useState(false);
  // Row density shared by every tracklist (persisted).
  const [density, setDensityState] = useState(() => {
    try { return localStorage.getItem('sonus.trackDensity') === 'comfortable' ? 'comfortable' : 'compact'; } catch { return 'compact'; }
  });
  const setDensity = React.useCallback((d) => {
    setDensityState(d);
    try { localStorage.setItem('sonus.trackDensity', d); } catch { /* ignore */ }
  }, []);
  // Library sort (persisted across sessions). sortedLibrary is the *displayed*
  // order — playback next/prev walks it, so "next" always matches what you see.
  const librarySortApi = useTrackSort(library, { storageKey: 'sonus.librarySort' });
  const sortedLibrary = librarySortApi.sorted;
  // The Library's search (librarySearch.js): every word, in any order, across title, artist,
  // album, year and genre, ignoring capitals and accents. Purely a display-time filter over the
  // loaded library — never mutates `library` itself. Playback walks this list, so a song played
  // from the results continues through the results. The search only exists on the Library (and
  // the Library beside the song), and leaving it clears the text (the page-change effect).
  const searchWordList = React.useMemo(() => searchWords(searchQuery), [searchQuery]);
  const visibleTracks = React.useMemo(() => {
    if (!searchWordList.length) return sortedLibrary;
    return sortedLibrary.filter(t => trackMatchesWords(t, searchWordList));
  }, [sortedLibrary, searchWordList]);
  // What's playing (playQueue.js): the list a song was started from and its order. A ref, not
  // state: nothing renders it, and next/previous/shuffle must read the latest at once. The
  // Library's list is live (what it shows: its sort and search), hence these mirrors.
  const playQueueRef = useRef(null);
  // The song playing came from "Play Next" (not from the list): the list carries on from where
  // it was (its `at`), not from wherever this song happens to sit in it.
  const fromPlayNextRef = useRef(false);
  const visiblePathsRef = useRef([]);
  visiblePathsRef.current = React.useMemo(() => visibleTracks.map(t => t.filePath), [visibleTracks]);
  const libraryByPath = React.useMemo(() => new Map(library.map(t => [t.filePath, t])), [library]);
  const libraryByPathRef = useRef(libraryByPath);
  libraryByPathRef.current = libraryByPath;
  // Songs whose file can't be found (missingTracks.js): kept, shown grey, skipped by playback.
  // A ref too, because checkMissing below must be believed before the next render.
  const missingPaths = React.useMemo(() => missingPathsOf(library), [library]);
  const missingPathsRef = useRef(missingPaths);
  missingPathsRef.current = missingPaths;
  const presentLibrary = React.useMemo(() => presentTracks(library), [library]);
  const checkMissingRef = useRef(null);
  const showToastRef = useRef(null);
  const isShuffleRef = useRef(isShuffle);
  isShuffleRef.current = isShuffle;
  const librarySelection = useTrackSelection(visibleTracks);
  // Stable pieces of the selection API for use inside memoized callbacks.
  const { clear: clearLibrarySelection, prune: pruneLibrarySelection, selectedPathsRef: librarySelectedRef } = librarySelection;
  // Whichever tracklist is currently on screen registers here — Cmd+A (App
  // menu IPC, never reaches DOM keydown) routes through it. The Library claims
  // it directly; a HomeDetailView claims it via its own registration effect
  // (see below, after homeDetailItem is declared), so it's only nulled here
  // when neither list is on screen.
  const activeSelectionRef = useRef(null);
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
  const scrollContainerRef = useRef(null);
  const scrollPositionsRef = useRef({});
  const homeDetailScrollsRef = useRef({});
  const showLibraryRef = useRef(false);
  const rowVirtualizerRef = useRef(null);
  // Survives the Tag Editor unmounting Library's content (which collapses .scrollable's
  // scrollHeight and clamps its scrollTop to 0 - see the restore effect below).
  const libraryScrollOffsetRef = useRef(0);
  const lyricsScrollRef = useRef(null);
  const playerTitleWrapRef = useRef(null);
  const playerSubtitleWrapRef = useRef(null);
  const [playerTitleDist, setPlayerTitleDist] = useState(0);
  const [playerSubtitleDist, setPlayerSubtitleDist] = useState(0);
  const [playerTitleDuration, setPlayerTitleDuration] = useState('8s');
  const [playerSubtitleDuration, setPlayerSubtitleDuration] = useState('8s');
  const isUltraCompactPanel = useIsNarrow(ULTRA_COMPACT_PANEL_BREAKPOINT);
  const isNarrowLayout = useIsNarrow(NARROW_LAYOUT_BREAKPOINT);
  useAutoHideScrollbars(isNarrowLayout);
  // Window short enough that the mini player replaces the whole shell (see
  // MiniPlayer.jsx). Independent of isNarrowLayout: a 420x300 window is both,
  // and mini wins everywhere below.
  const isMiniLayout = useIsShort(MINI_LAYOUT_HEIGHT_BREAKPOINT);
  // Now Playing with the Library beside it ("the split"): the song on the left half, exactly as
  // it is beside its lyrics, and the Library on the right half — the real Library, mounted in the
  // page scroller and moved over (see splitView.js). npBeside asks for it (the Library side
  // button beside the cover); it only happens at full width, above SPLIT_MIN_WINDOW (900px),
  // with a song loaded.
  const windowWidth = useWindowWidth();
  const [npBeside, setNpBeside] = useState(false);
  const splitRoom = splitFits(windowWidth);
  const splitPossible = !!currentTrack && !isNarrowLayout && !isMiniLayout && splitRoom;
  // The Library beside the song, wherever the song was opened from (the side buttons choose it;
  // the top bar's Library button is always the full Library).
  const npSplitLibrary = view === 'now_playing' && npBeside && splitPossible;
  // Leaving the split for the lyrics, the page fades out where it is (in the sheet) instead of
  // vanishing: for SPLIT_PAGE_LEAVE_MS it keeps its split place ('library', or null when not
  // leaving). Set by the split-motion effect below.
  const [splitPageLeaving, setSplitPageLeaving] = useState(null);
  const sheetLibrary = npSplitLibrary || splitPageLeaving === 'library';
  // Shorter than the mini player's own minimum: the window is being shrunk into Strip mode, which
  // main.js switches to when the resize ends. Until then the strip is previewed in place.
  const isStripPreview = useIsShort(MINI_MIN_HEIGHT - 1);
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
  // How many of LIBRARY_EXTRA_COLUMNS currently fit; the Album cutoff reuses
  // isUltraCompactPanel (see trackUtils.js for the cascade + why).
  const isLibraryYearColHidden = useIsNarrow(LIBRARY_YEAR_COL_BREAKPOINT);
  const isLibraryGenreColHidden = useIsNarrow(LIBRARY_GENRE_COL_BREAKPOINT);
  const visibleLibraryExtraColumns = LIBRARY_EXTRA_COLUMNS.slice(
    0, sheetLibrary ? splitColumnFit(windowWidth) : extraColumnFitCount(isUltraCompactPanel, isLibraryYearColHidden, isLibraryGenreColHidden)
  );
  // Soft edge fade for scrolling title/subtitle text, same WebkitMaskImage/
  // maskImage technique HomeView uses for its card-row edges — applied only
  // while that text is actually overflowing (see playerTitleDist/playerSubtitleDist below).
  const MARQUEE_FADE_PX = 16;
  const marqueeFadeMask = `linear-gradient(to right, transparent, black ${MARQUEE_FADE_PX}px, black calc(100% - ${MARQUEE_FADE_PX}px), transparent)`;
  // Precomputed so the subtitle's " • " separators can check whether any
  // artist token actually rendered, not just whether the raw field is
  // truthy — a whitespace-only artist value is truthy but splitArtists()
  // filters it to zero tokens, which used to leave a dangling bullet.
  const playerArtistTokens = currentTrack?.artist ? splitArtists(currentTrack.artist) : [];

  const handleDragEnd = (event) => {
    const { active, over } = event;
    if (active && over && active.id !== over.id) {
      setLibrary((items) => {
        const oldIndex = items.findIndex(t => t.filePath === active.id);
        const newIndex = items.findIndex(t => t.filePath === over.id);
        return arrayMove(items, oldIndex, newIndex);
      });
    }
  };
  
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
        if (newHistory.length > 10) newHistory.shift();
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
  const startListRef = useRef(null);
  const startList = React.useCallback((tracks, opts = {}) => {
    const { kind = 'list', start = null, shuffle, source = null, isBack = false, rechecked = false } = opts;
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
    fromPlayNextRef.current = false;
    const first = start ?? tracks.find(t => t.filePath === q.at) ?? tracks[0];
    playTrack(first, isBack, source);
    return first;
  }, [playTrack]);
  startListRef.current = startList;
  // A song picked in the Library: the Library is the list (as it shows: its sort and search).
  const libraryPlayTrack = React.useCallback((track, isBack, tracks) => {
    startList(tracks?.length ? tracks : visibleTracks, { kind: 'library', start: track, isBack: !!isBack });
  }, [startList, visibleTracks]);
  // A song picked from a Home row (Quick Picks): that row is the list.
  const homePlayTrack = React.useCallback((track, isBack, tracks) => {
    if (!tracks?.length) { playTrackFresh(track, isBack); return; }
    startList(tracks, { start: track, isBack: !!isBack });
  }, [startList, playTrackFresh]);

  // Home screen state
  const [homeDetailItem, setHomeDetailItem] = useState(null);
  const [homeDetailOrigin, setHomeDetailOrigin] = useState(null);
  const npSplit = npSplitLibrary;
  // The Library sits in the right-hand glass sheet: in the split, and while fading out of it.
  const pageInSheet = sheetLibrary;
  // The page that is showing as a page: the one beside the song in the split, else the view.
  const pageView = npSplitLibrary ? 'library' : view;
  // Cmd+A routing (see activeSelectionRef above): Library claims the ref every
  // render; an open detail view owns it via its registration effect, so leave
  // it alone in that case and null it everywhere else.
  if (pageView === 'library') {
    activeSelectionRef.current = librarySelection;
  } else if (!(pageView === 'home' && homeDetailItem)) {
    activeSelectionRef.current = null;
  }
  // Reset detail view whenever the user leaves the home screen.
  React.useEffect(() => { if (view !== 'home' && view !== 'now_playing') { setHomeDetailItem(null); setHomeDetailOrigin(null); } }, [view]);

  // Stable open-detail callback — HomeView is React.memo'd and always mounted;
  // an inline arrow here would break its memo on every App render.
  const openHomeDetail = React.useCallback((item) => {
    setHomeDetailOrigin(null);
    setHomeDetailItem(item);
  }, []);

  // "Playing from: X" breadcrumb tap target (Now Playing) — jumps to the same
  // detail page Home's own cards open, via the same setHomeDetailItem path.
  // setHomeDetailOrigin('now_playing') makes that page's own back-chevron
  // read "‹ Now Playing" and return here, closing the round trip with the
  // exact mechanism Now Playing's clickable artist/album/year links already
  // use — not something new.
  const jumpToQueueSource = React.useCallback(() => {
    if (!queueSource?.item) return;
    setHomeDetailOrigin('now_playing');
    setView('home');
    setHomeDetailItem(queueSource.item);
  }, [queueSource]);

  // Play a list of tracks in order (or shuffled), queueing the rest via
  // forcedNextQueueRef. `source` (see queueSource above) labels the Now
  // Playing breadcrumb — omit it for a source with no meaningful "place" to
  // label (e.g. Quick Picks' randomized grab-bag).
  // A page's own Play / Shuffle buttons: the whole list, from its start (Play) or a random song
  // (Shuffle), and the player's Shuffle switched to match.
  const playAllTracks = React.useCallback((tracks, shuffle = false, source = null) => {
    startList(tracks, { shuffle: !!shuffle, source });
  }, [startList]);

  // HomeDetailView's own Play All/Shuffle, pre-labeled with whichever
  // Artist/Album/Year/Quality/… page is currently open — HomeDetailView.jsx
  // itself needs no changes, since App.jsx already has homeDetailItem right
  // here where the component is rendered below.
  const detailPlayAllTracks = React.useCallback((tracks, shuffle) => {
    playAllTracks(tracks, shuffle, homeDetailItem ? { label: detailItemLabel(homeDetailItem), item: homeDetailItem } : null);
  }, [playAllTracks, homeDetailItem]);

  // HomeDetailView's playTrack — double-click, the artwork play button, and
  // Enter on a details-screen row. `tracks`/`index` are the displayed list and
  // the picked row's position within it, forwarded by TrackList (see its
  // handlePlayToggle/handleRowDoubleClick); slicing from `index` and handing
  // the rest to playAllTracks continues through the list exactly like Play
  // All would, so "Playing from X" stays honest instead of being a label with
  // no actual continuation. Falls back to a plain fresh pick if TrackList
  // somehow doesn't supply them.
  const detailPlayTrack = React.useCallback((track, isBack, tracks) => {
    if (!tracks?.length) { playTrack(track, isBack, null); return; }
    startList(tracks, { start: track, isBack: !!isBack, source: homeDetailItem ? { label: detailItemLabel(homeDetailItem), item: homeDetailItem } : null });
  }, [playTrack, startList, homeDetailItem]);

  const [isLyricsOpen, setIsLyricsOpen] = useState(false);
  // The spring every title-strip press/toggle/bubble uses (see bubbleMotion.js) as a CSS variable.
  React.useEffect(() => { document.documentElement.style.setProperty('--spring-ease', bubbleSpring().easing); }, []);

  const audioRef = useRef(null);
  // "Play Next" tracks the user explicitly queued - drained by playNext() ahead of its
  // shuffle/sequential pick, since shuffle's random index otherwise ignores them entirely.
  const forcedNextQueueRef = useRef([]);

  // `ms` longer than usual = something the user must get to read: until then no other toast takes its place.
  const toastHoldRef = useRef(0);
  const showToast = React.useCallback((msg, ms = 3500) => {
    const id = Date.now();
    if (id < toastHoldRef.current) return;
    if (ms > 3500) toastHoldRef.current = id + ms;
    setToast({ msg, id });
    setTimeout(() => setToast(t => t?.id === id ? null : t), ms);
  }, []);

  // Every "this is your library now" path funnels through here: a Finder
  // double-click / Open With, and the confirm modal's Play. Clearing the
  // history and forced queue is load-bearing - both hold filePaths, and the
  // tracks they point at cease to exist the moment the library is swapped
  // (playPrev would otherwise jump to a track that is no longer in the list).
  const replaceLibraryWith = React.useCallback((tracks) => {
    if (!tracks || tracks.length === 0) return;
    setLibrary(tracks);
    clearLibrarySelection();
    setPlaybackHistory([]);
    forcedNextQueueRef.current = [];
    setHomeDetailItem(null);
    setHomeDetailOrigin(null);
    // Now Playing simply swaps to the new track and still reads correctly, so
    // it stays put; every other screen would be describing a library that no
    // longer exists (an artist page with zero tracks, a gutted Home grid).
    setView(v => (v === 'now_playing' ? v : 'library'));
    // Deliberately does NOT setIsPlaying(true) optimistically. playTrack starts
    // the audio (or <audio autoPlay> does, for a genuinely new src) and the
    // element's own play/pause events are the single source of truth. Claiming
    // "playing" before any sound exists is exactly what turned this bug from
    // "nothing happened" into "looks stuck": the button showed Pause over silence.
    startList(tracks, { kind: 'library', start: tracks[0], isBack: true });
  }, [startList, clearLibrarySelection]);

  // Drag-and-drop and the title bar's + (Add music). Both deliberately keep the
  // confirm modal; only the OS-driven open paths skip it.
  const handleNewTracks = React.useCallback((newTracks) => {
    if (library.length > 0) setPendingNewTracks(newTracks);
    else replaceLibraryWith(newTracks);
  }, [library, replaceLibraryWith]);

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

    // Finder double-click / Open With: the opened files become the library
    // outright, with no confirm dialog (that belongs to drag-and-drop and Add
    // Files). A *cold* launch never arrives here - main.js resolves it inside
    // library:load instead, so there's no restore-then-wipe flash.
    const unsubFile = window.electronAPI.onOpenExternalFile?.((payload) => {
      const tracks = Array.isArray(payload) ? payload : payload?.tracks;
      const failed = Array.isArray(payload) ? 0 : (payload?.failedCount ?? 0);
      if (tracks?.length > 0) replaceLibraryWith(tracks);
      else if (failed > 0) showToast(`Couldn't open ${failed} file${failed > 1 ? 's' : ''}`);
    });

    return () => {
      unsubFile?.();
    };
  }, [replaceLibraryWith, showToast]);

  // Restore the library saved on last quit. Only applies if nothing else (e.g. a
  // double-clicked file arriving via onOpenExternalFile above) has already populated the
  // library by the time this resolves - whichever wins the race, the other backs off.
  React.useEffect(() => {
    if (!window.electronAPI?.loadLibraryState) {
      setRestoreAttempted(true);
      return;
    }
    window.electronAPI.loadLibraryState().then(({ tracks, currentTrackPath, currentTime: savedTime, autoPlay, failedOpenCount, session, libraryRecovered, libraryDamaged, libraryUnreadable }) => {
      // main.js falls back to the saved session when every file handed to us on
      // launch was unreadable - say so rather than silently ignoring the open.
      if (failedOpenCount > 0) {
        showToast(`Couldn't open ${failedOpenCount} file${failedOpenCount > 1 ? 's' : ''}`);
      }
      const notice = libraryRecovered ? 'Your library file was damaged, so Sonus restored its latest backup.'
        : libraryDamaged ? 'Your library file was damaged and had no backup. Sonus kept the damaged file.'
        : libraryUnreadable ? "Sonus couldn't read your library, so it won't save changes until you reopen it." : null;
      if (notice) showToast(notice, 10000);
      if (tracks.length > 0 && libraryRef.current.length === 0) {
        setLibrary(tracks);
        const restoredCurrent = currentTrackPath && tracks.find(t => t.filePath === currentTrackPath);
        if (restoredCurrent) {
          // autoPlay means this launch came from a Finder open, which should
          // start playing immediately. A restored session must not, so its
          // <audio autoPlay> is suppressed and the saved position re-applied.
          if (!autoPlay) {
            suppressNextAutoplayRef.current = true;
            pendingResumeTimeRef.current = savedTime || 0;
          }
          setCurrentTrack(restoredCurrent);
        }
        if (session) applySessionRef.current(session, tracks, { hasTrack: !!restoredCurrent, openedFiles: !!autoPlay });
      }
    }).finally(() => {
      setRestoreAttempted(true);
      sessionReadyRef.current = true; // from now on the session may be saved (never before: it would overwrite the saved one with defaults)
    });
  }, [showToast]);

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

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (window.electronAPI && e.dataTransfer.files) {
      // getPathForFile resolves a dropped folder's real path the same way it
      // does a file's; fs:parseFiles (main.js) is what expands it into the
      // tracks inside it, recursively — nothing folder-specific needed here.
      const paths = Array.from(e.dataTransfer.files).map(f => window.electronAPI.getPathForFile(f)).filter(Boolean);
      if (paths.length === 0) return;
      const data = await window.electronAPI.parseFiles(paths);
      if (data && data.length > 0) {
        handleNewTracks(data);
      }
    }
  };

  const resolvePendingTracks = (action) => {
    const newTracks = pendingNewTracks;
    setPendingNewTracks(null);
    if (!newTracks || action === 'cancel') return;

    if (action === 'play') {
      replaceLibraryWith(newTracks);
      return;
    }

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

  React.useEffect(() => {
    if (!pendingNewTracks) return;
    const onKeyDown = (e) => { if (e.key === 'Escape') setPendingNewTracks(null); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingNewTracks]);

  const removeTracks = React.useCallback((tracksToRemovePaths) => {
    if (!tracksToRemovePaths || tracksToRemovePaths.length === 0) return;

    const removing = new Set(tracksToRemovePaths);
    setLibrary(prevLib => prevLib.filter(t => !removing.has(t.filePath)));

    pruneLibrarySelection(tracksToRemovePaths);

    if (currentTrack && removing.has(currentTrack.filePath)) {
       // Advance within the *displayed* (sorted) order, matching what the user sees.
       const currentIndex = sortedLibrary.findIndex(t => t.filePath === currentTrack.filePath);
       const canPlay = (t) => !removing.has(t.filePath) && !missingPathsRef.current.has(t.filePath);
       const next = sortedLibrary.slice(currentIndex + 1).find(canPlay) ?? sortedLibrary.findLast(canPlay);
       if (next) {
         playTrack(next, isPlaying);
       } else {
         setCurrentTrack(null);
         setIsPlaying(false);
         if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current.src = '';
         }
       }
    }
  }, [currentTrack, sortedLibrary, playTrack, isPlaying, pruneLibrarySelection]);

  // Finder Services ("Add to Queue in Sonus" / "Play Next in Sonus"). Unlike a
  // double-click, these never replace the library and never change what's
  // playing — they only queue, exactly as their menu labels say. Returns how
  // many tracks were actually queued.
  const queueTracksFromService = React.useCallback((action, newTracks) => {
    const lib = libraryRef.current;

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
  }, []);

  React.useEffect(() => {
    if (!window.electronAPI) return;
    const unsub = window.electronAPI.onServiceAction?.(({ action, tracks }) => {
      if (!tracks || tracks.length === 0) return;
      const added = queueTracksFromService(action, tracks);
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
    setCurrentTrack(ct => ct && byPath.has(ct.filePath) ? byPath.get(ct.filePath) : ct);
  }, []);

  // Looks for the files of these songs (all of them by default) and marks who is missing and who
  // is back. Nothing is ever removed for being missing: an unplugged drive is not a deleted song.
  const checkMissing = React.useCallback(async (only) => {
    const none = { lost: [], back: [] };
    if (!window.electronAPI?.checkPaths) return none;
    const paths = only ?? libraryRef.current.map(t => t.filePath);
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

  const sayMissing = React.useCallback(({ lost, back }) => {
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

  // Now Playing's cover. A skip while Now Playing is showing keeps the PREVIOUS cover up until the
  // new song's sharp cover is loaded and decoded (usually a few tens of ms; instant when it was
  // prefetched), so the soft 300px thumbnail never flashes up first; only if that takes longer than
  // COVER_WAIT_MS does the thumbnail stand in, and the sharp cover then fades in over it.
  // Opening Now Playing shows the thumbnail at once (under the open fade) unless the sharp cover is
  // already cached. Keyed by path + thumbnail URL, so a changed cover (Tag Editor) is re-read.
  React.useEffect(() => {
    const open = view === 'now_playing';
    const wasOpen = npWasOpenRef.current;
    npWasOpenRef.current = open;
    const path = currentTrack?.filePath ?? null;
    const thumb = currentTrack?.thumb ?? null;
    if (!path) { setNpCover(null); return undefined; }
    const key = coverKey(path, thumb);
    const cached = coverCache.peek(key);
    if (cached !== undefined) { setNpCover({ key, src: cached || thumb, sharp: !!cached }); return undefined; }
    if (!open || !thumb || !window.electronAPI?.readArtwork) {
      setNpCover((c) => (c && c.key === key ? c : { key, src: thumb, sharp: false }));
      return undefined;
    }
    let active = true;
    const standIn = () => { if (active) setNpCover((c) => (c && c.key === key ? c : { key, src: thumb, sharp: false })); };
    const timer = wasOpen ? setTimeout(standIn, COVER_WAIT_MS) : null;
    if (!wasOpen) standIn();
    coverCache.get(key).then((url) => {
      if (!active) return;
      clearTimeout(timer);
      setNpCover({ key, src: url || thumb, sharp: !!url });
    });
    return () => { active = false; clearTimeout(timer); };
  }, [view, currentTrack?.filePath, currentTrack?.thumb]);

  // Prefetch the covers a skip is likely to land on (the queued Play Next song, the next and the
  // previous ones in order; shuffle's pick is random, so it can't be predicted), once the current
  // song's own cover has had its turn.
  React.useEffect(() => {
    if (view !== 'now_playing' || !currentTrack) return undefined;
    const t = setTimeout(() => {
      const list = sortedLibrary;
      const i = list.findIndex((tr) => tr.filePath === currentTrack.filePath);
      const forced = forcedNextQueueRef.current[0] && list.find((tr) => tr.filePath === forcedNextQueueRef.current[0]);
      const picks = [forced, i >= 0 ? list[(i + 1) % list.length] : null, i > 0 ? list[i - 1] : null];
      coverCache.prefetch(picks.filter((tr) => tr && tr.thumb).map((tr) => coverKey(tr.filePath, tr.thumb)));
    }, 150);
    return () => clearTimeout(t);
  }, [view, currentTrack, sortedLibrary]);

  // "Play Next" for tracks already in the library (right-click menu). Repositions them right
  // after the current track - purely a visual cue, since forcedNextQueueRef (below) is what
  // actually drives playback priority and already works correctly under shuffle.
  const playTracksNext = React.useCallback((filePaths) => {
    if (!filePaths || filePaths.length === 0) return;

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
  }, [library, currentTrack, playTrack]);

  // Keep the menu inside the window whatever its size: it opens above or below its button, but in a very
  // short window (the mini player can be 180px tall; the menu is ~130px) either side can clip, so after it
  // is laid out it is nudged back inside a 6px margin.
  const trackMenuRef = useRef(null);
  React.useLayoutEffect(() => {
    const el = trackMenuRef.current;
    if (!el) return;
    el.style.transform = '';
    const r = el.getBoundingClientRect();
    const m = 6;
    const dy = r.top < m ? m - r.top : (r.bottom > window.innerHeight - m ? window.innerHeight - m - r.bottom : 0);
    const dx = r.left < m ? m - r.left : (r.right > window.innerWidth - m ? window.innerWidth - m - r.right : 0);
    if (dx || dy) el.style.transform = `translate(${dx}px, ${dy}px)`;
  }, [trackMenu]);

  const openTrackMenu = React.useCallback((filePaths, anchorRect) => {
    setTrackMenu({ filePaths, anchorRect, context: 'tracklist' });
  }, []);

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
    if (!trackMenu) return;
    const close = () => setTrackMenu(null);
    const closeOnEsc = (e) => { if (e.key === 'Escape') setTrackMenu(null); };
    document.addEventListener('click', close);
    document.addEventListener('keydown', closeOnEsc);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', closeOnEsc);
    };
  }, [trackMenu]);

  React.useEffect(() => {
    if (!trackMenu) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const close = () => setTrackMenu(null);
    el.addEventListener('scroll', close, { passive: true });
    return () => el.removeEventListener('scroll', close);
  }, [trackMenu]);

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
      setCurrentTime(newTime);
    };
    window.addEventListener('keydown', handleSeekKeyDown);
    return () => window.removeEventListener('keydown', handleSeekKeyDown);
  }, []);

  React.useEffect(() => {
    if (window.electronAPI?.onSelectAll) {
      const unsubscribe = window.electronAPI.onSelectAll(() => {
        const active = document.activeElement;
        if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
          active.select();
        } else {
          activeSelectionRef.current?.selectAll();
        }
      });
      return unsubscribe;
    }
  }, []);

  const handleAddFiles = async () => {
    if (window.electronAPI) {
      const data = await window.electronAPI.readFiles();
      if (data && data.length > 0) {
        handleNewTracks(data);
      }
    }
  };

  const scrollToTrack = React.useCallback((filePath, force = false) => {
    setTimeout(() => {
      if (!showLibraryRef.current) return;
      // The virtualizer is indexed against visibleTracks (the filtered view), not the full
      // library - a track hidden by an active search has no row to scroll to.
      const index = visibleTracks.findIndex(t => t.filePath === filePath);
      if (index === -1) return;
      rowVirtualizerRef.current?.scrollToIndex(index, { align: force ? 'center' : 'auto', behavior: 'smooth' });
    }, 50);
  }, [visibleTracks]);

  const playNext = React.useCallback((isAutoPlay = false) => {
    if (library.length === 0 || !currentTrack) return;
    
    if (isAutoPlay && repeatMode === 'one') {
      if (audioRef.current) {
        suppressNextAutoplayRef.current = false;
        audioRef.current.currentTime = 0;
        audioRef.current.play();
      }
      return;
    }

    // Queued "Play Next" tracks take priority over both shuffle and sequential order -
    // they're an explicit request to play a specific track next. Skip over any that were
    // removed from the library before their turn, or whose file is missing.
    while (forcedNextQueueRef.current.length > 0) {
      const forcedPath = forcedNextQueueRef.current.shift();
      const forcedIndex = library.findIndex(t => t.filePath === forcedPath);
      if (forcedIndex !== -1 && !missingPathsRef.current.has(forcedPath)) {
        fromPlayNextRef.current = true;
        playTrack(library[forcedIndex], false);
        scrollToTrack(forcedPath, !isAutoPlay);
        return;
      }
    }

    // Then the list that is playing (playQueue.js), in its order. A song that ends the list with
    // Repeat off stops; Repeat All, or Next pressed by hand, goes round to its first song. No list
    // yet (a restored session from before lists, or a song started some other way): the Library.
    const live = visiblePathsRef.current;
    const byPath = libraryByPathRef.current;
    let q = playQueueRef.current;
    if (!q) q = startQueue({ kind: 'library', paths: live, start: currentTrack.filePath, shuffle: isShuffleRef.current });
    const from = fromPlayNextRef.current && q.at ? q.at : currentTrack.filePath;
    const nextPath = neighbour(q, live, from, 1, { wrap: repeatMode === 'all' || !isAutoPlay, playable: (p) => byPath.has(p) && !missingPathsRef.current.has(p) });
    if (!nextPath) {
      playQueueRef.current = q;
      setIsPlaying(false);
      if (audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.pause();
      }
      return;
    }
    playQueueRef.current = markPlayed(q, nextPath, live);
    fromPlayNextRef.current = false;
    playTrack(byPath.get(nextPath), false);
    scrollToTrack(nextPath, !isAutoPlay);
  }, [library, currentTrack, repeatMode, playTrack, scrollToTrack]);
  const playNextRef = useRef(playNext);
  playNextRef.current = playNext;

  const playPrev = React.useCallback(() => {
    if (library.length === 0 || !currentTrack) return;

    // Within the list that is playing: back through its order (the shuffled one when shuffled).
    // At its first song: Repeat All goes round to the last, otherwise the song starts again.
    const live = visiblePathsRef.current;
    const byPath = libraryByPathRef.current;
    const q = playQueueRef.current;
    if (q && !fromPlayNextRef.current && queueSequence(q, live).includes(currentTrack.filePath)) {
      const prevPath = neighbour(q, live, currentTrack.filePath, -1, { wrap: repeatMode === 'all', playable: (p) => byPath.has(p) && !missingPathsRef.current.has(p) });
      if (prevPath) {
        playQueueRef.current = markPlayed(q, prevPath, live);
        playTrack(byPath.get(prevPath), true);
        scrollToTrack(prevPath, true);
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
       scrollToTrack(prevTrack.filePath, true);
    } else {
       const currentIndex = sortedLibrary.findIndex(t => t.filePath === currentTrack.filePath);
       const prev = [...sortedLibrary.slice(Math.max(currentIndex, 0)), ...sortedLibrary.slice(0, Math.max(currentIndex, 0))].findLast(canPlay);
       if (!prev) return;
       playTrack(prev, true);
       scrollToTrack(prev.filePath, true);
    }
  }, [library, sortedLibrary, currentTrack, playbackHistory, playTrack, scrollToTrack, repeatMode]);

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
      const list = visibleTracks.length ? visibleTracks : sortedLibrary;
      if (list.length === 0) return;
      const selected = librarySelectedRef.current;
      const startTrack = selected.length === 1 ? list.find(t => t.filePath === selected[0]) ?? null : null;
      const first = startList(list, { kind: 'library', start: startTrack });
      if (first) scrollToTrack(first.filePath, true);
      return;
    }
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
    } else {
      suppressNextAutoplayRef.current = false; // a deliberate play (see the ref)
      if (audioRef.current.error) retryCurrentRef.current();
      else audioRef.current.play();
    }
  }, [currentTrack, sortedLibrary, visibleTracks, startList, scrollToTrack, isPlaying, librarySelectedRef]);
  togglePlayRef.current = togglePlay;

  // Long-press (0.7s) on the Play/Pause button jumps the tracklist to the currently playing
  // song - only meaningful while actually looking at the Library, since that's the only view
  // where the jump would be visible.
  const [isHoldingPlayPause, setIsHoldingPlayPause] = useState(false);
  const longPressTimerRef = useRef(null);
  const ringDelayTimerRef = useRef(null);
  const longPressTriggeredRef = useRef(false);
  const pressStartTimeRef = useRef(0);
  // Below this, a release is a genuine quick click (toggle as normal). Between this and the
  // 700ms long-press, the button was clearly held longer than a tap but the jump never
  // completed - an aborted long-press, not a click, so it does nothing at all. Also used to
  // delay the ring's first appearance, so a normal quick click never flashes it for a frame.
  const QUICK_CLICK_MS = 250;

  // The Library is on screen: alone, or beside the song in the split (not in Chill, nor under the
  // mini player). Only then does holding Play/Pause jump the list to the song.
  // (a function: read at the press, since isChillMode is declared further down; npSplitLibrary is full width only)
  const libraryOnScreen = () => !isMiniLayout && (view === 'library' || (npSplitLibrary && !isChillMode));
  const handlePlayPausePressStart = () => {
    if (!libraryOnScreen()) return;
    longPressTriggeredRef.current = false;
    pressStartTimeRef.current = Date.now();
    // The ring only shows once a press has clearly left "quick click" territory - the
    // underlying 700ms action timer below still runs from this same moment, untouched, so
    // the actual hold-to-jump duration doesn't change.
    ringDelayTimerRef.current = setTimeout(() => setIsHoldingPlayPause(true), QUICK_CLICK_MS);
    longPressTimerRef.current = setTimeout(() => {
      longPressTriggeredRef.current = true;
      setIsHoldingPlayPause(false);
      if (currentTrack) {
        const index = visibleTracks.findIndex(t => t.filePath === currentTrack.filePath);
        if (index !== -1) {
          rowVirtualizerRef.current?.scrollToIndex(index, { align: 'center', behavior: 'smooth' });
        }
      }
    }, 700);
  };

  const handlePlayPausePressEnd = () => {
    setIsHoldingPlayPause(false);
    if (ringDelayTimerRef.current) {
      clearTimeout(ringDelayTimerRef.current);
      ringDelayTimerRef.current = null;
    }
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handlePlayPauseClick = () => {
    if (!libraryOnScreen()) {
      togglePlay();
      return;
    }
    // A click still fires on release regardless of hold duration - if the long-press already
    // completed its jump, swallow this click instead of also toggling play/pause.
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    if (Date.now() - pressStartTimeRef.current >= QUICK_CLICK_MS) {
      return;
    }
    togglePlay();
  };

  const toggleRepeat = () => {
    if (repeatMode === 'off') setRepeatMode('all');
    else if (repeatMode === 'all') setRepeatMode('one');
    else setRepeatMode('off');
  };

  // Narrow Now Playing's transport row (shuffle/prev/play/next/repeat) reuses
  // the exact same handlers/state as PlayerPill.jsx's own identically-grouped
  // row — it just can't reuse PlayerPill's JSX directly, since this one needs
  // different sizes (it has the full screen width to itself, not a compact
  // capsule) and the dark chrome-text color scheme instead of the pill's
  // light one. Sizes are passed in explicitly for that reason.
  // menuMark: the 3-dot's data attribute, so each player's own menu button can be told apart (the
  // player card reuses this row while Now Playing's stays mounted behind it).
  const renderTransportControls = ({ playSize, playIconSize, playMargin, controlSize, secondarySize, withMenu = false, menuMark = 'data-np-menu-btn' }) => {
    const ringSize = playSize + 8;
    const ringRadius = ringSize / 2 - 2;
    const ringCircumference = 2 * Math.PI * ringRadius;
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <button className={cx('player-control-button player-toggle clickable', { 'player-toggle--on': isShuffle })} aria-pressed={isShuffle} aria-label="Shuffle" style={{ color: isShuffle ? 'var(--chrome-text)' : 'var(--chrome-text-off)' }} onClick={(e) => { e.stopPropagation(); toggleShuffle(); }}>
          <Shuffle size={secondarySize} />
        </button>
        <button className="player-control-button skip-btn clickable" style={{ color: 'var(--chrome-text)' }} onClick={(e) => { e.stopPropagation(); playPrev(); }}>
          <SkipBack size={controlSize} fill="currentColor" />
        </button>
        <button
          className={cx("clickable play-pause-btn", { 'play-pause-btn--playing': isPlaying })}
          style={{ width: playSize, height: playSize, color: 'var(--play-icon)', margin: `0 ${playMargin}px`, position: 'relative' }}
          onClick={(e) => { e.stopPropagation(); handlePlayPauseClick(e); }}
          onMouseDown={handlePlayPausePressStart}
          onMouseUp={handlePlayPausePressEnd}
          onMouseLeave={handlePlayPausePressEnd}
          onTouchStart={handlePlayPausePressStart}
          onTouchEnd={handlePlayPausePressEnd}
        >
          {isHoldingPlayPause && (
            <svg width={ringSize} height={ringSize} viewBox={`0 0 ${ringSize} ${ringSize}`} style={{ position: 'absolute', top: -4, left: -4, pointerEvents: 'none' }}>
              <circle
                cx={ringSize / 2} cy={ringSize / 2} r={ringRadius}
                fill="none"
                stroke="rgb(var(--art-rgb))"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringCircumference}
                transform={`rotate(-90 ${ringSize / 2} ${ringSize / 2})`}
                className="hold-ring-circle"
              />
            </svg>
          )}
          {isPlaying ? (
            <Pause size={playIconSize} fill="currentColor" />
          ) : (
            <Play size={playIconSize} fill="currentColor" style={{ marginLeft: 2 }} />
          )}
        </button>
        <button className="player-control-button skip-btn clickable" style={{ color: 'var(--chrome-text)' }} onClick={(e) => { e.stopPropagation(); playNext(false); }}>
          <SkipForward size={controlSize} fill="currentColor" />
        </button>
        <button className={cx('player-control-button player-toggle clickable', { 'player-toggle--on': repeatMode !== 'off' })} aria-pressed={repeatMode !== 'off'} aria-label={`Repeat: ${repeatMode}`} style={{ color: repeatMode !== 'off' ? 'var(--chrome-text)' : 'var(--chrome-text-off)' }} onClick={(e) => { e.stopPropagation(); toggleRepeat(); }}>
          {repeatMode === 'one' ? <Repeat1 size={secondarySize} /> : <Repeat size={secondarySize} />}
        </button>
        {/* The track menu, last. Only Now Playing's own rows ask for it: the pill, the Chill bar and
            the mini player add theirs outside this row. */}
        {withMenu && currentTrack && (
          <button className="player-control-button clickable" title="More" aria-label="More" {...{ [menuMark]: true }} style={{ color: 'var(--chrome-text)' }} onClick={openCurrentTrackMenu}>
            <MoreVertical size={secondarySize} />
          </button>
        )}
      </div>
    );
  };

  const expandNowPlaying = () => {
    if (view !== 'now_playing') setPreviousView(view);
    setView('now_playing');
  };
  // Closing the song keeps what was beside it (npBeside / isLyricsOpen): the floating player
  // reopens it the same way.
  const collapseNowPlaying = () => { setView(previousView); };
  const expandNowPlayingRef = useRef(expandNowPlaying);
  expandNowPlayingRef.current = expandNowPlaying;

  React.useEffect(() => {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.setActionHandler('play', () => togglePlay());
      navigator.mediaSession.setActionHandler('pause', () => togglePlay());
      navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
      navigator.mediaSession.setActionHandler('nexttrack', () => playNext(false));
    }
  }, [togglePlay, playPrev, playNext]);

  const handleTimeUpdate = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!isSeeking) {
      setCurrentTime(audio.currentTime);
    }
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
    if (audioRef.current) {
      setDuration(audioRef.current.duration);
      if (pendingResumeTimeRef.current > 0) {
        audioRef.current.currentTime = pendingResumeTimeRef.current;
        setCurrentTime(pendingResumeTimeRef.current);
        pendingResumeTimeRef.current = 0;
      }
    }
  };

  const handleSeekChange = (e) => {
    setSeekValue(Number(e.target.value));
  };

  const handleSeekMouseDown = () => {
    setIsSeeking(true);
    setSeekValue(currentTime);
  };

  const handleSeekMouseUp = (e) => {
    const time = Number(e.target.value);
    setIsSeeking(false);
    setCurrentTime(time);
    if (audioRef.current) {
      audioRef.current.currentTime = time;
    }
  };

  const formatTime = (timeInSeconds) => {
    if (isNaN(timeInSeconds)) return "0:00";
    const m = Math.floor(timeInSeconds / 60);
    const s = Math.floor(timeInSeconds % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  // The Tag Editor now lives in its own window (TagEditorWindow.jsx) and only
  // writes the file + reports local save status there. This is where the
  // main window learns a save happened and merges it into library/currentTrack
  // — ported from the old inline saveTags()'s post-save logic.
  React.useEffect(() => {
    if (!window.electronAPI) return;
    const unsub = window.electronAPI.onTagSaved?.(({ filePath, thumb, ...savedFields }) => {
      setLibrary(lib => lib.map(t => t.filePath === filePath ? { ...t, ...savedFields, thumb } : t));
      setCurrentTrack(ct => (ct && ct.filePath === filePath) ? { ...ct, ...savedFields, thumb } : ct);

      // The <audio> reload below deliberately lives OUT here, not inside the
      // setCurrentTrack updater. React StrictMode invokes updaters twice in
      // dev; the first call's audio.load() synchronously resets the element to
      // 0/paused, so the second call captured "resume at 0, wasn't playing"
      // and left the track stopped at the start. Production React never
      // double-invokes, which is why this only ever broke under npm run dev.
      // Guarded by the save-while-playing smoke case (production path).
      if (currentTrackRef.current?.filePath !== filePath) return;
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
      audio.load();
    });
    return unsub;
  }, []);

  const isNowPlayingOpen = view === 'now_playing';
  // ── The split's motion: one stage, one move each ───────────────────────────────────────────
  // The song's lit glass (veil + lights) always covers the whole card; the right half is a glass
  // sheet holding the lyrics or the page. The song column is positioned by ONE property (its
  // width) and only animates while Now Playing stays open: on the open and close frames it is
  // latched, so the song rises out of / sinks into the floating player without sliding sideways.
  const npHalf = isLyricsOpen || npSplit;
  const npLookRef = useRef({ half: npHalf, lyrics: isLyricsOpen && !npSplit });
  if (isNowPlayingOpen) npLookRef.current = { half: npHalf, lyrics: isLyricsOpen && !npSplit };
  const npLook = npLookRef.current;
  // True only once Now Playing was already open on the previous render: transitions run then.
  const npOpenBeforeRef = useRef(false);
  const npSettled = isNowPlayingOpen && npOpenBeforeRef.current;
  React.useEffect(() => { npOpenBeforeRef.current = isNowPlayingOpen; });
  const libraryHeaderRef = useRef(null);
  const splitAnimsRef = useRef([]);
  const splitPhase = npSplit ? 'sheet' : splitPageLeaving ? 'leaving' : 'page';
  const splitPhaseRef = useRef({ phase: splitPhase, kind: null });
  React.useLayoutEffect(() => {
    const prev = splitPhaseRef.current;
    const kind = npSplitLibrary ? 'library' : null;
    splitPhaseRef.current = { phase: splitPhase, kind: kind || prev.kind };
    if (prev.phase === splitPhase) return undefined;
    splitAnimsRef.current.forEach((a) => a.cancel());
    splitAnimsRef.current = [];
    // Out of the sheet while the song stays (to its lyrics): fade out in place first.
    if (prev.phase === 'sheet' && splitPhase === 'page' && isNowPlayingOpen && prev.kind) {
      setSplitPageLeaving(prev.kind);
      return undefined;
    }
    if (splitPhase !== 'leaving' && splitPageLeaving) setSplitPageLeaving(null);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const els = [libraryHeaderRef.current, scrollContainerRef.current].filter(Boolean);
    if (reduce || !els.length || typeof els[0].animate !== 'function') return undefined;
    const glide = 'cubic-bezier(0.32, 0.72, 0, 1)';
    let frames = null; let timing = null;
    if (splitPhase === 'sheet') {
      // Into the sheet: the list settles in from just right of it as the song rises.
      frames = [{ opacity: 0, transform: 'translateX(28px)' }, { opacity: 1, transform: 'none' }];
      timing = { duration: 480, delay: 70, easing: glide, fill: 'backwards' };
    } else if (splitPhase === 'leaving') {
      frames = [{ opacity: 1 }, { opacity: 0, transform: 'translateY(6px)' }];
      timing = { duration: SPLIT_PAGE_LEAVE_MS - 20, easing: 'ease-in', fill: 'forwards' };
    } else if (prev.phase === 'sheet' && !isNowPlayingOpen && view === 'library') {
      // The song sank into the floating player, back to the Library: it opens out from the right
      // half. (Back to Home or an artist page, that page just appears as the stage fades.)
      frames = [{ opacity: 0.55, transform: 'translateX(48%)' }, { opacity: 1, transform: 'none' }];
      timing = { duration: 560, easing: glide };
    }
    if (frames) splitAnimsRef.current = els.map((el) => el.animate(frames, timing));
    if (splitPhase === 'leaving') {
      const t = setTimeout(() => setSplitPageLeaving(null), SPLIT_PAGE_LEAVE_MS);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [splitPhase]); // eslint-disable-line react-hooks/exhaustive-deps -- runs on a phase change only; the rest is read as it is then
  // Chill mode: full-width Now Playing as a turntable (ChillScene.jsx). The
  // preference outlives a narrow/mini excursion (not leaving Now Playing: see below),
  // and only takes effect where it can render: Now Playing, full width, a track.
  const [isChillMode, setIsChillMode] = useState(false);
  // Leaving Now Playing for another page while in Chill mode is leaving Chill, exactly like its
  // Exit button: the preference turns off, so the floating player then opens the normal Now Playing
  // (it used to bring Chill straight back). Any way out counts — the Home / Library / Chill tabs,
  // ⌘F, an artist link. A narrow or mini excursion is not leaving (the view stays Now Playing), so
  // Chill still comes back when the window is wide again; Escape / Exit keep you on the song.
  const viewBeforeRef = useRef(view);
  React.useEffect(() => {
    const was = viewBeforeRef.current;
    viewBeforeRef.current = view;
    if (was === 'now_playing' && view !== 'now_playing') setIsChillMode(false);
  }, [view]);
  // Which Chill scene (turntable / hammock), remembered between launches, and the
  // picker popup that changes it.
  const [chillSceneId, setChillSceneId] = useState(loadChillSceneId);
  const [chillPickerOpen, setChillPickerOpen] = useState(false);
  // True while a scene the user picked is still loading (ChillScene.jsx reports it): the scene button spins.
  const [chillSceneLoading, setChillSceneLoading] = useState(false);
  const chooseChillScene = (id) => { setChillSceneId(id); saveChillSceneId(id); setChillPickerOpen(false); };
  const chillSceneIdRef = useRef(chillSceneId);
  chillSceneIdRef.current = chillSceneId;

  // ── The session: the app comes back as it was when it quit ────────────────────────────────
  // (electron/session.mjs has the format.) Saved every couple of seconds when something changed,
  // and synchronously as the window closes; restored right after the library, above. Not kept:
  // the search text, open menus and dialogs, and the selection, which are of the moment.
  const sessionLiveRef = useRef(null);
  sessionLiveRef.current = { currentTrack, isShuffle, repeatMode, view, previousView, homeDetailItem, homeDetailOrigin, queueSource, isChillMode, isLyricsOpen, npBeside, playbackHistory, library };
  const buildSession = React.useCallback(() => {
    const st = sessionLiveRef.current;
    const pickItem = (item) => (item ? { type: item.type, key: item.key, ...(item.label != null ? { label: item.label } : {}) } : null);
    const mixItem = st.homeDetailItem?.type === 'mix' ? st.homeDetailItem : st.queueSource?.item?.type === 'mix' ? st.queueSource.item : null;
    const mixSeed = mixItem ? st.library.find(t => t.filePath === mixItem.key) : null;
    const mixTracks = getCachedMix(mixSeed);
    const t = audioRef.current?.currentTime;
    return {
      currentTrackPath: st.currentTrack?.filePath ?? null,
      currentTime: Number.isFinite(t) ? Math.round(t * 10) / 10 : 0,
      isShuffle: st.isShuffle,
      repeatMode: st.repeatMode,
      view: st.view,
      previousView: st.previousView,
      homeDetailItem: pickItem(st.homeDetailItem),
      homeDetailOrigin: st.homeDetailOrigin ?? null,
      queueSource: st.queueSource ? { label: st.queueSource.label, item: pickItem(st.queueSource.item) } : null,
      isChillMode: st.isChillMode,
      isLyricsOpen: st.isLyricsOpen,
      npBeside: st.npBeside,
      playNext: [...forcedNextQueueRef.current],
      playing: queueToSaved(playQueueRef.current),
      history: st.playbackHistory.map(h => h.filePath),
      mix: mixSeed && mixTracks ? { seedPath: mixSeed.filePath, paths: mixTracks.map(m => m.filePath) } : null,
      scroll: { ...scrollPositionsRef.current },
      detailScrolls: { ...homeDetailScrollsRef.current },
      libraryScroll: libraryScrollOffsetRef.current || 0,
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
      // The library list's own save waits for half a second of quiet: one change just before the
      // window closes would otherwise be lost.
      const st = sessionLiveRef.current;
      window.electronAPI?.saveLibraryStateSync?.({ trackPaths: st.library.map(t => t.filePath), currentTrackPath: st.currentTrack?.filePath ?? null, currentTime: audioRef.current?.currentTime ?? 0 });
    };
    window.addEventListener('beforeunload', onUnload);
    return () => { clearInterval(timer); window.removeEventListener('beforeunload', onUnload); };
  }, [buildSession]);
  // Puts a saved session back (called once, right after the library is restored). A launch
  // that opened files from Finder plays those, so only the controls come back then.
  applySessionRef.current = (ss, tracks, { hasTrack, openedFiles }) => {
    setIsShuffle(!!ss.isShuffle);
    setRepeatMode(ss.repeatMode || 'off');
    if (openedFiles) return;
    const byPath = new Map(tracks.map(t => [t.filePath, t]));
    forcedNextQueueRef.current = (ss.playNext || []).filter(p => byPath.has(p));
    playQueueRef.current = hasTrack ? queueFromSaved(ss.playing, { livePaths: tracks.map(t => t.filePath), exists: (p) => byPath.has(p) }) : null;
    setPlaybackHistory((ss.history || []).map(p => byPath.get(p)).filter(Boolean));
    if (ss.mix) {
      const seed = byPath.get(ss.mix.seedPath);
      if (seed) seedMixCache(seed, (ss.mix.paths || []).map(p => byPath.get(p)).filter(Boolean));
    }
    Object.assign(scrollPositionsRef.current, ss.scroll || {});
    Object.assign(homeDetailScrollsRef.current, ss.detailScrolls || {});
    libraryScrollOffsetRef.current = ss.libraryScroll || 0;
    const nextView = ss.view === 'now_playing' && !hasTrack ? (ss.previousView || 'library') : (ss.view || 'library');
    setPreviousView(ss.previousView || 'library');
    setHomeDetailItem(ss.homeDetailItem || null);
    setHomeDetailOrigin(ss.homeDetailOrigin || null);
    setQueueSource(hasTrack ? ss.queueSource || null : null);
    setIsLyricsOpen(!!ss.isLyricsOpen);
    setNpBeside(!!ss.npBeside);
    setIsChillMode(!!ss.isChillMode && nextView === 'now_playing' && hasTrack);
    setView(nextView);
    restoreScrollAfterSession(nextView, ss.homeDetailItem || null);
  };
  // The list under the restored page is laid out a frame or two later (and the Library's rows by
  // the virtualizer): put its scroll back once it is tall enough to take it.
  const restoreScrollAfterSession = (nextView, item) => {
    const target = nextView === 'home' && item
      ? scrollPositionsRef.current[`home_detail:${item.type}:${item.key}`] ?? 0
      : nextView === 'library' ? libraryScrollOffsetRef.current || scrollPositionsRef.current.library || 0
      : scrollPositionsRef.current[nextView] ?? 0;
    if (!target) return;
    const started = performance.now();
    const tick = () => {
      const el = scrollContainerRef.current;
      if (el) {
        if (nextView === 'library') rowVirtualizerRef.current?.scrollToOffset(target);
        el.scrollTop = target;
        if (Math.abs(el.scrollTop - target) < 2) return;
      }
      if (performance.now() - started < 2000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(() => requestAnimationFrame(tick));
  };
  const chillActive = isChillMode && isNowPlayingOpen && !isNarrowLayout && !isMiniLayout && !!currentTrack;

  // Listen mode: Escape goes back to browsing — the page Now Playing was opened from (the Library
  // or a detail page), where the player card is. Everything else that Escape closes comes first:
  // each of them has its own Escape handler, so this one steps aside while any of them is open
  // (read at the moment of the key press, before their own handlers have closed them).
  const escapeToBrowseRef = useRef(null);
  escapeToBrowseRef.current = () => {
    if (view !== 'now_playing' || isMiniLayout || chillActive || chillPickerOpen || searchOpen || trackMenu || pendingNewTracks) return;
    collapseNowPlaying();
  };
  // Capture phase, so this reads the state as it was at the key press: React re-renders between
  // listeners (a microtask runs after each one), so a bubble-phase listener that ran after the
  // track menu's own Escape handler saw the menu already closed and left Now Playing too.
  React.useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') escapeToBrowseRef.current?.(); };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  // One idle clock for all of Chill mode's chrome: the bar (ChillScene), the
  // title strip's buttons below, and the traffic lights (via main). Held up
  // while something is open over it.
  const { visible: chillChromeVisible } = useChillChrome({
    active: chillActive,
    playing: isPlaying,
    hold: searchOpen || !!trackMenu || !!pendingNewTracks || chillPickerOpen,
  });
  React.useEffect(() => { if (!chillActive) setChillPickerOpen(false); }, [chillActive]);
  const chillChromeHidden = chillActive && !chillChromeVisible;
  // Classes/attributes shared by the title strip's controls while Chill mode is on.
  const chillChromeProps = chillActive
    ? { 'data-chill-chrome': true, inert: isMiniLayout || chillChromeHidden || undefined }
    : { inert: isMiniLayout };
  const chillChromeClass = chillActive ? ` chill-chrome-fade${chillChromeHidden ? ' chill-chrome-hidden' : ''}` : '';
  const npBackLabel = (previousView === 'home' && homeDetailItem)
    ? detailItemLabel(homeDetailItem)
    : ({ library: 'Library', home: 'Home' }[previousView] ?? 'Back');
  // The title strip's back arrow (one control for what used to be Now Playing's
  // "‹ Library" pill, the detail pages' own "‹ Home" and narrow NP's chevron).
  // It exists only where there is somewhere to go back to, and never in Chill
  // mode (Escape and the exit button leave that).
  const detailOpen = view === 'home' && !!homeDetailItem;
  const navBackLabel = isNowPlayingOpen
    ? npBackLabel
    : (homeDetailOrigin === 'library' ? 'Library' : homeDetailOrigin === 'now_playing' ? 'Now Playing' : 'Home');
  const navBackVisible = (isNowPlayingOpen || detailOpen) && !chillActive && !isMiniLayout;
  const navGoBack = () => {
    if (isNowPlayingOpen) { collapseNowPlaying(); return; }
    if (!detailOpen) return;
    if (homeDetailOrigin && homeDetailOrigin !== 'home') {
      setView(homeDetailOrigin);
      setHomeDetailOrigin(null);
    }
    setHomeDetailItem(null);
  };
  const openCurrentTrackMenu = (e) => {
    // Stop the click here: the open menu closes on any document click, and this
    // very click would otherwise reach that listener and close it again at once.
    e.stopPropagation();
    if (trackMenu) { setTrackMenu(null); return; }
    if (currentTrack) setTrackMenu({ filePaths: [currentTrack.filePath], anchorRect: e.currentTarget.getBoundingClientRect(), context: 'now-playing' });
  };
  // The Now Playing tab (in the centred pill, after Library), whenever there is a song.
  const navNowPlayingVisible = !!currentTrack;
  // Now Playing's own pill at the top right (NowPlayingPill.jsx), only while the song is open and
  // never in Chill (which has its own buttons there): Lyrics beside the song (the lit one turns it
  // off), then Chill. Lyrics only while the song has lyrics (or they are showing). The Library
  // beside the song is the top bar's Library (below).
  const npPillVisible = isNowPlayingOpen && !chillActive && !isMiniLayout && !!currentTrack;
  const sideLyricsVisible = !!currentTrack && !!(currentTrack.lyrics || isLyricsOpen);
  const toggleSideLyrics = () => { setNpBeside(false); setIsLyricsOpen((v) => !v); };
  // Chill needs a wide window: at phone width it fills the screen first and then opens Chill
  // (exactly File > Chill Mode, through main.js).
  const enterChill = () => {
    if (chillActive) return;
    if (isNarrowLayout) { window.electronAPI?.enterChillMode?.(); return; }
    expandNowPlaying();
    setIsChillMode(true);
  };
  // ── The top bar's Library and Now Playing: two tabs that can be on together ─────────────────
  // Where the window can split (full width, 900px or wider, a song loaded: `splitPossible`) they
  // are toggles: Library alone is the full Library, Now Playing alone the song, both the split (the
  // song with the Library beside it), and clicking a lit one turns it off — never the last one lit
  // (nothing happens then). Lyrics beside the song (the song's pill) takes the Library's half, so
  // the Library tab goes off. Home stays an ordinary tab: it turns both off. Where the window can't
  // split (phone width, under 900px, the mini player) both are ordinary tabs.
  const navLibraryLit = view === 'library' || (npSplitLibrary && !chillActive);
  const navJoined = npSplitLibrary && !chillActive; // both lit: one shape over the two tabs
  const onNavLibrary = () => {
    if (!splitPossible || !isNowPlayingOpen) { setView('library'); return; } // (already lit there: no change)
    if (chillActive) { setIsChillMode(false); setIsLyricsOpen(false); setNpBeside(true); return; } // out of Chill to the split
    if (npSplitLibrary) { setNpBeside(false); return; } // both on: Library off, the song alone
    setIsLyricsOpen(false); // the song alone, or with its lyrics: the Library joins it
    setNpBeside(true);
  };
  const onNavNowPlaying = () => {
    if (isNowPlayingOpen) {
      if (navJoined) setView('library'); // both on: Now Playing off, the full Library
      return; // the only one lit (Chill included): nothing
    }
    if (splitPossible) {
      // from the Library, the song joins it (the split); from Home or a details page, the song alone
      if (view === 'library') { setIsLyricsOpen(false); setNpBeside(true); } else setNpBeside(false);
    }
    expandNowPlaying();
  };
  // The floating player (and the mini player's expand) open the song like the Now Playing tab.
  const openFromFloatingPlayer = () => { if (!isNowPlayingOpen) onNavNowPlaying(); };
  const showLibrary = view === 'library' || (isNowPlayingOpen && previousView === 'library') || sheetLibrary;
  showLibraryRef.current = showLibrary;

  const lyricsIsRTL = isRTL(currentTrack?.lyrics);

  React.useEffect(() => {
    setPlayerTitleDist(0);
    setPlayerSubtitleDist(0);
    if (!currentTrack) return;
    let rafId;
    // Longer overflow gets a proportionally longer cycle (floor 4s so tiny
    // overflows aren't rushed, ceiling 14s so huge titles don't crawl).
    const marqueeDuration = (d) => `${Math.min(14, Math.max(4, 3 + d / 30))}s`;
    const measure = () => {
      if (playerTitleWrapRef.current) {
        const d = playerTitleWrapRef.current.scrollWidth - playerTitleWrapRef.current.clientWidth;
        const dist = d > 0 ? Math.ceil(d) : 0;
        setPlayerTitleDist(dist);
        if (dist > 0) setPlayerTitleDuration(marqueeDuration(dist));
      }
      if (playerSubtitleWrapRef.current) {
        const d = playerSubtitleWrapRef.current.scrollWidth - playerSubtitleWrapRef.current.clientWidth;
        const dist = d > 0 ? Math.ceil(d) : 0;
        setPlayerSubtitleDist(dist);
        if (dist > 0) setPlayerSubtitleDuration(marqueeDuration(dist));
      }
    };
    rafId = requestAnimationFrame(() => requestAnimationFrame(measure));
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', measure);
    };
  }, [currentTrack?.filePath, currentTrack?.title, currentTrack?.artist, currentTrack?.album, currentTrack?.year]);

  // Restores the scroll position lost when Tag Editor's much shorter content collapses
  // .scrollable's scrollHeight (clamping scrollTop to 0) - runs whenever Library's content
  // remounts, e.g. returning from the Tag Editor.
  React.useEffect(() => {
    if (showLibrary) {
      rowVirtualizerRef.current?.scrollToOffset(libraryScrollOffsetRef.current);
    }
  }, [showLibrary]);

  // Restore scroll position when switching views. Position is saved continuously
  // via onScroll (not here) so it's never read after a display collapse clamps it.
  // When returning to view='home' while a detail item is still open (e.g. closing
  // the Tag Editor), restore the detail view's position, not the home grid position.
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    // Now Playing: the page underneath keeps its place (it shows beside the song in the split)
    if (view === 'now_playing') return;
    if (view === 'home' && homeDetailItem) {
      const detailKey = `home_detail:${homeDetailItem.type}:${homeDetailItem.key}`;
      el.scrollTop = scrollPositionsRef.current[detailKey] ?? 0;
    } else {
      el.scrollTop = scrollPositionsRef.current[view] ?? 0;
    }
  }, [view]); // intentionally omits homeDetailItem — read at effect-fire time

  // Restore scroll when entering or leaving a detail view. view stays 'home' the
  // whole time, so the [view] effect above never fires — this one handles it instead.
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (homeDetailItem !== null) {
      // Entering a detail view — restore its last scroll (0 on first visit)
      const detailKey = `home_detail:${homeDetailItem.type}:${homeDetailItem.key}`;
      el.scrollTop = scrollPositionsRef.current[detailKey] ?? 0;
    } else if (view === 'home') {
      // Going back to the home main screen — restore the grid scroll
      el.scrollTop = scrollPositionsRef.current['home'] ?? 0;
    }
    // If homeDetailItem was reset because we navigated to Library/NP/etc.,
    // do nothing — the [view] effect already handled scroll restoration there.
  }, [homeDetailItem]); // intentionally omits view — read at effect-fire time

  React.useEffect(() => {
    if (lyricsScrollRef.current) lyricsScrollRef.current.scrollTop = 0;
    playRecordedRef.current = false;
  }, [currentTrack?.filePath]);

  // ── Search: the list's own field (TrackListHeader.jsx) ─────────────────────────────────────
  // It lives in the column header of the Library and of a details page (its 🔍 opens it, and the
  // Title label becomes the field); that page's list filters as you type (visibleTracks for the
  // Library, HomeDetailView's own for a details page). Opened by the 🔍, by ⌘F or by simply typing
  // a letter: on the Library or a details page it searches that page; from anywhere else (Home, Now
  // Playing) ⌘F goes to the Library first. Esc clears the text, a second Esc closes it. Leaving the
  // page clears it.
  const searchInputRef = useRef(null);
  const pendingSearchRef = useRef(null); // text to open with once the Library is on screen (⌘F / typing from elsewhere)
  const focusSearchField = () => requestAnimationFrame(() => searchInputRef.current?.focus());
  // The pages that have it: the Library, and a details page. Leaving the page closes and clears it.
  const onDetailPage = pageView === 'home' && !!homeDetailItem;
  const searchHere = pageView === 'library' || onDetailPage;
  const searchPageKey = pageView === 'library' ? 'library' : onDetailPage ? `detail:${homeDetailItem.type}:${homeDetailItem.key}` : `other:${pageView}`;
  React.useEffect(() => {
    const pending = pendingSearchRef.current;
    pendingSearchRef.current = null;
    if (pending !== null && searchPageKey === 'library') {
      setSearchQuery(pending);
      setSearchOpen(true);
      focusSearchField();
      return;
    }
    setSearchOpen(false);
    setSearchQuery('');
  }, [searchPageKey]);

  const openSearch = React.useCallback((initial = '') => {
    if (isMiniLayout) return;
    if (!searchHere) {
      // ⌘F from Home or Now Playing: to the Library, with the field open
      pendingSearchRef.current = initial;
      setView('library');
      return;
    }
    setSearchOpen(true);
    if (initial) setSearchQuery((q) => q + initial);
    focusSearchField();
  }, [isMiniLayout, searchHere]);
  const clearSearch = React.useCallback(() => { setSearchQuery(''); focusSearchField(); }, []);
  const closeSearch = React.useCallback(() => {
    setSearchOpen(false);
    setSearchQuery('');
    searchInputRef.current?.blur();
  }, []);

  // ⌘F (Edit menu, electron/main.js) opens it.
  const openSearchRef = useRef(openSearch);
  openSearchRef.current = openSearch;
  React.useEffect(() => {
    const unsub = window.electronAPI?.onFind?.(() => openSearchRef.current());
    return unsub;
  }, []);

  // Esc: clears the text, then closes the field. Typing a letter or digit on the Library (not in a
  // text field, no modifier, nothing else open) opens the field with it. Space stays play/pause
  // (a letter-or-digit rule never includes it), and Backspace/Delete stay the list's own keys.
  const searchKeysRef = useRef(null);
  searchKeysRef.current = { searchOpen, searchQuery, openSearch, clearSearch, closeSearch,
    blocked: isMiniLayout || chillActive || !!trackMenu || !!pendingNewTracks || !searchHere || library.length === 0 };
  React.useEffect(() => {
    const onKey = (e) => {
      const k = searchKeysRef.current;
      if (!k) return;
      if (e.key === 'Escape') {
        if (!k.searchOpen || k.blocked) return;
        e.preventDefault();
        if (k.searchQuery) k.clearSearch(); else k.closeSearch();
        return;
      }
      if (k.blocked || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if (e.key.length !== 1 || !/[\p{L}\p{N}]/u.test(e.key)) return;
      const a = document.activeElement;
      if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return;
      e.preventDefault();
      k.openSearch(e.key);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // File > Add Music and the whole Controls menu (electron/appMenu.mjs). Each
  // item arrives as one `menu-command` and runs the handler the on-screen
  // control already uses, so queue/history/confirm-modal rules stay in one
  // place. The handlers live in a ref refreshed every render: the subscription
  // is made once and must never call a stale closure.
  const goToCurrentSong = () => {
    const ct = currentTrackRef.current;
    if (!ct || isMiniLayout) return;
    const reveal = () => {
      const index = visibleTracks.findIndex(t => t.filePath === ct.filePath);
      if (index !== -1) librarySelection.selectSingle(index);
      scrollToTrack(ct.filePath, true);
    };
    if (view === 'library') {
      reveal();
    } else {
      // Give the Library a moment to be on screen (and restore its own scroll)
      // before jumping, or the restore wins.
      setView('library');
      setTimeout(reveal, 150);
    }
  };
  const menuCommandsRef = useRef({});
  menuCommandsRef.current = {
    'add-music': handleAddFiles,
    'play-pause': togglePlay,
    'next': () => playNext(false),
    'previous': playPrev,
    'toggle-shuffle': () => toggleShuffle(),
    'cycle-repeat': toggleRepeat,
    'go-to-current': goToCurrentSong,
    // File > Filled Screen / Narrow / Mini Mode end Chill (the exit button's effect).
    'exit-chill': () => setIsChillMode(false),
    // File > Chill Mode: the window is already being filled by main.js.
    'enter-chill': () => {
      if (!currentTrackRef.current) return;
      expandNowPlaying();
      setIsChillMode(true);
    },
  };
  React.useEffect(() => {
    const unsub = window.electronAPI?.onMenuCommand?.((command) => menuCommandsRef.current[command]?.());
    return unsub;
  }, []);

  // What the Controls menu shows: Play vs Pause, the shuffle tick, the repeat
  // mode, and whether Next/Previous/Go to Current Song have a track to act on.
  const hasCurrentTrack = !!currentTrack;
  React.useEffect(() => {
    window.electronAPI?.setMenuState?.({ hasTrack: hasCurrentTrack, isPlaying, isShuffle, repeatMode });
  }, [hasCurrentTrack, isPlaying, isShuffle, repeatMode]);

  // Now Playing text and controls use fixed white/static colors — no artwork-color tinting.

  // The window's last size while it was NOT mini — what the mini player's
  // expand button restores. Tracked here (not in main.js) because this is
  // where the mini breakpoint lives; every resize event is judged on its own
  // size, so there's no window where a half-shrunk size gets recorded.
  const normalWindowSizeRef = useRef(null);
  React.useEffect(() => {
    const record = () => {
      if (window.innerHeight > MINI_LAYOUT_HEIGHT_BREAKPOINT) {
        normalWindowSizeRef.current = { width: window.innerWidth, height: window.innerHeight };
      }
    };
    record();
    window.addEventListener('resize', record);
    return () => window.removeEventListener('resize', record);
  }, []);

  // Mini mode's window chrome: the macOS traffic lights and the card's expand
  // button are hidden until the pointer is over the window, and they appear
  // and disappear together. The pointer is tracked by the MAIN process (the
  // OS cursor against the window's bounds, electron/pointerTracker.mjs) and
  // this just reports mini mode on/off and receives the verdict — the card is
  // a window-drag area, so the page itself never sees the pointer over it
  // (an earlier version listened for mouse events here and only worked over
  // the no-drag controls). Main restores the traffic lights when tracking
  // stops, so leaving mini mode always brings them back. Anything that would
  // otherwise be left floating over the hidden app is closed on entry. Escape
  // and the window edges remain ways out while the chrome is hidden.
  const [miniChromeVisible, setMiniChromeVisible] = useState(false);
  React.useEffect(() => {
    if (!isMiniLayout) return;
    setTrackMenu(null);
    const api = window.electronAPI;
    // Subscribe before enabling, so main's immediate first report isn't missed.
    const unsubscribe = api?.onPointerInside?.(setMiniChromeVisible);
    api?.setMiniChromeTracking?.(true);
    return () => {
      unsubscribe?.();
      api?.setMiniChromeTracking?.(false);
      setMiniChromeVisible(false);
      setTrackMenu(null);   // a menu opened in mini mode must not follow the window out of it
    };
  }, [isMiniLayout]);

  // Strip mode: tell the strip window what is playing (the time is sent as the <audio> reports
  // it, a few times a second), and carry out what it asks for.
  React.useEffect(() => {
    if (!isStripMode) return;
    window.electronAPI?.sendStripState?.({
      track: currentTrack ? { title: currentTrack.title, artist: currentTrack.artist, thumb: currentTrack.thumb, filePath: currentTrack.filePath } : null,
      isPlaying, currentTime, duration, artworkRgb, isShuffle, repeatMode,
    });
  }, [isStripMode, currentTrack, isPlaying, currentTime, duration, artworkRgb, isShuffle, repeatMode]);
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
      setCurrentTime(t);
    },
  };
  React.useEffect(() => window.electronAPI?.onStripCommand?.(({ cmd, value }) => stripCommandsRef.current[cmd]?.(value)), []);

  // Automated-test hook — only exists when the page is loaded with ?test=1
  // (electron --smoke does this; the normal app never passes the query).
  React.useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('test')) return;
    window.__sonusTest = {
      setLibrary,
      getLibrary: () => libraryRef.current,
      setView,
      getView: () => viewRef.current,
      openDetail: (item) => { setHomeDetailOrigin(null); setView('home'); setHomeDetailItem(item); },
      closeDetail: () => setHomeDetailItem(null),
      setChillMode: setIsChillMode,
      // test hook: open the add-songs dialog without a native file dialog or a drag
      openAddDialog: (tracks) => setPendingNewTracks(tracks),
      setChillScene: chooseChillScene,
      // test hook: give the playing track lyrics (or take them away) without changing track
      setCurrentLyrics: (lyrics) => setCurrentTrack(t => (t ? { ...t, lyrics } : t)),
      // test hook: swap the playing song's fields (a different filePath is a track CHANGE)
      patchCurrentTrack: (patch) => setCurrentTrack(t => (t ? { ...t, ...patch } : t)),
      getChillScene: () => chillSceneIdRef.current,
      // Seeds useMix's in-memory cache directly, mirroring
      // __sonusTagEditorTest.openSearchResults — lets the suite drive every
      // Mix UI state (loading briefly, then ready/empty) without a real
      // network call. `tracks: []` exercises the empty state.
      seedMixResult: (seedTrack, tracks) => __setMixCacheForTest(seedTrack, tracks),
      // test hook: the session as it would be saved right now
      getSession: () => buildSessionRef.current?.(),
      // test hook: the list that is playing (playQueue.js) and the "Play Next" songs
      getQueue: () => ({ ...(playQueueRef.current || {}), playNext: [...forcedNextQueueRef.current] }),
      // test hook: open Now Playing from the current page, beside it (the split) or alone
      openNowPlaying: (beside = false) => { setIsLyricsOpen(false); setNpBeside(!!beside); expandNowPlayingRef.current?.(); },
    };
    return () => { delete window.__sonusTest; };
  }, []);

  return (
    <div 
      className={`app-container${isNarrowLayout ? ' app-container--narrow' : ''}`}
      style={{ position: 'relative' }}
      onDragEnter={handleDragOver}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* (No window-wide artwork tint any more: since the liquid-colour backgrounds fill the glass
          card edge to edge, all that showed of it was a song-coloured line around the window, along
          the card's 1px border and rounded corners.) */}
      {/* Chill mode: a fixed full-window layer (like the mini player), so the
          photo fills the whole app, title strip included.
          ITS POSITION IN THE DOCUMENT MATTERS. Electron builds the window's
          draggable area by walking the page in document order: a later
          `drag` region is UNIONED over earlier ones and a later `no-drag`
          region is SUBTRACTED from them — z-index plays no part. The scene's
          `.chill-drag-strip` is a drag band across the top, so it must come
          BEFORE the title-bar buttons below (which are no-drag and carve
          themselves back out of it). Rendered after them it re-claimed their
          whole area as draggable and none of them could be clicked. */}
      {chillActive && (
        <ChillScene
          scene={getChillScene(chillSceneId)}
          onLoadingChange={setChillSceneLoading}
          currentTrack={currentTrack}
          artSrc={(npCover && npCover.key === coverKey(currentTrack.filePath, currentTrack.thumb) && npCover.sharp ? npCover.src : currentTrack.thumb) || null}
          isPlaying={isPlaying}
          artworkRgb={artworkRgb}
          currentTime={currentTime}
          duration={duration}
          isSeeking={isSeeking}
          seekValue={seekValue}
          onSeekChange={handleSeekChange}
          onSeekMouseDown={handleSeekMouseDown}
          onSeekMouseUp={handleSeekMouseUp}
          formatTime={formatTime}
          marqueeFadeMask={marqueeFadeMask}
          renderTransport={() => renderTransportControls({ playSize: 40, playIconSize: 17, playMargin: 8, controlSize: 22, secondarySize: 18 })}
          onTogglePlay={togglePlay}
          onExit={() => setIsChillMode(false)}
          chromeVisible={chillChromeVisible}
          onOpenMenu={(e) => { if (trackMenu) { setTrackMenu(null); return; } setTrackMenu({ filePaths: [currentTrack.filePath], anchorRect: e.currentTarget.getBoundingClientRect(), context: 'now-playing' }); }}
          // Escape belongs to whatever sits on top first: the search panel,
          // the track menu, the drop-confirm modal.
          exitOnEscape={!searchOpen && !trackMenu && !pendingNewTracks && !chillPickerOpen}
        />
      )}

      {/* Main Content Area */}
      {/* Hidden + inert (not unmounted) while the mini player shows: opacity
          rather than visibility, because descendants such as .scrollable set
          their own explicit visibility and would punch through a hidden
          ancestor; and not display:none, which would collapse the scroll
          containers and lose Library/detail scroll positions. */}
      <div className="glass-panel" inert={isMiniLayout} style={{ flex: 1, borderRadius: '0 0 16px 16px', borderTop: 'none', paddingTop: detailOpen ? 0 : TITLE_STRIP_HEIGHT, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative', opacity: isMiniLayout ? 0 : undefined }}>
        {/* Behind every page (Library, Home, detail pages): the song's liquid colour, calm (dimmer,
            slower, at most 15fps, still while anything scrolls), so the background is the same
            colours as Now Playing's and opening the song only brightens and quickens it. z-index -1
            inside the card's own stacking context (its backdrop-filter makes one): above the card's
            glass, below the page. It stops drawing while Now Playing (which has its own) covers it. */}
        <div aria-hidden="true" style={{ position: 'absolute', inset: 0, zIndex: -1, pointerEvents: 'none' }}>
          <LiquidCover calm src={currentTrack?.thumb} isPlaying={isPlaying} active={!isNowPlayingOpen && !isMiniLayout && !isStripMode} />
        </div>

        {/* Column header, deliberately a SIBLING above .scrollable rather than
            sticky inside it — rows then physically cannot pass behind the
            labels, so the bar needs no background and never changes on scroll.
            Horizontal padding mirrors .scrollable's so the labels stay aligned
            with the row columns. */}
        {showLibrary && library.length > 0 && (
          // paddingRight is 32 + 6: the header sits outside the scroller, so
          // unlike the rows it does not lose width to the scrollbar. Pairing
          // this with scrollbar-gutter: stable below keeps that 6px constant
          // whether or not the list is long enough to scroll — otherwise a short
          // library would misalign in the opposite direction. The smoke suite
          // asserts Time sits exactly over the duration column.
          // In the split it is the top of the right-hand glass sheet (drawn by the Now Playing
          // layer underneath; SPLIT_SHEET_* in splitView.js), lifted above that layer.
          <div ref={libraryHeaderRef} data-split-page={pageInSheet ? 'sheet' : undefined} style={{ flexShrink: 0, padding: pageInSheet ? '14px 26px 6px 20px' : isNarrowLayout ? '8px 22px 6px 16px' : '16px 38px 6px 32px', visibility: isNowPlayingOpen && !pageInSheet ? 'hidden' : 'visible', ...(pageInSheet ? { position: 'relative', zIndex: 6, marginTop: SPLIT_SHEET_TOP, marginLeft: `calc(50% + ${SPLIT_SHEET_MID}px)`, marginRight: SPLIT_SHEET_EDGE, borderBottom: '0.5px solid rgba(255,255,255,0.1)' } : null) }}>
            <TrackListHeader
              sort={librarySortApi.sort}
              onCycleColumn={librarySortApi.cycleColumn}
              density={density}
              onDensityChange={setDensity}
              showAlbum={false}
              extraColumns={visibleLibraryExtraColumns}
              search={{
                open: searchOpen, query: searchQuery, count: visibleTracks.length, total: library.length, inputRef: searchInputRef,
                onOpen: () => openSearch(), onQueryChange: setSearchQuery, onClear: clearSearch, onClose: closeSearch,
              }}
            />
          </div>
        )}
        <div
          className="scrollable"
          ref={scrollContainerRef}
          onScroll={(e) => {
            if (showLibrary) libraryScrollOffsetRef.current = e.currentTarget.scrollTop;
            // (pageView, not view: in the split the page beside the song keeps its own position)
            if (pageView === 'home' && homeDetailItem) {
              const detailKey = `home_detail:${homeDetailItem.type}:${homeDetailItem.key}`;
              scrollPositionsRef.current[detailKey] = e.currentTarget.scrollTop;
            } else {
              scrollPositionsRef.current[pageView] = e.currentTarget.scrollTop;
            }
          }}
          style={{
            flex: 1,
            // No top padding for Library: the header block above the scroller
            // already supplies it, and rows should start immediately under the
            // rule. Home and the detail views keep the original 32px (16px in
            // narrow mode, where every pixel of width is precious). Home's own
            // bottom padding also adds the appropriate floating-pill clearance
            // (PLAYER_PILL_CLEARANCE full-width, NARROW_PILL_CLEARANCE narrow —
            // both pills float now, so both widths need it) so its card rows
            // don't sit underneath it — Library gets its own clearance a
            // different way (TrackList's bottomPadding / paddingEnd prop, see
            // App.jsx's <TrackList> call and the comment in TrackList.jsx):
            // plain CSS padding-bottom here is confirmed to do nothing for
            // Library specifically, since its overflow comes from TrackList's
            // virtualizer inside a height:100% wrapper, a combination this
            // container's own padding doesn't get added to.
            //
            // Zero padding on EVERY side specifically when a Home detail page
            // is open (view==='home' && homeDetailItem) — including bottom,
            // which briefly still carried pill clearance here and caused a
            // second, related bug. Top/left/right were zeroed first: a real
            // bug, found live: HomeDetailView's own full-bleed hero used to
            // escape padding via a negative margin, which looks correct by
            // getBoundingClientRect() (that only reports an element's own
            // layout box) but is silently clipped in practice. This
            // container is overflow-y:'auto' — a genuine scroll port, not
            // just static overflow:hidden — and per the CSS overflow spec,
            // setting overflow-y to anything but visible forces overflow-x
            // to also become non-visible; worse, for an actual *scrolling*
            // container specifically (not simple clipping), content pulled
            // above/before the scroll origin via negative margin can never
            // be scrolled into view, because scrollTop/scrollLeft can't go
            // negative — so it's not just clipped, it's permanently
            // unreachable. Confirmed via `elementFromPoint()` + real pixel
            // sampling (not bounding rects, which is exactly how this went
            // unnoticed through several rounds of "verified flush" — same
            // blind spot as the rounded-corner and native-traffic-light
            // bugs, a third distinct cause). The fix is to remove what the
            // hero needs to escape instead of fighting the scroll port:
            // zero padding here, and HomeDetailView adds its own padding
            // back around just the tracklist (not the hero).
            //
            // Bottom was left carrying pill clearance a while longer — it
            // looked harmless, unlike top/left/right, since HomeDetailView's
            // own top-level wrapper is height:'100%' with overflow:'hidden',
            // so nothing could visibly bleed past it the way the hero did.
            // But percentage heights resolve against the *content* box, i.e.
            // after this container's own padding is subtracted — so that
            // bottom padding was silently shrinking HomeDetailView's entire
            // available height by the clearance amount, on top of the SAME
            // clearance HomeDetailView already reserves itself, internally,
            // via TrackList's own bottomPadding (the exact mechanism Library
            // uses, see below) — a double reservation. Net effect, confirmed
            // live via geometry (not just bounding rects): HomeDetailView's
            // own internal tracklist scroll box ended ~120px short of the
            // window's true bottom edge, well above where the floating pill
            // actually sits, instead of extending flush to the bottom and
            // letting rows slide underneath the pill the way Library's own
            // single, un-nested scroll container does. Zeroing it here (now
            // matching the other three sides) removes the duplicate; the one
            // remaining reservation — TrackList's bottomPadding, already
            // wired via HomeDetailView's own bottomClearance prop — is the
            // sole source of clearance, exactly like Library.
            padding: showLibrary
              ? (isNarrowLayout ? '0 16px 16px' : '0 32px 32px')
              : (view === 'home' && homeDetailItem)
                ? '0'
                : (isNarrowLayout ? `16px 16px ${16 + NARROW_PILL_CLEARANCE}px` : `32px 32px ${32 + PLAYER_PILL_CLEARANCE}px`),
            // The split: the page fills the right-hand glass sheet beside the song (the sheet's
            // glass is drawn by the Now Playing layer underneath; this sits above that layer).
            ...(pageInSheet ? {
              position: 'relative', zIndex: 6,
              marginLeft: `calc(50% + ${SPLIT_SHEET_MID}px)`, marginRight: SPLIT_SHEET_EDGE, marginBottom: SPLIT_SHEET_EDGE,
              marginTop: sheetLibrary ? 0 : SPLIT_SHEET_TOP,
              borderRadius: sheetLibrary ? `0 0 ${SPLIT_SHEET_RADIUS}px ${SPLIT_SHEET_RADIUS}px` : SPLIT_SHEET_RADIUS,
              padding: sheetLibrary ? '0 20px' : 0,
            } : null),
            overflowY: 'auto',
            // Reserve the scrollbar gutter on Library so the header above (which
            // is outside this scroller) can compensate with a fixed 6px rather
            // than a width that changes with the library's length.
            scrollbarGutter: showLibrary ? 'stable' : undefined,
            // Hidden the instant Now Playing opens, no delay: unlike the old slide-up (whose
            // panel hadn't physically reached this area yet at t=0, so hiding instantly left a
            // blank gap), the fade+scale panel's full footprint already covers this area from
            // frame 1, just at low opacity - so there's no gap to avoid. Keeping Library
            // rendered any longer than this just lets it bleed through the panel's translucent
            // tint for the rest of the fade, with nothing gained.
            visibility: isNowPlayingOpen && !pageInSheet ? 'hidden' : 'visible',
            pointerEvents: splitPageLeaving ? 'none' : undefined,
          }}
        >

          {showLibrary && (
            <div style={{ height: '100%' }}>
              {library.length === 0 ? (
                // Truly empty library: no bar at all. There's nothing to count
                // or sort, so a full-bleed empty state reads as deliberate.
                // paddingTop, not marginTop: a margin here collapses through
                // this height:100% parent and pushes it 100px down, which made
                // the empty Library scroll by exactly that much.
                <div style={{ color: 'var(--text-secondary)', textAlign: 'center', paddingTop: 100 }}>
                  <FolderOpen size={48} style={{ opacity: 0.5, marginBottom: 16, margin: '0 auto' }} />
                  <p style={{ marginBottom: 16, fontSize: 16 }}>Drag and drop files here, or click <b>+</b> at the top right to start listening.</p>
                </div>
              ) : (
                // A search that matches nothing keeps the bar (and so the count
                // and sort controls) — TrackList renders emptyState in place of
                // its rows rather than App swapping the whole tracklist out.
                <TrackList
                  tracks={visibleTracks}
                  emptyState={
                    <div className="list-search-empty" data-list-search-empty>
                      No songs match “<b>{searchQuery.trim()}</b>”
                      <div><button className="clickable" onClick={clearSearch}>Clear search</button></div>
                    </div>
                  }
                  highlight={searchWordList.length ? searchWordList : null}
                  currentTrack={currentTrack}
                  isPlaying={isPlaying}
                  density={density}
                  selection={librarySelection}
                  sort={librarySortApi.sort}
                  playTrack={libraryPlayTrack}
                  togglePlay={togglePlay}
                  onShowMenu={openTrackMenu}
                  onRemoveTracks={removeTracks}
                  canDrag={librarySortApi.isManual && searchQuery.trim().length === 0 && library.length > 1 && library.length <= 5000}
                  onDragEnd={handleDragEnd}
                  scrollElRef={scrollContainerRef}
                  virtualizerRef={rowVirtualizerRef}
                  showAlbum={false}
                  extraColumns={visibleLibraryExtraColumns}
                  bottomPadding={isNarrowLayout ? NARROW_PILL_CLEARANCE : sheetLibrary ? 24 : PLAYER_PILL_CLEARANCE}
                />
              )}
            </div>
          )}

          {/* HomeView: always mounted so useMemo caches survive view switches.
              Toggled with display:none — zero layout cost when hidden, instant
              to show again since no re-mount or re-computation is needed. */}
          <div style={{ display: view === 'home' && !homeDetailItem ? 'block' : 'none' }}>
            <HomeView
              library={presentLibrary}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              playTrack={homePlayTrack}
              playAllTracks={playAllTracks}
              onOpenDetail={openHomeDetail}
              isActive={view === 'home' && !homeDetailItem}
            />
          </div>
          {view === 'home' && homeDetailItem && (
            <HomeDetailView
              item={homeDetailItem}
              library={library}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              playTrack={detailPlayTrack}
              togglePlay={togglePlay}
              playAllTracks={detailPlayAllTracks}
              onShowMenu={openTrackMenu}
              onRemoveTracks={removeTracks}
              density={density}
              onDensityChange={setDensity}
              selectionRegistryRef={activeSelectionRef}
              savedScrollTop={homeDetailScrollsRef.current[`${homeDetailItem.type}:${homeDetailItem.key}`] ?? 0}
              onScrollChange={(pos) => { homeDetailScrollsRef.current[`${homeDetailItem.type}:${homeDetailItem.key}`] = pos; }}
              bottomClearance={isNarrowLayout ? NARROW_PILL_CLEARANCE : PLAYER_PILL_CLEARANCE}
              search={{
                open: searchOpen, query: searchQuery, words: searchWordList, inputRef: searchInputRef,
                onOpen: () => openSearch(), onQueryChange: setSearchQuery, onClear: clearSearch, onClose: closeSearch,
              }}
            />
          )}

        </div>

      {/* Now Playing: always mounted, fades + scales in over the current page / back out.
            The outer wrapper owns position/pointer-events/no-drag and never itself carries
            a `transform` - Electron's native -webkit-app-region drag-region mask doesn't
            track a no-drag carve-out correctly when it's declared on the same element that
            also has an animated `transform` (confirmed: real OS mouse events stopped
            reaching the renderer entirely over the chevron while paused, which only
            playback's frequent repaints happened to mask). The fade/scale transform lives on
            the inner child instead, which carries no app-region opt-out of its own.
            Deliberately NOT a slide-up: a translating panel covers different screen rows at
            different times, so the still-visible Library underneath would always be exposed
            to the panel's translucent blur for *some* window during the motion no matter how
            its opacity/blur was tuned (tried several rounds of this - every fix just moved the
            bleed-through artifact around). A uniform opacity/scale fade covers its whole area
            at the same rate everywhere, so there's no moving wipe-line and nothing to bleed
            through position-dependently - the panel's own translucency genuinely doesn't matter
            here since the whole thing (panel + content) fades as one unit. */}
        <div
          data-np-layer={isNowPlayingOpen ? (npSplit ? 'split' : 'open') : 'closed'}
          style={{
            position: 'absolute', top: 0, left: 0,
            // Full height in both modes: both pills (PlayerPill.jsx full-width,
            // PlayerPillNarrow.jsx narrow) are position:fixed overlays that
            // float above this area entirely on their own — their z-index (6)
            // over this overlay's (5) is what keeps them on top, not this box
            // stopping short of the bottom edge the way it had to back when
            // the full-width pill was still a real docked panel. This matters
            // even while NP is open: PlayerPillNarrow specifically stays
            // visible over the Lyrics tab (its own shouldShow folds in
            // isLyricsOpen), floating above this same box.
            bottom: 0,
            // The whole card in every song view, the split included: its lit glass is ONE stage
            // behind both halves (the page beside the song is lifted above it, into the sheet).
            right: 0,
            pointerEvents: isNowPlayingOpen ? 'auto' : 'none',
            zIndex: 5,
            clipPath: 'inset(0 0 0 0 round 0 0 16px 16px)',
          }}
        >
          <div
            style={{
              position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
              // The stage only fades; the song rises out of the floating player (the wrapper
              // inside the no-drag box below carries that transform).
              opacity: isNowPlayingOpen ? 1 : 0,
              transition: 'opacity 0.32s cubic-bezier(0.32, 0.72, 0, 1)',
              willChange: 'opacity',
            }}
          >
            {/* Liquid colour: the cover's own colours flowing (LiquidCover.jsx, shared with the
                mini player). Opaque, darkened for the white text, so no glass veil under it. It
                draws only while Now Playing is open (this layer stays mounted) and the music
                plays. Chill mode's photo brings its own light, so it isn't mounted under it. */}
            {!chillActive && <LiquidCover src={currentTrack?.thumb} isPlaying={isPlaying} active={isNowPlayingOpen && !isMiniLayout} />}
            {/* The interactive content starts BELOW the title strip and is the only
                no-drag part: the glass/lights above sit under the strip, which must
                stay draggable (a no-drag block over it, as the whole overlay used to
                be once the card reached the window's top, made the window immovable).
                Absolute children below are positioned from this box, not the card. */}
            <div style={{ position: 'absolute', top: TITLE_STRIP_HEIGHT, left: 0, right: 0, bottom: 0, WebkitAppRegion: 'no-drag' }}>
            {/* The song rises out of the floating player and sinks back into it. Its own box:
                an animated transform must not sit on the element that declares no-drag. */}
            <div data-np-rise style={{
              position: 'absolute', inset: 0,
              transform: isNowPlayingOpen ? 'none' : 'translateY(36px) scale(0.95)',
              transformOrigin: '50% 100%',
              transition: 'transform 0.55s cubic-bezier(0.32, 0.72, 0, 1)',
            }}>
            {isNarrowLayout ? (
              <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', height: '100%', padding: '16px 20px 24px', boxSizing: 'border-box' }}>
                {/* No top bar of its own: back, Lyrics (which switches this view to the lyrics) and the track
                    menu are all in the title strip / transport row. */}
                {!currentTrack ? (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--chrome-text-dim)', textAlign: 'center' }}>
                    <Music size={48} style={{ opacity: 0.5, marginBottom: 16 }} />
                    <p>Play a track to see it here.</p>
                  </div>
                ) : (isLyricsOpen && currentTrack.lyrics) ? (
                  /* Lyrics tab — same content as the desktop side panel, full width.
                     Gated on currentTrack.lyrics too (not just isLyricsOpen) so a
                     track change to one with no lyrics falls back to the Song tab
                     automatically, matching the now-hidden tab label above.
                     PlayerPillNarrow (rendered once, below, as a position:fixed
                     sibling of this whole overlay) stays visible here — its own
                     shouldShow folds in isLyricsOpen specifically so there's still
                     a way to see/control playback while reading lyrics, instead of
                     hiding the way it does on the Song tab (which has its own
                     embedded transport controls already). Extra bottom padding on
                     this scroll container keeps the last lines of a long lyric from
                     sitting underneath that floating pill. */
                  <div style={{ flex: 1, minHeight: 0, position: 'relative', display: 'flex', flexDirection: 'column' }}>
                  {/* the reading spotlight, centred (LyricsSpotlight.jsx); `np-narrow-lyrics` is
                      the scroller (the auto-hiding scrollbar and the smoke suite find it by it) */}
                  <LyricsSpotlight narrow text={currentTrack.lyrics} rtl={lyricsIsRTL} scrollRef={lyricsScrollRef}
                    scrollClassName="np-narrow-lyrics" scrollStyle={{ scrollbarGutter: 'stable both-edges' }} />
                  </div>
                ) : (
                  /* Song tab */
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                    {/* "Playing from" breadcrumb — centered, above the artwork.
                        Only takes flex-column space when there's actually a
                        labeled source (Play All/Shuffle from a detail page or a
                        Home card; plain single-track play or Quick Picks leave
                        queueSource null, so this renders nothing and the
                        artwork row below gets the full flex:1 space back). Safe
                        to size this way — unlike the title block below the
                        artwork, this sits *above* it, so the artwork's own
                        drop-shadow (which paints downward onto later siblings)
                        can never bleed onto it the way it once did below. */}
                    {queueSource?.label && (
                      <div style={{ textAlign: 'center', flexShrink: 0, marginBottom: 8, fontSize: 11, color: 'rgba(255,255,255,0.45)' }}>
                        Playing from "{queueSource.item ? (
                          <span className="player-meta-link" onClick={(e) => { e.stopPropagation(); jumpToQueueSource(); }}>{queueSource.label}</span>
                        ) : queueSource.label}"
                      </div>
                    )}
                    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 0 }}>
                      {/* Shrinks to fit whatever space this flex:1/minHeight:0
                          row actually has left (both width AND height), rather
                          than a flat vh fraction of the whole window — the
                          latter doesn't know about the top bar/title/volume/
                          seek/transport rows sharing this same column, and
                          overflows into the title on short windows. */}
                      <div style={{ position: 'relative', width: '100%', maxWidth: 420, maxHeight: '100%', aspectRatio: '1 / 1' }}>
                        <ColourLayers rgb={artworkRgb} fadeMs={GLOW_FADE_MS} layerStyle={({ r, g, b }) => ({ position: 'absolute', inset: '-30%', borderRadius: '50%', filter: 'blur(60px)', background: `rgba(${r}, ${g}, ${b}, 0.5)`, zIndex: 0 })} />
                        <div style={{ position: 'relative', zIndex: 1, width: '100%', height: '100%', borderRadius: 20, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.15)', boxShadow: '0 24px 60px rgba(0,0,0,0.6)' }}>
                          {npCover?.src ? (
                            <ArtCrossfade trackKey={npCover.key} src={npCover.src} sharp={npCover.sharp} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                          ) : (
                            <div style={{ width: '100%', height: '100%', background: 'var(--glass-active)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <Music size={64} color="var(--text-secondary)" />
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* position/zIndex are load-bearing, not decoration: the artwork
                        card above is zIndex: 1 with a 24px-downward, 60px-blur black
                        drop shadow. At the minimum window height the artwork fills its
                        row and this block sits flush against its bottom edge, so
                        without a higher z-index that shadow paints OVER the text and
                        turns white into ~186/255 gray. It's invisible to
                        elementFromPoint (box-shadows aren't hit-testable) and to
                        getComputedStyle (the color really is white) — only a pixel
                        capture shows it. See docs/ARCHITECTURE.md, "Now Playing glass
                        backdrop". Colors come from the shared --chrome-text vars in index.css. */}
                    <div style={{ textAlign: 'center', flexShrink: 0, marginBottom: 12, position: 'relative', zIndex: 2 }}>
                      <div style={{ fontSize: 22, fontWeight: 800, marginBottom: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--chrome-text)' }}>{currentTrack.title}</div>
                      <div style={{ fontSize: 15, color: 'var(--chrome-text-dim)' }}>
                        {playerArtistTokens.map((token, i) => (
                          <span key={`${i}:${token}`}>
                            {i > 0 && ' & '}
                            <span className="player-meta-link" onClick={(e) => { e.stopPropagation(); setHomeDetailOrigin(view); setView('home'); setHomeDetailItem({ type: 'artist', key: token }); }}>{token}</span>
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Seek bar — same input/handlers as the desktop panel's top
                        bar; no dedicated skip +/-10s buttons since Sonus has no
                        such control today (only the global ArrowLeft/Right ±5s
                        shortcut, which keeps working unchanged). */}
                    <div style={{ flexShrink: 0, marginBottom: 8 }}>
                      <input
                        type="range" min="0" max={duration || 100}
                        value={isSeeking ? seekValue : currentTime}
                        onChange={handleSeekChange}
                        onMouseDown={handleSeekMouseDown}
                        onMouseUp={handleSeekMouseUp}
                        onTouchStart={handleSeekMouseDown}
                        onTouchEnd={handleSeekMouseUp}
                        className="clickable top-progress-bar top-progress-bar--hovered top-progress-bar--narrow wow-slider"
                        style={{ '--progress': `${duration ? ((isSeeking ? seekValue : currentTime) / duration) * 100 : 0}%` }}
                      />
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--chrome-text-dim)', fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>
                        <span>{formatTime(isSeeking ? seekValue : currentTime)}</span>
                        <span>{formatTime(duration)}</span>
                      </div>
                    </div>

                    {/* Transport — reuses the same handlers/state as the desktop
                        player panel via renderTransportControls (see above). */}
                    <div style={{ flexShrink: 0 }}>
                      {renderTransportControls({ playSize: 58, playIconSize: 24, playMargin: 21, controlSize: 26, secondarySize: 22, withMenu: true })}
                    </div>
                  </div>
                )}
              </div>
            ) : chillActive ? null : (
            <>
            {/* The back button and the track menu (3-dot) / Chill buttons live in
                the title strip now (see the nav block near the top). */}
            {/* Lyrics and the Library are in Now Playing's own pill at the top right (NowPlayingPill). */}
            {/* "Playing from" breadcrumb — its own centered row below the
                back-button/lyrics-icon row, above the artwork, same spot as
                the narrow Song tab's. The space for it is reserved
                unconditionally (paddingTop below is a fixed 80, not
                conditional on queueSource) rather than only-when-present:
                this row's siblings are absolutely positioned, not normal
                flow, so a conditional paddingTop would shift them every time
                a breadcrumb appears/disappears — a fixed extra ~24px of top
                margin on a full-width window is the cheaper cost. The
                artwork column below doesn't need any matching adjustment
                here (unlike when this comment was first written) — it's
                flex:1 now, not a hand-computed height budget, so it just
                fills whatever's left under whatever paddingTop turns out to
                be, automatically. */}
            {queueSource?.label && (
              <div style={{ position: 'absolute', top: 50, left: npLook.half ? '25%' : '50%', transform: 'translateX(-50%)', transition: npSettled ? 'left 0.5s cubic-bezier(0.32, 0.72, 0, 1)' : 'none', zIndex: 2, fontSize: 12, color: 'rgba(255,255,255,0.45)', whiteSpace: 'nowrap' }}>
                Playing from "{queueSource.item ? (
                  <span className="player-meta-link" onClick={(e) => { e.stopPropagation(); jumpToQueueSource(); }}>{queueSource.label}</span>
                ) : queueSource.label}"
              </div>
            )}
            <div style={{
              position: 'relative', display: 'flex',
              flexDirection: 'row',
              alignItems: 'stretch',
              height: '100%',
              paddingTop: 80,
              paddingBottom: 24,
              WebkitFontSmoothing: 'antialiased', MozOsxFontSmoothing: 'grayscale',
            }}>
              {!currentTrack ? (
                 <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--chrome-text-dim)', textAlign: 'center' }}>
                      <Music size={48} style={{ opacity: 0.5, marginBottom: 16, margin: '0 auto' }} />
                      <p>Play a track to see it here.</p>
                 </div>
              ) : (
                <>
                  {/* Left column: artwork + text. Artwork is flex:1 (fills
                      whatever height the controls block below doesn't need)
                      rather than a hand-computed calc(80vh - Npx) budget —
                      self-adjusting, so it never needs re-tuning again when
                      something below it changes size, unlike the previous
                      approach (which needed a new constant three times:
                      breadcrumb, then the transport row, then bigger sizes
                      for this pass). */}
                  <div style={{
                    position: 'relative',
                    display: 'flex', flexDirection: 'column',
                    alignItems: 'center',
                    // The left half beside the lyrics or a page (both: the sheet), centred alone.
                    // Its width is the ONLY thing that moves the song, and only while Now Playing
                    // stays open (npSettled): no sideways slide as it rises or sinks.
                    width: npLook.half ? '50%' : '100%',
                    height: '100%',
                    transition: npSettled ? 'width 0.5s cubic-bezier(0.32, 0.72, 0, 1)' : 'none',
                    flexShrink: 0,
                    minWidth: 0,
                  }}>
                    {/* Artwork area — flex:1 fills the space the controls
                        block below doesn't take, and centers the actual
                        square artwork card within it. Sizing the square uses
                        CSS container queries (container-type: size on this
                        wrapper, `min(100cqw, 100cqh)` on the artwork below) —
                        NOT `width:100%; maxHeight:100%; aspectRatio:1/1`,
                        which looks like the obvious approach but is wrong:
                        confirmed live it renders a non-square rectangle,
                        because `width:100%` is a definite value and CSS only
                        recomputes width from a clamped height via
                        aspect-ratio when width was `auto` to begin with — an
                        explicit 100% never gets revisited once maxHeight
                        clips the height, so you get "capped height, uncapped
                        width" instead of a shrunk square. Container query
                        units don't have that problem: cqw/cqh are literally
                        1% of this container's own width/height, so
                        `min(100cqw, 100cqh)` is exactly "whichever of my
                        container's own width or height is smaller," applied
                        equally to both dimensions of the square. maxWidth is
                        a taste ceiling (don't let it get cartoonishly large
                        on an ultrawide monitor), not a layout requirement. */}
                    {/* 72px each side (was 32): room for the side buttons beside the cover, which sit
                        16px off its right edge whatever limits the cover's size. */}
                    <div style={{ position: 'relative', flex: 1, minHeight: 0, minWidth: 0, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 72px', containerType: 'size' }}>
                      {/* Artwork wrapper. NOT keyed by track any more: remounting it removed the old cover at
                          once and faded the new one in from nothing (a blank artwork area on every skip);
                          ArtCrossfade crossfades the covers inside it instead. */}
                      <div
                        className={cx('np-artwork np-artwork--steady', { 'np-artwork-paused': !isPlaying })}
                        style={{ position: 'relative', width: 'min(100cqw, 100cqh, 820px)', aspectRatio: '1 / 1' }}
                      >
                        {/* Ambient colour glow radiating from behind the artwork, and the card's coloured
                            shadow: both crossfade with the colour (ColourLayers) rather than repainting. */}
                        <ColourLayers rgb={artworkRgb} fadeMs={GLOW_FADE_MS} layerStyle={({ r, g, b }) => ({ position: 'absolute', inset: '-35%', borderRadius: '50%', filter: 'blur(70px)', background: `rgba(${r}, ${g}, ${b}, 0.5)`, zIndex: 0 })} />
                        <ColourLayers rgb={artworkRgb} fadeMs={GLOW_FADE_MS} layerStyle={({ r, g, b }) => ({ position: 'absolute', inset: 0, borderRadius: 24, boxShadow: `0 32px 80px rgba(${r}, ${g}, ${b}, 0.5)`, zIndex: 0 })} />
                        {/* Artwork card */}
                        <div style={{
                          position: 'relative', zIndex: 1, width: '100%', height: '100%',
                          borderRadius: 24, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.15)',
                          boxShadow: artworkRgb
                            ? '0 8px 32px rgba(0,0,0,0.8), 0 2px 8px rgba(0,0,0,0.5)'
                            : '0 32px 80px rgba(0,0,0,0.6), 0 8px 32px rgba(0,0,0,0.8)',
                        }}>
                          {npCover?.src ? (
                            <ArtCrossfade trackKey={npCover.key} src={npCover.src} sharp={npCover.sharp} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                          ) : (
                            <div style={{ width: '100%', height: '100%', background: 'var(--glass-active)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <Music style={{ width: '30%', height: '30%' }} color="var(--text-secondary)" />
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Full-width Now Playing's own built-in controls — title/
                        artist, seek bar, transport row — matching narrow's Song
                        tab, just bigger and reusing full-width's own
                        mouse-hover seek interaction (isSeekHovered/hoverTime,
                        already shared App.jsx state — the same one the pill
                        used before it hides here) instead of narrow's
                        always-on touch styling. flexShrink: 0 and anchored at
                        the bottom of the column (the artwork area above takes
                        all the flexible space, so this just naturally sits at
                        the end) — deliberately NOT part of the same centered
                        group as the artwork; that was the whole point of this
                        pass, the two used to be centered together as one
                        block instead of the artwork filling available space
                        with controls docked below it. Its own width is capped
                        independently of the artwork's (up to 820px) — matching
                        the artwork's clamp exactly would make the seek bar/
                        title stretch absurdly wide on a big screen, the same
                        reason narrow caps its own block at 420 despite having
                        a much bigger screen than 420px to work with. Replaces
                        relying on the floating pill entirely — the pill hides
                        while Now Playing is open (PlayerPill.jsx), so this is
                        the only transport surface here now. */}
                    <div style={{ width: 'min(100%, 640px)', flexShrink: 0, marginTop: 32, boxSizing: 'border-box',
                      // beside the sheet, clear of the window's edge and of the sheet
                      padding: npLook.half ? '0 40px 8px' : '0 0 8px', transition: npSettled ? 'padding 0.5s cubic-bezier(0.32, 0.72, 0, 1)' : 'none' }}>
                      <div style={{ textAlign: 'center', marginBottom: 22, position: 'relative', zIndex: 2 }}>
                        <div style={{ fontSize: 32, fontWeight: 800, marginBottom: 6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--chrome-text)' }}>{currentTrack.title}</div>
                        <div style={{ fontSize: 18, color: 'var(--chrome-text-dim)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {playerArtistTokens.map((token, i) => (
                            <span key={`${i}:${token}`}>
                              {i > 0 && ' & '}
                              <span className="player-meta-link" onClick={(e) => { e.stopPropagation(); setHomeDetailOrigin(view); setView('home'); setHomeDetailItem({ type: 'artist', key: token }); }}>{token}</span>
                            </span>
                          ))}
                        </div>
                      </div>

                      <div
                        style={{ position: 'relative', height: 20, marginBottom: 26 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!duration) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                          const time = pct * duration;
                          setCurrentTime(time);
                          if (audioRef.current) audioRef.current.currentTime = time;
                        }}
                        onMouseMove={(e) => {
                          if (!duration) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                          setHoverTime(pct * duration);
                        }}
                        onMouseEnter={() => setIsSeekHovered(true)}
                        onMouseLeave={() => { setIsSeekHovered(false); setHoverTime(null); }}
                      >
                        <input
                          type="range" min="0" max={duration || 100}
                          value={isSeeking ? seekValue : currentTime}
                          onChange={handleSeekChange}
                          onMouseDown={handleSeekMouseDown}
                          onMouseUp={handleSeekMouseUp}
                          onTouchStart={handleSeekMouseDown}
                          onTouchEnd={handleSeekMouseUp}
                          onClick={(e) => e.stopPropagation()}
                          className={cx('clickable top-progress-bar wow-slider', { 'top-progress-bar--hovered': isSeekHovered || isSeeking })}
                          style={{ position: 'absolute', top: 9, left: 0, right: 0, '--progress': `${duration ? ((isSeeking ? seekValue : currentTime) / duration) * 100 : 0}%` }}
                        />
                        {(isSeeking || (isSeekHovered && hoverTime !== null)) && duration > 0 && (
                          <div style={{
                            position: 'absolute', bottom: '100%', marginBottom: 6,
                            left: `${(isSeeking ? seekValue : hoverTime) / (duration || 1) * 100}%`, transform: 'translateX(-50%)',
                            background: 'rgba(0,0,0,0.75)', color: '#fff', fontSize: 11, fontWeight: 500,
                            padding: '2px 6px', borderRadius: 4, pointerEvents: 'none', whiteSpace: 'nowrap',
                          }}>
                            {formatTime(isSeeking ? seekValue : hoverTime)}
                          </div>
                        )}
                        <div style={{ position: 'absolute', top: 15, left: 0, right: 0, display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--chrome-text-dim)', fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}>
                          <span>{formatTime(isSeeking ? seekValue : currentTime)}</span>
                          <span>{formatTime(duration)}</span>
                        </div>
                      </div>

                      {renderTransportControls({ playSize: 72, playIconSize: 30, playMargin: 40, controlSize: 36, secondarySize: 28, withMenu: true })}
                    </div>
                  </div>
                </>
              )}
            </div>
            </>
            )}
            </div>
            </div>
            {/* The sheet: the right half's glass, on the same stage as the song. It holds the
                lyrics, and in the split the page beside the song sits on it (lifted above this
                layer, see the .scrollable). Lyrics <-> page only crossfades inside it; its frame
                never moves between them, nor does the song. Hidden it waits just to the right. */}
            {!isNarrowLayout && !chillActive && currentTrack && (
              <div data-np-sheet={npLook.half ? 'shown' : 'hidden'} style={{
                position: 'absolute', top: TITLE_STRIP_HEIGHT + SPLIT_SHEET_TOP, bottom: SPLIT_SHEET_EDGE, right: SPLIT_SHEET_EDGE, left: `calc(50% + ${SPLIT_SHEET_MID}px)`,
                borderRadius: SPLIT_SHEET_RADIUS, overflow: 'hidden', WebkitAppRegion: 'no-drag',
                // No backdrop-filter: the lights behind are already a blur, so a tinted pane
                // reads as glass without a second half-window blur to repaint.
                background: 'linear-gradient(180deg, rgba(255,255,255,0.1), rgba(255,255,255,0.04))',
                boxShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.22), inset 0 1px 0 rgba(255,255,255,0.16), 0 24px 60px rgba(0,0,0,0.22)',
                opacity: npLook.half ? 1 : 0,
                transform: npLook.half ? 'none' : 'translateX(40px)',
                transition: npSettled ? 'opacity 0.4s ease, transform 0.55s cubic-bezier(0.32, 0.72, 0, 1)' : 'none',
                pointerEvents: isNowPlayingOpen && npLook.half ? 'auto' : 'none',
              }}>
                <div data-np-lyrics={npLook.lyrics ? 'shown' : 'hidden'} style={{
                  position: 'absolute', inset: 0,
                  opacity: npLook.lyrics ? 1 : 0,
                  transform: npLook.lyrics ? 'none' : 'translateY(8px)',
                  transition: npSettled ? `opacity ${npLook.lyrics ? '0.3s ease-out' : '0.22s ease-in'}, transform 0.45s cubic-bezier(0.32, 0.72, 0, 1)` : 'none',
                  pointerEvents: npLook.lyrics ? 'auto' : 'none',
                }}>
                  {currentTrack.lyrics ? (
                    <LyricsSpotlight text={currentTrack.lyrics} rtl={lyricsIsRTL} scrollRef={lyricsScrollRef} />
                  ) : (
                    <div ref={lyricsScrollRef} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--chrome-text-dim)', fontSize: 14, fontStyle: 'italic' }}>No lyrics for this track.</div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

      </div>

      {/* ORDER MATTERS (see the drag-region rule): the title strip comes AFTER the
          glass card on purpose. A detail page puts a `drag` band across the top of
          the card so the strip stays a window-drag area over the hero photo; Electron
          unions a LATER drag region over earlier no-drag ones, so these no-drag pills
          must come later than that band to carve their own area back out. Chill mode's
          own `.chill-drag-strip` is rendered before all of this, as it always was. */}
      {/* Title-bar navigation, two glass pills (the traffic lights own the far left):
            - one centred pill: [back arrow, only where there is somewhere to go back to
              (Now Playing, a detail page)] | Home | Library | Chill | + Add. (Search is the
              Library's own field, in its column header; ⌘F opens it from anywhere.) Chill is a
              tab, lit in Chill mode, only at full width with a song;
            - nothing at the right, except in Chill mode, which shows its own Change-scene and Exit
              buttons there (Lyrics and the Library are the side buttons beside Now Playing's cover). The track's 3-dot menu is the LAST button of each player
              (pill, Now Playing, Chill bar, mini player), not in the strip.
          Everything that comes and goes here is a <Bubble> (Bubble.jsx): it springs in and out
          like a glass bubble. At narrow widths the tabs are icon-only so everything shares ~380px. */}
      <div className={`nav-pill${chillChromeClass}`} {...chillChromeProps} style={{ position: 'fixed', top: 5, left: '50%', transform: 'translateX(-50%)', zIndex: 51, WebkitAppRegion: 'no-drag', opacity: isMiniLayout ? 0 : undefined }}>
        <Bubble show={navBackVisible} variant="slot" width={35}>
          <button
            className="clickable nav-tool-btn nav-back-btn"
            title={`Back to ${navBackLabel}`}
            aria-label={`Back to ${navBackLabel}`}
            onClick={navGoBack}
          >
            <ChevronLeft size={17} />
          </button>
          <span className="nav-pill-divider" aria-hidden="true" />
        </Bubble>
        <button
          className={cx('clickable nav-pill-btn', { active: view === 'home', 'icon-only': isNarrowLayout })}
          title="Home"
          aria-label="Home"
          onClick={() => setView('home')}
        >
          <Home size={15} />
          {!isNarrowLayout && <span>Home</span>}
        </button>
        {/* Now Playing: after Home, before Library (the split's order: the song left, the Library
            right). A tab like the others (with a song; an icon at narrow widths), lit
            while the song is open (Chill included); with the Library it is a toggle (onNavNowPlaying).
            A fixed width, so its bubble slot springs to exactly its size. */}
        <Bubble show={navNowPlayingVisible} variant="slot" width={isNarrowLayout ? NAV_NP_TAB_WIDTH_NARROW : NAV_NP_TAB_WIDTH}>
          <button
            className={cx('clickable nav-pill-btn nav-np-tab', { active: isNowPlayingOpen, 'nav-joined-start': navJoined, 'icon-only': isNarrowLayout })}
            title="Now Playing"
            aria-label="Now Playing"
            aria-current={isNowPlayingOpen ? 'page' : undefined}
            style={{ width: isNarrowLayout ? NAV_NP_TAB_WIDTH_NARROW : NAV_NP_TAB_WIDTH }}
            onClick={onNavNowPlaying}
          >
            <Disc3 size={15} />
            {!isNarrowLayout && <span>Now Playing</span>}
          </button>
        </Bubble>
        <button
          className={cx('clickable nav-pill-btn nav-library-tab', { active: navLibraryLit, 'nav-joined-end': navJoined, 'icon-only': isNarrowLayout })}
          title="Library"
          aria-label="Library"
          aria-current={navLibraryLit ? 'page' : undefined}
          onClick={onNavLibrary}
        >
          <ListMusic size={15} />
          {!isNarrowLayout && <span>Library</span>}
        </button>
        <span className="nav-pill-divider" aria-hidden="true" />
        <button
          className="clickable nav-tool-btn nav-add-btn"
          title="Add music"
          aria-label="Add music"
          onClick={handleAddFiles}
        >
          <Plus size={16} />
        </button>
      </div>
      {/* Now Playing's own pill at the top right: Lyrics | Library, then Chill (see npPillVisible) */}
      <NowPlayingPill
        show={npPillVisible}
        lyrics={{ visible: sideLyricsVisible, on: isLyricsOpen && !npSplit, onClick: toggleSideLyrics }}
        onChill={enterChill}
        chillTitle={isNarrowLayout ? 'Chill mode (fills the screen)' : 'Chill mode'}
      />
      {/* Chill mode only: change scene / leave it. They take the right pill's
          place so they fade and return with the rest of the strip (Escape
          works too). */}
      <Bubble
        show={chillActive}
        variant="float"
        as="button"
        className={`clickable nav-round-btn chill-scene-btn${chillChromeClass}`}
        title="Change scene"
        aria-label="Change scene"
        data-loading={chillSceneLoading ? 'true' : undefined}
        aria-busy={chillSceneLoading || undefined}
        {...chillChromeProps}
        onClick={() => setChillPickerOpen(v => !v)}
        style={{ position: 'fixed', top: 5, right: 56, zIndex: 51, WebkitAppRegion: 'no-drag' }}
      >
        <Images size={15} />
      </Bubble>
      {chillActive && chillPickerOpen && (
        <ChillScenePicker scenes={CHILL_SCENES} activeId={chillSceneId} onSelect={chooseChillScene} onClose={() => setChillPickerOpen(false)} />
      )}
      <Bubble
        show={chillActive}
        variant="float"
        as="button"
        className={`clickable nav-round-btn chill-exit-btn${chillChromeClass}`}
        title="Exit chill mode (Esc)"
        aria-label="Exit chill mode"
        {...chillChromeProps}
        onClick={() => setIsChillMode(false)}
        style={{ position: 'fixed', top: 5, right: 16, zIndex: 51, WebkitAppRegion: 'no-drag' }}
      >
        <Minimize2 size={15} />
      </Bubble>

      {/* Full-width Now Playing pill — a floating capsule, not part of the
          content card's own flex layout (position:fixed, rendered as its
          sibling below) so it can float above Library/Home/HomeDetailView's
          scrolled content and above Now Playing itself. See
          docs/ARCHITECTURE.md's "Player pill" section. */}
      {!isNarrowLayout && !isMiniLayout && (
        <PlayerPill
          currentTrack={currentTrack}
          isNowPlayingOpen={isNowPlayingOpen}
          currentTime={currentTime}
          duration={duration}
          isSeeking={isSeeking}
          seekValue={seekValue}
          isSeekHovered={isSeekHovered}
          hoverTime={hoverTime}
          playerArtistTokens={playerArtistTokens}
          playerTitleWrapRef={playerTitleWrapRef}
          playerSubtitleWrapRef={playerSubtitleWrapRef}
          playerTitleDist={playerTitleDist}
          playerSubtitleDist={playerSubtitleDist}
          playerTitleDuration={playerTitleDuration}
          playerSubtitleDuration={playerSubtitleDuration}
          marqueeFadeMask={marqueeFadeMask}
          onNavigateMeta={(type, key) => { setHomeDetailOrigin(view); setView('home'); setHomeDetailItem({ type, key }); }}
          onOpenMenu={(e) => { if (trackMenu) { setTrackMenu(null); return; } setTrackMenu({ filePaths: [currentTrack.filePath], anchorRect: e.currentTarget.getBoundingClientRect(), context: 'now-playing' }); }}
          onSeekChange={handleSeekChange}
          onSeekMouseDown={handleSeekMouseDown}
          onSeekMouseUp={handleSeekMouseUp}
          onSeekMouseEnter={() => setIsSeekHovered(true)}
          onSeekMouseLeave={() => { setIsSeekHovered(false); setHoverTime(null); }}
          onSeekBarClick={(time) => { setCurrentTime(time); if (audioRef.current) audioRef.current.currentTime = time; }}
          onSeekHoverMove={(time) => setHoverTime(time)}
          formatTime={formatTime}
          onExpandCollapseNP={isNowPlayingOpen ? collapseNowPlaying : openFromFloatingPlayer}
          artworkRgb={artworkRgb}
          // the same controls, at the same sizes, as Chill mode's bar (ChillScene's renderTransport)
          renderTransport={() => renderTransportControls({ playSize: 40, playIconSize: 17, playMargin: 8, controlSize: 22, secondarySize: 18 })}
        />
      )}

      {/* Narrow's own floating pill — replaces the old docked mini-player bar
          entirely (both its call sites: Library/Home, and narrow Now
          Playing's own Lyrics tab). One instance covers both, since it's a
          position:fixed sibling here rather than something rendered inline
          inside either screen's own layout — its own shouldShow (inside
          PlayerPillNarrow) folds in isLyricsOpen so it stays visible on the
          Lyrics tab and hides on the Song tab, which has its own embedded
          transport controls already. Tapping it: if Now Playing isn't open,
          open it (same as the desktop pill); if it is open, we're
          necessarily on the Lyrics tab (the only state where NP is open and
          this pill still shows), so switch back to the Song tab instead of
          re-collapsing NP entirely — this mirrors what tapping the old
          docked bar did in each of its two spots, now expressed as one
          branch instead of two separate onBarClick callbacks at two call
          sites. See docs/ARCHITECTURE.md's "Player pill" section. */}
      {isNarrowLayout && !isMiniLayout && (
        <PlayerPillNarrow
          currentTrack={currentTrack}
          isNowPlayingOpen={isNowPlayingOpen}
          isLyricsOpen={isLyricsOpen}
          isPlaying={isPlaying}
          isHoldingPlayPause={isHoldingPlayPause}
          playNext={playNext}
          onPlayPauseClick={handlePlayPauseClick}
          onPlayPausePressStart={handlePlayPausePressStart}
          onPlayPausePressEnd={handlePlayPausePressEnd}
          onTap={() => { if (isNowPlayingOpen) setIsLyricsOpen(false); else expandNowPlaying(); }}
          onOpenMenu={openCurrentTrackMenu}
          artworkRgb={artworkRgb}
        />
      )}

      {isMiniLayout && isStripPreview && (
        <div className="strip-preview" aria-hidden="true">
          <StripPlayer
            preview
            currentTrack={currentTrack}
            isPlaying={isPlaying}
            currentTime={currentTime}
            duration={duration}
            artworkRgb={artworkRgb}
            marqueeFadeMask={marqueeFadeMask}
            isShuffle={isShuffle}
            repeatMode={repeatMode}
          />
        </div>
      )}

      {isMiniLayout && !isStripPreview && (
        <MiniPlayer
          currentTrack={currentTrack}
          isPlaying={isPlaying}
          artworkRgb={artworkRgb}
          chromeVisible={miniChromeVisible}
          currentTime={currentTime}
          duration={duration}
          isSeeking={isSeeking}
          seekValue={seekValue}
          onSeekChange={handleSeekChange}
          onSeekMouseDown={handleSeekMouseDown}
          onSeekMouseUp={handleSeekMouseUp}
          formatTime={formatTime}
          marqueeFadeMask={marqueeFadeMask}
          onRestore={() => window.electronAPI?.restoreFromMini?.(normalWindowSizeRef.current)}
          // The drop-confirm modal can be open over the mini player; Escape
          // should dismiss that first, not also resize the window.
          // (and the track menu: Escape closes it first)
          restoreOnEscape={!pendingNewTracks && !trackMenu}
          onOpenMenu={(e) => { if (trackMenu) { setTrackMenu(null); return; } setTrackMenu({ filePaths: [currentTrack.filePath], anchorRect: e.currentTarget.getBoundingClientRect(), context: 'now-playing' }); }}
          renderTransport={() => renderTransportControls({ playSize: 40, playIconSize: 17, playMargin: 8, controlSize: 22, secondarySize: 18 })}
        />
      )}

      {currentTrack && (
        <audio
          ref={audioRef}
          src={window.electronAPI ? window.electronAPI.getAudioSrc(currentTrack.filePath) : ''}
          autoPlay
          onPlay={() => {
            if (suppressNextAutoplayRef.current) {
              suppressNextAutoplayRef.current = false;
              audioRef.current?.pause();
              return;
            }
            setIsPlaying(true);
          }}
          onPause={() => setIsPlaying(false)}
          onEnded={() => playNext(true)}
          onTimeUpdate={handleTimeUpdate}
          onLoadedMetadata={handleLoadedMetadata}
          onError={async () => {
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
            playNextRef.current(false);
          }}
        />
      )}

      {pendingNewTracks && (
        <AddTracksDialog
          tracks={pendingNewTracks}
          compact={isMiniLayout}
          hasCurrentTrack={!!currentTrack}
          onResolve={resolvePendingTracks}
        />
      )}

      {/* Custom dropdown — track list 3-dots and Now Playing ⋮ */}
      {toast && (
        <div style={{
          // Mini mode has no pill to clear and its controls fill the bottom, so
          // the toast drops to the top edge instead of covering them.
          position: 'fixed', ...(isMiniLayout ? { top: 10 } : { bottom: isNarrowLayout ? NARROW_PILL_CLEARANCE : PLAYER_PILL_CLEARANCE }), left: '50%', transform: 'translateX(-50%)',
          background: 'rgba(24,24,28,0.95)', backdropFilter: 'blur(20px)',
          color: 'var(--text-primary)', padding: '10px 18px', borderRadius: 10,
          fontSize: 13, fontWeight: 500, zIndex: 2000,
          border: '1px solid var(--glass-border)', boxShadow: '0 4px 24px rgba(0,0,0,0.5)',
          pointerEvents: 'none', whiteSpace: 'nowrap',
        }}>
          {toast.msg}
        </div>
      )}

      {trackMenu && (
          <div
            ref={trackMenuRef}
            className="track-dropdown"
            style={{
              position: 'fixed',
              zIndex: 1000,
              ...(trackMenu.anchorRect.top > window.innerHeight / 2
                ? { bottom: window.innerHeight - trackMenu.anchorRect.top + 4 }
                : { top: trackMenu.anchorRect.bottom + 4 }),
              ...(trackMenu.anchorRect.right > window.innerWidth / 2
                ? { right: window.innerWidth - trackMenu.anchorRect.right }
                : { left: trackMenu.anchorRect.left }),
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {trackMenu.context === 'tracklist' && (
              <div
                className="track-dropdown-item"
                onClick={() => { playTracksNext(trackMenu.filePaths); setTrackMenu(null); }}
              >
                {trackMenu.filePaths.length > 1 ? `Play ${trackMenu.filePaths.length} Tracks Next` : 'Play Next'}
              </div>
            )}
            {trackMenu.filePaths.length === 1 && (
              <>
                {trackMenu.context === 'tracklist' && <div className="track-dropdown-separator" />}
                <div
                  className={cx('track-dropdown-item', { disabled: !(library.find(t => t.filePath === trackMenu.filePaths[0]) ?? (currentTrack?.filePath === trackMenu.filePaths[0] ? currentTrack : null))?.artist })}
                  onClick={() => {
                    const fp = trackMenu.filePaths[0];
                    const track = library.find(t => t.filePath === fp) ?? (currentTrack?.filePath === fp ? currentTrack : null);
                    if (track?.artist) {
                      // Same origin-capture as Now Playing's own clickable
                      // artist/album/year links — "Start Mix" can be
                      // triggered from Library, Home or Now Playing, and the
                      // mix's own back-chevron should return there.
                      setHomeDetailOrigin(view);
                      setView('home');
                      setHomeDetailItem({ type: 'mix', key: track.filePath, label: track.title || track.artist });
                      // From the mini player the card covers everything: grow the window back first
                      // (the expand button's own restore) so the mix page is actually seen.
                      if (isMiniLayout) window.electronAPI?.restoreFromMini?.(normalWindowSizeRef.current);
                    }
                    setTrackMenu(null);
                  }}
                >
                  Start Mix
                </div>
                <div
                  className={cx('track-dropdown-item', { disabled: !['.mp3', '.flac', '.wav'].some(e => trackMenu.filePaths[0].toLowerCase().endsWith(e)) })}
                  onClick={() => {
                    const fp = trackMenu.filePaths[0];
                    const track = library.find(t => t.filePath === fp) ?? (currentTrack?.filePath === fp ? currentTrack : null);
                    if (track) window.electronAPI?.openTagEditor(track);
                    setTrackMenu(null);
                  }}
                >
                  Edit Tags…
                </div>
                <div
                  className="track-dropdown-item"
                  onClick={() => { window.electronAPI?.revealInFolder(trackMenu.filePaths[0]); setTrackMenu(null); }}
                >
                  Reveal in Finder
                </div>
                <div
                  className="track-dropdown-item"
                  onClick={() => {
                    const fp = trackMenu.filePaths[0];
                    const track = library.find(t => t.filePath === fp);
                    if (track) {
                      const fallback = fp.split('/').pop().replace(/\.[^/.]+$/, '');
                      const query = [track.artist, track.title].filter(Boolean).join(' ') || fallback;
                      window.electronAPI?.openExternalUrl(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`);
                    }
                    setTrackMenu(null);
                  }}
                >
                  Search in YouTube
                </div>
              </>
            )}
            {trackMenu.context === 'tracklist' && (
              <>
                <div className="track-dropdown-separator" />
                <div
                  className="track-dropdown-item danger"
                  onClick={() => { removeTracks(trackMenu.filePaths); setTrackMenu(null); }}
                >
                  {trackMenu.filePaths.length > 1 ? `Remove ${trackMenu.filePaths.length} tracks` : 'Remove from list'}
                </div>
              </>
            )}
          </div>
      )}
    </div>
  );
}
