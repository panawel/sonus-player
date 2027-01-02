import { Fragment } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { Button } from './ui/Button.jsx';
import Icon from './ui/Icon.jsx';

// The places, as plain data: groups of { title, items: [{ id, label, mark, onDrop, onPick, onMenu }] }. A
// narrow window shows the same ones as a menu (placeItems). `mark`: what stands before its name.
// `onDrop(paths)`: songs can be dropped on it. `onPick`: it is a button, not a place to go. `onMenu(at)`.
function Place({ place, here, onGo }) {
  const { setNodeRef, isOver } = useDroppable({ id: `place-${place.id}`, disabled: !place.onDrop, data: { onDrop: place.onDrop } });
  return (
    <button ref={setNodeRef} className="nx-place" data-place={place.id} data-over={isOver || undefined} aria-current={here ? 'page' : undefined} onClick={() => (place.onPick ? place.onPick() : onGo(place.id))}
      onContextMenu={place.onMenu && ((e) => { e.preventDefault(); place.onMenu({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }); })}>
      {place.mark}<span dir="auto">{place.label}</span>
    </button>
  );
}

export default function Sidebar({ groups, here, onGo, onAdd, onFind }) {
  return (
    <nav className="nx-side nx-glass" aria-label="Library">
      <button className="nx-place nx-place--find" aria-haspopup="dialog" aria-keyshortcuts="Meta+K" onClick={onFind}><Icon name="search" /><span>Search</span><kbd aria-hidden="true">⌘K</kbd></button>
      <div className="nx-places scrollable">
        {groups.map((g, i) => <Fragment key={g.title ?? i}>{g.title && <h2>{g.title}</h2>}{g.items.map((p) => <Place key={p.id} place={p} here={p.id === here} onGo={onGo} />)}</Fragment>)}
      </div>
      <Button onClick={onAdd}>Add music</Button>
    </nav>
  );
}
