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
import { setsStore, useSets } from '../player/setsStore.js';
import { useTrackSelection } from '../useTrackSelection.js';
import { searchWords, trackMatchesWords } from '../librarySearch.js';
import { coverCache, coverKey } from '../coverCache.js';
import { neighbour } from '../playQueue.js';
import { useStage } from './useStage.js';
import { layoutKind, LOOKS } from './stageLayout.js';
import { useSaved, useScrolls } from './useSaved.js';
import { useTimedLyrics } from './useTimedLyrics.js';
import { SORTS, MY_ORDER, readSort, pickSort, sortSongs, moveSongs, ROWS } from './songs.js';
import { songMenu } from './songMenu.js';
import { WALL_SORTS, albumMatches, pickWallSort, readWallSort, sortAlbums } from './albums.js';
import { BY_LACK, albumsOf, artistNamed, artistsOf, discs, findOne, genresOf, pageKey, pagesOf, readPage } from './groups.js';
import NowPlaying from './NowPlaying.jsx';
import SongsPage from './SongsPage.jsx';
import WallPage from './WallPage.jsx';
import AlbumsPage from './AlbumsPage.jsx';
import NamesPage from './NamesPage.jsx';
import SongPage from './SongPage.jsx';
import Sidebar from './Sidebar.jsx';
import { placeItems } from './places.js';
import PlayerBar, { UpNextButton } from './PlayerBar.jsx';
import UpNext from './UpNext.jsx';
import { freeName, lovedSongs, setPage, stackOf } from './sets.js';
import Stack, { NewMark } from './Stack.jsx';
import SetTitle from './SetTitle.jsx';
import { gather } from './gather.js';
import Picker from './ui/Picker.jsx';
import Chill from './Chill.jsx';
import AddCard from './AddCard.jsx';
import Care from './Care.jsx';
import Listen from './Listen.jsx';
import FixPanel from './FixPanel.jsx';
import FixCard from './FixCard.jsx';
import { oneByOne } from './care.js';
import FirstRun from './FirstRun.jsx';
import SongDrag from './SongDrag.jsx';
import Finder from './Finder.jsx';
import { useMixes } from './useMixes.js';
import { __setMixCacheForTest } from '../useMix.js';
import Menu from './ui/Menu.jsx';
import { Button, IconButton } from './ui/Button.jsx';
import Toast from './ui/Toast.jsx';

// From this width Up next fits beside a Library page; below it, its button opens it on Now Playing.
const UP_NEXT_BESIDE_PAGE = 1040;
const PAGES = { listen: 'Listen', wall: 'Wall', songs: 'Songs', albums: 'Albums', artists: 'Artists', genres: 'Genres', favourites: 'Favourites', care: 'Care' };
const HOME = { album: 'albums', artist: 'artists', genre: 'genres', decade: 'songs', year: 'songs', quality: 'songs', language: 'songs', missing: 'care', mix: 'songs', set: 'songs', favourites: 'songs' }; // the place a page of one thing belongs to
const count = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'song' : 'songs'}`;
const isPage = (key) => typeof key === 'string' && (!!PAGES[key] || readPage(key).id !== null);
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
    artworkRgb, visitors, addToLibrary, adding, closeAdding, undoAdding, fixing, changeMany, closeFixing, restoreAttempted, libraryTrouble, removeTracks, setFavourite, sets, buildSession, switchLook,
    addToUpNext, moveInUpNext, removeFromUpNext, clearUpNext, jumpTo, playbackHistory, queueSource, showToast,
  } = usePlayer();
  const size = useWindowSize();
  const kind = layoutKind(size.w, size.h);
  const path = currentTrack?.filePath;

  // ── Where we are: 'now', or a Library page ─────────────────────────────────
  // ('songs', or one thing's own: 'album:…', 'artist:…', 'genre:…', 'set:…')
  const [wanted, setWanted] = useSaved('page', (p) => (p === 'now' || isPage(p) ? p : 'listen'));
  const backRef = useRef([]);
  const lastLibraryRef = useRef(wanted === 'now' ? 'listen' : wanted);
  const [canDraw, setCanDraw] = useState(true); // (the wall is drawn by the graphics card: without one, no wall)
  // No music yet, or a very short window: the song's own screen. Music but no song: the Library.
  const place = kind === 'short' || !library.length ? 'now' : wanted === 'now' && !currentTrack ? lastLibraryRef.current : wanted;
  const at = useMemo(() => readPage(place), [place]);
  const oneRef = useRef(null); // { place, one }
  // A Set and Favourites are pages of one thing too, but what is in them is the user's own doing.
  const sets1 = useSets();
  const favourites = useFavourites();
  const byPath = useMemo(() => new Map(library.map((t) => [t.filePath, t])), [library]);
  const mySets = useMemo(() => sets1.map((s) => setPage(s, byPath)).reverse(), [sets1, byPath]); // (the newest first)
  const kept = useMemo(() => {
    if (at.type === 'set') return mySets.find((s) => s.id === at.id) ?? null;
    if (place !== 'favourites') return null;
    const songs = lovedSongs(library, favourites);
    return { id: 'favourites', name: PAGES.favourites, songs, stack: stackOf(songs) };
  }, [at, place, mySets, library, favourites]);
  const mixes = useMixes(library);
  const one = useMemo(() => (kept || at.id === null || at.type === 'set' ? kept : at.type === 'mix' ? mixes.mixOf(at.id) : findOne(library, at, oneRef.current?.place === place ? oneRef.current.one : null)), [library, at, place, kept, mixes.mixOf]); // eslint-disable-line react-hooks/exhaustive-deps
  if (one) oneRef.current = { place, one };
  // (gone from the library: the place it was in)
  const where = place === 'wall' && !canDraw ? 'songs' : at.id !== null && !one ? HOME[at.type] : place;
  const page = one ? at.type : where; // the kind of page; `where` also says whose
  const [query, setQuery] = useState('');
  const selectionRef = useRef(null);
  const [scrolls, saveScroll] = useScrolls();
  // Where a page was left: how far down, and what was opened from it.
  const topRef = useRef(0);
  const startRef = useRef(null);
  const spotsRef = useRef(new Map());
  const openedRef = useRef(new Map());
  const fromRef = useRef(null); // where on screen the cover being opened is
  const show = (next, { query: q = '', top = null } = {}) => {
    if (next !== 'now') lastLibraryRef.current = next;
    startRef.current = top;
    topRef.current = top ?? (next === 'wall' ? (scrolls.wall || 0) / 100 : spotsRef.current.get(next) ?? scrolls[next] ?? 0);
    setWanted(next); setQuery(q); selectionRef.current?.clear();
  };
  const go = (next, from = null) => {
    if (next === where) return;
    fromRef.current = from;
    backRef.current = [...backRef.current, { page: where, query, top: topRef.current }].slice(-30);
    show(next);
  };
  const back = () => {
    fromRef.current = null;
    const last = backRef.current.pop();
    if (last) show(last.page, last); else if (one) show(HOME[at.type]); else if (page !== 'now' && currentTrack) show('now');
  };
  const openOne = (type, x, from) => { openedRef.current.set(where, x.id); go(pageKey(type, x.id), from); };
  const pageRef = useRef(page);
  pageRef.current = page;

  // ── Beside the song: its lyrics, Up next, or nothing (its cover whole) ─────
  // Up next also stands beside a Library page, where that leaves the page enough room.
  const [beside, setBeside] = useSaved('panel', (p) => (p === 'next' || p === 'lyrics' ? p : p === undefined || p === true ? 'lyrics' : null));
  const timed = useTimedLyrics(path);
  const hasLyrics = !!currentTrack?.lyrics?.trim() || !!timed.lines;
  const panel = page === 'now' && kind !== 'short' && library.length > 0 && (beside === 'next' || (beside === 'lyrics' && hasLyrics)) ? beside : null;
  const roomBeside = size.w >= UP_NEXT_BESIDE_PAGE;
  // One change for many songs: its panel takes Up next's place, and closes when the page changes.
  const [fixAt, setFixAt] = useState(null);
  const fixPanel = fixAt === where && page !== 'now' && (!!one || page === 'songs');
  const nextBeside = page !== 'now' && beside === 'next' && roomBeside && !fixPanel;

  // ── Chill Mode: a scene over the song's own screen (wide windows only, like the words beside it) ──
  // Going to any other page leaves it; a window too small for it, or a small player, only hides it.
  const [chill, setChill] = useSaved('chill', (c) => c === true);
  const [chillUp, setChillUp] = useState(false); // (its first scene is on screen)
  const chilling = chill && page === 'now' && kind === 'wide' && !!currentTrack && !isStripMode;
  useEffect(() => { if (chill && wanted !== 'now') setChill(false); }, [chill, wanted, setChill]);
  useEffect(() => { if (!chilling) setChillUp(false); }, [chilling]);
  const openChill = () => { if (!currentTrackRef.current) return; go('now'); setChill(true); };
  const enterChill = () => (kind === 'wide' ? openChill() : window.electronAPI?.enterChillMode?.()); // (fills the screen first)

  // ── The songs of this page: in order, then searched ────────────────────────
  const [sort, setSort] = useSaved('sort', (s) => readSort(s) ?? readSort(oldSort()) ?? MY_ORDER);
  const [rows, setRows] = useSaved('rows', (r) => (ROWS[r] ? r : 'large'));
  const sorted = useMemo(() => sortSongs(library, sort), [library, sort]);
  const [oneSort, setOneSort] = useSaved('oneSort', (s) => readSort(s) ?? MY_ORDER); // (an artist's or a genre's songs)
  // (a Set opens in its own order, Favourites with the newest heart first, each time)
  const [keptSort, setKeptSort] = useState({ where, sort: MY_ORDER });
  const pageSort = !kept ? oneSort : keptSort.where === where ? keptSort.sort : MY_ORDER;
  const setPageSort = kept ? (s) => setKeptSort({ where, sort: s }) : setOneSort;
  const all = useMemo(() => (one ? (page === 'album' ? one.songs : sortSongs(one.songs, pageSort)) : sorted), [sorted, page, one, pageSort]);
  const words = useMemo(() => { const w = searchWords(query); return w.length ? w : null; }, [query]);
  const songs = useMemo(() => (words ? all.filter((t) => trackMatchesWords(t, words)) : all), [all, words]);
  visiblePathsRef.current = useMemo(() => sorted.map((t) => t.filePath), [sorted]); // (not the search: what plays is never cut by it)
  const selection = useTrackSelection(songs);
  selectionRef.current = selection;
  const fixSongs = useMemo(() => (fixPanel ? songs.filter((t) => selection.selected.has(t.filePath)) : []), [fixPanel, songs, selection.selected]);
  const searchRef = useRef(null);
  const followRef = useRef(null);
  const breaks = useMemo(() => (one && page === 'album' ? discs(one.songs) : null), [one, page]);
  const [reveal, setReveal] = useState(null);
  const showSong = (filePath) => { if (page !== 'songs') go('songs'); else setQuery(''); setReveal(filePath); };
  // The list that plays is the one on show when Play is pressed, and stays it, whatever is sorted or
  // searched later.
  const source = one && page !== 'favourites' ? { label: one.title ?? one.name, item: { type: at.type, key: at.id } } : { label: PAGES[['now', 'listen', 'care'].includes(page) ? 'songs' : page], item: { type: 'page', key: ['now', 'listen', 'care'].includes(page) ? 'songs' : page } };
  const sourceOf = (type, x) => ({ label: x.title ?? x.name, item: { type, key: x.id } });
  const listed = one || page === 'songs'; // (this page shows songs)
  const play = (list, start) => startList(list, { start, source });
  // (moving songs by hand makes sense only in My order, with every song there)
  const canMove = sort.field === 'manual' && !words;

  // ── Adding music: the button, File > Add Music, or dropped on the window ───
  // (no question first: it goes in, and the card says what came of it)
  const askForFiles = () => window.electronAPI?.chooseMusic?.();
  const onDrop = (e) => {
    e.preventDefault();
    const paths = [...(e.dataTransfer.files || [])].map((f) => window.electronAPI?.getPathForFile(f)).filter(Boolean);
    if (paths.length) window.electronAPI.addMusic(paths);
  };
  // The first launch: the covers come up on a bare wall while the songs are counted over it. Playing one
  // of them, or going anywhere else, ends that; the card goes on counting.
  const firstRun = !!adding?.first && !(adding.finished && !adding.added);
  const wasFirstRef = useRef(false);
  useEffect(() => {
    if (firstRun) setWanted('wall');
    else if (wasFirstRef.current) setWanted((p) => (p === 'wall' && libraryRef.current.length ? 'listen' : p)); // (all counted: now, what to play)
    wasFirstRef.current = firstRun;
  }, [firstRun, setWanted, libraryRef]);
  const counting = firstRun && (page === 'wall' || (!library.length && !currentTrack));
  const welcome = restoreAttempted && !library.length && !currentTrack;

  // ── The wall: one cover for each album ─────────────────────────────────────
  const [wallSort, setWallSort] = useSaved('wallSort', readWallSort);
  const onWall = page === 'wall';
  const wallAlbums = useMemo(() => (!onWall ? [] : counting ? albumsOf(library) : sortAlbums(albumsOf(library), wallSort)), [onWall, library, wallSort, counting]);
  const albums = useMemo(() => (words ? wallAlbums.filter((a) => albumMatches(a, words)) : wallAlbums), [wallAlbums, words]);
  const wallRef = useRef(null);
  // ── Albums as a grid, and the names of artists and genres ──────────────────
  const [gridSort, setGridSort] = useSaved('albumSort', (s) => (s ? readWallSort(s) : { field: 'album', dir: 'asc' }));
  const [gridKind, setGridKind] = useSaved('albumKind', (k) => (k === 'singles' ? k : 'albums'));
  const gridAll = useMemo(() => (page === 'albums' ? sortAlbums(albumsOf(library).filter((a) => (a.songs.length > 1) === (gridKind === 'albums')), gridSort) : []), [page, library, gridKind, gridSort]);
  const gridAlbums = useMemo(() => (words ? gridAll.filter((a) => albumMatches(a, words)) : gridAll), [gridAll, words]);
  const names = useMemo(() => (page === 'artists' ? artistsOf(library) : page === 'genres' ? genresOf(library) : []), [page, library]);
  const shownNames = useMemo(() => (words ? names.filter((n) => words.every((w) => n.id.includes(w))) : names), [names, words]);

  // ── The picture ────────────────────────────────────────────────────────────
  const [listenLit, setListenLit] = useState(false); // (Listen: a cover of its shelf is pointed at)
  const [look, setLook] = useSaved('look', (l) => (LOOKS[l] ? l : 'full'));
  const canvasRef = useRef(null);
  const textRef = useRef(null);
  const getAudio = useCallback(() => audioRef.current, [audioRef]);
  const [finding, setFinding] = useState(false); // (Search everything is open: the light rests, or its glass is blurred again 30 times a second)
  const { ok: drawn, stageRef, setLight, fly } = useStage({ canvasRef, textRef, track: currentTrack, isPlaying: isPlaying && !finding, active: !isStripMode && !(chilling && chillUp), panel, page: onWall ? 'wall' : page === 'listen' ? (listenLit ? 'listen-lit' : 'listen') : one ? 'one' : page !== 'now', look, size, getAudio });
  useEffect(() => { setCanDraw(drawn); }, [drawn]);
  // The covers a skip would land on, read ahead.
  useEffect(() => {
    if (!path) return undefined;
    const t = setTimeout(() => {
      const q = playQueueRef.current, live = visiblePathsRef.current;
      const near = new Set([forcedNextQueueRef.current[0], ...(q ? [neighbour(q, live, path, 1, { wrap: true }), neighbour(q, live, path, -1)] : [])].filter(Boolean));
      coverCache.prefetch(libraryRef.current.filter((s) => near.has(s.filePath) && s.thumb).map((s) => coverKey(s.filePath, s.thumb)), { show: false });
    }, 1500);
    return () => clearTimeout(t);
  }, [path, visiblePathsRef, forcedNextQueueRef, libraryRef, playQueueRef]);

  // ── Menus ──────────────────────────────────────────────────────────────────
  const [menu, setMenu] = useState(null); // { at, items }
  const startMix = (t) => { mixes.start(t); go(pageKey('mix', t.filePath)); };
  const queueUp = (paths, first) => {
    const n = first ? playTracksNext(paths) : addToUpNext(paths);
    if (n && !(panel === 'next' || nextBeside)) showToast(n === 1 ? (first ? 'Plays next' : 'Added to Up next') : `${n.toLocaleString('en-US')} songs ${first ? 'play next' : 'added to Up next'}`);
  };
  // ── Sets: making them, adding to them ──────────────────────────────────────
  const [picking, setPicking] = useState(null); // { at, paths }: which Set do these go in
  const [naming, setNaming] = useState(null); // the Set whose name is being changed
  const openSet = (id, { name = false } = {}) => { if (beside === 'next' && page === 'now') setBeside(null); go(`set:${id}`); setNaming(name ? id : null); };
  const undoSet = { label: 'Undo', onPick: () => sets.undo() };
  const say = (text, actions) => showToast(text, undefined, { actions });
  const nameOfSet = (id) => setsStore.get().sets.find((s) => s.id === id)?.name ?? '';
  const addToSet = (id, paths) => {
    const n = sets.add(id, paths), name = nameOfSet(id);
    if (n) say(`${n === 1 ? 'Added' : `${count(n)} added`} to “${name}”`, [undoSet]);
    else say(`${paths.length === 1 ? 'That song is' : 'Those songs are'} already in “${name}”`);
  };
  const makeSet = (typed, paths) => {
    const id = sets.make(typed || freeName(setsStore.get().sets), paths);
    say(`${paths.length === 1 ? 'Added' : `${count(paths.length)} added`} to “${nameOfSet(id)}”`, [typed ? { label: 'Open', onPick: () => openSet(id) } : { label: 'Name it', onPick: () => openSet(id, { name: true }) }, undoSet]);
    return id;
  };
  const newSet = () => openSet(sets.make(freeName(setsStore.get().sets)), { name: true });
  // (what plays came from an album, an artist, a Set: the Set is called after it. Otherwise it needs a name)
  const keepAsSet = (paths, covers) => {
    const from = queueSource?.item?.type === 'page' ? null : queueSource?.label;
    const id = sets.make(freeName(setsStore.get().sets, from || undefined), paths);
    say(`Kept as “${nameOfSet(id)}”`, [{ label: 'Name it', onPick: () => openSet(id, { name: true }) }, undoSet]);
    gather(covers, () => document.querySelector(`[data-place="set:${id}"]`) ?? document.querySelector('.nx-toast'));
  };
  const deleteSet = (id) => { const name = nameOfSet(id); sets.delete(id); say(`“${name}” is deleted. Its songs stay in your library`, [undoSet]); };
  const removeHere = (paths) => {
    if (page === 'set' || page === 'favourites') selection.prune(paths);
    if (page === 'set') { if (sets.remove(one.id, paths)) say(`${paths.length === 1 ? 'Removed' : `${count(paths.length)} removed`} from “${one.name}”`, [undoSet]); }
    else if (page === 'favourites') { setFavourite(paths, false); say(`${paths.length === 1 ? 'Removed' : `${count(paths.length)} removed`} from Favourites. ⌘Z undoes it`); }
    else removeTracks(paths);
  };
  // The menu of a Set, and of Favourites.
  const openKeptMenu = (s, spot) => {
    const paths = s.songs.map((t) => t.filePath), none = !paths.length, mine = s.id !== 'favourites';
    const from = mine ? { label: s.name, item: { type: 'set', key: s.id } } : { label: PAGES.favourites, item: { type: 'page', key: 'favourites' } };
    setMenu({ at: spot, items: [
      { label: 'Play', disabled: none, onPick: () => startList(s.songs, { start: null, shuffle: false, source: from }) }, { label: 'Shuffle', disabled: none, onPick: () => startList(s.songs, { start: null, shuffle: true, source: from }) },
      '-', { label: 'Play next', disabled: none, onPick: () => queueUp(paths, true) }, { label: 'Add to Up next', disabled: none, onPick: () => queueUp(paths, false) }, { label: mine ? 'Add to another Set…' : 'Add to Set…', disabled: none, onPick: () => setPicking({ at: spot, paths }) },
      mine && '-', mine && { label: 'Rename…', onPick: () => openSet(s.id, { name: true }) }, mine && { label: 'Delete Set', danger: true, onPick: () => deleteSet(s.id) },
    ] });
  };
  const openSongMenu = (paths, spot, inList, more, first = []) => {
    const byPath = new Map([...library, ...visitors, ...(currentTrack ? [currentTrack] : [])].map((t) => [t.filePath, t]));
    const songsHere = paths.map((p) => byPath.get(p)).filter(Boolean);
    setMenu({ at: spot, items: [...first, ...songMenu({
      songs: songsHere, inList, visitors,
      more: [...(more ?? []), inList && page === 'set' && { label: 'Remove from this Set', onPick: () => removeHere(paths) }].filter(Boolean),
      pages: songsHere.length === 1 && !more ? pagesOf(library, songsHere[0]).filter((p) => pageKey(p.type, p.id) !== where) : [],
      on: {
        open: (p) => go(pageKey(p.type, p.id)), mix: startMix,
        playNext: (p) => queueUp(p, true), addToUpNext: (p) => queueUp(p, false), addToSet: (p) => setPicking({ at: spot, paths: p }), addToLibrary, favourite: setFavourite, remove: removeTracks, show: showSong,
        editTags: (t) => window.electronAPI?.openTagEditor(t), fix: inList ? () => setFixAt(where) : null,
        reveal: (p) => window.electronAPI?.revealInFolder(p),
        youtube: (t) => window.electronAPI?.openExternalUrl(`https://www.youtube.com/results?search_query=${encodeURIComponent([t.artist, t.title].filter(Boolean).join(' '))}`),
      },
    })] });
  };
  const canLook = drawn && kind !== 'short';
  const openLooks = (spot) => setMenu({ at: spot, items: Object.entries(LOOKS).map(([id, label]) => ({ label, checked: look === id, onPick: () => setLook(id) })) });
  const openAlbum = (a, from) => openOne('album', a, from);
  const artistOf = (a) => artistNamed(library, a.artist);
  // The menu of an album, an artist or a genre: what can be done with all its songs.
  const openGroupMenu = (type, x, spot, play) => {
    const artist = type === 'album' ? artistOf(x) : null;
    openSongMenu(x.songs.map((t) => t.filePath), spot, true, [
      '-', pageKey(type, x.id) !== where && { label: `Open ${type}`, onPick: () => openOne(type, x) },
      artist && { label: 'Go to artist', onPick: () => go(pageKey('artist', artist.id)) },
    ], [{ label: 'Play', onPick: play }, { label: 'Shuffle', onPick: () => startList(x.songs, { start: null, shuffle: true, source: sourceOf(type, x) }) }]);
  };
  // What to do about what is missing: change many together, or look each one up (one at a time: the free
  // services allow only so many questions, and each match wants a look).
  const openFixMenu = (spot) => {
    const chosen = selection.selected.size > 1 ? songs.filter((t) => selection.selected.has(t.filePath)) : songs, each = oneByOne(chosen), words = at.id === 'lyrics';
    setMenu({ at: spot, items: [
      !words && { label: 'Change many together…', onPick: () => setFixAt(where) },
      { label: words ? 'Find lyrics, one song at a time…' : 'Search online, one song at a time…', disabled: !each.length, onPick: () => window.electronAPI?.openTagEditor({ ...each[0], rest: each.slice(1), find: words ? 'lyrics' : 'details' }) },
    ].filter(Boolean) });
  };
  const openAlbumSort = (spot, value, set) => setMenu({ at: spot, items: WALL_SORTS.map((s) => ({ label: `${s.label}${value.field === s.id && value.dir !== s.first ? ' (reversed)' : ''}`, checked: value.field === s.id, onPick: () => set(pickWallSort(value, s.id)) })) });
  const firstSort = page === 'set' ? 'My order' : page === 'favourites' ? 'Newest heart' : page === 'mix' ? 'Closest first' : page === 'artist' ? 'By album' : 'By artist'; // (the order such a page has by itself)
  const openSortMenu = (spot, value = sort, set = setSort, first) => setMenu({ at: spot, items: [
    ...SORTS.flatMap((s) => [{ label: `${s.id === 'manual' && first ? first : s.label}${value.field === s.id && value.dir !== s.first ? ' (reversed)' : ''}`, checked: value.field === s.id, onPick: () => set(pickSort(value, s.id)) }, s.id === 'manual' && '-']),
    '-', { label: 'Small rows', checked: rows === 'small', onPick: () => setRows(rows === 'small' ? 'large' : 'small') },
    ...(one ? [] : ['-', { label: 'Care: see what is missing', onPick: () => go('care') }]),
  ] });
  const places = [{ items: [{ id: 'listen', label: PAGES.listen }, ...(drawn ? [{ id: 'wall', label: PAGES.wall }] : []), ...['songs', 'albums', 'artists', 'genres'].map((id) => ({ id, label: PAGES[id] })), { id: 'favourites', label: PAGES.favourites, onDrop: (paths) => setFavourite(paths, true) }] },
    { title: 'Your sets', items: [{ id: 'new-set', label: 'New Set', mark: <NewMark />, onPick: newSet, onDrop: (paths) => makeSet('', paths) },
      ...mySets.map((s) => ({ id: `set:${s.id}`, label: s.name, mark: <Stack covers={s.stack} />, onDrop: (paths) => addToSet(s.id, paths), onMenu: (spot) => openKeptMenu(s, spot) }))] }];
  const here = kept ? where : one ? HOME[at.type] : page;

  // ── Search everything (⌘K) ─────────────────────────────────────────────────
  const findAll = () => { if (!library.length || counting) return; setMenu(null); setPicking(null); setFinding((f) => !f); };
  const everyPlace = [...places.flatMap((g) => g.items), { id: 'care', label: PAGES.care }, { id: 'now', label: 'Now Playing' }].filter((p) => !p.onPick && p.id !== where && (p.id !== 'now' || currentTrack));

  // ── Keys and menu items that belong to the screen ──────────────────────────
  const find = () => { if (['now', 'care', 'listen'].includes(page)) go(page !== 'now' || ['care', 'listen'].includes(lastLibraryRef.current) ? 'songs' : lastLibraryRef.current); setTimeout(() => { searchRef.current?.focus(); searchRef.current?.select(); }, 30); };
  const keys = useLatest({
    find,
    selectAll: () => {
      const el = document.activeElement;
      if (el?.matches?.('input:not([type=range]), textarea')) el.select();
      else if (listed) selection.selectAll();
    },
    down: (e) => {
      if (menu || picking || finding) return;
      if (e.metaKey && e.key.toLowerCase() === 'k' && !e.repeat) { e.preventDefault(); findAll(); return; }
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
  useEffect(() => { if (page !== 'now' && !naming) document.querySelector('.nx-list, .nx-wall-room')?.focus({ preventScroll: true }); }, [page, where]); // eslint-disable-line react-hooks/exhaustive-deps

  shellRef.current = {
    sorted,
    visible: songs,
    source,
    selectedPaths: () => selection.selectedPathsRef.current,
    revealTrack: (p) => followRef.current?.(p),
    onTracksRemoved: selection.prune,
    onOpened: () => { if (page !== 'now') go('now'); },
    menu: { 'add-music': askForFiles, 'search-everything': findAll, 'enter-chill': openChill, 'exit-chill': () => setChill(false), 'go-to-current': () => { const p = currentTrackRef.current?.filePath; if (!p) return; if (onWall && !words && wallRef.current?.showSong(p)) return; showSong(p); } },
  };

  // Test hooks, like App.jsx's: only when the page is loaded with ?test=1.
  const test = useLatest({ show, act: (name, ...args) => ({ remove: removeTracks, addToUpNext, moveInUpNext, removeFromUpNext, clearUpNext, jumpTo, playNext: playTracksNext, heart: setFavourite, makeSet: sets.make, addToSet: sets.add, moveInSet: sets.move, removeFromSet: sets.remove, renameSet: sets.rename, deleteSet: sets.delete })[name](...args) });
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('test')) return undefined;
    window.__sonusTest = {
      look: 'new', switchLook,
      setLibrary, getLibrary: () => libraryRef.current,
      setView: (v) => { test.show(v === 'library' ? 'songs' : isPage(v) ? v : 'now'); setBeside(v === 'now_playing' ? 'lyrics' : null); }, // (speed measurements)
      getView: () => pageRef.current, setQuery,
      patchCurrentTrack: (patch) => setCurrentTrack((t) => (t ? { ...t, ...patch } : t)),
      seedMixResult: __setMixCacheForTest,
      getSession: () => buildSession(),
      getFavourites: () => [...favouritesStore.get()], getSets: () => setsStore.get().sets,
      // (what Up next's and the Sets' own screens will call)
      act: (name, ...args) => test.act(name, ...args),
      getQueue: () => ({ ...(playQueueRef.current || {}), playNext: [...forcedNextQueueRef.current] }),
    };
    return () => { delete window.__sonusTest; };
  }, [buildSession, forcedNextQueueRef, libraryRef, playQueueRef, setCurrentTrack, setLibrary, switchLook, setBeside, test]);
  if (window.__sonusRenders) window.__sonusRenders.app++;

  const onAdd = useLatest({
    stop: () => window.electronAPI?.stopAdding?.(), close: closeAdding, undo: undoAdding,
    play: () => {
      const byPath = new Map(library.map((t) => [t.filePath, t]));
      startList(adding.paths.map((p) => byPath.get(p)).filter(Boolean), { start: null, source: { label: PAGES.songs, item: { type: 'page', key: 'songs' } } });
      closeAdding();
    },
    playNext: () => { queueUp(adding.paths, true); closeAdding(); },
  });
  const onFixing = useLatest({
    stop: () => window.electronAPI?.stopMany?.(), close: closeFixing,
    failed: (paths, spot) => setMenu({ at: spot, items: paths.slice(0, 12).map((p) => ({ label: byPath.get(p)?.title ?? p.split('/').pop(), onPick: () => showSong(p) })).concat(paths.length > 12 ? [{ label: `and ${(paths.length - 12).toLocaleString('en-US')} more`, disabled: true }] : []) }),
  });
  const on = useLatest({
    shuffle: toggleShuffle, previous: playPrev, play: togglePlay, next: () => playNext(false), repeat: toggleRepeat,
    seek: handleSeekChange, seekDown: handleSeekMouseDown, seekUp: handleSeekMouseUp, seekTo, volume: setVolume, mute: toggleMute,
    small: () => window.electronAPI?.openSmallPlayer?.(),
    grow: () => go('now'), library: () => go(lastLibraryRef.current),
    lyrics: () => setBeside(panel === 'lyrics' ? null : 'lyrics'),
    upNext: () => {
      if (page === 'now') setBeside(panel === 'next' ? null : 'next');
      else if (roomBeside) setBeside(nextBeside ? null : 'next');
      else { setBeside('next'); go('now'); }
    },
    heart: () => setFavourite([path], !isFavourite(path)),
    chill: enterChill, look: openLooks,
    more: (spot) => openSongMenu([path], spot, false, undefined, chilling ? [] : [canLook && { label: 'Look…', onPick: () => openLooks(spot) }, { label: 'Chill Mode', onPick: enterChill }, '-']),
    artist: () => { const p = currentTrack && pagesOf(library, currentTrack).find((x) => x.type === 'artist'); if (p) go(pageKey('artist', p.id)); },
  });
  const onList = useLatest({
    play: (list) => play(list, null), playFrom: (t) => play(songs, t), playNext: (p) => queueUp(p, true), heart: setFavourite, queue: (paths) => queueUp(paths, false),
    shuffle: (list) => startList(list, { start: null, shuffle: true, source }), playAll: (list) => startList(list, { start: null, shuffle: false, source }),
    menu: (paths, spot) => openSongMenu(paths, spot, true), clear: () => selection.clear(),
    move: (paths, before) => setLibrary((lib) => moveSongs(lib, paths, before)),
  });
  const onAlbum = useLatest({
    play: (a) => { const started = startList(a.songs, { start: null, source: sourceOf('album', a) }); if (started) go('now'); return !!started; },
    open: openAlbum, menu: (a, spot) => openGroupMenu('album', a, spot, () => wallRef.current?.play(a)),
  });
  // (from the grid the album plays without leaving the page)
  const playHere = (type, x) => startList(x.songs, { start: null, source: sourceOf(type, x) });
  const onGrid = useLatest({ play: (a) => playHere('album', a), open: openAlbum, menu: (a, spot) => openGroupMenu('album', a, spot, () => playHere('album', a)) });
  // ── Listen: go on with the last list, or start from its shelf ──────────────
  const [shelf, setShelf] = useSaved('shelf', (s) => (typeof s === 'string' ? s : 'added'));
  const shelfType = { added: 'album', decades: 'decade' };
  const onListen = useLatest({
    song: () => go('now'),
    pickUp: (from) => { if (from?.live) togglePlay(); else if (from) startList(from.songs, { start: null, source: from.source }); else startList(library, { start: null, shuffle: true, source: { label: PAGES.songs, item: { type: 'page', key: 'songs' } } }); },
    // (the page those songs came from; a list with no page is in Up next)
    songs: (from) => {
      const item = from?.source?.item, key = !from ? 'songs' : item?.type === 'page' ? item.key : item ? pageKey(item.type, item.key) : null;
      const real = key && isPage(key) && (!item || item.type === 'page' || (item.type === 'set' ? mySets.some((s) => s.id === item.key) : item.type === 'mix' || !!findOne(library, readPage(key))));
      if (from?.live && isPlaying) { on.upNext(); return; }
      if (real) { if (key === 'songs' && from?.live) showSong(from.songs[0].filePath); else go(key); } else if (from?.live) { setBeside('next'); go('now'); } else go('songs');
    },
    play: (kindOf, x, items) => (kindOf === 'unheard' ? startList(items.map((i) => i.songs[0]), { start: x.songs[0], source: { label: 'Not heard in a year', item: null } })
      : kindOf === 'sets' ? startList(x.songs, { start: null, source: { label: x.title, item: { type: 'set', key: x.id } } }) : playHere(shelfType[kindOf], x.of ?? x)),
    open: (kindOf, x, from) => { if (kindOf === 'unheard') { const p = pagesOf(library, x.songs[0])[0]; if (p) go(pageKey(p.type, p.id), from); } else if (kindOf === 'sets') openSet(x.id); else openOne(shelfType[kindOf], x.of ?? x, from); },
    menu: (kindOf, x, spot) => (kindOf === 'unheard' ? openSongMenu([x.songs[0].filePath], spot, false) : kindOf === 'sets' ? openKeptMenu(x.of, spot) : openGroupMenu(shelfType[kindOf], x.of ?? x, spot, () => playHere(shelfType[kindOf], x.of ?? x))),
  });
  const onNames = useLatest({ open: (x) => openOne(page === 'artists' ? 'artist' : 'genre', x), menu: (x, spot) => { const type = page === 'artists' ? 'artist' : 'genre'; openGroupMenu(type, x, spot, () => playHere(type, x)); } });
  const onOneList = useLatest({ ...onList, play: (list) => onList.playAll(list), more: (spot) => (kept ? openKeptMenu(kept, spot) : openGroupMenu(at.type, one, spot, () => onList.playAll(all))), move: (paths, before) => sets.move(one.id, paths, before) });
  const onNext = useLatest({
    jump: jumpTo, move: moveInUpNext, remove: removeFromUpNext, heart: setFavourite, keep: keepAsSet,
    menu: ({ part, path: p }, at) => openSongMenu([p], at, false, part === 'played'
      ? [p !== path && { label: 'Play next', onPick: () => queueUp([p], true) }, p !== path && { label: 'Add to Up next', onPick: () => queueUp([p], false) }]
      : [{ label: 'Play next', onPick: () => moveInUpNext({ paths: [p], from: part, to: 'added', before: forcedNextQueueRef.current[0] ?? null }) }, { label: 'Remove from Up next', onPick: () => removeFromUpNext({ [part]: [p] }) }]),
  });
  const upNext = <UpNext songs={library} visitors={visitors} current={path} history={playbackHistory} repeatMode={repeatMode} from={queueSource?.label} side={page !== 'now'} on={onNext} />;
  const shared = { song: currentTrack, duration, volume, on, transport: { hasTrack: !!currentTrack, isPlaying, isShuffle, repeatMode, on } };
  const wide = kind === 'wide';
  const mixWords = page !== 'mix' ? null : one.status === 'loading' ? 'Looking for songs that go with it…' : one.status === 'empty' ? 'Nothing in your library goes with this song yet'
    : one.status === 'error' ? <>Sonus could not reach the music services <Button onClick={() => mixes.start(one.seed)}>Try again</Button></> : null;

  // What every Library page is given.
  const width = size.w - (wide ? 238 : 0) - (nextBeside || (fixPanel && roomBeside) ? 300 : 0);
  const library1 = { query, onQuery: setQuery, searchRef, onPlaces: wide ? null : (spot) => setMenu({ at: spot, items: [...placeItems(places, here, go, askForFiles, findAll),
    // (no room for the switch there)
    ...(page === 'albums' && width < 620 ? ['-', { label: 'Single songs', checked: gridKind === 'singles', onPick: () => setGridKind(gridKind === 'singles' ? 'albums' : 'singles') }] : [])] }) };
  const room = { size, left: wide && !counting ? 238 : 0, right: nextBeside || (fixPanel && roomBeside) ? 300 : 0, stageRef, setLight, fly, current: path };
  const top = startRef.current ?? (one ? spotsRef.current.get(where) : scrolls[page]) ?? 0;
  const onScroll = (y) => { topRef.current = y; if (query) return; if (one) spotsRef.current.set(where, y); else saveScroll(page, y); };
  const grid = { width, scrollTop: top, onScroll, last: openedRef.current.get(where), setLight, current: path };
  const listProps = { current: path, isPlaying, rows, words, resetKey: `${one && page !== 'album' ? `${pageSort.field} ${pageSort.dir}` : `${sort.field} ${sort.dir}`} ${query.trim()}`, scrollTop: top, onScroll,
    onTogglePlay: togglePlay, onRemove: removeHere, onMove: page === 'set' ? (pageSort.field === 'manual' && !words ? onOneList.move : null) : canMove && !one ? onList.move : null, reveal, onRevealed: () => setReveal(null), followRef };

  return (
    <div className="nx nx-ui" data-kind={kind} data-page={page} data-panel={panel ?? 'none'} data-look={look} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <canvas ref={canvasRef} className="nx-stage" aria-hidden="true" />
      {!drawn && currentTrack?.thumb && <img className="nx-plain" src={currentTrack.thumb} alt="" />}

      <SongDrag chosen={() => selection.selectedPathsRef.current}>
        {page === 'now' ? (library.length > 0 || currentTrack) && <div inert={chilling} className={chilling && chillUp ? 'nx-under' : undefined}>
          <NowPlaying {...shared} panel={panel} hasLyrics={hasLyrics} timed={timed} active={!isStripMode && !chilling} canChill={wide} canLook={canLook} inLibrary={!visitors.some((v) => v.filePath === path)} welcome={!library.length} textRef={textRef}>{panel === 'next' && upNext}</NowPlaying>
        </div> : <>
          {wide && !counting && <Sidebar groups={places} here={here} onGo={go} onAdd={askForFiles} onFind={findAll} />}
          {onWall ? (
            <WallPage {...library1} bare={counting} apiRef={wallRef} albums={albums} sort={wallSort} onSortMenu={(spot) => openAlbumSort(spot, wallSort, setWallSort)} {...room}
              at={startRef.current ?? (scrolls.wall || 0) / 100} onScroll={(x) => { topRef.current = x; saveScroll('wall', x * 100); }} on={onAlbum} />
          ) : one ? (
            <SongPage key={where} {...library1} title={at.type === 'missing' ? BY_LACK.find(([id]) => id === at.id)[2] : one.title ?? one.name} album={page === 'album' ? one : null} covers={page === 'album' ? undefined : one.albums} stack={kept?.stack}
              heading={page === 'set' ? <SetTitle name={one.name} naming={naming === one.id} onNaming={(yes) => setNaming(yes ? one.id : null)} onRename={(name) => sets.rename(one.id, name)} /> : undefined} from={fromRef.current}
              by={page === 'album' ? { name: one.artist, onOpen: artistOf(one) && (() => go(pageKey('artist', artistOf(one).id))) } : null}
              facts={page === 'album' ? [parseInt(one.year, 10) || null, one.genre] : [one.albums?.length > 1 && `${one.albums.length.toLocaleString('en-US')} albums`]}
              onFix={at.type === 'missing' ? openFixMenu : null} breaks={breaks} quiet={page === 'mix'} all={all} songs={songs} onBack={back} width={width} selection={selection} setLight={setLight} empty={page === 'set' ? 'No songs yet. Choose Add to Set in the menu of any song.' : page === 'favourites' ? 'Press the heart on a song to keep it here' : page === 'mix' ? mixWords : ''} {...(page === 'album' ? null : { sort: pageSort, firstSort, onSort: setPageSort, onSortMenu: (spot) => openSortMenu(spot, pageSort, setPageSort, firstSort) })}
              left={room.left} right={room.right} size={size} room={drawn ? { ...room, at: spotsRef.current.get(`${where} row`) ?? 0, onScroll: (x) => spotsRef.current.set(`${where} row`, x), on: onGrid } : null} on={onOneList} listProps={listProps} />
          ) : page === 'listen' ? (
            <Listen library={library} sets={mySets} visitors={visitors} byPath={byPath} song={currentTrack} isPlaying={isPlaying} source={queueSource} onPlaces={library1.onPlaces} size={size} left={room.left} right={room.right}
              choice={shelf} onChoice={setShelf} room={drawn ? room : null} setLight={setLight} onLit={setListenLit} on={onListen} />
          ) : page === 'care' ? (
            <Care library={library} onBack={back} onPlaces={library1.onPlaces} onOpen={(type, id) => go(pageKey(type, id))} />
          ) : page === 'albums' ? (
            <AlbumsPage {...library1} title={PAGES.albums} albums={gridAlbums} all={gridAll.length} kind={gridKind} onKind={setGridKind} sort={gridSort} onSortMenu={(spot) => openAlbumSort(spot, gridSort, setGridSort)} pad={wide ? 26 : 20}
              resetKey={`${gridKind} ${gridSort.field} ${gridSort.dir} ${query.trim()}`} {...grid} on={onGrid} />
          ) : page === 'artists' || page === 'genres' ? (
            <NamesPage key={page} {...library1} title={PAGES[page]} entries={shownNames} all={names.length} resetKey={query.trim()} {...grid} on={onNames}
              empty={page === 'artists' ? 'No song here names its artist' : 'No song here names its genre'} />
          ) : <SongsPage key={page} {...library1} title={PAGES[page]} all={all} songs={songs} sort={sort} onSort={setSort} onSortMenu={openSortMenu} width={width} selection={selection} on={onList} empty="" listProps={listProps} />}
          {wide && <div className="nx-grip" aria-hidden="true" />}
          {!counting && <PlayerBar {...shared}><UpNextButton on={nextBeside} onClick={on.upNext} onDrop={onList.queue} /><IconButton name="small" label="Small player" disabled={!currentTrack} onClick={on.small} /></PlayerBar>}
          {nextBeside && upNext}
          {fixPanel && <FixPanel key={`fix ${where}`} songs={fixSongs} all={songs.length} busy={!!fixing && !fixing.finished} over={!roomBeside} onChooseAll={selection.selectAll}
            onChange={async (paths, change) => { if (await changeMany(paths, change)) setFixAt(null); }} onClose={() => setFixAt(null)} />}
        </>}
      </SongDrag>

      {chilling && <Chill {...shared} artworkRgb={artworkRgb} isPlaying={isPlaying} hold={!!menu || !!picking || finding} onUp={setChillUp} onLeave={() => setChill(false)} />}
      {finding && <Finder library={library} places={everyPlace} onClose={() => setFinding(false)} onOpen={(x) => go(x.type === 'place' ? x.id : pageKey(x.type, x.id))} onShow={showSong}
        onAll={(text) => { if (page !== 'songs') go('songs'); setQuery(text); }} onPlay={(list, start, text) => startList(list, { start, source: { label: `“${text}”`, item: { type: 'page', key: 'songs' } } })} />}
      {menu && <Menu at={menu.at} items={menu.items} onClose={() => setMenu(null)} />}
      {picking && (
        <Picker at={picking.at} title={`Add ${picking.paths.length === 1 ? 'this song' : count(picking.paths.length)} to`} label="Set" placeholder="Type a name" createEmpty="New Set" createMark={<NewMark />}
          items={[...sets1].sort((a, b) => b.changedAt - a.changedAt).map((s) => { const shown = mySets.find((m) => m.id === s.id); return { id: s.id, label: s.name, mark: <Stack covers={shown.stack} />, note: count(shown.songs.length) }; })}
          onPick={(s) => addToSet(s.id, picking.paths)} onCreate={(text) => makeSet(text, picking.paths)} onClose={() => setPicking(null)} />
      )}
      {(welcome || counting) && <FirstRun adding={adding} busy={firstRun} trouble={firstRun ? null : libraryTrouble} onChoose={askForFiles} onStop={onAdd.stop} />}
      {fixing ? <FixCard fixing={fixing} on={onFixing} /> : adding && !counting && <AddCard adding={adding} on={onAdd} />}
      {toast && <Toast key={toast.id} text={toast.text ?? toast.msg} actions={toast.actions} />}
    </div>
  );
}
