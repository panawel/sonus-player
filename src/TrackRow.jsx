import { memo, useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Music, MoreVertical, Play, Pause, Mic2 } from 'lucide-react';
import cx from 'classnames';
import { formatTime, displayValueForColumn, ROW_HEIGHTS, ART_SIZES } from './trackUtils.js';
import { highlightParts } from './librarySearch.js';

// A cell's text with the Library search's matched words lit (`.search-hit`); plain text otherwise.
function Hit({ text, words }) {
  if (!words?.length || !text) return text;
  return highlightParts(String(text), words).map((p, i) => (p.hit ? <mark key={i} className="search-hit">{p.text}</mark> : p.text));
}

const TITLE_SIZE = { compact: 13, comfortable: 14 };
const SUB_SIZE = { compact: 11, comfortable: 12 };

// One combined two-line cell (Title/Artist or Album/Year). `flip` swaps which
// line is the bold primary — driven by the active sort field, so a list sorted
// by Artist reads artist-first.
function StackedCell({ top, bottom, flip, density, flexGrow, words }) {
  const primary = flip ? bottom : top;
  const secondary = flip ? top : bottom;
  return (
    <div style={{ flex: `${flexGrow} 1 0px`, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: density === 'compact' ? 1 : 2 }}>
      <div style={{ fontWeight: 600, fontSize: TITLE_SIZE[density], whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--text-primary)', transition: 'font-size 0.15s ease' }}>
        {primary ? <Hit text={primary} words={words} /> : <span style={{ opacity: 0.35 }}>—</span>}
      </div>
      {secondary ? (
        <div style={{ fontSize: SUB_SIZE[density], color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          <Hit text={secondary} words={words} />
        </div>
      ) : null}
    </div>
  );
}

// One Library-only extra column cell (Album/Bitrate/Year/Genre) — a single
// line, unlike StackedCell's two, and secondary-weight throughout since these
// are supplementary metadata, not the row's identity like Title.
function FlatCell({ value, flex, width, align, density, className, marginLeft, words }) {
  return (
    <div className={className} style={{
      ...(width ? { width, flexShrink: 0 } : { flex: `${flex} 1 0px`, minWidth: 0 }),
      ...(marginLeft ? { marginLeft } : {}),
      textAlign: align === 'right' ? 'right' : 'left',
      fontSize: SUB_SIZE[density] + 1,
      color: 'var(--text-secondary)',
      whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      fontVariantNumeric: align === 'right' ? 'tabular-nums' : undefined,
    }}>
      {value ? <Hit text={value} words={words} /> : <span style={{ opacity: 0.35 }}>—</span>}
    </div>
  );
}

// The playing row's marker in the leading column: three white bars that dance
// while the music plays and stand still while it is paused (replaces the track
// number, and the bars that used to dim the artwork).
function NowPlayingBars({ playing }) {
  return (
    <span className={cx('row-eq', { 'row-eq--paused': !playing })} aria-hidden="true">
      <i /><i /><i />
    </span>
  );
}

function TrackRowImpl({
  track, index,
  isCurrent, isPlaying, isSelected,
  density = 'compact',
  sortField = 'manual',
  leading = 'index',            // 'handle' | 'index'
  sortable = null,              // { setNodeRef, style, handleProps, isDragging } in drag mode
  showAlbum = true,
  // Library-only extended layout switch. null (default, every other caller)
  // keeps the classic lyrics + combined Duration/⋮ crossfade slot. Passing an
  // array (LIBRARY_EXTRA_COLUMNS slice, even an empty one at narrow widths)
  // switches to: lyrics, Duration, the extra columns, then a standalone ⋮
  // button pinned at the far right — see trackUtils.js.
  extraColumns = null,
  // the Library search's words, lit in the text cells (null / [] = no search)
  highlight = null,
  onRowClick, onRowDoubleClick, onPlayToggle, onRowMenu, onRowContextMenu,
}) {
  const [hovered, setHovered] = useState(false);
  const art = ART_SIZES[density];
  const extended = extraColumns !== null;
  const handleShown = leading === 'handle' && (hovered || !!sortable?.isDragging);

  return (
    <div
      ref={sortable?.setNodeRef}
      className={cx('track-row', { active: isCurrent, selected: isSelected, 'track-row--missing': track.missing })}
      title={track.missing ? 'File not found. It comes back when its drive is connected.' : undefined}
      style={{
        display: 'flex', alignItems: 'center', gap: 12,
        height: ROW_HEIGHTS[density],
        padding: '0 12px',
        borderRadius: 10,
        cursor: 'default',
        position: 'relative',
        ...(sortable?.style),
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={(e) => onRowClick?.(track, index, e)}
      onDoubleClick={() => onRowDoubleClick?.(track, index)}
      onMouseDown={(e) => {
        if (e.button !== 2) return;
        e.preventDefault();
        onRowMenu?.(track, index, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY, width: 0, height: 0 });
      }}
      onContextMenu={(e) => {
        // Belt for input paths that don't produce a button-2 mousedown
        // (notably macOS Ctrl+click). TrackList's guard makes the contextmenu
        // that immediately follows a handled right-button mousedown a no-op.
        e.preventDefault();
        onRowContextMenu?.(track, index, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY, width: 0, height: 0 });
      }}
    >
      {/* Leading: the position number (or the now-playing bars). In manual order
          the drag handle takes its place while the row is hovered or dragged:
          always mounted (a handle that unmounted mid-drag would end the drag),
          just invisible at rest. */}
      <div
        style={{
          width: 24, flexShrink: 0, alignSelf: 'stretch', position: 'relative',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: 'var(--text-secondary)',
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: handleShown ? 0 : 1, transition: 'opacity 0.12s ease' }}>
          {isCurrent
            ? <NowPlayingBars playing={isPlaying} />
            : <span style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums', opacity: hovered ? 0.9 : 0.55 }}>{index + 1}</span>}
        </span>
        {leading === 'handle' && (
          <div
            {...sortable?.handleProps}
            className="track-row-handle"
            style={{
              position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'grab', opacity: handleShown ? 1 : 0, transition: 'opacity 0.12s ease',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <GripVertical size={15} />
          </div>
        )}
      </div>

      {/* Artwork + play/pause overlay + EQ bars while playing */}
      <div style={{ position: 'relative', width: art, height: art, borderRadius: 6, background: 'var(--glass-active)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'hidden' }}>
        {track.thumb
          ? <img src={track.thumb} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} alt="" />
          : <Music size={density === 'compact' ? 14 : 18} color="var(--text-secondary)" />
        }
        {hovered && (
          <div
            style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
            onClick={(e) => { e.stopPropagation(); onPlayToggle?.(track, index); }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            {isCurrent && isPlaying
              ? <Pause size={density === 'compact' ? 15 : 18} fill="white" color="white" />
              : <Play size={density === 'compact' ? 14 : 17} fill="white" color="white" />}
          </div>
        )}
      </div>

      {/* Title / Artist — artist becomes primary when sorting by artist */}
      <StackedCell top={track.title} bottom={track.artist} flip={sortField === 'artist'} density={density} flexGrow={1.6} words={highlight} />

      {/* Album / Year — year is no longer a sortable field, so this cell never
          flips; album stays the primary line. */}
      {showAlbum && (
        <StackedCell top={track.album} bottom={track.year ? String(track.year) : ''} flip={false} density={density} flexGrow={1} words={highlight} />
      )}

      {/* Lyrics indicator */}
      <div style={{ width: 20, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {track.lyrics && <Mic2 size={12} color="var(--text-secondary)" />}
      </div>

      {extended ? (
        <>
          {/* Duration is its own column now that ⋮ no longer shares its slot. */}
          <FlatCell className="track-row-duration" value={formatTime(track.duration)} width={52} align="right" density={density} />

          {/* Library-only extra columns (Album/Bitrate/Year/Genre). The first
              one (Album) gets a little breathing room after the right-aligned
              Duration number, which otherwise reads as crowded against it. */}
          {extraColumns.map((col, i) => (
            <FlatCell key={col.id} value={displayValueForColumn(track, col.id)} flex={col.flex} width={col.width} align={col.align} density={density} marginLeft={i === 0 ? 20 : 0} words={highlight} />
          ))}

          {/* Row menu — pinned at the far right, hover-only, independent of Duration. */}
          <div style={{ width: 28, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <button
              className="clickable track-menu-btn"
              tabIndex={-1}
              style={{
                background: 'transparent', border: 'none', padding: 4, cursor: 'pointer',
                color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 4,
                opacity: hovered ? 1 : 0, transition: 'opacity 0.12s ease',
                pointerEvents: hovered ? 'auto' : 'none',
              }}
              onClick={(e) => { e.stopPropagation(); onRowMenu?.(track, index, e.currentTarget.getBoundingClientRect()); }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <MoreVertical size={15} />
            </button>
          </div>
        </>
      ) : (
        /* Duration ⇄ menu button — both mounted, crossfaded, zero layout shift */
        <div style={{ width: 52, flexShrink: 0, position: 'relative', height: '100%' }}>
          <span style={{
            position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)',
            fontSize: SUB_SIZE[density] + 1, color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums',
            opacity: hovered ? 0 : 1, transition: 'opacity 0.12s ease', pointerEvents: 'none',
          }}>
            {formatTime(track.duration)}
          </span>
          <button
            className="clickable track-menu-btn"
            tabIndex={-1}
            style={{
              position: 'absolute', right: 0, top: '50%', transform: 'translateY(-50%)',
              background: 'transparent', border: 'none', padding: 4, cursor: 'pointer',
              color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 4,
              opacity: hovered ? 1 : 0, transition: 'opacity 0.12s ease',
              pointerEvents: hovered ? 'auto' : 'none',
            }}
            onClick={(e) => { e.stopPropagation(); onRowMenu?.(track, index, e.currentTarget.getBoundingClientRect()); }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <MoreVertical size={15} />
          </button>
        </div>
      )}
    </div>
  );
}

export const TrackRow = memo(TrackRowImpl);

// dnd-kit wrapper used only in manual-order mode (≤5k tracks). Kept separate
// so TrackRow itself never calls useSortable — rows outside a DndContext
// (sorted mode, Details view) stay hook-free and cheap. A memoized component
// (not a render-prop) so its props are the same stable primitives as
// TrackRow's: parent re-renders skip it entirely; dnd context updates during
// an actual drag still reach it through useSortable's own subscription.
export const DraggableTrackRow = memo(function DraggableTrackRow(props) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: props.track.filePath });
  const sortable = {
    setNodeRef,
    style: {
      transform: CSS.Transform.toString(transform),
      transition,
      zIndex: isDragging ? 100 : undefined,
      opacity: isDragging ? 0.85 : undefined,
      boxShadow: isDragging ? '0 10px 30px rgba(0,0,0,0.5)' : undefined,
      background: isDragging ? 'var(--glass-bg)' : undefined,
      backdropFilter: isDragging ? 'blur(20px)' : undefined,
    },
    handleProps: { ...attributes, ...listeners },
    isDragging,
  };
  return <TrackRowImpl {...props} sortable={sortable} />;
});
