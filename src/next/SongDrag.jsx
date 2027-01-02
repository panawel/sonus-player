import { useRef, useState } from 'react';
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useSensor, useSensors } from '@dnd-kit/core';
import { Thumb } from './SongRow.jsx';

class LeftButton extends PointerSensor {
  static activators = [{ eventName: 'onPointerDown', handler: ({ nativeEvent: e }) => e.button === 0 && !e.ctrlKey }];
}
// What is carried hangs beside the pointer, wherever on the row it was picked up.
const atPointer = ({ activatorEvent: e, activeNodeRect: r, transform }) => (e && r ? { ...transform, x: transform.x + e.clientX - r.left + 14, y: transform.y + e.clientY - r.top + 10 } : transform);

// The one place songs are dragged in: it stands above every list and the sidebar, so a song can go
// from any to any. `chosen()`: the paths chosen now; taking hold of one of them takes them all.
// A row that is not from a page's own list says what it carries (`paths` in its data).
// Whatever accepts songs is a droppable whose data has `onDrop(paths, dragged)`, `dragged` being the row's own data; the list itself puts them
// between its rows (SongList.jsx).
export default function SongDrag({ chosen, children }) {
  const sensors = useSensors(useSensor(LeftButton, { activationConstraint: { distance: 6 } }));
  const [held, setHeld] = useState(null); // { song, paths }
  const heldRef = useRef(null);
  const hold = (h) => { heldRef.current = h; setHeld(h); };
  const take = ({ active }) => {
    const c = chosen(), d = active.data.current;
    const paths = d.paths ?? (c.includes(active.id) ? c : [active.id]);
    hold({ song: d.song, paths });
  };
  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={take} onDragCancel={() => hold(null)}
      onDragEnd={({ active, over }) => { const paths = heldRef.current?.paths; hold(null); if (paths) over?.data.current?.onDrop?.(paths, active.data.current); }}>
      {children}
      <DragOverlay dropAnimation={null} modifiers={[atPointer]} style={{ pointerEvents: 'none', zIndex: 25 }}>
        {held && <div className="nx-carried" data-many={held.paths.length > 1 || undefined}><Thumb song={held.song} /><b dir="auto">{held.paths.length > 1 ? `${held.paths.length.toLocaleString('en-US')} songs` : held.song.title}</b></div>}
      </DragOverlay>
    </DndContext>
  );
}
