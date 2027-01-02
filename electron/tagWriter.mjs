// Writes the Tag Editor's fields into MP3, FLAC and WAV files. Electron-free, so
// vitest covers it directly.
//
// The rule: a save changes only what the user changed. The editor sends its whole
// form, so each value is first compared with the file (changedFields), and only the
// ones that differ are written. Every other frame, comment and picture is copied
// across byte for byte. Rebuilding the tags from the form instead is what used to
// erase ReplayGain, MusicBrainz ids, sort names and custom fields.
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import * as mm from 'music-metadata';
import NodeID3 from 'node-id3';
import { pictureToDataUrl } from './artwork.mjs';
import { planLyrics, readLyrics } from './lyrics.mjs';
import { createSafeSaver } from './safeSave.mjs';

const text = (v) => (v == null ? '' : String(v).trim());

// The editor's text fields, from what music-metadata read in a file. The library index uses the same
// mapping, so what the form was filled with compares equal to what is read here.
export function readTagFields(metadata) {
  const { common } = metadata;
  const comment = common.comment?.[0];
  const num = (v) => (v != null ? String(v) : '');
  return {
    title: common.title || '',
    artist: common.artist || '',
    album: common.album || '',
    albumArtist: common.albumartist || '',
    year: common.year || '',
    genre: common.genre ? common.genre.join(', ') : '',
    trackNumber: num(common.track?.no),
    trackTotal: num(common.track?.of),
    discNumber: num(common.disk?.no),
    discTotal: num(common.disk?.of),
    composer: common.composer?.[0] || '',
    comment: (typeof comment === 'string' ? comment : comment?.text) || '',
    bpm: common.bpm ? String(Math.round(common.bpm)) : '',
    lyrics: readLyrics(metadata).text,
  };
}

function parsePicture(dataUrl) {
  const m = /^data:([A-Za-z0-9.+/-]+);base64,(.+)$/.exec(dataUrl);
  if (!m) throw new Error('Unreadable cover picture');
  return { mime: m[1], data: Buffer.from(m[2], 'base64') };
}

// What the form changes in this file: { field: new value }, '' (or null for the
// picture) meaning "remove". A field the form doesn't send is never touched.
export function changedFields(metadata, tags) {
  const { common } = metadata;
  const current = readTagFields(metadata);
  const out = {};
  const differs = (f) => f in tags && text(tags[f]) !== text(current[f]);

  for (const f of ['title', 'artist', 'album', 'albumArtist', 'year', 'genre', 'comment', 'bpm', 'lyrics']) {
    if (differs(f)) out[f] = text(tags[f]) === '' ? '' : String(tags[f]);
  }
  // The form shows the first composer only; the others stay.
  if (differs('composer')) {
    out.composer = text(tags.composer) === '' ? [] : [String(tags.composer), ...(common.composer ?? []).slice(1)];
  }
  // Number and total are one value in the file ("4/12").
  for (const [key, no, of] of [['track', 'trackNumber', 'trackTotal'], ['disc', 'discNumber', 'discTotal']]) {
    if (!differs(no) && !differs(of)) continue;
    const n = text(no in tags ? tags[no] : current[no]);
    const t = text(of in tags ? tags[of] : current[of]);
    out[key] = n && t ? `${n}/${t}` : (n || t);
  }
  if ('picture' in tags) {
    const shown = common.picture?.length ? pictureToDataUrl(common.picture[0]) : null;
    if ((tags.picture ?? null) !== shown) out.picture = tags.picture ? parsePicture(tags.picture) : null;
  }
  return out;
}

// ── ID3v2 (MP3, and the `id3 ` chunk of a WAV) ────────────────────────────────

const syncsafe = (b, o) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);

function toSyncsafe(n) {
  return Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
}

// Undo unsynchronisation: every FF 00 stands for FF.
function resync(buf) {
  const out = Buffer.alloc(buf.length);
  let n = 0;
  for (let i = 0; i < buf.length; i++) {
    out[n++] = buf[i];
    if (buf[i] === 0xff && buf[i + 1] === 0) i++;
  }
  return out.subarray(0, n);
}

// ID3v2.2's three-letter frames, rewritten as their v2.3 names (same content,
// except the picture, whose format is a three-letter code there).
const V22_IDS = {
  TT1: 'TIT1', TT2: 'TIT2', TT3: 'TIT3', TP1: 'TPE1', TP2: 'TPE2', TP3: 'TPE3', TP4: 'TPE4', TAL: 'TALB',
  TYE: 'TYER', TDA: 'TDAT', TIM: 'TIME', TOR: 'TORY', TCO: 'TCON', TRK: 'TRCK', TPA: 'TPOS', TCM: 'TCOM',
  TXT: 'TEXT', TBP: 'TBPM', TKE: 'TKEY', TLA: 'TLAN', TLE: 'TLEN', TMT: 'TMED', TPB: 'TPUB', TCR: 'TCOP',
  TEN: 'TENC', TSS: 'TSSE', TRC: 'TSRC', TOA: 'TOPE', TOT: 'TOAL', TOL: 'TOLY', TOF: 'TOFN', TRD: 'TRDA',
  TFT: 'TFLT', TSI: 'TSIZ', TCP: 'TCMP', TST: 'TSOT', TSP: 'TSOP', TSA: 'TSOA', TS2: 'TSO2', TSC: 'TSOC',
  TXX: 'TXXX', WXX: 'WXXX', WAF: 'WOAF', WAR: 'WOAR', WAS: 'WOAS', WCM: 'WCOM', WCP: 'WCOP', WPB: 'WPUB',
  COM: 'COMM', ULT: 'USLT', SLT: 'SYLT', UFI: 'UFID', POP: 'POPM', CNT: 'PCNT', GEO: 'GEOB', IPL: 'IPLS',
  MCI: 'MCDI', GP1: 'GRP1', MVN: 'MVNM', MVI: 'MVIN',
};

function frameFromV22(id, body) {
  if (id === 'PIC') {
    const ext = body.toString('latin1', 1, 4).toUpperCase();
    const mime = ext === 'PNG' ? 'image/png' : ext === 'BMP' ? 'image/bmp' : 'image/jpeg';
    return { id: 'APIC', flags: Buffer.alloc(2), body: Buffer.concat([body.subarray(0, 1), Buffer.from(`${mime}\0`, 'latin1'), body.subarray(4)]) };
  }
  return V22_IDS[id] ? { id: V22_IDS[id], flags: Buffer.alloc(2), body } : null;
}

// → { version: 3 | 4, frames: [{ id, flags, body }], end } for a buffer starting
// with an ID3v2 tag; `end` is where the tag stops. No tag: an empty v2.3 one.
function readId3(buf) {
  if (buf.length < 10 || buf.toString('latin1', 0, 3) !== 'ID3') return { version: 3, frames: [], end: 0 };
  const version = buf[3];
  if (version < 2 || version > 4) throw new Error(`Unsupported ID3v2.${version} tag`);
  const flags = buf[5];
  if (version === 2 && flags & 0x40) throw new Error('Compressed ID3v2.2 tag');
  const size = syncsafe(buf, 6);
  const end = 10 + size + (version === 4 && flags & 0x10 ? 10 : 0);
  let data = buf.subarray(10, 10 + size);
  const unsynced = !!(flags & 0x80);
  if (unsynced && version < 4) data = resync(data);

  let p = 0;
  if (version > 2 && flags & 0x40) p = version === 4 ? syncsafe(data, 0) : 4 + data.readUInt32BE(0);

  const idLen = version === 2 ? 3 : 4;
  const headLen = version === 2 ? 6 : 10;
  const isId = (at) => /^[A-Z0-9]+ ?$/.test(data.toString('latin1', at, at + idLen));
  const ends = (at) => at === data.length || data[at] === 0 || (at + headLen <= data.length && isId(at));
  const frames = [];
  while (p + headLen <= data.length && isId(p)) {
    const id = data.toString('latin1', p, p + idLen);
    let len;
    if (version === 2) len = data.readUIntBE(p + 3, 3);
    else if (version === 3) len = data.readUInt32BE(p + 4);
    else {
      len = syncsafe(data, p + 4);
      // Old iTunes wrote plain sizes in v2.4 tags.
      const plain = data.readUInt32BE(p + 4);
      if (plain !== len && !ends(p + headLen + len) && ends(p + headLen + plain)) len = plain;
    }
    if (p + headLen + len > data.length) break; // a damaged tag: no player reads past here either
    const body = data.subarray(p + headLen, p + headLen + len);
    if (version === 2) {
      const frame = frameFromV22(id, body);
      if (frame) frames.push(frame);
    } else {
      const frameFlags = Buffer.from(data.subarray(p + 8, p + 10));
      if (unsynced && version === 4) frameFlags[1] |= 0x02; // now said per frame, not for the whole tag
      frames.push({ id, flags: frameFlags, body });
    }
    p += headLen + len;
  }
  return { version: version === 4 ? 4 : 3, frames, end };
}

function buildId3(version, frames) {
  const parts = frames.flatMap(({ id, flags, body }) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length);
    return [Buffer.from(id, 'latin1'), version === 4 ? toSyncsafe(body.length) : size, flags, body];
  });
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([0x49, 0x44, 0x33, version, 0, 0]), toSyncsafe(body.length), body]);
}

const frameText = (frame) => {
  const enc = frame.body[0];
  return frame.body.subarray(1).toString(enc === 1 || enc === 2 ? 'utf16le' : 'latin1');
};
// The artist as a list: says the same as TPE1, so it goes stale with it.
// Chords and events share the timed lyrics' frame, under another content type.
const isLyrics = (f) => f.id === 'USLT' || (f.id === 'SYLT' && f.body[(f.flags[1] & 0x01 ? 4 : 0) + 5] <= 2);
const isArtistsList = (f) => f.id === 'TXXX' && /^\uFEFF?artists\0/i.test(frameText(f));

// Returns the buffer with `changes` applied to the ID3v2 tag at its start.
function updateId3(buf, changes) {
  const tag = readId3(buf);
  const v4 = tag.version === 4;
  let frames = tag.frames;

  // Put the new frame where the first old one was (so it stays the one shown).
  // `keepOthers` is for frames that may repeat, of which the editor shows one.
  const replace = (match, id, value, { keepOthers = false } = {}) => {
    const made = value ? readId3(NodeID3.create({ [id]: value })).frames : [];
    const at = frames.findIndex(match);
    const rest = frames.filter((f, i) => !match(f) || (keepOthers && i !== at));
    rest.splice(at === -1 ? rest.length : at, 0, ...made);
    frames = rest;
  };
  const replaceText = (id, value, also = []) => replace((f) => f.id === id || also.includes(f.id), id, value);

  if ('title' in changes) replaceText('TIT2', changes.title);
  if ('artist' in changes) replace((f) => f.id === 'TPE1' || isArtistsList(f), 'TPE1', changes.artist);
  if ('album' in changes) replaceText('TALB', changes.album);
  if ('albumArtist' in changes) replaceText('TPE2', changes.albumArtist);
  if ('genre' in changes) replaceText('TCON', changes.genre);
  if ('track' in changes) replaceText('TRCK', changes.track);
  if ('disc' in changes) replaceText('TPOS', changes.disc);
  if ('bpm' in changes) replaceText('TBPM', changes.bpm);
  if ('composer' in changes) replaceText('TCOM', changes.composer.join(v4 ? '\0' : '/'));
  // The day and month belong to the old year, in either version's frames.
  if ('year' in changes) replaceText(v4 ? 'TDRC' : 'TYER', changes.year, ['TYER', 'TDRC', 'TDRV', 'TDAT', 'TIME']);
  if ('comment' in changes) {
    // Only the one shown: players keep gapless and volume data in others.
    replace((f) => f.id === 'COMM', 'COMM', changes.comment && { language: 'eng', text: changes.comment }, { keepOthers: true });
  }
  if ('lyrics' in changes) {
    if (!changes.lyrics) replace(isLyrics, 'USLT', '');
    else {
      // Found first, changed after: taking one away would renumber the rest.
      const edits = changes.lyrics.map((e) => [e, frames.filter((f) => f.id === e.id)[e.n]]);
      for (const [{ id, text: words, sylt }, old] of edits) {
        replace((f) => f === old, id, sylt ?? (words && { language: 'eng', text: words }));
      }
    }
  }
  if ('picture' in changes) {
    const pic = changes.picture;
    replace((f) => f.id === 'APIC', 'APIC',
      pic && { mime: pic.mime, type: { id: 3, name: 'front cover' }, description: 'Cover', imageBuffer: pic.data },
      { keepOthers: !!pic });
  }

  return Buffer.concat([buildId3(tag.version, frames), buf.subarray(tag.end)]);
}

// ── WAV: an `id3 ` chunk in the RIFF structure ────────────────────────────────

function updateWav(file, changes) {
  if (file.toString('latin1', 0, 4) !== 'RIFF') throw new Error('Not a WAV file');
  const parts = [];
  let id3 = Buffer.alloc(0);
  for (let p = 12; p + 8 <= file.length;) {
    const size = file.readUInt32LE(p + 4);
    const next = p + 8 + size + (size % 2); // chunks are word-aligned
    if (/^id3 $/i.test(file.toString('latin1', p, p + 4))) {
      if (!id3.length) id3 = file.subarray(p + 8, p + 8 + size);
    } else {
      parts.push(file.subarray(p, next));
    }
    p = next;
  }
  const tag = updateId3(id3, changes);
  const head = Buffer.alloc(8);
  head.write('id3 ', 0, 'latin1');
  head.writeUInt32LE(tag.length, 4);
  parts.push(head, tag, Buffer.alloc(tag.length % 2));

  const body = Buffer.concat(parts);
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'latin1');
  riff.writeUInt32LE(body.length + 4, 4); // +4 for 'WAVE'
  riff.write('WAVE', 8, 'latin1');
  return Buffer.concat([riff, body]);
}

// ── FLAC: Vorbis comments and picture blocks ──────────────────────────────────

const PADDING = 1, VORBIS_COMMENT = 4, PICTURE = 6;
const FLAC_PADDING_SIZE = 8192; // room for another tagger to edit in place

// Some encoders put a non-standard ID3v2 tag before the fLaC marker. It is dropped
// on save: Vorbis comments are FLAC's tags, and a stale copy would resurface.
function flacStart(file) {
  return file.toString('latin1', 0, 3) === 'ID3'
    ? 10 + syncsafe(file, 6) + (file[5] & 0x10 ? 10 : 0)
    : 0;
}

function readComments(data) {
  const vendorLen = data.readUInt32LE(0);
  const vendor = data.subarray(4, 4 + vendorLen);
  const count = data.readUInt32LE(4 + vendorLen);
  const entries = [];
  for (let i = 0, p = 8 + vendorLen; i < count; i++) {
    const len = data.readUInt32LE(p);
    entries.push(data.subarray(p + 4, p + 4 + len)); // raw: copied back as it was
    p += 4 + len;
  }
  return { vendor, entries };
}

function buildComments({ vendor, entries }) {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  return Buffer.concat([u32(vendor.length), vendor, u32(entries.length), ...entries.flatMap((e) => [u32(e.length), e])]);
}

const commentName = (entry) => entry.toString('latin1', 0, Math.max(0, entry.indexOf(0x3d))).toUpperCase();

function buildFlacPicture({ mime, data }) {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  // type 3 (front cover), mime, no description, then width, height, depth and colours unknown
  return Buffer.concat([u32(3), u32(mime.length), Buffer.from(mime, 'latin1'), Buffer.alloc(20), u32(data.length), data]);
}

// Each field's comment name, and the other names the same value is read from.
const VORBIS_NAMES = {
  title: ['TITLE'], artist: ['ARTIST', 'ARTISTS'], album: ['ALBUM'], albumArtist: ['ALBUMARTIST', 'ALBUM ARTIST'],
  year: ['DATE', 'YEAR'], genre: ['GENRE'], composer: ['COMPOSER'], comment: ['COMMENT'], bpm: ['BPM'],
  track: ['TRACKNUMBER', 'TRACKTOTAL', 'TOTALTRACKS'], disc: ['DISCNUMBER', 'DISCTOTAL', 'TOTALDISCS'],
};

const LYRICS_NAMES = ['LYRICS', 'UNSYNCEDLYRICS', 'SYNCEDLYRICS'];

// The metadata blocks, and where the audio starts.
function readFlac(file) {
  const start = flacStart(file);
  if (file.toString('latin1', start, start + 4) !== 'fLaC') throw new Error('Not a FLAC file');

  const blocks = [];
  let pos = start + 4;
  for (let last = false; !last;) {
    if (pos + 4 > file.length) throw new Error('Damaged FLAC file');
    last = !!(file[pos] & 0x80);
    const len = file.readUIntBE(pos + 1, 3);
    if (pos + 4 + len > file.length) throw new Error('Damaged FLAC file');
    blocks.push({ type: file[pos] & 0x7f, data: file.subarray(pos + 4, pos + 4 + len) });
    pos += 4 + len;
  }
  return { blocks, audio: file.subarray(pos) };
}

function updateFlac(file, changes) {
  const { audio, ...read } = readFlac(file);
  let { blocks } = read;

  const old = blocks.find((b) => b.type === VORBIS_COMMENT);
  const comments = old ? readComments(old.data) : { vendor: Buffer.from('Sonus'), entries: [] };
  for (const [field, names] of Object.entries(VORBIS_NAMES)) {
    if (!(field in changes)) continue;
    const values = [changes[field]].flat().filter(Boolean);
    const matches = (e) => names.includes(commentName(e));
    const at = comments.entries.findIndex(matches);
    // Only the first comment is shown in the editor: the others stay.
    const rest = comments.entries.filter((e, i) => !matches(e) || (field === 'comment' && i !== at));
    rest.splice(at === -1 ? rest.length : at, 0, ...values.map((v) => Buffer.from(`${names[0]}=${v}`, 'utf8')));
    comments.entries = rest;
  }

  if ('lyrics' in changes) {
    const named = (id) => comments.entries.filter((e) => commentName(e) === id);
    if (!changes.lyrics) comments.entries = comments.entries.filter((e) => !LYRICS_NAMES.includes(commentName(e)));
    else {
      const edits = changes.lyrics.map((e) => [e, named(e.id)[e.n]]);
      for (const [{ id, text: words }, old] of edits) {
        const at = old ? comments.entries.indexOf(old) : comments.entries.length;
        comments.entries.splice(at, old ? 1 : 0, ...(words ? [Buffer.from(`${id}=${words}`, 'utf8')] : []));
      }
    }
  }

  if ('picture' in changes) {
    // A new cover takes the place of the one shown and leaves the others (back
    // cover, booklet); removing it removes them all, or the next one would show.
    comments.entries = comments.entries.filter((e) => commentName(e) !== 'METADATA_BLOCK_PICTURE');
    const at = blocks.findIndex((b) => b.type === PICTURE);
    if (!changes.picture) blocks = blocks.filter((b) => b.type !== PICTURE);
    else {
      const made = { type: PICTURE, data: buildFlacPicture(changes.picture) };
      if (made.data.length > 0xffffff) throw new Error('The cover is too large for a FLAC file');
      if (at === -1) blocks.push(made); else blocks[at] = made;
    }
  }

  const commentData = buildComments(comments);
  if (commentData.length > 0xffffff) throw new Error('The tags are too large for a FLAC file');
  const made = { type: VORBIS_COMMENT, data: commentData };
  if (old) blocks[blocks.indexOf(old)] = made; else blocks.splice(1, 0, made);
  blocks = blocks.filter((b) => b.type !== PADDING);
  blocks.push({ type: PADDING, data: Buffer.alloc(FLAC_PADDING_SIZE) });

  const parts = blocks.flatMap(({ type, data }, i) => {
    const head = Buffer.alloc(4);
    head[0] = (i === blocks.length - 1 ? 0x80 : 0) | type;
    head.writeUIntBE(data.length, 1, 3);
    return [head, data];
  });
  return Buffer.concat([Buffer.from('fLaC', 'latin1'), ...parts, audio]);
}

// ── Saving ────────────────────────────────────────────────────────────────────

function wavAudio(file) {
  for (let p = 12; p + 8 <= file.length;) {
    const size = file.readUInt32LE(p + 4);
    if (file.toString('latin1', p, p + 4) === 'data') return file.subarray(p + 8, p + 8 + size);
    p += 8 + size + (size % 2);
  }
  throw new Error('No audio in the WAV file');
}

// `lyrics`: where each format keeps words, and timed ones if that is another place.
const ID3_LYRICS = { plain: 'USLT', timed: 'SYLT' };
const FORMATS = {
  '.mp3': { mimeType: 'audio/mpeg', update: updateId3, audio: (file) => file.subarray(readId3(file).end), lyrics: ID3_LYRICS },
  '.wav': { mimeType: 'audio/wav', update: updateWav, audio: wavAudio, lyrics: ID3_LYRICS },
  '.flac': { mimeType: 'audio/flac', update: updateFlac, audio: (file) => readFlac(file).audio, lyrics: { plain: 'LYRICS' } },
};
const formatOf = (filePath) => FORMATS[path.extname(filePath).toLowerCase()];

function sameAudio(filePath, a, b) {
  try {
    const { audio } = formatOf(filePath);
    return audio(a).equals(audio(b));
  } catch { return false; }
}

// FLAC is read without its ID3 prefix: that goes away on save, so a value found only there has
// to be written as a comment.
const parse = (format, file) => mm.parseBuffer(
  format.update === updateFlac ? file.subarray(flacStart(file)) : file, { mimeType: format.mimeType }, { duration: false });

// Which of the editor's fields each change may alter.
const ALTERS = { track: ['trackNumber', 'trackTotal'], disc: ['discNumber', 'discTotal'] };

// Before a byte is written: the new file must open, hold the same audio, and read the same in
// every field that was not edited.
async function checkResult(filePath, format, before, after, metadata, changes) {
  const was = readTagFields(metadata);
  const is = readTagFields(await parse(format, after));
  const edited = new Set(Object.keys(changes).flatMap((c) => ALTERS[c] ?? [c]));
  const lost = Object.keys(was).filter((f) => !edited.has(f) && text(was[f]) !== text(is[f]));
  if (lost.length) throw new Error(`The save would also change: ${lost.join(', ')}`);
  if (!sameAudio(filePath, before, after)) throw new Error('The save would change the audio');
}

// ── Undo ──────────────────────────────────────────────────────────────────────

const hash = (data) => crypto.createHash('sha256').update(data).digest('hex');
const pictureOf = (metadata) => (metadata.common.picture?.length ? pictureToDataUrl(metadata.common.picture[0]) : null);

// The old file, told by what the new one still has: its audio and the pictures that stay are only
// pointed at, so this is a few KB (or the old cover, when that is what was changed). Nothing is
// worked out again from field values, which can't say everything (a full date, a second genre).
function recordOf(format, before, after, metadata, tags, changes) {
  const big = [format.audio(before), ...(metadata.common.picture ?? []).map((p) => Buffer.from(p.data))]
    .filter((b) => b.length > 64).map((b) => ({ b, was: before.indexOf(b), now: after.indexOf(b) }))
    .filter((x) => x.was >= 0 && x.now >= 0).sort((a, b) => a.was - b.was);
  const pieces = [];
  let at = 0;
  for (const { b, was, now } of big) {
    if (was < at) continue;
    pieces.push(Buffer.from(before.subarray(at, was)), [now, b.length]);
    at = was + b.length;
  }
  pieces.push(Buffer.from(before.subarray(at)));
  const fields = readTagFields(metadata), edited = Object.keys(changes).flatMap((c) => ALTERS[c] ?? [c]).filter((f) => f in fields);
  return {
    before: hash(before), after: hash(after), pieces,
    // For a song that was saved again since: what each field said, and what was put there.
    fields: Object.fromEntries(edited.map((f) => [f, { was: fields[f], set: tags[f] }])),
    picture: 'picture' in changes ? { was: pictureOf(metadata), set: tags.picture ?? null } : null,
  };
}

// `safetyDir`: a folder of Sonus's own for the copies that guard a save (safeSave.mjs).
export function createTagWriter({ safetyDir, io }) {
  const saver = createSafeSaver({ dir: safetyDir, sameAudio, io });
  let recovered = null;
  const recover = () => (recovered ??= saver.recover());

  async function open(filePath) {
    await recover();
    await saver.settle(filePath);
    const stat = await fs.stat(filePath);
    return { stat, file: await fs.readFile(filePath) };
  }

  async function write(filePath, tags, keep) {
    const format = formatOf(filePath);
    if (!format) return false;
    const { stat, file } = await open(filePath);
    const metadata = await parse(format, file);
    const changes = changedFields(metadata, tags);
    if (!Object.keys(changes).length) return true;
    if (changes.lyrics) changes.lyrics = planLyrics(metadata, changes.lyrics, format.lyrics);
    const updated = format.update(file, changes);
    await checkResult(filePath, format, file, updated, metadata, changes);
    await keep?.(recordOf(format, file, updated, metadata, tags, changes)); // first: no record, no change
    await saver.save(filePath, file, updated, stat);
    return true;
  }

  async function putBack(filePath, record) {
    const format = formatOf(filePath);
    const { stat, file } = await open(filePath);
    if (hash(file) === record.after) {
      const old = Buffer.concat(record.pieces.map((p) => (Array.isArray(p) ? file.subarray(p[0], p[0] + p[1]) : p)));
      if (hash(old) !== record.before || !sameAudio(filePath, file, old)) throw new Error('The old details could not be put together');
      await saver.save(filePath, file, old, stat);
    } else {
      // Saved again since, here or in another app: only what still says what was put there goes back.
      const metadata = await parse(format, file), now = readTagFields(metadata), tags = {};
      for (const [f, { was, set }] of Object.entries(record.fields)) if (text(now[f]) === text(set)) tags[f] = was;
      if (record.picture && pictureOf(metadata) === record.picture.set) tags.picture = record.picture.was;
      if (Object.keys(tags).length) await write(filePath, tags);
    }
    const metadata = await parse(format, await fs.readFile(filePath)), fields = readTagFields(metadata);
    return {
      ...Object.fromEntries(Object.keys(record.fields).map((f) => [f, fields[f]])),
      ...(record.picture ? { picture: pictureOf(metadata) } : {}),
    };
  }

  // One save at a time per file: a second one must not read a half-written file.
  const pending = new Map();
  const inTurn = async (filePath, work) => {
    const run = (pending.get(filePath) ?? Promise.resolve()).catch(() => {}).then(work);
    pending.set(filePath, run);
    try {
      return await run;
    } finally {
      if (pending.get(filePath) === run) pending.delete(filePath);
    }
  };

  return {
    // Once, at launch, before songs are read: puts right any save that was cut off.
    recover,

    // Resolves when no save is running (quitting waits for it).
    async idle() { await Promise.allSettled(pending.values()); },

    // Resolves to false for a format that can't be written; throws if the save failed, and then
    // the song is as it was.
    // `keep(record)` gets what `undoTags` needs, before the song is touched; it isn't called when
    // nothing differs, and if it fails the song isn't changed.
    writeTags: (filePath, tags, { keep } = {}) => inTurn(filePath, () => write(filePath, tags, keep)),

    // Puts a song back as it was before that save, byte for byte unless it was saved again since.
    // Resolves to what the fields say now.
    undoTags: (filePath, record) => inTurn(filePath, () => putBack(filePath, record)),
  };
}
