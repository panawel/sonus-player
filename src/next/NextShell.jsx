// The new design (View > New Design), growing beside the old one (App.jsx) until it replaces it.
// One moving picture (stage.js) behind everything: on Now Playing it is the song's cover, and behind a
// Library page the cover melts into a dim light of its own colours. This file is the frame: which page
// shows, what it is given, the keys, the menus and the messages. Everything that plays is the player's
// (usePlayer); like any shell, this must not repeat any of it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './ui/ui.css';
import './next.css';
import { usePlayer } from '../player/playerContext.js';
import { useFavourites, isFavourite, favouritesStore } from '../player/favourites.js';
import { setsStore } from '../player/setsStore.js';
import { useTrackSelection } from '../useTrackSelection.js';
import { searchWords, trackMatchesWords } from '../librarySearch.js';
import { coverCache, coverKey } from '../coverCache.js';
import { neighbour } from '../playQueue.js';
import AddTracksDialog from '../AddTracksDialog.jsx';
import { useStage } from './useStage.js';
import { layoutKind } from './stageLayout.js';
import { useSaved, useScrolls } from './useSaved.js';
import { useTimedLyrics } from './useTimedLyrics.js';
import { SORTS, MY_ORDER, readSort, pickSort, sortSongs, moveSongs, ROWS } from './songs.js';
import { songMenu } from './songMenu.js';
import NowPlaying from './NowPlaying.jsx';
import SongsPage from './SongsPage.jsx';
import Sidebar from './Sidebar.jsx';
import { placeItems } from './places.js';
import PlayerBar, { UpNextButton } from './PlayerBar.jsx';
import UpNext from './UpNext.jsx';
import SongDrag from './SongDrag.jsx';
import Menu from './ui/Menu.jsx';
import { IconButton } from './ui/Button.jsx';
import Toast from './ui/Toast.jsx';

// From this width Up next fits beside a Library page; below it, its button opens it on Now Playing.
const UP_NEXT_BESIDE_PAGE = 1040;
const PAGES = { songs: 'Songs', favourites: 'Favourites' };
const oldSort = () => { try { return JSON.parse(localStorage.getItem('sonus.librarySort')); } catch { return null; } };

const useWindowSize = () => {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
};

// Callbacks that stay the same objects for good and always do the latest thing.
const useLatest = (handlers) => {
  const ref = useRef(handlers);
  ref.current = handlers;
  return useState(() => Object.fromEntries(Object.keys(handlers).map((k) => [k, (...a) => ref.current[k](...a)])))[0];
};

export default function NextShell() {
  const {
    shellRef, visiblePathsRef, playQueueRef, forcedNextQueueRef, libraryRef, currentTrackRef, audioRef,
    library, setLibrary, currentTrack, setCurrentTrack, isPlaying, duration, toast, isStripMode,
    isShuffle, toggleShuffle, repeatMode, toggleRepeat, volume, setVolume, toggleMute,
    startList, playTracksNext, playNext, playPrev, togglePlay,
    handleSeekChange, handleSeekMouseDown, handleSeekMouseUp, seekTo,
    visitors, addToLibrary, addTracks, removeTracks, setFavourite, sets, buildSession, switchLook,
    addToUpNext, moveInUpNext, removeFromUpNext, clearUpNext, jumpTo, playbackHistory, queueSource, showToast,
  } = usePlayer();
  const size = useWindowSize();
  const kind = layoutKind(size.w, size.h);
  const path = currentTrack?.filePath;

  // ── Where we are: 'now', or a Library page ─────────────────────────────────
  const [wanted, setWanted] = useSaved('page', (p) => (p === 'now' || PAGES[p] ? p : 'now'));
  const backRef = useRef([]);
  const lastLibraryRef = useRef(wanted === 'now' ? 'songs' : wanted);
  // No music yet, or a very short window: the song's own screen. Music but no song: the Library.
  const page = kind === 'short' || !library.length ? 'now' : wanted === 'now' && !currentTrack ? lastLibraryRef.current : wanted;
  const [query, setQuery] = useState('');
  const selectionRef = useRef(null);
  const show = (next) => {
    if (next !== 'now') lastLibraryRef.current = next;
    setWanted(next); setQuery(''); selectionRef.current?.clear();
  };
  const go = (next) => { if (next === page) return; backRef.current = [...backRef.current, page].slice(-30); show(next); };
  const back = () => {
    const last = backRef.current.pop();
    if (last) show(last); else if (page !== 'now' && currentTrack) show('now');
  };
  const pageRef = useRef(page);
  pageRef.current = page;

  // ── Beside the song: its lyrics, Up next, or nothing (its cover whole) ─────
  // Up next also stands beside a Library page, where that leaves the page enough room.
  const [beside, setBeside] = useSaved('panel', (p) => (p === 'next' || p === 'lyrics' ? p : p === undefined || p === true ? 'lyrics' : null));
  const timed = useTimedLyrics(path);
  const hasLyrics = !!currentTrack?.lyrics?.trim() || !!timed.lines;
  const panel = page === 'now' && kind !== 'short' && library.length > 0 && (beside === 'next' || (beside === 'lyrics' && hasLyrics)) ? beside : null;
  const roomBeside = size.w >= UP_NEXT_BESIDE_PAGE;
  const nextBeside = page !== 'now' && beside === 'next' && roomBeside;

  // ── The songs of this page: in order, then searched ────────────────────────
  const [sort, setSort] = useSaved('sort', (s) => readSort(s) ?? readSort(oldSort()) ?? MY_ORDER);
  const [rows, setRows] = useSaved('rows', (r) => (ROWS[r] ? r : 'large'));
  const [scrolls, saveScroll] = useScrolls();
  const sorted = useMemo(() => sortSongs(library, sort), [library, sort]);
  const favourites = useFavourites();
  const all = useMemo(() => (page === 'favourites' ? sorted.filter((t) => favourites.has(t.filePath)) : sorted), [sorted, page, favourites]);
  const words = useMemo(() => { const w = searchWords(query); return w.length ? w : null; }, [query]);
  const songs = useMemo(() => (words ? all.filter((t) => trackMatchesWords(t, words)) : all), [all, words]);
  visiblePathsRef.current = useMemo(() => sorted.map((t) => t.filePath), [sorted]); // (not the search: what plays is never cut by it)
  const selection = useTrackSelection(songs);
  selectionRef.current = selection;
  const searchRef = useRef(null);
  const followRef = useRef(null);
  const [reveal, setReveal] = useState(null);
  const showSong = (filePath) => { if (page !== 'songs') go('songs'); else setQuery(''); setReveal(filePath); };
  // The list that plays is the one on show when Play is pressed, and stays it, whatever is sorted or
  // searched later.
  const source = { label: PAGES[page === 'now' ? 'songs' : page], item: { type: 'page', key: page === 'now' ? 'songs' : page } };
  const play = (list, start) => startList(list, { start, source });
  // (moving songs by hand makes sense only in My order, with every song there)
  const canMove = sort.field === 'manual' && !words;

  // ── Adding music: the button, File > Add Music, or dropped on the window ───
  const [pending, setPending] = useState(null);
  const takeIn = (tracks) => {
    if (!tracks?.length) return;
    if (libraryRef.current.length > 0) setPending(tracks);
    else addTracks('play', tracks);
  };
  const askForFiles = async () => takeIn(await window.electronAPI?.readFiles?.());
  const onDrop = async (e) => {
    e.preventDefault();
    const paths = [...(e.dataTransfer.files || [])].map((f) => window.electronAPI?.getPathForFile(f)).filter(Boolean);
    if (paths.length) takeIn(await window.electronAPI.parseFiles(paths));
  };

  // ── The picture ────────────────────────────────────────────────────────────
  const canvasRef = useRef(null);
  const textRef = useRef(null);
  const getAudio = useCallback(() => audioRef.current, [audioRef]);
  const drawn = useStage({ canvasRef, textRef, track: currentTrack, isPlaying, active: !isStripMode, panel, page: page !== 'now', size, getAudio });
  // The covers a skip would land on, read ahead.
  useEffect(() => {
    if (!path) return undefined;
    const t = setTimeout(() => {
      const q = playQueueRef.current, live = visiblePathsRef.current;
      const near = new Set([forcedNextQueueRef.current[0], ...(q ? [neighbour(q, live, path, 1, { wrap: true }), neighbour(q, live, path, -1)] : [])].filter(Boolean));
      coverCache.prefetch(libraryRef.current.filter((s) => near.has(s.filePath) && s.thumb).map((s) => coverKey(s.filePath, s.thumb)));
    }, 1500);
    return () => clearTimeout(t);
  }, [path, visiblePathsRef, forcedNextQueueRef, libraryRef, playQueueRef]);

  // ── Menus ──────────────────────────────────────────────────────────────────
  const [menu, setMenu] = useState(null); // { at, items }
  const queueUp = (paths, first) => {
    const n = first ? playTracksNext(paths) : addToUpNext(paths);
    if (n && !(panel === 'next' || nextBeside)) showToast(n === 1 ? (first ? 'Plays next' : 'Added to Up next') : `${n.toLocaleString('en-US')} songs ${first ? 'play next' : 'added to Up next'}`);
  };
  const openSongMenu = (paths, at, inList, more) => {
    const byPath = new Map([...library, ...visitors, ...(currentTrack ? [currentTrack] : [])].map((t) => [t.filePath, t]));
    setMenu({ at, items: songMenu({
      songs: paths.map((p) => byPath.get(p)).filter(Boolean), inList, visitors, more,
      on: {
        playNext: (p) => queueUp(p, true), addToUpNext: (p) => queueUp(p, false), addToLibrary, favourite: setFavourite, remove: removeTracks, show: showSong,
        editTags: (t) => window.electronAPI?.openTagEditor(t),
        reveal: (p) => window.electronAPI?.revealInFolder(p),
        youtube: (t) => window.electronAPI?.openExternalUrl(`https://www.youtube.com/results?search_query=${encodeURIComponent([t.artist, t.title].filter(Boolean).join(' '))}`),
      },
    }) });
  };
  const openSortMenu = (at) => setMenu({ at, items: [
    ...SORTS.flatMap((s) => [{ label: `${s.label}${sort.field === s.id && sort.dir !== s.first ? ' (reversed)' : ''}`, checked: sort.field === s.id, onPick: () => setSort(pickSort(sort, s.id)) }, s.id === 'manual' && '-']),
    '-', { label: 'Small rows', checked: rows === 'small', onPick: () => setRows(rows === 'small' ? 'large' : 'small') },
  ] });
  const places = [{ items: [{ id: 'songs', label: PAGES.songs }, { id: 'favourites', label: PAGES.favourites, onDrop: (paths) => setFavourite(paths, true) }] }];

  // ── Keys and menu items that belong to the screen ──────────────────────────
  const find = () => { if (page === 'now') go(lastLibraryRef.current); setTimeout(() => { searchRef.current?.focus(); searchRef.current?.select(); }, 30); };
  const keys = useLatest({
    find,
    selectAll: () => {
      const el = document.activeElement;
      if (el?.matches?.('input:not([type=range]), textarea')) el.select();
      else if (page !== 'now') selection.selectAll();
    },
    down: (e) => {
      if (pending) { if (e.key === 'Escape') setPending(null); return; }
      if (menu) return;
      if (e.key === 'Escape') {
        if (page === 'now') return;
        if (query) setQuery(''); else if (selection.selected.size) selection.clear(); else back();
      } else if (e.metaKey && e.key === '[') { e.preventDefault(); back(); }
      // A letter typed on a page starts a search for it (the letter itself lands in the field).
      else if (page !== 'now' && e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey && !document.activeElement?.matches?.('input:not([type=range]), textarea')) searchRef.current?.focus();
    },
  });
  useEffect(() => {
    const offFind = window.electronAPI?.onFind?.(keys.find);
    const offAll = window.electronAPI?.onSelectAll?.(keys.selectAll);
    window.addEventListener('keydown', keys.down);
    return () => { offFind?.(); offAll?.(); window.removeEventListener('keydown', keys.down); };
  }, [keys]);
  // A page is ready for the arrow keys as soon as it opens.
  useEffect(() => { if (page !== 'now') document.querySelector('.nx-list')?.focus({ preventScroll: true }); }, [page]);

  shellRef.current = {
    sorted,
    visible: songs,
    source,
    selectedPaths: () => selection.selectedPathsRef.current,
    revealTrack: (p) => followRef.current?.(p),
    onTracksRemoved: selection.prune,
    onOpened: () => { if (page !== 'now') go('now'); },
    menu: { 'add-music': askForFiles, 'go-to-current': () => { const p = currentTrackRef.current?.filePath; if (p) showSong(p); } },
  };

  // Test hooks, like App.jsx's: only when the page is loaded with ?test=1.
  const test = useLatest({ show, act: (name, ...args) => ({ addToUpNext, moveInUpNext, removeFromUpNext, clearUpNext, jumpTo, playNext: playTracksNext, heart: setFavourite, makeSet: sets.make, addToSet: sets.add, moveInSet: sets.move, removeFromSet: sets.remove, deleteSet: sets.delete })[name](...args) });
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('test')) return undefined;
    window.__sonusTest = {
      look: 'new', switchLook,
      setLibrary, getLibrary: () => libraryRef.current,
      setView: (v) => { test.show(v === 'library' ? 'songs' : PAGES[v] ? v : 'now'); setBeside(v === 'now_playing' ? 'lyrics' : null); }, // (speed measurements)
      getView: () => pageRef.current, setQuery,
      patchCurrentTrack: (patch) => setCurrentTrack((t) => (t ? { ...t, ...patch } : t)),
      openAddDialog: setPending,
      getSession: () => buildSession(),
      getFavourites: () => [...favouritesStore.get()], getSets: () => setsStore.get().sets,
      // (what Up next's and the Sets' own screens will call)
      act: (name, ...args) => test.act(name, ...args),
      getQueue: () => ({ ...(playQueueRef.current || {}), playNext: [...forcedNextQueueRef.current] }),
    };
    return () => { delete window.__sonusTest; };
  }, [buildSession, forcedNextQueueRef, libraryRef, playQueueRef, setCurrentTrack, setLibrary, switchLook, setBeside, test]);
  if (window.__sonusRenders) window.__sonusRenders.app++;

  const on = useLatest({
    shuffle: toggleShuffle, previous: playPrev, play: togglePlay, next: () => playNext(false), repeat: toggleRepeat,
    seek: handleSeekChange, seekDown: handleSeekMouseDown, seekUp: handleSeekMouseUp, seekTo, volume: setVolume, mute: toggleMute,
    small: () => window.electronAPI?.openSmallPlayer?.(),
    grow: () => go('now'), library: () => go(lastLibraryRef.current), add: askForFiles,
    lyrics: () => setBeside(panel === 'lyrics' ? null : 'lyrics'),
    upNext: () => {
      if (page === 'now') setBeside(panel === 'next' ? null : 'next');
      else if (roomBeside) setBeside(nextBeside ? null : 'next');
      else { setBeside('next'); go('now'); }
    },
    heart: () => setFavourite([path], !isFavourite(path)),
    more: (at) => openSongMenu([path], at, false),
  });
  const onList = useLatest({
    play: (list) => play(list, null), playFrom: (t) => play(songs, t), playNext: (p) => queueUp(p, true), heart: setFavourite, queue: (paths) => queueUp(paths, false),
    menu: (paths, at) => openSongMenu(paths, at, true), clear: () => selection.clear(),
    move: (paths, before) => setLibrary((lib) => moveSongs(lib, paths, before)),
  });
  const onNext = useLatest({
    jump: jumpTo, move: moveInUpNext, remove: removeFromUpNext, heart: setFavourite,
    menu: ({ part, path: p }, at) => openSongMenu([p], at, false, part === 'played'
      ? [p !== path && { label: 'Play next', onPick: () => queueUp([p], true) }, p !== path && { label: 'Add to Up next', onPick: () => queueUp([p], false) }]
      : [{ label: 'Play next', onPick: () => moveInUpNext({ paths: [p], from: part, to: 'added', before: forcedNextQueueRef.current[0] ?? null }) }, { label: 'Remove from Up next', onPick: () => removeFromUpNext({ [part]: [p] }) }]),
  });
  const upNext = <UpNext songs={library} visitors={visitors} current={path} history={playbackHistory} repeatMode={repeatMode} from={queueSource?.label} side={page !== 'now'} on={onNext} />;
  const shared = { song: currentTrack, duration, volume, on, transport: { hasTrack: !!currentTrack, isPlaying, isShuffle, repeatMode, on } };
  const wide = kind === 'wide';

  return (
    <div className="nx nx-ui" data-kind={kind} data-page={page} data-panel={panel ?? 'none'} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <canvas ref={canvasRef} className="nx-stage" aria-hidden="true" />
      {!drawn && currentTrack?.thumb && <img className="nx-plain" src={currentTrack.thumb} alt="" />}

      <SongDrag chosen={() => selection.selectedPathsRef.current}>
        {page === 'now' ? (
          <NowPlaying {...shared} panel={panel} hasLyrics={hasLyrics} timed={timed} active={!isStripMode} welcome={!library.length} textRef={textRef}>{panel === 'next' && upNext}</NowPlaying>
        ) : <>
          {wide && <Sidebar groups={places} here={page} onGo={go} onAdd={askForFiles} />}
          <SongsPage key={page} title={PAGES[page]} all={all} songs={songs} query={query} onQuery={setQuery} searchRef={searchRef} sort={sort} onSort={setSort} onSortMenu={openSortMenu}
            onPlaces={wide ? null : (at) => setMenu({ at, items: placeItems(places, page, go, askForFiles) })} width={size.w - (wide ? 238 : 0) - (nextBeside ? 300 : 0)} selection={selection} on={onList}
            empty="Press the heart on a song to keep it here"
            listProps={{ current: path, isPlaying, rows, words, resetKey: `${sort.field} ${sort.dir} ${query.trim()}`, scrollTop: scrolls[page] || 0, onScroll: (top) => { if (!query) saveScroll(page, top); },
              onTogglePlay: togglePlay, onRemove: removeTracks, onMove: canMove ? onList.move : null, reveal, onRevealed: () => setReveal(null), followRef }} />
          <PlayerBar {...shared}><UpNextButton on={nextBeside} onClick={on.upNext} onDrop={onList.queue} /><IconButton name="small" label="Small player" disabled={!currentTrack} onClick={on.small} /></PlayerBar>
          {nextBeside && upNext}
        </>}
      </SongDrag>

      {menu && <Menu at={menu.at} items={menu.items} onClose={() => setMenu(null)} />}
      {pending && (
        <AddTracksDialog tracks={pending} compact={kind === 'short'} hasCurrentTrack={!!currentTrack}
          onResolve={(action) => { const tracks = pending; setPending(null); if (action !== 'cancel') addTracks(action, tracks); }} />
      )}
      {toast && <Toast key={toast.id} text={toast.text ?? toast.msg} actions={toast.actions} />}
    </div>
  );
}
