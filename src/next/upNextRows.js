// Where things stand in Up next, and what moving a song there means. Pure, in css px from the top of
// its list: a note (sometimes), the songs added under their heading, then the rest of the list under its own.
export const ROW = 60;
export const HEAD = 44;
export const NOTE = 40;
export const PAD = 4;

/** `note`: a line stands above everything. `added`, `list`: how many songs each part has. */
export function layoutOf({ added, list, note = false }) {
  const addedHead = PAD + (note ? NOTE : 0);
  const addedTop = addedHead + (added ? HEAD : 0);
  const listHead = addedTop + added * ROW;
  const listTop = listHead + (list ? HEAD : 0);
  return { added, list, addedHead, addedTop, listHead, listTop, end: listTop + list * ROW };
}
export const topOf = (l, i) => (i < l.added ? l.addedTop + i * ROW : l.listTop + (i - l.added) * ROW);

/** What a song let go at `y` would stand before: { to, i } (i: in its part), and where the line goes. */
export function placeAt(l, y) {
  const near = (top, count) => Math.max(0, Math.min(count, Math.round((y - top) / ROW)));
  if (!l.list || y < l.listHead + HEAD / 2) { const i = near(l.addedTop, l.added); return { to: 'added', i, line: l.addedTop + i * ROW }; }
  const i = near(l.listTop, l.list);
  return { to: 'list', i, line: l.listTop + i * ROW };
}

/**
 * ⌥↑ or ⌥↓ on row `i` of both parts together (`rows`: { part, path }): the move for the player, or null
 * at an end. At the edge of a part it goes over into the other one, if that has songs.
 */
export function stepMove(rows, i, step) {
  const row = rows[i], over = rows[i + step];
  if (!row || !over) return null;
  const move = { paths: [row.path], from: row.part, to: over.part };
  if (over.part !== row.part) return { ...move, before: step < 0 ? null : over.path };
  const next = step < 0 ? over : rows[i + 2];
  return { ...move, before: next?.part === row.part ? next.path : null };
}
