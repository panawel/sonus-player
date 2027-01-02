import { useEffect, useRef, useState } from 'react';
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useDndContext, useSensor, useSensors } from '@dnd-kit/core';
import { Thumb } from './SongRow.jsx';

class LeftButton extends PointerSensor {
  static activators = [{ eventName: 'onPointerDown', handler: ({ nativeEvent: e }) => e.button === 0 && !e.ctrlKey }];
}
// What is carried hangs beside the pointer, wherever on the row it was picked up.
const atPointer = ({ activatorEvent: e, activeNodeRect: r, transform }) => (e && r ? { ...transform, x: transform.x + e.clientX - r.left + 14, y: transform.y + e.clientY - r.top + 10 } : transform);

// dnd-kit's own answer to "over what?" is as old as the last drawing: songs let go in the same moment as
// they got there were lost. So the places are kept, and asked where the pointer really was.
function Places({ to }) {
  to.current = useDndContext().droppableContainers;
  return null;
}

// The one place songs are dragged in: it stands above every list and the sidebar, so a song can go
// from any to any. `chosen()`: the paths chosen now; taking hold of one of them takes them all.
// A row that is not from a page's own list says what it carries (`paths` in its data).
// Whatever accepts songs is a droppable whose data has `onDrop(paths, dragged)`, `dragged` being the row's own data; the list itself puts them
// between its rows (SongList.jsx).
export default function SongDrag({ chosen, children }) {
  const sensors = useSensors(useSensor(LeftButton, { activationConstraint: { distance: 6 } }));
  const [held, setHeld] = useState(null); // { song, paths }
  const placesRef = useRef(null), upRef = useRef(null);
  useEffect(() => {
    const up = (e) => { upRef.current = { x: e.clientX, y: e.clientY }; };
    window.addEventListener('pointerup', up, true); // (before dnd-kit hears it)
    return () => window.removeEventListener('pointerup', up, true);
  }, []);
  const target = () => placesRef.current?.getEnabled().find(({ node, data }) => {
    const r = data.current?.onDrop && node.current?.getBoundingClientRect(), p = upRef.current;
    return r && p && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
  })?.data.current;
  const heldRef = useRef(null);
  const hold = (h) => { heldRef.current = h; setHeld(h); };
  const take = ({ active }) => {
    const c = chosen(), d = active.data.current;
    const paths = d.paths ?? (c.includes(active.id) ? c : [active.id]);
    hold({ song: d.song, paths });
  };
  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={take} onDragCancel={() => hold(null)}
      onDragEnd={({ active }) => { const paths = heldRef.current?.paths; hold(null); if (paths) target()?.onDrop(paths, active.data.current); }}>
      <Places to={placesRef} />
      {children}
      <DragOverlay dropAnimation={null} modifiers={[atPointer]} style={{ pointerEvents: 'none', zIndex: 25 }}>
        {held && <div className="nx-carried" data-many={held.paths.length > 1 || undefined}><Thumb song={held.song} /><b dir="auto">{held.paths.length > 1 ? `${held.paths.length.toLocaleString('en-US')} songs` : held.song.title}</b></div>}
      </DragOverlay>
    </DndContext>
  );
}
