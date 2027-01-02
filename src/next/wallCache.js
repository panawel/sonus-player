// Small covers on the graphics card: one texture with a layer for each, filled as they come into view
// and reused for others once out of it. All of it is given back by free().
import { coverFromName } from './coverImage.js';

export const COVER_SIZE = 256;
const LEVELS = 7; // 256 down to 4
const LOADING = 6;  // read at the same time
const UPLOAD_MS = 4; // given to the card in one frame, for about this long

const hebrew = (s) => /[\u0590-\u08ff]/.test(s);

// An album without a picture: its own soft colours, with its name on them.
function drawNamed(x, { title, artist, light }) {
  const S = COVER_SIZE, m = 22;
  x.drawImage(coverFromName(light).source, 0, 0, S, S);
  const rtl = hebrew(title);
  x.direction = rtl ? 'rtl' : 'ltr';
  x.textAlign = 'start';
  x.textBaseline = 'top';
  x.fillStyle = '#fff';
  x.font = '800 32px -apple-system, "SF Pro Display", "SF Hebrew", sans-serif';
  const lines = [];
  let line = '';
  for (const word of String(title).split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && x.measureText(next).width > S - m * 2) { lines.push(line); line = word; } else line = next;
  }
  lines.push(line);
  if (lines.length > 4) lines.splice(3, lines.length, `${lines[3]}…`);
  lines.forEach((l, i) => x.fillText(l, rtl ? S - m : m, m + i * 36, S - m * 2));
  x.font = '600 19px -apple-system, "SF Pro Display", "SF Hebrew", sans-serif';
  x.globalAlpha = 0.85;
  x.direction = hebrew(artist) ? 'rtl' : 'ltr';
  x.textAlign = rtl ? 'right' : 'left';
  x.fillText(artist, rtl ? S - m : m, S - m - 19, S - m * 2);
  x.globalAlpha = 1;
}

/** `wake`: a cover has arrived. */
export function createCovers(gl, slots, wake) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, LEVELS, gl.RGBA8, COVER_SIZE, COVER_SIZE, slots);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const sheet = document.createElement('canvas');
  sheet.width = COVER_SIZE; sheet.height = COVER_SIZE * 1.5;
  const x = sheet.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';

  const held = new Map();    // id -> { layer, used, at }
  const spare = Array.from({ length: slots }, (_, i) => slots - 1 - i);
  const loading = new Set(), arrived = [];
  let frame = 0, gone = false;

  const fetchCover = async (album) => {
    let picture = null;
    try {
      const whole = await createImageBitmap(await (await fetch(album.thumb)).blob());
      const side = Math.min(whole.width, whole.height);
      picture = await createImageBitmap(whole, (whole.width - side) >> 1, (whole.height - side) >> 1, side, side, { resizeWidth: COVER_SIZE, resizeHeight: COVER_SIZE, resizeQuality: 'high' });
      whole.close();
    } catch { /* (its thumbnail cannot be read: named instead) */ }
    if (gone) { picture?.close(); return; }
    arrived.push({ album, picture });
    wake();
  };

  // One cover and its smaller copies. They are made here, since asking the card for them would make
  // every other cover's again too.
  const put = ({ album, picture }, now) => {
    let layer = spare.pop();
    if (layer === undefined) {
      let oldest = null;
      for (const [id, h] of held) if (h.used < frame && (!oldest || h.used < held.get(oldest).used)) oldest = id;
      if (!oldest) { picture?.close(); return; }
      layer = held.get(oldest).layer;
      held.delete(oldest);
    }
    x.fillStyle = '#15161a';
    x.fillRect(0, 0, COVER_SIZE, COVER_SIZE);
    if (picture) { x.drawImage(picture, 0, 0); picture.close(); } else drawNamed(x, album);
    const places = [[0, 0]];
    let fromX = 0, fromY = 0, toX = 0;
    for (let l = 1; l < LEVELS; l++) {
      const s = COVER_SIZE >> l;
      x.drawImage(sheet, fromX, fromY, s * 2, s * 2, toX, COVER_SIZE, s, s);
      places.push([toX, COVER_SIZE]);
      fromX = toX; fromY = COVER_SIZE; toX += s;
    }
    const data = x.getImageData(0, 0, COVER_SIZE, sheet.height).data;
    const px = new Uint8Array(data.buffer);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, COVER_SIZE);
    gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, sheet.height);
    places.forEach(([px0, py0], l) => {
      const s = COVER_SIZE >> l;
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, px0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, py0);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, layer, s, s, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    });
    for (const p of [gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS]) gl.pixelStorei(p, 0);
    held.set(album.id, { layer, used: frame, at: now });
  };

  return {
    tex, slots,
    /** The albums in view, the most wanted first. Returns whether covers are still to be given to the card. */
    want(albums, now) {
      frame++;
      const wanted = new Set();
      for (const a of albums) {
        wanted.add(a.id);
        const h = held.get(a.id);
        if (h) h.used = frame;
      }
      for (const from = performance.now(); arrived.length && performance.now() - from < UPLOAD_MS;) {
        const next = arrived.shift();
        loading.delete(next.album.id);
        if (!wanted.has(next.album.id) || held.has(next.album.id)) { next.picture?.close(); continue; }
        put(next, now);
      }
      for (const a of albums) {
        if (loading.size >= LOADING) break;
        if (held.has(a.id) || loading.has(a.id)) continue;
        loading.add(a.id);
        if (a.thumb) fetchCover(a); else arrived.push({ album: a, picture: null });
      }
      return arrived.length > 0;
    },
    get: (id) => held.get(id),
    /** A cover that changed is read again. */
    forget(id) { const h = held.get(id); if (h) { spare.push(h.layer); held.delete(id); } },
    count: () => held.size,
    free() {
      gone = true;
      arrived.forEach((a) => a.picture?.close());
      arrived.length = 0;
      held.clear();
      gl.deleteTexture(tex);
    },
  };
}
