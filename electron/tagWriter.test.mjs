import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import * as mm from 'music-metadata';
import NodeID3 from 'node-id3';
import { createTagWriter, readTagFields } from './tagWriter.mjs';
import { readLyrics } from './lyrics.mjs';
import { pictureToDataUrl } from './artwork.mjs';

let dir, mp3Audio, jpeg, writeTags, undoTags;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sonus-tags-'));
  ({ writeTags, undoTags } = createTagWriter({ safetyDir: path.join(dir, 'safety') }));
  const fixture = await fs.readFile('test-fixture.mp3');
  mp3Audio = fixture.subarray(10 + fixture.subarray(6, 10).reduce((n, b) => n * 128 + b, 0));
  jpeg = await fs.readFile('scripts/fixture-cover.jpg');
});
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

// ── Files built by hand, so the writer isn't tested against its own output ────
const u32be = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const u32le = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const safe = (n) => Buffer.from([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]);
const latin = (s) => Buffer.from(`\0${s}`, 'latin1'); // encoding byte + text
const apic = (type, data) => Buffer.concat([Buffer.from(`\0image/jpeg\0`, 'latin1'), Buffer.from([type, 0]), data]);

function id3(frames, { version = 3, flags = 0, plainSizes = false } = {}) {
  const body = Buffer.concat([...frames.flatMap(([id, data]) => version === 2
    ? [Buffer.from(id), u32be(data.length).subarray(1), data]
    : [Buffer.from(id), version === 4 && !plainSizes ? safe(data.length) : u32be(data.length), Buffer.alloc(2), data]),
  Buffer.alloc(64)]); // padding
  return Buffer.concat([Buffer.from([0x49, 0x44, 0x33, version, 0, flags]), safe(body.length), body]);
}

function wav(tag) {
  const chunk = (id, data) => Buffer.concat([Buffer.from(id), u32le(data.length), data, Buffer.alloc(data.length % 2)]);
  const fmt = Buffer.from([1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0x80, 0x3e, 0, 0, 2, 0, 16, 0]);
  const body = Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', fmt), chunk('data', Buffer.alloc(400, 7)), chunk('mine', Buffer.from('own')), ...(tag ? [chunk('id3 ', tag)] : [])]);
  return Buffer.concat([Buffer.from('RIFF'), u32le(body.length), body]);
}

const flacAudio = Buffer.from('not really audio, but it must not change');
const flacPicture = (type, data) => Buffer.concat([u32be(type), u32be(10), Buffer.from('image/jpeg'), Buffer.alloc(20), u32be(data.length), data]);
function flac(comments, pictures = []) {
  const info = Buffer.alloc(34);
  info.writeUInt16BE(4608, 0); info.writeUInt16BE(4608, 2);
  info[10] = 1; info[11] = 0xf4; info[13] = 0xf0;
  const entries = comments.map((c) => Buffer.from(c));
  const vc = Buffer.concat([u32le(6), Buffer.from('Tagger'), u32le(entries.length), ...entries.flatMap((e) => [u32le(e.length), e])]);
  const blocks = [[0, info], [2, Buffer.from('APPLdata')], [4, vc], ...pictures.map((p) => [6, p])];
  return Buffer.concat([Buffer.from('fLaC'), ...blocks.flatMap(([type, d], i) => {
    const head = u32be(d.length); head[0] = type | (i === blocks.length - 1 ? 0x80 : 0);
    return [head, d];
  }), flacAudio]);
}

let n = 0;
async function make(ext, bytes) {
  const file = path.join(dir, `${n++}${ext}`);
  await fs.writeFile(file, bytes);
  return file;
}
const parse = (file) => mm.parseFile(file, { duration: false });
const native = async (file) => Object.values((await parse(file)).native).flat();
const ids = async (file) => (await native(file)).map((t) => t.id);
// What the Tag Editor sends: every field of its form, and the cover.
async function form(file, edits) {
  const metadata = await parse(file);
  const { common } = metadata;
  const fields = readTagFields(metadata);
  return { ...fields, lyrics: fields.lyrics ?? '', picture: common.picture ? pictureToDataUrl(common.picture[0]) : null, ...edits };
}
const save = async (file, edits) => writeTags(file, await form(file, edits));
const dataUrl = (data) => `data:image/jpeg;base64,${data.toString('base64')}`;
const cover = (tail) => Buffer.concat([jpeg, Buffer.from(tail)]); // distinct, still a JPEG

const HIDDEN = [
  ['TSOC', latin('Composer sort')], ['TSO2', latin('Album artist sort')], ['TCMP', latin('1')], ['TPUB', latin('Label')],
  ['TXXX', latin('CUSTOM\0keep')], ['TXXX', latin('REPLAYGAIN_TRACK_GAIN\0-3 dB')],
  ['UFID', Buffer.from('http://musicbrainz.org\0abc')], ['PRIV', Buffer.from('owner\0data')], ['COMM', latin('engiTunSMPB\0gapless')],
];
const HIDDEN_IDS = ['TSOC', 'TSO2', 'TCMP', 'TPUB', 'TXXX:CUSTOM', 'TXXX:REPLAYGAIN_TRACK_GAIN', 'UFID', 'PRIV'];

describe.each([
  ['.mp3', (tag) => Buffer.concat([tag, mp3Audio])],
  ['.wav', wav],
])('ID3 tags in %s', (ext, wrap) => {
  it.each([3, 4])('keeps every v2.%i frame the editor does not show', async (version) => {
    const file = await make(ext, wrap(id3([['TIT2', latin('Old')], ...HIDDEN], { version })));
    expect(await save(file, { title: 'שיר', trackNumber: '4', trackTotal: '12' })).toBe(true);
    const { common, native: tags } = await parse(file);
    expect(common.title).toBe('שיר');
    expect(common.track).toEqual({ no: 4, of: 12 });
    expect(Object.keys(tags)).toContain(`ID3v2.${version}`);
    expect(await ids(file)).toEqual(expect.arrayContaining(HIDDEN_IDS));
    expect(common.comment[0].text).toBe('gapless');
  });

  it('leaves full dates, second composers and back covers alone', async () => {
    const file = await make(ext, wrap(id3([
      ['TIT2', latin('Old')], ['TDRC', latin('2004-05-12')], ['TCOM', latin('One\0Two')],
      ['APIC', apic(3, cover('front'))], ['APIC', apic(4, cover('back'))],
    ], { version: 4 })));
    await save(file, { title: 'New' });
    let { common } = await parse(file);
    expect(common.date).toBe('2004-05-12');
    expect(common.composer).toEqual(['One', 'Two']);
    expect(common.picture.map((p) => p.type)).toEqual(['Cover (front)', 'Cover (back)']);

    await save(file, { composer: 'Uno', year: '1999', picture: dataUrl(cover('new')) });
    ({ common } = await parse(file));
    expect(common.composer).toEqual(['Uno', 'Two']);
    expect(common.year).toBe(1999);
    expect(common.picture.map((p) => Buffer.from(p.data).subarray(jpeg.length).toString())).toEqual(['new', 'back']);
  });

  it('removes what the user cleared', async () => {
    const file = await make(ext, wrap(id3([
      ['TIT2', latin('Old')], ['TPE2', latin('AA')], ['TYER', latin('2001')], ['TDAT', latin('0102')],
      ['USLT', latin('eng\0words')], ['APIC', apic(3, cover('front'))], ['APIC', apic(4, cover('back'))], ['TPUB', latin('Label')],
    ])));
    await save(file, { title: '', albumArtist: '', year: '', lyrics: '', picture: null });
    expect(await ids(file)).toEqual(['TPUB']);
  });

  it('writes tags into a file that has none', async () => {
    const file = await make(ext, wrap(ext === '.wav' ? null : Buffer.alloc(0)));
    await save(file, { title: 'New', lyrics: 'a\nb', comment: 'note', picture: dataUrl(jpeg) });
    const metadata = await parse(file);
    const { common } = metadata;
    expect(readTagFields(metadata)).toMatchObject({ title: 'New', lyrics: 'a\nb', comment: 'note' });
    expect(Buffer.from(common.picture[0].data).equals(jpeg)).toBe(true);
  });
});

describe('ID3 variants', () => {
  it('keeps v2.2 frames, and their cover, under the v2.3 names', async () => {
    const pic = Buffer.concat([Buffer.from('\0JPG\x03\0', 'latin1'), jpeg]);
    const file = await make('.mp3', Buffer.concat([id3([['TT2', latin('Old')], ['TSC', latin('Sort')], ['TXX', latin('CUSTOM\0keep')], ['PIC', pic]], { version: 2 }), mp3Audio]));
    await save(file, { title: 'New' });
    const { common } = await parse(file);
    expect(common.title).toBe('New');
    expect(common.composersort).toBe('Sort');
    expect(Buffer.from(common.picture[0].data).equals(jpeg)).toBe(true);
    expect(await ids(file)).toContain('TXXX:CUSTOM');
  });

  it('reads v2.4 tags with the plain frame sizes old iTunes wrote', async () => {
    const long = 'x'.repeat(300);
    const file = await make('.mp3', Buffer.concat([id3([['TXXX', latin(`CUSTOM\0${long}`)], ['TPUB', latin('Label')]], { version: 4, plainSizes: true }), mp3Audio]));
    await writeTags(file, { title: 'New' });
    const tags = await native(file);
    expect(tags.find((t) => t.id === 'TXXX:CUSTOM').value).toBe(long);
    expect(tags.find((t) => t.id === 'TPUB').value).toBe('Label');
  });

  it('undoes whole-tag unsynchronisation', async () => {
    const tag = id3([['TIT2', latin('Old')], ['PRIV', Buffer.from([0x61, 0, 0xff, 0, 0xe0])]], { flags: 0x80 }); // FF 00 E0 = FF E0
    tag.writeUInt32BE(4, tag.indexOf('PRIV') + 4); // v2.3 sizes count the original bytes
    const file = await make('.mp3', Buffer.concat([tag, mp3Audio]));
    await writeTags(file, { album: 'New' });
    const at = (await fs.readFile(file)).indexOf('PRIV');
    expect((await fs.readFile(file)).subarray(at + 4, at + 14)).toEqual(Buffer.from([0, 0, 0, 4, 0, 0, 0x61, 0, 0xff, 0xe0]));
  });

  it('never touches the audio, or the other WAV chunks', async () => {
    const mp3 = await make('.mp3', Buffer.concat([id3([['TIT2', latin('Old')]]), mp3Audio]));
    await save(mp3, { title: 'New' });
    expect((await fs.readFile(mp3)).subarray(-mp3Audio.length).equals(mp3Audio)).toBe(true);
    const file = await make('.wav', wav(id3([['TIT2', latin('Old')]])));
    const before = await fs.readFile(file);
    await save(file, { title: 'New' });
    const untouched = before.subarray(12, before.indexOf('id3 '));
    expect((await fs.readFile(file)).subarray(12, 12 + untouched.length).equals(untouched)).toBe(true);
  });
});

describe('FLAC', () => {
  const COMMENTS = ['title=Old', 'DATE=2004-05-12', 'COMPOSER=One', 'COMPOSER=Two', 'TRACKNUMBER=3', 'TOTALTRACKS=9',
    'REPLAYGAIN_TRACK_GAIN=-3 dB', 'MUSICBRAINZ_TRACKID=abc', 'CUSTOM=a=b'];

  it('keeps every comment, picture and block the editor does not show', async () => {
    const file = await make('.flac', flac(COMMENTS, [flacPicture(3, cover('front')), flacPicture(4, cover('back'))]));
    await save(file, { title: 'שיר', picture: dataUrl(cover('new')) });
    const tags = await native(file);
    const value = (id) => tags.filter((t) => t.id.toUpperCase() === id).map((t) => t.value);
    expect(value('TITLE')).toEqual(['שיר']);
    expect(value('DATE')).toEqual(['2004-05-12']);
    expect(value('COMPOSER')).toEqual(['One', 'Two']);
    expect([value('TRACKNUMBER'), value('TOTALTRACKS')]).toEqual([['3'], ['9']]);
    expect([value('REPLAYGAIN_TRACK_GAIN'), value('MUSICBRAINZ_TRACKID'), value('CUSTOM')]).toEqual([['-3 dB'], ['abc'], ['a=b']]);
    expect((await parse(file)).common.picture.map((p) => Buffer.from(p.data).subarray(jpeg.length).toString())).toEqual(['new', 'back']);
    const bytes = await fs.readFile(file);
    expect(bytes.includes('APPLdata') && bytes.includes('Tagger')).toBe(true);
    expect(bytes.subarray(-flacAudio.length).equals(flacAudio)).toBe(true);
  });

  it('leaves no old total or second composer behind when those are edited', async () => {
    const file = await make('.flac', flac(COMMENTS));
    await save(file, { trackTotal: '12', composer: '', year: '' });
    const { common } = await parse(file);
    expect(common.track).toEqual({ no: 3, of: 12 });
    expect(common.composer).toBeUndefined();
    expect(common.year).toBeUndefined();
  });

  it('moves values found only in a leading ID3 tag into comments', async () => {
    const file = await make('.flac', Buffer.concat([id3([['TIT2', latin('Only here')]]), flac(['ARTIST=A'])]));
    await writeTags(file, { title: 'Only here', artist: 'A', album: 'New' });
    const { common } = await parse(file);
    expect([common.title, common.artist, common.album]).toEqual(['Only here', 'A', 'New']);
    expect((await fs.readFile(file)).toString('latin1', 0, 4)).toBe('fLaC');
  });
});

describe('timed lyrics', () => {
  const sylt = (entries, type = 1) => Buffer.concat([Buffer.from('\0eng'), Buffer.from([2, type]), Buffer.from('\0'),
    ...entries.flatMap(([ms, words]) => [Buffer.from(`${words}\0`, 'latin1'), u32be(ms)])]);
  const LINES = [[1000, 'one fine day'], [2000, 'two of us'], [3000, 'three more']];
  const read = async (file) => readLyrics(await parse(file));
  const times = ({ lines }) => lines?.map((l) => [l.time, l.text]) ?? null;
  const LRC = '[ar:Someone]\n[00:01.00]one fine day\n\n[00:02.00]two of us\n[00:03.00]three more';

  it.each([['.mp3', 3], ['.mp3', 4], ['.wav', 3]])('keeps the times in %s (v2.%i) when a word is corrected', async (ext, version) => {
    const tag = id3([['TIT2', latin('T')], ['USLT', latin('eng\0one fine day\n\ntwo of us\nthree more')], ['SYLT', sylt([[7, 'Am']], 5)], ['SYLT', sylt(LINES)]], { version });
    const file = await make(ext, ext === '.wav' ? wav(tag) : Buffer.concat([tag, mp3Audio]));
    await save(file, { lyrics: 'one fine day\n\ntwo of מילה\nthree more' });
    expect(times(await read(file))).toEqual([[1000, 'one fine day'], [2000, 'two of מילה'], [3000, 'three more']]);
    expect((await read(file)).text).toBe('one fine day\n\ntwo of מילה\nthree more');
    const frames = (await native(file)).filter((t) => t.id === 'SYLT');
    expect(frames.map((t) => t.value.contentType)).toEqual([5, 1]); // the chords are still there
  });

  it('shows the words of a song that has only timed lyrics, and leaves them alone when something else is saved', async () => {
    const file = await make('.mp3', Buffer.concat([id3([['SYLT', sylt(LINES)]]), mp3Audio]));
    expect(readTagFields(await parse(file)).lyrics).toBe('one fine day\ntwo of us\nthree more');
    await save(file, { title: 'New' });
    expect(await ids(file)).toEqual(expect.arrayContaining(['SYLT', 'TIT2']));
    expect(await ids(file)).not.toContain('USLT');
    await save(file, { lyrics: 'one fine day\ntwo of them\nthree more' });
    expect(times(await read(file))[1]).toEqual([2000, 'two of them']);
    expect((await native(file)).find((t) => t.id === 'USLT').value.text).toBe('one fine day\ntwo of them\nthree more');
  });

  it('shows the words when the timed copy comes first in the file', async () => {
    const file = await make('.mp3', Buffer.concat([id3([['SYLT', sylt(LINES)], ['USLT', latin('eng\0one fine day\n\ntwo of us\nthree more')]]), mp3Audio]));
    expect(readTagFields(await parse(file)).lyrics).toBe('one fine day\n\ntwo of us\nthree more');
  });

  it('shows LRC text without its codes, and keeps it LRC', async () => {
    const inMp3 = await make('.mp3', Buffer.concat([id3([['USLT', latin(`eng\0${LRC}`)]]), mp3Audio]));
    const inFlac = await make('.flac', flac([`LYRICS=${LRC}`]));
    for (const file of [inMp3, inFlac]) {
      expect(readTagFields(await parse(file)).lyrics).toBe('one fine day\n\ntwo of us\nthree more');
      await save(file, { lyrics: 'one fine day\n\ntwo of them\nthree more' });
      expect((await fs.readFile(file)).includes(Buffer.from(LRC.replace('us', 'them'), file === inMp3 ? 'utf16le' : 'utf8'))).toBe(true);
    }
  });

  it('updates FLAC words and times kept under two names', async () => {
    const file = await make('.flac', flac(['UNSYNCEDLYRICS=one fine day\ntwo of us', 'SYNCEDLYRICS=[00:01.00]one fine day\n[00:02.00]two of us']));
    await save(file, { lyrics: 'one fine day\ntwo of them' });
    const bytes = (await fs.readFile(file)).toString('latin1');
    expect(bytes).toContain('UNSYNCEDLYRICS=one fine day\ntwo of them');
    expect(bytes).toContain('SYNCEDLYRICS=[00:01.00]one fine day\n[00:02.00]two of them');
    await save(file, { lyrics: '' });
    expect((await fs.readFile(file)).toString('latin1')).not.toMatch(/LYRICS=/);
  });

  it('takes times pasted as LRC', async () => {
    const mp3 = await make('.mp3', Buffer.concat([id3([['TIT2', latin('T')]]), mp3Audio]));
    const inFlac = await make('.flac', flac([]));
    for (const file of [mp3, inFlac]) {
      await save(file, { lyrics: LRC });
      expect((await read(file)).text).toBe('one fine day\n\ntwo of us\nthree more');
      expect(times(await read(file)).filter(([t]) => t !== null)).toEqual(LINES);
    }
  });

  it('drops the old times when the lyrics are another song\'s, and clears everything but chords', async () => {
    const file = await make('.mp3', Buffer.concat([id3([['SYLT', sylt([[7, 'Am']], 5)], ['SYLT', sylt(LINES)]]), mp3Audio]));
    await save(file, { lyrics: 'Zzyx qwv\nKpl hjk' });
    expect(await read(file)).toMatchObject({ text: 'Zzyx qwv\nKpl hjk', lines: null });
    await save(file, { lyrics: '' });
    expect((await native(file)).map((t) => [t.id, t.value.contentType])).toEqual([['SYLT', 5]]);
  });

  it('writes a SYLT frame another library reads the same', async () => {
    const file = await make('.mp3', Buffer.concat([id3([['SYLT', sylt(LINES)]]), mp3Audio]));
    await save(file, { lyrics: 'one fine day\ntwo של us\nthree more' });
    const [frame] = NodeID3.read(file).synchronisedLyrics;
    expect(frame).toMatchObject({ language: 'eng', timeStampFormat: 2, contentType: 1 });
    expect(frame.synchronisedText.map((t) => [t.timeStamp, t.text])).toEqual([[1000, 'one fine day'], [2000, 'two של us'], [3000, 'three more']]);
  });
});

describe('saving', () => {
  it('does not rewrite a file when nothing changed', async () => {
    const bytes = flac(['TITLE=Same']);
    const file = await make('.flac', bytes);
    expect(await save(file, {})).toBe(true);
    expect((await fs.readFile(file)).equals(bytes)).toBe(true);
  });

  it('runs saves of one file one after the other, a failed one included', async () => {
    const file = await make('.flac', flac(['TITLE=Old']));
    const results = await Promise.allSettled([
      writeTags(file, { picture: 'nonsense' }), writeTags(file, { title: 'One' }), writeTags(file, { album: 'Two' }),
    ]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled', 'fulfilled']);
    const { common } = await parse(file);
    expect([common.title, common.album]).toEqual(['One', 'Two']);
  });

  it('refuses a format it cannot write', async () => {
    expect(await writeTags(path.join(dir, 'x.ogg'), { title: 'x' })).toBe(false);
  });
});

describe('undo', () => {
  const songs = () => [
    ['.mp3', Buffer.concat([id3([['TIT2', latin('One')], ['TDRC', latin('2004-05-12')], ['TCON', latin('Rock\0Folk')], ['APIC', apic(3, cover('front'))], ...HIDDEN], { version: 4 }), mp3Audio])],
    ['.mp3', mp3Audio], // no tag at all
    ['.wav', wav(id3([['TIT2', latin('One')], ['TYER', latin('2004')]]))],
    ['.flac', flac(['TITLE=One', 'DATE=2004-05-12', 'GENRE=Rock', 'GENRE=Folk', 'X=1'], [flacPicture(3, cover('front')), flacPicture(4, cover('back'))])],
  ];
  const change = async (file, tags) => { let record; await writeTags(file, tags, { keep: async (r) => { record = r; } }); return record; };
  const edits = { year: '1999', genre: 'Jazz', albumArtist: 'Someone' }, withCover = () => ({ ...edits, picture: dataUrl(cover('new')) });

  it.each([0, 1, 2, 3])('puts the very same file back (%i)', async (i) => {
    const [ext, bytes] = songs()[i], file = await make(ext, bytes);
    const record = await change(file, withCover());
    expect((await parse(file)).common.genre).toEqual(['Jazz']);
    const fields = await undoTags(file, record);
    expect(bytes.equals(await fs.readFile(file))).toBe(true);
    expect(Object.keys(fields).sort()).toEqual(['albumArtist', 'genre', 'picture', 'year']);
    expect(fields.albumArtist).toBe('');
  });

  it('keeps little: not the audio, nor a cover that stays', async () => {
    const [ext, bytes] = songs()[0], file = await make(ext, bytes);
    const size = (r) => r.pieces.filter(Buffer.isBuffer).reduce((n, b) => n + b.length, 0);
    expect(size(await change(file, { genre: 'Jazz' }))).toBeLessThan(2000);
    expect(size(await change(file, { picture: null }))).toBeGreaterThan(jpeg.length);
  });

  it('after another save, puts back only what was not edited again', async () => {
    const [ext, bytes] = songs()[0], file = await make(ext, bytes);
    const record = await change(file, withCover());
    await writeTags(file, { title: 'Two', genre: 'Blues' });
    const fields = await undoTags(file, record);
    const { common } = await parse(file);
    expect(common).toMatchObject({ title: 'Two', genre: ['Blues'], year: 2004 });
    expect(common.albumartist).toBeUndefined();
    expect(Buffer.from(common.picture[0].data).equals(cover('front'))).toBe(true);
    expect(fields).toMatchObject({ genre: 'Blues', year: 2004, albumArtist: '' });
  });

  it('leaves the song alone when there is no room for its record', async () => {
    const [ext, bytes] = songs()[0], file = await make(ext, bytes);
    await expect(writeTags(file, { genre: 'Jazz' }, { keep: async () => { throw new Error('full'); } })).rejects.toThrow('full');
    expect(bytes.equals(await fs.readFile(file))).toBe(true);
  });
});
