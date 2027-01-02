// One change for many songs (Care, in the new design): one song at a time, with progress, a way to
// stop, and undo. Free of Electron: main.js gives it what it needs.
import fs from 'fs/promises';
import path from 'path';
import v8 from 'v8';

// What may be changed for many songs at once: never what belongs to one song (title, number, lyrics).
export const BATCH_FIELDS = ['artist', 'album', 'albumArtist', 'year', 'genre', 'composer', 'picture'];

/**
 * `writer`: createTagWriter's. `saved(filePath, tags)`: brings the index up to date, returns the
 * song's small cover. `dir`: a folder of Sonus's own for what undo needs (emptied by `clear`, at launch).
 * `send(message)`: { id, undo, done, total, written: [filePath] } (since the last message: the song
 * that is playing must be opened again at once, not at the end), and once at the end also { finished: true, stopped,
 * songs: [{ filePath, ...fields, thumb }], failed: [filePath] }.
 */
export function createTagBatch({ writer, saved, dir, send, now = Date.now, gap = 200 }) {
  let job = null, ids = 0;
  const undoable = new Map(); // id -> the songs that batch changed
  const noteOf = (id, i) => path.join(dir, `${id}-${i}`);

  async function run(mine, files, one) {
    const songs = [], failed = [];
    let written = [], done = 0, last = -Infinity;
    const say = (more) => { send({ id: mine.id, undo: mine.undo, done, total: files.length, written, ...more }); written = []; last = now(); };
    say();
    for (const [i, filePath] of files.entries()) {
      if (mine.stopped) break;
      try {
        const song = await one(filePath, i);
        if (song) { songs.push(song); written.push(filePath); }
      } catch (err) {
        console.error('A song could not be changed:', err.message);
        failed.push(filePath);
      }
      done++;
      if (now() - last >= gap) say();
    }
    job = null; // (before the last word, so a change asked for right after it can start)
    say({ finished: true, stopped: mine.stopped, songs, failed });
  }

  async function told(filePath, tags) {
    const thumb = await saved(filePath, tags);
    const { picture, ...fields } = tags;
    return { filePath, ...fields, thumb };
  }

  return {
    /** Changes these songs; returns the job's id, or null while another one runs or if there is nothing to change. */
    start(files, tags) {
      const change = Object.fromEntries(Object.entries(tags ?? {}).filter(([f]) => BATCH_FIELDS.includes(f)));
      const list = [...new Set(files)];
      if (job || !list.length || !Object.keys(change).length) return null;
      const mine = job = { id: ++ids, undo: false, stopped: false };
      const changed = [];
      undoable.set(mine.id, changed);
      run(mine, list, async (filePath, i) => {
        let kept = false;
        const ok = await writer.writeTags(filePath, change, { keep: async (record) => {
          await fs.mkdir(dir, { recursive: true });
          await fs.writeFile(noteOf(mine.id, i), v8.serialize(record));
          kept = true;
        } });
        if (!ok) throw new Error('This kind of file cannot be changed');
        if (!kept) return null; // it said so already
        changed.push({ filePath, note: noteOf(mine.id, i) });
        return told(filePath, change);
      });
      return mine.id;
    },
    /** Puts back what that job changed, a stopped one too. What fails stays undoable. */
    undo(id) {
      const changed = undoable.get(id);
      if (job || !changed?.length) return null;
      const mine = job = { id: ++ids, undo: true, stopped: false };
      const notes = new Map(changed.map((c) => [c.filePath, c]));
      run(mine, [...notes.keys()], async (filePath) => {
        const one = notes.get(filePath);
        const fields = await writer.undoTags(filePath, v8.deserialize(await fs.readFile(one.note)));
        changed.splice(changed.indexOf(one), 1);
        await fs.rm(one.note, { force: true });
        return told(filePath, fields);
      });
      return mine.id;
    },
    /** After the song being saved now. What was changed stays changed. */
    stop() { if (job) job.stopped = true; },
    get busy() { return !!job; },
    clear: () => fs.rm(dir, { recursive: true, force: true }),
  };
}
