import { useMemo } from 'react';
import { summarizeTracks, formatTotalDuration } from '../trackUtils.js';
import { useFavourites } from '../player/favourites.js';
import { Button, IconButton } from './ui/Button.jsx';
import PageHeader from './PageHeader.jsx';
import SongList, { Headings } from './SongList.jsx';
import { columnsFor, sortLabel } from './songs.js';

const count = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'song' : 'songs'}`;

// Two or more chosen: what can be done with them, in the header's place.
export function Chosen({ songs, on }) {
  const seconds = songs.reduce((s, t) => s + (Number(t.duration) || 0), 0);
  const favourites = useFavourites();
  const loved = songs.every((t) => favourites.has(t.filePath));
  const paths = () => songs.map((t) => t.filePath);
  return (
    <div className="nx-chosen" role="toolbar" aria-label={`${count(songs.length)} chosen`}>
      <b>{count(songs.length)}</b><span>{formatTotalDuration(seconds)}</span>
      <Button kind="main" onClick={() => on.play(songs)}>Play</Button>
      <Button onClick={() => on.playNext(paths())}>Play next</Button>
      <Button onClick={() => on.heart(paths(), !loved)}>{loved ? 'Unfavourite' : 'Favourite'}</Button>
      <IconButton name="more" label="More" aria-haspopup="menu" onClick={(e) => on.menu(paths(), e.currentTarget.getBoundingClientRect())} />
      <IconButton name="close" label="Clear the selection" onClick={on.clear} />
    </div>
  );
}

// A page of songs: its name, its order, its search, and the list. `songs`: as shown; `all`: before the
// search. `listProps` go to the list as they are.
export default function SongsPage({ title, all, songs, query, onQuery, searchRef, sort, onSort, onSortMenu, onPlaces, width, selection, empty, on, listProps }) {
  const columns = useMemo(() => columnsFor(width), [width]);
  const chosen = useMemo(() => (selection.selected.size > 1 ? all.filter((t) => selection.selected.has(t.filePath)) : []), [all, selection.selected]);
  const toList = () => { selection.selectSingle(0); document.querySelector('.nx-list')?.focus({ preventScroll: true }); };
  return (
    <main className="nx-page nx-page-in" aria-label={title} data-choosing={chosen.length > 1 || undefined}>
      <PageHeader title={title} count={query.trim() ? `${songs.length.toLocaleString('en-US')} of ${count(all.length)}` : summarizeTracks(all)} onPlaces={onPlaces} query={query} onQuery={onQuery} searchRef={searchRef}
        onLeave={() => document.querySelector('.nx-list')?.focus({ preventScroll: true })} onDown={(play) => { if (!songs.length) return false; toList(); if (play) on.playFrom(songs[0]); return true; }}>
        <button className="nx-drop nx-drop--sort" aria-haspopup="menu" title="Sort" onClick={(e) => onSortMenu(e.currentTarget.getBoundingClientRect())}>{sortLabel(sort)}</button>
      </PageHeader>
      {chosen.length > 1 && <Chosen songs={chosen} on={on} />}
      {songs.length > 0 && <Headings sort={sort} onSort={onSort} columns={columns} />}
      <SongList {...listProps} label={title} songs={songs} columns={columns} selection={selection} onPlay={on.playFrom} onMenu={on.menu} onHeart={on.heart}
        empty={<p className="nx-none">{query.trim() ? `Nothing matches “${query.trim()}”` : empty}</p>} />
    </main>
  );
}
