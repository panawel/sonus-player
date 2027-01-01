import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { createSafeSaver } from './safeSave.mjs';
import { createTagWriter } from './tagWriter.mjs';

let root, dir, song;
const handles = []; // a stopped save never closes its files
const before = Buffer.from('the old song, '.repeat(50));
const after = Buffer.from('THE NEW SONG, LONGER '.repeat(60));
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'sonus-safe-'));
  dir = path.join(root, 'safety');
  song = path.join(root, 'song.mp3');
  await fs.writeFile(song, before);
  await fs.utimes(song, 1000, 1000);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(handles.splice(0).map((h) => h.close().catch(() => {})));
  await fs.rm(root, { recursive: true, force: true });
});

const save = (saver, a = before, b = after) => fs.stat(song).then((stat) => saver.save(song, a, b, stat));
const left = () => fs.readdir(dir).catch(() => []);
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});

// fs/promises where `hit(name, file, n)` runs before each call, with the call's number. What it
// returns is what the call does instead; a write it stops has already put half its bytes down.
function watched(hit) {
  let n = 0;
  const wrap = (target, name, file) => async (...args) => {
    const act = hit(name, file ?? args[0], ++n, args);
    if (act) {
      if (name === 'write') await target.write(args[0], args[1], Math.ceil(args[2] / 2), args[3]);
      return act;
    }
    return target[name](...args);
  };
  return {
    get calls() { return n; },
    io: new Proxy(fs, { get: (_, name) => (name !== 'open' ? wrap(fs, name) : async (file, flags) => {
      const handle = await (hit('open', file, ++n, [file, flags]) ?? fs.open(file, flags));
      handles.push(handle);
      return new Proxy(handle, { get: (h, method) => (method === 'close' ? () => h.close() : typeof h[method] === 'function' ? wrap(h, method, file) : undefined) });
    }) }),
  };
}
const fail = (code) => { const p = Promise.reject(Object.assign(new Error(code), { code })); p.catch(() => {}); return p; };

describe('a safe save', () => {
  it('replaces the bytes in the same file and leaves nothing behind', async () => {
    const { ino } = await fs.stat(song);
    await save(createSafeSaver({ dir }));
    expect((await fs.readFile(song)).equals(after)).toBe(true);
    expect((await fs.stat(song)).ino).toBe(ino);
    expect(await left()).toEqual([]);
    await save(createSafeSaver({ dir }), after, before); // shorter: cut to length
    expect((await fs.readFile(song)).equals(before)).toBe(true);
  });

  it('loses no song when the app dies at any step, and cleans up at the next launch', async () => {
    const whole = watched(() => null);
    await save(createSafeSaver({ dir, io: whole.io }));
    expect(whole.calls).toBeGreaterThan(20);
    const ended = { old: 0, new: 0, torn: 0 };
    for (let stop = 1; stop <= whole.calls; stop++) {
      await fs.writeFile(song, before);
      await new Promise((dead) => {
        const { io } = watched((name, file, n) => (n >= stop ? (setImmediate(dead), new Promise(() => {})) : null));
        save(createSafeSaver({ dir, io }));
      });
      await new Promise((r) => setTimeout(r, 5)); // the half write above
      const cut = await fs.readFile(song);
      if (!cut.equals(before) && !cut.equals(after)) ended.torn += 1;
      await createSafeSaver({ dir }).recover();
      const now = await fs.readFile(song);
      expect(now.equals(before) || now.equals(after), `stopped at step ${stop}`).toBe(true);
      ended[now.equals(before) ? 'old' : 'new'] += 1;
      expect(await left(), `stopped at step ${stop}`).toEqual([]);
    }
    expect(ended.torn).toBeGreaterThan(0); // it really was cut off half way
    expect(ended.new).toBeGreaterThan(0);
  });

  it('survives dying again during the repair', async () => {
    const tear = async () => {
      await fs.rm(dir, { recursive: true, force: true });
      await fs.writeFile(song, before);
      await new Promise((dead) => {
        const { io } = watched((name, file) => (name === 'write' && file === song ? (setTimeout(dead, 5), new Promise(() => {})) : null));
        save(createSafeSaver({ dir, io }));
      });
    };
    await tear();
    const whole = watched(() => null);
    await createSafeSaver({ dir, io: whole.io }).recover();
    for (let stop = 1; stop <= whole.calls; stop++) {
      await tear();
      await new Promise((dead) => {
        const { io } = watched((name, file, n) => (n >= stop ? (setTimeout(dead, 5), new Promise(() => {})) : null));
        createSafeSaver({ dir, io }).recover();
      });
      await createSafeSaver({ dir }).recover();
      expect((await fs.readFile(song)).equals(before), `stopped at step ${stop}`).toBe(true);
      expect(await left()).toEqual([]);
    }
  });

  it('flushes the copy and its note to the disk before it touches the song', async () => {
    const log = [];
    const { io } = watched((name, file) => { log.push(`${name} ${path.extname(String(file)) || 'dir'}`); return null; });
    await save(createSafeSaver({ dir, io }));
    const first = (s) => log.indexOf(s);
    expect(first('sync .bak')).toBeGreaterThan(-1);
    expect(first('sync .bak')).toBeLessThan(first('sync .tmp'));
    expect(first('sync .tmp')).toBeLessThan(first('rename .tmp'));
    expect(first('sync dir')).toBeLessThan(first('write .mp3'));
    expect(log.lastIndexOf('sync .mp3')).toBeLessThan(first('rm .json'));
  });

  it('puts the song back when the disk fills up or the write fails', async () => {
    for (const [method, code] of [['write', 'ENOSPC'], ['truncate', 'EIO'], ['sync', 'EIO']]) {
      let failed = false;
      const { io } = watched((name, file) => (!failed && name === method && file === song ? (failed = true, fail(code)) : null));
      await expect(save(createSafeSaver({ dir, io }))).rejects.toThrow(code);
      expect((await fs.readFile(song)).equals(before)).toBe(true);
      expect((await fs.stat(song)).mtimeMs).toBe(1_000_000);
      expect(await left()).toEqual([]);
    }
  });

  it('does not start without room for the copy, or when the copy cannot be made', async () => {
    const full = watched((name) => (name === 'statfs' ? Promise.resolve({ blocks: 9, bavail: 1, bsize: 4096 }) : null));
    await expect(save(createSafeSaver({ dir, io: full.io }))).rejects.toThrow('free space');
    const noCopy = watched((name) => (name === 'copyFile' ? fail('ENOSPC') : null));
    await expect(save(createSafeSaver({ dir, io: noCopy.io }))).rejects.toThrow('ENOSPC');
    expect((await fs.readFile(song)).equals(before)).toBe(true);
    expect(await left()).toEqual([]);
  });

  it('still saves on a drive that cannot flush or say how full it is', async () => {
    const { io } = watched((name) => (name === 'sync' ? fail('ENOTSUP') : name === 'statfs' ? fail('ENOSYS') : null));
    await save(createSafeSaver({ dir, io }));
    expect((await fs.readFile(song)).equals(after)).toBe(true);
  });

  it('refuses when another app changed the file meanwhile', async () => {
    const stat = await fs.stat(song);
    await fs.writeFile(song, 'someone else');
    await expect(createSafeSaver({ dir }).save(song, before, after, stat)).rejects.toThrow('another app');
    expect(await fs.readFile(song, 'utf8')).toBe('someone else');
  });
});

describe('recovery', () => {
  async function tornSave() {
    await new Promise((dead) => {
      const { io } = watched((name, file) => (name === 'write' && file === song ? (setTimeout(dead, 5), new Promise(() => {})) : null));
      save(createSafeSaver({ dir, io }));
    });
  }

  it('waits for an unplugged drive', async () => {
    quiet();
    await tornSave();
    await fs.rename(song, `${song}.away`);
    await createSafeSaver({ dir }).recover();
    expect(await left()).toHaveLength(2);
    await expect(createSafeSaver({ dir }).settle(song)).rejects.toThrow('earlier save');
    await fs.rename(`${song}.away`, song);
    await createSafeSaver({ dir }).settle(song);
    expect((await fs.readFile(song)).equals(before)).toBe(true);
  });

  it('leaves a song alone that another app has edited since', async () => {
    await tornSave();
    await fs.writeFile(song, 'edited and whole');
    const later = Date.now() / 1000 + 3600;
    await fs.utimes(song, later, later);
    await createSafeSaver({ dir, sameAudio: () => true }).recover();
    expect(await fs.readFile(song, 'utf8')).toBe('edited and whole');
    expect(await left()).toEqual([]);
  });

  it('never puts back a damaged copy', async () => {
    quiet();
    await tornSave();
    const torn = await fs.readFile(song);
    await fs.writeFile(path.join(dir, (await left()).find((n) => n.endsWith('.bak'))), 'rubbish');
    await createSafeSaver({ dir }).recover();
    expect((await fs.readFile(song)).equals(torn)).toBe(true);
  });
});

describe('the tag writer', () => {
  it('repairs a cut-off save before it reads the song again', async () => {
    await fs.copyFile('test-fixture.mp3', song);
    const whole = await fs.readFile(song);
    const { io } = watched((name, file) => (name === 'write' && file === song ? new Promise(() => {}) : null));
    createTagWriter({ safetyDir: dir, io }).writeTags(song, { title: 'Cut off' });
    await vi.waitFor(async () => expect((await fs.readFile(song)).equals(whole)).toBe(false));
    await new Promise((r) => setTimeout(r, 20));
    const next = createTagWriter({ safetyDir: dir });
    await next.recover();
    expect((await fs.readFile(song)).equals(whole)).toBe(true);
    const saving = next.writeTags(song, { title: 'Second try' });
    await next.idle();
    expect((await fs.readFile(song)).equals(whole)).toBe(false); // idle waited for it
    expect(await saving).toBe(true);
    expect(await left()).toEqual([]);
  });

  it('leaves a read-only song alone', async () => {
    await fs.copyFile('test-fixture.mp3', song);
    const io = watched((name, file, n, [, flags]) => (name === 'open' && file === song && flags === 'r+' ? fail('EACCES') : null)).io;
    await expect(createTagWriter({ safetyDir: dir, io }).writeTags(song, { title: 'x' })).rejects.toThrow('EACCES');
    expect(await left()).toEqual([]);
  });
});
