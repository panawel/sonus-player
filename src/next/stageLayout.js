// Where the cover sits in the new Now Playing, and where its light stays calm for the words. Pure.

// From this width the words or the song list stand beside the cover; below it, in front of it.
export const SIDE_MIN_WIDTH = 861;
// At this height or less there is only room for the song and its buttons.
export const SHORT_MAX_HEIGHT = 420;

// The looks of the song's own screen: the cover as the whole picture, framed, as a record, or its colour alone.
export const LOOKS = { full: 'Full Cover', framed: 'Framed', vinyl: 'Vinyl', minimal: 'Minimal' };
const TOP = 56, GAP = 34; // the room kept above a framed cover or a record, and between it and the title
const SMALLEST = 56;      // half its side: with less room it isn't there

export const layoutKind = (w, h) => (h <= SHORT_MAX_HEIGHT ? 'short' : w < SIDE_MIN_WIDTH ? 'column' : 'wide');

// Behind a full page of text (a list, a form) the whole picture is a dim, soft light of the cover's
// colours: no cover in focus, and its light held low everywhere (`q3` left of the window).
const PAGE = { focus: 0, q0: -1, q1: -0.5, q2: 1, q3: -0.3 };

// Behind the wall of covers the light is brighter: words there stand on glass.
const WALL = { ...PAGE, q2: 0.45, q3: 2 };

// Behind Listen the cover stands large at the right, over the shelf; while a cover of the shelf is
// pointed at (`listen-lit`) it is that one's light alone.
const LISTEN = { focus: 1, q0: 0.06, q1: 0.34, q2: 0.5, q3: 2 };

// Where the framed cover or the record stands: beside the words when nothing else is there, else above them.
function thing(kind, { w, h, panel, textTop, textLeft, textRight }) {
  const above = Math.min((textTop - TOP - GAP) / 2, h * 0.27);
  if (kind === 'column') { const os = Math.min(above, w * 0.4); return { ox: w / 2, oy: TOP + (textTop - TOP - GAP) / 2, os, fits: !panel && os >= SMALLEST }; }
  const os = Math.min(above, (textRight - textLeft) / 2);
  const over = { ox: textLeft + os, oy: textTop - GAP - os, os, fits: os >= SMALLEST };
  const beside = Math.min((w - textRight - 2 * TOP) / 2, h * 0.36);
  return !panel && (beside > os || !over.fits) && beside >= SMALLEST ? { ox: (textRight + w) / 2, oy: h / 2, os: beside, fits: true } : over;
}

// `page`: a page of text stands in front. `textTop`: where the song's title starts (css px from the top); the light is fully calm there.
// `textLeft`, `textRight`: the sides of the words.
export function stageLayout({ w, h, panel, page, look = 'full', textTop = h * 0.6, textLeft = 56, textRight = textLeft + Math.min(w * 0.46, 600) }) {
  if (page === 'wall') return { ax: w / 2, ay: h * 0.45, as: Math.max(w, h) * 0.6, ...WALL };
  if (page === 'listen') return layoutKind(w, h) === 'wide' ? { ax: w * 0.7, ay: h * 0.31, as: h * 0.36, ...LISTEN } : { ax: w / 2, ay: Math.min(w / 2, h * 0.3), as: Math.min(w / 2, h * 0.3), ...LISTEN, q0: 0.1, q1: 0.5 };
  if (page === 'listen-lit') return { ax: w / 2, ay: h * 0.45, as: Math.max(w, h) * 0.6, ...WALL };
  if (page) return { ax: w / 2, ay: h / 2, as: Math.max(w, h) * 0.6, ...PAGE };
  const kind = layoutKind(w, h);
  const y = Math.min(0.98, Math.max(0.02, textTop / h));
  const calm = { q0: y - (kind === 'short' ? 0.3 : 0.2), q1: y - 0.01, q2: 1, q3: 2 };
  if (kind === 'short') return { ax: w / 2, ay: h * 0.46, as: Math.max(w, h) / 2, focus: 1, ...calm };
  if (look !== 'full' && LOOKS[look]) {
    const { fits, ...at } = thing(kind, { w, h, panel, textTop, textLeft, textRight });
    const soft = { ax: w / 2, ay: h / 2, as: Math.max(w, h) / 2, focus: 0, ...at, disc: look === 'vinyl' ? 1 : 0, ...calm };
    const words = panel ? (kind === 'column' ? { q0: -1, q1: -0.5 } : { q3: 0.38 }) : null;
    return look === 'minimal' ? { ...soft, q0: -1, q1: -0.5, deep: 0.9 } : { ...soft, oa: fits ? 1 : 0, ...words };
  }
  if (kind === 'column') {
    const as = Math.max(w / 2, h * 0.42);
    return { ax: w / 2, ay: as, as, focus: 1, ...calm, ...(panel ? { q0: -1, q1: -0.5 } : null) };
  }
  return panel
    ? { ax: h / 2, ay: h / 2, as: h / 2, focus: 1, ...calm, q3: 0.38 }
    : { ax: w / 2, ay: h / 2, as: h / 2, focus: 1, ...calm };
}
