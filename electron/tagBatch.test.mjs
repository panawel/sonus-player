import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { createTagWriter } from './tagWriter.mjs';
import { createTagBatch } from './tagBatch.mjs';

let dir, files, bytes, said, saved, batch, onSend;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sonus-batch-'));
  bytes = await fs.readFile('test-fixture.mp3');
  files = Array.from({ length: 5 }, (_, i) => path.join(dir, `${i}.mp3`));
  for (const f of files) await fs.writeFile(f, bytes);
  said = []; onSend = null;
  saved = vi.fn(async () => 'thumb');
  batch = createTagBatch({
    writer: createTagWriter({ safetyDir: path.join(dir, 'safety') }), saved, dir: path.join(dir, 'undo'), gap: 0,
    send: (m) => { said.push(m); onSend?.(m); },
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(dir, { recursive: true, force: true }); });

const end = async (id) => { expect(id).toBeGreaterThan(0); return vi.waitFor(() => { const m = said.find((x) => x.id === id && x.finished); expect(m).toBeTruthy(); return m; }, { timeout: 5000 }); };
const untouched = async () => (await Promise.all(files.map(async (f) => bytes.equals(await fs.readFile(f))))).filter(Boolean).length;

describe('one change for many songs', () => {
  it('says how far it is, then what changed, and only then', async () => {
    const last = await end(batch.start([...files, files[0]], { genre: 'Jazz' }));
    expect(said.map((m) => m.done)).toEqual([0, 1, 2, 3, 4, 5, 5]);
    expect(said.filter((m) => m.songs)).toEqual([last]);
    expect(last).toMatchObject({ total: 5, stopped: false, failed: [] });
    expect(last.songs[0]).toEqual({ filePath: files[0], genre: 'Jazz', thumb: 'thumb' });
    expect(await untouched()).toBe(0);
  });

  it('undoes it, every song as it was', async () => {
    const id = batch.start(files, { genre: 'Jazz', year: '1999' });
    await end(id);
    const last = await end(batch.undo(id));
    expect(last).toMatchObject({ undo: true, total: 5, failed: [] });
    expect(await untouched()).toBe(5);
    expect(await fs.readdir(path.join(dir, 'undo'))).toEqual([]);
    expect(batch.undo(id)).toBe(null);
  });

  it('stops after the song in hand, and that much can be undone', async () => {
    onSend = (m) => { if (!m.undo && m.done === 2) batch.stop(); };
    const id = batch.start(files, { genre: 'Jazz' });
    const last = await end(id);
    expect(last).toMatchObject({ stopped: true, done: 2 });
    expect(await untouched()).toBe(3);
    expect((await end(batch.undo(id))).total).toBe(2);
    expect(await untouched()).toBe(5);
  });

  it('goes on past a song that fails, and names it', async () => {
    await fs.rm(files[1]);
    const other = path.join(dir, 'x.m4a');
    await fs.writeFile(other, 'x');
    const last = await end(batch.start([...files, other], { genre: 'Jazz' }));
    expect(last.failed).toEqual([files[1], other]);
    expect(last.songs).toHaveLength(4);
  });

  it('keeps what an undo could not reach for another try', async () => {
    const id = batch.start(files, { genre: 'Jazz' });
    await end(id);
    await fs.rename(files[1], `${files[1]}.away`);
    expect((await end(batch.undo(id))).failed).toEqual([files[1]]);
    await fs.rename(`${files[1]}.away`, files[1]);
    expect((await end(batch.undo(id))).total).toBe(1);
    expect(await untouched()).toBe(5);
  });

  it('does not touch a song that says so already, nor change what belongs to one song', async () => {
    await end(batch.start([files[0]], { genre: 'Jazz' }));
    const last = await end(batch.start(files.slice(0, 2), { genre: 'Jazz', title: 'Same', lyrics: '' }));
    expect(last.songs).toEqual([{ filePath: files[1], genre: 'Jazz', thumb: 'thumb' }]);
    expect(batch.start(files, { title: 'Same' })).toBe(null);
  });

  it('runs one at a time', async () => {
    const id = batch.start(files, { genre: 'Jazz' });
    expect(batch.start(files, { genre: 'Rock' })).toBe(null);
    expect(batch.undo(id)).toBe(null);
    await end(id);
    expect(batch.busy).toBe(false);
  });
});
