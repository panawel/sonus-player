// The sidebar's places as a menu, for a window too narrow for the sidebar.
export const placeItems = (groups, here, onGo, onAdd, onFind) => [
  ...groups.flatMap((g, i) => [i > 0 && '-', ...g.items.map((p) => ({ label: p.label, ...(p.onPick ? { onPick: p.onPick } : { checked: p.id === here, onPick: () => onGo(p.id) }) }))]),
  '-', { label: 'Search everything…', onPick: onFind }, { label: 'Add music…', onPick: onAdd },
].filter(Boolean);
