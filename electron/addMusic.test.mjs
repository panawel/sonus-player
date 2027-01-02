import { describe, it, expect } from 'vitest';
import { createAddMusic } from './addMusic.mjs';

const FOLDERS = { big: Array.from({ length: 60 }, (_, i) => `/big/${i}.mp3`), mixed: ['/m/a.mp3', '/m/cover.jpg', '/m/broken.mp3'] };
const make = (more = {}) => {
  const said = [];
  let end;
  const finished = new Promise((r) => { end = r; });
  const music = createAddMusic({
    expand: async (paths) => paths.flatMap((p) => FOLDERS[p] ?? [p]),
    isSong: (f) => f.endsWith('.mp3'),
    parse: async (files) => files.filter((f) => !f.includes('broken')).map((filePath) => ({ filePath })),
    send: (m) => { said.push(m); more.onSend?.(m, music); if (m.finished) end(); },
    gap: () => 0,
    ...more.options,
  });
  return { music, said, finished };
};
const songs = (said) => said.flatMap((m) => m.tracks.map((t) => t.filePath));

describe('adding music in groups', () => {
  it('says how many there are first, then sends each song once, in order', async () => {
    const { music, said, finished } = make();
    music.add(['big']);
    await finished;
    expect(said[0]).toMatchObject({ tracks: [], done: 0, total: 60 });
    expect(songs(said)).toEqual(FOLDERS.big);
    expect(said.map((m) => m.done)).toEqual([0, 24, 48, 60, 60]);
    expect(said.at(-1)).toMatchObject({ finished: true, stopped: false });
  });
  it('leaves out other files, and counts the songs it could not read', async () => {
    const { music, said, finished } = make();
    music.add(['mixed']);
    await finished;
    expect(songs(said)).toEqual(['/m/a.mp3']);
    expect(said.at(-1)).toMatchObject({ done: 2, total: 2, unreadable: 1 });
  });
  it('stops, and keeps what was read', async () => {
    const { music, said, finished } = make({ onSend: (m, it_) => { if (m.done === 24) it_.stop(); } });
    music.add(['big']);
    await finished;
    expect(songs(said)).toHaveLength(24);
    expect(said.at(-1)).toMatchObject({ finished: true, stopped: true, done: 24, total: 60 });
  });
  it('music added meanwhile joins the same job, without its songs twice', async () => {
    let more = false;
    const { music, said, finished } = make({ onSend: (m, it_) => { if (!more && m.done === 24) { more = true; it_.add(['mixed', 'big']); } } });
    music.add(['big']);
    await finished;
    expect(new Set(said.map((m) => m.id)).size).toBe(1);
    expect(songs(said)).toEqual([...FOLDERS.big, '/m/a.mp3']);
  });
  it('a folder that cannot be opened ends it with nothing', async () => {
    const { music, said, finished } = make({ options: { expand: async () => { throw new Error('no'); } } });
    music.add(['gone']);
    await finished;
    expect(said.at(-1)).toMatchObject({ finished: true, total: 0, done: 0 });
  });
  it('sends groups further apart as it goes on', async () => {
    let t = 0;
    const { music, said, finished } = make({ options: { gap: undefined, now: () => t, parse: async (files) => { t += 100; return files.map((filePath) => ({ filePath })); } } });
    music.add(Array.from({ length: 2400 }, (_, i) => `/x/${i}.mp3`));
    await finished;
    expect(songs(said)).toHaveLength(2400);
    expect(said.length).toBeLessThan(30); // (100 readings of 24)
  });
});
