// The new design (View > New Design), growing beside the old one (App.jsx) until it replaces it.
// So far it is one screen, Now Playing: the song's cover melting into moving light (stage.js), its
// words or the song list beside it, and the controls. Everything that plays is the player's
// (usePlayer); like any shell, this must not repeat any of it. What it remembers is its own
// (`sonus.next`), and the old design's saved pages are left alone.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { arrayMove } from '@dnd-kit/sortable';
import './next.css';
import { usePlayer } from '../player/playerContext.js';
import { useTrackSort } from '../useTrackSort.js';
import { useTrackSelection } from '../useTrackSelection.js';
import { searchWords, trackMatchesWords } from '../librarySearch.js';
import { SORT_FIELDS, MANUAL_SORT } from '../trackUtils.js';
import { isRTL } from '../audioUtils.js';
import { coverCache, coverKey } from '../coverCache.js';
import LyricsSpotlight from '../LyricsSpotlight.jsx';
import AddTracksDialog from '../AddTracksDialog.jsx';
import { useStage } from './useStage.js';
import { layoutKind } from './stageLayout.js';
import { Seek, Buttons } from './NextControls.jsx';
import NextSongs from './NextSongs.jsx';
import NextMenu from './NextMenu.jsx';

const KEY = 'sonus.next';
const readSaved = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const TAGGABLE = ['.mp3', '.flac', '.wav'];

const useWindowSize = () => {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
};

export default function NextShell() {
  const {
    shellRef, visiblePathsRef, playQueueRef, forcedNextQueueRef, libraryRef, currentTrackRef, audioRef,
    library, setLibrary, currentTrack, setCurrentTrack, isPlaying, duration, toast, isStripMode,
    isShuffle, toggleShuffle, repeatMode, toggleRepeat,
    startList, playTracksNext, playNext, playPrev, togglePlay,
    handleSeekChange, handleSeekMouseDown, handleSeekMouseUp,
    visitors, addToLibrary, addTracks, removeTracks, setFavourite, buildSession, switchLook,
  } = usePlayer();
  const size = useWindowSize();
  const kind = layoutKind(size.w, size.h);

  // ── What stands beside the cover: 'lyrics', 'songs' or nothing ─────────────
  const [panel, setPanel] = useState(() => { const p = readSaved().panel; return p === 'lyrics' || p === null ? p : 'songs'; });
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ ...readSaved(), panel })); } catch { /* not remembered */ } }, [panel]);
  const hasLyrics = !!currentTrack?.lyrics?.trim();
  // A song without lyrics shows its cover whole; the next one with lyrics has them back.
  const shown = kind === 'short' ? null : !currentTrack ? (library.length ? 'songs' : null) : panel === 'lyrics' && !hasLyrics ? null : panel;

  // ── The song list: the library, sorted and searched ────────────────────────
  const sortApi = useTrackSort(library, { storageKey: 'sonus.librarySort' });
  const [query, setQuery] = useState('');
  const words = useMemo(() => { const w = searchWords(query); return w.length ? w : null; }, [query]);
  const visible = useMemo(() => (words ? sortApi.sorted.filter((t) => trackMatchesWords(t, words)) : sortApi.sorted), [sortApi.sorted, words]);
  visiblePathsRef.current = useMemo(() => visible.map((t) => t.filePath), [visible]);
  const selection = useTrackSelection(visible);
  const virtualizerRef = useRef(null);
  const searchRef = useRef(null);
  const openSongs = useCallback(() => setPanel('songs'), []);
  // A search is for finding one song: closing the list ends it (the list is also what plays on).
  useEffect(() => { if (shown !== 'songs') setQuery(''); }, [shown]);

  const revealTrack = useCallback((filePath, force) => {
    setTimeout(() => {
      const i = visiblePathsRef.current.indexOf(filePath);
      if (i >= 0) virtualizerRef.current?.scrollToIndex(i, { align: force ? 'center' : 'auto' });
    }, 50);
  }, [visiblePathsRef]);

  const playFromList = useCallback((track, isBack, tracks) => {
    startList(tracks?.length ? tracks : [track], { kind: 'library', start: track, isBack: !!isBack });
  }, [startList]);

  const onDragEnd = useCallback(({ active, over }) => {
    if (!active || !over || active.id === over.id) return;
    setLibrary((lib) => arrayMove(lib, lib.findIndex((t) => t.filePath === active.id), lib.findIndex((t) => t.filePath === over.id)));
  }, [setLibrary]);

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
  useEffect(() => {
    if (!pending) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setPending(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pending]);

  // ── The volume: this look's own. The old one has no control for it, so it gets full sound back ─
  const [volume, setVolume] = useState(() => { const v = readSaved().volume; return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1; });
  const loudRef = useRef(volume || 1);
  if (volume > 0) loudRef.current = volume;
  const path = currentTrack?.filePath;
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
    try { localStorage.setItem(KEY, JSON.stringify({ ...readSaved(), volume })); } catch { /* not remembered */ }
  }, [volume, path, audioRef]);
  useEffect(() => () => { if (audioRef.current) audioRef.current.volume = 1; }, [audioRef]);

  // ── The picture ────────────────────────────────────────────────────────────
  const canvasRef = useRef(null);
  const textRef = useRef(null);
  const getAudio = useCallback(() => audioRef.current, [audioRef]);
  const drawn = useStage({ canvasRef, textRef, track: currentTrack, isPlaying, active: !isStripMode, panel: shown, size, getAudio });
  // The covers a skip would land on, read ahead.
  useEffect(() => {
    if (!path) return undefined;
    const t = setTimeout(() => {
      const list = visiblePathsRef.current, i = list.indexOf(path);
      const near = [forcedNextQueueRef.current[0], ...(i >= 0 ? [list[(i + 1) % list.length], list[i - 1]] : [])].filter(Boolean);
      const byPath = new Map(libraryRef.current.filter((s) => near.includes(s.filePath)).map((s) => [s.filePath, s]));
      coverCache.prefetch(near.map((p) => byPath.get(p)).filter((s) => s?.thumb).map((s) => coverKey(s.filePath, s.thumb)));
    }, 1500);
    return () => clearTimeout(t);
  }, [path, visiblePathsRef, forcedNextQueueRef, libraryRef]);

  // ── Menus ──────────────────────────────────────────────────────────────────
  const [menu, setMenu] = useState(null); // { at, items }
  const songMenu = (paths, at, fromList) => {
    const byPath = new Map([...library, ...visitors, ...(currentTrack ? [currentTrack] : [])].map((t) => [t.filePath, t]));
    const songs = paths.map((p) => byPath.get(p)).filter(Boolean);
    if (!songs.length) return;
    const one = songs.length === 1 ? songs[0] : null;
    const guest = one && visitors.some((v) => v.filePath === one.filePath);
    const loved = songs.every((t) => t.favourite);
    const items = [
      fromList && { label: one ? 'Play next' : `Play ${songs.length} songs next`, onPick: () => playTracksNext(paths) },
      guest && { label: 'Add to library', onPick: () => addToLibrary(paths) },
      guest && visitors.length > 1 && { label: `Add all ${visitors.length.toLocaleString('en-US')} songs to library`, onPick: () => addToLibrary(visitors.map((v) => v.filePath)) },
      { label: loved ? 'Remove from Favourites' : 'Add to Favourites', onPick: () => setFavourite(paths, !loved) },
      one && !fromList && { label: 'Show in the song list', onPick: () => { setQuery(''); setPanel('songs'); revealTrack(one.filePath, true); } },
      one && '-',
      one && { label: 'Edit tags…', disabled: !TAGGABLE.some((x) => one.filePath.toLowerCase().endsWith(x)), onPick: () => window.electronAPI?.openTagEditor(one) },
      one && { label: 'Show in Finder', onPick: () => window.electronAPI?.revealInFolder(one.filePath) },
      one && { label: 'Search in YouTube', onPick: () => window.electronAPI?.openExternalUrl(`https://www.youtube.com/results?search_query=${encodeURIComponent([one.artist, one.title].filter(Boolean).join(' '))}`) },
      fromList && '-',
      fromList && { label: one ? 'Remove from library' : `Remove ${songs.length} songs from library`, danger: true, onPick: () => removeTracks(paths) },
    ].filter(Boolean);
    setMenu({ at, items });
  };
  const songMenuRef = useRef(songMenu);
  songMenuRef.current = songMenu;
  const onShowMenu = useCallback((paths, at) => songMenuRef.current(paths, at, true), []);
  const onSortMenu = (at) => {
    const { sort, setSort } = sortApi;
    const pick = (field) => () => setSort(field === 'manual' ? MANUAL_SORT : { field, dir: sort.field === field ? (sort.dir === 'asc' ? 'desc' : 'asc') : 'asc' });
    setMenu({ at, items: [
      { label: 'My order', checked: sort.field === 'manual', onPick: pick('manual') }, '-',
      ...SORT_FIELDS.map((f) => ({ label: `${f.label}${sort.field === f.id ? (sort.dir === 'asc' ? '' : ' (reversed)') : ''}`, checked: sort.field === f.id, onPick: pick(f.id) })),
    ] });
  };

  // ── Keys and menu items that belong to the screen ──────────────────────────
  const find = () => { setPanel('songs'); setTimeout(() => { searchRef.current?.focus(); searchRef.current?.select(); }, 30); };
  const findRef = useRef(find);
  findRef.current = find;
  const selectAllRef = useRef(null);
  selectAllRef.current = shown === 'songs' ? selection.selectAll : null;
  useEffect(() => {
    const offFind = window.electronAPI?.onFind?.(() => findRef.current());
    const offAll = window.electronAPI?.onSelectAll?.(() => {
      const el = document.activeElement;
      if (el?.matches?.('input:not([type=range]), textarea')) el.select();
      else selectAllRef.current?.();
    });
    return () => { offFind?.(); offAll?.(); };
  }, []);

  shellRef.current = {
    sorted: sortApi.sorted,
    visible,
    selectedPaths: () => selection.selectedPathsRef.current,
    revealTrack,
    onTracksRemoved: selection.prune,
    onOpened: () => {}, // the song that plays is always the one on show
    menu: {
      'add-music': askForFiles,
      'go-to-current': () => { const p = currentTrackRef.current?.filePath; if (!p) return; setQuery(''); setPanel('songs'); revealTrack(p, true); },
    },
  };

  // Test hooks, like App.jsx's: only when the page is loaded with ?test=1.
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('test')) return undefined;
    window.__sonusTest = {
      look: 'new', switchLook,
      setLibrary, getLibrary: () => libraryRef.current,
      setView: (v) => setPanel(v === 'library' ? 'songs' : v === 'now_playing' ? 'lyrics' : null), // (speed measurements)
      setPanel, setQuery,
      patchCurrentTrack: (patch) => setCurrentTrack((t) => (t ? { ...t, ...patch } : t)),
      openAddDialog: setPending,
      getSession: () => buildSession(),
      getQueue: () => ({ ...(playQueueRef.current || {}), playNext: [...forcedNextQueueRef.current] }),
    };
    return () => { delete window.__sonusTest; };
  }, [buildSession, forcedNextQueueRef, libraryRef, playQueueRef, setCurrentTrack, setLibrary, switchLook]);
  if (window.__sonusRenders) window.__sonusRenders.app++;

  const title = currentTrack?.title || (library.length ? 'Nothing playing' : 'Your music goes here');
  const artist = currentTrack ? currentTrack.artist || 'Unknown artist' : library.length ? 'Pick a song, or press play' : 'Drop songs or folders on this window';
  // Long titles are set smaller, so they stay whole in two or three lines.
  const long = title.length > 48 ? 'xl' : title.length > 24 ? 'l' : title.length > 13 ? 'm' : 's';

  return (
    <div className="nx" data-kind={kind} data-panel={shown ?? 'none'} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <canvas ref={canvasRef} className="nx-stage" aria-hidden="true" />
      {!drawn && currentTrack?.thumb && <img className="nx-plain" src={currentTrack.thumb} alt="" />}

      <section className="nx-now" aria-label="Now playing">
        <div ref={textRef} className="nx-words">
          <div key={path ?? 'none'} className="nx-words-in">
            <h1 dir="auto" data-long={long} title={title}>{title}</h1>
            <p dir="auto">{artist}</p>
          </div>
          {!library.length && !currentTrack && <button className="nx-add" onClick={askForFiles}>Add music</button>}
        </div>
        {(library.length > 0 || currentTrack) && <>
        <Seek duration={currentTrack ? duration : 0} disabled={!currentTrack} onChange={handleSeekChange} onDown={handleSeekMouseDown} onUp={handleSeekMouseUp} />
        <Buttons
          hasTrack={!!currentTrack} isPlaying={isPlaying} isShuffle={isShuffle} repeatMode={repeatMode} favourite={!!currentTrack?.favourite}
          panel={shown} hasLyrics={hasLyrics} volume={volume}
          onPlay={togglePlay} onNext={() => playNext(false)} onPrevious={playPrev} onShuffle={toggleShuffle} onRepeat={toggleRepeat}
          onFavourite={() => setFavourite([path], !currentTrack.favourite)}
          onLyrics={() => setPanel(shown === 'lyrics' ? null : 'lyrics')}
          onSongs={() => (shown === 'songs' && currentTrack ? setPanel(null) : openSongs())}
          onMore={(e) => songMenu([path], e.currentTarget.getBoundingClientRect(), false)}
          onVolume={setVolume} onMute={() => setVolume(volume > 0 ? 0 : loudRef.current)}
        />
        </>}
      </section>

      {shown === 'lyrics' && (
        <section className="nx-lyrics" aria-label="Lyrics" key={path}>
          <LyricsSpotlight text={currentTrack.lyrics} rtl={isRTL(currentTrack.lyrics)} scrollClassName="scrollable" />
        </section>
      )}
      {shown === 'songs' && library.length > 0 && (
        <NextSongs songs={visible} total={library.length} query={query} onQuery={setQuery} searchRef={searchRef} words={words} sortApi={sortApi} selection={selection}
          currentTrack={currentTrack} isPlaying={isPlaying} showAlbum={size.w >= 1360} onPlay={playFromList} togglePlay={togglePlay}
          onShowMenu={onShowMenu} onSortMenu={onSortMenu} onRemove={removeTracks} onDragEnd={onDragEnd} onAdd={askForFiles} virtualizerRef={virtualizerRef} />
      )}

      {menu && <NextMenu at={menu.at} items={menu.items} onClose={() => setMenu(null)} />}
      {pending && (
        <AddTracksDialog tracks={pending} compact={kind === 'short'} hasCurrentTrack={!!currentTrack}
          onResolve={(action) => { const tracks = pending; setPending(null); if (action !== 'cancel') addTracks(action, tracks); }} />
      )}
      {toast && <div className="nx-toast" role="status">{toast.msg}</div>}
    </div>
  );
}
