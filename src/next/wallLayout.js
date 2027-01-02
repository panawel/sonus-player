// Where every cover of the wall stands. The wall is the inside of a cylinder around the viewer: columns
// go round it, rows go down. Places are in columns, sizes in css px. Pure; wall.js draws the same sums.
const PITCH = 2.24;               // from one cover's centre to the next, in halves of a cover
export const MAX_ANGLE = 1.25;    // past this a cover faces away: not drawn
const PICK_ANGLE = 1.2;
const LIFT = 46;                  // the cover pointed at comes this much nearer
export const GROW = 1.13;         // and this much larger

/** `left`: where the sidebar ends; `top` and `bottom`: the height taken by the bars there. `row`: one row, however many. */
export function wallLayout({ w, h, left = 0, right = 0, top = 0, bottom = 0, row = false, count }) {
  const across = Math.max(200, w - left - right), open = Math.max(120, h - top - bottom);
  const narrow = across < 620;
  const shape = (rows, half) => {
    const g = { w, h, rows, half, cx: left + across / 2, cy: top + open / 2, radius: across * (narrow ? 1.1 : 0.72), persp: across * 0.3, columns: Math.ceil(count / rows), count };
    g.angle = half * PITCH / g.radius;
    // how many columns from the middle a cover can stand and still be seen whole
    let lo = 0, hi = Math.min(PICK_ANGLE / g.angle, g.columns);
    for (let i = 0; i < 24; i++) { const d = (lo + hi) / 2, p = project(g, d, 0, 0, 0); if (p.x - g.cx + p.s <= across / 2 - (narrow ? 10 : 22)) lo = d; else hi = d; }
    g.reach = lo;
    const start = lo, end = g.columns - 1 - lo;
    g.first = end <= start ? (g.columns - 1) / 2 : start;
    g.last = end <= start ? g.first : end;
    g.open = open;
    // looking up or down just far enough to see the outer rows whole
    g.lean = leanToSee(g, (rows - 1) / 2, lo);
    return g;
  };
  if (row) return shape(1, Math.max(40, Math.min(132, open * 0.37, across * 0.16)));
  // A small library gets fewer rows of larger covers, never the same cover twice.
  const one = shape(1, Math.max(56, Math.min(150, open * 0.28, across * 0.36 / Math.max(1, count))));
  if (one.columns <= 2 * one.reach + 1.01) return one;
  const three = shape(3, Math.max(50, Math.min(140, open / 6.9, across * 0.36 / Math.max(1, Math.ceil(count / 3)))));
  if (three.columns <= 2 * three.reach + 1.01) return three;
  return shape(5, Math.max(58, Math.min(140, h * 0.108, across * 0.17)));
}

/** A cover's middle and half its size on screen. `row` counts from the middle one; `near`: 0..1, pointed at. */
export function project(g, column, row, rot, lean, near = 0) {
  const a = (column - rot) * g.angle;
  const depth = g.radius + g.persp;
  const z = (Math.cos(a) * g.radius - near * LIFT + g.persp) / depth;
  return { x: g.cx + Math.sin(a) * g.radius / z, y: g.cy + (row - lean) * g.half * PITCH / z, s: g.half * (1 + (GROW - 1) * near) / z, a };
}
/** How far to look down (or up) for a cover of this row to stand clear of the bars, `off` columns from the middle. */
export function leanToSee(g, row, off) {
  const { s } = project(g, off, 0, 0, 0, 1), z = s / (g.half * GROW);
  return Math.sign(row) * Math.max(0, Math.abs(row) - (g.open / 2 - 6 - s) / (g.half * PITCH * z));
}
export const placeOf = (g, i) => ({ column: Math.floor(i / g.rows), row: (i % g.rows) - (g.rows - 1) / 2 });
export const indexAt = (g, column, row) => { const i = column * g.rows + row + (g.rows - 1) / 2; return column >= 0 && Math.abs(row) <= (g.rows - 1) / 2 && i < g.count ? i : -1; };

/** The cover under a point, or -1. */
export function pick(g, x, y, rot, lean) {
  const span = Math.ceil(PICK_ANGLE / g.angle), mid = Math.round(rot);
  for (let d = 0; d <= span; d++) {
    for (const c of d ? [mid - d, mid + d] : [mid]) {
      if (Math.abs(c - rot) * g.angle > PICK_ANGLE) continue; // (beyond it, covers behind the viewer would match)
      for (let r = -(g.rows - 1) / 2; r <= (g.rows - 1) / 2; r++) {
        const i = indexAt(g, c, r);
        if (i < 0) continue;
        const p = project(g, c, r, rot, lean);
        if (Math.abs(x - p.x) < p.s * Math.cos(p.a) && Math.abs(y - p.y) < p.s) return i;
      }
    }
  }
  return -1;
}

/** Past an end the wall gives a little, and comes back when let go. */
export const soften = (g, rot) => (rot < g.first ? g.first - (g.first - rot) * 0.3 : rot > g.last ? g.last + (rot - g.last) * 0.3 : rot);
export const keepIn = (g, rot) => Math.max(g.first, Math.min(g.last, rot));
/** How far to look up (-) or down (+) for a pointer at this height: not at all around the middle. */
export function leanFor(g, y) {
  const t = Math.max(-1, Math.min(1, (y - g.cy) / (g.h / 2 * 0.8))), k = Math.max(0, (Math.abs(t) - 0.3) / 0.7);
  return Math.sign(t) * k * k * (3 - 2 * k) * g.lean;
}
/** Columns drawn on each side of the middle. */
export const spread = (g) => Math.ceil(MAX_ANGLE / g.angle);
