import { MediaFile, updateFile } from 'music-metadata';

const pending = new Map();

// Include index/cache refresh in the queue, so notifications retain save order.
export function serializeTagWrite(filePath, operation) {
  const previous = pending.get(filePath) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  pending.set(filePath, current);
  return current.finally(() => {
    if (pending.get(filePath) === current) pending.delete(filePath);
  });
}

// Sonus field → music-metadata common field; the rest share their name.
const RENAMED = { year: 'date', genre: 'genres', composer: 'composers', comment: 'comments' };
const TEXT_FIELDS = ['title', 'artist', 'album', 'albumArtist', 'year', 'genre', 'composer', 'bpm', 'comment', 'lyrics'];
const NUMBER_FIELDS = ['trackNumber', 'trackTotal', 'discNumber', 'discTotal'];

export function toTagPatch(tags) {
  const patch = {};
  for (const field of TEXT_FIELDS) {
    if (field in tags) patch[RENAMED[field] ?? field] = tags[field] === '' ? null : tags[field];
  }
  for (const field of NUMBER_FIELDS) {
    if (!(field in tags)) continue;
    const value = String(tags[field] ?? '').trim();
    if (value && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) {
      throw new Error(`Invalid ${field}`);
    }
    patch[field] = value ? Number(value) : null;
  }
  if ('picture' in tags) {
    if (tags.picture === null) patch.picture = null;
    else {
      const match = /^data:(image\/[\w.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(tags.picture);
      if (!match) throw new Error('Invalid artwork data URL');
      patch.picture = [{ data: Buffer.from(match[2], 'base64'), format: match[1],
        type: 'Cover (front)', description: 'Cover' }];
    }
  }
  return patch;
}

export async function writeEditorTags(filePath, tags) {
  const patch = toTagPatch(tags);
  const file = await MediaFile.open(filePath);
  const { common, format } = file.metadata;
  // In-place: a temp file beside the track needs directory write permission.
  const options = { atomic: false };
  if (/\.(mp3|wav)$/i.test(filePath) && format.tagTypes?.some(type => type === 'ID3v2.2' || type === 'ID3v2.3')) {
    // ID3v2.2/v2.3 is rewritten as ID3v2.4: carry the common tags over, edits on top.
    Object.assign(common, patch);
    await file.save({ ...options, replaceId3: true });
  } else {
    await updateFile(filePath, patch, { ...options, stripFlacId3: true });
  }
}
