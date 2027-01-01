import { useLayoutEffect, useRef } from 'react';
import TrackList from '../TrackList.jsx';
import { ROW_HEIGHTS, SORT_FIELDS } from '../trackUtils.js';
import Icon from './icons.jsx';

const DENSITY = 'comfortable';

// The library's songs, beside the cover. The list itself is the one every screen uses (TrackList:
// only the rows in sight exist, so 20,000 songs cost what 20 do); only its clothes are new.
export default function NextSongs({ songs, total, query, onQuery, searchRef, words, sortApi, selection, currentTrack, isPlaying, showAlbum,
  onPlay, togglePlay, onShowMenu, onSortMenu, onRemove, onDragEnd, onAdd, virtualizerRef }) {
  const scrollRef = useRef(null);
  // Opens on the song that is playing.
  const openAt = useRef(null);
  if (openAt.current === null) {
    const i = songs.findIndex((t) => t.filePath === currentTrack?.filePath);
    openAt.current = i > 4 ? (i - 3) * ROW_HEIGHTS[DENSITY] : 0;
  }
  useLayoutEffect(() => { if (openAt.current && scrollRef.current) scrollRef.current.scrollTop = openAt.current; }, []);

  const { sort } = sortApi;
  const sortName = sort.field === 'manual' ? 'My order' : SORT_FIELDS.find((f) => f.id === sort.field)?.label ?? 'My order';
  return (
    <section className="nx-songs" aria-label="Songs">
      <header>
        <label className="nx-find">
          <Icon name="search" />
          <input ref={searchRef} value={query} onChange={(e) => onQuery(e.target.value)} placeholder={`Search ${total.toLocaleString('en-US')} ${total === 1 ? 'song' : 'songs'}`} aria-label="Search your songs" spellCheck={false} autoComplete="off"
            onKeyDown={(e) => { if (e.key !== 'Escape') return; e.stopPropagation(); if (query) onQuery(''); else e.currentTarget.blur(); }} />
          {query && <button aria-label="Clear search" onClick={() => { onQuery(''); searchRef.current?.focus(); }}><Icon name="close" /></button>}
        </label>
        <button className="nx-text" aria-haspopup="menu" title="Sort" onClick={(e) => onSortMenu(e.currentTarget.getBoundingClientRect())}>{sortName}</button>
        <button className="nx-b nx-b--plus" aria-label="Add music" title="Add music" onClick={onAdd}><Icon name="plus" /></button>
      </header>
      <div ref={scrollRef} className="nx-songs-scroll scrollable">
        <TrackList
          tracks={songs} currentTrack={currentTrack} isPlaying={isPlaying} density={DENSITY} selection={selection} sort={sort}
          playTrack={onPlay} togglePlay={togglePlay} onShowMenu={onShowMenu} onRemoveTracks={onRemove}
          canDrag={sortApi.isManual && !words && songs.length > 1 && songs.length <= 5000} onDragEnd={onDragEnd}
          scrollElRef={scrollRef} virtualizerRef={virtualizerRef} showAlbum={showAlbum} initialOffset={openAt.current} highlight={words} bottomPadding={24}
          emptyState={<p className="nx-none">No songs match “{query.trim()}”</p>}
        />
      </div>
    </section>
  );
}
